# SPDX-License-Identifier: GPL-2.0-only
define Device/zte_g7615v2
  DEVICE_VENDOR := ZTE
  DEVICE_MODEL := ZXHN G7615V2
  DEVICE_DTS := zx279133-zte-g7615v2
  DEVICE_DTS_CONFIG := config-1
  SUPPORTED_DEVICES := zte,g7615v2 zte,zxhn-g7615v2
  DEVICE_PACKAGES := -mtd
  KERNEL_INITRAMFS = kernel-bin | gzip | fit gzip $$(KDIR)/image-$$(DEVICE_DTS).dtb with-initrd
  IMAGES :=
endef
TARGET_DEVICES += zte_g7615v2
