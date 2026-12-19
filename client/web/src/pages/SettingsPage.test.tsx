import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiClient } from '../api/client'
import type { Account, AppInfo } from '../api/types'
import { STRINGS } from '../strings'
import { SettingsPage } from './SettingsPage'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

const APP_INFO: AppInfo = {
  version: '0.2.0',
  account_service_configured: true,
}

const ACCOUNT_WITH_PASSWORD: Account = {
  signed_in: true,
  email: 'demo@example.com',
  has_password: true,
  remember: true,
  offline: false,
  last_email: 'demo@example.com',
}

const ACCOUNT_WITHOUT_PASSWORD: Account = {
  signed_in: true,
  email: 'otp@example.com',
  has_password: false,
  remember: false,
  offline: false,
  last_email: 'otp@example.com',
}

describe('SettingsPage', () => {
  it('sets an initial password when has_password is false without asking for current password', async () => {
    const user = userEvent.setup()
    let capturedBody: Record<string, unknown> | null = null
    const onAccountUpdated = vi.fn()

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === '/api/account/password') {
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return jsonResponse({ ...ACCOUNT_WITHOUT_PASSWORD, has_password: true })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <SettingsPage
        api={api}
        appInfo={APP_INFO}
        account={ACCOUNT_WITHOUT_PASSWORD}
        theme="light"
        onSelectTheme={vi.fn()}
        onAccountUpdated={onAccountUpdated}
        onLoggedOut={vi.fn()}
      />,
    )

    expect(screen.getByText('otp@example.com')).toBeInTheDocument()
    expect(screen.getByText(STRINGS.settingsNoPasswordTag)).toBeInTheDocument()
    expect(screen.getByText(STRINGS.settingsRememberOffTag)).toBeInTheDocument()
    expect(screen.getByText('v0.2.0')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: STRINGS.settingsSetPasswordBtn }))
    expect(screen.queryByLabelText(STRINGS.settingsCurrentPasswordLabel)).not.toBeInTheDocument()

    await user.type(screen.getByLabelText(STRINGS.settingsNewPasswordLabel), 'newpass1234')
    await user.type(screen.getByLabelText(STRINGS.settingsConfirmPasswordLabel), 'newpass1234')
    await user.click(screen.getByRole('button', { name: STRINGS.settingsSavePasswordBtn }))

    await waitFor(() => {
      expect(onAccountUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ has_password: true }),
      )
    })
    expect(capturedBody).toEqual({ new_password: 'newpass1234' })
    expect(screen.getByText(STRINGS.settingsPasswordSetDone)).toBeInTheDocument()
  })

  it('changes password when has_password is true and routes invalid_credentials and weak_password to matching inputs', async () => {
    const user = userEvent.setup()
    let stage: 'wrong_current' | 'weak' | 'ok' = 'wrong_current'
    const onAccountUpdated = vi.fn()

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === '/api/account/password') {
        if (stage === 'wrong_current') {
          return jsonResponse({ error: { code: 'invalid_credentials', message: '当前密码不正确' } }, 400)
        }
        if (stage === 'weak') {
          return jsonResponse({ error: { code: 'weak_password', message: '新密码强度不足' } }, 400)
        }
        return jsonResponse(ACCOUNT_WITH_PASSWORD)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <SettingsPage
        api={api}
        appInfo={APP_INFO}
        account={ACCOUNT_WITH_PASSWORD}
        theme="light"
        onSelectTheme={vi.fn()}
        onAccountUpdated={onAccountUpdated}
        onLoggedOut={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: STRINGS.settingsChangePasswordBtn }))
    await user.type(screen.getByLabelText(STRINGS.settingsCurrentPasswordLabel), 'wrongpass')
    await user.type(screen.getByLabelText(STRINGS.settingsNewPasswordLabel), 'nextpass123')
    await user.type(screen.getByLabelText(STRINGS.settingsConfirmPasswordLabel), 'nextpass123')
    await user.click(screen.getByRole('button', { name: STRINGS.settingsSavePasswordBtn }))

    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.settingsCurrentPasswordLabel)).toHaveAttribute(
        'aria-invalid',
        'true',
      )
    })
    expect(screen.getByText('当前密码不正确')).toBeInTheDocument()

    stage = 'weak'
    await user.click(screen.getByRole('button', { name: STRINGS.settingsSavePasswordBtn }))
    await waitFor(() => {
      expect(screen.getByLabelText(STRINGS.settingsNewPasswordLabel)).toHaveAttribute('aria-invalid', 'true')
    })
    expect(screen.getByText('新密码强度不足')).toBeInTheDocument()

    stage = 'ok'
    await user.click(screen.getByRole('button', { name: STRINGS.settingsSavePasswordBtn }))
    await waitFor(() => {
      expect(screen.getByText(STRINGS.settingsPasswordUpdatedDone)).toBeInTheDocument()
    })
    expect(onAccountUpdated).toHaveBeenCalledTimes(1)
  })

  it('displays 500 storage_error on logout, allows retry, and triggers theme selection & offline info', async () => {
    const user = userEvent.setup()
    let failOnce = true
    const onLoggedOut = vi.fn()
    const onSelectTheme = vi.fn()

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === '/api/account/logout') {
        if (failOnce) {
          failOnce = false
          return jsonResponse({ error: { code: 'storage_error', message: '未能清除本机登录信息，请重试' } }, 500)
        }
        return jsonResponse({
          signed_in: false,
          email: '',
          has_password: false,
          remember: false,
          offline: false,
          last_email: 'demo@example.com',
        })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <SettingsPage
        api={api}
        appInfo={APP_INFO}
        account={{ ...ACCOUNT_WITH_PASSWORD, offline: true }}
        theme="light"
        onSelectTheme={onSelectTheme}
        onAccountUpdated={vi.fn()}
        onLoggedOut={onLoggedOut}
      />,
    )

    expect(screen.getByText(STRINGS.settingsOfflineNote)).toBeInTheDocument()

    // Theme picker triggers callback
    await user.click(screen.getByRole('button', { name: STRINGS.themeDarkLabel }))
    expect(onSelectTheme).toHaveBeenCalledWith('dark')

    // First logout fails with 500 storage_error -> shows message and remains retryable
    await user.click(screen.getByRole('button', { name: STRINGS.settingsLogoutBtn }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('未能清除本机登录信息，请重试')
    })
    expect(onLoggedOut).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: STRINGS.settingsLogoutBtn })).toBeEnabled()

    // Retry succeeds
    await user.click(screen.getByRole('button', { name: STRINGS.settingsLogoutBtn }))
    await waitFor(() => {
      expect(onLoggedOut).toHaveBeenCalledWith(
        expect.objectContaining({ signed_in: false, last_email: 'demo@example.com' }),
      )
    })
  })

  it('opens avatar picker from SettingsPage, saves via POST /api/account/avatar, and handles save failure', async () => {
    const user = userEvent.setup()
    const onAccountUpdated = vi.fn()
    let failFirst = true

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === '/api/account/avatar' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { avatar: string }
        if (failFirst) {
          failFirst = false
          return jsonResponse({ error: { code: 'storage_error', message: '未能保存头像，请重试' } }, 500)
        }
        return jsonResponse({ ...ACCOUNT_WITH_PASSWORD, avatar: body.avatar })
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    render(
      <SettingsPage
        api={api}
        appInfo={APP_INFO}
        account={{ ...ACCOUNT_WITH_PASSWORD, avatar: '' }}
        theme="light"
        onSelectTheme={vi.fn()}
        onAccountUpdated={onAccountUpdated}
        onLoggedOut={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: STRINGS.avatarEditAria }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /插画/ }))
    await user.click(screen.getByRole('option', { name: '插画 3' }))
    await user.click(screen.getByRole('button', { name: STRINGS.avatarBtnSave }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('未能保存头像，请重试')
    })
    expect(onAccountUpdated).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: STRINGS.avatarBtnSave }))
    await waitFor(() => {
      expect(onAccountUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ avatar: 'lorelei-3' }),
      )
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
