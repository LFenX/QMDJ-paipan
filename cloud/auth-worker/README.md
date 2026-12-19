# 奇门遁甲排盘账号服务

独立的 Cloudflare Worker，处理邮箱注册、登录、密码、会话和安装包转发。账号使用单独的 D1 数据库，排盘输入和结果留在客户端。登录代码改编自 [lg-monitor 的 sync-worker](https://github.com/LFenX/lg-monitor/tree/main/cloud/sync-worker)，复用部分保留原版权头。

## 安装包转发

`GET /download/vX.Y.Z` 无需登录，按正式版号从本仓库 GitHub Release 流式转发 `qmdj-setup-X.Y.Z.exe`，不读取账号和数据库。非法版本、附加参数和缺失文件返回 404，转发失败返回 502。客户端直接向 GitHub 获取校验清单。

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

## 仓库主人决定上线后再执行

以下操作会变更云端资源。只在确认数据库、域名、部署和真实发信安排后由仓库主人执行。

1. 将 `wrangler.toml` 复制为已忽略提交的 `wrangler.local.toml`，保持 `DEV_MODE = "false"`。使用 Wrangler 4 登录 Cloudflare，并参照 [D1 初始化指南](https://developers.cloudflare.com/d1/get-started/) 新建独立数据库。

   ```powershell
   Copy-Item -LiteralPath wrangler.toml -Destination wrangler.local.toml
   npx wrangler@4 login
   npx wrangler@4 d1 create qmdj-auth --config wrangler.local.toml
   ```

2. 在本地配置中确认只有一条对应的 `[[d1_databases]]` 绑定，名称 `binding = "DB"`，库名 `database_name = "qmdj-auth"`，`database_id` 使用刚创建的库 ID。如果 Wrangler 已自动添加绑定，直接检查该条即可。确认库名无误后初始化空库。

   ```powershell
   npx wrangler@4 d1 execute qmdj-auth --remote --file=./schema.sql --config wrangler.local.toml
   ```

3. 在 Resend 添加自有发信域名，按[域名验证说明](https://resend.com/docs/dashboard/domains/introduction)设置 DNS 并等待验证通过。在本地配置的 `[vars]` 下填写该域名的 `MAIL_FROM`。真实发件地址、D1 ID 和本地配置均不提交。
4. 确认发布后部署 Worker，再由仓库主人通过交互提示输入密钥。按 [Cloudflare 密钥说明](https://developers.cloudflare.com/workers/configuration/secrets/)，`wrangler secret put` 会立即发布新版本。密钥只在终端提示时输入，不写入配置文件、命令参数、PR 或聊天。

   ```powershell
   npx wrangler@4 deploy --config wrangler.local.toml
   npx wrangler@4 secret put RESEND_API_KEY --config wrangler.local.toml
   ```

5. 将 Worker 的 HTTPS 根地址用于 Go 客户端的构建参数。如需单独的账号服务域名，在 Cloudflare 为此 Worker 配置自定义域并确认 HTTPS 可用。
