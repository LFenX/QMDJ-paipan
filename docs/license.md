# 激活码、管理员与使用时长

用户要求：指定一个邮箱为终极管理员，由他创建激活码；激活码存在 Cloudflare；激活码的形式和使用时长的统计借鉴 lgmon。

参考公开仓库 [`LFenX/lg-monitor`](https://github.com/LFenX/lg-monitor) 的 `internal/license/`、`web/src/LicenseConsole.tsx` 和 `docs/growth-analytics.md`。lgmon 的服务端在私有仓库，**不要索取，也不要把私有代码带进来**，服务端按本文自己写。与 lgmon 不同的地方都写在下面。

## 角色

| 角色 | 怎么认定 | 能做什么 |
|---|---|---|
| 终极管理员 `owner` | 已登录，且账号邮箱等于 Worker 配置 `OWNER_EMAIL` | 不用激活码即可使用；创建和管理激活码；查看使用时长 |
| 普通用户 | 其他已登录账号 | 输入激活码后使用 |

- **`OWNER_EMAIL` 是真实邮箱，只放在 Cloudflare 配置和不入库的 `wrangler.local.toml`，不写进代码、测试、文档、PR、日志。** 测试用 `owner@example.com`。
- 判断只在服务端做，每次请求都查会话对应的邮箱。客户端只拿到 `owner: true/false`，改本机数据不能变成管理员。
- 没配置 `OWNER_EMAIL` 时没有管理员，不能退化成“人人都是”。
- 不另设管理员密码。登录这个邮箱本身就要收验证码或输入密码。

## 激活码

- 形式：`QMDJ-XXXXX-XXXXX-XXXXX-XXXXX`。字符取自 `23456789ABCDEFGHJKMNPQRSTUVWXYZ`，用安全随机数，不取模偏置。
- 终极管理员可以随时查看、复制已保存的激活码。D1 保存 SHA-256、末 5 位和密文。加密密钥由现有签名机密通过 HKDF-SHA256 派生，`info` 为 `qmdj license code v1`。AES-256-GCM 每条使用随机 12 字节 IV，附加数据为记录编号。
- 旧码在下次成功激活时补存密文。没有密文或无法解密时，管理员看到的完整激活码为空，仍能用末 5 位辨认。官方 API 密钥仍只在创建时显示一次。
- 创建时填：备注（必填，1 到 40 字）；有效期 1、3、7、14、30、90、365 天或不过期；可用设备数 1、2、3、5、10 或不限。
- **有效期从首次激活算起**，没用过的码不会过期。
- 首次使用时绑定当前账号，别的账号不能再用。同一账号可以在几台设备上用，由设备数限制。电脑和手机各算一台。
- 管理员可以延长、收回、恢复，也可以移除某台设备，空出名额。
- 用户已有激活码时再输入新的，以新的为准。

## 许可

激活后服务端签发一份只对“这个账号 + 这台设备”有效的许可，存在本机：

```
base64url(JSON).base64url(Ed25519 签名)
{"v":1,"kid":"激活码编号或 owner","uid":"账号编号","dev":"dev-…","label":"…","exp":0,"ren":…,"iat":…}
```

- 时间都是 UTC 毫秒。`exp` 为 0 表示不过期。`ren` 是最晚要再次核对的时间，取签发后 7 天，不超过 `exp`。
- 客户端内置公钥，离线也能验证。断网 7 天内照常使用，之后提示联网核对。
- 每 30 分钟核对一次；打开窗口时，距上次核对满 5 分钟就再核对。失败后 2 分钟重试。
- 收回、过期、移除设备后，下一次核对即失效。
- 本机记下见过的最晚时间。系统时间比它早 24 小时以上时，必须联网核对才能继续用。
- 设备编号首次运行时随机生成，不读硬件序列号。
- 签名私钥是 Worker 的机密 `LICENSE_SIGNING_KEY`。仓库里只有公钥。测试用临时生成的密钥对。

状态：`off`（开发版，不限制）、`active`、`missing`（没激活）、`expired`、`revoked`、`stale`（太久没核对）。用户换了新码而设备数已满时，其他设备是 `missing`，`problem` 为“激活码的设备数已满”。是否限制由构建参数决定，正式安装包限制，开发和测试默认不限制，做法同 lgmon 的 `mode`。

**未激活时**：登录、设置、头像、检查更新、激活都能用；排盘和 API 服务返回 403 `license_required`。

## 使用时长

- 计时：窗口在前台，并且最近 5 分钟内有过键盘、鼠标或触摸操作。最小化、锁屏、休眠时不计。
- 同时记排盘次数（界面里成功排出的盘）和 API 调用次数（成功的请求）。
- 按北京日期累计，先存本机。每次核对时上传最近 31 天每天的**累计值**，服务端逐项取较大者，所以重传和断网补传都不会重复计算。单日不超过 86400 秒。
- **不上传排盘的时间和内容，也不上传计算机用户名。** 设备名默认只用系统类型，例如“Windows 电脑”，设置页说明收集了什么。
- 明细保留 400 天，过期清理并入现有 `cleanup.ts`。

## 云端接口

在 `cloud/auth-worker` 里加，用同一个 D1。都要 `Authorization: Bearer <会话令牌>`，错误格式与现有接口相同。`device` 是 `{"id","name","os","version"}`，`os` 为 `windows` 或 `android`。

| 接口 | 请求 | 返回 |
|---|---|---|
| `POST /v1/auth/register`、`login`、`otp/verify`、`password` 和 `GET /v1/auth/me` | 沿用账号接口 | 增加账号编号 `uid`，随会话保存在本机供验签使用，不传给网页 |
| `POST /v1/license/activate` | `key` `device` | `{"state":"active","token":"…","owner":false,"tail":"K7MNP"}` |
| `POST /v1/license/check` | `device`，可选 `usage` 数组 | `{"state","token","owner","tail"}`，非 `active` 时 `token` 为空串。管理员直接得到 `kid` 为 `owner` 的许可 |
| `GET /v1/admin/keys` | | `{"keys":[Key]}`，新的在前 |
| `POST /v1/admin/keys` | `label` `days` `max_devices`，0 表示不过期或不限 | `{"key":"QMDJ-…","record":Key}` |
| `POST /v1/admin/keys/<id>` | `action`：`revoke`、`restore`，或 `extend` 加 `days` | `Key` |
| `POST /v1/admin/keys/<id>/devices/<设备>/remove` | 空对象 | `Key` |
| `GET /v1/admin/usage?days=30` | `days` 1 到 400 | `Usage` |

`tail` 是有效激活码的末五位，管理员和没有有效码时为空串。核对时的 `usage` 示例为 `[{"day":"2026-12-20","seconds":1200,"charts":8,"api_calls":30}]`。

```json
// Key
{"id":"…","code":"QMDJ-…","tail":"K7MNP","label":"张三","state":"active","days":30,"max_devices":2,
 "email":"demo@example.com","created_at":0,"activated_at":0,"expires_at":0,"revoked_at":0,
 "devices":[{"id":"dev-…","name":"Windows 电脑","os":"windows","version":"0.3.0","first_seen":0,"last_seen":0}]}
// Usage
{"from":"2026-11-21","to":"2026-12-20",
 "total":{"users":3,"active_users":2,"seconds":36000,"charts":420,"api_calls":9000},
 "days":[{"day":"2026-12-20","users":2,"seconds":1200,"charts":8,"api_calls":30}],
 "users":[{"email":"…","key_id":"…","label":"张三","first_seen":0,"last_seen":0,"active_days":12,
           "seconds":18000,"total_seconds":90000,"charts":200,"api_calls":4000,"devices":2}]}
```

只有管理员激活码接口的 `Key.code` 返回完整激活码或空串。创建时保留原有的顶层 `key` 字段。激活、许可核对和用量统计不返回完整激活码，错误和日志也不包含它。

`Key.state`：`unused`、`active`、`expired`、`revoked`。没有的时间填 0。`users[].seconds` 是所选时段内的，`total_seconds` 是全部保留记录的总和。

错误码：`invalid_key`（格式不对或不存在，两种回同一句话）、`key_expired`、`key_revoked`、`key_bound`（已被别的账号使用）、`key_device_limit`（设备数已满）、`owner_required`（403）。激活按账号和 IP 限流。两台设备同时抢最后一个名额时，只能成功一台。

管理员账号自己的使用时长也记录，但在 `users` 里标 `"owner": true`，不计入 `total`。

## 分工

| 任务 | 执行者 | 内容 |
|---|---|---|
| cloud-001 | `codex-legacy` | 上面的云端接口、`schema.sql`、清理、测试、部署说明 |
| client-011 | `codex-client` | 本机许可、核对、计时上传、转发管理接口，见 [`client-api.md`](client-api.md) 的“激活与管理” |
| ui-007 | `ag-ui` | 激活页、设置页的激活信息、管理员页面 |

### cloud-001 要求

- 只改 `cloud/auth-worker/`。`schema.sql` 必须能在已有数据的线上库重复执行，不动现有表的数据。
- 加 `npm run license:keygen`：生成密钥对，公钥打印出来，私钥只直接交给 `wrangler secret put` 的标准输入，不显示、不落盘。
- **不部署、不改线上 D1、不设机密。** `README.md` 写清部署步骤，由用户同意后执行。
- 验收：在 `wrangler dev` 里实跑全部接口。测试覆盖每个错误码、非管理员访问每个管理接口、`OWNER_EMAIL` 未配置、并发抢名额、重复上传时长、收回后核对、有效期从激活起算、从现有表结构升级。
