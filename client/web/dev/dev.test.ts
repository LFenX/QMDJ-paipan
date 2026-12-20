import { describe, expect, it } from 'vitest'
import { CalendarMockError, getCalendarNow, getLunarYear } from './calendar'
import { MockAccountService } from './mockAccount'
import { MockLicenseService } from './mockLicense'
import { MockOfficialApiService } from './mockOfficial'
import { MockApiService } from './mockService'

describe('dev calendar mock', () => {
  it('returns leap month 6 for 2025 matching client-api.md', () => {
    const res = getLunarYear(2025)
    expect(res.year).toBe(2025)
    expect(res.leap_month).toBe(6)
    expect(res.months).toHaveLength(13)
    expect(res.months[5]).toEqual({ month: 6, is_leap_month: false, name: '六月', days: 30 })
    expect(res.months[6]).toEqual({ month: 6, is_leap_month: true, name: '闰六月', days: 29 })
  })

  it('clamps 2100 lunar month 12 to 1 supported day', () => {
    const res = getLunarYear(2100)
    expect(res.months).toHaveLength(12)
    expect(res.months[11]).toEqual({ month: 12, is_leap_month: false, name: '十二月', days: 1 })
  })

  it('rejects years outside 1900-2100', () => {
    expect(() => getLunarYear(1899)).toThrow(CalendarMockError)
    expect(() => getLunarYear(2101)).toThrow(CalendarMockError)
  })

  it('converts 2025-08-01 to lunar 2025 leap 6 day 8', () => {
    const now = getCalendarNow(new Date(2025, 7, 1, 10, 0))
    expect(now.solar).toEqual({ year: 2025, month: 8, day: 1, hour: 10, minute: 0 })
    expect(now.lunar).toEqual({
      year: 2025,
      month: 6,
      day: 8,
      is_leap_month: true,
      hour: 10,
      minute: 0,
    })
  })
})

