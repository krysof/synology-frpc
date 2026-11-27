```
  ██╗  ██╗  ██████╗   ██╗   ██╗  ███████╗   ██████╗
  ██║ ██╔╝  ██╔══██╗  ╚██╗ ██╔╝  ██╔════╝  ██╔═══██╗
  █████╔╝   ██████╔╝   ╚████╔╝   ███████╗  ██║   ██║
  ██╔═██╗   ██╔══██╗    ╚██╔╝    ╚════██║  ██║   ██║
  ██║  ██╗  ██║  ██║     ██║     ███████║  ╚██████╔╝
  ╚═╝  ╚═╝  ╚═╝  ╚═╝     ╚═╝     ╚══════╝   ╚═════╝
                      白 河 愁
```

# frpc for Synology

[简体中文](#简体中文) | [繁體中文](#繁體中文) | [English](#english) | [日本語](#日本語)

frpc ([fatedier/frp](https://github.com/fatedier/frp)) client package for Synology NAS, with a built-in web management panel.

---

### English

A Synology SPK package for frpc with a web-based management panel. Easily configure and manage frp client on your Synology NAS through a modern web UI.

### 简体中文

群晖 NAS 专用 frpc 安装包，内置 Web 管理面板。通过简洁的网页界面轻松配置和管理 frp 客户端，实现内网穿透。

### 繁體中文

群暉 NAS 專用 frpc 安裝套件，內建 Web 管理面板。透過簡潔的網頁介面輕鬆設定和管理 frp 用戶端，實現內網穿透。

### 日本語

Synology NAS 向け frpc パッケージ。Web 管理パネルを内蔵し、ブラウザから簡単に frp クライアントの設定・管理ができます。

---

## Features

- DSM-session-authenticated management UI (no separate TCP management listener)
- Proxy overview with client uptime, reported online count, and a searchable, protocol-filtered rule list
- Support TCP / UDP / HTTP / HTTPS / STCP / XTCP proxy types
- Start / Stop / Restart service control with real-time status & logs
- Form-based proxy rule editor and raw TOML config editor
- Config import / export
- Multi-language support (English, 简体中文, 繁體中文, 日本語)
- 语言菜单首项「自动」按浏览器语言偏好选择；也可手动固定语言。只有「自动」随界面翻译，其余选项保留各语言原名。
- Mobile-friendly responsive design

## Installation

1. Download the `.spk` file from [Releases](../../releases)
2. Open Synology DSM, go to **Package Center**
3. Click **Manual Install** and upload the `.spk` file
4. Sign in to DSM as an administrator and open **frpc** from the DSM main menu. A fresh install starts with the client stopped. Configure the server, check **Enable**, then **Save & Apply**.

## Requirements

- Build targets: DSM 6.2 or DSM 7.x (verify on your model before production)
- x86_64 or aarch64 (64-bit ARM)

## Configuration

After installation, open the web panel to configure:

1. **Server** - Your frps server address
2. **Port** - frps server port (default: 7000)
3. **Token** - Authentication token (must match frps server)
4. Add proxy rules as needed, then click **Save & Apply**

You can also edit the raw config file at:
```
/var/packages/frpc/etc/frpc.toml
```

## Build from Source

Requirements: Go 1.25.7+, Python 3.8+, Git 2.28+ for publishing. No Node build step.

```bash
python build.py --local-only
```

Four SPKs and a SHA-256 manifest are written to `dist/`. Do not use the older 8088-based packages in the project root.

### 维护者发布（每次修改必须 push）

- 在仓库根目录的 `main` 上运行 **`python build.py`**（或 `./build.sh`）。默认流程检查远端、按白名单暂存源码、从该快照运行基础测试并编译四个 SPK，最后提交 `BUILD_VERSION` 和源码，以普通快进推送更新 `krysof/synology-frpc:main`。只有核实远端 SHA 才算发布成功。
- 推送失败时构建命令返回失败；若已生成发布提交，用 `python build.py --push-only` 重试，不重新编译或增加版本号。若远端已前进，先人工同步，不强推。
- 私有配置、备份、会话目录、二进制与新 SPK 不属于 Git 发布内容。首次检出也可用仓库里的 frpc 客户端源码独立构建。`--local-only` 用于预览、离线或 fork，不替代维护者的最终推送。源码发布不会部署 NAS 或创建 GitHub Release。

桌面和手机面板均在 FRPC 标识下方显示 `vYYYYMMDD.N`，右上角的地球图标可切换语言。安装包文件名使用同一版本号。日期按编译机本地时间计算，同日每成功打包一次，`N` 加一；次日第一次为 `.1`。一次打包的全部 DSM 版本和架构共用一个编号。DSM 的 INFO 版本字段保留对应数字（不含 `v`）。

## DSM 管理与升级说明

- 升级前请先备份 NAS 上的实际配置，包括配置中引用的其他文件。不要先卸载旧版。只选择与你的 DSM 大版本及 CPU 匹配的 SPK。
- 登录 DSM 后从主菜单打开 **frpc**。入口位于 DSM 同源的 `/webman/3rdparty/frpc/manager.cgi`。无需 Web Station、反向代理、额外端口或第二套账号。推荐通过 DSM 的 HTTPS 入口访问。
- 首页「代理概览」单独显示进程状态、配置条数和实际上报的在线代理数。可按协议筛选，或搜索名称、地址、端口；筛选不修改配置。手机上规则按卡片显示，直接点「编辑」即可修改。
- 直接导航先显示不含配置的会话引导页。浏览器使用同源 DSM 登录会话向 `/webman/login.cgi` 请求 SynoToken，并通过请求头发送给 CGI；令牌不写入浏览器存储、不拼进浏览器 URL。受保护面板和每次 API 请求仍由 DSM 的 `authenticate.cgi` 验证登录，并检查系统 **administrators** 组。未登录的 API 返回 401，非管理员返回 403。CGI 必须能以套件身份访问私有 socket；不要用 chmod 777 绕过错误。
- 管理进程和 FRPC 状态接口各使用一个套件私有 Unix socket。托管模式忽略原配置中的 Web 管理监听设置，但不会从文件中删除它们。这不影响业务代理本身需要的网络连接。
- 首次安装不会自动向占位服务器发起连接。编辑现有 TOML 时按字段修改原文，保留其余代理、未知字段与注释；不支持的结构或旧 INI 仍可在「配置文件」中直接编辑。代理编辑器的「保存」只写配置，「保存并应用」才应用服务变更。写入前运行随包的 `frpc verify`；旧版本留在同目录的 `frpc.toml.bak`。
- 浏览器 TOML 编辑器的构建产物随源码提供。修改 `ui-tools/edit-toml.js` 后，在 `ui-tools/` 中运行 `npm ci` 和 `npm run bundle` 后再打包 SPK。
- 管理器保存手动停用状态；非预期退出有最多五次退避重试。卸载不再把含凭据的配置复制到任意用户的主目录；如需保留，请先自行导出。
- 核心基于本地 frp 0.67.0 源码，DSM 专用差异位于 `frp/client/dsm_status.go` 和 `frp/cmd/frpc/sub/root.go`。FRPC 工作进程存活与代理正常是两件事；页面分别显示进程状态与代理上报的状态。

### 验证

在 `frpc-manager/` 运行 `go test ./...`、`go vet ./...`。浏览器测试：安装 Python Playwright 和 Chromium 后在根目录运行 `python tests/ui_smoke.py`。Linux 上可运行 `python3 tests/smoke_linux.py dist/<本机架构的套件>.spk`（需要 curl）。

真机验收：先在备用 NAS 上用管理员打开页面并保存，再用普通账号和退出后的会话直接访问 CGI，确认分别拒绝；检查套件启停、旧配置保留及代理连通性。测试不用公开 NAS 或管理口。

DSM 集成参考：[Application Authentication](https://help.synology.com/developer-guide/integrate_dsm/web_authentication.html) · [Desktop Application](https://help.synology.com/developer-guide/integrate_dsm/desktopapp.html)

## Credits

- [fatedier/frp](https://github.com/fatedier/frp) - The upstream frp project

## License

The frpc binary is licensed under the [Apache License 2.0](https://github.com/fatedier/frp/blob/dev/LICENSE).

---

**Author / 作者:** 白河愁 (Kryso)

**Homepage / ホームページ / 主页 / 主頁:** [http://www.ff18.com](http://www.ff18.com)

**GitHub:** [https://github.com/krysof/synology-frpc](https://github.com/krysof/synology-frpc)
