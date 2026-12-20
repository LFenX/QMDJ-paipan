import type {
  AdminDevice,
  AdminKey,
  AdminUsage,
  AdminUsageDay,
  AdminUsageUser,
  License,
  LicenseState,
} from '../src/api/types.ts'

export interface MockLicenseConfigPatch {
  reset?: boolean
  state?: LicenseState
  owner?: boolean
  label?: string
  expires_at?: number
  tail?: string
  problem?: string
  usage?: { today_seconds?: number; total_seconds?: number }
  keys?: AdminKey[]
  force_owner_required?: boolean
}

export interface MockLicenseResult {
  status: number
  body: unknown
}

const KEY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const DAY_MS = 24 * 60 * 60 * 1000
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function beijingDateStr(utcMs: number): string {
  const d = new Date(utcMs + BEIJING_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

function makeMockKey(seed: number): string {
  let x = (seed * 2654435761) >>> 0
  const chars: string[] = []
  for (let i = 0; i < 20; i++) {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 3266489917) >>> 0
    chars.push(KEY_ALPHABET[x % KEY_ALPHABET.length])
  }
  const s = chars.join('')
  return `QMDJ-${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}-${s.slice(15, 20)}`
}

function buildSeedKeys(nowMs: number): AdminKey[] {
  const mkDev = (id: string, name: string, os: string, version: string, agoDays: number): AdminDevice => ({
    id,
    name,
    os,
    version,
    first_seen: nowMs - agoDays * DAY_MS,
    last_seen: nowMs - Math.max(1, Math.floor(agoDays / 3)) * 3_600_000,
  })

  return [
    {
      id: 'key-101',
      code: 'QMDJ-7N4Q2-8V6K3-5M9W7-K7MNP',
      tail: 'K7MNP',
      label: '张三（常用电脑与手机）',
      state: 'active',
      days: 90,
      max_devices: 3,
      email: 'alice@example.com',
      created_at: nowMs - 25 * DAY_MS,
      activated_at: nowMs - 24 * DAY_MS,
      expires_at: nowMs + 66 * DAY_MS,
      revoked_at: 0,
      devices: [
        mkDev('dev-win-01', 'Windows 电脑', 'windows', '0.3.0', 24),
        mkDev('dev-and-02', 'Android 手机', 'android', '0.3.0', 10),
      ],
    },
    {
      id: 'key-102',
      code: 'QMDJ-8P3X5-6C2H9-4B7N2-W4R9T',
      tail: 'W4R9T',
      label: '李四（试用 14 天）',
      state: 'unused',
      days: 14,
      max_devices: 2,
      email: '',
      created_at: nowMs - 3 * DAY_MS,
      activated_at: 0,
      expires_at: 0,
      revoked_at: 0,
      devices: [],
    },
    {
      id: 'key-103',
      code: '',
      tail: 'H8B2C',
      label: '王五（长期授权）',
      state: 'active',
      days: 0,
      max_devices: 0,
      email: 'bob@example.com',
      created_at: nowMs - 60 * DAY_MS,
      activated_at: nowMs - 58 * DAY_MS,
      expires_at: 0,
      revoked_at: 0,
      devices: [mkDev('dev-win-03', 'Windows 电脑', 'windows', '0.3.0', 58)],
    },
    {
      id: 'key-104',
      code: 'QMDJ-3T8M4-9D5R2-7F6V8-N6X5Q',
      tail: 'N6X5Q',
      label: '赵六（7 天体验）',
      state: 'expired',
      days: 7,
      max_devices: 1,
      email: 'carol@example.com',
      created_at: nowMs - 20 * DAY_MS,
      activated_at: nowMs - 19 * DAY_MS,
      expires_at: nowMs - 12 * DAY_MS,
      revoked_at: 0,
      devices: [mkDev('dev-win-04', 'Windows 电脑', 'windows', '0.2.0', 19)],
    },
    {
      id: 'key-105',
      code: 'QMDJ-5H2K9-4W7C6-8Q3M5-P3D9F',
      tail: 'P3D9F',
      label: '测试收回批次',
      state: 'revoked',
      days: 30,
      max_devices: 2,
      email: 'demo@example.com',
      created_at: nowMs - 15 * DAY_MS,
      activated_at: nowMs - 14 * DAY_MS,
      expires_at: nowMs + 16 * DAY_MS,
      revoked_at: nowMs - 2 * DAY_MS,
      devices: [mkDev('dev-and-05', 'Android 手机', 'android', '0.3.0', 14)],
    },
  ]
}

export class MockLicenseService {
  private license!: License
  private keys: AdminKey[] = []
  private issuedPlaintext = new Map<string, string>()
  private seq = 200
  private forceOwnerRequired = false

  constructor() {
    this.reset()
  }

  reset(): void {
    const nowMs = Date.now()
    this.license = {
      state: 'active',
      owner: false,
      label: '演示授权',
      expires_at: nowMs + 45 * DAY_MS,
      tail: 'K7MNP',
      problem: '',
      usage: {
        today_seconds: 12000, // 3 小时 20 分
        total_seconds: 91200, // 25 小时 20 分
      },
    }
    this.keys = buildSeedKeys(nowMs)
    this.issuedPlaintext.clear()
    for (const item of this.keys) {
      if (item.code) this.issuedPlaintext.set(item.code, item.id)
    }
    this.issuedPlaintext.set('QMDJ-VALID-23456-789AB-CDEFG', 'key-102')
    this.seq = 200
    this.forceOwnerRequired = false
  }

  getLicense(): License {
    return {
      ...this.license,
      usage: { ...this.license.usage },
    }
  }

  isBlocked(): boolean {
    return !this.license.owner && this.license.state !== 'active' && this.license.state !== 'off'
  }

  applyConfig(patch: MockLicenseConfigPatch): License {
    if (patch.reset) {
      this.reset()
    }
    if (patch.state !== undefined) this.license.state = patch.state
    if (typeof patch.owner === 'boolean') this.license.owner = patch.owner
    if (typeof patch.label === 'string') this.license.label = patch.label
    if (typeof patch.expires_at === 'number') this.license.expires_at = patch.expires_at
    if (typeof patch.tail === 'string') this.license.tail = patch.tail
    if (typeof patch.problem === 'string') this.license.problem = patch.problem
    if (patch.usage) {
      if (typeof patch.usage.today_seconds === 'number') {
        this.license.usage.today_seconds = patch.usage.today_seconds
      }
      if (typeof patch.usage.total_seconds === 'number') {
        this.license.usage.total_seconds = patch.usage.total_seconds
      }
    }
    if (Array.isArray(patch.keys)) {
      this.keys = patch.keys.map((k) => ({ ...k, devices: k.devices.map((d) => ({ ...d })) }))
      for (const item of this.keys) {
        if (item.code) this.issuedPlaintext.set(item.code, item.id)
      }
    }
    if (typeof patch.force_owner_required === 'boolean') {
      this.forceOwnerRequired = patch.force_owner_required
    }
    return this.getLicense()
  }

  activate(rawKey: unknown, email: string): MockLicenseResult {
    const key = typeof rawKey === 'string' ? rawKey.trim().toUpperCase() : ''
    if (!/^QMDJ-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(key)) {
      return {
        status: 400,
        body: { error: { code: 'invalid_key', message: '激活码格式不对或不存在' } },
      }
    }
    if (key === 'QMDJ-EXPRD-23456-789AB-CDEFG') {
      return { status: 400, body: { error: { code: 'key_expired', message: '该激活码已到期' } } }
    }
    if (key === 'QMDJ-REVOK-23456-789AB-CDEFG') {
      return { status: 400, body: { error: { code: 'key_revoked', message: '该激活码已被管理员收回' } } }
    }
    if (key === 'QMDJ-BOUND-23456-789AB-CDEFG') {
      return { status: 409, body: { error: { code: 'key_bound', message: '该激活码已被其他账号使用' } } }
    }
    if (key === 'QMDJ-LIMIT-23456-789AB-CDEFG') {
      return { status: 409, body: { error: { code: 'key_device_limit', message: '激活码的设备数已满' } } }
    }
    if (key === 'QMDJ-RATE1-23456-789AB-CDEFG') {
      return {
        status: 429,
        body: {
          error: { code: 'rate_limited', message: '尝试过于频繁，请稍后再试', retry_after_seconds: 30 },
        },
      }
    }

    const matchedId = this.issuedPlaintext.get(key)
    if (!matchedId) {
      return {
        status: 400,
        body: { error: { code: 'invalid_key', message: '激活码格式不对或不存在' } },
      }
    }

    const record = this.keys.find((k) => k.id === matchedId)
    const nowMs = Date.now()
    if (record) {
      if (record.state === 'revoked') {
        return { status: 400, body: { error: { code: 'key_revoked', message: '该激活码已被管理员收回' } } }
      }
      if (record.state === 'expired') {
        return { status: 400, body: { error: { code: 'key_expired', message: '该激活码已到期' } } }
      }
      if (record.email && record.email !== email) {
        return { status: 409, body: { error: { code: 'key_bound', message: '该激活码已被其他账号使用' } } }
      }
      record.email = email
      record.state = 'active'
      if (!record.activated_at) {
        record.activated_at = nowMs
        record.expires_at = record.days > 0 ? nowMs + record.days * DAY_MS : 0
      }
    }

    const tail = key.slice(-5)
    this.license = {
      ...this.license,
      state: 'active',
      label: record?.label || '已激活授权',
      tail,
      expires_at: record ? record.expires_at : nowMs + 30 * DAY_MS,
      problem: '',
    }
    return { status: 200, body: this.getLicense() }
  }

  private checkOwner(): MockLicenseResult | null {
    if (!this.license.owner || this.forceOwnerRequired) {
      return {
        status: 403,
        body: { error: { code: 'owner_required', message: '需要终极管理员权限' } },
      }
    }
    return null
  }

  listKeys(): MockLicenseResult {
    const denied = this.checkOwner()
    if (denied) return denied
    return {
      status: 200,
      body: { keys: this.keys.map((k) => ({ ...k, devices: k.devices.map((d) => ({ ...d })) })) },
    }
  }

  createKey(body: Record<string, unknown>): MockLicenseResult {
    const denied = this.checkOwner()
    if (denied) return denied

    const label = typeof body.label === 'string' ? body.label.trim() : ''
    const days = typeof body.days === 'number' && Number.isInteger(body.days) ? body.days : -1
    const maxDevices =
      typeof body.max_devices === 'number' && Number.isInteger(body.max_devices) ? body.max_devices : -1
    if (!label || label.length > 40) {
      return { status: 400, body: { error: { code: 'bad_request', message: '备注须为 1 到 40 字' } } }
    }
    if (days < 0 || maxDevices < 0) {
      return { status: 400, body: { error: { code: 'bad_request', message: '有效期或设备数参数无效' } } }
    }

    const id = `key-${++this.seq}`
    const plaintext = makeMockKey(this.seq)
    const record: AdminKey = {
      id,
      code: plaintext,
      tail: plaintext.slice(-5),
      label,
      state: 'unused',
      days,
      max_devices: maxDevices,
      email: '',
      created_at: Date.now(),
      activated_at: 0,
      expires_at: 0,
      revoked_at: 0,
      devices: [],
    }
    this.keys.unshift(record)
    this.issuedPlaintext.set(plaintext, id)
    return { status: 200, body: { key: plaintext, record: { ...record, devices: [] } } }
  }

  updateKey(id: string, body: Record<string, unknown>): MockLicenseResult {
    const denied = this.checkOwner()
    if (denied) return denied

    const record = this.keys.find((k) => k.id === id)
    if (!record) {
      return { status: 404, body: { error: { code: 'not_found', message: '未找到该激活码' } } }
    }
    const action = typeof body.action === 'string' ? body.action : ''
    const nowMs = Date.now()
    if (action === 'revoke') {
      record.state = 'revoked'
      record.revoked_at = nowMs
      return { status: 200, body: { ...record, devices: record.devices.map((d) => ({ ...d })) } }
    }
    if (action === 'restore') {
      record.revoked_at = 0
      if (!record.activated_at) {
        record.state = 'unused'
      } else if (record.expires_at > 0 && record.expires_at <= nowMs) {
        record.state = 'expired'
      } else {
        record.state = 'active'
      }
      return { status: 200, body: { ...record, devices: record.devices.map((d) => ({ ...d })) } }
    }
    if (action === 'extend') {
      const addDays = typeof body.days === 'number' && Number.isInteger(body.days) ? body.days : 0
      if (addDays <= 0) {
        return { status: 400, body: { error: { code: 'bad_request', message: '延长天数必须是正整数' } } }
      }
      if (record.days > 0) record.days += addDays
      if (record.activated_at > 0 && record.expires_at > 0) {
        const base = Math.max(record.expires_at, nowMs)
        record.expires_at = base + addDays * DAY_MS
        if (record.state === 'expired') record.state = 'active'
      }
      return { status: 200, body: { ...record, devices: record.devices.map((d) => ({ ...d })) } }
    }
    return { status: 400, body: { error: { code: 'bad_request', message: '不支持的操作' } } }
  }

  removeDevice(keyId: string, deviceId: string): MockLicenseResult {
    const denied = this.checkOwner()
    if (denied) return denied

    const record = this.keys.find((k) => k.id === keyId)
    if (!record) {
      return { status: 404, body: { error: { code: 'not_found', message: '未找到该激活码' } } }
    }
    record.devices = record.devices.filter((d) => d.id !== deviceId)
    return { status: 200, body: { ...record, devices: record.devices.map((d) => ({ ...d })) } }
  }

  getUsage(rawDays: number): MockLicenseResult {
    const denied = this.checkOwner()
    if (denied) return denied

    const daysCount = Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 400 ? rawDays : 30
    const nowMs = Date.now()
    const days: AdminUsageDay[] = []
    let totalSeconds = 0
    let totalCharts = 0
    let totalApiCalls = 0

    for (let i = daysCount - 1; i >= 0; i--) {
      const ts = nowMs - i * DAY_MS
      const day = beijingDateStr(ts)
      const wave = ((i * 7 + 3) % 11) + 1
      const isQuiet = i % 9 === 4
      const seconds = isQuiet ? 0 : wave * 1500
      const users = isQuiet ? 0 : Math.min(3, (wave % 3) + 1)
      const charts = isQuiet ? 0 : wave * 4
      const apiCalls = isQuiet ? 0 : wave * 28
      totalSeconds += seconds
      totalCharts += charts
      totalApiCalls += apiCalls
      days.push({ day, users, seconds, charts, api_calls: apiCalls })
    }

    const scale = daysCount / 30
    const alicePeriod = Math.round(totalSeconds * 0.52)
    const bobPeriod = Math.round(totalSeconds * 0.36)
    const carolPeriod = Math.round(totalSeconds * 0.12)
    const users: AdminUsageUser[] = [
      {
        email: 'alice@example.com',
        key_id: 'key-101',
        label: '张三（常用电脑与手机）',
        first_seen: nowMs - 24 * DAY_MS,
        last_seen: nowMs - 2 * 3_600_000,
        active_days: Math.min(daysCount, Math.max(4, Math.round(18 * scale))),
        seconds: alicePeriod,
        total_seconds: Math.max(194400, alicePeriod + 36000),
        charts: Math.round(totalCharts * 0.48),
        api_calls: Math.round(totalApiCalls * 0.65),
        devices: 2,
      },
      {
        email: 'bob@example.com',
        key_id: 'key-103',
        label: '王五（长期授权）',
        first_seen: nowMs - 58 * DAY_MS,
        last_seen: nowMs - 8 * 3_600_000,
        active_days: Math.min(daysCount, Math.max(3, Math.round(14 * scale))),
        seconds: bobPeriod,
        total_seconds: Math.max(262800, bobPeriod + 43200),
        charts: Math.round(totalCharts * 0.39),
        api_calls: Math.round(totalApiCalls * 0.28),
        devices: 1,
      },
      {
        email: 'carol@example.com',
        key_id: 'key-104',
        label: '赵六（7 天体验）',
        first_seen: nowMs - 19 * DAY_MS,
        last_seen: nowMs - 12 * DAY_MS,
        active_days: Math.min(daysCount, 5),
        seconds: carolPeriod,
        total_seconds: Math.max(36000, carolPeriod + 7200),
        charts: Math.round(totalCharts * 0.13),
        api_calls: Math.round(totalApiCalls * 0.07),
        devices: 1,
      },
      {
        email: 'owner@example.com',
        key_id: 'owner',
        label: '终极管理员',
        owner: true,
        first_seen: nowMs - 90 * DAY_MS,
        last_seen: nowMs - 600_000,
        active_days: Math.min(daysCount, Math.max(5, Math.round(22 * scale))),
        seconds: 43200,
        total_seconds: 320400,
        charts: 96,
        api_calls: 1200,
        devices: 2,
      },
    ]

    const result: AdminUsage = {
      from: days[0]?.day || beijingDateStr(nowMs),
      to: days[days.length - 1]?.day || beijingDateStr(nowMs),
      total: {
        users: 3,
        active_users: daysCount <= 7 ? 2 : 3,
        seconds: totalSeconds,
        charts: totalCharts,
        api_calls: totalApiCalls,
      },
      days,
      users,
    }
    return { status: 200, body: result }
  }
}
