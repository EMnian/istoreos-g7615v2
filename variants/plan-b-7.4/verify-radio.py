#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Test decision logic from the patched driver, and the packaged module contract."""
import argparse
import hashlib
import re
import subprocess
import tempfile
from pathlib import Path


HERE = Path(__file__).resolve().parent
MT = 'mt76-2026.09.01~be5ce791'
MAC = 'mac80211-regular/backports-6.18.67'
board = 'zte_g7615v2'


def require(condition, message):
    if not condition:
        raise SystemExit(message)


# Hash the four sources after the 310 recovery patch and WED adapter.
RECOVERY = {
    'mac.c': '07f44442c35346e28d13337086be626f304548778864e2b21b5e1c94c85ecb1e',
    'main.c': '8ebe332157f2280a3b7017af7701a3c44f3a6ad2fff744eee550d8b078f149f8',
    'mt7915.h': '51a0a29438506d3f06715849434b6a535190e98db14679d0750cc87f503da1cf',
    'zte_woe.c': '7fdc80952f4983a79882b0ed8879b239eb3455b1fdcbbd2def3e901df43e06cd',
}


def check_sources(target, baseline):
    checked = set()
    for line in (HERE / 'wireless-02-sha256sums').read_text().splitlines():
        sha, rel = line.split()
        data = (target / rel).read_bytes()
        if not baseline and rel.startswith(MT + '/mt7915/') and Path(rel).name in RECOVERY:
            checked.add(Path(rel).name)
            sha = RECOVERY[Path(rel).name]
        if not baseline and rel == MAC + '/net/mac80211/driver-ops.h':
            new = b'trace_drv_prepare_multicast(local, netdev_hw_addr_list_count(mc_list));'
            require(data.count(new) == 1, 'Missing 7.4 multicast adapter')
            data = data.replace(new, b'trace_drv_prepare_multicast(local, mc_list->count);')
        require(hashlib.sha256(data).hexdigest() == sha, 'Wireless source drift: ' + rel)
    require(baseline or checked == set(RECOVERY), 'Incomplete recovery source hashes')
    print('PASS wireless sources match 02' if baseline else
          'PASS 10 wireless source locks including MT7916 recovery and both 7.4 adapters', flush=True)


def block(src, start):
    """Extract a known brace-delimited function or branch from a hash-pinned file."""
    require(src.count(start) == 1, 'Unexpected source structure: ' + start)
    begin = src.index(start)
    level = 0
    for i in range(src.index('{', begin), len(src)):
        if src[i] == '{':
            level += 1
        elif src[i] == '}':
            level -= 1
            if level == 0:
                return src[begin:i+1]
    raise ValueError('Unclosed block ' + start)


def test_logic(src):
    rx = (src / 'agg-rx.c').read_text()
    h = (src / 'mt76.h').read_text()
    woe = (src / 'mt7915/zte_woe.c').read_text()
    start = woe.index('cur_t = READ_ONCE(sm->amsdu_tier[idx]);')
    decision = woe[start:woe.index('if (want_t != cur_t)', start)]
    decision += block(woe[start:], 'if (want_t != cur_t)')
    parts = {
        'FIRST': block(rx, 'if (tid->zte_lazy_start)'),
        'GRACE': block(rx, 'if (tid->zte_lazy_grace)'),
        'AMSDU': decision,
        'COOLDOWN': re.search(r'(?m)^#define MT7915_WOE_AMSDU_COOLDOWN_JIFF\s+[^\n]+', woe)[0],
        'FREE_THR': re.search(r'(?m)^#define MT76_TOKEN_FREE_THR\s+[^\n]+', h)[0],
        'CAP': block(h, 'static inline bool mt76_is_mt7915_hw(') + '\n' +
               block(h, 'static inline u16 mt76_token_wcid_cap('),
        'PARSE': block(h, 'static inline bool mt76_skb_l3_offset('),
        'VIP': block(h, 'static inline bool mt76_skb_is_control_vip('),
        'WMM': block(h, 'static inline bool mt76_skb_is_light_wmm_vi('),
        'VI': block((src / 'mt76_connac_mac.c').read_text(),
                    'if (is_8023 && wcid->sta && mt76_is_mt7915_hw(dev) &&'),
        'THROTTLE': block(h, 'static inline bool mt76_tx_wcid_is_throttled('),
        'OVER': block(h, 'static inline bool mt76_tx_wcid_over_soft_cap('),
    }
    code = (HERE / 'wireless-test.c.in').read_text()
    for name, body in parts.items():
        token = '@' + name + '@'
        require(code.count(token) == 1, token)
        code = code.replace(token, body)
    with tempfile.TemporaryDirectory(prefix='plan-b-radio-') as tmp:
        Path(tmp, 'logic.c').write_text(code)
        subprocess.run(['cc', '-O1', '-g', '-Wall', '-Wextra', '-Werror', '-std=gnu11',
                        '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
                        '-fno-omit-frame-pointer', 'logic.c', '-o', 'test'], cwd=tmp, check=True)
        subprocess.run(['./test'], cwd=tmp, check=True, timeout=15)


