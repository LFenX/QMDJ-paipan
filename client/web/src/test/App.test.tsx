import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiClient } from '../api/client'
import { App } from '../App'
import { STRINGS } from '../strings'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function createMockClient(options?: {
  signedIn?: boolean
  offline?: boolean
  configured?: boolean
  badToken?: boolean
  rememberResult?: boolean
  updateAvailable?: boolean
}) {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (options?.badToken) {
      return jsonResponse({ error: { code: 'bad_token', message: '请重新打开程序' } }, 401)
    }
    if (url === '/api/app') {
      return jsonResponse({
        version: '0.1.0',
        account_service_configured: options?.configured ?? true,
      })
    }
    if (url === '/api/update') {
      return jsonResponse({
        current: '0.1.0',
        state: options?.updateAvailable ? 'available' : 'none',
        version: options?.updateAvailable ? '0.2.0' : '',
        during: '',
        message: '',
        size: 0,
        done: 0,
      })
    }
    if (url === '/api/account') {
      return jsonResponse({
        signed_in: options?.signedIn ?? true,
        email: options?.signedIn === false ? '' : 'demo@example.com',
        has_password: true,
        remember: true,
        offline: options?.offline ?? false,
        last_email: 'demo@example.com',
      })
    }
    if (url === '/api/calendar/now') {
      return jsonResponse({
        solar: { year: 2025, month: 8, day: 1, hour: 10, minute: 15 },
        lunar: { year: 2025, month: 6, day: 8, is_leap_month: true, hour: 10, minute: 15 },
        ganzhi: { year: '乙巳', month: '癸未', day: '壬寅', hour: '乙巳', jieqi: '大暑' },
      })
    }
    if (url === '/api/account/login/code' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { email: string; remember: boolean }
      return jsonResponse({
        signed_in: true,
        email: body.email,
        has_password: true,
        remember: options?.rememberResult ?? body.remember,
        offline: false,
        last_email: body.email,
      })
    }
    if (url === '/api/account/logout' && init?.method === 'POST') {
      return jsonResponse({
        signed_in: false,
        email: '',
        has_password: false,
        remember: false,
        offline: false,
        last_email: 'demo@example.com',
      })
    }
    if (url === '/api/paipan/solar') {
      return jsonResponse({ error: { code: 'sign_in_required', message: '请先登录' } }, 403)
    }
    return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
  })

  return new ApiClient({ token: 'dev-token', fetcher })
}

describe('App shell & auth integration', () => {
  it('shows update notice inside TopBar replacing the clock across signed-in pages, and below the login form when signed out', async () => {
    const signedClient = createMockClient({ signedIn: true, updateAvailable: true })
    const signedView = render(<App token="" client={signedClient} />)
    const topBar = await screen.findByRole('banner', { name: STRINGS.topBarAria })
    const updRegion = await within(topBar).findByRole('region', { name: STRINGS.updatesRegionAria })
    expect(within(updRegion).getByRole('button', { name: STRINGS.updatesDownload })).toBeInTheDocument()
    // Replaces current clock in TopBar while keeping no extra card above the form
    expect(within(topBar).queryByLabelText(STRINGS.paipanClockAria)).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()

    // Stays in the same TopBar slot when switching to SettingsPage
    await userEvent.setup().click(within(topBar).getByRole('button', { name: STRINGS.navSettings }))
    expect(screen.getByRole('heading', { name: STRINGS.settingsPageTitle })).toBeInTheDocument()
    expect(within(topBar).getByRole('region', { name: STRINGS.updatesRegionAria })).toBeInTheDocument()
    signedView.unmount()

    // Signed out (LoginPage): update notice sits below the login form, not in TopBar
    const loginClient = createMockClient({ signedIn: false, updateAvailable: true })
    const { container } = render(<App token="" client={loginClient} />)
    const card = await screen.findByRole('complementary', { name: STRINGS.updatesTitle })
    expect(within(card).getByRole('button', { name: STRINGS.updatesDownload })).toBeInTheDocument()
    const form = container.querySelector('form')!
    expect(form.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('loads signed-in state, renders Beijing clock and avatar tooltip in top bar without showing email, and toggles theme from login and settings', async () => {
    const user = userEvent.setup()
    const client = createMockClient({ signedIn: true })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    })
    const topBar = screen.getByRole('banner', { name: STRINGS.topBarAria })
    expect(within(topBar).getByLabelText(STRINGS.paipanClockAria)).toBeInTheDocument()
    const avatarBtn = within(topBar).getByRole('button', {
      name: STRINGS.accountPillAria('demo@example.com'),
    })
    expect(avatarBtn).toHaveAttribute('title', 'demo@example.com')
    expect(within(topBar).queryByText('demo@example.com')).not.toBeInTheDocument()
    expect(document.documentElement.dataset.theme).toBe('light')

    await user.click(avatarBtn)
    expect(screen.getByRole('heading', { name: STRINGS.settingsPageTitle })).toBeInTheDocument()
    expect(screen.getByText('v0.1.0')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: STRINGS.themeDarkLabel }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.cookie).toContain('qmdj-theme=dark')
    expect(localStorage.length).toBe(0)

    await user.click(screen.getByRole('button', { name: STRINGS.themeLightLabel }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.cookie).toContain('qmdj-theme=light')
    expect(localStorage.length).toBe(0)
  })

  it('signs in from LoginPage and shows remember-mismatch notice when local persistence fails', async () => {
    const user = userEvent.setup()
    const client = createMockClient({ signedIn: false, rememberResult: false })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.authPageTitle })).toBeInTheDocument()
    })

    expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveValue('demo@example.com')
    expect(screen.getByRole('checkbox')).toBeChecked()

    const main = screen.getByRole('main')
    await user.type(within(main).getByLabelText(STRINGS.authCodeLabel), '123456')
    await user.click(within(main).getByRole('button', { name: STRINGS.authSubmitLogin }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    })
    expect(screen.getByText(STRINGS.authRememberNotSaved)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: STRINGS.dismissAction }))
    expect(screen.queryByText(STRINGS.authRememberNotSaved)).not.toBeInTheDocument()
  })

  it('returns to LoginPage when a request receives 403 sign_in_required', async () => {
    const client = createMockClient({ signedIn: true })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    })

    await expect(
      client.paipanSolar({ year: 2025, month: 8, day: 1, hour: 10, minute: 0 }),
    ).rejects.toThrow()

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.authPageTitle })).toBeInTheDocument()
    })
  })

  it('shows offline badge in top bar when account is offline', async () => {
    const client = createMockClient({ signedIn: true, offline: true })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByText(STRINGS.statusOffline)).toBeInTheDocument()
    })
  })

  it('renders full-page token error view on 401 bad_token', async () => {
    const client = createMockClient({ badToken: true })

    render(<App token="bad" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.tokenErrorTitle })).toBeInTheDocument()
    })
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  })

  it('navigates to SettingsPage from top bar, toggles theme, and logs out back to LoginPage', async () => {
    const user = userEvent.setup()
    const client = createMockClient({ signedIn: true })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: STRINGS.navSettings }))
    expect(screen.getByRole('heading', { name: STRINGS.settingsPageTitle })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: STRINGS.themeDarkLabel }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.cookie).toContain('qmdj-theme=dark')

    await user.click(screen.getByRole('button', { name: STRINGS.settingsLogoutBtn }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.authPageTitle })).toBeInTheDocument()
    })
    expect(screen.getByLabelText(STRINGS.authEmailLabel)).toHaveValue('demo@example.com')
  })
})
