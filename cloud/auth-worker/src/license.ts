import { cleanup } from './cleanup.ts'
import { normalizeEmail, sha256Hex } from './crypto.ts'
import { adminRequest, invalid, notFound, state, type Key } from './license-admin.ts'
import { codeFormat, codeKey, DAY, issueLicense, sealCode, signingKey } from './license-token.ts'
import { readUsage, saveUsage, type Usage } from './license-usage.ts'
import { limit } from './otp.ts'
import { requireSession } from './session.ts'
import { RequestError, type Env, type Input } from './types.ts'

export function ownerEmail(env: Env) {
  // 未配置时不能匹配任何账号。
  return normalizeEmail(env.OWNER_EMAIL) || null
}

export const validLicense = 'revoked_at = 0 AND (expires_at = 0 OR expires_at > ?)'

interface Device {
  id: string
  name: string
  os: string
  version: string
}

function readDevice(raw: unknown): Device {
  const { id, name, os, version } = (raw ?? {}) as Input
  if (typeof id !== 'string' || !/^dev-[\w-]{1,96}$/.test(id) ||
      typeof name !== 'string' || !name.trim() || Array.from(name).length > 64 || /[\u0000-\u001f\u007f]/.test(name) ||
      (os !== 'windows' && os !== 'android') || typeof version !== 'string' || !/^[\w.+-]{1,64}$/.test(version)) {
    throw invalid('请提供有效的设备编号、名称、系统和版本')
  }
  return { id, name: name.trim(), os, version }
}

function invalidKey() {
  return new RequestError(400, 'invalid_key', '激活码无效，请检查后重试')
}

async function activate(env: Env, uid: string, device: Device, raw: unknown, now: number) {
  const key = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  if (!codeFormat.test(key)) throw invalidKey()
  const db = env.DB
  const found = await db.prepare("SELECT id, code = '' AS missing FROM license_keys WHERE key_hash = ?")
    .bind(await sha256Hex(key)).first<{ id: string; missing: number }>()
  if (!found) throw invalidKey()
  // 配置缺失时不能先占名额或开始计时。
  const signer = await signingKey(env.LICENSE_SIGNING_KEY)
  const id = found.id
  const { id: dev, name, os, version } = device
  // 旧码只在本次设备获准后补存。并发激活不能覆盖先前写入的密文。
  const backfill = found.missing ? [db.prepare(
    `UPDATE license_keys SET code = ? WHERE id = ? AND code = '' AND user_id = ? AND ${validLicense}
     AND EXISTS (SELECT 1 FROM license_devices WHERE user_id = ? AND device_id = ? AND key_id = ? AND pending = 0)`,
  ).bind(await sealCode(await codeKey(env.LICENSE_SIGNING_KEY), id, key), id, uid, now, uid, dev, id)] : []
  // 首次绑定、名额判断与设备写入必须在同一笔 D1 事务内，已占位的设备可以重试。
  const [, admission, , result] = await db.batch<Key & { user_id: string }>([
    db.prepare(
      `UPDATE license_keys SET user_id = ?, activated_at = ?,
         expires_at = CASE WHEN days = 0 THEN 0 ELSE ? + days * ? END
       WHERE id = ? AND user_id IS NULL AND revoked_at = 0`,
    ).bind(uid, now, now, DAY, id),
    db.prepare(
      `INSERT INTO license_devices (user_id, device_id, key_id, name, os, version, first_seen, last_seen)
       SELECT user_id, ?, id, ?, ?, ?, ?, ? FROM license_keys k
       WHERE id = ? AND user_id = ? AND ${validLicense}
         AND (max_devices = 0
              OR EXISTS (SELECT 1 FROM license_devices WHERE key_id = k.id AND device_id = ? AND pending = 0)
              OR (SELECT COUNT(*) FROM license_devices WHERE key_id = k.id AND pending = 0) < max_devices)
       ON CONFLICT(user_id, device_id) DO UPDATE SET key_id = excluded.key_id, pending = 0,
         name = excluded.name, os = excluded.os, version = excluded.version,
         first_seen = CASE WHEN key_id = excluded.key_id AND pending = 0 THEN first_seen ELSE excluded.first_seen END,
         last_seen = MAX(last_seen, excluded.last_seen)`,
    ).bind(dev, name, os, version, now, now, id, uid, now, dev),
    // 换码后只有原来已登记的设备可以在下次核对时自动转入，不能提前占用新名额。
    db.prepare(
      `UPDATE license_devices SET key_id = ?, pending = 1 WHERE user_id = ? AND key_id <> ?
       AND EXISTS (SELECT 1 FROM license_devices WHERE user_id = ? AND device_id = ? AND key_id = ? AND pending = 0)`,
    ).bind(id, uid, id, uid, dev, id),
    db.prepare('SELECT id, user_id, label, activated_at, expires_at, revoked_at FROM license_keys WHERE id = ?')
      .bind(id),
    ...backfill,
  ])
  const record = result.results[0]
  if (!record) throw invalidKey()
  if (record.revoked_at) throw new RequestError(403, 'key_revoked', '激活码已被收回')
  if (record.user_id !== uid) throw new RequestError(409, 'key_bound', '激活码已绑定其他账号')
  if (state(record, now) === 'expired') throw new RequestError(403, 'key_expired', '激活码已过期')
  if (!admission.meta.changes) throw new RequestError(409, 'key_device_limit', '激活码的设备数已满')
  return issueLicense(signer, uid, dev, now, id, record.label, record.expires_at, key.slice(-5))
}

