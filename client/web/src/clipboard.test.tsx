import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockLicenseService } from '../dev/mockLicense'
import { MockApiService } from '../dev/mockService'
import { ApiClient } from './api/client'
import { CLIPBOARD_FALLBACK_TIMEOUT_MS, copyText } from './clipboard'
import { ApiServiceControl } from './components/ApiServiceControl'
import { AdminPage } from './pages/AdminPage'
import { STRINGS } from './strings'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

describe('共享剪贴板复制（ui-015）', () => {
  const originalExecCommand = document.execCommand
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

  afterEach(() => {
    vi.useRealTimers()
    if (originalExecCommand) {
      document.execCommand = originalExecCommand
    } else {
      delete (document as Partial<Document>).execCommand
    }
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
    } else {
      delete (navigator as unknown as { clipboard?: unknown }).clipboard
    }
  })

  it('先同步执行 execCommand("copy")（无前置 await），还原焦点且不触发 navigator.clipboard', async () => {
    const button = document.createElement('button')
    button.textContent = 'Copy'
    document.body.appendChild(button)
    button.focus()
    expect(document.activeElement).toBe(button)

    let executedSynchronously = false
    let copiedTextareaValue = ''
    const execCommand = vi.fn((cmd: string) => {
      if (cmd !== 'copy') return false
      executedSynchronously = true
      const active = document.activeElement
      copiedTextareaValue = active instanceof HTMLTextAreaElement ? active.value : ''
      return true
    })
    document.execCommand = execCommand

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const promise = copyText('QMDJ-TEST1-23456-789AB-CDEFG')
    // Must have executed synchronously before copyText even returned a Promise
    expect(executedSynchronously).toBe(true)
    expect(execCommand).toHaveBeenCalledTimes(1)
    expect(copiedTextareaValue).toBe('QMDJ-TEST1-23456-789AB-CDEFG')
    expect(document.activeElement).toBe(button)
    expect(document.querySelector('textarea')).toBeNull()

    await expect(promise).resolves.toBe(true)
    expect(writeText).not.toHaveBeenCalled()
    button.remove()
  })

  it('execCommand 失败后回退到 navigator.clipboard，并在约 1 秒超时后安全返回 false', async () => {
    vi.useFakeTimers()
    document.execCommand = vi.fn(() => false)

    // 1. Fallback resolves true
    const writeSuccess = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeSuccess },
    })
    await expect(copyText('fallback-ok')).resolves.toBe(true)
    expect(writeSuccess).toHaveBeenCalledWith('fallback-ok')

    // 2. Fallback rejects -> resolves false
    const writeReject = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeReject },
    })
    await expect(copyText('fallback-denied')).resolves.toBe(false)

    // 3. Fallback hangs -> times out after CLIPBOARD_FALLBACK_TIMEOUT_MS (1000ms)
    let rejectLate!: (err: Error) => void
    const writeHang = vi.fn(
      () =>
        new Promise<void>((_res, rej) => {
          rejectLate = rej
        }),
    )
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeHang },
    })

    let settled: boolean | undefined
    const pending = copyText('fallback-timeout').then((v) => {
      settled = v
      return v
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLIPBOARD_FALLBACK_TIMEOUT_MS - 1)
    })
    expect(settled).toBeUndefined()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(settled).toBe(false)
    await expect(pending).resolves.toBe(false)

    // Late rejection after timeout must not cause an unhandled rejection
    rejectLate(new Error('late failure'))
    await Promise.resolve()
  })

  it('API 服务弹层点按复制：同步调用 execCommand、不关闭弹层且还原焦点到复制按钮', async () => {
    const mock = new MockApiService()
    mock.applyConfig({ running: true, port: 8765, requests: 2 })
    const api = new ApiClient({
      token: 'tok',
      fetcher: vi.fn<typeof fetch>(async (input) => {
        if (String(input) === '/api/service') return jsonResponse(mock.getStatus())
        return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
      }),
    })

    let inClickGesture = false
    let calledDuringGesture = false
    let copiedText = ''
    let insideDialogDuringCopy = false
    document.execCommand = vi.fn((cmd: string) => {
      if (cmd !== 'copy') return false
      calledDuringGesture = inClickGesture
      const active = document.activeElement
      if (active instanceof HTMLTextAreaElement) {
        copiedText = active.value
        insideDialogDuringCopy = Boolean(active.closest('[role="dialog"]'))
      }
      return true
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    window.localStorage.clear()
    render(<ApiServiceControl api={api} />)
    const trigger = await screen.findByRole('button', { name: STRINGS.apiServiceBtnAria('running') })
    fireEvent.click(trigger)

    const panel = screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })
    // Switch to Local API tab to verify local address synchronous copy
    fireEvent.click(within(panel).getByRole('tab', { name: STRINGS.apiTabLocal }))
    const copyBtn = within(panel).getByRole('button', { name: STRINGS.apiServiceCopy })
    copyBtn.focus()
    expect(document.activeElement).toBe(copyBtn)

    inClickGesture = true
    fireEvent.click(copyBtn)
    inClickGesture = false

    expect(calledDuringGesture).toBe(true)
    expect(copiedText).toBe('http://127.0.0.1:8765')
    expect(insideDialogDuringCopy).toBe(true)
    expect(writeText).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: STRINGS.apiServiceTitle })).toBeInTheDocument()
    expect(document.activeElement).toBe(copyBtn)
    await waitFor(() => {
      expect(within(panel).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()
    })
  })

  it('管理页复制新生成激活码：同步调用 execCommand 且还原焦点到复制按钮', async () => {
    const licMock = new MockLicenseService()
    licMock.applyConfig({ state: 'active', owner: true, label: '终极管理员', tail: '' })
    const api = new ApiClient({
      token: 'tok',
      fetcher: vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input)
        const method = (init?.method || 'GET').toUpperCase()
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        if (url === '/api/admin/keys' && method === 'GET') {
          const out = licMock.listKeys()
          return jsonResponse(out.body, out.status)
        }
        if (url === '/api/admin/keys' && method === 'POST') {
          const out = licMock.createKey(body)
          return jsonResponse(out.body, out.status)
        }
        return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
      }),
    })

    let inClickGesture = false
    let calledDuringGesture = false
    let copiedText = ''
    document.execCommand = vi.fn((cmd: string) => {
      if (cmd !== 'copy') return false
      calledDuringGesture = inClickGesture
      const active = document.activeElement
      copiedText = active instanceof HTMLTextAreaElement ? active.value : ''
      return true
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { container } = render(<AdminPage api={api} isOwner />)
    const labelInput = await screen.findByLabelText(STRINGS.adminCreateLabelField)
    fireEvent.change(labelInput, { target: { value: '安卓复制测试' } })
    fireEvent.click(screen.getByRole('button', { name: STRINGS.adminCreateBtn }))

    const { freshRow, freshCode } = await waitFor(() => {
      const row = container.querySelector('li[data-fresh="true"]') as HTMLElement | null
      expect(row).not.toBeNull()
      const node = row!.querySelector('[data-field="admin-key-code"]')
      expect(node?.textContent).toMatch(/^QMDJ-/)
      return { freshRow: row!, freshCode: node!.textContent! }
    })

    const copyBtn = within(freshRow).getByRole('button', { name: STRINGS.apiServiceCopy })
    copyBtn.focus()

    inClickGesture = true
    fireEvent.click(copyBtn)
    inClickGesture = false

    expect(calledDuringGesture).toBe(true)
    expect(copiedText).toBe(freshCode)
    expect(writeText).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(copyBtn)
    await waitFor(() => {
      expect(within(freshRow).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()
    })
  })
})
