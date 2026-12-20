# 新客户端本机接口

`client/web/`（前端，`ag-ui`）和 `client/internal/api/`（Go，`codex-client`）之间的约定。两边照它并行开发，要改先在 PR 里发 `question`，由总控定稿。

## 连接

- Go 在 `127.0.0.1` 的随机端口提供页面和接口，同源。
- 窗口打开 `http://127.0.0.1:<端口>/#token=<启动令牌>`。前端读出令牌后立刻用 `history.replaceState` 去掉地址里的部分，存进 `sessionStorage`（刷新页面仍可用），不写 `localStorage`，不打印。
- 每个 `/api/` 请求带 `Authorization: Bearer <启动令牌>`。缺少或错误时返回 401 `bad_token`，页面提示“请重新打开程序”。
- 启动令牌只证明请求来自本窗口，与账号登录无关。**账号的会话令牌由 Go 保管，任何接口都不返回它。**
- 请求和响应都是 UTF-8 JSON，字段用 `snake_case`。

## 错误

所有失败都是 `{"error": {"code": "...", "message": "中文，可直接显示"}}`，HTTP 状态 4xx 或 5xx。前端按 `code` 决定行为，原样显示 `message`。限流类错误（429）在 `error` 里面另带剩余秒数：`{"error": {"code": "otp_cooldown", "message": "...", "retry_after_seconds": 42}}`。

| code | 状态 | 前端行为 |
|---|---|---|
| `bad_token` | 401 | 整页提示重新打开程序 |
| `sign_in_required` | 403 | 回到登录页 |
| `account_not_found` | 404 | 切到注册，保留已填邮箱 |
| `account_exists` | 409 | 切到验证码登录，保留已填邮箱 |
| `invalid_email` `invalid_code` `code_expired` `weak_password` `invalid_credentials` `current_password_required` | 400 | 在对应输入框下显示 |
| `otp_cooldown` `rate_limited` | 429 | 显示，并按 `retry_after_seconds` 倒计时 |
| `mail_failed` `network_error` | 502 | 显示，可重试 |
| `invalid_avatar` | 400 | 在选择头像的窗口里显示 |
| `storage_error` | 500 | 显示，可重试。退出登录时本机登录信息没删掉，或头像没存下时出现 |
| `port_in_use` `invalid_port` | 409、400 | 在 API 服务面板的端口框下显示 |
| `license_required` | 403 | 打开激活页 |
| `invalid_key` `key_expired` `key_revoked` `key_bound` `key_device_limit` | 400 或 409 | 在激活码输入框下显示 |
| `owner_required` | 403 | 退出管理页，回到排盘 |
| `service_not_configured` | 503 | 登录页说明“账号服务尚未配置” |
| `invalid_date` `out_of_range` `not_leap_month` `invalid_ganzhi` `invalid_jieqi` `bad_request` | 400 | 在排盘输入区显示 |

## 程序与账号

`GET /api/app` → `{"version": "0.1.0", "account_service_configured": true, "platform": "windows"}`

`platform` 为 `windows` 或 `android`，前端据此选择更新和安装的文字。没有这个字段时按 `windows` 处理。

`GET /api/account` → 账号状态，下面记作 `Account`：

```json
{"signed_in": true, "email": "demo@example.com", "has_password": true, "remember": true, "offline": false, "last_email": "demo@example.com"}
```

未登录时 `signed_in` 为 `false`，`email` 为空串，`last_email` 是上次登录的邮箱，没有则为空串。`offline` 表示登录状态有效但暂时连不上账号服务，这时照常可用。

`remember` 为 `false` 时，会话只在程序运行期间有效：关掉程序后要重新登录，只保留 `last_email`。

注册或登录已成功、但登录信息存不到本机时，仍然算成功：会话留在本次运行里，返回的 `remember` 为 `false`。前端发现它与用户勾选的不同，就提示“这次没能保存登录状态，下次打开需要重新登录”。

