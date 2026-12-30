#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Offline tests. nft and uci are mocked and only an isolated PATH is visible."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
FILES = HERE / "package/files"
TABLE = "zte_fttr_dhcp_guard"
RULE = ('add rule bridge zte_fttr_dhcp_guard downstream_replies iifname "fttr0" '
        'meta ibrname "br-lan" ether type ip ip protocol udp udp sport 67 udp dport 68 '
        '@th,64,8 2 @th,1952,32 0x63825363 counter drop comment "fttr-bootreply-v1"')
ON = ("on", "--confirm-fttr0-br-lan")
UCI = r"""#!/bin/sh
[ "$1" = -q ] || exit 90
key=${3%%=*}
case "$key" in
    fttr_dhcp_guard|fttr_dhcp_guard.main|fttr_dhcp_guard.main.enabled|fttr_dhcp_guard.main.confirm) ;;
    *) exit 90 ;;
esac
case "$2" in
    get)
        if [ "$key" = fttr_dhcp_guard.main ]; then echo guard; exit; fi
        [ -f "$key" ] || exit 1
        cat "$key" ;;
    changes) printf '%s' "${PENDING-}" ;;
    set) printf '%s' "${3#*=}" >"$key.tmp" ;;
    commit)
        [ -z "${BAD_COMMIT-}" ] || exit 1
        for key in fttr_dhcp_guard.main.enabled fttr_dhcp_guard.main.confirm; do
            mv "$key.tmp" "$key" || exit 1
        done ;;
    revert) rm -f fttr_dhcp_guard.main.enabled.tmp fttr_dhcp_guard.main.confirm.tmp ;;
    *) exit 90 ;;
esac
"""
NFT = r"""#!/bin/sh
echo "$*" >>calls
case "$*" in
    'list tables bridge')
        [ -z "${BAD_QUERY-}" ] || exit 1
        echo 'table bridge keep_other'
        if [ -e live ]; then echo 'table bridge zte_fttr_dhcp_guard'; fi ;;
    '-a -n list table bridge zte_fttr_dhcp_guard')
        cat live ;;
    '-f -')
        cat > transaction
        [ -z "${BAD_CREATE-}" ] && [ ! -e live ] || exit 1
        cat > live <<'END'
table bridge zte_fttr_dhcp_guard { # handle 42
	comment "zte-fttr-dhcp-guard:v1"
	chain downstream_replies { # handle 1
		type filter hook prerouting priority -310; policy accept;
		iifname "fttr0" meta ibrname "br-lan" counter packets 13 bytes 5417 drop comment "fttr-bootreply-v1" # handle 2
	}
}
END
        ;;
    'delete table bridge handle 42')
        [ -z "${BAD_DELETE-}" ] && [ -e live ] || exit 1
        rm live ;;
    *) echo "unexpected nft: $*" >&2; exit 90 ;;
esac
"""


def executable(path, text):
    path.write_text(text)
    path.chmod(0o755)


