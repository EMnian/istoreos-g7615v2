# SPDX-License-Identifier: GPL-2.0-only
include $(TOPDIR)/rules.mk

BOARD:=zte
BOARDNAME:=ZTE SoCs
SUBTARGETS:=zx279133
FEATURES:=dt gpio ramdisk separate_ramdisk usb pci pcie
KERNEL_PATCHVER:=7.3
DEVICE_TYPE:=basic
SCAN_DEPS:=image/zte_g7615v2.mk

define Target/Description
  Build a G7615 V2 RAM image for the ZX279133.
endef

-include $(TOPDIR)/target/linux/zte/g7615v2-sysupgrade.mk
include $(INCLUDE_DIR)/target.mk

ZTE_NPU_FIRMWARE := $(TOPDIR)/package/firmware/zte/zx279133-npu.bin
KERNEL_FILE_DEPENDS += $(ZTE_NPU_FIRMWARE)

define Kernel/Prepare
	$(call Kernel/Prepare/Default)
	$(INSTALL_DIR) $(LINUX_DIR)/firmware/zte/zx279133
	$(CP) $(ZTE_NPU_FIRMWARE) $(LINUX_DIR)/firmware/zte/zx279133/mcode_intel.bin
endef

$(eval $(call BuildTarget))
