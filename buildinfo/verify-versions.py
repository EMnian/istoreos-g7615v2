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
    'g7615v2-openclash': '1.19.36-r3',
    'zte-fttrd': '1.0.0-r40',
    'luci-app-zte-fttr': '1.0.0-r19',
    'quickstart': '0.19.4-r1',
    'luci-app-quickstart': '0.19.4-r1',
    'luci-i18n-quickstart-zh-cn': '26.365.18622~bea5773',
}
changes = {name: version for name, version in after.items() if before[name] != version}
assert len(expected) == 6 and changes == expected, (changes, expected)
for name, version in sorted(changes.items()):
    print(f'{name}: {before[name]} -> {version}')
print('PASS: exact package selection and 6 intended package upgrades.')
