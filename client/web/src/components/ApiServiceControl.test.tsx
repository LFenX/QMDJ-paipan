import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MockApiService } from '../../dev/mockService'
import { ApiClient } from '../api/client'
import { STRINGS } from '../strings'
import { ApiServiceControl } from './ApiServiceControl'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function createServiceHarness(initial?: Parameters<MockApiService['applyConfig']>[0]) {
  const mock = new MockApiService()
  if (initial) mock.applyConfig(initial)
  const calls: Array<{ method: string; url: string; body?: unknown }> = []

  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    const method = (init?.method || 'GET').toUpperCase()
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
    calls.push({ method, url, body })

    if (url === '/api/service' && method === 'GET') {
      return jsonResponse(mock.getStatus(), 200)
    }
    if (url === '/api/service/start' && method === 'POST') {
      const out = mock.start(body ?? {})
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/service/stop' && method === 'POST') {
      const out = mock.stop()
      return jsonResponse(out.body, out.status)
    }
    if (url === '/api/service/open' && method === 'POST') {
      const out = mock.open()
      return jsonResponse(out.body, out.status)
    }
    return jsonResponse({ error: { code: 'not_found', message: '没有这个接口' } }, 404)
  })

  return { mock, calls, fetcher, api: new ApiClient({ token: 'tok', fetcher }) }
}

