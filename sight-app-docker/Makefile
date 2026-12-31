# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 Docker 微应用（形态 2：按需 Socket Activation Rust 后端 + Preact ESM 前端）。

include $(TOPDIR)/rules.mk

PKG_NAME:=sight-app-docker
PKG_VERSION:=2.0.0
PKG_RELEASE:=1

SIGHT_APP_ID:=docker
SIGHT_APP_TITLE:=Docker micro-app for Sight
SIGHT_APP_ARCH:=
SIGHT_APP_DEPENDS:=@(aarch64||arm||x86_64) +dockerd +docker
SIGHT_APP_CONFLICTS:=luci-app-dockerman
SIGHT_APP_LICENSE:=GPL-2.0-only
SIGHT_APP_BINARY:=./dist/aarch64-unknown-linux-musl/sight-app-docker

define Package/sight-app-docker/description
  Manage Docker containers, images, networks, Compose stacks, live logs,
  and interactive exec terminals from Sight via an on-demand Rust UDS micro-app.
endef

include ../sight-app.mk

# call BuildPackage - OpenWrt buildroot signature
