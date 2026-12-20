import assert from 'node:assert/strict'
import { createDecipheriv, hkdfSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { createSigningKey } from '../dev/license-keygen.ts'
import { migrateLicenseCode } from '../dev/migrate-license-code.ts'
import { beijingDay, cleanup } from '../src/cleanup.ts'
import { randomHex, sha256Hex } from '../src/crypto.ts'
import { handleRequest } from '../src/index.ts'
import { DAY, generateCode } from '../src/license-token.ts'
import { saveUsage } from '../src/license-usage.ts'
import type { Env } from '../src/types.ts'
import { openLocalD1 } from './d1.ts'

const owner = 'owner@example.com'
const user = 'one@example.com'
const other = 'two@example.com'
const device = { id: 'dev-a', name: 'Windows 电脑', os: 'windows', version: '0.3.0' }
const phone = { id: 'dev-b', name: '安卓手机', os: 'android', version: '0.3.1' }
const options = { label: '首批用户', days: 30, max_devices: 1 }
const start = Date.UTC(2026, 11, 19, 16)
const post = 'POST'
const get = 'GET'

async function setup(t: TestContext) {
  const db = openLocalD1()
  t.after(() => db.raw.close())
  const env: Env = { DB: db as unknown as D1Database, OWNER_EMAIL: owner }
  const publicKey = createSigningKey(value => {
    env.LICENSE_SIGNING_KEY = value
    return true
  })
  const verifier = await crypto.subtle.importKey('raw', Buffer.from(publicKey, 'base64'), 'Ed25519', false, ['verify'])
  const tokens = new Map<string, string>()
  const ids = new Map<string, string>()
  let time = start
  for (const email of [owner, user, other]) {
    const id = randomHex(16)
    const token = randomHex(32)
    ids.set(email, id)
    tokens.set(email, token)
    db.raw.prepare('INSERT INTO users (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, email, time, time)
    db.raw.prepare('INSERT INTO sessions VALUES (?, ?, 1, ?, ?)').run(await sha256Hex(token), id, time, time + 900 * DAY)
  }

  async function call(email: string, method: string, path: string, body?: unknown, ip = '192.0.2.1') {
    const headers = new Headers({ 'Content-Type': 'application/json', 'CF-Connecting-IP': ip })
    if (email) headers.set('Authorization', 'Bearer ' + tokens.get(email))
    const request = new Request('https://auth.example.com/v1/' + path, {
      headers, method, body: body === undefined ? undefined : JSON.stringify(body),
    })
    const response = await handleRequest(request, env, { now: () => time })
    const data = await response.json()
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return { data, status: response.status, error: data.error?.code, retry: response.headers.get('Retry-After') }
  }

  async function create(overrides: Partial<typeof options> = {}) {
    const r = await call(owner, post, 'admin/keys', { ...options, ...overrides })
    assert.equal(r.status, 200)
    return r.data
  }

  async function decode(data: { state: string; token: string }) {
    assert.equal(data.state, 'active')
    assert.equal(typeof data.token, 'string')
    const [body, sig, extra] = data.token.split('.')
    assert.ok(!extra && body && sig && !data.token.includes('='))
    assert.ok(await crypto.subtle.verify('Ed25519', verifier, Buffer.from(sig, 'base64url'), Buffer.from(body)))
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  }
  const activate = (key: string, d = device, email = user) => call(email, post, 'license/activate', { key, device: d })
  const check = (d = device, email = user, usage?: unknown) => call(email, post, 'license/check', { device: d, usage })
  const change = (id: string, action: string, days?: number) => call(owner, post, 'admin/keys/' + id, { action, days })
  return { db, env, ids, setTime: (n: number) => { time = n }, call, create, decode, activate, check, change }
}

test('已有账号库可重复升级，既有记录和会话原样保留', () => {
  const sql = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(sql.slice(0, sql.indexOf('CREATE TABLE IF NOT EXISTS license_keys')))
    db.prepare('INSERT INTO users(id,email,created_at,updated_at) VALUES (?,?,?,?)').run('u', user, start, start)
    db.prepare('INSERT INTO sessions VALUES (?, ?, 1, ?, ?)').run(randomHex(32), 'u', start, start + DAY)
    const existing = () => ['users', 'sessions', 'otp_codes', 'rate_limits'].map(table =>
      db.prepare('SELECT * FROM ' + table).all())
    const before = existing()
    db.exec(sql)
    db.exec(sql)
    assert.deepEqual(existing(), before)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM license_devices').get()!.n, 0)
  } finally {
    db.close()
  }
})

test('已有激活码表只加一列，重复执行、响应丢失和新库均保留数据', t => {
  const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
  for (const mode of ['old', 'new', 'lost']) {
    const db = new DatabaseSync(':memory:')
    t.after(() => db.close())
    db.exec(mode === 'new' ? schema : schema.replace(/,\s+code\s+TEXT NOT NULL DEFAULT ''\n\);/, '\n);'))
    db.prepare(`INSERT INTO license_keys(id, key_hash, tail, label, days, max_devices, created_at)
                VALUES (?, ?, ?, ?, 1, 1, ?)`).run('old', randomHex(32), '旧记录', '迁移测试', start)
    db.exec(schema)
    let writes = 0
    const execute = (sql: string) => {
      if (sql.startsWith('PRAGMA')) {
        return JSON.stringify([{ success: true, results: db.prepare(sql).all() }])
      }
      assert.equal(sql, "ALTER TABLE license_keys ADD COLUMN code TEXT NOT NULL DEFAULT ''")
      db.exec(sql)
      writes++
      if (mode === 'lost') throw new Error('模拟回包丢失')
      return JSON.stringify([{ success: true, results: [] }])
    }
    const before = db.prepare('SELECT * FROM license_keys').get()!
    assert.equal(migrateLicenseCode(execute), mode === 'old')
    assert.deepEqual({ ...db.prepare('SELECT * FROM license_keys').get() }, { ...before, code: '' })
    db.exec("UPDATE license_keys SET code = '已有密文'")
    assert.equal(migrateLicenseCode(execute), false)
    assert.equal(db.prepare('SELECT code FROM license_keys').get()!.code, '已有密文')
    assert.equal(writes, mode === 'new' ? 0 : 1)
  }
  for (const reply of ['{}', '[]', '[{"success":true,"results":[]}]', '[{"success":false}]']) {
    assert.throws(() => migrateLicenseCode(() => reply))
  }
})

