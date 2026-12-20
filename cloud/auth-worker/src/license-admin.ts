import { randomHex, sha256Hex } from './crypto.ts'
import { codeKey, DAY, generateCode, openCode, sealCode } from './license-token.ts'
import { usageReport } from './license-usage.ts'
import type { Env, Input } from './types.ts'
import { RequestError } from './types.ts'

export interface Key {
  id: string
  label: string
  activated_at: number
  expires_at: number
  revoked_at: number
}

export function state(key: Key, now: number) {
  if (key.revoked_at) return 'revoked'
  if (!key.activated_at) return 'unused'
  return key.expires_at && key.expires_at <= now ? 'expired' : 'active'
}

export function invalid(message: string) {
  return new RequestError(400, 'bad_request', message)
}

export function notFound() {
  return new RequestError(404, 'not_found', '找不到指定的接口或记录')
}

async function keys(env: Env, now: number, id?: string) {
  const db = env.DB
  // 在同一个快照里取密钥和设备，不读取散列或逐行查设备。
  const [records, bindings] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT k.id, k.code, tail, label, days, max_devices, COALESCE(u.email, '') AS email,
              k.created_at, activated_at, expires_at, revoked_at
       FROM license_keys k LEFT JOIN users u ON u.id = k.user_id
       WHERE ? IS NULL OR k.id = ? ORDER BY k.created_at DESC, k.rowid DESC`,
    ).bind(id ?? null, id ?? null),
    db.prepare(
      `SELECT key_id, device_id AS id, name, os, version, first_seen, last_seen
       FROM license_devices WHERE pending = 0 AND key_id IS NOT NULL AND (? IS NULL OR key_id = ?)
       ORDER BY first_seen, device_id`,
    ).bind(id ?? null, id ?? null),
  ])
  const byKey = new Map<string, Record<string, unknown>[]>()
  for (const { key_id, ...device } of bindings.results) {
    const devices = byKey.get(String(key_id)) ?? []
    devices.push(device)
    byKey.set(String(key_id), devices)
  }
  const reader = records.results.some(row => row.code) ? await codeKey(env.LICENSE_SIGNING_KEY).catch(() => null) : null
  return Promise.all(records.results.map(async ({ code, ...row }) => {
    const key = row as unknown as Key
    return { ...row, code: await openCode(reader, key.id, code), state: state(key, now), devices: byKey.get(key.id) ?? [] }
  }))
}

async function createKey(env: Env, input: Input, now: number) {
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (!label || Array.from(label).length > 40 || /[\u0000-\u001f\u007f]/.test(label)) {
    throw invalid('请填写 1 至 40 个字的备注')
  }
  const { days, max_devices } = input
  if (typeof days !== 'number' || ![0, 1, 3, 7, 14, 30, 90, 365].includes(days)) {
    throw invalid('请选择有效的激活期限')
  }
  if (typeof max_devices !== 'number' || ![0, 1, 2, 3, 5, 10].includes(max_devices)) {
    throw invalid('请选择有效的设备数')
  }
  const key = generateCode()
  const id = randomHex(16)
  const code = await sealCode(await codeKey(env.LICENSE_SIGNING_KEY), id, key)
  await env.DB.prepare(
    `INSERT INTO license_keys(id, key_hash, tail, label, days, max_devices, created_at, code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, await sha256Hex(key), key.slice(-5), label, days, max_devices, now, code).run()
  return { key, record: (await keys(env, now, id))[0] }
}

async function changeKey(db: D1Database, id: string, input: Input, now: number) {
  if (input.action === 'revoke') {
    await db.prepare(
      'UPDATE license_keys SET revoked_at = ? WHERE id = ? AND revoked_at = 0',
    ).bind(now, id).run()
  } else if (input.action === 'restore') {
    await db.prepare('UPDATE license_keys SET revoked_at = 0 WHERE id = ?').bind(id).run()
  } else if (input.action === 'extend') {
    const days = input.days
    if (typeof days !== 'number' || !Number.isSafeInteger(days * DAY) || days < 1 || !Number.isInteger(days)) {
      throw invalid('延长期限须为正整数天')
    }
    // 未使用的码只累计天数，已过期的码从延长当天重新起算。
    const result = await db.prepare(
      `UPDATE license_keys SET days = days + ?,
         expires_at = CASE WHEN activated_at = 0 THEN 0 ELSE MAX(?, expires_at) + ? END
       WHERE id = ? AND days > 0`,
    ).bind(days, now, days * DAY, id).run()
    if (!result.meta.changes) {
      if (!await db.prepare('SELECT 1 FROM license_keys WHERE id = ?').bind(id).first()) throw notFound()
      throw invalid('不过期的激活码不能延长')
    }
  } else {
    throw invalid('请选择收回、恢复或延长')
  }
}

export async function adminRequest(env: Env, method: string, url: URL, input: Input, now: number, ownerId: string) {
  const db = env.DB
  if (url.pathname === '/v1/admin/usage' && method === 'GET') {
    const days = url.searchParams.get('days') ?? '30'
    if (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > 400) {
      throw invalid('查询范围应为 1 至 400 天')
    }
    return usageReport(db, ownerId, now, Number(days))
  }
  if (url.pathname === '/v1/admin/keys') {
    if (method === 'GET') return { keys: await keys(env, now) }
    if (method === 'POST') return createKey(env, input, now)
  }
  const path = /^\/v1\/admin\/keys\/([a-z0-9_-]+)(?:\/devices\/(dev-[\w-]+)\/remove)?$/i.exec(url.pathname)
  if (!path || method !== 'POST') throw notFound()
  const [, id, device] = path
  if (device) {
    await db.prepare('DELETE FROM license_devices WHERE key_id = ? AND device_id = ?').bind(id, device).run()
  } else {
    await changeKey(db, id, input, now)
  }
  const [record] = await keys(env, now, id)
  if (!record) throw notFound()
  return record
}
