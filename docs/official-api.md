# 官方 API

用户要求：除了在自己电脑上开的 [本机 API](api-service.md)，再提供一个官方 API，用户二选一。官方 API 由 lfen.ink 的服务器计算，调用方式和大模型 API 一样，并有一个说明文档网页。

```
https://qmdj.lfen.ink          说明文档网页
https://qmdj.lfen.ink/v1/…     接口
```

```python
import json, urllib.request

request = urllib.request.Request(
    "https://qmdj.lfen.ink/v1/detail/solar",
    json.dumps({"year": 2026, "month": 12, "day": 20, "hour": 0, "minute": 10}).encode(),
    {"Content-Type": "application/json", "Authorization": "Bearer qmdj-sk-…", "User-Agent": "my-app/1.0"},
)
print(json.load(urllib.request.urlopen(request))["dingju"]["ju_name"])   # 阴遁巽四局
```

## 两种 API 的区别

| | 官方 API | 本机 API |
|---|---|---|
| 地址 | `https://qmdj.lfen.ink` | `http://127.0.0.1:8765` |
| 谁能调用 | 任何能上网的程序，要密钥 | 只有这台电脑上的程序，不要密钥 |
| 客户端要开着吗 | 不用 | 要 |
| 次数 | 每个密钥每分钟 60 次 | 不限 |
| 同时请求 | 每个密钥最多 2 个 | 默认 4 个，可在客户端调到 256 |
| 接口、参数、返回值 | 完全相同 | 完全相同 |

“完全相同”指同一个版本、同一段计算代码：两边都用 `client/internal/chartapi`，不另写一份。

## 密钥

- 形式：`qmdj-sk-` 加 43 个字符（32 字节安全随机数的 base64url）。
- 在客户端里创建，完整内容只在创建后显示一次。D1 只存 SHA-256 和末 4 位。
- 已登录并且已激活（或是管理员）的账号才能创建，每个账号最多 5 个有效密钥，名称 1 到 40 字。
- 删除后最多 5 分钟失效。激活码到期或被收回后，这个账号的密钥也不能用，恢复后自动可用。
- 密钥只能用来计算，不能登录，也不能读取账号信息。

## 请求

- 带 `Authorization: Bearer <密钥>`。不接受把密钥写在网址里，这样的请求回 `invalid_api_key`，避免密钥留在各处日志里。
- 不用密钥的只有 `/`、`/guide`、`/health`、`/openapi.json`、`/v1/fields`、`/v1/rules`。
- 一次 `batch` 或 `range` 算一次调用，上限仍是 1000 个。
- 每次计算的返回都带 `X-RateLimit-Limit`、`X-RateLimit-Remaining`、`X-RateLimit-Reset`（还有几秒恢复）。

