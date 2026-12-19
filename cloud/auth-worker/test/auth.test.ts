import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomHex, randomOTP, sha256Hex } from '../src/crypto.ts'
import { handleRequest } from '../src/index.ts'
import { sendOTP, type Mail } from '../src/mail.ts'
import { openLocalD1 } from './d1.ts'

const email = 'reader@example.com'
const minute = 60_000
const day = 24 * 60 * minute

function setup(t: TestContext) {
  const DB = openLocalD1()
  t.after(() => DB.raw.close())
  let time = Date.UTC(2026, 0, 1)
  const outbox: Mail[] = []
  const send = async (_env: unknown, mail: Mail) => { outbox.push(mail) }

  async function call(path: string, input: unknown = {}, opts: { token?: string; ip?: string; realHandler?: boolean } = {}) {
    const headers = new Headers({ 'CF-Connecting-IP': opts.ip ?? '192.0.2.1', 'Content-Type': 'application/json' })
    if (opts.token) headers.set('Authorization', 'Bearer ' + opts.token)
    const request = new Request('https://auth.example.com/v1/auth/' + path, {
      method: path === 'me' ? 'GET' : 'POST', headers,
      body: path === 'me' ? undefined : typeof input === 'string' ? input : JSON.stringify(input),
    })
    const res = await handleRequest(request, { DB }, { now: () => time, send: opts.realHandler ? undefined : send })
    assert.equal(res.headers.get('Cache-Control'), 'no-store')
    const data = await res.json()
    if (res.status === 429) {
      assert.ok(data.error.retry_after_seconds > 0)
      assert.equal(res.headers.get('Retry-After'), String(data.error.retry_after_seconds))
    }
    return { status: res.status, data }
  }

  async function code(purpose: Mail['purpose'], address = email) {
    const r = await call('otp/request', { email: address, purpose })
    assert.equal(r.status, 200)
    assert.deepEqual(r.data, { cooldown_seconds: 60, expires_in_seconds: 600 })
    const sent = outbox.at(-1)!
    assert.equal(sent.purpose, purpose)
    assert.ok(/^\d{6}$/.test(sent.code))
    return sent.code
  }

  async function register(password?: string, remember = true) {
    const c = await code('register')
    const r = await call('register', { email, code: c, password, remember })
    assert.equal(r.status, 200)
    assert.equal(r.data.has_password, !!password)
    assert.equal(r.data.remember, remember)
    assert.ok(r.data.token)
    return r.data.token
  }

  return { db: DB.raw, call, code, register, outbox, tick(ms: number) { time += ms } }
}

function fails(result: { status: number; data: any }, status: number, code: string) {
  assert.equal(result.status, status)
  assert.equal(result.data.error.code, code)
  assert.ok(result.data.error.message)
  assert.ok(!result.data.token)
  return result.data.error
}

test('注册和登录分开，邮箱规整后判断账号状态', async t => {
  const f = setup(t)
  for (const purpose of ['login', 'reset']) {
    fails(await f.call('otp/request', { email, purpose }), 404, 'account_not_found')
  }
  const code = await f.code('register', '  READER@EXAMPLE.COM ')
  assert.equal(f.outbox[0].email, email)
  fails(await f.call('register', { email, code, password: randomHex(2) }), 400, 'weak_password')
  const r = await f.call('register', { email, code })
  assert.equal(r.status, 200)
  assert.equal(r.data.email, email)
  assert.equal(r.data.has_password, false)
  fails(await f.call('otp/request', { email, purpose: 'register' }), 409, 'account_exists')
  fails(await f.call('register', { email, code }), 409, 'account_exists')
  fails(await f.call('login', { email, password: randomHex(12) }), 400, 'invalid_credentials')
  assert.equal(f.outbox.length, 1)
})

test('密码错误的提示区分登录和已登录改密，错误码保持一致', async t => {
  const f = setup(t)
  const token = await f.register(randomHex(12))
  const wrong = randomHex(16)
  const login = await f.call('login', { email, password: wrong })
  assert.equal(fails(login, 400, 'invalid_credentials').message, '邮箱或密码不正确，也可以使用验证码登录')
  const change = await f.call('password', { current_password: wrong, new_password: randomHex(12) }, { token })
  assert.equal(fails(change, 400, 'invalid_credentials').message, '当前密码不正确')
})

