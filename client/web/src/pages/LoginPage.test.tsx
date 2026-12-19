import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from '../api/client'
import type { Account, AppInfo } from '../api/types'
import { STRINGS } from '../strings'
import { isRetryableAccountError, mapAccountErrorTarget, resolveAccountErrorTarget } from './authErrors'
import { LoginPage } from './LoginPage'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

const SIGNED_OUT_ACCOUNT: Account = {
  signed_in: false,
  email: '',
  has_password: false,
  remember: false,
  offline: false,
  last_email: '',
}

const CONFIGURED_APP: AppInfo = {
  version: '0.1.0',
  account_service_configured: true,
}

afterEach(() => {
  vi.useRealTimers()
})

describe('authErrors mapping', () => {
  it('maps every field-scoped and retryable account error code', () => {
    expect(mapAccountErrorTarget('invalid_email')).toBe('email')
    expect(mapAccountErrorTarget('invalid_code')).toBe('code')
    expect(mapAccountErrorTarget('code_expired')).toBe('code')
    expect(mapAccountErrorTarget('weak_password')).toBe('password')
    expect(mapAccountErrorTarget('invalid_credentials')).toBe('password')
    expect(mapAccountErrorTarget('current_password_required')).toBe('current_password')
    expect(mapAccountErrorTarget('storage_error')).toBe('form')
    expect(isRetryableAccountError('mail_failed')).toBe(true)
    expect(isRetryableAccountError('network_error')).toBe(true)
    expect(isRetryableAccountError('storage_error')).toBe(true)
    expect(
      resolveAccountErrorTarget('invalid_credentials', {
        email: true,
        code: true,
        password: false,
        current_password: false,
      }),
    ).toBe('form')
    expect(
      resolveAccountErrorTarget('invalid_code', {
        email: true,
        code: false,
        password: true,
        current_password: false,
      }),
    ).toBe('form')
  })
})

