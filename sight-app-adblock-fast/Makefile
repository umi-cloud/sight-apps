# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 Adblock-Fast 应用（形态 1：独立 dnsmasq 模式 + HomeProxy sing-box 规则集协同模式）。

include $(TOPDIR)/rules.mk

PKG_NAME:=sight-app-adblock-fast
PKG_VERSION:=2.0.0
PKG_RELEASE:=1

SIGHT_APP_ID:=adblock-fast
SIGHT_APP_TITLE:=Adblock-Fast for Sight
SIGHT_APP_ARCH:=all
SIGHT_APP_DEPENDS:=+dnsmasq-full
SIGHT_APP_CONFLICTS:=luci-app-adblock-fast
SIGHT_APP_LICENSE:=GPL-2.0-only

define Package/sight-app-adblock-fast/description
  Lightweight DNS ad blocker for Sight supporting standalone dnsmasq filtering
  and automatic HomeProxy sing-box ruleset coordination to avoid DNS conflicts.
endef

define Package/sight-app-adblock-fast/conffiles
/etc/sight-adblock/config.json
endef

include ../sight-app.mk

# call BuildPackage - OpenWrt buildroot signature
