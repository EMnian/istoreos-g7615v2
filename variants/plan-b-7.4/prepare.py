#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Convert a staged ZWRT 7.3 board overlay into the G7615V2 7.4 candidate."""
from hashlib import sha256
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

from stage import BASE, HERE, read_pins, change


def digest(path):
    with path.open('rb') as stream:
        checksum = sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            checksum.update(chunk)
        return checksum.hexdigest()


def extract(archive, tree, pins):
    if digest(archive) != pins['OPENONU_ARCHIVE_SHA256']:
        raise ValueError('Wrong OpenONU archive SHA-256')
    keys = ('generic/files/', 'generic/kernel-7.4', 'generic/backport-7.4/',
            'generic/pending-7.4/', 'generic/hack-7.4/', 'zte/patches-7.4/')
    for key in keys:
        if key != 'generic/files/' and (tree / key).exists():
            raise ValueError('Plan B needs an unused build overlay: ' + key)
    with tarfile.open(archive, 'r:gz') as tf:
        if tf.pax_headers.get('comment') != pins['OPENONU_COMMIT']:
            raise ValueError('Source revision mismatch')
        for entry in tf:
            parts = Path(entry.name).parts
            if (not entry.isfile() or len(parts) < 5 or parts[1:3] != ('target', 'linux') or
                    '/' in parts or '..' in parts):
                continue
            rel = Path(*parts[3:])
            if not rel.as_posix().startswith(keys):
                continue
            out = tree / rel
            if out.is_symlink() or not out.resolve().is_relative_to(tree):
                raise ValueError(out)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(tf.extractfile(entry).read())
    for name, expected in zip(keys[2:], (19, 247, 73, 89)):
        if len(list((tree/name).glob('*.patch'))) != expected:
            raise ValueError(name)
    if pins['KERNEL74_SHA256'] not in (tree / 'generic/kernel-7.4').read_text():
        raise ValueError('Inconsistent kernel hash')


def one(folder, pattern):
    files = list(folder.glob(pattern))
    if len(files) != 1:
        raise ValueError((folder, pattern))
    return files[0]


def match_recovery_kbuild(board_makefile):
    # The NAND-tested kernel used Kbuild's native optimization flags. Do not
    # inherit OpenWrt userspace flags such as -fno-caller-saves in this target.
    # Keep explicit kernel flags and leave external module packages untouched.
    include = 'include $(INCLUDE_DIR)/target.mk\n'
    change(board_makefile, include, include +
           '\n# Match the boot-tested G7615V2 kernel build.\n'
           'KERNEL_MAKEOPTS += KCFLAGS="$(call qstrip,$(CONFIG_KERNEL_CFLAGS))"\n')


def apply_datapath_updates(build, pins):
    # Only 741 and the MT7916 fix are imported. The ZX279133 428 WOE ABI,
    # boot configuration and other mt76 families stay at the tested baseline.
    npu = one(build / 'target/linux/zte/patches-7.4', '741-*.patch')
    delta = HERE / '741-fdb-refresh.diff'
    if (digest(npu) != '00f781f082110c289ccf6c1a5d69868122b1c41727ba5e45c85ce7c0a2fad7bb' or
            digest(delta) != '04caf05fcd6280b20df7e09e0b59c9ddf370dc171969d65d58bac07de1f80ef2'):
        raise ValueError('Review the 741 base and #709 backport')
    subprocess.run(['patch', '--batch', '--forward', '--fuzz=0', '-i', str(delta), npu.name],
                   cwd=npu.parent, check=True)
    if digest(npu) != pins['ZWRT_NPU_741_SHA256']:
        raise ValueError('Unexpected NPU patch after the FDB update')
    mt = build / 'package/kernel/mt76'
    radio = HERE / '310-mt7915-restart-at-once-after-a-failed-L1-recovery.patch'
    if digest(radio) != pins['ZWRT_MT7916_SHA256'] or list((mt/'patches').glob('310-*')):
        raise ValueError('Review the MT7916 L1 recovery backport')
    shutil.copyfile(radio, mt / 'patches' / radio.name)
    change(mt / 'Makefile', 'PKG_RELEASE:=10\n', 'PKG_RELEASE:=11\n')


