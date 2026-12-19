# client 线：Go 新客户端（后端）

> 2026-12-19 起分工调整：**前端全部页面交给 `ag-ui`（Antigravity）**，任务书见 [`ui.md`](ui.md)。本线负责排盘核心、账号服务、窗口、本机接口和打包，不改 `client/web/`。

目标：用 Go 重写排盘客户端，替代 PyQt6 版本。Windows 10/11 桌面程序，邮箱注册登录，界面风格与 lgmon 一致。

参考仓库：公开的 [`LFenX/lg-monitor`](https://github.com/LFenX/lg-monitor)（同一作者，允许复用代码，保留文件头的版权声明）。**只读**，不要往那边提交。

## 已定的做法

- **排盘在 Go 里本地计算**，不依赖 Python，也不调用 `python/` 的接口。历法用 `embed` 嵌入 `data/calendar_1900_2100.json` 的副本，不引入天文库。副本要有测试保证与原文件逐字节一致。
- **技术栈照 lgmon**：Go 1.27、`CGO_ENABLED=0`、WebView2 窗口（`go-webview2`）、React + TypeScript + Vite，前端产物嵌进 exe。
- 窗口进程内起一个只监听 `127.0.0.1` 随机端口的本机接口，用每次启动随机生成的令牌鉴权，并校验 `Host` 和 `Origin`。返回结构见 `docs/contract.md`。
- **账号服务独立于 lgmon**：`cloud/auth-worker`，Cloudflare Worker + D1 + Resend，从 lgmon 的 `cloud/sync-worker` 取登录部分，同步、设备、助手都不要。用户表不与 lgmon 共用。

## 目录

```
client/go.mod                 module github.com/LFenX/QMDJ-paipan/client
client/cmd/qmdj/              入口，产物 qmdj.exe（-H windowsgui）
client/internal/paipan/       历法与排盘，纯函数，无 I/O
client/internal/account/      登录状态与账号服务客户端
client/internal/api/          本机接口
client/internal/webwindow/    取自 lgmon
client/web/                   前端，归 ag-ui
client/scripts/build.ps1
cloud/auth-worker/
```

## 任务（按顺序，每项一个 PR）

### client-001 排盘核心

`internal/paipan`：公历、农历（含闰月）、干支三种输入，输出 `docs/contract.md` 的结构。

验收：
- `golden/` 四个文件全部通过，包括 1080 盘逐格比对，以及 `invalid.jsonl` 每条都报错
- 闰月每一天，农历输入与公历输入结果相同
- 1900-02-01 至 2100-12-31 每天的公历 ↔ 农历往返一致
- 单次排盘的基准测试，写进交付说明

### client-002 账号服务

`cloud/auth-worker`，规则与 lgmon 一致：

- 注册、登录分开：新邮箱用验证码注册（可同时设密码），已注册用验证码或密码登录，验证码重设密码
- 6 位验证码，10 分钟有效，60 秒冷却，最多试 5 次，用一次即失效；库里只存加盐哈希
- 密码 PBKDF2-SHA256 10 万次；会话令牌只存哈希，保持登录 90 天，不保持 7 天，从最后一次使用起算
- 按邮箱和 IP 限流；错误码沿用 `account_not_found`、`account_exists`、`rate_limited`、`invalid_code`
- 没有 `RESEND_API_KEY` 时：`DEV_MODE=true` 只在控制台打印验证码，否则返回“邮件服务尚未配置”
- 邮件模板改成本产品的名字和说明

验收：用 Node 自带的 SQLite 跑单元测试，覆盖过期、重放、次数用尽、冷却、限流、重设密码后旧会话失效。**不部署、不真实发信**；README 写好用户要做的步骤（建 D1、配域名、`wrangler secret put RESEND_API_KEY`）。

### client-003 窗口与本机接口

单实例（再次打开就聚焦已有窗口）、记住窗口大小位置、没有 WebView2 时用 Edge 应用窗口打开。会话令牌用 Windows DPAPI 加密保存，绝不交给前端或写进日志。

- 首次使用必须登录。登录后断网照常排盘；服务明确答复令牌失效时才退出登录
- 账号服务地址由构建参数注入，没有默认地址；未配置时返回 `service_not_configured`
- 接口严格按 [`docs/client-api.md`](../client-api.md) 实现，`ag-ui` 正照着它并行开发页面
- 前端产物 `client/web/dist/` 不入库，用 `-tags webui` 嵌入（照 lgmon 的做法）；没有这个标签时放一张占位页，保证 `go build ./...` 和测试不依赖 Node
- `GET /api/calendar/now` 的干支部分牵涉 `docs/rules.md` 的 Q1，等总控通知后再实现，其余先做

验收：接口测试覆盖 `client-api.md` 的每个接口和错误码，含缺令牌、错令牌、错误的 `Host` 和 `Origin`。

### client-004 打包

等 `ui-003` 合并后进行。`build.ps1` 一条命令构建前端并出 `qmdj.exe`，版本号注入；安装包（按用户安装，不要管理员权限）参考 lgmon。给出体积、冷启动时间、内存，与旧 exe（40.8 MB 单文件）对比。不做自动更新，不发布 Release，等用户定。

## 不做

服务监控、设备同步、助手、飞书、局域网共享、安卓、断盘解读、历史记录。想到有用的新功能，发 `question` 提议，不要直接做。
