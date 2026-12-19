import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { test, type TestContext } from 'node:test'
import { startLocal } from '../dev/server.ts'
import { randomHex } from '../src/crypto.ts'
import type { Mail } from '../src/mail.ts'

const email = 'reader@example.com'

async function setup(t: TestContext) {
  const received: Mail[] = []
  const server = await startLocal(0, mail => { received.push(mail) })
  t.after(async () => {
    if (server.listening) await stop()
  })
  async function stop() {
    server.close()
    await once(server, 'close')
  }
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  assert.equal(addr.address, '127.0.0.1')
  const root = 'http://127.0.0.1:' + addr.port + '/v1/auth/'

  async function call(path: string, input: unknown = {}, token?: string) {
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (token) headers.set('Authorization', 'Bearer ' + token)
    const response = await fetch(root + path, {
      method: path === 'me' ? 'GET' : 'POST', headers,
      body: path === 'me' ? undefined : JSON.stringify(input),
    })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return { response, data: await response.json() }
  }
  return { call, root, received, stop }
}

test('回环服务只将验证码交给本机收件函数，支持注册、登录、验证和退出', async t => {
  const { call, received, stop } = await setup(t)
  const otp = await call('otp/request', { email, purpose: 'register' })
  assert.deepEqual(otp.data, { cooldown_seconds: 60, expires_in_seconds: 600 })
  assert.equal(received.length, 1)
  assert.equal(received[0].purpose, 'register')
  const password = randomHex(12)
  const registered = await call('register', { email, code: received[0].code, password })
  assert.equal(registered.response.status, 200)
  assert.ok(registered.data.token)
  const login = await call('login', { email, password, remember: true })
  assert.equal(login.response.status, 200)
  const token = login.data.token
  const uid = registered.data.uid
  assert.ok(uid && uid === login.data.uid)
  assert.deepEqual((await call('me', {}, token)).data, { uid, email, has_password: true, remember: true })
  const retry = await call('otp/request', { email, purpose: 'reset' })
  assert.equal(retry.response.status, 429)
  assert.ok(Number(retry.response.headers.get('retry-after')) > 0)
  assert.equal(received.length, 1)
  assert.equal((await call('logout', {}, token)).response.status, 200)
  assert.equal((await call('me', {}, token)).response.status, 401)
  await stop()

  const fresh = await setup(t)
  assert.equal((await fresh.call('me', {}, registered.data.token)).response.status, 401)
  assert.equal((await fresh.call('login', { email, password })).data.error.code, 'account_not_found')
})

test('拒绝错误 Host、浏览器跨站请求、表单和超长内容', async t => {
  const { root, received } = await setup(t)
  const endpoint = root + 'otp/request'
  const badHost = request(endpoint, { method: 'POST', headers: { Host: 'example.com' } })
  badHost.end()
  const [response] = await once(badHost, 'response')
  response.resume()
  assert.equal(response.statusCode, 403)

  const body = JSON.stringify({ email, purpose: 'register' })
  for (const headers of [{ Origin: 'https://example.com' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    const r = await fetch(endpoint, { method: 'POST', headers, body })
    assert.equal(r.status, 403)
  }
  assert.equal((await fetch(endpoint, { method: 'POST', body })).status, 415)
  const large = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ' '.repeat(16 * 1024) + body,
  })
  assert.equal(large.status, 413)
  assert.equal(received.length, 0)
})

test('本地联调可注册、激活并用同一会话管理官方 API 密钥', async t => {
  const received: Mail[] = []
  let publicKey = ''
  const server = await startLocal(0, mail => received.push(mail), key => { publicKey = key })
  t.after(() => server.close())
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port + '/v1/'
  async function post(path: string, body: unknown, token?: string) {
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (token) headers.set('Authorization', 'Bearer ' + token)
    const response = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) })
    assert.equal(response.status, 200)
    return response.json()
  }
  async function register(email: string) {
    await post('auth/otp/request', { email, purpose: 'register' })
    return (await post('auth/register', { email, code: received.at(-1)!.code })).token
  }
  const admin = await register('owner@example.com')
  const user = await register(email)
  const { key } = await post('admin/keys', { label: '联调', days: 7, max_devices: 1 }, admin)
  const device = { id: 'dev-local', os: 'android', name: '安卓手机', version: 'dev' }
  const result = await post('license/activate', { device, key }, user)
  const [body, signature] = result.token.split('.')
  const verifier = await crypto.subtle.importKey('raw', Buffer.from(publicKey, 'base64'), 'Ed25519', false, ['verify'])
  assert.ok(await crypto.subtle.verify('Ed25519', verifier, Buffer.from(signature, 'base64url'), Buffer.from(body)))
  assert.equal((await post('license/check', { device }, user)).state, 'active')
  const api = await post('api-keys', { name: '联调' }, user)
  assert.deepEqual(await post('api-keys/check', { calls: 3 }, api.key), { id: api.record.id })
  const list = await fetch(base + 'api-keys', { headers: { Authorization: 'Bearer ' + user } })
  assert.equal(list.status, 200)
  const { keys } = await list.json()
  assert.equal(keys.length, 1)
  assert.equal(keys[0].calls, 3)
  assert.deepEqual(await post('api-keys/' + api.record.id + '/delete', {}, user), { ok: true })
  await post('auth/logout', {}, user)
  const after = await fetch(base + 'license/check', {
    method: 'POST', body: JSON.stringify({ device }),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + user },
  })
  assert.equal(after.status, 401)
})