test('管理接口全部依赖有效会话的邮箱，未配置时无人可管理', async t => {
  const { call, env, check, decode, ids } = await setup(t)
  const routes = [[get, 'admin/keys'], [post, 'admin/keys'], [post, 'admin/keys/a'],
    [post, 'admin/keys/a/devices/dev-a/remove'], [get, 'admin/usage?days=30']]
  for (const [method, path] of routes) {
    const body = method === post ? { owner: true, email: owner } : undefined
    assert.equal((await call('', method, path, body)).error, 'unauthorized')
    const forbidden = await call(user, method, path, body)
    assert.equal(forbidden.status, 403)
    assert.equal(forbidden.error, 'owner_required')
  }
  for (const path of ['license/check', 'license/activate']) {
    assert.equal((await call('', post, path, { device })).status, 401)
  }
  env.OWNER_EMAIL = undefined
  for (const [method, path] of routes) assert.equal((await call(owner, method, path)).error, 'owner_required')
  assert.deepEqual((await check(device, owner)).data, { state: 'missing', owner: false, token: '', tail: '' })
  env.OWNER_EMAIL = ' ' + owner.toUpperCase() + ' '
  const licensed = await check(device, owner)
  assert.equal(licensed.data.owner, true)
  assert.equal(licensed.data.tail, '')
  assert.deepEqual(await decode(licensed.data), {
    v: 1, kid: 'owner', uid: ids.get(owner), dev: device.id, label: '终极管理员',
    exp: 0, ren: start + 7 * DAY, iat: start,
  })
  env.OWNER_EMAIL = ''
  assert.equal((await check(device, owner)).data.state, 'missing')
})

