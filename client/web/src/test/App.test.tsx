import { render, screen, waitFor } from '@testing-library/react'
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
}) {
  const fetcher = vi.fn<typeof fetch>(async (input) => {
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
    return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
  })

  return new ApiClient({ token: 'dev-token', fetcher })
}

describe('App scaffold', () => {
  it('loads signed-in state, renders top bar, and toggles dark/light theme', async () => {
    const user = userEvent.setup()
    const client = createMockClient({ signedIn: true })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.paipanPlaceholderTitle })).toBeInTheDocument()
    })
    expect(screen.getByText('demo@example.com')).toBeInTheDocument()
    expect(screen.getByText('v0.1.0')).toBeInTheDocument()
    expect(document.documentElement.dataset.theme).toBe('light')

    await user.click(screen.getByRole('button', { name: STRINGS.themeToDark }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('qmdj-theme')).toBe('dark')

    await user.click(screen.getByRole('button', { name: STRINGS.themeToLight }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('qmdj-theme')).toBe('light')
  })

  it('defaults to login placeholder when signed out and supports navigation between empty pages', async () => {
    const user = userEvent.setup()
    const client = createMockClient({ signedIn: false, configured: false })

    render(<App token="dev-token" client={client} />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: STRINGS.loginPlaceholderTitle })).toBeInTheDocument()
    })
    expect(screen.getByText(STRINGS.loginPlaceholderUnconfigured)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: STRINGS.navPaipan }))
    expect(screen.getByRole('heading', { name: STRINGS.paipanPlaceholderTitle })).toBeInTheDocument()
    expect(screen.getByText(STRINGS.paipanPlaceholderSignedOutHint)).toBeInTheDocument()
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
})
