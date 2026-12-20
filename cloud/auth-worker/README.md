# 奇门遁甲排盘账号服务

独立的 Cloudflare Worker，处理邮箱注册、登录、密码、会话、许可、官方 API 密钥、使用统计和安装包转发。账号服务使用单独的 D1 数据库，不接收排盘输入和结果。登录代码改编自 [lg-monitor 的 sync-worker](https://github.com/LFenX/lg-monitor/tree/main/cloud/sync-worker)，复用部分保留原版权头。

## 安装包转发

以下接口无需登录，只访问本仓库的 GitHub Release，不读取账号和数据库。版本号只接受正式版 `X.Y.Z`，不接受查询参数。非法路径、方法、版本和缺失文件返回 404，转发故障返回 502。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/download/latest` | 从 GitHub 的跳转目标读取最新正式版，返回 `{"version":"X.Y.Z"}`，没有正式版时返回 `{"version":""}` |
| GET、HEAD | `/download/vX.Y.Z` | 流式下载 `qmdj-setup-X.Y.Z.exe` 或查询大小 |
| GET、HEAD | `/download/android/vX.Y.Z` | 流式下载 `qmdj-android-X.Y.Z.apk` 或查询大小，类型为 `application/vnd.android.package-archive` |
| GET | `/download/vX.Y.Z/SHA256SUMS` | 转发对应版本的校验清单，最多 64 KB |

上游明确返回安装包缺失时，404 响应包含 `X-QMDJ-Asset: missing`。安卓客户端会再直连确认，无法直连时才采信标记。旧版 Worker 不认识新路径产生的 404 不含此标记。

客户端优先直连 GitHub 获取校验清单。若无法直连，安装包和校验清单可能都由本服务提供，无法独立核对转发内容。安卓还会核对安装包签名。详见[客户端更新说明](../../client/README.md#版本与更新)。

在此目录用 `wrangler dev --local --config wrangler.toml` 验证。没有对应 Release 时，有效版本也应返回 404。测试不需要真实的 D1 或邮件配置。

## 本地验证

在 `cloud/auth-worker/` 目录用 Node.js 22.18 或更高版本运行。

```powershell
npm ci
npm run typecheck
npm test
```

单元测试使用 `node:sqlite` 内存库、可控时钟和模拟邮件，结束后关闭内存库。测试无需 Cloudflare 账号、发件地址或密钥。没有配置发信且 `DEV_MODE` 为 `"false"` 时，申请验证码返回 `mail_failed` 和“邮件服务尚未配置”。仅限本地调试时在无密钥环境设置 `DEV_MODE = "true"`，此时只在控制台显示验证码，请勿留存或分享日志。

## 本机联调

在 `cloud/auth-worker/` 运行 `npm run dev:local`，或在仓库根目录运行 `node .\cloud\auth-worker\dev\server.ts`。默认只监听 `127.0.0.1:8787`，端口冲突时可用 `npm run dev:local -- 8788`，并同步更改[客户端构建参数](../../client/README.md#本机联调)。

使用 `example.com` 测试邮箱。只在启动服务的终端读取验证码，不要重定向、截图或分享输出。注册、登录、密码、冷却和限流均使用正式处理逻辑。服务不读取发信配置，不发送邮件，按 Ctrl+C 退出即丢弃内存库。Node 入口依赖本机 HTTP 和 SQLite，独立于 Wrangler 的 `src/index.ts` 入口。

## Go 客户端调用

以下路径统一加前缀 `/v1/auth/`。POST 使用 UTF-8 JSON 对象。需要会话的请求由 Go 附带 `Authorization: Bearer <会话令牌>`。注册和两种登录成功时返回 `token`、`email`、`has_password`、`remember`。Go 保管令牌，前端仅接收[本机接口约定](../../docs/client-api.md)中的账号状态。

| 方法和路径 | 输入 | 成功结果 |
| --- | --- | --- |
| POST `otp/request` | `email`、`purpose` 取 `register`、`login` 或 `reset` | `cooldown_seconds`、`expires_in_seconds` |
| POST `register` | `email`、`code`、`remember`，可选 `password` | 登录结果 |
| POST `otp/verify` | `email`、`code`、`remember` | 登录结果 |
| POST `login` | `email`、`password`、`remember` | 登录结果 |
| POST `password/reset` | `email`、`code`、`new_password` | `ok`，撤销全部旧会话，需重新登录 |
| GET `me` | 会话 | `email`、`has_password`、`remember` |
| POST `password` | 会话、`new_password`，已有密码时还要 `current_password` | 与 `me` 相同 |
| POST `logout` | 会话和空对象 | `ok`，撤销当前会话 |

错误返回 `error.code` 和 `error.message`。会话失效返回 HTTP 401 和 `unauthorized`。验证码过期返回 `code_expired`，错误、已使用或用尽次数返回 `invalid_code`。冷却中返回 `otp_cooldown`，超额返回 `rate_limited`，两者同时给出 `error.retry_after_seconds` 和 `Retry-After` 响应头。

- 每个邮箱只保留最新一封验证码，6 位数字，10 分钟有效，最多尝试 5 次。不同用途共用 60 秒冷却和每小时 6 封上限。每个 IP 每小时可申请 30 次。
- 密码为 8 至 128 个字符，使用 PBKDF2-SHA256 和独立随机盐迭代 10 万次。每个邮箱每 15 分钟可校验密码 10 次。每个 IP 每 15 分钟可提交 60 次密码请求和 60 次验证码验证请求。
- 验证码仅保存加盐哈希，会话仅保存令牌的 SHA-256 哈希。保持登录时会话从最后使用算起有效 90 天，否则为 7 天。重设密码和清除旧会话在同一笔 [D1 批量事务](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) 中完成。

## 激活、管理和使用统计

七个接口共用账号服务的会话和数据库，路径与字段见[接口约定](../../docs/license.md#云端接口)。管理员权限每次按会话对应的邮箱和 `OWNER_EMAIL` 判断。未配置时没有管理员。本机联调服务使用 `owner@example.com` 作为测试管理员，启动时在内存中生成临时密钥，只显示公钥。重启后需要重新注册，并更换客户端联调公钥。

- 激活每 15 分钟每个账号最多 10 次，每个 IP 最多 60 次。首次激活、绑定账号和检查名额在同一笔事务中完成。
- D1 保留激活码的 SHA-256 和末五位，`license_keys.code` 存密文。以现有 `LICENSE_SIGNING_KEY` 解码出的 PKCS#8 字节为输入，HKDF-SHA256 用 32 个零字节作盐、`qmdj license code v1` 作 info，派生 AES-256-GCM 密钥。每条使用随机 12 字节 IV，附加数据是记录编号的 UTF-8 字节。密文格式为 `v1.` 加上 IV、密文和 16 字节认证标签拼接后的标准 Base64。
- 只有管理员的激活码列表、创建和修改响应能返回完整激活码。没有密文或无法解密时，记录的 `code` 为空串。旧码下次成功激活后才补存，普通核对不补存。请保留原签名机密，更换后原密文将无法解密，原客户端也不能验证新许可。
- 换码后，已登记的其他设备在下次核对时自动转入新码。名额不足时收到 `state = "missing"`、空令牌和 `problem = "激活码的设备数已满"`。被管理员移除的设备不能通过核对重新登记。
- 延长未激活的码只增加天数，已激活的从原到期时刻延长，过期的从当前时刻延长。永久码不能延长。
- 许可使用 [Web Crypto 的 Ed25519](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) 签名。先把 UTF-8 JSON 编成不带填充的 base64url，再签这一段的原文字节。签名也用不带填充的 base64url，两段用一个点连接。客户端公钥是 32 字节原始公钥的标准 base64。时间为 UTC 毫秒，最晚核对时间取签发后七天与到期时刻中较早者。
- 核对可补传最近 31 个北京日期的累计值。同一账号、设备、日期各项取最大值，多设备合计每天最多 86400 秒。三项中任意一项大于零就算活跃。注册人数包括未激活账号。管理员仅在用户明细中显示。查询和清理都按含今天的 400 天计算。

### 已有许可库增加激活码密文列

仅在仓库主人确认后操作。在本目录按下文准备本地 Wrangler，检查 `wrangler.local.toml` 中的账号和 `qmdj-auth` 绑定。**先迁移，再部署新版 Worker，最后更新客户端。** 已有 `license_keys` 表时，单独重跑 `schema.sql` 不会加列。新库用最新版 `schema.sql` 建表时已包含这一列。

```powershell
node dev/migrate-license-code.ts --remote
```

命令通过 `PRAGMA table_info(license_keys)` 核对表结构。缺列时只执行 `ALTER TABLE license_keys ADD COLUMN code TEXT NOT NULL DEFAULT ''`，再复查类型、非空约束和默认值。可以安全重跑。检查未通过时保留原版 Worker，查明原因后重试。无需更改机密或重新生成签名密钥。

旧版 Worker 可继续使用加列后的库，旧客户端会忽略新增的 `code` 字段。回退时恢复原版 Worker，保留新增列和已有密文。官方 API 密钥的展示规则不变。

### 每次核对写多少行

正常核对会续期一行会话、更新一行设备。最近 31 天的累计值逐日比较，只有首次收到的日期或至少一项增长时才写这一行。完全重传通常写 2 行，只有今天的计数增加时写 3 行。同一时刻原样重试连会话和设备也不重写。初次补传、自动转入和清理过期记录的写入另计。

`npm test` 中的半小时核对测试先同步 31 天，再模拟一天 48 次核对。其中 24 次只增长今天的时长，另 24 次原样重传。按 SQLite `total_changes()` 实测，优化前共变更 1584 行，平均每次 33 行，优化后共变更 120 行，平均每次 2.5 行。这个数字只统计表内变更。[D1 的写入统计](https://developers.cloudflare.com/d1/platform/pricing/)还会计算索引写入，实际用量以平台统计为准。

## 官方 API 密钥

[官方 API 约定](../../docs/official-api.md)列出了四个账号服务接口。列出、创建和删除密钥要带登录会话，账号只能管理自己的密钥。创建和核对时，账号须有至少一个已激活、未收回且未到期的激活码，或为管理员。未设置 `OWNER_EMAIL` 时无人享有管理员权限。到期或收回后仍可列出、删除密钥，许可恢复后原密钥继续可用。

每个账号最多保留 5 个密钥。名称去掉首尾空白后为 1 至 40 个字符。完整密钥仅在创建成功时返回一次，D1 只保存 SHA-256 和末四位。删除账号时会同时删除所属密钥。

`POST /v1/api-keys/check` 从 `Authorization` 请求头读取密钥。缺失、格式错误、查不到和已删除均回 401 `invalid_api_key`。密钥存在时，`calls` 必须是 0 至 100000 的整数，缺失或不合法回 400 `bad_request`。传 0 只核对权限，不写库。正数表示新增的成功调用次数，服务在同一条语句里累计次数并更新 `last_used`。时间为 UTC 毫秒。核对成功仅返回密钥编号。

### 从已有许可服务升级和回退

仅在仓库主人确认上线后执行。沿用现有数据库、Worker 配置和机密，无需新建数据库、生成签名密钥或重新配置邮件。

1. 先运行下方的本地验收，记录当前线上 Worker 版本，核对已有的 `wrangler.local.toml` 和 D1 绑定。
2. 按文末第 2 步执行 `schema.sql`，在原许可库补建 `api_keys` 和账号索引，再按[加列说明](#已有许可库增加激活码密文列)核对密文列。重复执行保留原有数据。若升级失败，先保持原版本运行。
3. 确认建表成功后，只执行文末第 4 步的 `wrangler deploy`。用已激活的测试账号创建、列出密钥，以 `calls=0` 核对，再删除并确认直接核对返回 401。不要把密钥写进命令行、日志或截图。
4. 如需回退，先暂停官方 API 的对外调用，避免命中已有授权缓存。将账号 Worker 恢复到第 1 步记录的版本，保留新增表和索引。旧代码不读写新表，原账号和许可可继续使用。修复后按第 2、3 步重新验证，再恢复对外调用。

## 本地 Wrangler 验收

用 Node.js 22.19 或更高版本执行以下命令，可在本地 Wrangler 和临时 D1 中复验旧库重复升级、登录、许可、官方 API 密钥、并发限额和调用次数累计。先按上文完成 `npm ci`。验收脚本只使用随机生成的测试数据和内存密钥，无需登录 Cloudflare。

```powershell
npm install --no-save --package-lock=false wrangler@4.176.0
npm run test:wrangler
```

## 仓库主人决定上线后再执行

以下命令会变更云端资源。由仓库主人逐项确认数据库、域名、部署、发信和密钥安排后再执行。在本目录安装上文指定的 Wrangler，登录并确认目标账号及 Worker。

1. **升级已有服务**时保留原来的 `wrangler.local.toml` 和 D1 绑定，直接进入第 2 步。**首次部署**时才复制模板，并按 [D1 初始化指南](https://developers.cloudflare.com/d1/get-started/) 新建独立数据库。

   ```powershell
   Copy-Item -LiteralPath wrangler.toml -Destination wrangler.local.toml
   npx wrangler login
   npx wrangler d1 create qmdj-auth --config wrangler.local.toml
   ```

2. 核对本地配置中只有一条目标 `[[d1_databases]]` 绑定，`binding = "DB"`、`database_name = "qmdj-auth"`，并核实库 ID。**先升级表结构，再部署代码**。下列脚本使用 `IF NOT EXISTS`，在原账号库上补建许可、设备、用量、官方 API 密钥表及索引，可重复执行，保留已有账号、会话和验证码。

   ```powershell
   npx wrangler d1 execute qmdj-auth --remote --file=./schema.sql --config wrangler.local.toml
   ```

   已有许可库还须执行[激活码密文列迁移](#已有许可库增加激活码密文列)，核对成功后再继续。

3. 在已忽略的 `wrangler.local.toml` 的 `[vars]` 下保留 `DEV_MODE = "false"`，设置 `OWNER_EMAIL` 和 `MAIL_FROM`。真实地址只放在这份本地配置和 Cloudflare 配置里。首次启用发信时先在 Resend 添加自有域名并按[域名验证说明](https://resend.com/docs/dashboard/domains/introduction)完成验证。
4. 确认发布后部署 Worker。首次配置发信密钥时由仓库主人通过交互提示输入，已有密钥无需重设。[Cloudflare 的密钥说明](https://developers.cloudflare.com/workers/configuration/secrets/)指出 `wrangler secret put` 会立即发布新版本。

   ```powershell
   npx wrangler deploy --config wrangler.local.toml
   npx wrangler secret put RESEND_API_KEY --config wrangler.local.toml
   ```

5. **首次启用许可签名时只执行一次**下列命令。它生成 Ed25519 密钥对，将 PKCS#8 私钥的标准 base64 直接送入 `wrangler secret put LICENSE_SIGNING_KEY` 的标准输入，成功后仅打印公钥。此操作也会立即发布。再次执行会更换签名密钥，旧客户端无法验证新许可。轮换前须协调客户端公钥更新。

   ```powershell
   npm run --silent license:keygen
   ```

6. 将输出的公钥和 Worker HTTPS 根地址用于客户端构建。如需独立域名，在 Cloudflare 配置并确认 HTTPS 可用。不要把本地配置、数据库 ID、令牌、激活码或密钥放进提交、日志或聊天。
