import type { OfficialApiKey, OfficialApiResponse } from '../src/api/types.ts'

export const DEFAULT_OFFICIAL_API_URL = 'https://qmdj.lfen.ink'
export const MAX_OFFICIAL_API_KEYS = 5

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const DAY_MS = 24 * 60 * 60 * 1000

export type MockOfficialErrorKind =
  | ''
  | 'network_error'
  | 'auth_unavailable'
  | 'sign_in_required'
  | 'license_required'
  | 'not_found'

export interface MockOfficialConfigPatch {
  reset?: boolean
  url?: string
  keys?: OfficialApiKey[]
  error?: MockOfficialErrorKind
  open_failed?: boolean
  auto_increment?: boolean
}

export interface MockOfficialResult {
  status: number
  body: unknown
}

function makeMockSecret(seed: number): { key: string; tail: string } {
  let x = (seed * 2654435761) >>> 0
  const chars: string[] = []
  for (let i = 0; i < 43; i++) {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 3266489917) >>> 0
    chars.push(BASE64URL_ALPHABET[x % BASE64URL_ALPHABET.length])
  }
  const suffix = chars.join('')
  return {
    key: `qmdj-sk-${suffix}`,
    tail: suffix.slice(-4),
  }
}

function buildSeedOfficialKeys(nowMs: number): OfficialApiKey[] {
  return [
    {
      id: 'oak-101',
      name: '批量排盘脚本',
      tail: 'x7Qa',
      created_at: nowMs - 14 * DAY_MS,
      last_used: nowMs - 25 * 60 * 1000,
      calls: 128,
    },
    {
      id: 'oak-102',
      name: '备用测试密钥',
      tail: 'm9Kp',
      created_at: nowMs - 2 * DAY_MS,
      last_used: 0,
      calls: 0,
    },
  ]
}

export class MockOfficialApiService {
  private url = DEFAULT_OFFICIAL_API_URL
  private keys: OfficialApiKey[] = buildSeedOfficialKeys(Date.now())
  private forcedError: MockOfficialErrorKind = ''
  private openFailed = false
  private autoIncrement = true
  private listCount = 0
  private seq = 200
  public openCount = 0

  constructor(initial?: MockOfficialConfigPatch) {
    if (initial) this.applyConfig(initial)
  }

  getForcedError(): MockOfficialErrorKind {
    return this.forcedError
  }

  private errorResponse(kind: MockOfficialErrorKind): MockOfficialResult | null {
    switch (kind) {
      case 'network_error':
        return {
          status: 502,
          body: { error: { code: 'network_error', message: '无法连接官方账号服务，请检查网络后重试' } },
        }
      case 'auth_unavailable':
        return {
          status: 503,
          body: { error: { code: 'auth_unavailable', message: '账号服务暂时不可用，请稍后再试' } },
        }
      case 'sign_in_required':
        return {
          status: 403,
          body: { error: { code: 'sign_in_required', message: '请先登录账号' } },
        }
      case 'license_required':
        return {
          status: 403,
          body: { error: { code: 'license_required', message: '当前账号尚未激活有效激活码' } },
        }
      case 'not_found':
        return {
          status: 404,
          body: { error: { code: 'not_found', message: '没有这个接口' } },
        }
      default:
        return null
    }
  }

  applyConfig(patch: MockOfficialConfigPatch): OfficialApiResponse {
    if (patch.reset) {
      this.url = DEFAULT_OFFICIAL_API_URL
      this.keys = buildSeedOfficialKeys(Date.now())
      this.forcedError = ''
      this.openFailed = false
      this.autoIncrement = true
      this.listCount = 0
      this.seq = 200
      this.openCount = 0
    }
    if (typeof patch.url === 'string' && patch.url.trim()) {
      this.url = patch.url.trim()
    }
    if (Array.isArray(patch.keys)) {
      this.keys = patch.keys.map((item) => ({ ...item }))
      this.listCount = 0
      if (patch.auto_increment === undefined) {
        this.autoIncrement = false
      }
    }
    if (typeof patch.error === 'string') {
      this.forcedError = patch.error
    }
    if (typeof patch.open_failed === 'boolean') {
      this.openFailed = patch.open_failed
    }
    if (typeof patch.auto_increment === 'boolean') {
      this.autoIncrement = patch.auto_increment
    }
    return this.snapshot()
  }

  bumpCalls(id?: string, delta = 3, usedAt = Date.now()): OfficialApiResponse {
    const target = id ? this.keys.find((item) => item.id === id) : this.keys[0]
    if (target) {
      target.calls += delta
      target.last_used = usedAt
    }
    return this.snapshot()
  }

  snapshot(): OfficialApiResponse {
    return {
      url: this.url,
      keys: this.keys.map((item) => ({ ...item })),
    }
  }

  list(): MockOfficialResult {
    const forced = this.errorResponse(this.forcedError)
    if (forced) return forced
    if (this.listCount > 0 && this.autoIncrement && this.keys.length > 0) {
      // Simulate live call-count increments on subsequent refreshes in dev mode.
      this.keys[0].calls += 3
      this.keys[0].last_used = Date.now()
    }
    this.listCount += 1
    return { status: 200, body: this.snapshot() }
  }

  create(body: Record<string, unknown>): MockOfficialResult {
    const forced = this.errorResponse(this.forcedError)
    if (forced) return forced

    const rawName = typeof body.name === 'string' ? body.name.trim() : ''
    const charLen = Array.from(rawName).length
    if (charLen < 1 || charLen > 40) {
      return {
        status: 400,
        body: { error: { code: 'invalid_name', message: '密钥名称需为 1 到 40 个字' } },
      }
    }
    if (this.keys.length >= MAX_OFFICIAL_API_KEYS) {
      return {
        status: 409,
        body: { error: { code: 'api_key_limit', message: '已有 5 个密钥，请先删除一个再创建' } },
      }
    }

    let id = ''
    do {
      this.seq += 1
      id = `oak-${this.seq}`
    } while (this.keys.some((item) => item.id === id))
    const secret = makeMockSecret(this.seq)
    const record: OfficialApiKey = {
      id,
      name: rawName,
      tail: secret.tail,
      created_at: Date.now(),
      last_used: 0,
      calls: 0,
    }
    this.keys = [record, ...this.keys]
    return {
      status: 200,
      body: {
        key: secret.key,
        record: { ...record },
      },
    }
  }

  delete(id: string): MockOfficialResult {
    const forced = this.errorResponse(this.forcedError)
    if (forced) return forced

    const idx = this.keys.findIndex((item) => item.id === id)
    if (idx < 0) {
      return {
        status: 404,
        body: { error: { code: 'not_found', message: '密钥不存在或已删除' } },
      }
    }
    this.keys = [...this.keys.slice(0, idx), ...this.keys.slice(idx + 1)]
    return { status: 200, body: { ok: true } }
  }

  open(): MockOfficialResult {
    if (this.openFailed) {
      return {
        status: 500,
        body: {
          error: { code: 'open_failed', message: '无法打开浏览器，请复制地址后手动访问' },
        },
      }
    }
    this.openCount += 1
    return { status: 200, body: { ok: true } }
  }
}
