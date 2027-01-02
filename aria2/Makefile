# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 Aria2 离线下载应用（形态 1 ucode 编排 + 内置 OpenWrt SDK 编译的 aria2c）。

include $(TOPDIR)/rules.mk

PKG_NAME:=sight-aria2
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

SIGHT_APP_ID:=aria2
SIGHT_APP_TITLE:=Aria2 Offline Downloader for Sight
SIGHT_APP_ARCH?=
SIGHT_APP_DEPENDS:=@aarch64 +libstdcpp +zlib +libopenssl +libopenssl-legacy +ca-bundle +curl +ucode +ucode-mod-fs
SIGHT_APP_LICENSE:=GPL-2.0-only
SIGHT_APP_SHARED_UCODE:=1
SIGHT_APP_INIT_SCRIPT:=sight-aria2
SIGHT_APP_PRERM_EXTRA:=/usr/libexec/sight/aria2 cleanup </dev/null >/dev/null 2>&1 || true
SIGHT_APP_BUNDLED_BIN?=./dist/aarch64/aria2c
SIGHT_APP_BUNDLED_DST:=/usr/libexec/sight/aria2c

define Package/sight-aria2/description
  Multi-protocol offline downloader for Sight powered by Aria2. Supports
  multi-threaded HTTP/HTTPS direct links, magnet and torrent downloads,
  automatic BT tracker updates, and authenticated LAN JSON-RPC push.
endef

define Package/sight-aria2/conffiles
/etc/sight-aria2/config.json
/etc/sight-aria2/aria2.session
/etc/sight-aria2/trackers.txt
endef

# SDK 未同时编译 base 源中的 zlib / libopenssl，但运行时已通过 SIGHT_APP_DEPENDS 声明并由路由器源提供
define Package/sight-aria2/extra_provides
	echo libcrypto.so.3; echo libssl.so.3; echo libz.so.1;
endef

include ../sight-app.mk

# call BuildPackage - OpenWrt buildroot signature
