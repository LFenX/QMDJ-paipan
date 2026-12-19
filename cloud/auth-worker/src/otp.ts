/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { cleanup } from './cleanup.ts'
import { constantTimeEqual, randomHex, randomOTP, sha256Hex } from './crypto.ts'
import { sendOTP } from './mail.ts'
import type { Mail } from './mail.ts'
import type { Env, Purpose } from './types.ts'
import { RequestError } from './types.ts'

const MINUTE = 60_000
const COOLDOWN = MINUTE
const OTP_TTL = 10 * MINUTE
const MAX_ATTEMPTS = 5
const SEND_LIMIT = 6

function throttled(until: number, now: number, code = 'rate_limited') {
  const seconds = Math.max(1, Math.ceil((until - now) / 1000))
  const reason = code === 'otp_cooldown' ? '发送过于频繁' : '请求次数过多'
  return new RequestError(429, code, `${reason}，请 ${seconds} 秒后再试`, seconds)
}

export async function limit(db: D1Database, key: string, max: number, minutes: number, now: number) {
  // 原子递增避免并行请求同时通过限流检查，窗口内重试不延长等待时间。
  const row = await db.prepare(
    `INSERT INTO rate_limits (bucket, count, window_end) VALUES (?, 1, ?)
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN window_end <= ? THEN 1 ELSE count + 1 END,
       window_end = CASE WHEN window_end <= ? THEN excluded.window_end ELSE window_end END
     RETURNING count, window_end`,
  ).bind(await sha256Hex(key), now + minutes * MINUTE, now, now).first<{ count: number; window_end: number }>()
  if (!row) throw new Error('无法检查请求次数')
  if (row.count > max) throw throttled(row.window_end, now)
}

export async function requestCode(
  env: Env, email: string, purpose: Purpose, now: number, send: (env: Env, mail: Mail) => Promise<void> = sendOTP,
) {
  const code = randomOTP()
  const salt = randomHex(16)
  const hash = await sha256Hex(salt + ':' + code)
  // 冷却和小时配额要与新码一起写入，两个并发请求才能只发一封。
  const reserve = env.DB.prepare(
    `INSERT INTO otp_codes (email, purpose, code_hash, salt, expires_at, created_at, sent_count, window_end)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(email) DO UPDATE SET
       purpose = excluded.purpose, code_hash = excluded.code_hash, salt = excluded.salt,
       attempts = 0, expires_at = excluded.expires_at, used_at = NULL, created_at = excluded.created_at,
       sent_count = CASE WHEN window_end <= excluded.created_at THEN 1 ELSE sent_count + 1 END,
       window_end = CASE WHEN window_end <= excluded.created_at THEN excluded.window_end ELSE window_end END
     WHERE created_at <= ? AND (window_end <= excluded.created_at OR sent_count < ?)`,
  ).bind(email, purpose, hash, salt, now + OTP_TTL, now, now + 60 * MINUTE, now - COOLDOWN, SEND_LIMIT)
  const [result] = await env.DB.batch([reserve, ...cleanup(env.DB, now)])

  if (result.meta.changes !== 1) {
    const row = await env.DB.prepare('SELECT created_at, sent_count, window_end FROM otp_codes WHERE email = ?')
      .bind(email).first<{ created_at: number; sent_count: number; window_end: number }>()
    if (!row) throw new Error('无法检查验证码发送时间')
    if (row.sent_count >= SEND_LIMIT && row.window_end > now) throw throttled(row.window_end, now)
    throw throttled(row.created_at + COOLDOWN, now, 'otp_cooldown')
  }

  try {
    await send(env, { email, purpose, code })
  } catch (err) {
    // 邮件失败后允许立即重试，但不能撤销随后成功发出的新码。
    await env.DB.prepare(
      'UPDATE otp_codes SET used_at = ?, created_at = ?, sent_count = sent_count - 1 WHERE email = ? AND salt = ?',
    ).bind(now, now - COOLDOWN, email, salt).run()
    if (err instanceof RequestError) throw err
    throw new RequestError(502, 'mail_failed', '验证码发送失败，请稍后再试')
  }
  return { cooldown_seconds: COOLDOWN / 1000, expires_in_seconds: OTP_TTL / 1000 }
}

interface OTP {
  code_hash: string
  salt: string
  attempts: number
  expires_at: number
  used_at: number | null
}

export async function consumeCode(db: D1Database, email: string, purpose: Purpose, value: unknown, now: number) {
  const code = typeof value === 'string' ? value.trim() : ''
  if (!/^\d{6}$/.test(code)) throw new RequestError(400, 'invalid_code', '请输入 6 位数字验证码')
  const invalid = new RequestError(400, 'invalid_code', '验证码不正确或已失效，请重新获取')
  const row = await db.prepare('SELECT * FROM otp_codes WHERE email = ? AND purpose = ?').bind(email, purpose).first<OTP>()
  if (!row || row.used_at !== null || row.attempts >= MAX_ATTEMPTS) throw invalid
  if (row.expires_at <= now) throw new RequestError(400, 'code_expired', '验证码已过期，请重新获取')

  const ok = constantTimeEqual(await sha256Hex(row.salt + ':' + code), row.code_hash)
  // 复查盐、次数和使用状态；只有本次更新成功的请求可以继续签发会话。
  const result = await db.prepare(
    `UPDATE otp_codes SET used_at = ?, attempts = attempts + 1
     WHERE email = ? AND salt = ? AND used_at IS NULL AND attempts < ? AND expires_at > ?`,
  ).bind(ok ? now : null, email, row.salt, MAX_ATTEMPTS, now).run()
  if (!ok || result.meta.changes !== 1) throw invalid
}
