import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockLicenseService } from '../../dev/mockLicense'
import { ApiClient } from '../api/client'
import { App } from '../App'
import { STRINGS } from '../strings'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function createLicenseAppHarness(options?: {
  email?: string
  licensePatch?: Parameters<MockLicenseService['applyConfig']>[0]
  failNextAdminWithOwnerRequired?: boolean
}) {
  const email = options?.email ?? 'demo@example.com'
  const licMock = new MockLicenseService()
  if (options?.licensePatch) {
    licMock.applyConfig(options.licensePatch)
  }
  let failOwnerOnce = options?.failNextAdminWithOwnerRequired ?? false

  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    const method = (init?.method || 'GET').toUpperCase()
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}

    if (url === '/api/app') {
      return jsonResponse({ version: '0.3.0', account_service_configured: true })
    }
    if (url === '/api/update') {
      return jsonResponse({
        state: 'none',
        during: '',
        message: '',
        current: '0.3.0',
        version: '',
        size: 0,
        done: 0,
        checked_at: 0,
      })
    }
    if (url === '/api/account') {
      return jsonResponse({
        signed_in: true,
        email,
        avatar: '',
        has_password: true,
        remember: true,
        offline: false,
        last_email: email,
      })
    }
    if (url === '/api/calendar/now') {
      return jsonResponse({
        solar: { year: 2026, month: 12, day: 20, hour: 10, minute: 0 },
        lunar: { year: 2026, month: 11, day: 12, is_leap_month: false, hour: 10, minute: 0 },
        ganzhi: { year: '丙午', month: '庚子', day: '戊辰', hour: '丁巳', jieqi: '大雪' },
      })
    }
    if (url === '/api/service' && method === 'GET') {
      if (licMock.isBlocked()) {
        return jsonResponse({ error: { code: 'license_required', message: '请先激活程序' } }, 403)
      }
      return jsonResponse({ running: false, port: 8765, url: '', requests: 0, error: '' })
    }
    if (url === '/api/paipan/solar' && method === 'POST') {
      if (licMock.isBlocked()) {
        return jsonResponse({ error: { code: 'license_required', message: '请先激活程序' } }, 403)
      }
      return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
    }
    if (url === '/api/license' && method === 'GET') {
      return jsonResponse(licMock.getLicense())
    }
    if (url === '/api/license/activate' && method === 'POST') {
      const out = licMock.activate(body.key, email)
      return jsonResponse(out.body, out.status)
    }
    if (url.startsWith('/api/admin/')) {
      if (failOwnerOnce) {
        failOwnerOnce = false
        return jsonResponse({ error: { code: 'owner_required', message: '需要终极管理员权限' } }, 403)
      }
      if (url === '/api/admin/keys' && method === 'GET') {
        const out = licMock.listKeys()
        return jsonResponse(out.body, out.status)
      }
      if (url === '/api/admin/keys' && method === 'POST') {
        const out = licMock.createKey(body)
        return jsonResponse(out.body, out.status)
      }
      const removeDev = url.match(/^\/api\/admin\/keys\/([^/]+)\/devices\/([^/]+)\/remove$/)
      if (removeDev && method === 'POST') {
        const out = licMock.removeDevice(decodeURIComponent(removeDev[1]), decodeURIComponent(removeDev[2]))
        return jsonResponse(out.body, out.status)
      }
      const updateKey = url.match(/^\/api\/admin\/keys\/([^/]+)$/)
      if (updateKey && method === 'POST') {
        const out = licMock.updateKey(decodeURIComponent(updateKey[1]), body)
        return jsonResponse(out.body, out.status)
      }
      if (url.startsWith('/api/admin/usage') && method === 'GET') {
        const parsed = new URL(url, 'http://127.0.0.1')
        const out = licMock.getUsage(Number(parsed.searchParams.get('days') || '30'))
        return jsonResponse(out.body, out.status)
      }
    }
    return jsonResponse({ error: { code: 'not_found', message: '未找到' } }, 404)
  })

  return { licMock, fetcher, api: new ApiClient({ token: 'tok', fetcher }) }
}

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('ui-007 Activation page, Settings license card, and non-owner guards', () => {
  it('blocks Paipan on missing/expired/revoked/stale states with distinct explanations while keeping TopBar and Settings usable', async () => {
    const user = userEvent.setup()

    for (const [state, expectedTitle] of [
      ['missing', STRINGS.licensePageTitle],
      ['expired', STRINGS.licensePageTitleExpired],
      ['revoked', STRINGS.licensePageTitleRevoked],
      ['stale', STRINGS.licensePageTitleStale],
    ] as const) {
      const { api } = createLicenseAppHarness({
        licensePatch: {
          state,
          owner: false,
          label: '测试授权',
          tail: state === 'missing' ? '' : 'K7MNP',
          problem: state === 'stale' ? '暂时连不上激活服务，请联网后核对' : '',
        },
      })
      const view = render(<App token="tok" client={api} />)
      expect(await screen.findByRole('heading', { name: expectedTitle })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: STRINGS.paipanPageTitle })).toBeNull()

      if (state === 'stale') {
        expect(screen.getByRole('button', { name: STRINGS.licenseRecheckBtn })).toBeInTheDocument()
      }

      // TopBar and Settings remain accessible while unactivated
      await user.click(screen.getByRole('button', { name: STRINGS.navSettings }))
      expect(screen.getByRole('heading', { name: STRINGS.settingsPageTitle })).toBeInTheDocument()
      expect(screen.getByText(STRINGS.settingsLicensePrivacyNote)).toBeInTheDocument()
      view.unmount()
    }
  })

  it('auto-formats pasted activation keys, displays all license error codes below input, and unlocks Paipan on valid key', async () => {
    const user = userEvent.setup()
    const { api } = createLicenseAppHarness({
      licensePatch: { state: 'missing', owner: false, label: '', tail: '' },
    })

    render(<App token="tok" client={api} />)
    const input = await screen.findByLabelText(STRINGS.licenseKeyLabel)
    const submit = screen.getByRole('button', { name: STRINGS.licenseActivateBtn })

    const errorCases: Array<[string, string]> = [
      ['qmdj-11111-11111-11111-11111', '激活码格式不对或不存在'],
      ['exPrd23456789ABCDEFG', '该激活码已到期'],
      ['qmdj revok 23456 789ab cdefg', '该激活码已被管理员收回'],
      ['QMDJ-BOUND-23456-789AB-CDEFG', '该激活码已被其他账号使用'],
      ['QMDJ-LIMIT-23456-789AB-CDEFG', '激活码的设备数已满'],
    ]

    for (const [raw, expectedMsg] of errorCases) {
      await user.clear(input)
      await user.type(input, raw)
      // Value stays raw during typing (no per-keystroke prefix rewriting) and formats on submit.
      expect(input).toHaveValue(raw)
      await user.click(submit)
      const errNode = await screen.findByRole('alert')
      expect(errNode).toHaveTextContent(expectedMsg)
      expect((input as HTMLInputElement).value.startsWith('QMDJ-')).toBe(true)
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(input).toHaveAttribute('aria-describedby', errNode.id)
    }

    // Valid pasted key (without prefix, lowercase) formats immediately on paste and unlocks PaipanPage
    await user.clear(input)
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'valid23456789abcdefg' },
    })
    expect(input).toHaveValue('QMDJ-VALID-23456-789AB-CDEFG')
    await user.click(submit)

    expect(await screen.findByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
  })

  it('displays formatted usage duration, Beijing expiry, privacy disclosure, and key replacement in Settings, and blocks non-owner admin access even via direct URL hash', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/#/admin')

    const { api, licMock } = createLicenseAppHarness({
      licensePatch: {
        state: 'active',
        owner: false,
        label: '张三',
        tail: 'K7MNP',
        problem: '暂时连不上激活服务，3 天内仍可使用',
        usage: { today_seconds: 12000, total_seconds: 91200 },
      },
    })

    render(<App token="tok" client={api} />)

    // Direct URL #/admin is rejected for non-owners and returns to PaipanPage
    expect(await screen.findByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: STRINGS.navAdmin })).toBeNull()
    expect(screen.queryByRole('heading', { name: STRINGS.adminPageTitle })).toBeNull()
    expect(window.location.hash).toBe('')

    // Dynamic hashchange to #/admin is also blocked for non-owners
    window.location.hash = '#/admin'
    fireEvent(window, new HashChangeEvent('hashchange'))
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: STRINGS.adminPageTitle })).toBeNull()
      expect(window.location.hash).toBe('')
    })

    // Check Settings license & usage card
    await user.click(screen.getByRole('button', { name: STRINGS.navSettings }))
    expect(screen.getByText('备注：张三')).toBeInTheDocument()
    expect(screen.getByText('****-K7MNP')).toBeInTheDocument()
    expect(screen.getByText('3 小时 20 分')).toBeInTheDocument()
    expect(screen.getByText('25 小时 20 分')).toBeInTheDocument()
    expect(screen.getByText('暂时连不上激活服务，3 天内仍可使用')).toBeInTheDocument()
    expect(screen.getByText(STRINGS.settingsLicensePrivacyNote)).toBeInTheDocument()

    // Replace activation key inline from Settings
    await user.click(screen.getByRole('button', { name: STRINGS.settingsLicenseChangeBtn }))
    const keyInput = screen.getByLabelText(STRINGS.licenseKeyLabel)
    await user.type(keyInput, 'QMDJ-VALID-23456-789AB-CDEFG')
    await user.click(screen.getByRole('button', { name: STRINGS.licenseActivateBtn }))
    expect(await screen.findByText(STRINGS.settingsLicenseUpdatedDone)).toBeInTheDocument()

    // Receiving 403 license_required on paipan triggers ActivationPage
    await user.click(screen.getByRole('button', { name: STRINGS.navPaipan }))
    licMock.applyConfig({ state: 'revoked', problem: '管理员已收回该激活码' })
    await expect(
      api.paipanSolar({ year: 2026, month: 12, day: 20, hour: 10, minute: 0 }),
    ).rejects.toThrow()
    expect(await screen.findByRole('heading', { name: STRINGS.licensePageTitleRevoked })).toBeInTheDocument()
  })
})