| 接口 | 请求 | 成功返回 |
|---|---|---|
| `POST /api/account/code` | `email`，`purpose`：`register`、`login` 或 `reset` | `{"cooldown_seconds": 60, "expires_in_seconds": 600}` |
| `POST /api/account/register` | `email` `code` `remember`，可选 `password` | `Account` |
| `POST /api/account/login/code` | `email` `code` `remember` | `Account` |
| `POST /api/account/login/password` | `email` `password` `remember` | `Account` |
| `POST /api/account/password/reset` | `email` `code` `new_password` | `{"ok": true}`，不自动登录 |
| `POST /api/account/password` | `new_password`，已有密码时还要 `current_password` | `Account` |
| `POST /api/account/logout` | 空对象 | `Account`（断网也成功） |

验证码 6 位数字。密码 8 到 128 个字符。

## 头像

`Account` 多一个 `avatar`：内置头像的键（如 `lorelei-3`），或 `data:image/…;base64,…`，没设置过或未登录时为空串。

| 接口 | 请求 | 成功返回 |
|---|---|---|
| `POST /api/account/avatar` | `avatar` | `Account` |

内置头像的键与 lgmon 相同。上传的图片由前端先缩到 160 像素以内，整个字符串不超过 64 KB。需要已登录，否则返回 `sign_in_required`；不合规返回 400 `invalid_avatar`，`message` 可直接显示；存不下返回 500 `storage_error`。头像只存在本机。

## API 服务

