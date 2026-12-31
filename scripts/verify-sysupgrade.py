#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Validate the upgrade-only G7615 V2 image without opening any device."""
import argparse
import hashlib
import json
import re
import shutil
import struct
import subprocess
import tarfile
import tempfile
import zlib
from pathlib import Path

from fit_image import check_g7615_xpcs, check_kernel, children, fit_payload, read_fdt, require
from luci_cache import LAST_UNVERSIONED, VIEW, build_number, check_view
from release_packages import check_packages

BOARD = "zte_g7615v2"
TARGET = "zte/zx279133"
PROJECT = Path(__file__).resolve().parents[1]
COMPATIBLE = {"zte,g7615v2", "zte,zxhn-g7615v2"}
UPGRADE_FORMAT = "ubi-root-first-v1"
MIB = 1024 * 1024
# Fixed partitions in the *installed* Linux device tree, in MiB.
LAYOUT = [
    ("u-boot", 3), ("others", 2), ("parameter tags", 2), ("wlan", 2),
    ("usercfg", 8), ("dbus", 6), ("kernel", 16), ("ubi", 216), ("bbt_reserved", 1),
]


def check_board(dtb):
    nodes = read_fdt(dtb)
    require(nodes["/"]["compatible"].split(b"\0")[0] == b"zte,g7615v2", "Wrong device tree")
    spi = "/soc/spi@10d0f000"
    require(nodes[spi]["status"] == b"okay\0", "SPI flash controller is disabled")
    require(nodes["/soc/nand-controller@1000000"]["status"] == b"disabled\0",
            "Unexpected parallel NAND controller")
    nand = spi + "/flash@0"
    require(nodes[nand]["compatible"] == b"spi-nand\0" and "partitions-only" in nodes[nand],
            "Expected only SPI NAND partitions")
    table = nand + "/partitions"
    require(nodes[table]["compatible"] == b"fixed-partitions\0", "Expected fixed MTD partitions")
    require(len(children(nodes, table)) == len(LAYOUT), "Unexpected partition count")
    offset = 0
    for name, size in LAYOUT:
        part = nodes[f"{table}/partition@{offset:x}"]
        require(part["label"] == name.encode() + b"\0", f"Wrong partition label for {name}")
        require(struct.unpack(">II", part["reg"]) == (offset, size * MIB), f"Wrong geometry for {name}")
        require(("read-only" in part) == (name not in {"kernel", "ubi"}), f"Wrong protection for {name}")
        require((part.get("compatible") == b"linux,ubi\0") == (name == "ubi"), f"Wrong UBI mapping for {name}")
        offset += size * MIB
    require(offset == 256 * MIB, "Unexpected NAND capacity")


def check_fit(blob):
    require(0 < len(blob) <= 16 * MIB, "Kernel exceeds its 16 MiB partition")
    nodes = read_fdt(blob)
    config = "/configurations/config-1"
    require(nodes["/configurations"].get("default") == b"config-1\0" and
            children(nodes, "/configurations") == [config], "Unexpected FIT configuration")
    props = nodes[config]
    require("ramdisk" not in props and "loadables" not in props and len(children(nodes, "/images")) == 2,
            "Unexpected FIT ramdisk or payload")
    check_g7615_xpcs(check_kernel(nodes, props))
    fdt = fit_payload(nodes, props["fdt"], b"flat_dt")
    require(fdt["compression"] == b"none\0", "Unexpected DTB encoding")
    check_board(fdt["data"])


def read_archive(image):
    base = f"sysupgrade-{BOARD}"
    with tarfile.open(image, "r:") as tar:
        items = tar.getmembers()
        require([item.name for item in items] ==
                [base, base + "/CONTROL", base + "/kernel", base + "/root"], "Unexpected tar members")
        require(items[0].isdir() and all(i.isreg() for i in items[1:]), "Unexpected tar entry type")
        require(items[1].size < 128 and tar.extractfile(items[1]).read() == f"BOARD={BOARD}\n".encode(),
                "Unexpected BOARD in CONTROL")
        require(0 < items[2].size <= 16 * MIB and 96 <= items[3].size < 216 * MIB, "Invalid payload sizes")
        kernel, rootfs = (tar.extractfile(item).read() for item in items[2:])
    check_fit(kernel)
    require(rootfs[:4] == b"hsqs" and struct.unpack_from("<H", rootfs, 28)[0] == 4, "Expected SquashFS v4")
    used = struct.unpack_from("<Q", rootfs, 40)[0]
    require(96 <= used <= len(rootfs) and not any(rootfs[used:]), "Truncated SquashFS or trailing data")
    return len(kernel), rootfs


