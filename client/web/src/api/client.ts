/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { STRINGS } from '../strings'
import type {
  Account,
  AdminKey,
  AdminKeyActionRequest,
  AdminKeysResponse,
  AdminUsage,
  ApiErrorCode,
  ApiServiceStatus,
  AppInfo,
  CalendarNowResponse,
  CreateAdminKeyRequest,
  CreateAdminKeyResponse,
  CreateOfficialApiKeyResponse,
  GanzhiInput,
  License,
  LoginCodeRequest,
  LoginPasswordRequest,
  LunarInput,
  LunarYearResponse,
  OfficialApiResponse,
  PaipanChart,
  RegisterRequest,
  ResetPasswordRequest,
  SendCodeRequest,
  SendCodeResponse,
  SolarInput,
  Update,
  UpdateAction,
  UpdateAvatarRequest,
  UpdatePasswordRequest,
} from './types'

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status = 0,
    public readonly code: ApiErrorCode = '',
    public readonly retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface ApiClientOptions {
  token: string
  fetcher?: typeof fetch
  onBadToken?: () => void
  onSignInRequired?: () => void
  onLicenseRequired?: () => void
  onOwnerRequired?: () => void
}

export interface RequestOptions {
  /** Keep 403 sign_in_required / license_required / owner_required local to the caller instead of redirecting globally. */
  suppressAuthCallbacks?: boolean
}

export class ApiClient {
  private readonly token: string
  private readonly fetcher: typeof fetch
  onBadToken?: () => void
  onSignInRequired?: () => void
  onLicenseRequired?: () => void
  onOwnerRequired?: () => void

  constructor(options: ApiClientOptions) {
    this.token = options.token
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
    this.onBadToken = options.onBadToken
    this.onSignInRequired = options.onSignInRequired
    this.onLicenseRequired = options.onLicenseRequired
    this.onOwnerRequired = options.onOwnerRequired
  }

  async request<T>(path: string, init: RequestInit = {}, options?: RequestOptions): Promise<T> {
    let response: Response
    try {
      const headers = new Headers(init.headers)
      if (this.token) {
        headers.set('Authorization', `Bearer ${this.token}`)
      }
      if (init.body !== undefined && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
      }

      response = await this.fetcher(`/api${path}`, {
        ...init,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        headers,
      })
    } catch (err) {
      if (init.signal?.aborted) throw err
      throw new ApiError(STRINGS.genericNetworkError, 0, 'network_error')
    }

    if (!response.ok) {
      let code: ApiErrorCode = ''
      let message = STRINGS.genericRequestFailed(response.status)
      let retryAfterSeconds: number | undefined

      try {
        const body = (await response.json()) as {
          error?: { code?: unknown; message?: unknown; retry_after_seconds?: unknown }
        }
        if (typeof body?.error?.code === 'string') {
          code = body.error.code
        }
        if (typeof body?.error?.message === 'string' && body.error.message.trim()) {
          message = body.error.message
        }
        if (
          typeof body?.error?.retry_after_seconds === 'number' &&
          Number.isFinite(body.error.retry_after_seconds)
        ) {
          retryAfterSeconds = body.error.retry_after_seconds
        }
      } catch {
        // Non-JSON upstream bodies are never rendered raw.
      }

      if (response.status === 401 || code === 'bad_token') {
        this.onBadToken?.()
      } else if (!options?.suppressAuthCallbacks) {
        if (response.status === 403 && code === 'sign_in_required') {
          this.onSignInRequired?.()
        } else if (response.status === 403 && code === 'license_required') {
          this.onLicenseRequired?.()
        } else if (response.status === 403 && code === 'owner_required') {
          this.onOwnerRequired?.()
        }
      }

      throw new ApiError(message, response.status, code, retryAfterSeconds)
    }

    try {
      return (await response.json()) as T
    } catch {
      throw new ApiError(STRINGS.genericInvalidJson, response.status, 'bad_response')
    }
  }

  getApp(signal?: AbortSignal): Promise<AppInfo> {
    return this.request<AppInfo>('/app', { signal })
  }

  getUpdate(signal?: AbortSignal): Promise<Update> {
    return this.request<Update>('/update', { signal })
  }

  update(action: UpdateAction, signal?: AbortSignal): Promise<Update> {
    return this.request<Update>(`/update/${action}`, { method: 'POST', body: '{}', signal })
  }

  getService(signal?: AbortSignal): Promise<ApiServiceStatus> {
    return this.request<ApiServiceStatus>('/service', { signal })
  }

  startService(port?: number, signal?: AbortSignal): Promise<ApiServiceStatus> {
    return this.request<ApiServiceStatus>('/service/start', {
      method: 'POST',
      body: JSON.stringify(port === undefined ? {} : { port }),
      signal,
    })
  }

  stopService(signal?: AbortSignal): Promise<ApiServiceStatus> {
    return this.request<ApiServiceStatus>('/service/stop', {
      method: 'POST',
      body: '{}',
      signal,
    })
  }

