# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 HomeProxy 应用（形态 1：轻量编排，自有配置直出 sing-box JSON 与 nftables 规则）。

include $(TOPDIR)/rules.mk

PKG_NAME:=sight-homeproxy
PKG_VERSION:=2.5.0
PKG_RELEASE:=11

SIGHT_APP_ID:=homeproxy
SIGHT_APP_TITLE:=HomeProxy (sing-box) for Sight
SIGHT_APP_ARCH:=all
SIGHT_APP_DEPENDS:=+sing-box +firewall4 +kmod-nft-tproxy +kmod-tun +curl +ca-bundle +ip +ucode +ucode-mod-fs +ucode-mod-socket
SIGHT_APP_LICENSE:=GPL-2.0-only
SIGHT_APP_SHARED_UCODE:=1
SIGHT_APP_INIT_SCRIPT:=homeproxy
SIGHT_APP_PRERM_EXTRA:=/usr/libexec/sight/homeproxy cleanup-uninstall </dev/null >/dev/null 2>&1 || true

define Package/sight-homeproxy/description
  Lightweight HomeProxy orchestrator and Preact UI for Sight. Directly generates
  sing-box JSON and nftables rules from compact config with zero resident memory.
endef

define Package/sight-homeproxy/conffiles
/etc/sight-homeproxy/config.json
/etc/sight-homeproxy/nodes.json
/etc/sight-homeproxy/subscriptions.json
endef

include ../sight-app.mk

# call BuildPackage - OpenWrt buildroot signature
