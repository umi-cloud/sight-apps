# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 外部应用包（sight-<id>）公共 Makefile 片段。
#
# 包目录只需设置以下变量后 include ../sight-app.mk：
#   SIGHT_APP_ID          应用 ID（必填，须与目录名及 manifest.json 中的 id 一致，如 docker / homeproxy / adblock-fast）
#   SIGHT_APP_TITLE       包标题（必填）
#   SIGHT_APP_ARCH        包架构，默认 all（形态 1 编排类）；形态 2 微应用设为空以按目标架构编译
#   SIGHT_APP_DEPENDS     附加依赖；+sight 会自动附加
#   SIGHT_APP_MIN_SIGHT   所需最低 sight 宿主版本，默认 0.4.0
#   SIGHT_APP_CONFLICTS   互斥包（如对应的 luci-app-*）
#   SIGHT_APP_LICENSE     许可证，默认 GPL-2.0-only
#   SIGHT_APP_BINARY      可选，形态 2 预编译或构建出的微应用可执行路径（装到 /usr/libexec/sight/$(SIGHT_APP_ID)）
#
# 安装布局（方案 A）：
#   ./manifest.json  -> /usr/share/sight/apps/$(SIGHT_APP_ID).json
#   ./dist/web/*     -> /www/apps/$(SIGHT_APP_ID)/
#   ./root/*         -> /（含形态 1 后端脚本 /usr/libexec/sight/$(SIGHT_APP_ID)）

SIGHT_APP_MIN_SIGHT?=0.4.0
SIGHT_APP_LICENSE?=GPL-2.0-only
SIGHT_APP_ARCH?=all

PKG_LICENSE:=$(SIGHT_APP_LICENSE)
PKG_LICENSE_FILES:=LICENSE

include $(INCLUDE_DIR)/package.mk

define Package/$(PKG_NAME)
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=$(SIGHT_APP_TITLE)
  $(if $(SIGHT_APP_ARCH),PKGARCH:=$(SIGHT_APP_ARCH))
  EXTRA_DEPENDS:=sight (>=$(SIGHT_APP_MIN_SIGHT))
  DEPENDS:=+sight $(SIGHT_APP_DEPENDS)
  CONFLICTS:=$(SIGHT_APP_CONFLICTS)
endef

ifndef Package/$(PKG_NAME)/description
define Package/$(PKG_NAME)/description
  $(SIGHT_APP_TITLE).
endef
endif

ifndef Build/Compile
define Build/Compile
endef
endif

define Package/$(PKG_NAME)/install
	$(INSTALL_DIR) $(1)/usr/share/sight/apps
	$(INSTALL_DATA) ./manifest.json $(1)/usr/share/sight/apps/$(SIGHT_APP_ID).json
	$(INSTALL_DIR) $(1)/www/apps/$(SIGHT_APP_ID)
	$(CP) ./dist/web/* $(1)/www/apps/$(SIGHT_APP_ID)/
	if [ -d ./root ]; then \
		$(CP) ./root/* $(1)/; \
	fi
	if [ -n "$(SIGHT_APP_BINARY)" ] && [ -f "$(SIGHT_APP_BINARY)" ]; then \
		$(INSTALL_DIR) $(1)/usr/libexec/sight; \
		$(INSTALL_BIN) "$(SIGHT_APP_BINARY)" $(1)/usr/libexec/sight/$(SIGHT_APP_ID); \
	fi
endef

# 安装与卸载后通知 sightd 热重载应用清单，不中断会话
define Package/$(PKG_NAME)/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || { killall -HUP sightd 2>/dev/null || /etc/init.d/sight reload 2>/dev/null || true; }
exit 0
endef

define Package/$(PKG_NAME)/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || { killall -HUP sightd 2>/dev/null || /etc/init.d/sight reload 2>/dev/null || true; }
exit 0
endef

$(eval $(call BuildPackage,$(PKG_NAME)))