describe('ui-007 / ui-019 Owner AdminPage (Keys & Usage)', () => {
  it('shows full activation codes with copy feedback, handles legacy empty-code keys, highlights newly created keys at top, and supports management actions', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { api } = createLicenseAppHarness({
      email: 'owner@example.com',
      licensePatch: { state: 'active', owner: true, label: '终极管理员', tail: '' },
    })

    const { container } = render(<App token="tok" client={api} />)
    const adminNav = await screen.findByRole('button', { name: STRINGS.navAdmin })
    await user.click(adminNav)

    expect(await screen.findByRole('heading', { name: STRINGS.adminPageTitle })).toBeInTheDocument()
    expect(container.querySelector('.qm-shell.is-wide')).not.toBeNull()

    // Existing key shows full code + copy button; legacy key with empty code shows …tail + note
    const activeRow = screen.getByText('张三（常用电脑与手机）').closest('li')!
    expect(within(activeRow).getByText('QMDJ-7N4Q2-8V6K3-5M9W7-K7MNP')).toBeInTheDocument()
    await user.click(within(activeRow).getByRole('button', { name: STRINGS.apiServiceCopy }))
    expect(writeText).toHaveBeenCalledWith('QMDJ-7N4Q2-8V6K3-5M9W7-K7MNP')
    expect(within(activeRow).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()

    const legacyRow = screen.getByText('王五（长期授权）').closest('li')!
    expect(within(legacyRow).getByText('…H8B2C')).toBeInTheDocument()
    expect(within(legacyRow).getByText(STRINGS.adminKeyLegacyNoCode)).toBeInTheDocument()
    expect(within(legacyRow).queryByRole('button', { name: STRINGS.apiServiceCopy })).toBeNull()

    // Create a new key -> no one-time confirmation banner; stays highlighted at top of list
    await user.type(screen.getByLabelText(STRINGS.adminCreateLabelField), '孙七测试')
    await user.click(screen.getByRole('radio', { name: '90 天' }))
    await user.click(screen.getByRole('radio', { name: '3 台' }))
    await user.click(screen.getByRole('button', { name: STRINGS.adminCreateBtn }))

    const freshRow = await waitFor(() => {
      const firstItem = container.querySelector('.qm-admin-keys > li')
      expect(firstItem).not.toBeNull()
      expect(firstItem).toHaveAttribute('data-fresh', 'true')
      expect(firstItem).toHaveTextContent('孙七测试')
      return firstItem as HTMLElement
    })
    expect(screen.queryByText(/仅显示这一次/)).toBeNull()
    expect(screen.queryByRole('button', { name: '我已保存' })).toBeNull()
    const freshCodeEl = freshRow.querySelector('[data-field="admin-key-code"]')
    expect(freshCodeEl?.textContent).toMatch(/^QMDJ-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}$/)
    const freshCode = freshCodeEl!.textContent!

    await user.click(within(freshRow).getByRole('button', { name: STRINGS.apiServiceCopy }))
    expect(writeText).toHaveBeenCalledWith(freshCode)
    expect(within(freshRow).getByRole('button', { name: STRINGS.apiServiceCopied })).toBeInTheDocument()

    // Copy failure shows alert while keeping full code selectable in DOM
    writeText.mockRejectedValueOnce(new Error('clipboard blocked'))
    const origExec = document.execCommand
    document.execCommand = vi.fn(() => false)
    try {
      await user.click(within(freshRow).getByRole('button', { name: STRINGS.apiServiceCopied }))
      expect(await within(freshRow).findByRole('alert')).toHaveTextContent(STRINGS.adminKeyCopyFailed)
      expect(within(freshRow).getByText(freshCode)).toBeInTheDocument()
    } finally {
      if (origExec) document.execCommand = origExec
      else delete (document as Partial<Document>).execCommand
    }

    // Filter by state and search by email / code
    await user.click(screen.getByRole('button', { name: /已收回/ }))
    expect(screen.getByText('测试收回批次')).toBeInTheDocument()
    expect(screen.queryByText('张三（常用电脑与手机）')).toBeNull()

    // Restore revoked key
    await user.click(screen.getByRole('button', { name: STRINGS.adminKeyBtnRestore }))
    await waitFor(() => {
      expect(screen.queryByText('测试收回批次')).toBeNull()
    })

    // Filter back to all and search by full code substring, then by email
    await user.click(screen.getByRole('button', { name: /全部/ }))
    const searchInput = screen.getByRole('searchbox', { name: STRINGS.adminSearchAria })
    await user.type(searchInput, '7N4Q2-8V6K3')
    expect(screen.getByText('张三（常用电脑与手机）')).toBeInTheDocument()
    expect(screen.queryByText('王五（长期授权）')).toBeNull()
    await user.clear(searchInput)
    await user.type(searchInput, 'alice@example.com')
    expect(screen.getByText('张三（常用电脑与手机）')).toBeInTheDocument()
    expect(screen.queryByText('王五（长期授权）')).toBeNull()

    // Expand devices and remove a device with 2-click confirmation
    const keyCard = screen.getByText('张三（常用电脑与手机）').closest('li')!
    await user.click(within(keyCard).getByRole('button', { name: STRINGS.adminKeyBtnDevices(2) }))
    expect(within(keyCard).getByText('Windows 电脑')).toBeInTheDocument()
    const removeBtns = within(keyCard).getAllByRole('button', { name: STRINGS.adminDeviceRemoveBtn })
    await user.click(removeBtns[0])
    // First click asks for confirmation without removing yet
    expect(within(keyCard).getByRole('button', { name: STRINGS.adminDeviceRemoveConfirm })).toBeInTheDocument()
    expect(within(keyCard).getByText('Windows 电脑')).toBeInTheDocument()
    // Second click removes the device
    await user.click(within(keyCard).getByRole('button', { name: STRINGS.adminDeviceRemoveConfirm }))
    await waitFor(() => {
      expect(within(keyCard).queryByText('Windows 电脑')).toBeNull()
    })

    // Extend key (+7 days)
    await user.click(within(keyCard).getByRole('button', { name: STRINGS.adminKeyBtnExtend }))
    await user.click(within(keyCard).getByRole('button', { name: '+7 天' }))
    await user.click(within(keyCard).getByRole('button', { name: STRINGS.adminKeyExtendConfirm }))
    await waitFor(() => {
      expect(within(keyCard).queryByRole('button', { name: STRINGS.adminKeyExtendConfirm })).toBeNull()
    })

    // Revoke key requires 2-click confirmation
    await user.click(within(keyCard).getByRole('button', { name: STRINGS.adminKeyBtnRevoke }))
    expect(within(keyCard).getByRole('button', { name: STRINGS.adminKeyBtnRevokeConfirm })).toBeInTheDocument()
    await user.click(within(keyCard).getByRole('button', { name: STRINGS.adminKeyBtnRevokeConfirm }))
    await waitFor(() => {
      expect(within(keyCard).getByRole('button', { name: STRINGS.adminKeyBtnRestore })).toBeInTheDocument()
    })
  })

  it('renders usage KPIs, keyboard-navigable daily duration bar chart, sortable user list, and exits AdminPage on 403 owner_required', async () => {
    const user = userEvent.setup()
    const { api, licMock } = createLicenseAppHarness({
      email: 'owner@example.com',
      licensePatch: { state: 'active', owner: true, label: '终极管理员', tail: '' },
    })

    render(<App token="tok" client={api} />)
    await user.click(await screen.findByRole('button', { name: STRINGS.navAdmin }))
    await user.click(await screen.findByRole('tab', { name: STRINGS.adminTabUsage }))

    expect(await screen.findByText(STRINGS.adminUsageChartTitle)).toBeInTheDocument()
    expect(screen.getByText(STRINGS.adminUsageUploadHint)).toBeInTheDocument()
    expect(screen.getByText(STRINGS.adminUsageKpiUsers)).toBeInTheDocument()
    expect(screen.getByText(STRINGS.adminUsageOwnerNote)).toBeInTheDocument()

    // Switch range to 7 days and 90 days
    await user.click(screen.getByRole('button', { name: STRINGS.adminUsageRangeOption(7) }))
    const chartRegion = screen.getByRole('region', { name: STRINGS.adminUsageChartAria })
    await waitFor(() => {
      expect(within(chartRegion).getAllByRole('button')).toHaveLength(7)
    })

    // Keyboard ArrowLeft navigation updates selected bar & live status detail
    const bars = within(chartRegion).getAllByRole('button')
    bars[6].focus()
    expect(bars[6]).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(bars[6], { key: 'ArrowLeft' })
    expect(bars[5]).toHaveAttribute('aria-pressed', 'true')
    expect(bars[5]).toHaveFocus()

    await user.click(screen.getByRole('button', { name: STRINGS.adminUsageRangeOption(90) }))
    await waitFor(() => {
      expect(within(chartRegion).getAllByRole('button')).toHaveLength(90)
    })

    // Sort users by active_days and toggle sort direction
    const sortGroup = screen.getByRole('group', { name: STRINGS.adminUsageSortLabel })
    const sortDaysBtn = within(sortGroup).getByRole('button', { name: STRINGS.adminUsageSortDays })
    await user.click(sortDaysBtn)
    expect(sortDaysBtn).toHaveAttribute('aria-pressed', 'true')
    const firstRowBefore = document.querySelector('.qm-admin-user-row strong')?.textContent
    await user.click(sortDaysBtn) // toggle to ascending
    const firstRowAfter = document.querySelector('.qm-admin-user-row strong')?.textContent
    expect(firstRowAfter).not.toBe(firstRowBefore)

    // Receiving 403 owner_required exits AdminPage back to PaipanPage
    licMock.applyConfig({ force_owner_required: true })
    await user.click(screen.getByRole('button', { name: STRINGS.adminRefreshBtn }))
    expect(await screen.findByRole('heading', { name: STRINGS.paipanPageTitle })).toBeInTheDocument()
    expect(screen.getByText(STRINGS.adminOwnerRevokedNotice)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: STRINGS.navAdmin })).toBeNull()
  })
})