def drivers(linux, donor):
    pending = linux / 'generic/pending-7.4'
    board = linux / 'zte/patches-7.4'
    zwrt = donor / 'target/linux/zte/patches-7.3'
    # Carry the paired 02 ZTE datapath. Only the bridge FDB accessor in 428
    # needs the 7.4 API. A post-patch hash gate checks all 12 driver sources.
    for num in (428, 737, 741):
        dest = one(board, f'{num}-*.patch')
        dest.write_bytes((zwrt / dest.name).read_bytes())
    change(one(board, '428-*.patch'), '!READ_ONCE(f->dst)', '!br_fdb_dst_port(f)')
    # Refresh the two fuzzy hunks from the pinned release.
    change(one(pending, '103-*.patch'),
           '@@ -649,7 +649,7 @@ export RUSTC_BOOTSTRAP := 1\n'
           ' # Allows finding `.clippy.toml` in out-of-srctree builds.\n'
           ' export CLIPPY_CONF_DIR := $(srctree)\n',
           '@@ -653,7 +653,7 @@\n'
           " # Don't leave .pyc files in the source tree.\n"
           ' export PYTHONDONTWRITEBYTECODE := 1\n')
    change(one(board, '319-*.patch'),
           '@@ -20,6 +23,24 @@\n #include <net/ip6_route.h>\n #include <linux/if_vlan.h>\n',
           '@@ -21,6 +24,24 @@\n #include <linux/if_vlan.h>\n #include <net/dsa.h>\n')
    # 7.4 supplies MTD_VIRT_CONCAT itself. Keep the independent ZTE OF driver.
    duplicate = one(pending, '497-mtd-mtdconcat-add-dt-driver-for-concat-devices.patch')
    duplicate.rename(linux / 'generic' / (duplicate.name + '.unused'))
    change(one(board, '264-*.patch'),
           '@@ -32,3 +32,6 @@\n \n # Composite drivers must be loaded last\n obj-y\t\t\t\t+= composite/\n',
           '@@ -34,3 +34,6 @@\n obj-$(CONFIG_MTD_SPI_NOR)\t+= spi-nor/\n'
           ' obj-$(CONFIG_MTD_UBI)\t\t+= ubi/\n obj-$(CONFIG_MTD_HYPERBUS)\t+= hyperbus/\n')
    shutil.copyfile(HERE / 'driver-sha256sums', linux / 'zte/driver-sha256sums')
    change(linux / 'zte/Makefile', 'KERNEL_PATCHVER:=7.3', 'KERNEL_PATCHVER:=7.4')
    match_recovery_kbuild(linux / 'zte/Makefile')
    change(linux / 'zte/Makefile', '\t$(call Kernel/Prepare/Default)\n',
           '\t$(call Kernel/Prepare/Default)\n'
           '\t(cd $(LINUX_DIR) && sha256sum -c $(TOPDIR)/target/linux/zte/driver-sha256sums)\n')
    # Keep 02's selected board, initramfs, command line and memory layout.
    for part in ('generic', 'zte/zx279133'):
        shutil.copyfile(linux / part / 'config-7.3', linux / part / 'config-7.4')
    # Linux 7.4 decoupled the MMIO platform driver from the XPCS core.
    # The G7615V2 NPU needs the active snps,dw-xpcs instance at 1a000000.
    change(linux / 'zte/zx279133/config-7.4', 'CONFIG_PCS_XPCS=y\n',
           'CONFIG_PCS_XPCS=y\nCONFIG_PCS_XPCS_PLATFORM=y\n')