async function check(env: Env, uid: string, owner: boolean, device: Device, rows: Usage[], now: number) {
  const db = env.DB
  const { id: dev, name, os, version } = device
  const save = saveUsage(db, uid, dev, rows, owner)
  if (owner) {
    const signer = await signingKey(env.LICENSE_SIGNING_KEY)
    await db.batch([
      db.prepare(
        `INSERT INTO license_devices (user_id, device_id, name, os, version, first_seen, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, device_id) DO UPDATE SET name = excluded.name, os = excluded.os,
           version = excluded.version, last_seen = MAX(last_seen, excluded.last_seen)
         WHERE last_seen < excluded.last_seen OR name <> excluded.name OR os <> excluded.os OR version <> excluded.version`,
      ).bind(uid, dev, name, os, version, now, now),
      ...save, ...cleanup(db, now),
    ])
    return issueLicense(signer, uid, dev, now, 'owner', '终极管理员', 0, '')
  }

  // 核对只能更新已有设备，不能让已移除的设备通过心跳重新注册。
  const [, result] = await db.batch<Key & { pending: number; tail: string }>([
    db.prepare(
      `UPDATE license_devices SET pending = 0, first_seen = ?, name = ?, os = ?, version = ?, last_seen = MAX(last_seen, ?)
       WHERE user_id = ? AND device_id = ? AND pending = 1 AND EXISTS (
         SELECT 1 FROM license_keys k WHERE k.id = license_devices.key_id AND k.user_id = license_devices.user_id
           AND ${validLicense}
           AND (max_devices = 0 OR (SELECT COUNT(*) FROM license_devices WHERE key_id = k.id AND pending = 0) < max_devices)
       )`,
    ).bind(now, name, os, version, now, uid, dev, now),
    db.prepare(
      `SELECT k.id, k.tail, label, activated_at, expires_at, revoked_at, d.pending FROM license_devices d
       JOIN license_keys k ON k.id = d.key_id AND k.user_id = d.user_id
       WHERE d.user_id = ? AND d.device_id = ?`,
    ).bind(uid, dev),
    db.prepare(
      `UPDATE license_devices SET name = ?, os = ?, version = ?, last_seen = MAX(last_seen, ?)
       WHERE user_id = ? AND device_id = ? AND key_id IS NOT NULL AND pending = 0
         AND (last_seen < ? OR name <> ? OR os <> ? OR version <> ?)`,
    ).bind(name, os, version, now, uid, dev, now, name, os, version),
    ...save, ...cleanup(db, now),
  ])
  const record = result.results[0]
  const status = record ? state(record, now) : 'missing'
  if (!record || status !== 'active') return { state: status, token: '', owner: false, tail: '' }
  if (record.pending) return { state: 'missing', token: '', owner: false, tail: '', problem: '激活码的设备数已满' }
  return issueLicense(await signingKey(env.LICENSE_SIGNING_KEY), uid, dev, now, record.id, record.label, record.expires_at, record.tail)
}

export async function licenseRequest(
  request: Request, env: Env, ip: string, now: number, read: (req: Request) => Promise<Input>,
) {
  const url = new URL(request.url)
  const { user } = await requireSession(request, env.DB, now)
  const owner = ownerEmail(env) === normalizeEmail(user.email)
  if (url.pathname.startsWith('/v1/admin/')) {
    if (!owner) throw new RequestError(403, 'owner_required', '只有终极管理员可以操作')
    return adminRequest(env, request.method, url, await read(request), now, user.id)
  }
  const activating = url.pathname === '/v1/license/activate'
  if (request.method !== 'POST' || (!activating && url.pathname !== '/v1/license/check')) throw notFound()
  if (activating) {
    await limit(env.DB, 'activate:ip:' + ip, 60, 15, now)
    await limit(env.DB, 'activate:user:' + user.id, 10, 15, now)
  }
  const input = await read(request)
  const device = readDevice(input.device)
  if (activating && !owner) return activate(env, user.id, device, input.key, now)
  return check(env, user.id, owner, device, readUsage(input.usage, now), now)
}