  openServiceDocs(signal?: AbortSignal): Promise<ApiServiceStatus> {
    return this.request<ApiServiceStatus>('/service/open', {
      method: 'POST',
      body: '{}',
      signal,
    })
  }

  setServiceConcurrency(concurrency: number, signal?: AbortSignal): Promise<ApiServiceStatus> {
    return this.request<ApiServiceStatus>('/service/concurrency', {
      method: 'POST',
      body: JSON.stringify({ concurrency }),
      signal,
    })
  }

  getOfficial(signal?: AbortSignal): Promise<OfficialApiResponse> {
    return this.request<OfficialApiResponse>('/official', { signal }, { suppressAuthCallbacks: true })
  }

  createOfficialKey(name: string, signal?: AbortSignal): Promise<CreateOfficialApiKeyResponse> {
    return this.request<CreateOfficialApiKeyResponse>(
      '/official/keys',
      {
        method: 'POST',
        body: JSON.stringify({ name }),
        signal,
      },
      { suppressAuthCallbacks: true },
    )
  }

  deleteOfficialKey(id: string, signal?: AbortSignal): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/official/keys/${encodeURIComponent(id)}/delete`,
      {
        method: 'POST',
        body: '{}',
        signal,
      },
      { suppressAuthCallbacks: true },
    )
  }

  openOfficialDocs(signal?: AbortSignal): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      '/official/open',
      {
        method: 'POST',
        body: '{}',
        signal,
      },
      { suppressAuthCallbacks: true },
    )
  }

  getLicense(signal?: AbortSignal): Promise<License> {
    return this.request<License>('/license', { signal })
  }

  activateLicense(key: string, signal?: AbortSignal): Promise<License> {
    return this.request<License>('/license/activate', {
      method: 'POST',
      body: JSON.stringify({ key }),
      signal,
    })
  }

  getAdminKeys(signal?: AbortSignal): Promise<AdminKeysResponse> {
    return this.request<AdminKeysResponse>('/admin/keys', { signal })
  }

  createAdminKey(body: CreateAdminKeyRequest, signal?: AbortSignal): Promise<CreateAdminKeyResponse> {
    return this.request<CreateAdminKeyResponse>('/admin/keys', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    })
  }

  updateAdminKey(id: string, body: AdminKeyActionRequest, signal?: AbortSignal): Promise<AdminKey> {
    return this.request<AdminKey>(`/admin/keys/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    })
  }

  removeAdminKeyDevice(id: string, deviceId: string, signal?: AbortSignal): Promise<AdminKey> {
    return this.request<AdminKey>(
      `/admin/keys/${encodeURIComponent(id)}/devices/${encodeURIComponent(deviceId)}/remove`,
      {
        method: 'POST',
        body: '{}',
        signal,
      },
    )
  }

  getAdminUsage(days: number, signal?: AbortSignal): Promise<AdminUsage> {
    return this.request<AdminUsage>(`/admin/usage?days=${encodeURIComponent(String(days))}`, {
      signal,
    })
  }

  getAccount(signal?: AbortSignal): Promise<Account> {
    return this.request<Account>('/account', { signal })
  }

  sendCode(body: SendCodeRequest): Promise<SendCodeResponse> {
    return this.request<SendCodeResponse>('/account/code', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  register(body: RegisterRequest): Promise<Account> {
    return this.request<Account>('/account/register', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  loginWithCode(body: LoginCodeRequest): Promise<Account> {
    return this.request<Account>('/account/login/code', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  loginWithPassword(body: LoginPasswordRequest): Promise<Account> {
    return this.request<Account>('/account/login/password', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  resetPassword(body: ResetPasswordRequest): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>('/account/password/reset', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updatePassword(body: UpdatePasswordRequest): Promise<Account> {
    return this.request<Account>('/account/password', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateAvatar(body: UpdateAvatarRequest): Promise<Account> {
    return this.request<Account>('/account/avatar', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  logout(): Promise<Account> {
    return this.request<Account>('/account/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
  }

  getLunarYear(year: number, signal?: AbortSignal): Promise<LunarYearResponse> {
    return this.request<LunarYearResponse>(`/calendar/lunar-year?year=${encodeURIComponent(String(year))}`, {
      signal,
    })
  }

  getNow(signal?: AbortSignal): Promise<CalendarNowResponse> {
    return this.request<CalendarNowResponse>('/calendar/now', { signal })
  }

  paipanSolar(input: SolarInput, signal?: AbortSignal): Promise<PaipanChart> {
    return this.request<PaipanChart>('/paipan/solar', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    })
  }

  paipanLunar(input: LunarInput, signal?: AbortSignal): Promise<PaipanChart> {
    return this.request<PaipanChart>('/paipan/lunar', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    })
  }

  paipanGanzhi(input: GanzhiInput, signal?: AbortSignal): Promise<PaipanChart> {
    return this.request<PaipanChart>('/paipan/ganzhi', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    })
  }
}