test('格式错误和不存在的码提示相同，激活码加密存储并保留摘要与末五位', async t => {
  const { create, call, activate, db } = await setup(t)
  const { key, record } = await create()
  assert.ok(/^QMDJ(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}){4}$/.test(key))
  assert.ok(record.tail === key.slice(-5))
  assert.equal(record.state, 'unused')
  assert.equal(record.email, '')
  assert.equal(record.expires_at, 0)
  assert.equal(record.activated_at, 0)
  const listing = (await call(owner, get, 'admin/keys')).data
  assert.ok(record.code === key && JSON.stringify(listing.keys) === JSON.stringify([record]))
  const row = db.raw.prepare('SELECT * FROM license_keys').get()!
  assert.ok(row.key_hash === await sha256Hex(key))
  assert.ok(typeof row.code === 'string' && row.code.startsWith('v1.') && !JSON.stringify(listing).includes(row.code))
  assert.ok(!JSON.stringify(row).includes(key) && !JSON.stringify(listing).includes(row.key_hash as string))
  const missing = await activate(generateCode())
  assert.equal(missing.error, 'invalid_key')
  assert.deepEqual((await activate('')).data, missing.data)
  assert.deepEqual((await activate('x')).data, missing.data)
  for (const invalid of [{ days: '3' }, { days: 31 }, { max_devices: 4 }, { label: ' ' }, { label: '字'.repeat(41) }]) {
    assert.equal((await call(owner, post, 'admin/keys', { ...options, ...invalid })).error, 'bad_request')
  }
  for (const d of [{ os: 'unknown' }, { id: '' }, { id: 'dev-/' }, { name: '' }, { version: 1 }]) {
    assert.equal((await call(user, post, 'license/check', { device: { ...device, ...d } })).error, 'bad_request')
  }
  const next = await create({ label: '字'.repeat(40) })
  assert.equal((await call(owner, get, 'admin/keys')).data.keys[0].id, next.record.id)
})

test('每条记录独立加密并绑定编号，单条损坏或机密不可用不影响管理列表', async t => {
  const { create, db, call, env, change } = await setup(t)
  const first = await create()
  const second = await create()
  const id = first.record.id
  const read = (id: string) => db.raw.prepare('SELECT code FROM license_keys WHERE id = ?').get(id)!.code as string
  const list = async () => (await call(owner, get, 'admin/keys')).data.keys
  const raw = Buffer.from(read(id).slice(3), 'base64')
  const iv = raw.subarray(0, 12)
  assert.ok(!iv.equals(Buffer.from(read(second.record.id).slice(3), 'base64').subarray(0, 12)))
  const key = hkdfSync('sha256', Buffer.from(env.LICENSE_SIGNING_KEY!, 'base64'), Buffer.alloc(0), 'qmdj license code v1', 32)
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key), iv)
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(raw.subarray(-16))
  const plain = Buffer.concat([cipher.update(raw.subarray(12, -16)), cipher.final()])
  assert.ok(plain.toString() === first.key)
  for (const action of ['revoke', 'restore', 'extend']) {
    assert.ok((await change(id, action, 1)).data.code === first.key)
  }
  raw[12] ^= 1
  for (const bad of [read(second.record.id), 'v1.' + raw.toString('base64'), 'v1.%', '']) {
    db.raw.prepare('UPDATE license_keys SET code = ? WHERE id = ?').run(bad, id)
    const [b, a] = await list()
    assert.ok(a.id === id && a.code === '' && b.code === second.key)
  }
  createSigningKey(value => {
    env.LICENSE_SIGNING_KEY = value
    return true
  })
  assert.ok((await list()).every((row: { code: string }) => row.code === ''))
  env.LICENSE_SIGNING_KEY = undefined
  assert.ok((await list()).every((row: { code: string }) => row.code === ''))
  assert.equal((await call(owner, post, 'admin/keys', options)).status, 503)
  assert.equal((await list()).length, 2)
})

test('旧码只在设备获准激活后补存一次，普通请求与错误均不返回激活码', async t => {
  const { create, db, call, activate, check, decode, change } = await setup(t)
  const { key, record } = await create()
  const path = 'admin/keys/' + record.id
  const list = async () => (await call(owner, get, 'admin/keys')).data.keys[0]
  const read = () => db.raw.prepare('SELECT code FROM license_keys').get()!.code
  db.raw.prepare("UPDATE license_keys SET code = ''").run()
  assert.ok((await list()).code === '')
  await change(record.id, 'revoke')
  assert.equal((await activate(key)).error, 'key_revoked')
  assert.ok(read() === '')
  await change(record.id, 'restore')
  const active = await activate(' ' + key.toLowerCase() + ' ')
  const saved = read()
  assert.ok(saved && saved !== key && (await list()).code === key)
  assert.equal((await activate(key)).status, 200)
  assert.ok(read() === saved)
  for (const who of ['', user]) {
    for (const [method, route] of [[get, 'admin/keys'], [post, 'admin/keys'], [post, path], [post, path + '/devices/dev-a/remove']]) {
      const denied = await call(who, method, route, method === post ? { ...options, key, code: key } : undefined)
      assert.equal(denied.status, who ? 403 : 401)
      assert.ok(!JSON.stringify(denied.data).includes(key) && !('code' in denied.data))
    }
  }
  for (const data of [active.data, await decode(active.data), (await check()).data,
    (await call(owner, get, 'admin/usage')).data, (await call(user, get, 'api-keys')).data,
    (await activate(key, phone)).data, (await activate(key, phone, other)).data]) {
    assert.ok(!('code' in data) && !JSON.stringify(data).includes(key) && !JSON.stringify(data).includes(saved as string))
  }
  assert.ok((await call(owner, post, path + '/devices/dev-a/remove', {})).data.code === key)
})

