import { describe, expect, it, vi } from 'vitest'
import { ApiClient, ApiError } from './client'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

describe('ApiClient', () => {
  it('attaches bearer token and no-store/omit options on every /api/ request', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ version: '0.1.0', account_service_configured: true }),
    )
    const client = new ApiClient({ token: 'tok-xyz', fetcher })

    const info = await client.getApp()

    expect(info).toEqual({ version: '0.1.0', account_service_configured: true })
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('/api/app')
    expect(init?.credentials).toBe('omit')
    expect(init?.cache).toBe('no-store')
    expect(init?.redirect).toBe('error')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok-xyz')
  })

  it('parses structured errors including retry_after_seconds', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        { error: { code: 'otp_cooldown', message: '请稍后再试', retry_after_seconds: 42 } },
        429,
      ),
    )
    const client = new ApiClient({ token: 'tok-xyz', fetcher })

    await expect(client.sendCode({ email: 'demo@example.com', purpose: 'login' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 429,
      code: 'otp_cooldown',
      message: '请稍后再试',
      retryAfterSeconds: 42,
    })
  })

  it('triggers onBadToken on 401 bad_token', async () => {
    const onBadToken = vi.fn()
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: 'bad_token', message: '请重新打开程序' } }, 401),
    )
    const client = new ApiClient({ token: 'wrong', fetcher, onBadToken })

    await expect(client.getAccount()).rejects.toBeInstanceOf(ApiError)
    expect(onBadToken).toHaveBeenCalledTimes(1)
  })

  it('triggers onSignInRequired on 403 sign_in_required', async () => {
    const onSignInRequired = vi.fn()
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: 'sign_in_required', message: '请先登录' } }, 403),
    )
    const client = new ApiClient({ token: 'tok', fetcher, onSignInRequired })

    await expect(
      client.paipanSolar({ year: 2025, month: 8, day: 1, hour: 10, minute: 0 }),
    ).rejects.toMatchObject({ status: 403, code: 'sign_in_required' })
    expect(onSignInRequired).toHaveBeenCalledTimes(1)
  })

  it('wraps network failures into ApiError with network_error code', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch')
    })
    const client = new ApiClient({ token: 'tok', fetcher })

    await expect(client.getNow()).rejects.toMatchObject({
      status: 0,
      code: 'network_error',
    })
  })

  it('suppresses global sign-in and license redirects on /api/official endpoints while preserving onBadToken', async () => {
    const onBadToken = vi.fn()
    const onSignInRequired = vi.fn()
    const onLicenseRequired = vi.fn()
    const responses = [
      jsonResponse({ error: { code: 'sign_in_required', message: '请先登录' } }, 403),
      jsonResponse({ error: { code: 'license_required', message: '请先激活' } }, 403),
      jsonResponse({ error: { code: 'bad_token', message: '令牌无效' } }, 401),
    ]
    const fetcher = vi.fn<typeof fetch>(async () => responses.shift()!)
    const client = new ApiClient({
      token: 'tok',
      fetcher,
      onBadToken,
      onSignInRequired,
      onLicenseRequired,
    })

    await expect(client.getOfficial()).rejects.toMatchObject({ status: 403, code: 'sign_in_required' })
    await expect(client.createOfficialKey('测试')).rejects.toMatchObject({
      status: 403,
      code: 'license_required',
    })
    expect(onSignInRequired).not.toHaveBeenCalled()
    expect(onLicenseRequired).not.toHaveBeenCalled()

    await expect(client.deleteOfficialKey('k1')).rejects.toMatchObject({
      status: 401,
      code: 'bad_token',
    })
    expect(onBadToken).toHaveBeenCalledTimes(1)
  })
})
