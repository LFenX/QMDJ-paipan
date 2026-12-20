import { rm } from 'node:fs/promises'
import { test } from 'node:test'
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { hashPassword, randomHex, randomToken, sha256Hex } from '../src/crypto.ts'
import { beijingDay } from '../src/cleanup.ts'
import { migrateLicenseCode } from '../dev/migrate-license-code.ts'

test('在本地 Wrangler 验证旧库升级、许可和官方 API 密钥接口', async (t) => {
  const root = process.cwd()
  // 直接启动 CLI，结束时只关闭本次创建的进程。
  const cli = resolve('node_modules/wrangler/wrangler-dist/cli.js')
  if (!existsSync(cli)) throw new Error('请先按 README 安装本地 Wrangler')
  mkdirSync(join(root, 'build'), { recursive: true })
  const tmp = mkdtempSync(join(root, 'build', 'local-license-'))
  // Windows 会在子进程退出后短暂保留工作目录的句柄。
  t.after(() => rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  const env = {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
    CI: 'true',
    WRANGLER_LOG_PATH: join(tmp, 'logs'),
    XDG_CONFIG_HOME: tmp,
    HOME: tmp,
    USERPROFILE: tmp,
    APPDATA: tmp,
    LOCALAPPDATA: tmp,
  }
  for (const k of Object.keys(env))
    if (/^(CF_|CLOUDFLARE_(?!LOAD)|RESEND_|LICENSE_|OWNER_|WRANGLER_API)/.test(k)) delete env[k]
  const config = join(tmp, 'wrangler.toml')
  const common = ['--local', '--config', config, '--persist-to', join(tmp, 'state')]
  writeFileSync(
    config,
    `name = "qmdj-local-smoke"
main = "worker.ts"
compatibility_date = "2026-06-01"
[[d1_databases]]
binding = "DB"
database_name = "test-db"
database_id = "${randomUUID()}"
`,
  )
  writeFileSync(
    join(tmp, 'worker.ts'),
    `import app from '../../src/index.ts'
let signing
async function create() {
  const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify'])
  const pkcs8=await crypto.subtle.exportKey('pkcs8',pair.privateKey)
  return btoa(String.fromCharCode(...new Uint8Array(pkcs8)))
}
export default {async fetch(request,env) {
   signing??=create()
   return app.fetch(request,{DB:env.DB, OWNER_EMAIL:'owner@example.com', LICENSE_SIGNING_KEY:await signing})
}}`,
  )
  const password = randomHex(20)
  const { hash, salt } = await hashPassword(password)
  const now = Date.now()
  const people = ['owner@example.com', 'one@example.com', 'two@example.com']
  const users = people
    .map((email) => `INSERT INTO users VALUES ('${randomHex(16)}','${email}','${hash}','${salt}',${now},${now});`)
    .join('\n')
  const schema = readFileSync('schema.sql', 'utf8')
  const licensed = schema.split('CREATE TABLE IF NOT EXISTS api_keys')[0].replace(/,\s+code\s+TEXT NOT NULL DEFAULT ''\n\);/, '\n);')
  const old = licensed.split('CREATE TABLE IF NOT EXISTS license_keys')[0]
  assert.ok(old.length < licensed.length && licensed.length < schema.length)
  // 升级前已到期的许可不能让已有账号获得新权限。
  const expired = randomToken('qmdj-sk-')
  const oldLicense = `INSERT INTO license_keys
    (id,key_hash,tail,label,days,max_devices,user_id,created_at,activated_at,expires_at)
    SELECT '${randomHex(16)}','${randomHex(32)}','${randomHex(3).slice(0, 5)}','旧许可',1,1,id,
      ${now - 86400000},${now - 86400000},${now} FROM users WHERE email='${people[2]}';`
  const oldApiKey = `INSERT INTO api_keys (id,user_id,key_hash,name,tail,created_at)
    SELECT '${randomHex(16)}',id,'${await sha256Hex(expired)}','测试','${expired.slice(-4)}',${now}
    FROM users WHERE email='${people[2]}';`
  writeFileSync(join(tmp, 'seed.sql'), [old, users, licensed, oldLicense, schema, oldApiKey, schema].join('\n'))
  const opts = { env, cwd: tmp, windowsHide: true }
  try {
    execFileSync(process.execPath, [cli, 'd1', 'execute', 'test-db', '--file', join(tmp, 'seed.sql'), ...common], {
      ...opts,
      stdio: 'pipe',
      timeout: 90000,
    })
  } catch {
    throw new Error('本地 D1 初始化失败')
  }
  const execute = (sql: string) => execFileSync(process.execPath, [
    cli, 'd1', 'execute', 'test-db', '--json', '--command', sql, ...common,
  ], { ...opts, stdio: 'pipe', timeout: 90000, encoding: 'utf8' })
  assert.equal(migrateLicenseCode(execute), true)
  assert.equal(migrateLicenseCode(execute), false)
  console.log('本地 D1 重复升级通过')
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  listener.close()
  await once(listener, 'close')
  const child = spawn(
    process.execPath,
    [
      cli,
      'dev',
      ...common,
      '--port',
      String(port),
      '--ip',
      '127.0.0.1',
      '--inspector-port',
      '0',
      '--no-show-interactive-dev-session',
    ],
    { ...opts, stdio: 'ignore' },
  )

  const base = 'http://127.0.0.1:' + port + '/v1/'
  let count = 0
  async function call(path, token, body, expected = 200) {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      signal: AbortSignal.timeout(15000),
    })
    const data = await res.json()
    if (expected !== 0)
      assert.equal(res.status, expected, path.split('/').slice(0, 2).join('/') + ' ' + data.error?.code)
    count++
    return data
  }
  try {
    for (let i = 0; i < 130; i++) {
      if (child.exitCode !== null) throw new Error('本地 Wrangler 提前退出')
      try {
        await call('license/check', null, {}, 401)
        break
      } catch {
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    assert.equal(count, 1, '本地 Worker 启动超时')
    const [owner, user, other] = await Promise.all(
      people.map(async (email) => (await call('auth/login', null, { email, password, remember: true })).token),
    )
    console.log('原账号登录通过')
    const device = { id: 'dev-a', os: 'windows', name: 'Windows 电脑', version: '0.3.1' }
    const phone = { id: 'dev-b', os: 'android', name: '安卓手机', version: '0.3.2' }
    const activation = (who, key, device) => call('license/activate', who, { device, key }, 0)
    const check = (who, device, usage) => call('license/check', who, { device, usage })
    const keys = 'admin/keys'
    const create = (max_devices) => call(keys, owner, { label: '端到端测试', days: 3, max_devices })
    assert.equal((await check(owner, device)).owner, true)
    assert.equal((await check(user, device)).state, 'missing')
    await call(keys, user, undefined, 403)
    const api = 'api-keys'
    const make = (who, name, status = 200) => call(api, who, { name }, status)
    const verify = (secret, calls, status = 200) => call(api + '/check', secret, { calls }, status)
    await call(api, null, undefined, 401)
    assert.equal((await make(user, '测试', 403)).error.code, 'license_required')
    assert.equal((await make(owner, ' ', 400)).error.code, 'invalid_name')
    const adminKey = await make(owner, '管理')
    assert.deepEqual(await verify(adminKey.key, 0), { id: adminKey.record.id })
    assert.equal((await verify(expired, 1, 403)).error.code, 'license_required')
    const { key, record } = await create(1)
    const records = (await call(keys, owner)).keys
    assert.ok(record.code === key && records.find(row => row.id === record.id).code === key)
    assert.ok(records.find(row => row.label === '旧许可').code === '')
    const path = keys + '/' + record.id
    const pair = await Promise.all([activation(user, key, device), activation(user, key, phone)])
    assert.equal(pair.filter((r) => r.state === 'active').length, 1)
    assert.equal(pair.filter((r) => r.error?.code === 'key_device_limit').length, 1)
    const winner = pair[0].state === 'active' ? device : phone
    const loser = winner === device ? phone : device
    assert.equal((await activation(other, key, device)).error.code, 'key_bound')
    assert.equal((await call(keys, owner)).keys[0].devices.length, 1)
    const issued = await make(user, '脚本')
    const remove = api + '/' + issued.record.id + '/delete'
    assert.equal((await call(remove, other, {}, 404)).error.code, 'not_found')
    for (const invalid of [undefined, -1, 1.5, '1', 100001]) {
      assert.equal((await verify(issued.key, invalid, 400)).error.code, 'bad_request')
    }
    await Promise.all([0, 1, 100000].map(n => verify(issued.key, n)))
    const first = (await call(api, user)).keys[0]
    assert.equal(first.calls, 100001)
    assert.ok(first.last_used > 0 && !('key' in first) && !('key_hash' in first))
    for (let i = 0; i < 3; i++) await make(user, String(i))
    const attempts = await Promise.all([make(user, '甲', 0), make(user, '乙', 0)])
    assert.equal(attempts.filter(r => r.record).length, 1)
    assert.equal(attempts.filter(r => r.error?.code === 'api_key_limit').length, 1)
    assert.equal((await call(api, user)).keys.length, 5)
    await make(user, '超限', 409)
    const usage = Array.from({ length: 31 }, (_, i) => ({
      day: beijingDay(Date.now(), i),
      seconds: 101,
      charts: 3,
      api_calls: 6,
    }))
    for (let i = 0; i < 2; i++) assert.equal((await check(user, winner, usage)).state, 'active')
    const stats = await call('admin/usage?days=30', owner)
    assert.equal(stats.total.seconds, 3030)
    assert.equal(stats.total.users, 2)
    assert.equal((await call(path, owner, { action: 'revoke' })).state, 'revoked')
    assert.equal((await check(user, winner)).state, 'revoked')
    assert.equal((await verify(issued.key, 1, 403)).error.code, 'license_required')
    assert.equal((await call(path, owner, { action: 'restore' })).state, 'active')
    assert.deepEqual(await verify(issued.key, 0), { id: issued.record.id })
    assert.deepEqual(await call(remove, user, {}), { ok: true })
    const deleted = await verify(issued.key, 1, 401)
    assert.equal(deleted.error.code, 'invalid_api_key')
    assert.deepEqual(await verify(randomToken('qmdj-sk-'), 1, 401), deleted)
    assert.deepEqual(await verify(null, 1, 401), deleted)
    assert.deepEqual(await verify(issued.key, -1, 401), deleted)
    assert.deepEqual(await verify(randomToken('qmdj-sk-'), undefined, 401), deleted)
    assert.deepEqual(await verify('bad', null, 401), deleted)
    assert.equal((await call(api, user)).keys.length, 4)
    assert.equal((await call(path, owner, { action: 'extend', days: 3 })).days, 6)
    assert.equal((await call(path + '/devices/' + winner.id + '/remove', owner, {})).devices.length, 0)
    assert.equal((await check(user, winner)).state, 'missing')
    assert.equal((await activation(user, key, loser)).state, 'active')
    const second = await create(2)
    assert.equal((await activation(user, second.key, device)).state, 'active')
    assert.equal((await activation(user, second.key, phone)).state, 'active')
    const third = await create(1)
    assert.equal((await activation(user, third.key, phone)).state, 'active')
    assert.equal((await check(user, device)).problem, '激活码的设备数已满')
    await call(keys + '/' + third.record.id + '/devices/' + phone.id + '/remove', owner, {})
    assert.equal((await check(user, device)).state, 'active')
    console.log('许可、官方 API 密钥、并发限额与计数、31 天重传、自动换码通过，共请求', count, '次')
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
      await once(child, 'exit')
    }
  }
})