describe('ApiServiceControl', () => {
  it('toggles service on and off, copies running address, and opens docs via POST /api/service/open', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { api, mock } = createServiceHarness({ running: false, port: 8765, requests: 0 })
    render(<ApiServiceControl api={api} />)

    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') })
    await user.click(trigger)

    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(within(panel).getByText(STRINGS.apiServiceAddrStopped)).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceCopy })).toBeDisabled()
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceOpenDocs })).toBeDisabled()

    // Toggle ON -> starts on saved port 8765
    const sw = within(panel).getByRole('switch', { name: STRINGS.apiServiceToggleAria })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await user.click(sw)

    await waitFor(() => {
      expect(sw).toHaveAttribute('aria-checked', 'true')
    })
    expect(within(panel).getByText('http://127.0.0.1:8765')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') })).toBeInTheDocument()

    // Copy address
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceCopy }))
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:8765')
    expect(within(panel).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()

    // Open docs
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceOpenDocs }))
    await waitFor(() => {
      expect(mock.openCount).toBe(1)
    })

    // Toggle OFF -> stops service
    await user.click(sw)
    await waitFor(() => {
      expect(sw).toHaveAttribute('aria-checked', 'false')
    })
    expect(within(panel).getByText(STRINGS.apiServiceAddrStopped)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('stopped') })).toBeInTheDocument()
  })

  it('applies port change only after clicking Apply and keeps existing service running on port_in_use or invalid_port', async () => {
    const user = userEvent.setup()
    const { api, calls } = createServiceHarness({
      running: true,
      port: 8765,
      requests: 12,
      busy_ports: [8766],
    })
    render(<ApiServiceControl api={api} />)

    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('running') })
    await user.click(trigger)
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    const portInput = within(panel).getByLabelText(STRINGS.apiServicePortLabel)
    const applyBtn = within(panel).getByRole('button', { name: STRINGS.apiServicePortApply })

    expect(portInput).toHaveValue('8765')
    expect(applyBtn).toBeDisabled()

    // Typing a port does not immediately call /api/service/start
    await user.clear(portInput)
    await user.type(portInput, '8766')
    expect(applyBtn).toBeEnabled()
    expect(calls.filter((c) => c.url === '/api/service/start')).toHaveLength(0)

    // Clicking Apply on a busy port displays port_in_use directly under the port input while keeping 8765 running
    await user.click(applyBtn)
    const portErr = await within(panel).findByRole('alert')
    expect(portErr).toHaveTextContent('端口 8766 已被占用或不可用，请换一个端口')
    expect(portInput).toHaveAttribute('aria-invalid', 'true')
    expect(portInput).toHaveAttribute('aria-describedby', portErr.id)
    expect(within(panel).getByRole('switch')).toHaveAttribute('aria-checked', 'true')
    expect(within(panel).getByText('http://127.0.0.1:8765')).toBeInTheDocument()

    // Invalid out-of-range port shows server invalid_port under the port input and keeps 8765 running
    await user.clear(portInput)
    await user.type(portInput, '80')
    await user.click(applyBtn)
    await waitFor(() => {
      expect(within(panel).getByRole('alert')).toHaveTextContent('端口必须是 1024 到 65535 的整数')
    })
    expect(within(panel).getByText('http://127.0.0.1:8765')).toBeInTheDocument()

    // Non-numeric input is rejected cleanly under the port input
    await user.clear(portInput)
    await user.type(portInput, 'abc')
    await user.click(applyBtn)
    expect(within(panel).getByRole('alert')).toHaveTextContent(STRINGS.apiServicePortInvalid)

    // Switching to an available port succeeds and updates the displayed address
    await user.clear(portInput)
    await user.type(portInput, '9001')
    await user.click(applyBtn)
    await waitFor(() => {
      expect(within(panel).getByText('http://127.0.0.1:9001')).toBeInTheDocument()
    })
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(applyBtn).toBeDisabled()
  })

  it('shows startup failure when previously enabled service failed to bind and recovers after changing port', async () => {
    const user = userEvent.setup()
    const { api } = createServiceHarness({
      running: false,
      port: 8765,
      requests: 0,
      error: '端口 8765 已被占用或不可用，请换一个端口',
      busy_ports: [8765],
    })
    render(<ApiServiceControl api={api} />)

    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('error') })
    expect(trigger).toHaveAttribute('title', STRINGS.apiServiceBtnErrorTitle('端口 8765 已被占用或不可用，请换一个端口'))
    await user.click(trigger)

    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    expect(within(panel).getByRole('alert')).toHaveTextContent('端口 8765 已被占用或不可用，请换一个端口')
    expect(within(panel).getByRole('switch')).toHaveAttribute('aria-checked', 'false')

    const portInput = within(panel).getByLabelText(STRINGS.apiServicePortLabel)
    await user.clear(portInput)
    await user.type(portInput, '8770')
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServicePortApply }))

    await waitFor(() => {
      expect(within(panel).getByText('http://127.0.0.1:8770')).toBeInTheDocument()
    })
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') })).toBeInTheDocument()
  })

  it('polls GET /api/service every 2s only while open without clobbering port input, and stops immediately on close', async () => {
    vi.useFakeTimers()
    try {
      const { api, mock, calls } = createServiceHarness({ running: true, port: 8765, requests: 3 })
      const { rerender } = render(<ApiServiceControl api={api} active />)

      // Flush initial mount GET /api/service
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      const initialGets = calls.filter((c) => c.url === '/api/service').length
      expect(initialGets).toBe(1)

      // Closed for 10 seconds -> zero extra polls
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/service').length).toBe(1)

      // Open panel -> immediate fetch
      fireEvent.click(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(calls.filter((c) => c.url === '/api/service').length).toBe(2)
      expect(screen.getByText('3 次')).toBeInTheDocument()

      // User begins typing a new port; background 2s poll updates call count without clobbering input
      const portInput = screen.getByLabelText(STRINGS.apiServicePortLabel)
      fireEvent.change(portInput, { target: { value: '9123' } })
      mock.applyConfig({ requests: 7 })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(calls.filter((c) => c.url === '/api/service').length).toBe(3)
      expect(screen.getByText('7 次')).toBeInTheDocument()
      expect(portInput).toHaveValue('9123')

      // Another 2s tick increments count again
      mock.applyConfig({ requests: 12 })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(calls.filter((c) => c.url === '/api/service').length).toBe(4)
      expect(screen.getByText('12 次')).toBeInTheDocument()

      // Closing via Escape stops all polling immediately
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/service').length).toBe(4)

      // Reopen then switch page (active=false) -> closes panel and stops polling
      fireEvent.click(screen.getByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      const beforeHide = calls.filter((c) => c.url === '/api/service').length

      rerender(<ApiServiceControl api={api} active={false} />)
      expect(screen.queryByRole('dialog')).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(calls.filter((c) => c.url === '/api/service').length).toBe(beforeHide)
    } finally {
      vi.useRealTimers()
    }
  })

  it('displays open_failed error in panel and hides control gracefully when backend returns 404', async () => {
    const user = userEvent.setup()
    const { api } = createServiceHarness({ running: true, port: 8765, open_failed: true })
    const first = render(<ApiServiceControl api={api} />)

    await user.click(await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('running') }))
    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    await user.click(within(panel).getByRole('button', { name: STRINGS.apiServiceOpenDocs }))
    await waitFor(() => {
      expect(within(panel).getByRole('alert')).toHaveTextContent('无法打开浏览器，请复制服务地址访问')
    })
    first.unmount()

    const notFoundApi = new ApiClient({
      token: 'tok',
      fetcher: vi.fn<typeof fetch>(async () =>
        jsonResponse({ error: { code: 'not_found', message: '没有这个接口' } }, 404),
      ),
    })
    render(<ApiServiceControl api={notFoundApi} />)
    await waitFor(() => {
      expect(screen.queryByRole('button')).toBeNull()
    })
  })
})
