import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { randomHex, randomToken, sha256Hex } from '../src/crypto.ts'
import { handleRequest } from '../src/index.ts'
import { DAY } from '../src/license-token.ts'
import type { Env } from '../src/types.ts'
import { openLocalD1 } from './d1.ts'

const root = 'api-keys'
const start = Date.UTC(2026, 11, 20)
const ownerEmail = 'owner@example.com'

function grant(db: DatabaseSync, uid: string, expires = 0) {
  const id = randomHex(16)
  db.prepare(
    `INSERT INTO license_keys (id, key_hash, tail, label, days, max_devices, user_id, created_at, activated_at, expires_at)
     VALUES (?, ?, ?, '测试', ?, 1, ?, ?, ?, ?)`,
  ).run(id, randomHex(32), randomHex(3).slice(0, 5), expires ? 1 : 0, uid, start, start, expires)
  return id
}

async function setup(t: TestContext) {
  const db = openLocalD1()
  t.after(() => db.raw.close())
  const env: Env = { DB: db as unknown as D1Database, OWNER_EMAIL: ' ' + ownerEmail.toUpperCase() + ' ' }
  let now = start
  async function account(email: string) {
    const id = randomHex(16)
    const token = randomToken()
    db.raw.prepare('INSERT INTO users(id, email, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, email, now, now)
    db.raw.prepare('INSERT INTO sessions VALUES (?, ?, 1, ?, ?)').run(await sha256Hex(token), id, now, now + 7 * DAY)
    return { id, token }
  }
  const owner = await account(ownerEmail)
  const user = await account('user@example.com')
  async function call(token: string, path: string, body?: unknown, status = 200) {
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (token) headers.set('Authorization', 'Bearer ' + token)
    const request = new Request('https://auth.example.com/v1/' + path, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const res = await handleRequest(request, env, { now: () => now })
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    const data = await res.json()
    if (status) assert.equal(res.status, status, data.error?.code)
    return data
  }
  const create = (token: string, name: unknown = '脚本', status = 200) => call(token, root, { name }, status)
  const check = (key: string, calls: unknown, status = 200) => call(key, root + '/check', { calls }, status)
  const remove = (token: string, id: string, status = 200) => call(token, root + '/' + id + '/delete', {}, status)
  const list = async (token: string) => (await call(token, root)).keys
  return { db, env, owner, user, call, create, check, list, remove, setTime: (n: number) => { now = n } }
}

test('密钥只返回一次，账号只可列出和删除自己的密钥', async t => {
  const { db, owner, user, call, create, list, remove } = await setup(t)
  grant(db.raw, user.id)
  const name = '🌙'.repeat(40)
  const { key, record } = await create(user.token, ' ' + name + ' ')
  assert.ok(/^qmdj-sk-[\w-]{43}$/.test(key))
  assert.equal(Buffer.from(key.slice(8), 'base64url').length, 32)
  assert.deepEqual(record, { id: record.id, name, tail: key.slice(-4), created_at: start, last_used: 0, calls: 0 })
  const row = db.raw.prepare('SELECT * FROM api_keys').get()!
  assert.ok(!JSON.stringify(row).includes(key))
  assert.ok(row.key_hash === await sha256Hex(key))
  const next = await create(user.token, '新脚本')
  assert.ok(key !== next.key)
  assert.deepEqual(await list(user.token), [next.record, record])
  assert.deepEqual(await list(owner.token), [])
  const missing = await remove(owner.token, randomHex(16), 404)
  assert.equal(missing.error.code, 'not_found')
  assert.deepEqual(await remove(owner.token, record.id, 404), missing)
  for (const token of ['', key]) {
    assert.equal((await call(token, root, undefined, 401)).error.code, 'unauthorized')
    assert.equal((await create(token, name, 401)).error.code, 'unauthorized')
    assert.equal((await remove(token, record.id, 401)).error.code, 'unauthorized')
    assert.equal((await call(token, 'auth/me', undefined, 401)).error.code, 'unauthorized')
  }
  assert.deepEqual(await remove(user.token, record.id), { ok: true })
  assert.deepEqual(await remove(user.token, record.id, 404), missing)
  assert.deepEqual(await list(user.token), [next.record])
})

test('未配置管理员时不给特权，激活到期、收回和恢复立即影响创建和核对', async t => {
  const { db, env, owner, user, call, create, check, list, remove, setTime } = await setup(t)
  const admin = await create(owner.token)
  assert.deepEqual(await check(admin.key, 0), { id: admin.record.id })
  for (const value of [undefined, '', '  ']) {
    env.OWNER_EMAIL = value
    assert.equal((await create(owner.token, '管理', 403)).error.code, 'license_required')
    assert.equal((await check(admin.key, 1, 403)).error.code, 'license_required')
  }
  assert.equal((await create(user.token, '未激活', 403)).error.code, 'license_required')
  const id = grant(db.raw, user.id, start + DAY)
  const { key, record } = await create(user.token)
  const spare = await create(user.token)
  env.OWNER_EMAIL = ownerEmail
  const change = (action: string) => call(owner.token, 'admin/keys/' + id, { action, days: 1 })
  await change('revoke')
  assert.equal((await check(key, 50, 403)).error.code, 'license_required')
  assert.equal((await create(user.token, '已收回', 403)).error.code, 'license_required')
  assert.deepEqual(await remove(user.token, spare.record.id), { ok: true })
  assert.deepEqual(await list(user.token), [record])
  await change('restore')
  assert.deepEqual(await check(key, 2), { id: record.id })
  setTime(start + DAY)
  assert.equal((await check(key, 50, 403)).error.code, 'license_required')
  assert.equal((await create(user.token, '到期', 403)).error.code, 'license_required')
  await change('extend')
  assert.deepEqual(await check(key, 1), { id: record.id })
  assert.deepEqual(await list(user.token), [{ ...record, calls: 3, last_used: start + DAY }])
  grant(db.raw, user.id)
  await change('revoke')
  assert.deepEqual(await check(key, 0), { id: record.id })
})

test('名称有边界，并发争抢第五个名额时只成功一次，删除可释放名额', async t => {
  const { owner, user, db, create, list, remove } = await setup(t)
  for (const name of ['', '  ', '中'.repeat(41), '换\n行', '控\u0000制', null, 1, {}, []]) {
    assert.equal((await create(owner.token, name, 400)).error.code, 'invalid_name')
  }
  for (let i = 0; i < 4; i++) await create(owner.token, String(i))
  const attempts = await Promise.all([create(owner.token, '甲', 0), create(owner.token, '乙', 0)])
  assert.equal(attempts.filter(r => r.record).length, 1)
  assert.equal(attempts.filter(r => r.error?.code === 'api_key_limit').length, 1)
  assert.equal((await create(owner.token, '超限', 409)).error.code, 'api_key_limit')
  const keys = await list(owner.token)
  assert.equal(keys.length, 5)
  grant(db.raw, user.id)
  await create(user.token)
  await remove(owner.token, keys[0].id)
  await create(owner.token)
  assert.equal((await list(owner.token)).length, 5)
  db.raw.prepare('DELETE FROM users WHERE id = ?').run(owner.id)
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM api_keys').get()!.n, 1)
  assert.equal((await list(user.token)).length, 1)
})

test('缺失、格式错误、未知和已删除密钥一律拒绝，格式不符不查库', async t => {
  const { db, owner, env, create, check, remove, call } = await setup(t)
  const { key, record } = await create(owner.token)
  const unknown = randomToken('qmdj-sk-')
  const denied = await check(unknown, 0, 401)
  assert.equal(denied.error.code, 'invalid_api_key')
  assert.deepEqual(await call(key, root + '/check?key=ignored', { calls: 1 }, 401), denied)
  let queries = 0
  env.DB = { prepare() { queries++; throw new Error('格式不符不应查库') } } as unknown as D1Database
  for (const bad of ['', owner.token, 'bad', key + 'A', key.slice(0, -1), key.slice(0, -1) + '+', key.toUpperCase()]) {
    assert.deepEqual(await check(bad, 1, 401), denied)
  }
  assert.equal(queries, 0)
  env.DB = db as unknown as D1Database
  await remove(owner.token, record.id)
  for (const value of [key, unknown, 'bad']) {
    assert.deepEqual(await check(value, 2, 401), denied)
    for (const calls of [undefined, null, 0, -1, '1', 100001]) {
      assert.deepEqual(await check(value, calls, 401), denied)
    }
    assert.deepEqual(await call(value, root + '/check', [], 401), denied)
  }
})

test('只接受 0 至 100000 的整数，补报次数并发累加且时间不倒退', async t => {
  const { db, owner, create, check, list, setTime } = await setup(t)
  const { key, record } = await create(owner.token)
  for (const calls of [undefined, null, '1', -1, 0.5, 100001, true, [], {}]) {
    assert.equal((await check(key, calls, 400)).error.code, 'bad_request')
  }
  const writes = () => db.raw.prepare('SELECT total_changes() AS n').get()!.n
  const before = writes()
  assert.deepEqual(await check(key, 0), { id: record.id })
  assert.equal(writes(), before)
  assert.deepEqual(await list(owner.token), [record])
  setTime(start + 1000)
  const results = await Promise.all([1, 100000, 12, 8].map(n => check(key, n)))
  for (const r of results) assert.deepEqual(r, { id: record.id })
  setTime(start + 500)
  await check(key, 1)
  setTime(start + 2000)
  await check(key, 0)
  assert.deepEqual(await list(owner.token), [{ ...record, calls: 100022, last_used: start + 1000 }])
})

test('已有许可的账号库可重复升级，升级前后的数据不丢失', () => {
  const sql = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
  const before = sql.split('CREATE TABLE IF NOT EXISTS api_keys')[0]
  assert.ok(before.length < sql.length)
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(before)
    db.prepare('INSERT INTO users(id, email, created_at, updated_at) VALUES (?, ?, ?, ?)').run('u', ownerEmail, start, start)
    db.prepare('INSERT INTO sessions VALUES (?, ?, 1, ?, ?)').run(randomHex(32), 'u', start, start + DAY)
    const license = grant(db, 'u')
    db.prepare(
      "INSERT INTO license_devices VALUES ('u', 'dev-a', ?, 0, '测试手机', 'android', '0.3.0', ?, ?)",
    ).run(license, start, start)
    db.exec("INSERT INTO license_usage VALUES ('u', 'dev-a', '2026-12-20', 3, 2, 1)")
    const history = () => ['users', 'sessions', 'license_keys', 'license_devices', 'license_usage'].map(table =>
      db.prepare('SELECT * FROM ' + table).all())
    const original = history()
    db.exec(sql)
    db.prepare(
      "INSERT INTO api_keys(id, user_id, key_hash, name, tail, created_at) VALUES ('a', 'u', ?, '测试', ?, ?)",
    ).run(randomHex(32), randomHex(2), start)
    db.exec(sql)
    assert.deepEqual(history(), original)
    assert.equal(db.prepare('SELECT name FROM api_keys').get()!.name, '测试')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})
