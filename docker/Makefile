# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 Docker 微应用（形态 2：按需 Socket Activation Rust 后端 + Preact ESM 前端）。

include $(TOPDIR)/rules.mk

PKG_NAME:=sight-docker
PKG_VERSION:=2.5.0
PKG_RELEASE:=20

SIGHT_APP_ID:=docker
SIGHT_APP_TITLE:=Docker for Sight
SIGHT_APP_ARCH?=
SIGHT_APP_DEPENDS:=@aarch64 +dockerd +docker
SIGHT_APP_LICENSE:=GPL-2.0-only
SIGHT_APP_BINARY:=./dist/aarch64-unknown-linux-musl/docker
SIGHT_APP_POSTINST_EXTRA:=/etc/init.d/firewall reload >/dev/null 2>&1 || true
SIGHT_APP_POSTRM_EXTRA:=/etc/init.d/firewall reload >/dev/null 2>&1 || true

define Package/sight-docker/description
  Manage Docker containers, images, networks, Compose stacks, live logs,
  and interactive exec terminals from Sight.
endef

include ../sight-app.mk

# call BuildPackage - OpenWrt buildroot signature
