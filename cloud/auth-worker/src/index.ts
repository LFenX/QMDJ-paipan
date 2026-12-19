/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { apiKeyRequest } from './api-keys.ts'
import { hashPassword, isValidEmail, normalizeEmail, randomHex } from './crypto.ts'
import { download } from './download.ts'
import { licenseRequest } from './license.ts'
import type { Mail } from './mail.ts'
import { consumeCode, limit, requestCode } from './otp.ts'
import { checkPassword, issue, password, resetPassword, sessionRequest } from './session.ts'
import type { Env, Input, User } from './types.ts'
import { RequestError } from './types.ts'

interface Dependencies {
  now?: () => number
  send?: (env: Env, mail: Mail) => Promise<void>
}

function json(data: unknown, status = 200, retry?: number) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (retry !== undefined) headers.set('Retry-After', String(retry))
  return Response.json(data, { status, headers })
}

async function readInput(request: Request): Promise<Input> {
  const reader = request.body?.getReader()
  if (!reader) return {}
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 16 * 1024) {
        await reader.cancel()
        throw new RequestError(413, 'bad_request', '请求体超过 16 KB')
      }
      text += decoder.decode(value, { stream: true })
    }
    const data = JSON.parse(text + decoder.decode())
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch (err) {
    if (err instanceof RequestError) throw err
  }
  throw new RequestError(400, 'bad_request', '请求体必须是有效的 JSON 对象')
}

const postPaths = new Set(['otp/request', 'register', 'otp/verify', 'login', 'password/reset', 'password', 'logout'])

async function route(request: Request, env: Env, deps: Dependencies) {
  const pathname = new URL(request.url).pathname
  const now = (deps.now ?? Date.now)()
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  if (pathname === '/v1/api-keys' || pathname.startsWith('/v1/api-keys/')) {
    return apiKeyRequest(request, env, now, readInput)
  }
  if (pathname.startsWith('/v1/license/') || pathname.startsWith('/v1/admin/')) {
    return licenseRequest(request, env, ip, now, readInput)
  }
  const prefix = '/v1/auth/'
  const path = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : ''
  if (!(request.method === 'GET' && path === 'me') && !(request.method === 'POST' && postPaths.has(path))) {
    throw new RequestError(404, 'not_found', '没有这个接口')
  }
  const input = await readInput(request)
  const db = env.DB
  if (path === 'me' || path === 'logout' || path === 'password') {
    return sessionRequest(request, db, path, input, ip, now)
  }

  const email = normalizeEmail(input.email)
  if (!isValidEmail(email)) throw new RequestError(400, 'invalid_email', '请输入有效的邮箱地址')
  if (input.remember !== undefined && typeof input.remember !== 'boolean') {
    throw new RequestError(400, 'bad_request', '保持登录必须是布尔值')
  }
  const remember = input.remember === true
  const purpose = path === 'otp/request' ? input.purpose :
    path === 'password/reset' ? 'reset' : path === 'register' ? 'register' : 'login'
  if (purpose !== 'register' && purpose !== 'login' && purpose !== 'reset') {
    throw new RequestError(400, 'bad_request', '验证码用途无效')
  }

  // 在查询账号之前限制 IP，切换邮箱也不能绕开配额。
  if (path === 'otp/request') await limit(db, 'send:ip:' + ip, 30, 60, now)
  else if (path === 'login') await limit(db, 'pwd:ip:' + ip, 60, 15, now)
  else await limit(db, 'verify:ip:' + ip, 60, 15, now)

  const user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first<User>()
  if (purpose === 'register' && user) throw new RequestError(409, 'account_exists', '这个邮箱已经注册过了，请直接登录')
  if (path === 'otp/request' && purpose === 'register') return requestCode(env, email, purpose, now, deps.send)

  if (path === 'register') {
    const value = input.password === undefined || input.password === '' ? '' : password(input.password)
    await consumeCode(db, email, 'register', input.code, now)
    const secret = value ? await hashPassword(value) : null
    const account = {
      id: randomHex(16), email, password_hash: secret?.hash ?? null, password_salt: secret?.salt ?? null,
    }
    const result = await db.prepare(
      `INSERT INTO users (id, email, password_hash, password_salt, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING`,
    ).bind(account.id, email, account.password_hash, account.password_salt, now, now).run()
    if (!result.meta.changes) throw new RequestError(409, 'account_exists', '这个邮箱已经注册过了，请直接登录')
    return issue(db, account, remember, now)
  }

  if (!user) throw new RequestError(404, 'account_not_found', '这个邮箱还没有注册，请先注册')
  if (path === 'otp/request') return requestCode(env, email, purpose, now, deps.send)
  if (path === 'password/reset') {
    const next = password(input.new_password)
    await consumeCode(db, email, 'reset', input.code, now)
    return resetPassword(db, user, next, now)
  }
  if (path === 'login') await checkPassword(db, user, input.password, now)
  else await consumeCode(db, email, 'login', input.code, now)
  return issue(db, user, remember, now)
}

export async function handleRequest(request: Request, env: Env, deps: Dependencies = {}): Promise<Response> {
  try {
    if (new URL(request.url).pathname.startsWith('/download/')) return await download(request)
    return json(await route(request, env, deps))
  } catch (err) {
    if (err instanceof RequestError) {
      const { code, message, retry } = err
      return json({ error: { code, message, retry_after_seconds: retry } }, err.status, retry)
    }
    return json({ error: { code: 'network_error', message: '账号服务暂时不可用，请稍后再试' } }, 502)
  }
}

export default {
  fetch(request: Request, env: Env) {
    return handleRequest(request, env)
  },
} satisfies ExportedHandler<Env>
