#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only

"""Disable onboard NAND in the RAM test copy of the G7615 V2 device tree."""

from __future__ import annotations

import argparse
from pathlib import Path
import re


def protect_partition(match: re.Match[str]) -> str:
    header = match['header']
    body = re.sub(r'(?m)^[ \t]*compatible = "linux,ubi";\n', '', match['body'])
    if not re.search(r'(?m)^[ \t]*read-only;$', body):
        body += f"{match['indent']}\tread-only;\n"
    return header + body + match['end']


def prepare_dts(source: str) -> str:
    if not re.search(r'(?m)^[ \t]*compatible = "zte,g7615v2",', source):
        raise ValueError('Expected the ZXHN G7615 V2 device tree')

    spi_flash = list(re.finditer(r'(?ms)^&spifc \{\n(?P<body>.*?)^\};$', source))
    if len(spi_flash) != 1 or re.search(r'(?m)^&nand\s*\{', source):
        raise ValueError('Unexpected NAND definitions in G7615 V2 device tree')

    block = spi_flash[0]
    original = block['body']
    if 'compatible = "spi-nand";' not in original or 'partitions-only;' not in original:
        raise ValueError('Expected G7615 V2 SPI NAND with fixed partitions')

    body, status_count = re.subn(
        r'(?m)^(\tstatus = )"(?:okay|disabled)";$', r'\1"disabled";', original
    )
    partitions = (
        r'(?ms)(?P<header>^(?P<indent>[ \t]*)partition@[0-9a-f]+ \{\n)'
        r'(?P<body>.*?)(?P<end>^(?P=indent)\};$)'
    )
    expected_count = len(re.findall(r'(?m)^[ \t]*partition@[^\s{]+', body))
    body, partition_count = re.subn(partitions, protect_partition, body)
    if status_count != 1 or not partition_count or partition_count != expected_count:
        raise ValueError('Could not protect all G7615 V2 NAND partitions')
    if re.search(r'(?m)^[ \t]*compatible\s*=.*"linux,ubi"', body):
        raise ValueError('G7615 V2 device tree still declares UBI')

    return source[:block.start('body')] + body + source[block.end('body'):]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('board_dts', type=Path)
    args = parser.parse_args()
    try:
        source = args.board_dts.read_text(encoding='utf-8')
        protected = prepare_dts(source)
        args.board_dts.write_text(protected, encoding='utf-8')
    except (OSError, ValueError) as error:
        parser.exit(1, f'{args.board_dts}: {error}\n')


if __name__ == '__main__':
    main()
