# SPDX-License-Identifier: GPL-2.0-only
include $(TOPDIR)/rules.mk

PKG_NAME:=zte-fttr-dhcp-guard
PKG_VERSION:=1.0.0
PKG_RELEASE:=2
PKG_LICENSE:=GPL-2.0-only
PKG_FILE_DEPENDS:=$(CURDIR)/files

include $(INCLUDE_DIR)/package.mk

define Package/zte-fttr-dhcp-guard
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=PON & Optical
  TITLE:=Opt-in FTTR bridge DHCPv4 reply guard
  DEPENDS:=+kmod-nft-bridge +nftables-json +uci +rpcd-mod-ucode +luci-base
  PKGARCH:=all
endef

define Package/zte-fttr-dhcp-guard/conffiles
/etc/config/fttr_dhcp_guard
endef

define Build/Compile
endef

define Package/zte-fttr-dhcp-guard/install
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d $(1)/usr/sbin
	$(INSTALL_CONF) ./files/fttr_dhcp_guard $(1)/etc/config/fttr_dhcp_guard
	$(INSTALL_BIN) ./files/fttr-dhcp-guard.init $(1)/etc/init.d/fttr-dhcp-guard
	$(INSTALL_BIN) ./files/fttr-dhcp-guard $(1)/usr/sbin/fttr-dhcp-guard
	$(INSTALL_BIN) ./files/fttr-dhcp-meter $(1)/usr/sbin/fttr-dhcp-meter
	$(INSTALL_DIR) $(1)/usr/share/rpcd/ucode $(1)/usr/share/rpcd/acl.d $(1)/usr/share/luci/menu.d $(1)/www/luci-static/resources/view/zte-fttr
	$(INSTALL_DATA) ./files/luci.zte_fttr_dhcp $(1)/usr/share/rpcd/ucode/luci.zte_fttr_dhcp
	$(INSTALL_DATA) ./files/acl.json $(1)/usr/share/rpcd/acl.d/luci-app-zte-fttr-dhcp.json
	$(INSTALL_DATA) ./files/menu.json $(1)/usr/share/luci/menu.d/luci-app-zte-fttr-dhcp.json
	$(INSTALL_DATA) ./files/dhcp.js $(1)/www/luci-static/resources/view/zte-fttr/dhcp.js
endef

$(eval $(call BuildPackage,zte-fttr-dhcp-guard))