test('首次激活才开始计时，收回、恢复、过期与三种延长基准', async t => {
  const { create, activate, ids, decode, check, change, setTime } = await setup(t)
  const { key, record } = await create({ days: 1 })
  const id = record.id
  setTime(start + 10 * DAY)
  const unused = (await change(id, 'extend', 2)).data
  assert.equal(unused.days, 3)
  assert.equal(unused.expires_at, 0)
  const first = await activate(key)
  assert.equal(first.status, 200)
  assert.equal(first.data.tail, record.tail)
  assert.equal((await check()).data.tail, record.tail)
  assert.deepEqual(await decode(first.data), {
    v: 1, kid: id, uid: ids.get(user), dev: device.id, label: options.label, exp: start + 13 * DAY,
    ren: start + 13 * DAY, iat: start + 10 * DAY,
  })
  assert.equal((await activate(key, phone, other)).error, 'key_bound')
  assert.equal((await change(id, 'revoke')).data.state, 'revoked')
  assert.deepEqual((await check()).data, { owner: false, token: '', state: 'revoked', tail: '' })
  assert.equal((await activate(key)).error, 'key_revoked')
  const restored = (await change(id, 'restore')).data
  assert.equal(restored.state, 'active')
  assert.equal(restored.email, user)
  assert.equal(restored.activated_at, start + 10 * DAY)
  assert.equal(restored.revoked_at, 0)
  setTime(start + 11 * DAY)
  assert.equal((await change(id, 'extend', 1)).data.expires_at, start + 14 * DAY)
  setTime(start + 14 * DAY)
  assert.deepEqual((await check()).data, { owner: false, token: '', state: 'expired', tail: '' })
  assert.equal((await activate(key)).error, 'key_expired')
  setTime(start + 20 * DAY)
  assert.equal((await change(id, 'extend', 7)).data.expires_at, start + 27 * DAY)
  assert.equal((await check()).data.state, 'active')
  assert.equal((await change(id, 'extend', 0)).error, 'bad_request')
  const forever = await create({ days: 0, max_devices: 0 })
  assert.equal((await change(forever.record.id, 'extend', 7)).error, 'bad_request')
  const permanent = await decode((await activate(forever.key)).data)
  assert.equal(permanent.exp, 0)
  assert.equal(permanent.ren, start + 27 * DAY)
  assert.equal((await activate(forever.key, phone)).status, 200)
})

test('两账号抢首绑、两设备抢最后一个名额均只有一次成功，可重试和移除', async t => {
  const { create, activate, call, check, decode } = await setup(t)
  const contest = await create({ max_devices: 0 })
  const claims = await Promise.all([activate(contest.key), activate(contest.key, phone, other)])
  assert.equal(claims.filter(c => c.status === 200).length, 1)
  assert.equal(claims.filter(c => c.error === 'key_bound').length, 1)
  const { key, record } = await create({ max_devices: 2 })
  const initial = { ...device, id: 'dev-initial' }
  const payload = await decode((await activate(key, initial)).data)
  assert.equal(payload.ren, start + 7 * DAY)
  assert.equal(payload.exp, start + 30 * DAY)
  const pair = await Promise.all([activate(key), activate(key, phone)])
  assert.equal(pair.filter(c => c.status === 200).length, 1)
  assert.equal(pair.filter(c => c.error === 'key_device_limit').length, 1)
  const [winner, loser] = pair[0].status === 200 ? [device, phone] : [phone, device]
  assert.equal((await activate(key, winner)).status, 200)
  const removed = await call(owner, post, 'admin/keys/' + record.id + '/devices/' + winner.id + '/remove', {})
  assert.deepEqual(removed.data.devices.map((d: typeof device) => d.id), [initial.id])
  assert.equal((await check(winner)).data.state, 'missing')
  assert.equal((await activate(key, loser)).status, 200)
  assert.equal((await check(winner)).data.state, 'missing')
})

