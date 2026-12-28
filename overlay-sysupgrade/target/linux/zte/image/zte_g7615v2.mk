# SPDX-License-Identifier: GPL-2.0-only
# Only for an existing OpenWrt kernel/ubi layout, never an OEM install.
define Device/zte_g7615v2
  DEVICE_VENDOR := ZTE
  DEVICE_MODEL := ZXHN G7615V2
  DEVICE_DTS := zx279133-zte-g7615v2
  DEVICE_DTS_CONFIG := config-1
  SUPPORTED_DEVICES := zte,g7615v2 zte,zxhn-g7615v2
  DEVICE_PACKAGES += nand-utils
  FILESYSTEMS := squashfs
  KERNEL_SIZE := 16384k
  KERNEL = kernel-bin | gzip | fit gzip $$(KDIR)/image-$$(DEVICE_DTS).dtb | check-size 16384k
  IMAGES := sysupgrade.bin
  IMAGE_METADATA := "g7615v2_upgrade": "ubi-root-first-v1"
  IMAGE/sysupgrade.bin := sysupgrade-tar | append-metadata
endef
TARGET_DEVICES += zte_g7615v2
