# SPDX-License-Identifier: GPL-2.0-only
import gzip
import hashlib
import lzma
from pathlib import Path
import struct
import sys
import zlib


from fit_image import check_g7615_xpcs, align_four, check_kernel, children, fit_payload, read_fdt, require


def verify_initramfs(payload):
    if payload.startswith(b"\x1f\x8b"):
        payload = gzip.decompress(payload)
    elif payload.startswith(b"\xfd7zXZ\x00"):
        payload = lzma.decompress(payload)

    cursor = 0
    init_found = False
    release_id = b""
    platform = None
    web = {b"www/index.html": 0o004, b"www/cgi-bin/luci": 0o005}
    while True:
        header = payload[cursor : cursor + 110]
        require(len(header) == 110 and header[:6] in (b"070701", b"070702"), "Invalid initramfs CPIO")
        size = int(header[54:62], 16)
        name_size = int(header[94:102], 16)
        name_at = cursor + 110
        data_at = align_four(name_at + name_size)
        require(name_size and data_at + size <= len(payload), "Truncated initramfs CPIO member")
        require(payload[name_at + name_size - 1] == 0, "Invalid initramfs CPIO member name")
        name = payload[name_at : name_at + name_size - 1]
        if name.startswith(b"./"):
            name = name[2:]
        name = name.lstrip(b"/")
        if name == b"TRAILER!!!":
            break
        if name == b"init":
            init_found = True
        if name == b"lib/upgrade/platform.sh":
            platform = payload[data_at:data_at + size]
        require(name.rsplit(b"/", 1)[-1] not in (b"mtd", b"ubiformat", b"nandwrite"),
                f"Unexpected flash tool in RAM filesystem: {name!r}")
        if name in web:
            mode = int(header[14:22], 16)
            needed = web.pop(name)
            require(mode & needed == needed, f"uhttpd cannot serve {name!r} with mode {mode:o}")
        if name == b"etc/openwrt_release":
            for line in payload[data_at : data_at + size].splitlines():
                if line.startswith(b"DISTRIB_ID="):
                    release_id = line.partition(b"=")[2].strip(b"'\"")
        cursor = align_four(data_at + size)

    require(init_found, "The RAM filesystem has no /init")
    require(not web, f"Missing LuCI files: {list(web)}")
    guard = Path(__file__).resolve().parents[1] / "overlay/target/linux/zte/base-files/lib/upgrade/platform.sh"
    require(platform == guard.read_bytes(), "Unexpected RAM upgrade policy")
    require(release_id == b"iStoreOS", f"Unexpected RAM filesystem distribution: {release_id!r}")


def verify_board(dtb):
    nodes = read_fdt(dtb)
    compatible = nodes["/"].get("compatible", b"").split(b"\x00")
    require(compatible[0] == b"zte,g7615v2", "The FIT device tree is not G7615 V2")
    for path in ("/soc/spi@10d0f000", "/soc/nand-controller@1000000"):
        require(nodes.get(path, {}).get("status") == b"disabled\x00", f"NAND controller is not disabled: {path}")

    for path, props in nodes.items():
        compatible = props.get("compatible", b"").split(b"\x00")
        require(b"linux,ubi" not in compatible, f"Unexpected UBI binding at {path}")
        if b"fixed-partitions" in compatible:
            for partition in children(nodes, path):
                require("read-only" in nodes[partition], f"Partition is not read-only: {partition}")


def verify(directory):
    require(directory.is_dir(), f"Target output directory does not exist: {directory}")
    images = sorted(directory.glob("*-initramfs.itb"))
    require(
        len(images) == 1 and images[0].name.endswith("-zte_g7615v2-initramfs.itb"),
        "Expected exactly one G7615 V2 initramfs FIT image",
    )
    require(not any(directory.glob("*-sysupgrade.*")), "Unexpected sysupgrade artifact in the RAM build directory")
    image = images[0]
    raw = image.read_bytes()
    nodes = read_fdt(raw)
    config = "/configurations/" + nodes["/configurations"]["default"].decode("ascii").rstrip("\x00")
    require(children(nodes, "/configurations") == [config], "Expected exactly one boot configuration in the FIT")
    props = nodes[config]
    require("loadables" not in props, "Unexpected loadables in the RAM boot configuration")

    dtb = fit_payload(nodes, props["fdt"], b"flat_dt")
    require(dtb.get("compression") == b"none\x00", "Unexpected compression for the FIT device tree")
    verify_board(dtb["data"])

    check_g7615_xpcs(check_kernel(nodes, props))

    require("ramdisk" in props, "No separate initramfs is referenced by the FIT configuration")
    initramfs = fit_payload(nodes, props["ramdisk"], b"ramdisk")
    verify_initramfs(initramfs["data"])

    print("Verified G7615 V2 FIT, iStoreOS RAM filesystem, and disabled NAND controllers")
    print(f"{hashlib.sha256(raw).hexdigest()}  {image.name}")


try:
    verify(Path(sys.argv[1]))
except (EOFError, IndexError, KeyError, OSError, ValueError, lzma.LZMAError, struct.error, zlib.error) as error:
    raise SystemExit(f"Image verification failed: {error}") from None
