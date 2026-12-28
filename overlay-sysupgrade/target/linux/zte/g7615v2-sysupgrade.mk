# SPDX-License-Identifier: GPL-2.0-only
FEATURES:=dt gpio squashfs nand usb pci pcie
DEVICE_TYPE:=router
define Target/Description
  Build an iStoreOS sysupgrade for the existing G7615 V2 kernel/UBI layout.
endef