def command(*args):
    return subprocess.check_output([str(arg) for arg in args], text=True)


def check_linkage(mods, symvers):
    # Only the built-in exports and the symbol strings of modules actually
    # present in the image count. No assumption that every built .ko ships.
    ko = sorted(mods.glob('*.ko'))
    radio = [mods / (a + '.ko') for a in
             ('compat', 'cfg80211', 'mac80211', 'mt76', 'mt76-connac-lib', 'mt7915e')]
    builtin = {row.split()[1] for row in symvers if row.split()[2] == 'vmlinux'}
    table = command('nm', '--defined-only', *ko)
    providers = builtin | set(re.findall(r'(?m)\s__kstrtab_(\S+)$', table))
    for group, what in ((ko, 'all'), (radio, 'wireless')):
        refs = set(re.findall(r'(?m)^\s*U (\S+)$', command('nm', '-u', *group)))
        require(refs and not refs - providers, f'Unresolved {what} symbols {sorted(refs-providers)}')
        print(f'PASS {len(group)} {what} modules, {len(refs)} unique strong imports, zero unresolved')
        if what == 'wireless':
            # The L1 path cancels a stale work item before queuing a chip reset.
            # Hash the whole import set, including the previous 792 symbols.
            original = ''.join(name + '\n' for name in sorted(refs - {'cancel_work'}))
            require(len(refs) == 793 and 'cancel_work' in refs and
                    hashlib.sha256(original.encode('ascii')).hexdigest() ==
                    'b3dff89262ba047ad7484156a642adb7972a66c140b040f620f4eef08bac51cc',
                    'Unexpected change from 04 wireless imports plus cancel_work')
            print('PASS exact 04 wireless imports plus cancel_work for L1 recovery')