def test(root):
    zte = root / 'package/zte'
    (zte / 'zte-fttrd').mkdir(parents=True)
    (zte / 'zte-fttrd/Makefile').write_text('# untouched\n')
    package = zte / 'zte-fttr-dhcp-guard'
    command = ['python3', '-B', str(HERE / 'prepare.py'), str(zte)]
    subprocess.run(command, check=True)
    assert subprocess.run(command, capture_output=True).returncode
    assert (zte / 'zte-fttrd/Makefile').read_text() == '# untouched\n'
    for src in FILES.iterdir():
        assert src.read_bytes() == (package / 'files' / src.name).read_bytes()
    print('PASS isolated install and duplicate rejection')

    bin_dir = root / 'bin'
    bin_dir.mkdir()
    for tool in ['awk', 'grep', 'mkdir', 'rmdir', 'cat', 'mv', 'rm']:
        (bin_dir / tool).symlink_to(shutil.which(tool))
    executable(bin_dir / 'uci', UCI)
    executable(bin_dir / 'nft', NFT)
    cli = bin_dir / 'fttr-dhcp-guard'
    body = (FILES / cli.name).read_text()
    assert body.count('/var/lock') == 2 and '/usr/' not in body and '/sbin/' not in body
    executable(cli, body.replace('/var/lock', 'locks'))
    init = (FILES / 'fttr-dhcp-guard.init').read_text()
    assert init.count('/usr/sbin/fttr-dhcp-guard') == 3 and 'START=21' in init
    executable(root / 'init', 'extra_command() { :; }\n' +
               init.replace('/usr/sbin/fttr-dhcp-guard', cli.name) + '\n"$1"\n')
    env = {'PATH':str(bin_dir), 'LC_ALL':'C'}

    def run(*args, rc=0, init=False, **flags):
        cmd = ['/bin/sh', './init'] if init else [str(cli)]
        p = subprocess.run(cmd + list(args), env=dict(env, **flags), cwd=root,
                           text=True, capture_output=True)
        assert p.returncode == rc, (cmd, args, p.returncode, p.stdout, p.stderr)
        return p.stdout

    calls = root / 'calls'
    live = root / 'live'
    enabled = root / 'fttr_dhcp_guard.main.enabled'
    confirm = root / 'fttr_dhcp_guard.main.confirm'
    config = (FILES / 'fttr_dhcp_guard').read_text()
    assert "option enabled '0'" in config and "option confirm 'off'" in config
    enabled.write_text('0')
    confirm.write_text('off')
    run('start', init=True)
    assert not live.exists() and calls.read_text() == 'list tables bridge\n'
    run('on', rc=2)
    run('on', '--typo', rc=2)
    run('on', ON[1], 'extra', rc=2)
    run('off', 'unexpected', rc=2)
    enabled.write_text('1')
    run('apply', rc=1)
    enabled.write_text('0')
    assert not live.exists() and not (root / 'transaction').exists()
    print('PASS default-off boot, double confirmation and invalid invocation rejection')

    run(*ON)
    assert enabled.read_text() == '1' and confirm.read_text() == 'fttr0-br-lan'
    assert (root / 'transaction').read_text().splitlines() == [
        'create table bridge zte_fttr_dhcp_guard { comment "zte-fttr-dhcp-guard:v1"; }',
        'add chain bridge zte_fttr_dhcp_guard downstream_replies { type filter hook prerouting priority -310; policy accept; }',
        RULE
    ]
    assert 'counter packets 13 bytes 5417' in run('status', init=True)
    run('reload', init=True)
    run('restart', init=True)
    assert calls.read_text().count('-f -\n') == 1
    run('stop', init=True)
    assert not live.exists() and enabled.read_text() == '1'
    run('start', init=True)
    assert live.exists()
    run('off')
    run('off')
    assert enabled.read_text() == '0' and confirm.read_text() == 'off' and not live.exists()
    print('PASS exact bridge/port/IPv4 rule, reload counters, restart, stop, boot and persistent off')

    run(*ON, BAD_CREATE='yes', rc=1)
    assert not live.exists() and enabled.read_text() == '0'
    run(*ON, BAD_COMMIT='yes', rc=1)
    assert not live.exists() and enabled.read_text() == '0'
    run(*ON, PENDING='yes', rc=1)
    assert not live.exists()
    run(*ON)
    run('off', BAD_DELETE='yes', rc=1)
    assert enabled.read_text() == '0' and live.exists()
    run('apply')
    assert not live.exists()
    run(*ON)
    run('off', BAD_COMMIT='yes', rc=1)
    assert enabled.read_text() == '1' and not live.exists()
    run('off')
    run('apply', BAD_QUERY='yes', rc=1)
    print('PASS nft and storage failures, rollback and retry removal')

    run(*ON)
    confirm.unlink()
    run('apply', rc=1)
    assert not live.exists()
    run('off')
    foreign = 'table bridge zte_fttr_dhcp_guard { # handle 42\n\tcomment "someone-else"\n}\n'
    live.write_text(foreign)
    run('off',rc=1)
    run('stop',rc=1)
    run(*ON,rc=1)
    assert live.read_text() == foreign
    (root / 'locks/fttr-dhcp-guard.lock').mkdir()
    run('stop',rc=1)
    assert (root / 'locks/fttr-dhcp-guard.lock').exists()
    assert 'keep_other' not in calls.read_text()
    print('PASS invalid configuration cleanup, foreign ownership and concurrent operation rejection')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(dir=HERE, prefix='.test-') as tmp:
        test(Path(tmp))
