# SPDX-License-Identifier: GPL-2.0-only
#
# Sight v1.0.0 外部应用包（sight-<id>）公共 Makefile 片段。
#
# 包目录设置以下变量后 include ../sight-app.mk：
#   SIGHT_APP_ID           应用 ID（必填，须与目录名及 manifest.json 中的 id 一致）
#   SIGHT_APP_TITLE        包标题（必填）
#   SIGHT_APP_ARCH         包架构，默认 all（形态 1 编排类）；形态 2 微应用由构包脚本注入目标架构
#   SIGHT_APP_DEPENDS      附加依赖；+sight 会自动附加
#   SIGHT_APP_MIN_SIGHT    所需最低 sight 宿主版本，默认 0.5.0
#   SIGHT_APP_LICENSE      许可证，默认 GPL-2.0-only
#   SIGHT_APP_BINARY       可选，形态 2 预编译可执行路径（装到 /usr/libexec/sight/$(SIGHT_APP_ID)，缺失时直接失败）
#   SIGHT_APP_BUNDLED_BIN  可选，附加内置二进制源路径（配合 SIGHT_APP_BUNDLED_DST 安装到独立路径）
#   SIGHT_APP_BUNDLED_DST  可选，SIGHT_APP_BUNDLED_BIN 的包内绝对目标路径（如 /usr/libexec/sight/aria2c）
#   SIGHT_APP_SHARED_UCODE 设为 1 时将仓库 shared/ucode/*.uc 打包至 /usr/share/sight/$(SIGHT_APP_ID)/
#   SIGHT_APP_INIT_SCRIPT  可选，对应的 /etc/init.d/<name> 脚本名（postinst 自动 enable，prerm 自动 stop + disable）
#   SIGHT_APP_POSTINST_EXTRA 可选，安装/升级后附加命令（单行 POSIX sh）
#   SIGHT_APP_PRERM_EXTRA  可选，卸载前附加清理命令（单行 POSIX sh）
#   SIGHT_APP_POSTRM_EXTRA 可选，卸载后附加清理命令（单行 POSIX sh）

SIGHT_APPS_ROOT:=$(realpath $(dir $(lastword $(MAKEFILE_LIST))))
SIGHT_APP_MIN_SIGHT?=0.5.0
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
endef

ifndef Package/$(PKG_NAME)/description
define Package/$(PKG_NAME)/description
  $(SIGHT_APP_TITLE).
endef
endif

define Build/Compile
endef

define Package/$(PKG_NAME)/install
	$(INSTALL_DIR) $(1)/usr/share/sight/apps
	$(INSTALL_DATA) ./manifest.json $(1)/usr/share/sight/apps/$(SIGHT_APP_ID).json
	$(INSTALL_DIR) $(1)/www/apps/$(SIGHT_APP_ID)
	$(CP) ./dist/web/* $(1)/www/apps/$(SIGHT_APP_ID)/
	if [ -d ./root ]; then \
		$(CP) ./root/* $(1)/; \
	fi
	if [ "$(SIGHT_APP_SHARED_UCODE)" = "1" ]; then \
		test -d "$(SIGHT_APPS_ROOT)/shared/ucode" || { echo "ERROR: missing shared/ucode in $(SIGHT_APPS_ROOT)" >&2; exit 1; }; \
		$(INSTALL_DIR) $(1)/usr/share/sight/$(SIGHT_APP_ID); \
		$(CP) "$(SIGHT_APPS_ROOT)/shared/ucode"/*.uc $(1)/usr/share/sight/$(SIGHT_APP_ID)/; \
	fi
	if [ -n "$(SIGHT_APP_BINARY)" ]; then \
		test -f "$(SIGHT_APP_BINARY)" || { echo "ERROR: missing SIGHT_APP_BINARY $(SIGHT_APP_BINARY)" >&2; exit 1; }; \
		$(INSTALL_DIR) $(1)/usr/libexec/sight; \
		$(INSTALL_BIN) "$(SIGHT_APP_BINARY)" $(1)/usr/libexec/sight/$(SIGHT_APP_ID); \
	fi
	if [ -n "$(SIGHT_APP_BUNDLED_BIN)" ]; then \
		test -f "$(SIGHT_APP_BUNDLED_BIN)" || { echo "ERROR: missing SIGHT_APP_BUNDLED_BIN $(SIGHT_APP_BUNDLED_BIN)" >&2; exit 1; }; \
		test -n "$(SIGHT_APP_BUNDLED_DST)" || { echo "ERROR: missing SIGHT_APP_BUNDLED_DST" >&2; exit 1; }; \
		$(INSTALL_DIR) $(1)$(dir $(SIGHT_APP_BUNDLED_DST)); \
		$(INSTALL_BIN) "$(SIGHT_APP_BUNDLED_BIN)" "$(1)$(SIGHT_APP_BUNDLED_DST)"; \
	fi
endef

# 安装/升级后注册开机自启并通知 sightd 热重载应用清单，不中断会话
define Package/$(PKG_NAME)/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
if [ -n "$(SIGHT_APP_INIT_SCRIPT)" ] && [ -x "/etc/init.d/$(SIGHT_APP_INIT_SCRIPT)" ]; then
	/etc/init.d/$(SIGHT_APP_INIT_SCRIPT) enable 2>/dev/null || true
fi
$(SIGHT_APP_POSTINST_EXTRA)
killall -HUP sightd 2>/dev/null || /etc/init.d/sight reload 2>/dev/null || true
exit 0
endef

# 卸载前安全停服并执行应用专属清理（不作用于升级路径）
define Package/$(PKG_NAME)/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
if [ -n "$(SIGHT_APP_INIT_SCRIPT)" ] && [ -x "/etc/init.d/$(SIGHT_APP_INIT_SCRIPT)" ]; then
	/etc/init.d/$(SIGHT_APP_INIT_SCRIPT) stop 2>/dev/null || true
	/etc/init.d/$(SIGHT_APP_INIT_SCRIPT) disable 2>/dev/null || true
fi
$(SIGHT_APP_PRERM_EXTRA)
exit 0
endef

# 卸载后清理残留并通知 sightd 刷新应用清单
define Package/$(PKG_NAME)/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
$(SIGHT_APP_POSTRM_EXTRA)
killall -HUP sightd 2>/dev/null || /etc/init.d/sight reload 2>/dev/null || true
exit 0
endef

$(eval $(call BuildPackage,$(PKG_NAME)))