def check_rootfs(payload, unsquashfs, addons):
    with tempfile.TemporaryDirectory(prefix="g7615v2-check-") as temp:
        root = Path(temp) / "root.squashfs"
        root.write_bytes(payload)

        def content(path):
            return subprocess.check_output([unsquashfs, "-cat", root, path])

        require(b"DISTRIB_ID='iStoreOS'" in content("etc/openwrt_release"), "Unexpected distribution")
        for config in ("pon", "zte_fttr"):
            first = re.search(rb"(?m)^\s*option enabled\s+['\"]?([01])", content("etc/config/" + config))
            require(first and first[1] == b"0", f"{config} must default to off")
        embedded = content("lib/upgrade/platform.sh")
        source = PROJECT / "overlay-sysupgrade/target/linux/zte/base-files/lib/upgrade/platform.sh"
        require(embedded == source.read_bytes(), "Unexpected upgrade guard in rootfs")
        require(content("lib/upgrade/do_stage2") == source.with_name("do_stage2").read_bytes(),
                "Unexpected G7615V2 upgrade entry point in rootfs")
        require(content("etc/g7615v2-build") == (PROJECT / "config/sources.env").read_bytes(),
                "Unexpected G7615V2 source pins in rootfs")
        # Preinit looks in /usr/sbin before /sbin. The iStoreOS disk helper at
        # the former path does not discover UBI rootfs_data. A symlink also
        # allows sysupgrade stage2 to copy the actual program and its libraries.
        dispatch = subprocess.check_output([unsquashfs, "-lln", root, "usr/sbin/mount_root"], text=True)
        require(re.search(r"(?m)^l\S+\s+.*squashfs-root/usr/sbin/mount_root -> /sbin/mount_root$", dispatch),
                "G7615V2 preinit must resolve mount_root to /sbin/mount_root")
        native_mount = content("sbin/mount_root")
        require(native_mount.startswith(b"\x7fELF\x02\x01") and native_mount[18:20] == b"\xb7\x00",
                "Expected native ARM64 fstools mount_root")
        paths = subprocess.check_output([unsquashfs, "-l", root], text=True).splitlines()
        files = {p.removeprefix("squashfs-root/") for p in paths}
        require(("bin/ota" in files) == addons and ("etc/config/openclash" in files) == addons,
                "Add-on manifest disagrees with rootfs")
        if addons:
            pins = (PROJECT / "config/openclash.env").read_bytes()
            require(content("usr/libexec/g7615v2/openclash.env") == pins, "Unexpected add-on pins")
            build = build_number(pins.decode())
            if build > LAST_UNVERSIONED:
                check_view(content(VIEW).decode(), build)
                print("Verified FTTR and PON LuCI cache version", build)
            trusted_key = (PROJECT / "config/ota-release.pub").read_bytes()
            require(content("usr/libexec/g7615v2/ota-release.pub") == trusted_key
                    and len(trusted_key.splitlines()) == 2
                    and re.fullmatch(rb"RW[A-Za-z0-9+/]{54}", trusted_key.splitlines()[1]),
                    "Unexpected OTA trust anchor")
            require(not any(p.endswith((".sec", "release.key")) for p in files),
                    "Private signing material must not be shipped")
            core = content("usr/libexec/g7615v2/mihomo")
            digest = hashlib.sha256(core).hexdigest()
            require(f"MIHOMO_SHA256={digest}".encode() in pins.splitlines() and core[:6] == b"\x7fELF\x02\x01"
                    and core[18:20] == b"\xb7\x00", "Mihomo binary checksum or architecture mismatch")
            link = subprocess.check_output([unsquashfs, "-lln", root, "etc/openclash/core/clash_meta"], text=True)
            require("core/clash_meta -> /usr/libexec/g7615v2/mihomo" in link, "Mihomo link mismatch")
            sources = PROJECT / "addons/g7615v2-openclash/files"
            for item in sources.rglob("*"):
                if item.is_file() and not item.name.startswith("."):
                    name = item.relative_to(sources).as_posix()
                    require(content(name) == item.read_bytes(), f"OTA file mismatch: {name}")
            require("usr/lib/lua/luci/controller/openclash.lua" in files, "Missing OpenClash controller")
            dashboard = content("usr/lib/lua/luci/view/quickstart/main.htm")
            hook = (PROJECT / "addons/quickstart/wan-speedtest.htm").read_bytes()
            require(dashboard.count(hook) == 1 and b'g7615speed' in hook
                    and b'test.ustc.edu.cn' not in dashboard and b'window.open(' not in hook
                    and b'data-home-speed' in content("www/luci-static/quickstart/app.js"),
                    "Unexpected QuickStart WAN speed test handler")
            require(b"0.19.4-release-09c29fa24763" in dashboard and
                    b"version=0.19.4" in content("usr/share/quickstart/MANIFEST") and
                    hashlib.sha256(content("usr/sbin/quickstart")).hexdigest() ==
                    "79b51bde6e8f8845b981cf6e1e201f956861e03116896026ec64b2d011b3a309",
                    "Unexpected QuickStart 0.19.4 payload")
            require(b"local_send" in content("usr/sbin/zte-fttrd") and
                    b"local_send" in content("usr/share/rpcd/ucode/luci.zte_fttr") and
                    b"local_send" in content("www/luci-static/resources/zte-fttr/panel.js") and
                    b"local_send" in content("www/luci-static/resources/view/zte-fttr/overview.js"),
                    "FTTR local send diagnostics missing")
            print("Verified QuickStart 0.19.4, WAN dashboard and FTTR local send diagnostics.")
            speed_path = "usr/libexec/g7615v2/wan-speed"
            speed_mode = subprocess.check_output([unsquashfs, "-lln", root, speed_path], text=True)
            require(re.search(r"(?m)^-rwxr-xr-x\s+.*squashfs-root/" + re.escape(speed_path) + r"$",
                              speed_mode), "WAN speed test worker must be executable")
            worker = content(speed_path)
            require(worker[:6] == b"\x7fELF\x02\x01" and worker[18:20] == b"\xb7\x00" and
                    b"libcurl.so.4" in worker and b"5gnanjing.speedtest.jsinfo.net" in worker and
                    b"127.0.0.1:" not in worker and b"SPEED_TEST_DIR" not in worker and
                    "usr/lib/libcurl.so.4" in files, "Expected ARM64 production WAN speed test worker")
            for name, path in (("ttyd.init", "etc/init.d/ttyd"), ("ttyd.config", "etc/config/ttyd"),
                               ("terminal-login", "usr/libexec/g7615v2/terminal-login")):
                require(content(path) == (PROJECT / "addons/ttyd" / name).read_bytes(),
                        f"LAN terminal file mismatch: {name}")
            require({"usr/bin/ttyd", "usr/bin/openssl", "bin/login", "etc/rc.d/S99ttyd"} <= files,
                    "Missing LAN terminal dependency or startup link")
            require(not any(path.startswith("etc/ttyd/") for path in files),
                    "Terminal TLS identity must be generated per device")
            require({"etc/rc.d/S99g7615ota", "usr/sbin/crond", "usr/libexec/g7615v2/ota-schedule",
                     "etc/hotplug.d/ntp/00-savelatest"} <= files,
                    "Missing scheduled OTA service, crond or clock sync hook")
            require(b"option enabled '0'" in content("etc/config/g7615ota")
                    and b"/bin/ota" not in content("etc/crontabs/root"),
                    "Automatic OTA must be opt-in and leave the system crontab alone")
            print("Verified OpenClash, pinned ARM64 Mihomo, manual and opt-in scheduled OTA and LAN terminal.")
        for path in ("sbin/sysupgrade", "lib/upgrade/nand.sh", "usr/sbin/ubiupdatevol",
                     "usr/sbin/ubiblock", "usr/sbin/ubidetach", "usr/sbin/ubiattach",
                     "usr/sbin/ubimkvol", "usr/sbin/ubirmvol", "usr/sbin/flash_erase",
                     "usr/sbin/nandwrite", "usr/sbin/nanddump", "usr/bin/jsonfilter",
                     "usr/libexec/validate_firmware_image", "usr/bin/fwtool", "usr/sbin/uhttpd",
                     "usr/sbin/zte-fttrd", "usr/sbin/dnsmasq", "etc/board.d/02_network",
                     "usr/sbin/flash_erase", "usr/sbin/nanddump", "usr/sbin/nandwrite"):
            require(path in files, f"Missing {path}")
        require(any(re.fullmatch(r"lib/modules/[^/]+/gpio-button-hotplug\.ko(?:\.(?:gz|xz|zst))?", p)
                    for p in files), "Missing GPIO button module")
        listing = subprocess.check_output([unsquashfs, "-lln", root, "www/index.html", "www/cgi-bin/luci"],
                                          text=True)
        for path, bits in (("www/index.html", "r--"), ("www/cgi-bin/luci", "r-x")):
            mode = next((line.split()[0] for line in listing.splitlines()
                         if line.endswith("squashfs-root/" + path)), "")
            require(mode.startswith("-") and mode.endswith(bits), f"Bad LuCI permissions: {path} {mode}")
        require("lib/preinit/05_zte_ubi_overlay_prepare" not in files, "Unexpected UBI migration hook")