test('验证码、密码和会话在库内均不保存明文', async t => {
  const f = setup(t)
  const password = randomHex(16)
  const token = await f.register(password)
  const row = f.db.prepare('SELECT * FROM otp_codes').get()!
  assert.ok(row.salt)
  assert.ok(row.code_hash === await sha256Hex(row.salt + ':' + f.outbox[0].code))
  const user = f.db.prepare('SELECT * FROM users').get()!
  assert.ok(user.password_salt && user.password_hash && user.password_hash !== password)
  const session = f.db.prepare('SELECT * FROM sessions').get()!
  assert.ok(session.token_hash === await sha256Hex(token))
  const valid = await f.call('login', { email, password })
  assert.equal(valid.status, 200)
  assert.ok(valid.data.token && valid.data.token !== token)
  fails(await f.call('login', { email, password: randomHex(16) }), 400, 'invalid_credentials')
})

test('第十分钟过期，验证码与用途绑定', async t => {
  const f = setup(t)
  await f.register()
  f.tick(minute)
  const code = await f.code('login')
  fails(await f.call('password/reset', { email, code, new_password: randomHex(12) }), 400, 'invalid_code')
  f.tick(10 * minute)
  fails(await f.call('otp/verify', { email, code }), 400, 'code_expired')
})

test('第五次仍可正确输入，五次输错后须重新获取', async t => {
  const f = setup(t)
  await f.register()
  for (const count of [4, 5]) {
    f.tick(minute)
    const code = await f.code('login')
    const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
    for (let i = 0; i < count; i++) {
      fails(await f.call('otp/verify', { email, code: wrong }), 400, 'invalid_code')
    }
    const r = await f.call('otp/verify', { email, code })
    if (count === 4) assert.equal(r.status, 200)
    else fails(r, 400, 'invalid_code')
  }
})

test('并发验证只签发一次，重放和先前的验证码均无效', async t => {
  const f = setup(t)
  await f.register()
  f.tick(minute)
  const old = await f.code('login')
  f.tick(minute)
  const code = await f.code('login')
  const verify = () => f.call('otp/verify', { email, code })
  const results = await Promise.all([verify(), verify()])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400])
  fails(await verify(), 400, 'invalid_code')
  fails(await f.call('otp/verify', { email, code: old }), 400, 'invalid_code')
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 2)
})

test('并发申请只发一封，跨用途冷却向上取整', async t => {
  const f = setup(t)
  await f.register()
  f.tick(12_001)
  const r = await f.call('otp/request', { email, purpose: 'reset' })
  assert.equal(fails(r, 429, 'otp_cooldown').retry_after_seconds, 48)
  f.tick(47_999)
  const ask = () => f.call('otp/request', { email, purpose: 'login' })
  const requests = await Promise.all([ask(), ask()])
  assert.deepEqual(requests.map(r => r.status).sort(), [200, 429])
  assert.equal(f.outbox.length, 2)
})

test('每邮箱每小时六封，窗口结束可重试', async t => {
  const f = setup(t)
  for (let i = 0; i < 6; i++) {
    await f.code('register')
    f.tick(minute)
  }
  const blocked = await f.call('otp/request', { email, purpose: 'register' }, { ip: '192.0.2.2' })
  assert.equal(fails(blocked, 429, 'rate_limited').retry_after_seconds, 54 * 60)
  f.tick(54 * minute)
  await f.code('register')
})

test('IP 配额限制更换邮箱的请求，不影响另一地址', async t => {
  const f = setup(t)
  for (let i = 0; i < 30; i++) await f.code('register', `reader${i}@example.com`)
  f.tick(1001)
  const body = { email, purpose: 'register' }
  assert.equal(fails(await f.call('otp/request', body), 429, 'rate_limited').retry_after_seconds, 3599)
  assert.equal((await f.call('otp/request', body, { ip: '192.0.2.2' })).status, 200)
})

test('密码登录按邮箱限流，窗口内的重试不延长等待', async t => {
  const f = setup(t)
  await f.register()
  const body = { email, password: randomHex(12) }
  for (let i = 0; i < 10; i++) fails(await f.call('login', body), 400, 'invalid_credentials')
  f.tick(1000)
  assert.equal(fails(await f.call('login', body), 429, 'rate_limited').retry_after_seconds, 899)
  f.tick(899_000)
  fails(await f.call('login', body), 400, 'invalid_credentials')
})