test('换码后原设备按名额自动转入，已移除设备不能复活，名额释放可再核对', async t => {
  const { create, activate, call, check, decode } = await setup(t)
  const previous = await create({ max_devices: 0 })
  const removed = { ...device, id: 'dev-removed' }
  const third = { ...device, id: 'dev-third' }
  for (const d of [device, phone, third, removed]) assert.equal((await activate(previous.key, d)).status, 200)
  await call(owner, post, 'admin/keys/' + previous.record.id + '/devices/' + removed.id + '/remove', {})
  const fresh = await create({ max_devices: 2 })
  assert.equal((await activate(fresh.key)).status, 200)
  const [a, b] = await Promise.all([check(phone), check(third)])
  const [winner, loser] = a.data.state === 'active' ? [phone, third] : [third, phone]
  assert.equal((await decode((await check(winner)).data)).kid, fresh.record.id)
  const blocked = (a.data.state === 'active' ? b : a).data
  assert.equal(blocked.state, 'missing')
  assert.ok(blocked.token === '' && !blocked.owner)
  assert.equal(blocked.problem, '激活码的设备数已满')
  const keys = (await call(owner, get, 'admin/keys')).data.keys
  assert.equal(keys[0].devices.length, 2)
  assert.equal(keys[1].devices.length, 0)
  await call(owner, post, 'admin/keys/' + fresh.record.id + '/devices/' + winner.id + '/remove', {})
  assert.equal((await check(removed)).data.state, 'missing')
  assert.equal((await decode((await check(loser)).data)).kid, fresh.record.id)
})

test('签名不可用时不占设备和首绑，不能输出私钥或伪造成功', async t => {
  const { create, activate, check, call, env } = await setup(t)
  const { key } = await create()
  env.LICENSE_SIGNING_KEY = undefined
  assert.equal((await activate(key)).status, 503)
  env.LICENSE_SIGNING_KEY = randomHex(10)
  const failed = await check(device, owner)
  assert.equal(failed.status, 503)
  assert.ok(!JSON.stringify(failed.data).includes(env.LICENSE_SIGNING_KEY))
  assert.equal((await call(owner, get, 'admin/keys')).data.keys[0].state, 'unused')
  assert.throws(() => createSigningKey(() => false), /写入许可签名密钥失败/)
})

test('激活按账号与 IP 分别限流，切换其中之一不能放大配额', async t => {
  const { call, setTime } = await setup(t)
  const attempts = (email: string, ip: string) => call(email, post, 'license/activate', { device, key: '' }, ip)
  for (let i = 0; i < 10; i++) assert.equal((await attempts(user, '192.0.2.' + i)).error, 'invalid_key')
  const r = await attempts(user, '192.0.2.50')
  assert.equal(r.error, 'rate_limited')
  assert.ok(Number(r.retry) > 0)
  for (let i = 0; i < 60; i++) await attempts(user, '192.0.2.99')
  assert.equal((await attempts(other, '192.0.2.99')).status, 429)
  setTime(start + 15 * 60_000)
  assert.equal((await attempts(user, '192.0.2.99')).error, 'invalid_key')
})

test('按北京日期逐项去重，区间与累计分开，管理员计入明细但不计入总数', async t => {
  const { create, activate, check, call } = await setup(t)
  const { key, record } = await create({ max_devices: 2 })
  await activate(key)
  await activate(key, phone)
  const day = '2026-12-20'
  assert.equal(beijingDay(start - 1), '2026-12-19')
  const today = { day, seconds: 130, charts: 4, api_calls: 5 }
  const yesterday = { day: '2026-12-19', seconds: 80, charts: 1, api_calls: 0 }
  for (let i = 0; i < 2; i++) {
    const r = await check(device, user, [today, yesterday])
    assert.equal(r.status, 200)
  }
  await check(device, user, [{ ...today, seconds: 100, charts: 5, api_calls: 7 }])
  await check(phone, user, [today])
  await check(device, owner, [today])
  await check(device, other, [today])
  const { data } = await call(owner, get, 'admin/usage?days=1')
  assert.equal(data.from, day)
  assert.equal(data.to, day)
  assert.deepEqual(data.total, { users: 2, active_users: 1, seconds: 260, charts: 9, api_calls: 12 })
  assert.deepEqual(data.days, [{ day, users: 1, seconds: 260, charts: 9, api_calls: 12 }])
  const byEmail = Object.fromEntries(data.users.map((u: { email: string }) => [u.email, u]))
  assert.deepEqual(byEmail[user], { email: user, key_id: record.id, label: options.label,
    first_seen: start, last_seen: start, active_days: 1, devices: 2, total_seconds: 340,
    seconds: 260, charts: 9, api_calls: 12 })
  assert.equal(byEmail[owner].owner, true)
  assert.equal(byEmail[owner].seconds, 130)
  assert.equal(byEmail[other].active_days, 0)
  await check(phone, user, [{ ...today, seconds: 86400 }])
  const longer = (await call(owner, get, 'admin/usage?days=400')).data
  assert.equal(longer.days[0].seconds, 86400)
  assert.equal(longer.total.seconds, 86480)
  assert.equal(longer.users[0].active_days, 2)
})