def verify(directory, structural_only):
    require(directory.is_dir(), "Missing target output directory")
    report = json.loads((directory / "profiles.json").read_text())
    require(report["target"] == TARGET and set(report["profiles"]) == {BOARD}, "Unexpected target")
    profile = report["profiles"][BOARD]
    require(set(profile["supported_devices"]) == COMPATIBLE, "Unexpected supported devices")
    require(len(profile["images"]) == 1, "Expected a single sysupgrade image")
    info = profile["images"][0]
    name = "istoreos-zte-zx279133-zte_g7615v2-squashfs-sysupgrade.bin"
    require(info["name"] == name and info["type"] == "sysupgrade" and info["filesystem"] == "squashfs",
            "Not the expected iStoreOS SquashFS upgrade")
    image = directory / name
    require(not any(directory.glob("*.itb")) and list(directory.glob("*.bin")) == [image],
            "Multiple image types in one output directory")
    require(info["size"] == image.stat().st_size, "Size differs from profiles.json")
    digest = hashlib.sha256(image.read_bytes()).hexdigest()
    require(digest == info["sha256"], "SHA-256 differs from profiles.json")
    require(f"{digest} *{name}" in (directory / "sha256sums").read_text().splitlines(),
            "SHA-256 differs from sha256sums")
    kernel_bytes, rootfs = read_archive(image)
    require(profile["image_prefix"] == name.removesuffix("-squashfs-sysupgrade.bin"), "Wrong image prefix")
    manifest = (directory / (profile["image_prefix"] + ".manifest")).read_text()
    packages = {line.split(" - ")[0] for line in manifest.splitlines()}
    addons = check_packages("sysupgrade", packages)
    required = {"kernel", "fwtool", "uhttpd", "dropbear", "rpcd", "nand-utils"}
    require(not required - packages, f"Missing packages: {sorted(required - packages)}")
    if structural_only:
        print("Structural checks only. Skipping fwtool and unsquashfs.")
    else:
        fwtool = directory.resolve().parents[3] / "staging_dir/host/bin/fwtool"
        if not fwtool.is_file():
            fwtool = shutil.which("fwtool")
        unsquashfs = shutil.which("unsquashfs") or shutil.which("unsquashfs4")
        require(fwtool and unsquashfs, "Full verification requires fwtool and unsquashfs")
        meta = json.loads(subprocess.check_output([fwtool, "-i", "-", image]))
        require(meta.get("g7615v2_upgrade") == UPGRADE_FORMAT, "Missing G7615V2 NAND upgrade format")
        version = meta["version"]
        require(set(meta["supported_devices"]) == COMPATIBLE and version["board"] == BOARD and
                version["target"] == TARGET and version["dist"] == "iStoreOS" and
                version["version"] == report["version_number"], "Wrong sysupgrade metadata")
        check_rootfs(rootfs, unsquashfs, addons)
        print("Verified fwtool metadata, native UBI mount_root dispatch, NAND upgrade tools, and PON/FTTR defaults.")
    print(f"FIT: {kernel_bytes} bytes / 16 MiB. SquashFS: {len(rootfs)} bytes. SPI NAND: 256 MiB.")
    print("Only for an existing compatible kernel/UBI layout. Not for OEM installation.")
    print(f"{digest}  {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--structural-only", action="store_true", help="Skip Linux host tool checks")
    args = parser.parse_args()
    try:
        verify(args.directory, args.structural_only)
    except (OSError, KeyError, ValueError, IndexError, EOFError, struct.error, zlib.error,
            tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Sysupgrade verification failed: {error}\n")
