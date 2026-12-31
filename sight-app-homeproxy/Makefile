# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 HomeProxy 应用（形态 1：轻量编排，自有配置直出 sing-box JSON 与 nftables 规则）。

include $(TOPDIR)/rules.mk

PKG_NAME:=sight-app-homeproxy
PKG_VERSION:=2.0.0
PKG_RELEASE:=1

SIGHT_APP_ID:=homeproxy
SIGHT_APP_TITLE:=HomeProxy (sing-box) for Sight
SIGHT_APP_ARCH:=all
SIGHT_APP_DEPENDS:=+sing-box +firewall4 +kmod-nft-tproxy
SIGHT_APP_CONFLICTS:=luci-app-homeproxy
SIGHT_APP_LICENSE:=GPL-2.0-only

define Package/sight-app-homeproxy/description
  Lightweight HomeProxy orchestrator and Preact UI for Sight. Directly generates
  sing-box JSON and nftables rules from compact config with zero resident memory.
endef

define Package/sight-app-homeproxy/conffiles
/etc/sight-homeproxy/config.json
/etc/sight-homeproxy/ruleset/
endef

include ../sight-app.mk

# call BuildPackage - OpenWrt buildroot signature
