import type { Account, AppInfo, CodePurpose } from '../src/api/types.ts'

export interface MockResponse {
  status: number
  body: unknown
}

interface StoredUser {
  email: string
  password: string | null
}

interface IssuedCode {
  code: string
  purpose: CodePurpose
  sentAt: number
  expiresAt: number
}

export interface DevConfigPatch {
  signed_in?: boolean
  email?: string
  offline?: boolean
  account_service_configured?: boolean
  logout_storage_error?: boolean
  reset?: boolean
}

const DEFAULT_DEMO_EMAIL = 'demo@example.com'
const DEFAULT_DEMO_PASS = 'demo1234'
const DEFAULT_OTP_CODE = '123456'
const COOLDOWN_SECONDS = 60
const EXPIRES_SECONDS = 600
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function apiErr(status: number, code: string, message: string, retryAfterSeconds?: number): MockResponse {
  const error: Record<string, unknown> = { code, message }
  if (retryAfterSeconds !== undefined) {
    error.retry_after_seconds = retryAfterSeconds
  }
  return { status, body: { error } }
}

export class MockAccountService {
  private users = new Map<string, StoredUser>()
  private codes = new Map<string, IssuedCode>()
  private version = '0.2.0-dev'
  private accountServiceConfigured = true
  private signedInEmail: string | null = DEFAULT_DEMO_EMAIL
  private lastEmail = DEFAULT_DEMO_EMAIL
  private remember = true
  private offline = false
  private logoutStorageError = false

  constructor(options?: { signedIn?: boolean; configured?: boolean; offline?: boolean }) {
    this.reset(options)
  }

  reset(options?: { signedIn?: boolean; configured?: boolean; offline?: boolean }): void {
    this.users.clear()
    this.codes.clear()
    this.users.set(DEFAULT_DEMO_EMAIL, { email: DEFAULT_DEMO_EMAIL, password: DEFAULT_DEMO_PASS })
    this.users.set('nosave@example.com', { email: 'nosave@example.com', password: DEFAULT_DEMO_PASS })
    this.accountServiceConfigured = options?.configured ?? true
    this.offline = options?.offline ?? false
    this.logoutStorageError = false
    this.remember = true
    this.lastEmail = DEFAULT_DEMO_EMAIL
    this.signedInEmail = (options?.signedIn ?? true) ? DEFAULT_DEMO_EMAIL : null
  }

  applyDevConfig(patch: DevConfigPatch): { app: AppInfo; account: Account } {
    if (patch.reset) {
      this.reset()
    }
    if (typeof patch.account_service_configured === 'boolean') {
      this.accountServiceConfigured = patch.account_service_configured
    }
    if (typeof patch.offline === 'boolean') {
      this.offline = patch.offline
    }
    if (typeof patch.logout_storage_error === 'boolean') {
      this.logoutStorageError = patch.logout_storage_error
    }
    if (typeof patch.signed_in === 'boolean') {
      if (patch.signed_in) {
        const email = (patch.email || this.lastEmail || DEFAULT_DEMO_EMAIL).trim().toLowerCase()
        if (!this.users.has(email)) {
          this.users.set(email, { email, password: DEFAULT_DEMO_PASS })
        }
        this.signedInEmail = email
        this.lastEmail = email
      } else {
        this.signedInEmail = null
      }
    }
    return { app: this.getApp(), account: this.getAccount() }
  }

  getApp(): AppInfo {
    return {
      version: this.version,
      account_service_configured: this.accountServiceConfigured,
    }
  }

  getAccount(): Account {
    const user = this.signedInEmail ? this.users.get(this.signedInEmail) : undefined
    if (!user) {
      return {
        signed_in: false,
        email: '',
        has_password: false,
        remember: false,
        offline: false,
        last_email: this.lastEmail,
      }
    }
    return {
      signed_in: true,
      email: user.email,
      has_password: user.password !== null,
      remember: this.remember,
      offline: this.offline,
      last_email: this.lastEmail,
    }
  }

  isSignedIn(): boolean {
    return this.signedInEmail !== null
  }