test('重设密码后注销所有旧会话，重设本身不签发会话', async t => {
  const f = setup(t)
  const password = randomHex(12)
  const original = await f.register(password)
  const other = (await f.call('login', { email, password })).data.token
  assert.ok(other)
  f.tick(minute)
  const code = await f.code('reset')
  const new_password = randomHex(12)
  const reset = () => f.call('password/reset', { email, code, new_password })
  assert.deepEqual((await reset()).data, { ok: true })
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 0)
  fails(await reset(), 400, 'invalid_code')
  for (const token of [original, other]) fails(await f.call('me', {}, { token }), 401, 'unauthorized')
  fails(await f.call('login', { email, password }), 400, 'invalid_credentials')
  assert.equal((await f.call('login', { email, password: new_password })).status, 200)
})

test('初次设密无需原密码，改密校验原密码，退出只撤销当前会话', async t => {
  const f = setup(t)
  const token = await f.register()
  const current = randomHex(12)
  const next = randomHex(12)
  const change = (new_password: string, current_password?: string) =>
    f.call('password', { new_password, current_password }, { token })
  fails(await change('短'), 400, 'weak_password')
  fails(await change('长'.repeat(129)), 400, 'weak_password')
  assert.equal((await change(current)).data.has_password, true)
  fails(await change(next), 400, 'current_password_required')
  fails(await change(next, randomHex(12)), 400, 'invalid_credentials')
  assert.equal((await change(next, current)).status, 200)
  const second = await f.call('login', { email, password: next })
  assert.equal(second.status, 200)
  assert.deepEqual((await f.call('logout', {}, { token })).data, { ok: true })
  fails(await f.call('me', {}, { token }), 401, 'unauthorized')
  assert.equal((await f.call('me', {}, { token: second.data.token })).status, 200)
})

for (const remember of [false, true]) {
  const days = remember ? 90 : 7
  test(`会话按最后使用时间续期 ${days} 天，过期不能恢复`, async t => {
    const f = setup(t)
    const token = await f.register(undefined, remember)
    const me = () => f.call('me', {}, { token })
    f.tick(days * day - 1)
    const uid = f.db.prepare('SELECT id FROM users WHERE email = ?').get(email)!.id
    assert.deepEqual((await me()).data, { uid, email, has_password: false, remember })
    f.tick(days * day - 1)
    assert.equal((await me()).status, 200)
    f.tick(days * day)
    fails(await me(), 401, 'unauthorized')
    fails(await me(), 401, 'unauthorized')
  })
}

test('未配置发信时明确报错，失败的验证码不可用且不占冷却期', async t => {
  const f = setup(t)
  const r = await f.call('otp/request', { email, purpose: 'register' }, { realHandler: true })
  assert.equal(fails(r, 502, 'mail_failed').message, '邮件服务尚未配置')
  assert.ok(f.db.prepare('SELECT used_at FROM otp_codes').get()!.used_at)
  await f.code('register')
})

test('开发模式只在控制台输出，邮件模板和上游失败由模拟请求验证', async t => {
  const f = setup(t)
  const mail = { email, purpose: 'reset' as const, code: randomOTP() }
  const log = t.mock.method(console, 'log', () => {})
  const error = t.mock.method(console, 'error', () => {})
  let sent = 0
  let payload: Record<string, any> = {}
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    sent++
    // Workers 只接受 follow 和 manual，Node 不会发现这个差别；follow 会把密钥带到跳转后的地址。
    assert.equal(options.redirect, 'manual')
    payload = JSON.parse(String(options.body))
    return sent === 1 ? new Response('{}') : new Response('上游内部信息', { status: sent === 2 ? 500 : 302 })
  })
  const dev = { DB: f.db, DEV_MODE: 'true' }
  await sendOTP(dev, mail)
  assert.equal(log.mock.callCount(), 1)
  assert.ok(String(log.mock.calls[0].arguments[0]).includes(mail.code))
  assert.equal(sent, 0)
  const configured = { ...dev, RESEND_API_KEY: randomHex(16), MAIL_FROM: 'sender@example.com' }
  await sendOTP(configured, mail)
  assert.equal(sent, 1)
  assert.deepEqual(payload.to, [email])
  for (const body of [payload.text, payload.html]) {
    assert.ok(body.includes('奇门遁甲排盘') && body.includes('重设密码') && body.includes(mail.code))
  }
  for (const status of [500, 302]) {
    await assert.rejects(sendOTP(configured, mail), { code: 'mail_failed', message: '验证码发送失败，请稍后再试' })
    assert.deepEqual(error.mock.calls.at(-1)!.arguments, [`Resend HTTP ${status}`])
  }
  assert.equal(log.mock.callCount(), 1)
})

