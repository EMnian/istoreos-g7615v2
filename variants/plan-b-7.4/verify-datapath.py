#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Compile the pinned FDB and radio recovery decisions with synthetic events."""
import argparse
import hashlib
import re
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent


def part(src, marker):
    if src.count(marker) != 1:
        raise ValueError('Expected one ' + marker)
    start = src.index(marker)
    depth = 0
    for i in range(src.index('{', start), len(src)):
        depth += (src[i] == '{') - (src[i] == '}')
        if not depth:
            return src[start:i + 1]
    raise ValueError('Unterminated block ' + marker)


def define(src, key):
    line, = re.findall(r'^#define\s+' + key + r'\s+[^\n]+', src, re.M)
    return line


def check(kernel, mt):
    # Reuse the packaging checks' source locks for all extracted code.
    import runpy
    radio_hashes = runpy.run_path(str(HERE / 'verify-radio.py'))['RECOVERY']
    drivers = {Path(rel).name: sha for sha, rel in
               (row.split() for row in (HERE / 'driver-sha256sums').read_text().splitlines())}

    def read(path, hashes):
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != hashes[path.name]:
            raise ValueError('Source mismatch: ' + path.name)
        return data.decode()
    zte = kernel / 'drivers/net/ethernet/zte'
    host = read(zte / 'zx279133-host.c', drivers)
    api = read(zte / 'zx279133-offload-api.c', drivers)
    mac, main, hdr, woe = [read(mt / 'mt7915' / n, radio_hashes)
                            for n in ('mac.c', 'main.c', 'mt7915.h', 'zte_woe.c')]
    reset = part(mac, 'void mt7915_mac_reset_work(')
    watchdog = part(woe, 'void mt7915_zte_woe_watchdog(')
    start = watchdog.index('req_at = ctx->ser_req_at;')
    stop = watchdog.index('if (!trip_fallback)', start)
    sections = {
        'LIMITS': '\n'.join(define(src, name) for src, name in (
            (host, 'ZX279133_L2_FDB_CACHE_MAX'), (host, 'ZX279133_L2_FDB_AGED_MAX'),
            (hdr, 'MT7915_RESET_TIMEOUT'), (woe, 'MT7915_ZTE_WOE_SER_WIN_JIFF'),
            (woe, 'MT7915_ZTE_WOE_SER_REQ_JIFF'), (woe, 'MT7915_ZTE_WOE_SER_WIN_MAX'))),
        'PORTS': part(api, 'bool zx279133_nppt_host_port_valid(') + '\n' +
                 part(api, 'bool zx279133_nppt_fdb_host_port('),
        'FDB': part(host, 'static unsigned int zx279133_l2_fdb_victim(') + '\n' +
               part(host, 'static int zx279133_hosts_fdb_event('),
        'L1': part(mac, 'static bool\nmt7915_wait_reset_state('),
        'STATION': part(main, 'static void mt7915_wait_l1_recovery(') + '\n' +
                   part(main, 'static int\nmt7915_sta_event_add('),
        'RECOVERY': reset[reset.index('bool dma_was_reset = false;'):
                          reset.index('if (dev_is_pci(dev->mt76.dev) && dev->hif2)')],
        'RESTART': part(reset, 'if (!recovered)'),
        'WATCHDOG': watchdog[start:stop],
    }
    template = (HERE / 'datapath-test.c.in').read_text()
    for key, value in sections.items():
        token = '@' + key + '@'
        if template.count(token) != 1:
            raise ValueError(key)
        template = template.replace(token, value)
    with tempfile.TemporaryDirectory(prefix='g7615v2-datapath-') as temp:
        Path(temp, 'test.c').write_text(template)
        subprocess.run(['cc', '-std=gnu11', '-Wall', '-Wextra', '-Werror', '-O1', '-g',
                        '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
                        '-fno-omit-frame-pointer', 'test.c', '-o', 'test'], cwd=temp, check=True)
        subprocess.run(['./test'], cwd=temp, check=True, timeout=15)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('linux', type=Path)
    cli.add_argument('mt76', type=Path)
    args = cli.parse_args()
    check(args.linux, args.mt76)