test('31 天补传、北京零点、非法日历和计数、400 天保留边界', async t => {
  const { db, call, check, activate, create } = await setup(t)
  await activate((await create()).key)
  const row = { day: beijingDay(start), seconds: 1, charts: 0, api_calls: 0 }
  const period = Array.from({ length: 31 }, (_, i) => ({ ...row, day: beijingDay(start, i) }))
  assert.equal((await check(device, user, period)).status, 200)
  assert.equal((await check(device, user, [row, row])).status, 200)
  for (const usage of [null, {}, [...period, row], [{ ...row, seconds: -1 }],
    [{ ...row, day: beijingDay(start, 31) }], [{ ...row, day: beijingDay(start, -1) }],
    [{ ...row, day: '2026-11-31' }], [{ ...row, seconds: 86401 }], [{ ...row, charts: 1.5 }],
    [{ ...row, api_calls: '1' }]]) {
    assert.equal((await check(device, user, usage)).error, 'bad_request')
  }
  for (const days of ['0', '401', '-1', '1.1', 'abc']) {
    assert.equal((await call(owner, get, 'admin/usage?days=' + days)).error, 'bad_request')
  }
  assert.equal((await call(owner, get, 'admin/usage')).data.total.seconds, 30)
  const count = () => db.raw.prepare('SELECT COUNT(*) AS n FROM license_usage').get()!.n
  assert.equal(count(), 31)
  await db.batch(cleanup(db, start + 399 * DAY))
  assert.equal(count(), 1)
  await db.batch(cleanup(db, start + 400 * DAY))
  assert.equal(count(), 0)
})

test('重复或回退的累计值不写入，只更新有增长的日期', async t => {
  const { db, env, ids, activate, create, check } = await setup(t)
  await activate((await create()).key)
  const rows = Array.from({ length: 31 }, (_, i) => ({
    day: beijingDay(start, i), seconds: 2, charts: 1, api_calls: 3,
  }))
  const changes = async () => {
    const results = await env.DB.batch(saveUsage(env.DB, ids.get(user)!, device.id, rows, false))
    return results.reduce((sum, result) => sum + result.meta.changes, 0)
  }
  assert.equal(await changes(), 31)
  assert.equal(await changes(), 0)
  rows[0].seconds--
  assert.equal(await changes(), 0)
  rows[0].api_calls++
  rows[1].charts++
  rows[2].seconds++
  assert.equal(await changes(), 3)
  const count = () => db.raw.prepare('SELECT total_changes() AS n').get()!.n
  const before = count()
  assert.equal((await check(device, user, rows)).status, 200)
  assert.equal(count(), before)
  assert.equal((await check(phone, owner, rows)).status, 200)
  const after = count()
  assert.equal((await check(phone, owner, rows)).status, 200)
  assert.equal(count(), after)
})

test('每半小时核对一次，全天只写会话、设备和有增长的日期', async t => {
  const { db, check, activate, create, setTime } = await setup(t)
  await activate((await create()).key)
  const morning = start + DAY
  const usage = Array.from({ length: 31 }, (_, i) => ({
    day: beijingDay(morning, i), seconds: 1, charts: 0, api_calls: 0,
  }))
  // 先完成首批同步并清理激活限流记录，再计算稳定运行时的写入行数。
  setTime(morning)
  assert.equal((await check(device, user, usage)).status, 200)
  const count = () => Number(db.raw.prepare('SELECT total_changes() AS n').get()!.n)
  const before = count()
  for (let i = 0; i < 48; i++) {
    setTime(morning + 1000 + i * 30 * 60 * 1000)
    if (i % 2) usage[0].seconds++
    assert.equal((await check(device, user, usage)).status, 200)
  }
  assert.equal(count() - before, 48 * 2 + 24)
})