对外的接口见 [`api-service.md`](api-service.md)。官方 API 与密钥的接口 `/api/official…` 见 [`official-api.md`](official-api.md#客户端本机接口)。这里是窗口里开关它用的。`GET /api/service` → 服务状态，下面记作 `Service`：

```json
{"running": true, "port": 8765, "url": "http://127.0.0.1:8765", "requests": 12, "error": "", "concurrency": 4, "cores": 16}
```

`requests` 是本次启动以来成功的请求数。`error` 是可直接显示的中文，例如上次开着、这次端口却被别的程序占用。没有在运行时 `url` 为空串，`port` 是下次要用的端口。`concurrency` 是最多同时计算几个请求，默认 4。`cores` 是这台电脑的逻辑处理器数，供界面给出建议。**本机 API 不限调用次数，也不加次数限制。**

| 接口 | 请求 | 成功返回 |
|---|---|---|
| `POST /api/service/start` | 可选 `port` | `Service`。已在运行且端口相同则原样返回，端口不同则换到新端口；换不成时旧的继续运行 |
| `POST /api/service/stop` | 空对象 | `Service` |
| `POST /api/service/open` | 空对象 | `Service`，用系统浏览器打开说明页 |
| `POST /api/service/concurrency` | `concurrency`，1 到 256 的整数 | `Service`。立即生效并保存，不用重启服务，正在算的请求不受影响。服务没开时也能改 |

失败返回 409 `port_in_use`，或 400 `invalid_port`、`invalid_concurrency`。需要已登录和已激活。

## 激活与管理

规则见 [`license.md`](license.md)。`GET /api/license` → 许可状态，下面记作 `License`：

```json
{"state": "active", "owner": false, "label": "张三", "expires_at": 1769000000000, "tail": "K7MNP", "problem": "", "usage": {"today_seconds": 1200, "total_seconds": 90000}}
```

`state` 取值见 `license.md`。`expires_at` 是 UTC 毫秒，0 表示不过期。`problem` 是可直接显示的中文，例如“暂时连不上激活服务，3 天内仍可使用”。`usage` 是本机本账号的使用时长。需要已登录。

| 接口 | 请求 | 成功返回 |
|---|---|---|
| `POST /api/license/activate` | `key` | `License` |
| `GET /api/admin/keys` | | 与云端相同 |
| `POST /api/admin/keys` | `label` `days` `max_devices` | 与云端相同 |
| `POST /api/admin/keys/<id>` | `action`，延长时加 `days` | 与云端相同 |
| `POST /api/admin/keys/<id>/devices/<设备>/remove` | 空对象 | 与云端相同 |
| `GET /api/admin/usage?days=30` | | 与云端相同 |

管理接口由 Go 带上会话令牌转发，前端拿不到令牌。`owner` 为 `false` 时返回 403 `owner_required`。

仅管理员的激活码列表、创建、修改和移除设备响应中的每条 `Key` 增加 `code`，供窗口查看和复制完整激活码。旧码未补存或无法解密时为 `""`，旧版账号服务缺少该字段时按空串处理。创建响应保留顶层 `key`。完整激活码不写入本机文件或日志，普通许可状态只有末五位。官方 API 密钥仍只在创建时返回一次。

## 更新

不需要账号登录，登录页也能更新。`GET /api/update` → 更新状态，下面记作 `Update`：

```json
{"state": "downloading", "during": "", "message": "", "current": "0.2.0", "version": "0.2.1", "size": 9000000, "done": 4500000, "checked_at": 1766160000000}
```

| state | 含义 | 可做的操作 |
|---|---|---|
| `dev` | 开发版本，不检查更新 | 无 |
| `idle` | 还没检查过 | `check` |
| `checking` | 正在检查 | 无 |
| `none` | 已是最新 | `check` |
| `available` | 有新版本 | `check` `download` |
| `downloading` | 正在下载，含校验 | `cancel` |
| `ready` | 已下载并校验通过 | `check` `apply` |
| `applying` | 正在启动安装程序，窗口即将关闭 | 无 |
| `error` | 失败，`during` 为 `check`、`download` 或 `apply`，`message` 是可直接显示的中文 | `check`，后两种还可 `download` |

`version` 没有新版本时为空串。`size` 和 `done` 是字节数，`size` 为 0 表示大小未知，这时不显示百分比。`checked_at` 是上次成功检查的 UTC 毫秒，没有为 0。`ready` 时若出了更新的版本，会自动回到 `downloading` 下载新的。

| 接口 | 作用 |
|---|---|
| `POST /api/update/check` | 立即检查 |
| `POST /api/update/download` | 开始下载 |
| `POST /api/update/cancel` | 取消下载，回到 `available`；手里还有下载好的旧一版时回到 `ready` |
| `POST /api/update/apply` | 关闭程序并安装。若这时出了更新的版本，先下载再安装，不用再点 |
| `POST /api/update/notes` | 用系统浏览器打开该版本的发布页 |

请求都是空对象，立刻返回当前的 `Update`，不等操作完成。当前状态不支持的操作不报错，原样返回状态，所以重复点击没有副作用。前端平时每 5 秒读一次，窗口获得焦点时立即读一次，`checking`、`downloading`、`applying` 时每半秒读一次。检查失败只在设置页显示，不弹卡片。`apply` 后连不上本机接口属于正常情况，页面保持“正在更新”。

## 历法

`GET /api/calendar/lunar-year?year=2025` → 供农历下拉使用：

```json
{"year": 2025, "leap_month": 6, "months": [
  {"month": 6, "is_leap_month": false, "name": "六月", "days": 30},
  {"month": 6, "is_leap_month": true, "name": "闰六月", "days": 29}
]}
```

`months` 按时间顺序列出全年 12 或 13 个月（上面只摘了两个）。`days` 是该月**可以排盘的最大日**：2100 年十二月只有初一在支持范围内，所以是 1。

`GET /api/calendar/now` → “获取当前时间”用，一次给出三种输入方式的值：

```json
{
  "solar": {"year": 2025, "month": 8, "day": 1, "hour": 10, "minute": 0},
  "lunar": {"year": 2025, "month": 6, "day": 8, "is_leap_month": true, "hour": 10, "minute": 0},
  "ganzhi": {"year": "乙巳", "month": "癸未", "day": "壬寅", "hour": "乙巳", "jieqi": "大暑"}
}
```

前端只填入，不自己推算。

`ganzhi` 按精确的交节时刻取值（`rules.md` 第一节），直接拿去干支排盘，结果与同一时刻的公历排盘相同。Go 补上之前可能缺这个键，前端遇到没有 `ganzhi` 时，禁用干支页的“获取当前时间”。

## 排盘

需要已登录，否则返回 `sign_in_required`。

| 接口 | 请求 |
|---|---|
| `POST /api/paipan/solar` | `year month day hour minute` |
| `POST /api/paipan/lunar` | `year month day is_leap_month hour minute` |
| `POST /api/paipan/ganzhi` | `year month day hour jieqi` |

返回 [`contract.md`](contract.md) 的结构。路径、请求和返回与 `python/qmdj_paipan.py serve` 相同，所以前端开发时可以把 `/api/paipan/` 直接代理到它，拿到真实结果。
