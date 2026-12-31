# SPDX-License-Identifier: GPL-2.0-only
"""Host-only model tests. Work on temporary copies, never open a network device."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent


def prepare_host(src, out):
    for part in ('src', 'tests'):
        shutil.copytree(src / part, out / part)
    if sys.platform != 'darwin':
        return
    # macOS has no PF_PACKET or linux/if_packet.h. No test calls the opener.
    omci = out / 'src/omci_olt.c'
    code = omci.read_text()
    first = code.index('int omci_olt_open(')
    last = code.index('static int omci_send_pdu(', first)
    omci.write_text(code[:first] + code[last:])
    for name in ('src/omci_olt.c', 'src/zx201_olt.c', 'tests/test_rereg.c'):
        file = out / name
        source = file.read_text()
        for header in ('linux/if_packet.h', 'linux/if_ether.h'):
            source = source.replace('#include <' + header + '>', '')
        source = source.replace('#include <endian.h>', '''#include <libkern/OSByteOrder.h>
#define le32toh OSSwapLittleToHostInt32
#define htole32 OSSwapHostToLittleInt32''')
        file.write_text(source)


def run(src):
    with tempfile.TemporaryDirectory(prefix='g1612-host-') as tmp:
        root = Path(tmp)
        prepare_host(src, root)
        flags = ['cc', '-std=gnu11', '-Wall', '-Wextra', '-Werror', '-O1', '-I.', '-Isrc',
                 '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
                 '-fno-omit-frame-pointer']
        tests = [('test-rereg', ['src/zx201_dba.c']), ('test-omci', [])]
        if 'zx201_olt_forget_onu' in (root / 'src/zx201_olt.c').read_text():
            tests.append(('test-forget', ['src/zx201_dba.c']))
        if 'omci_veip_req' in (root / 'src/omci_olt.c').read_text():
            tests.append(('test-veip', []))
        for test, extra in tests:
            subprocess.run(flags + [str(HERE / (test + '.c')), 'src/loid_auth.c', *extra,
                                    '-o', test], cwd=root, check=True)
            r = subprocess.run([str(root / test)], cwd=root, capture_output=True, text=True, timeout=120)
            if r.returncode:
                sys.exit((r.stdout + r.stderr)[-2400:])
            print('\n'.join(line for line in r.stdout.splitlines() if 'PASS:' in line or 'all passed' in line or 'send error' in line))


if __name__ == '__main__':
    run(Path(sys.argv[1]).resolve() / 'zte-fttrd')