在 [`api-service.md`](api-service.md#错误) 的错误之外增加：

| code | 状态 | 含义 |
|---|---|---|
| `invalid_api_key` | 401 | 没带密钥、写错了或已删除。三种回同一句话 |
| `license_required` | 403 | 密钥所属账号没有有效的激活码 |
| `rate_limited` | 429 | 超过每分钟次数，带 `Retry-After` |
| `auth_unavailable` | 503 | 暂时无法核对密钥，稍后再试 |

## 怎么运行

```
调用方 → Cloudflare → 隧道 → 服务器上的 qmdj-api（127.0.0.1:33096）
                                    └→ 账号服务核对密钥，结果缓存 5 分钟
```

`qmdj-api` 是一个独立的 Windows 程序，只做计算，不读写任何用户文件，只监听 `127.0.0.1`。

### 账号服务接口（`cloud/auth-worker`）

前三个用会话令牌，规则与 `/v1/license/*` 相同。

| 接口 | 请求 | 返回 |
|---|---|---|
| `GET /v1/api-keys` | | `{"keys":[ApiKey]}`，新的在前，不含已删除的 |
| `POST /v1/api-keys` | `name` | `{"key":"qmdj-sk-…","record":ApiKey}` |
| `POST /v1/api-keys/<id>/delete` | 空对象 | `{"ok":true}` |
| `POST /v1/api-keys/check` | `Authorization: Bearer <密钥>`，请求体 `{"calls":12}` | `{"id":"…"}` |

```json
// ApiKey。没用过时 last_used 为 0
{"id":"…","name":"我的脚本","tail":"x7Qa","created_at":0,"last_used":0,"calls":0}
```

- `check` 由 `qmdj-api` 调用。`calls` 是上次核对以来新增的成功次数，0 到 100000，累加到这个密钥。错误为 401 `invalid_api_key`、403 `license_required`。
- 创建时的错误：403 `license_required`、409 `api_key_limit`（已有 5 个）、400 `invalid_name`。并发创建也不能超过 5 个。
- 一个账号只能看到和删除自己的密钥，删除别人的与不存在的一样回 404 `not_found`。

### `qmdj-api`（`client/cmd/qmdj-api`）

```
qmdj-api.exe --listen 127.0.0.1:33096 --origin https://qmdj.lfen.ink --account https://qmdj-auth.lfen.ink
```

- `--listen` 只接受回环地址。`Host` 只接受 `--origin` 的主机名和监听地址本身，其余回 `invalid_host`。
- 核对通过的缓存 5 分钟，不通过的缓存 30 秒；同一个密钥同时只发一次核对。账号服务连不上时，原先通过的密钥最多再用 1 小时，没见过的回 `auth_unavailable`。缓存有数量上限，键用密钥的 SHA-256。
- 先查格式再核对。同一来源每分钟错误密钥超过 20 次时直接回 429。来源取 `CF-Connecting-IP`，没有时用连接地址。
- 计数只算成功的请求，随下一次核对上报；空闲密钥有未上报次数时 5 分钟内补报，退出前也补报。
- 计算并发上限 8，单个密钥最多 2。客户端断开时停止计算。
- CORS：`Access-Control-Allow-Origin: *`，允许 `Authorization` 和 `Content-Type`，暴露 `X-RateLimit-*` 与 `Retry-After`。
- 日志写标准输出，每行只有时间、接口、状态码、耗时和密钥编号。**不记录密钥、参数、来源地址。**
- `/` 返回 `client/cmd/qmdj-api/site/index.html`（编译进程序，由总控编写），`/guide` 返回同一目录的 `guide.html`（排盘规则图解，由 `docs/guide/build.mjs` 生成），两个页面响应头相同。`/openapi.json` 的 `servers` 用 `--origin`，并声明 Bearer 鉴权。
- 收到停止信号后 5 秒内处理完正在进行的请求再退出。

### 客户端本机接口

转发给账号服务，错误原样返回，写法同“激活与管理”。桌面和安卓都有。

| 接口 | 请求 | 返回 |
|---|---|---|
| `GET /api/official` | | `{"url":"https://qmdj.lfen.ink","keys":[ApiKey]}` |
| `POST /api/official/keys` | `name` | `{"key":"…","record":ApiKey}`，`key` 不落盘、不进日志 |
| `POST /api/official/keys/<id>/delete` | 空对象 | `{"ok":true}` |
| `POST /api/official/open` | 空对象 | `{"ok":true}`，用系统浏览器打开说明文档网页，网址固定 |

## 分工

| 任务 | 执行者 | 内容 |
|---|---|---|
| cloud-002 | `codex-legacy` | 账号服务的四个接口，`schema.sql` 只增加表，可在线上库重复执行。不部署 |
| client-020 | `codex-client` | `qmdj-api` 和客户端本机接口 |
| ui-017 | `ag-ui` | “API 服务”面板里选择官方或本机，管理密钥 |
| 说明文档网页 | 总控 | `client/cmd/qmdj-api/site/` |
| 上线 | 总控 | 用户确认后：更新线上账号服务、增加 `qmdj.lfen.ink` 的隧道和开机自启 |