  private checkServiceAndSpecialEmail(email: string): MockResponse | null {
    if (!this.accountServiceConfigured || email === 'unconfigured@example.com') {
      return apiErr(503, 'service_not_configured', '账号服务尚未配置')
    }
    if (email === 'ratelimit@example.com') {
      return apiErr(429, 'rate_limited', '请求过于频繁，请稍后再试', 45)
    }
    if (email === 'cooldown@example.com') {
      return apiErr(429, 'otp_cooldown', '验证码发送过于频繁，请稍后再试', 42)
    }
    if (email === 'mailfail@example.com') {
      return apiErr(502, 'mail_failed', '验证码邮件发送失败，请稍后重试')
    }
    if (email === 'offline@example.com') {
      return apiErr(502, 'network_error', '无法连接账号服务，请检查网络后重试')
    }
    return null
  }

  private normalizeEmail(raw: unknown): { email?: string; err?: MockResponse } {
    const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
    if (!email || !EMAIL_RE.test(email)) {
      return { err: apiErr(400, 'invalid_email', '请输入有效的邮箱地址') }
    }
    return { email }
  }

  private verifyCode(email: string, purpose: CodePurpose, rawCode: unknown): MockResponse | null {
    const code = typeof rawCode === 'string' ? rawCode.trim() : ''
    if (!/^\d{6}$/.test(code) || code === '000000') {
      return apiErr(400, 'invalid_code', '验证码不正确，请重新输入')
    }
    if (code === '999999') {
      return apiErr(400, 'code_expired', '验证码已过期，请重新获取')
    }
    const issued = this.codes.get(`${purpose}:${email}`)
    if (issued) {
      if (Date.now() > issued.expiresAt) {
        return apiErr(400, 'code_expired', '验证码已过期，请重新获取')
      }
      if (issued.code !== code) {
        return apiErr(400, 'invalid_code', '验证码不正确，请重新输入')
      }
      this.codes.delete(`${purpose}:${email}`)
      return null
    }
    if (code !== DEFAULT_OTP_CODE) {
      return apiErr(400, 'invalid_code', '验证码不正确，请重新输入')
    }
    return null
  }

  private validatePassword(raw: unknown): MockResponse | null {
    if (typeof raw !== 'string' || raw.length < 8 || raw.length > 128) {
      return apiErr(400, 'weak_password', '密码长度需在 8 到 128 个字符之间')
    }
    return null
  }

  sendCode(payload: Record<string, unknown>): MockResponse {
    const { email, err } = this.normalizeEmail(payload.email)
    if (err || !email) return err!
    const purpose = payload.purpose
    if (purpose !== 'register' && purpose !== 'login' && purpose !== 'reset') {
      return apiErr(400, 'bad_request', '验证码用途无效')
    }

    const special = this.checkServiceAndSpecialEmail(email)
    if (special) return special

    const exists = this.users.has(email)
    if (purpose === 'register' && exists) {
      return apiErr(409, 'account_exists', '该邮箱已注册，请直接登录')
    }
    if ((purpose === 'login' || purpose === 'reset') && !exists) {
      return apiErr(404, 'account_not_found', '该邮箱尚未注册，请先注册账号')
    }

    const key = `${purpose}:${email}`
    const prev = this.codes.get(key)
    const now = Date.now()
    if (prev) {
      const elapsed = Math.floor((now - prev.sentAt) / 1000)
      if (elapsed < COOLDOWN_SECONDS) {
        return apiErr(
          429,
          'otp_cooldown',
          `验证码已发送，请在 ${COOLDOWN_SECONDS - elapsed} 秒后重试`,
          COOLDOWN_SECONDS - elapsed,
        )
      }
    }

    this.codes.set(key, {
      code: DEFAULT_OTP_CODE,
      purpose,
      sentAt: now,
      expiresAt: now + EXPIRES_SECONDS * 1000,
    })

    return {
      status: 200,
      body: { cooldown_seconds: COOLDOWN_SECONDS, expires_in_seconds: EXPIRES_SECONDS },
    }
  }