def kbuild(build):
    kernel = build / 'include/kernel.mk'
    change(kernel, '$(filter 7.3,$(KERNEL_PATCHVER))', '$(filter 7.3 7.4,$(KERNEL_PATCHVER))')
    change(kernel, 'ifeq ($(KERNEL_PATCHVER),7.3)', 'ifneq ($(filter 7.3 7.4,$(KERNEL_PATCHVER)),)')
    change(kernel, '  LINUX_UNAME_VERSION:=$(KERNEL_BASE)\n',
           '  LINUX_UNAME_VERSION:=$(if $(filter 7.4,$(KERNEL_BASE)),7.4.0,$(KERNEL_BASE))\n')
    change(kernel, 'KERNELRELEASE=$(LINUX_VERSION)', 'KERNELRELEASE=$(LINUX_UNAME_VERSION)')
    change(build / 'include/kernel-build.mk', '/lib/modules/$(LINUX_VERSION)/*.ko',
           '/lib/modules/$(LINUX_UNAME_VERSION)/*.ko')
    change(build / 'include/image.mk', '$(KERNEL_PATCHVER),zte:7.3)', '$(KERNEL_PATCHVER),zte:7.4)')
    defaults = build / 'include/kernel-defaults.mk'
    change(defaults, 'ifeq ($(KERNEL_PATCHVER),7.3)', 'ifneq ($(filter 7.3 7.4,$(KERNEL_PATCHVER)),)')
    header = '\t$(_SINGLE) [ -d $(LINUX_DIR)/user_headers ]'
    change(defaults, header, '\t$(_SINGLE) $(KERNEL_MAKE) olddefconfig\n'
           '\tcp $(LINUX_DIR)/.config $(LINUX_DIR)/.config.set\n' + header)
    # Keep kernel version comparisons (ge7.3, lt7.3), changing only exact selectors.
    pkg = build / 'package/kernel'
    change(pkg / 'linux/Makefile', '$(filter 1 7.3,$(DUMP)', '$(filter 1 7.3 7.4,$(DUMP)')
    for path in [*sorted((pkg / 'linux/modules-7.3').glob('*.mk')), pkg / 'mac80211/Makefile',
                 pkg / 'mt76/Makefile']:
        data = path.read_text()
        if 'LINUX_7_3' in data:
            path.write_text(data.replace('LINUX_7_3', 'LINUX_7_4'))
    shutil.copyfile(HERE / 'mac80211-74.patch', pkg / 'mac80211/patches/subsys/999-netdev-count-74.patch')
    shutil.copyfile(HERE / 'mt76-74.patch', pkg / 'mt76/patches/999-wed-wcid-74.patch')


def main(build, donor, archive):
    pins = read_pins(BASE / 'config/sources.env')
    if (not (BASE / '.plan-b-project').is_file() or pins.get('G7615_KERNEL_PLAN') != 'B74' or
            not (build / '.g7615v2-build-tree').is_file() or
            (build / '.g7615v2-profile').read_text().strip() not in ('ram','sysupgrade') or
            build == donor or not (build / '.plan-b-scratch').is_file()):
        raise SystemExit('Use the separate, marked G7615V2 candidate build directory')
    for path, key in ((build, 'ISTOREOS_COMMIT'), (donor, 'ZWRT_COMMIT')):
        if subprocess.check_output(['git', '-C', str(path), 'rev-parse', 'HEAD'], text=True).strip() != pins[key]:
            raise SystemExit('Unpinned git checkout')
    linux = build / 'target/linux'
    extract(archive, linux, pins)
    drivers(linux, donor)
    kbuild(build)
    apply_datapath_updates(build, pins)
    # The donor PON test reads patches-*/420*.patch. Expose only the active
    # ABI in the scratch tree, keeping the unused donor files out of that glob.
    inactive = linux / 'zte/patches-7.3'
    if inactive.exists():
        inactive.rename(linux / 'zte/inactive-7.3')
    print('Applied B74 kernel overlay to', build)


if __name__ == '__main__':
    if len(sys.argv) != 4:
        raise SystemExit('usage: prepare.py TREE ZWRT OPENONU_ARCHIVE')
    main(*(Path(s).resolve(strict=True) for s in sys.argv[1:]))