describe('dev account mock covers all client-api.md error codes', () => {
  it('simulates every account error code and core auth flow', () => {
    const svc = new MockAccountService({ signedIn: false })

    // invalid_email
    expect(svc.sendCode({ email: 'not-an-email', purpose: 'login' })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_email' } },
    })

    // account_not_found
    expect(svc.sendCode({ email: 'newuser@example.com', purpose: 'login' })).toMatchObject({
      status: 404,
      body: { error: { code: 'account_not_found' } },
    })

    // account_exists
    expect(svc.sendCode({ email: 'demo@example.com', purpose: 'register' })).toMatchObject({
      status: 409,
      body: { error: { code: 'account_exists' } },
    })

    // otp_cooldown & rate_limited with retry_after_seconds
    expect(svc.sendCode({ email: 'cooldown@example.com', purpose: 'login' })).toMatchObject({
      status: 429,
      body: { error: { code: 'otp_cooldown', retry_after_seconds: 42 } },
    })
    expect(svc.sendCode({ email: 'ratelimit@example.com', purpose: 'login' })).toMatchObject({
      status: 429,
      body: { error: { code: 'rate_limited', retry_after_seconds: 45 } },
    })

    // mail_failed & network_error & service_not_configured
    expect(svc.sendCode({ email: 'mailfail@example.com', purpose: 'login' })).toMatchObject({
      status: 502,
      body: { error: { code: 'mail_failed' } },
    })
    expect(svc.sendCode({ email: 'offline@example.com', purpose: 'login' })).toMatchObject({
      status: 502,
      body: { error: { code: 'network_error' } },
    })
    expect(svc.sendCode({ email: 'unconfigured@example.com', purpose: 'login' })).toMatchObject({
      status: 503,
      body: { error: { code: 'service_not_configured' } },
    })

    // invalid_code & code_expired & weak_password & invalid_credentials
    expect(svc.loginWithCode({ email: 'demo@example.com', code: '000000', remember: true })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_code' } },
    })
    expect(svc.loginWithCode({ email: 'demo@example.com', code: '999999', remember: true })).toMatchObject({
      status: 400,
      body: { error: { code: 'code_expired' } },
    })
    expect(
      svc.register({ email: 'newuser@example.com', code: '123456', remember: true, password: 'short' }),
    ).toMatchObject({
      status: 400,
      body: { error: { code: 'weak_password' } },
    })
    expect(
      svc.loginWithPassword({ email: 'demo@example.com', password: 'wrong-password', remember: true }),
    ).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_credentials' } },
    })

    // sign_in_required & current_password_required
    expect(svc.updatePassword({ new_password: 'newpassword123' })).toMatchObject({
      status: 403,
      body: { error: { code: 'sign_in_required' } },
    })
    expect(
      svc.loginWithPassword({ email: 'demo@example.com', password: 'demo1234', remember: true }),
    ).toMatchObject({
      status: 200,
      body: { signed_in: true, email: 'demo@example.com' },
    })
    expect(svc.updatePassword({ new_password: 'newpassword123' })).toMatchObject({
      status: 400,
      body: { error: { code: 'current_password_required' } },
    })
    expect(
      svc.updatePassword({ current_password: 'demo1234', new_password: 'newpassword123' }),
    ).toMatchObject({
      status: 200,
      body: { signed_in: true, has_password: true },
    })

    // logout storage_error (500) & normal offline logout
    svc.applyDevConfig({ logout_storage_error: true })
    expect(svc.logout()).toMatchObject({
      status: 500,
      body: { error: { code: 'storage_error' } },
    })
    svc.applyDevConfig({ logout_storage_error: false, offline: true })
    expect(svc.logout()).toMatchObject({
      status: 200,
      body: { signed_in: false, email: '' },
    })

    // remember=false fallback when session could not be persisted locally
    expect(
      svc.loginWithPassword({ email: 'nosave@example.com', password: 'demo1234', remember: true }),
    ).toMatchObject({
      status: 200,
      body: { signed_in: true, email: 'nosave@example.com', remember: false },
    })

    // avatar update: preset key, invalid_avatar, storage_error, and sign_in_required
    expect(svc.updateAvatar({ avatar: 'lorelei-3' })).toMatchObject({
      status: 200,
      body: { signed_in: true, avatar: 'lorelei-3' },
    })
    expect(svc.updateAvatar({ avatar: 'bad-key' })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_avatar' } },
    })
    svc.applyDevConfig({ avatar_storage_error: true })
    expect(svc.updateAvatar({ avatar: 'lg-cat-1' })).toMatchObject({
      status: 500,
      body: { error: { code: 'storage_error' } },
    })
    svc.applyDevConfig({ avatar_storage_error: false, signed_in: false })
    expect(svc.updateAvatar({ avatar: 'lg-cat-1' })).toMatchObject({
      status: 403,
      body: { error: { code: 'sign_in_required' } },
    })
  })

  it('simulates local API service start, stop, port change, port_in_use, invalid_port, and startup failure', () => {
    const svc = new MockApiService()
    expect(svc.getStatus()).toEqual({
      running: false,
      port: 8765,
      url: '',
      requests: 0,
      error: '',
      concurrency: 4,
      cores: 16,
    })

    expect(svc.start({})).toMatchObject({
      status: 200,
      body: { running: true, port: 8765, url: 'http://127.0.0.1:8765', error: '' },
    })

    // Port out of range returns 400 invalid_port without stopping current service
    expect(svc.start({ port: 80 })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_port' } },
    })
    expect(svc.getStatus()).toMatchObject({ running: true, port: 8765 })

    // Busy port returns 409 port_in_use without stopping current service
    svc.applyConfig({ busy_ports: [8766] })
    expect(svc.start({ port: 8766 })).toMatchObject({
      status: 409,
      body: { error: { code: 'port_in_use' } },
    })
    expect(svc.getStatus()).toMatchObject({ running: true, port: 8765, url: 'http://127.0.0.1:8765' })

    // Switching to an available port succeeds
    expect(svc.start({ port: 9001 })).toMatchObject({
      status: 200,
      body: { running: true, port: 9001, url: 'http://127.0.0.1:9001' },
    })

    // Stop clears url and retains port
    expect(svc.stop()).toMatchObject({
      status: 200,
      body: { running: false, port: 9001, url: '', error: '', concurrency: 4, cores: 16 },
    })

    // Concurrency updates work while stopped and validate 1..256 bounds
    expect(svc.setConcurrency({ concurrency: 12 })).toMatchObject({
      status: 200,
      body: { running: false, concurrency: 12, cores: 16 },
    })
    expect(svc.setConcurrency({ concurrency: 0 })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_concurrency' } },
    })
    expect(svc.setConcurrency({ concurrency: 257 })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_concurrency' } },
    })
    expect(svc.getStatus().concurrency).toBe(12)

    // Old backend compatibility: omit_concurrency drops concurrency and cores
    svc.applyConfig({ omit_concurrency: true })
    expect(svc.getStatus().concurrency).toBeUndefined()
    expect(svc.getStatus().cores).toBeUndefined()
  })

  it('simulates license activation error codes and owner-only admin endpoints', () => {
    const lic = new MockLicenseService()
    expect(lic.listKeys()).toMatchObject({ status: 403, body: { error: { code: 'owner_required' } } })
    expect(lic.getUsage(30)).toMatchObject({ status: 403, body: { error: { code: 'owner_required' } } })

    expect(lic.activate('bad', 'demo@example.com')).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_key' } },
    })
    expect(lic.activate('QMDJ-EXPRD-23456-789AB-CDEFG', 'demo@example.com')).toMatchObject({
      status: 400,
      body: { error: { code: 'key_expired' } },
    })
    expect(lic.activate('QMDJ-REVOK-23456-789AB-CDEFG', 'demo@example.com')).toMatchObject({
      status: 400,
      body: { error: { code: 'key_revoked' } },
    })
    expect(lic.activate('QMDJ-BOUND-23456-789AB-CDEFG', 'demo@example.com')).toMatchObject({
      status: 409,
      body: { error: { code: 'key_bound' } },
    })
    expect(lic.activate('QMDJ-LIMIT-23456-789AB-CDEFG', 'demo@example.com')).toMatchObject({
      status: 409,
      body: { error: { code: 'key_device_limit' } },
    })
    expect(lic.activate('QMDJ-VALID-23456-789AB-CDEFG', 'demo@example.com')).toMatchObject({
      status: 200,
      body: { state: 'active' },
    })

    lic.applyConfig({ owner: true })
    const listed = lic.listKeys()
    expect(listed.status).toBe(200)
    const listedKeys = (listed.body as { keys: Array<{ code?: string; tail: string }> }).keys
    expect(listedKeys.some((k) => Boolean(k.code) && k.code!.endsWith(k.tail))).toBe(true)
    expect(listedKeys.some((k) => k.code === '')).toBe(true)

    const created = lic.createKey({ label: '测试码', days: 30, max_devices: 2 })
    expect(created.status).toBe(200)
    const createdBody = created.body as { key: string; record: { code?: string; tail: string } }
    expect(createdBody.record.code).toBe(createdBody.key)
    const usage = lic.getUsage(7)
    expect(usage.status).toBe(200)
    expect((usage.body as { days: unknown[] }).days).toHaveLength(7)
  })

  it('simulates official API key list, create, validation, 5-key limit, delete, and docs open', () => {
    const svc = new MockOfficialApiService({ keys: [] })
    expect(svc.list()).toMatchObject({
      status: 200,
      body: { url: 'https://qmdj.lfen.ink', keys: [] },
    })

    expect(svc.create({ name: '   ' })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_name' } },
    })
    expect(svc.create({ name: 'a'.repeat(41) })).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_name' } },
    })

    let firstId = ''
    for (let i = 1; i <= 5; i++) {
      const created = svc.create({ name: `脚本 ${i}` })
      expect(created.status).toBe(200)
      const body = created.body as { key: string; record: { id: string; tail: string } }
      expect(body.key).toMatch(/^qmdj-sk-[A-Za-z0-9_-]{43}$/)
      expect(body.key.endsWith(body.record.tail)).toBe(true)
      if (i === 1) firstId = body.record.id
    }

    expect(svc.create({ name: '第 6 个' })).toMatchObject({
      status: 409,
      body: { error: { code: 'api_key_limit' } },
    })

    expect(svc.delete(firstId)).toEqual({ status: 200, body: { ok: true } })
    expect(svc.delete(firstId)).toMatchObject({
      status: 404,
      body: { error: { code: 'not_found' } },
    })

    expect(svc.open()).toEqual({ status: 200, body: { ok: true } })
    expect(svc.openCount).toBe(1)
    svc.applyConfig({ open_failed: true })
    expect(svc.open()).toMatchObject({
      status: 500,
      body: { error: { code: 'open_failed' } },
    })

    // Default seed mode increments call count on subsequent list() refreshes
    const devSvc = new MockOfficialApiService()
    const firstList = devSvc.list().body as { keys: Array<{ calls: number; last_used: number }> }
    expect(firstList.keys[0].calls).toBe(128)
    const secondList = devSvc.list().body as { keys: Array<{ calls: number; last_used: number }> }
    expect(secondList.keys[0].calls).toBeGreaterThan(128)
    expect(secondList.keys[0].last_used).toBeGreaterThan(firstList.keys[0].last_used)
  })
})