test('字段错误、无效 JSON 和未知地址给出明确错误', async t => {
  const f = setup(t)
  fails(await f.call('me'), 401, 'unauthorized')
  fails(await f.call('otp/request', { email: '缺少域名' }), 400, 'invalid_email')
  fails(await f.call('otp/request', { email, purpose: 'other' }), 400, 'bad_request')
  fails(await f.call('register', { email, code: 0 }), 400, 'invalid_code')
  fails(await f.call('register', { email, remember: 'false' }), 400, 'bad_request')
  fails(await f.call('register', '{'), 400, 'bad_request')
  fails(await f.call('register', []), 400, 'bad_request')
  fails(await f.call('register', 'a'.repeat(16 * 1024 + 1)), 413, 'bad_request')
  fails(await f.call('unknown'), 404, 'not_found')
})

test('第五次并发提交只有一个请求能计入并通过', async t => {
  const f = setup(t)
  await f.register()
  f.tick(minute)
  const code = await f.code('login')
  const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
  const verify = (value: string) => f.call('otp/verify', { email, code: value })
  for (let i = 0; i < 4; i++) fails(await verify(wrong), 400, 'invalid_code')
  const results = await Promise.all([verify(wrong), verify(code), verify(code)])
  assert.ok(results.filter(r => r.status === 200).length <= 1)
  const row = f.db.prepare('SELECT attempts, used_at FROM otp_codes').get()!
  assert.equal(row.attempts, 5)
  assert.equal(row.used_at !== null, results.some(r => r.status === 200))
  fails(await verify(code), 400, 'invalid_code')
})

test('撤销会话失败时不单独提交新密码', async t => {
  const f = setup(t)
  const password = randomHex(12)
  const token = await f.register(password)
  f.tick(minute)
  const code = await f.code('reset')
  f.db.exec("CREATE TRIGGER stop_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, '模拟失败'); END")
  const r = await f.call('password/reset', { email, code, new_password: randomHex(12) })
  fails(r, 502, 'network_error')
  assert.ok(!r.data.error.message.includes('模拟失败'))
  assert.equal((await f.call('me', {}, { token })).status, 200)
  assert.equal((await f.call('login', { email, password })).status, 200)
})

test('发码只清理已到期的会话和限流记录，保留活动会话', async t => {
  const f = setup(t)
  const token = await f.register()
  const password = randomHex(12)
  const changed = await f.call('password', { new_password: password }, { token })
  assert.equal(changed.status, 200)
  const short = await f.call('login', { email, password, remember: false })
  assert.equal(short.status, 200)
  f.tick(7 * day)
  await f.code('login')
  const sessions = f.db.prepare('SELECT remember FROM sessions').all()
  assert.deepEqual(sessions.map(row => row.remember), [1])
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM rate_limits').get()!.n, 1)
  assert.equal((await f.call('me', {}, { token })).status, 200)
  fails(await f.call('me', {}, { token: short.data.token }), 401, 'unauthorized')
})

test('签发会话时分批清理，每张表一次至多 100 行', async t => {
  const f = setup(t)
  const password = randomHex(12)
  await f.register(password)
  const { user_id, last_seen } = f.db.prepare('SELECT user_id, last_seen FROM sessions').get()!
  const session = f.db.prepare('INSERT INTO sessions VALUES (?, ?, 0, ?, ?)')
  const bucket = f.db.prepare('INSERT INTO rate_limits VALUES (?, 1, ?)')
  for (let i = 0; i < 101; i++) {
    session.run(randomHex(32), user_id, last_seen, last_seen)
    bucket.run(randomHex(32), last_seen)
  }
  for (const left of [1, 0]) {
    assert.equal((await f.call('login', { email, password })).status, 200)
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE expires_at <= ?').get(last_seen)!.n, left)
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM rate_limits WHERE window_end <= ?').get(last_seen)!.n, left)
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 3)
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM rate_limits WHERE count = 2').get()!.n, 2)
})
