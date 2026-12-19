import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { handleRequest } from '../src/index.ts'
import type { Mail } from '../src/mail.ts'
import type { Env } from '../src/types.ts'
import { createSigningKey } from './license-keygen.ts'
import { openLocalD1 } from '../test/d1.ts'

const host = '127.0.0.1'
const localPath = /^\/v1\/(?:(?:auth|admin|license)\/|api-keys(?:[/?]|$))/

export async function startLocal(port: number, display: (mail: Mail) => void, showPublicKey?: (key: string) => void) {
  const db = openLocalD1()
  // 只传入内存库和本机收件函数，避免读取环境中的发信配置。
  const env: Env = { DB: db as unknown as Env['DB'], OWNER_EMAIL: 'owner@example.com' }
  // 本机联调不读取线上签名材料，每次启动的许可证随内存账号库一起失效。
  const publicKey = createSigningKey(value => {
    env.LICENSE_SIGNING_KEY = value
    return true
  })
  showPublicKey?.(publicKey)
  const send = async (_env: Env, mail: Mail) => display(mail)

  async function serve(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store')
    const authority = host + ':' + req.socket.localPort
    // 只接受桌面客户端的请求，防止其他网站借浏览器操作本机服务。
    if (req.headers.host !== authority || 'origin' in req.headers || 'sec-fetch-site' in req.headers) {
      res.writeHead(403).end()
      return
    }
    if (!req.url || !localPath.test(req.url) || (req.method !== 'GET' && req.method !== 'POST')) {
      res.writeHead(404).end()
      return
    }

    const headers = new Headers({ 'CF-Connecting-IP': host })
    if (req.headers.authorization) headers.set('Authorization', req.headers.authorization)
    let body: Buffer | undefined
    if (req.method === 'POST') {
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        res.writeHead(415).end()
        return
      }
      headers.set('Content-Type', 'application/json')
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length
        if (size > 16 * 1024) {
          res.writeHead(413, { Connection: 'close' }).end()
          return
        }
        chunks.push(chunk)
      }
      body = Buffer.concat(chunks)
    }

    const request = new Request('http://' + authority + req.url, { method: req.method, headers, body })
    const reply = await handleRequest(request, env, { send })
    res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text())
  }

  const server = createServer((req, res) => {
    serve(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  server.once('close', () => db.raw.close())
  server.listen(port, host)
  try {
    await once(server, 'listening')
  } catch (err) {
    server.close()
    throw err
  }
  return server
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 8787)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('请指定 1 到 65535 之间的端口号。')
    process.exitCode = 1
  } else {
    try {
      const server = await startLocal(port, ({ purpose, code }) => {
        const action = { register: '注册', login: '登录', reset: '重设密码' }[purpose]
        console.log('[仅本机] ' + action + '验证码 ' + code)
      }, key => console.log('本次联调公钥 ' + key))
      console.log('本机账号服务 http://' + host + ':' + port + '，不发邮件。按 Ctrl+C 退出并清空内存数据。')
      process.once('SIGINT', () => server.close())
      process.once('SIGTERM', () => server.close())
    } catch {
      console.error('本机账号服务启动失败，请检查端口是否可用。')
      process.exitCode = 1
    }
  }
}