describe('LoginPage flows and error coverage', () => {
  it.each([
    ['login', '/api/account/login/code'],
    ['register', '/api/account/register'],
    ['reset', '/api/account/password/reset'],
  ])('waits for explicit submission before sending a normalized code for %s', async (view, endpoint) => {
    const user = userEvent.setup()
    const email = 'reader@example.com'
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        view === 'reset' ? { ok: true } : { ...SIGNED_OUT_ACCOUNT, email, signed_in: true, remember: true },
      ),
    )
    const onSignedIn = vi.fn()
    render(
      <LoginPage
        api={new ApiClient({ token: crypto.randomUUID(), fetcher })}
        appInfo={CONFIGURED_APP}
        account={{ ...SIGNED_OUT_ACCOUNT, last_email: email }}
        onSignedIn={onSignedIn}
      />,
    )
    if (view === 'register') await user.click(screen.getByRole('tab', { name: STRINGS.authTabRegister }))
    if (view === 'reset') {
      await user.click(screen.getByRole('button', { name: STRINGS.authUsePassword }))
      await user.click(screen.getByRole('button', { name: STRINGS.authForgotPassword }))
      await user.type(screen.getByLabelText(STRINGS.authNewPasswordLabel), crypto.randomUUID())
    }

    const field = screen.getByLabelText(STRINGS.authCodeLabel)
    await user.click(field)
    await user.paste('０１２ ３-４５')
    expect(fetcher).not.toHaveBeenCalled()
    if (view === 'login') await user.keyboard('{Enter}')
    else {
      const name = view === 'register' ? STRINGS.authSubmitRegister : STRINGS.authSubmitReset
      await user.click(screen.getByRole('button', { name }))
    }
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    const [url, request] = fetcher.mock.calls[0]
    expect(url).toBe(endpoint)
    expect(JSON.parse(String(request?.body))).toMatchObject({ email, code: '012345' })
    if (view === 'reset') expect(onSignedIn).not.toHaveBeenCalled()
    else expect(onSignedIn).toHaveBeenCalledTimes(1)
  })

  it('switches to register preserving email on account_not_found and switches to OTP login on account_exists', async () => {
    const user = userEvent.setup()
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      const body = JSON.parse(String(init?.body || '{}')) as { email?: string; purpose?: string }
      if (url === '/api/account/code' && body.purpose === 'login') {
        return jsonResponse({ error: { code: 'account_not_found', message: '该邮箱尚未注册，请先注册账号' } }, 404)
      }
      if (url === '/api/account/code' && body.purpose === 'register') {
        return jsonResponse({ error: { code: 'account_exists', message: '该邮箱已注册，请直接登录' } }, 409)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未知' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={SIGNED_OUT_ACCOUNT}
        onSignedIn={vi.fn()}
      />,
    )

    const emailInput = screen.getByLabelText(STRINGS.authEmailLabel)
    await user.type(emailInput, 'alice@example.com')
    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: STRINGS.authTabRegister })).toHaveAttribute('aria-selected', 'true')
    })
    expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveValue('alice@example.com')
    expect(screen.getByText('该邮箱尚未注册，请先注册账号')).toBeInTheDocument()

    // Now simulate account_exists when requesting register code
    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: STRINGS.authTabLogin })).toHaveAttribute('aria-selected', 'true')
    })
    expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveValue('alice@example.com')
    expect(screen.getByLabelText(STRINGS.authCodeLabel)).toBeInTheDocument()
    expect(screen.getByText('该邮箱已注册，请直接登录')).toBeInTheDocument()
  })

  it('places invalid_email, invalid_code, code_expired, weak_password, and invalid_credentials under their inputs', async () => {
    const user = userEvent.setup()
    let mode: 'invalid_email' | 'invalid_code' | 'code_expired' | 'weak_password' | 'invalid_credentials' =
      'invalid_email'

    const fetcher = vi.fn<typeof fetch>(async () => {
      const messages = {
        invalid_email: '邮箱格式无效',
        invalid_code: '验证码不正确',
        code_expired: '验证码已过期',
        weak_password: '密码强度不足',
        invalid_credentials: '邮箱或密码不正确',
      }
      return jsonResponse({ error: { code: mode, message: messages[mode] } }, 400)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={SIGNED_OUT_ACCOUNT}
        onSignedIn={vi.fn()}
      />,
    )

    // 1. invalid_email
    await user.type(screen.getByLabelText(STRINGS.authEmailLabel), 'user@example.com')
    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))
    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveAttribute('aria-invalid', 'true')
    })
    expect(screen.getByText('邮箱格式无效')).toBeInTheDocument()

    // 2. invalid_code
    mode = 'invalid_code'
    await user.type(screen.getByLabelText(STRINGS.authCodeLabel), '000000')
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitLogin }))
    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.authCodeLabel)).toHaveAttribute('aria-invalid', 'true')
    })
    expect(screen.getByText('验证码不正确')).toBeInTheDocument()

    // 3. code_expired
    mode = 'code_expired'
    await user.clear(screen.getByLabelText(STRINGS.authCodeLabel))
    await user.type(screen.getByLabelText(STRINGS.authCodeLabel), '999999')
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitLogin }))
    await waitFor(() => {
      expect(screen.getByText('验证码已过期')).toBeInTheDocument()
    })
    expect(screen.getByLabelText(STRINGS.authCodeLabel)).toHaveAttribute('aria-invalid', 'true')

    // 4. invalid_credentials (password login)
    mode = 'invalid_credentials'
    await user.click(screen.getByRole('button', { name: STRINGS.authUsePassword }))
    await user.type(screen.getByLabelText(STRINGS.authPasswordLabel), 'wrongpass')
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitLogin }))
    await waitFor(() => {
      expect(screen.getByText('邮箱或密码不正确')).toBeInTheDocument()
    })
    expect(screen.getByLabelText(STRINGS.authPasswordLabel)).toHaveAttribute('aria-invalid', 'true')

    // 5. weak_password (register with password rejected by server)
    mode = 'weak_password'
    await user.click(screen.getByRole('tab', { name: STRINGS.authTabRegister }))
    await user.type(screen.getByLabelText(STRINGS.authCodeLabel), '123456')
    await user.type(screen.getByLabelText(STRINGS.authRegisterPasswordLabel), '12345678')
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitRegister }))
    await waitFor(() => {
      expect(screen.getByText('密码强度不足')).toBeInTheDocument()
    })
    expect(screen.getByLabelText(STRINGS.authRegisterPasswordLabel)).toHaveAttribute('aria-invalid', 'true')
  })

  it('handles otp_cooldown and rate_limited with retry_after_seconds countdown', async () => {
    vi.useFakeTimers()
    let kind: 'otp_cooldown' | 'rate_limited' = 'otp_cooldown'

    const fetcher = vi.fn<typeof fetch>(async () => {
      if (kind === 'otp_cooldown') {
        return jsonResponse(
          { error: { code: 'otp_cooldown', message: '发送过于频繁', retry_after_seconds: 3 } },
          429,
        )
      }
      return jsonResponse(
        { error: { code: 'rate_limited', message: '触发频率限制', retry_after_seconds: 2 } },
        429,
      )
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={{ ...SIGNED_OUT_ACCOUNT, last_email: 'cooldown@example.com' }}
        onSignedIn={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: STRINGS.authSendCode }))
    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.getByText('发送过于频繁')).toBeInTheDocument()
    const sendBtn = screen.getByRole('button', { name: STRINGS.authResendIn(3) })
    expect(sendBtn).toBeDisabled()

    await act(async () => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByRole('button', { name: STRINGS.authSendCode })).toBeEnabled()

    // Now test rate_limited countdown disabling submit until timer expires
    kind = 'rate_limited'
    fireEvent.change(screen.getByLabelText(STRINGS.authCodeLabel), { target: { value: '123456' } })
    fireEvent.click(screen.getByRole('button', { name: STRINGS.authSubmitLogin }))
    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.getByText(/触发频率限制/)).toBeInTheDocument()
    expect(screen.getByText(/请 2 秒后重试/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: STRINGS.authSubmitLogin })).toBeDisabled()

    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByRole('button', { name: STRINGS.authSubmitLogin })).toBeEnabled()
  })

  it('displays mail_failed and network_error while allowing retry, and disables forms when service_not_configured', async () => {
    const user = userEvent.setup()
    let status = 502
    let code = 'mail_failed'
    let message = '邮件发送失败，请重试'

    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code, message } }, status),
    )
    const api = new ApiClient({ token: 'tok', fetcher })

    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={{ ...SIGNED_OUT_ACCOUNT, last_email: 'demo@example.com' }}
        onSignedIn={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))
    await waitFor(() => {
      expect(screen.getByText('邮件发送失败，请重试')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: STRINGS.authSendCode })).toBeEnabled()

    code = 'network_error'
    message = '无法连接账号服务，请重试'
    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))
    await waitFor(() => {
      expect(screen.getByText('无法连接账号服务，请重试')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: STRINGS.authSendCode })).toBeEnabled()

    // Runtime 503 service_not_configured disables submit and shows explanation
    status = 503
    code = 'service_not_configured'
    message = '账号服务尚未配置'
    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))
    await waitFor(() => {
      expect(screen.getByText('账号服务尚未配置')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: STRINGS.authSubmitLogin })).toBeDisabled()
  })

  it('prevents duplicate clicks while sending code or submitting, and supports password reset without auto-login', async () => {
    const user = userEvent.setup()
    let resolveCode: ((res: Response) => void) | null = null
    let resolveReset: ((res: Response) => void) | null = null
    const onSignedIn = vi.fn()

    const fetcher = vi.fn<typeof fetch>((input) => {
      const url = String(input)
      if (url === '/api/account/code') {
        return new Promise<Response>((res) => {
          resolveCode = res
        })
      }
      if (url === '/api/account/password/reset') {
        return new Promise<Response>((res) => {
          resolveReset = res
        })
      }
      return Promise.resolve(jsonResponse({ error: { code: 'not_found', message: '未知' } }, 404))
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={{ ...SIGNED_OUT_ACCOUNT, last_email: 'demo@example.com' }}
        onSignedIn={onSignedIn}
      />,
    )

    // Switch to password login -> forgot password -> reset view
    await user.click(screen.getByRole('button', { name: STRINGS.authUsePassword }))
    await user.click(screen.getByRole('button', { name: STRINGS.authForgotPassword }))
    expect(screen.getByRole('heading', { name: STRINGS.authResetTitle })).toBeInTheDocument()

    // Send reset code and verify button disables immediately while in flight
    await user.click(screen.getByRole('button', { name: STRINGS.authSendCode }))
    expect(screen.getByRole('button', { name: STRINGS.authSendingCode })).toBeDisabled()
    expect(fetcher).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveCode?.(jsonResponse({ cooldown_seconds: 60, expires_in_seconds: 600 }))
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: STRINGS.authResendIn(60) })).toBeDisabled()
    })

    // Fill code + new password and submit reset
    await user.type(screen.getByLabelText(STRINGS.authCodeLabel), '123456')
    await user.type(screen.getByLabelText(STRINGS.authNewPasswordLabel), 'newpass1234')
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitReset }))
    expect(screen.getByRole('button', { name: STRINGS.authSubmittingReset })).toBeDisabled()

    await act(async () => {
      resolveReset?.(jsonResponse({ ok: true }))
    })

    // Returns to password login without auto-signing in
    await waitFor(() => {
      expect(screen.getByText(STRINGS.authResetDone)).toBeInTheDocument()
    })
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveValue('demo@example.com')
    expect(screen.getByLabelText(STRINGS.authPasswordLabel)).toBeInTheDocument()
  })

  it('completes registration with optional password and respects remember checkbox', async () => {
    const user = userEvent.setup()
    const onSignedIn = vi.fn()
    let capturedBody: Record<string, unknown> | null = null

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === '/api/account/register') {
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return jsonResponse({
          signed_in: true,
          email: 'newuser@example.com',
          has_password: false,
          remember: false,
          offline: false,
          last_email: 'newuser@example.com',
        })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未知' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={SIGNED_OUT_ACCOUNT}
        onSignedIn={onSignedIn}
      />,
    )

    await user.click(screen.getByRole('tab', { name: STRINGS.authTabRegister }))
    await user.type(screen.getByLabelText(STRINGS.authEmailLabel), 'newuser@example.com')
    await user.type(screen.getByLabelText(STRINGS.authCodeLabel), '123456')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitRegister }))

    await waitFor(() => {
      expect(onSignedIn).toHaveBeenCalledTimes(1)
    })
    expect(capturedBody).toEqual({
      email: 'newuser@example.com',
      code: '123456',
      remember: false,
    })
    expect(onSignedIn).toHaveBeenCalledWith(
      expect.objectContaining({ signed_in: true, email: 'newuser@example.com' }),
      false,
    )
  })

  it('surfaces invalid_credentials in the form error area when logging in with OTP code (password input hidden)', async () => {
    const user = userEvent.setup()
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: 'invalid_credentials', message: '账号状态已变更，请重新登录' } }, 400),
    )

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <LoginPage
        api={api}
        appInfo={CONFIGURED_APP}
        account={{ ...SIGNED_OUT_ACCOUNT, last_email: 'demo@example.com' }}
        onSignedIn={vi.fn()}
      />,
    )

    expect(screen.queryByLabelText(STRINGS.authPasswordLabel)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText(STRINGS.authCodeLabel), '123456')
    await user.click(screen.getByRole('button', { name: STRINGS.authSubmitLogin }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('账号状态已变更，请重新登录')
    })
  })
})
