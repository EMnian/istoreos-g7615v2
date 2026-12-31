# SPDX-License-Identifier: GPL-2.0-only
include $(TOPDIR)/rules.mk
include $(CURDIR)/openclash.env

PKG_NAME:=g7615v2-openclash
PKG_VERSION:=$(MIHOMO_VERSION)
PKG_RELEASE:=3
PKG_FILE_DEPENDS:=$(CURDIR)/src $(CURDIR)/files
PKG_LICENSE:=GPL-3.0-only
PKG_FLAGS:=nonshared

include $(INCLUDE_DIR)/package.mk

# The upstream ARM64 binary is already stripped. Preserve the verified bytes.
RSTRIP:=:

define Package/g7615v2-openclash
  SECTION:=net
  CATEGORY:=Network
  TITLE:=G7615V2 Mihomo core, WAN test and GitHub Releases updater
  DEPENDS:=@TARGET_zte_zx279133 +luci-app-openclash +usign +curl +libcurl +ca-bundle +luci-compat
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CPPFLAGS) $(TARGET_CFLAGS) -std=gnu11 -Wall -Wextra \
		$(CURDIR)/src/wan-speed.c $(TARGET_LDFLAGS) -lcurl -o $(PKG_BUILD_DIR)/wan-speed
	$(TARGET_CROSS)strip --strip-unneeded $(PKG_BUILD_DIR)/wan-speed
endef

define Package/g7615v2-openclash/conffiles
/etc/config/g7615ota
endef

define Package/g7615v2-openclash/install
	$(INSTALL_DIR) $(1)/usr/libexec/g7615v2 $(1)/etc/openclash/core
	$(INSTALL_BIN) ./mihomo $(1)/usr/libexec/g7615v2/mihomo
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/wan-speed $(1)/usr/libexec/g7615v2/wan-speed
	$(INSTALL_DATA) ./openclash.env $(1)/usr/libexec/g7615v2/openclash.env
	$(INSTALL_DATA) ./ota-release.pub $(1)/usr/libexec/g7615v2/ota-release.pub
	$(LN) /usr/libexec/g7615v2/mihomo $(1)/etc/openclash/core/clash_meta
	$(CP) ./files/. $(1)/
endef

$(eval $(call BuildPackage,g7615v2-openclash))