def check_package(tree, target, image, ram):
    patchset = target / 'linux-7.4'
    subprocess.run(['sha256sum', '-c', HERE / 'driver-sha256sums'], cwd=patchset, check=True)
    cfg = (patchset / '.config').read_text().splitlines()
    settings = ['CONFIG_PCS_XPCS=y', 'CONFIG_PCS_XPCS_PLATFORM=y', 'CONFIG_MDIO_ZX279133=y',
                'CONFIG_ZTE_ZX279133_ETH=m', 'CONFIG_MFD_ZX279201=m', 'CONFIG_ZTE_ZX279133_FNOFFLOAD=m',
                'CONFIG_PCIE_ZX279133=y', 'CONFIG_NF_CONNTRACK_CHAIN_EVENTS=y']
    if ram:
        require(not any(s.startswith(('CONFIG_MTD_UBI=', 'CONFIG_ZTE_ZX279133_ROOTFS=')) for s in cfg),
                'Unexpected NAND root driver in trial image')
    else:
        settings += ['CONFIG_MTD_UBI=y', 'CONFIG_MTD_UBI_BLOCK=y', 'CONFIG_ZTE_ZX279133_ROOTFS=y',
                     'CONFIG_MTD_ROOTFS_ROOT_DEV=y', 'CONFIG_MTD_OF_CONCAT=y']
        require('G7615_KERNEL_PLAN=B74' in (tree / 'target/linux/zte/base-files/etc/g7615v2-build').read_text(),
                'Missing provenance')
    for feature in settings:
        require(feature in cfg, 'Missing kernel setting ' + feature)
    require('CONFIG_MTD_VIRT_CONCAT=y' not in cfg, 'Overlapping MTD implementations')
    versions = (target / MAC / 'Kconfig.versions').read_text()
    require(re.findall(r'(?m)^config KERNEL_(\S+)$', versions) == [f'7_{i}' for i in range(5, 21)],
            'Backports failed to identify the running kernel ABI')
    for obj in ['agg-rx', 'tx', 'mt76_connac_mac', 'mt7915/zte_woe']:
        d = Path(obj)
        args = (target / MT / d.parent / ('.' + d.name + '.o.cmd')).read_text().splitlines()[0]
        require('-DCONFIG_MT7915_ZTE_WOE' in args, 'WOE missing from build arguments for ' + obj)
    print('PASS 7.4 backports version parsing and WOE build flags for reorder, TX, WMM, MT7915 WOE', flush=True)
    with tempfile.TemporaryDirectory(prefix='b74-package-') as tmp:
        root = Path(tmp) / 'root'
        if ram:
            import runpy
            runpy.run_path(str(HERE.parents[1] / 'tests/test-release.py'))['extract_ram'](image, root)
        else:
            sq = Path(tmp) / 'root.squashfs'
            with sq.open('xb') as fp:
                subprocess.run(['tar', 'xOf', image, 'sysupgrade-' + board + '/root'], check=True, stdout=fp)
            subprocess.run(['unsquashfs', '-no-progress', '-no-xattrs', '-d', root, sq,
                            'lib/modules', 'etc/modules.d', 'usr/sbin/zte-fttrd',
                            'usr/libexec/g7615v2/openclash.env', 'etc/g7615v2-build'], check=True,
                           stdout=subprocess.DEVNULL)
            require((root / 'etc/g7615v2-build').read_bytes() ==
                    (tree / 'target/linux/zte/base-files/etc/g7615v2-build').read_bytes(), 'Mismatched build label')
        require([p.name for p in (root/'lib/modules').iterdir()] == ['7.4.0'], 'Mixed kernel releases')
        mods = root / 'lib/modules/7.4.0'
        mt = mods / 'mt7915e.ko'
        options = set(s.split(':', 1)[0] for s in command('modinfo', '-F', 'parm', mt).splitlines())
        for parameter in ['zte_woe_en', 'zte_woe_hw_reorder', 'zte_woe_reorder_heal', 'zte_woe_ps_clamp_kbps',
                          'zte_woe_dyn_amsdu_en', 'zte_woe_host_tok_cap_en', 'zte_woe_host_light_wmm_en']:
            require(parameter in options, 'Missing ' + parameter)
        require((root/'etc/modules.d/mt7915e').read_text().strip() == 'mt7915e', 'WOE parameters overridden')
        woe = (target / MT / 'mt7915/zte_woe.c').read_text()
        for key in options:
            if key in {'zte_woe_en', 'zte_woe_hw_reorder', 'zte_woe_reorder_heal', 'zte_woe_dyn_amsdu_en',
                       'zte_woe_host_tok_cap_en', 'zte_woe_host_light_wmm_en'}:
                require('bool ' + key + ' = true;' in woe, 'Unexpected default ' + key)
        require('uint zte_woe_ps_clamp_kbps = 512;' in woe, 'PS clamp changed')
        check_linkage(mods, (patchset/'Module.symvers').read_text().splitlines())
        imports = {line.split()[-1] for line in command('nm', '-u', mt).splitlines()
                   if re.search(r'\bU (zte_|woe_)', line)}
        exports = {line.split()[1] for line in (patchset/'Module.symvers').read_text().splitlines()
                   if line.split()[2] == 'drivers/net/ethernet/zte/npu'}
        require(len(imports) == 57 and not imports - exports and
                {'zte_woe_ba_downgrade_to_sw_ex', 'zte_wifi_note_sta_hw_active'} <= imports,
                f'WOE imports {len(imports)}, missing {imports-exports}')
        require(re.search(r'(?m)\bU vlan_uses_dev$', command('nm', '-u', mods / 'npu.ko')),
                'Missing VLAN domain check in packaged NPU')
        require(b'L1 recovery failed after' in mt.read_bytes() and
                b'no answer to the L1 SER request' in mt.read_bytes(), 'Missing MT7916 recovery paths')
        symbols = command('nm', '--defined-only', mods / 'npu.ko')
        for name in imports:
            require(re.search(r'(?m)\b' + re.escape(name) + r'$', symbols), 'Not in packaged NPU: ' + name)
        require(b'G7615V2 setup' in (root / 'usr/sbin/zte-fttrd').read_bytes(), 'Missing native receiver')
        print('PASS packaged wireless controls, driver defaults, 57 symbols in packaged NPU and G7615V2 FTTR')
        if not ram:
            expected = (HERE/'candidate.env').read_text().splitlines()[0]
            require(expected in (root/'usr/libexec/g7615v2/openclash.env').read_text().splitlines(), 'Wrong OTA ID')
            print('PASS', expected)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('tree', type=Path)
    parser.add_argument('--baseline', action='store_true', help='Exercise the locked 02 sources for comparison')
    args = parser.parse_args()
    tree = args.tree.resolve()
    target = tree/'build_dir/target-aarch64_cortex-a53_musl/linux-zte_zx279133'
    check_sources(target, args.baseline)
    linux = target / ('linux-7.3.10' if args.baseline else 'linux-7.4')
    require('CONFIG_HZ=100' in (linux / '.config').read_text().splitlines(), 'Check driver timer rate')
    test_logic(target / MT)
    if not args.baseline:
        profile = (tree / '.g7615v2-profile').read_text().strip()
        require(profile in ('sysupgrade', 'ram'), 'Unexpected build profile')
        suffix = 'initramfs.itb' if profile == 'ram' else 'squashfs-sysupgrade.bin'
        image = tree / ('bin/targets/zte/zx279133/istoreos-zte-zx279133-zte_g7615v2-' + suffix)
        check_package(tree, target, image, profile == 'ram')
