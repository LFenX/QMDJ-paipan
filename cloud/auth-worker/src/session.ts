/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { cleanup } from './cleanup.ts'
import { hashPassword, randomToken, sha256Hex, verifyPassword } from './crypto.ts'
import { limit } from './otp.ts'
import type { Input, User } from './types.ts'
import { RequestError } from './types.ts'

const DAY = 24 * 60 * 60 * 1000
const REMEMBER_TTL = 90 * DAY
const SESSION_TTL = 7 * DAY

function signedOut() {
  return new RequestError(401, 'unauthorized', '登录状态已失效，请重新登录')
}

export function password(value: unknown): string {
  if (typeof value !== 'string' || Array.from(value).length < 8 || Array.from(value).length > 128) {
    throw new RequestError(400, 'weak_password', '密码长度需在 8 到 128 个字符之间')
  }
  return value
}

export async function checkPassword(
  db: D1Database, user: User, value: unknown, now: number, action: 'login' | 'change' = 'login',
) {
  await limit(db, 'pwd:email:' + user.email, 10, 15, now)
  if (!user.password_hash || !user.password_salt || typeof value !== 'string' ||
      !(await verifyPassword(value, user.password_salt, user.password_hash))) {
    const message = action === 'change' ? '当前密码不正确' : '邮箱或密码不正确，也可以使用验证码登录'
    throw new RequestError(400, 'invalid_credentials', message)
  }
}

function profile(user: User, remember: boolean) {
  return { uid: user.id, email: user.email, has_password: !!user.password_hash, remember }
}

export async function issue(db: D1Database, user: User, remember: boolean, now: number) {
  const token = randomToken()
  const hash = await sha256Hex(token)
  const expires = now + (remember ? REMEMBER_TTL : SESSION_TTL)
  // 校验密码后可能刚发生重设，不能凭旧凭据再创建会话。
  const insert = db.prepare(
    `INSERT INTO sessions (token_hash, user_id, remember, last_seen, expires_at)
     SELECT ?, id, ?, ?, ? FROM users WHERE id = ? AND password_hash IS ?`,
  ).bind(hash, Number(remember), now, expires, user.id, user.password_hash)
  const [result] = await db.batch([insert, ...cleanup(db, now)])
  if (!result.meta.changes) throw new RequestError(400, 'invalid_credentials', '账号状态已变更，请重新登录')
  return { token, ...profile(user, remember) }
}

export async function resetPassword(db: D1Database, user: User, next: string, now: number) {
  const { hash, salt } = await hashPassword(next)
  // 改密与撤销旧会话必须同时提交，否则旧会话仍可在密码重设后使用。
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
      .bind(hash, salt, now, user.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ])
  return { ok: true }
}

async function bearerHash(request: Request) {
  const match = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')
  if (!match) throw signedOut()
  return sha256Hex(match[1])
}

export async function requireSession(request: Request, db: D1Database, now: number) {
  const tokenHash = await bearerHash(request)
  // 续期和读取账号使用同一快照，重复请求不能把最近使用时间倒退或写回原值。
  const [, result] = await db.batch<User & { remember: number }>([
    db.prepare(
      `UPDATE sessions SET last_seen = ?,
         expires_at = MAX(expires_at, ? + CASE WHEN remember = 1 THEN ? ELSE ? END)
       WHERE token_hash = ? AND expires_at > ? AND last_seen < ?`,
    ).bind(now, now, REMEMBER_TTL, SESSION_TTL, tokenHash, now, now),
    db.prepare(
      `SELECT u.id, u.email, u.password_hash, u.password_salt, s.remember
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    ).bind(tokenHash, now),
  ])
  const user = result.results[0]
  if (!user) throw signedOut()
  return { user, tokenHash, remember: !!user.remember }
}

export async function sessionRequest(
  request: Request, db: D1Database, path: string, input: Input, ip: string, now: number,
) {
  if (path === 'logout') {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await bearerHash(request)).run()
    return { ok: true }
  }
  const { user, tokenHash, remember } = await requireSession(request, db, now)
  if (path === 'me') return profile(user, remember)

  const next = password(input.new_password)
  await limit(db, 'pwd:ip:' + ip, 60, 15, now)
  if (user.password_hash) {
    if (!input.current_password) throw new RequestError(400, 'current_password_required', '请填写当前密码')
    await checkPassword(db, user, input.current_password, now, 'change')
  }
  const { hash, salt } = await hashPassword(next)
  const result = await db.prepare(
    `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ?
     WHERE id = ? AND password_hash IS ?
       AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = users.id AND expires_at > ?)`,
  ).bind(hash, salt, now, user.id, user.password_hash, tokenHash, now).run()
  if (!result.meta.changes) throw signedOut()
  return { ...profile(user, remember), has_password: true }
}