  register(payload: Record<string, unknown>): MockResponse {
    const { email, err } = this.normalizeEmail(payload.email)
    if (err || !email) return err!

    const special = this.checkServiceAndSpecialEmail(email)
    if (special) return special

    if (this.users.has(email)) {
      return apiErr(409, 'account_exists', '该邮箱已注册，请直接登录')
    }

    const codeErr = this.verifyCode(email, 'register', payload.code)
    if (codeErr) return codeErr

    let password: string | null = null
    if (payload.password !== undefined && payload.password !== '') {
      const passErr = this.validatePassword(payload.password)
      if (passErr) return passErr
      password = payload.password as string
    }

    this.users.set(email, { email, password })
    this.signedInEmail = email
    this.lastEmail = email
    this.remember = email === 'nosave@example.com' ? false : payload.remember !== false
    this.offline = false
    return { status: 200, body: this.getAccount() }
  }

  loginWithCode(payload: Record<string, unknown>): MockResponse {
    const { email, err } = this.normalizeEmail(payload.email)
    if (err || !email) return err!

    const special = this.checkServiceAndSpecialEmail(email)
    if (special) return special

    if (!this.users.has(email)) {
      return apiErr(404, 'account_not_found', '该邮箱尚未注册，请先注册账号')
    }

    const codeErr = this.verifyCode(email, 'login', payload.code)
    if (codeErr) return codeErr

    this.signedInEmail = email
    this.lastEmail = email
    this.remember = email === 'nosave@example.com' ? false : payload.remember !== false
    this.offline = false
    return { status: 200, body: this.getAccount() }
  }

  loginWithPassword(payload: Record<string, unknown>): MockResponse {
    const { email, err } = this.normalizeEmail(payload.email)
    if (err || !email) return err!

    const special = this.checkServiceAndSpecialEmail(email)
    if (special) return special

    const user = this.users.get(email)
    if (!user) {
      return apiErr(404, 'account_not_found', '该邮箱尚未注册，请先注册账号')
    }
    if (typeof payload.password !== 'string' || !user.password || payload.password !== user.password) {
      return apiErr(400, 'invalid_credentials', '邮箱或密码不正确')
    }

    this.signedInEmail = email
    this.lastEmail = email
    this.remember = email === 'nosave@example.com' ? false : payload.remember !== false
    this.offline = false
    return { status: 200, body: this.getAccount() }
  }

  resetPassword(payload: Record<string, unknown>): MockResponse {
    const { email, err } = this.normalizeEmail(payload.email)
    if (err || !email) return err!

    const special = this.checkServiceAndSpecialEmail(email)
    if (special) return special

    const user = this.users.get(email)
    if (!user) {
      return apiErr(404, 'account_not_found', '该邮箱尚未注册，请先注册账号')
    }

    const codeErr = this.verifyCode(email, 'reset', payload.code)
    if (codeErr) return codeErr

    const passErr = this.validatePassword(payload.new_password)
    if (passErr) return passErr

    user.password = payload.new_password as string
    return { status: 200, body: { ok: true } }
  }

  updatePassword(payload: Record<string, unknown>): MockResponse {
    if (!this.signedInEmail) {
      return apiErr(403, 'sign_in_required', '请先登录账号')
    }
    if (!this.accountServiceConfigured) {
      return apiErr(503, 'service_not_configured', '账号服务尚未配置')
    }
    if (this.offline) {
      return apiErr(502, 'network_error', '当前处于离线状态，暂时无法修改密码')
    }

    const user = this.users.get(this.signedInEmail)!
    if (user.password !== null) {
      const current = typeof payload.current_password === 'string' ? payload.current_password : ''
      if (!current) {
        return apiErr(400, 'current_password_required', '请输入当前密码')
      }
      if (current !== user.password) {
        return apiErr(400, 'invalid_credentials', '当前密码不正确')
      }
    }

    const passErr = this.validatePassword(payload.new_password)
    if (passErr) return passErr

    user.password = payload.new_password as string
    return { status: 200, body: this.getAccount() }
  }

  logout(): MockResponse {
    if (this.logoutStorageError) {
      return apiErr(500, 'storage_error', '未能清除本机登录信息，请重试')
    }
    this.signedInEmail = null
    this.offline = false
    return { status: 200, body: this.getAccount() }
  }
}
