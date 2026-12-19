import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MockLicenseService } from '../../dev/mockLicense'
import { ApiClient } from '../api/client'
import type { Account } from '../api/types'
import { ActivationPage } from '../pages/ActivationPage'
import { SettingsPage } from '../pages/SettingsPage'
import { STRINGS } from '../strings'
import { LicenseKeyInput } from './LicenseKeyInput'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function Harness({ onSubmit }: { onSubmit?: (val: string) => void }) {
  const [val, setVal] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit?.(val)
      }}
    >
      <label htmlFor="test-key">激活码</label>
      <LicenseKeyInput id="test-key" value={val} onChange={setVal} />
      <button type="submit">提交</button>
    </form>
  )
}

describe('LicenseKeyInput (ui-013)', () => {
  it('never rewrites value or duplicates QMDJ- prefix during rapid consecutive input events', () => {
    render(<Harness />)
    const input = screen.getByLabelText('激活码') as HTMLInputElement

    // Simulate WebView 69 rapid character-by-character input without QMDJ prefix
    const rawWithoutPrefix = 'valid23456789abcdefg'
    let acc = ''
    for (const ch of rawWithoutPrefix) {
      acc += ch
      fireEvent.change(input, { target: { value: acc } })
      expect(input.value).toBe(acc)
      expect(input.value).not.toContain('QMDJ-')
    }

    // Also simulate rapid typing WITH lowercase prefix, spaces, and dashes
    const rawWithPrefix = 'qmdj-valid 23456-789ab cdefg'
    acc = ''
    for (const ch of rawWithPrefix) {
      acc += ch
      fireEvent.change(input, { target: { value: acc } })
      expect(input.value).toBe(acc)
    }

    // Blur normalizes once into the canonical uppercase hyphenated key
    fireEvent.blur(input)
    expect(input.value).toBe('QMDJ-VALID-23456-789AB-CDEFG')
  })

  it('formats full pasted strings (with/without QMDJ, spaces, hyphens, mixed case) without duplicating prefix', () => {
    render(<Harness />)
    const input = screen.getByLabelText('激活码') as HTMLInputElement

    const cases = [
      'valid23456789abcdefg',
      'qmdj-valid-23456-789ab-cdefg',
      '  qMdJ  valid 23456 - 789aB  cDefG  ',
      'valid 23456 789ab cdefg',
    ]

    for (const pasted of cases) {
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.paste(input, { clipboardData: { getData: () => pasted } })
      expect(input.value).toBe('QMDJ-VALID-23456-789AB-CDEFG')
    }

    // Pasting a full key when partial prefix text is already present replaces cleanly without duplicating QMDJ-
    fireEvent.change(input, { target: { value: 'qmdj-' } })
    fireEvent.paste(input, { clipboardData: { getData: () => 'QMDJ-VALID-23456-789AB-CDEFG' } })
    expect(input.value).toBe('QMDJ-VALID-23456-789AB-CDEFG')
  })

  it('skips formatting and blocks Enter submission while IME composition is active', () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    const input = screen.getByLabelText('激活码') as HTMLInputElement

    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'valid23456' } })
    // Blur and paste during composition must not rewrite the input
    fireEvent.blur(input)
    expect(input.value).toBe('valid23456')

    fireEvent.paste(input, { clipboardData: { getData: () => 'valid23456789abcdefg' } })
    expect(input.value).toBe('valid23456')

    // Enter during IME composition is suppressed
    const enterDuringIme = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.dispatchEvent(enterDuringIme)
    expect(enterDuringIme.defaultPrevented).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()

    // Ending composition restores normal blur formatting
    fireEvent.compositionEnd(input)
    fireEvent.blur(input)
    expect(input.value).toBe('QMDJ-VALID-23456')
  })

  it('submits formatted keys via direct Enter on both ActivationPage and SettingsPage key replacement', async () => {
    const user = userEvent.setup()
    const submittedKeys: string[] = []
    const licMock = new MockLicenseService()
    licMock.applyConfig({ state: 'missing', owner: false, label: '', tail: '' })

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url === '/api/license/activate' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { key: string }
        submittedKeys.push(body.key)
        const out = licMock.activate(body.key, 'demo@example.com')
        return jsonResponse(out.body, out.status)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    })

    const api = new ApiClient({ token: 'tok', fetcher })
    const onUpdated = vi.fn()

    // 1. ActivationPage: type mixed-case without prefix and press Enter directly (no blur)
    const first = render(
      <ActivationPage api={api} license={licMock.getLicense()} onLicenseUpdated={onUpdated} />,
    )
    const actInput = screen.getByLabelText(STRINGS.licenseKeyLabel) as HTMLInputElement
    await user.type(actInput, 'vAlId 23456 789ab cdefg')
    expect(actInput.value).toBe('vAlId 23456 789ab cdefg')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(submittedKeys).toEqual(['QMDJ-VALID-23456-789AB-CDEFG'])
    })
    expect(actInput.value).toBe('QMDJ-VALID-23456-789AB-CDEFG')
    expect(onUpdated).toHaveBeenCalledTimes(1)
    first.unmount()

    // 2. SettingsPage replace key: type lowercase with QMDJ and spaces, press Enter directly
    const account: Account = {
      signed_in: true,
      email: 'demo@example.com',
      avatar: '',
      has_password: true,
      remember: true,
      offline: false,
      last_email: 'demo@example.com',
    }
    render(
      <SettingsPage
        api={api}
        appInfo={{ version: '0.3.0', account_service_configured: true }}
        account={account}
        license={licMock.getLicense()}
        theme="light"
        onSelectTheme={vi.fn()}
        onAccountUpdated={vi.fn()}
        onLicenseUpdated={onUpdated}
        onLoggedOut={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: STRINGS.settingsLicenseChangeBtn }))
    const setInput = screen.getByLabelText(STRINGS.licenseKeyLabel) as HTMLInputElement
    await user.type(setInput, 'qmdj valid-23456-789ab-cdefg')
    expect(setInput.value).toBe('qmdj valid-23456-789ab-cdefg')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(submittedKeys).toEqual([
        'QMDJ-VALID-23456-789AB-CDEFG',
        'QMDJ-VALID-23456-789AB-CDEFG',
      ])
    })
    expect(await screen.findByText(STRINGS.settingsLicenseUpdatedDone)).toBeInTheDocument()
  })
})
