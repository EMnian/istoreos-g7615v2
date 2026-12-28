#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail

if [[ $# != 2 ]]; then
    echo "usage: $0 <istoreos-build-tree> <zwrt-donor-tree>" >&2
    exit 2
fi

exec python3 - "$1" "$2" <<'PY'
from pathlib import Path
import shutil
import sys


build, donor = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
if build == donor or not (build / ".g7615v2-build-tree").is_file():
    raise SystemExit("Expected a dedicated build tree created by prepare-tree.sh")
if not (donor / "target/linux/zte/zx279133/config-7.3").is_file():
    raise SystemExit("Expected a ZWRT donor tree with Linux 7.3 support")


def replace_once(text, old, new, name):
    if new in text:
        return text
    if text.count(old) != 1:
        raise SystemExit(f"Unexpected definition in {name}")
    return text.replace(old, new, 1)


def definition(text, name):
    first = text.index(f"define {name}\n")
    last = text.index("endef\n", first) + len("endef\n")
    return text[first:last]


def use_donor_definition(text, donor_text, name):
    version_guard = "ifeq ($(KERNEL_PATCHVER),7.3)\n"
    donor_code = definition(donor_text, name)
    if version_guard + donor_code in text:
        return text
    original = definition(text, name)
    guarded = f"{version_guard}{donor_code}else\n{original}endif\n"
    return replace_once(text, original, guarded, name)


kernel = build / "include/kernel.mk"
kernel_text = replace_once(
    kernel.read_text(),
    "\tcmd_syscalls= \\\n",
    "\t$(if $(filter 7.3,$(KERNEL_PATCHVER)),,cmd_syscalls=) \\\n",
    str(kernel),
)
kernel_text = use_donor_definition(
    kernel_text,
    (donor / "include/kernel.mk").read_text(),
    "collect_module_symvers",
)

kernel_defaults = build / "include/kernel-defaults.mk"
donor_defaults = (donor / "include/kernel-defaults.mk").read_text()
defaults_text = use_donor_definition(
    kernel_defaults.read_text(), donor_defaults, "Kernel/SetInitramfs"
)
panic_start = donor_defaults.index("\t$(if $(call kernel_patchver_ge,7.3),sed -i")
panic_end = donor_defaults.index("\n", donor_defaults.index("$(LINUX_DIR)/.config.target)", panic_start)) + 1
panic_conversion = donor_defaults[panic_start:panic_end]
config_marker = '\techo "# CONFIG_KALLSYMS_EXTRA_PASS is not set" >> $(LINUX_DIR)/.config.target\n'
defaults_text = replace_once(
    defaults_text,
    config_marker,
    panic_conversion + config_marker,
    str(kernel_defaults),
)

image = build / "include/image.mk"
dtc_marker = "DTC_FLAGS += $(DTC_WARN_FLAGS)\n"
dtc_fix = (
    "# Linux 7.3's bundled dtc removed this warning flag.\n"
    "ifeq ($(BOARD):$(KERNEL_PATCHVER),zte:7.3)\n"
    "  DTC_WARN_FLAGS := $(filter-out -Wno-graph_child_address,$(DTC_WARN_FLAGS))\n"
    "endif\n\n"
)
image_text = replace_once(image.read_text(), dtc_marker, dtc_fix + dtc_marker, str(image))

kernel_packages = build / "package/kernel/linux/Makefile"
package_text = replace_once(
    kernel_packages.read_text(),
    "SCAN_DEPS=modules/*.mk ",
    "SCAN_DEPS=modules/*.mk modules-7.3/*.mk ",
    str(kernel_packages),
)
include_modules = "include $(sort $(wildcard ./modules/*.mk))\n"
module_overrides = (
    "# Package metadata is scanned before the ZTE kernel is selected.\n"
    "ifneq ($(filter 1 7.3,$(DUMP) $(KERNEL_PATCHVER)),)\n"
    "  modules_73 := $(sort $(notdir $(wildcard ./modules/*.mk ./modules-7.3/*.mk)))\n"
    "  include $(foreach m,$(modules_73),$(firstword $(wildcard ./modules-7.3/$(m) ./modules/$(m))))\n"
    "else\n"
    f"{include_modules}endif\n"
)
package_text = replace_once(package_text, include_modules, module_overrides, str(kernel_packages))

generic = Path("target/linux/generic")
modules = Path("package/kernel/linux/modules")
gpio_button = Path("package/kernel/gpio-button-hotplug/src/gpio-button-hotplug.c")
files = [
    # Linux 7.3 uses platform_driver.remove and descriptor-based GPIO polarity.
    (gpio_button, gpio_button),
    *((generic / name, generic / name) for name in ("kernel-7.3", "config-7.3")),
    *((modules / name, modules.with_name("modules-7.3") / name) for name in (
        "crypto.mk", "fs.mk", "hwmon.mk", "lib.mk", "netdevices.mk",
        "netfilter.mk", "netsupport.mk", "other.mk", "usb.mk", "zte.mk",
    )),
]
directories = [
    generic / "pending-7.3",
    # The ZTE wireless offload patches pair these versions in the G7615 V2 tree.
    Path("package/kernel/mac80211"),
    Path("package/kernel/mt76"),
]

for origin, _ in files:
    if not (donor / origin).is_file():
        raise SystemExit(f"Missing ZWRT file: {origin}")
for directory in directories:
    if not (donor / directory).is_dir():
        raise SystemExit(f"Missing ZWRT directory: {directory}")

for origin, relative in files:
    destination = build / relative
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(donor / origin, destination)
for directory in directories:
    destination = build / directory
    if destination.exists():
        shutil.rmtree(destination)
    shutil.copytree(donor / directory, destination, symlinks=True)

kernel.write_text(kernel_text)
kernel_defaults.write_text(defaults_text)
image.write_text(image_text)
kernel_packages.write_text(package_text)
PY
