import { randomHex, randomToken, sha256Hex } from './crypto.ts'
import { invalid, notFound } from './license-admin.ts'
import { ownerEmail, validLicense } from './license.ts'
import { requireSession } from './session.ts'
import { RequestError, type Env, type Input } from './types.ts'

const root = '/v1/api-keys'
const fields = 'id, name, tail, created_at, last_used, calls'

// 官方接口跟随账号的许可，不占用设备名额。把权限检查放在写入语句内，避免收回后还能写入。
const allowed = `(lower(trim(u.email)) = ? OR EXISTS (
  SELECT 1 FROM license_keys WHERE user_id = u.id AND activated_at <> 0 AND ${validLicense}
))`

function licenseRequired() {
  return new RequestError(403, 'license_required', '请先激活账号或续期后再使用官方 API')
}

function invalidKey() {
  return new RequestError(401, 'invalid_api_key', 'API 密钥无效，请检查后重试')
}

async function create(env: Env, uid: string, raw: unknown, now: number) {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name || Array.from(name).length > 40 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new RequestError(400, 'invalid_name', '请填写 1 至 40 个字的密钥名称')
  }
  const key = randomToken('qmdj-sk-')
  const owner = ownerEmail(env)
  // 两个同时争抢最后一个名额的请求必须由数据库串行判定。
  const record = await env.DB.prepare(
    `INSERT INTO api_keys (id, user_id, key_hash, name, tail, created_at)
     SELECT ?, u.id, ?, ?, ?, ? FROM users u
     WHERE u.id = ? AND ${allowed} AND (SELECT COUNT(*) FROM api_keys WHERE user_id = u.id) < 5
     RETURNING ${fields}`,
  ).bind(randomHex(16), await sha256Hex(key), name, key.slice(-4), now, uid, owner, now).first()
  if (record) return { key, record }

  if (!await env.DB.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND ${allowed}`).bind(uid, owner, now).first()) {
    throw licenseRequired()
  }
  throw new RequestError(409, 'api_key_limit', '每个账号最多保留 5 个 API 密钥')
}

async function check(request: Request, env: Env, now: number, read: (req: Request) => Promise<Input>) {
  const key = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!key || !/^qmdj-sk-[A-Za-z0-9_-]{43}$/.test(key) || new URL(request.url).search) throw invalidKey()
  const hash = await sha256Hex(key)
  try {
    const { calls } = await read(request)
    if (typeof calls !== 'number' || !Number.isInteger(calls) || calls < 0 || calls > 100000) {
      throw invalid('调用次数必须是 0 到 100000 之间的整数')
    }
    const owner = ownerEmail(env)
    const match = `key_hash = ? AND EXISTS (SELECT 1 FROM users u WHERE u.id = api_keys.user_id AND ${allowed})`
    // 单纯核对无需写库。并发补报只能累加，晚到的请求不能让最近使用时间倒退。
    const result = calls === 0
      ? await env.DB.prepare(`SELECT id FROM api_keys WHERE ${match}`).bind(hash, owner, now).first()
      : await env.DB.prepare(
          `UPDATE api_keys SET calls = calls + ?, last_used = MAX(last_used, ?) WHERE ${match} RETURNING id`,
        ).bind(calls, now, hash, owner, now).first()
    if (result) return result
    throw licenseRequired()
  } catch (err) {
    // 请求体错误也不能让无效密钥收到不同的答复；成功路径无需额外读取。
    if (err instanceof RequestError &&
        !await env.DB.prepare('SELECT 1 FROM api_keys WHERE key_hash = ?').bind(hash).first()) throw invalidKey()
    throw err
  }
}

export async function apiKeyRequest(request: Request, env: Env, now: number, read: (req: Request) => Promise<Input>) {
  const path = new URL(request.url).pathname
  const post = request.method === 'POST'
  if (post && path === root + '/check') return check(request, env, now, read)
  const { user } = await requireSession(request, env.DB, now)
  if (path === root) {
    if (request.method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT ${fields} FROM api_keys WHERE user_id = ? ORDER BY created_at DESC, rowid DESC`,
      ).bind(user.id).all()
      return { keys: rows.results }
    }
    if (post) return create(env, user.id, (await read(request)).name, now)
  }
  const match = /^\/v1\/api-keys\/([0-9a-f]{32})\/delete$/i.exec(path)
  if (!post || !match) throw notFound()
  await read(request)
  const result = await env.DB.prepare('DELETE FROM api_keys WHERE id = ? AND user_id = ?').bind(match[1], user.id).run()
  if (!result.meta.changes) throw notFound()
  return { ok: true }
}
