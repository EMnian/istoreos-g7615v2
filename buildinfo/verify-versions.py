from pathlib import Path
import sys

original, manifest = Path(sys.argv[1]), Path(sys.argv[2])
def versions(file):
    lines = file.read_text().splitlines()
    result = dict(line.split(' - ', 1) for line in lines)
    assert len(lines) == len(result) == 348
    return result

before = versions(next(original.glob('*.manifest')))
after = versions(manifest)
assert after.keys() == before.keys()
expected = {
    'zte-fttrd': '1.0.0-r39',
    'luci-app-zte-fttr': '1.0.0-r18',
    'quickstart': '0.18.1-r1',
    'luci-app-quickstart': '0.18.1-r1',
}
ucode_version = '2026.07.09~b885dd0f'
for name, version in before.items():
    if name.startswith(('ucode', 'libucode')) and version == ucode_version + '-r5':
        expected[name] = ucode_version + '-r6'
changes = {name: version for name, version in after.items() if before[name] != version}
assert len(expected) == 15 and changes == expected, (changes, expected)
for name, version in sorted(changes.items()):
    print(f'{name}: {before[name]} -> {version}')
print('PASS: exact package selection and 15 intended package upgrades.')
