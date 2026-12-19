import type { Account, AppInfo, AppPlatform, CodePurpose } from '../src/api/types.ts'

export interface MockResponse {
  status: number
  body: unknown
}

interface StoredUser {
  email: string
  password: string | null
  avatar: string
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
  avatar?: string
  offline?: boolean
  platform?: AppPlatform
  account_service_configured?: boolean
  logout_storage_error?: boolean
  avatar_storage_error?: boolean
  reset?: boolean
}

const DEFAULT_DEMO_EMAIL = 'demo@example.com'
const DEFAULT_DEMO_PASS = 'demo1234'
const DEFAULT_OTP_CODE = '123456'
const COOLDOWN_SECONDS = 60
const EXPIRES_SECONDS = 600
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const MAX_AVATAR_LEN = 64 * 1024
const AVATAR_PRESET_SET = new Set<string>([
  ...Array.from({ length: 15 }, (_, i) => `fiora-${i}`),
  'huaji-1',
  'huaji-18',
  'huaji-33',
  'huaji-34',
  'huaji-36',
  ...['cat', 'bear', 'bunny', 'fox', 'panda', 'frog', 'chick', 'pig'].flatMap((species) =>
    Array.from({ length: 5 }, (_, i) => `lg-${species}-${i + 1}`),
  ),
  ...Array.from({ length: 40 }, (_, i) => `lorelei-${i + 1}`),
])

function checkMockAvatar(value: unknown): string | null {
  if (typeof value !== 'string') return '头像只能是内置头像，或 PNG、JPEG、GIF、WebP 图片'
  if (value.length > MAX_AVATAR_LEN) return '头像图片太大，请换一张小一点的图片'
  if (AVATAR_PRESET_SET.has(value)) return null
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value)
  if (!match) return '头像只能是内置头像，或 PNG、JPEG、GIF、WebP 图片'
  const [, mime, b64] = match
  const buf = Buffer.from(b64, 'base64')
  const validMagic =
    (mime === 'image/png' && buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    (mime === 'image/jpeg' && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (mime === 'image/gif' && buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'GIF8') ||
    (mime === 'image/webp' &&
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP')
  if (!validMagic) return '头像图片内容和格式对不上，请换一张图片'
  return null
}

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
  private platform: AppPlatform = 'windows'
  private accountServiceConfigured = true
  private signedInEmail: string | null = DEFAULT_DEMO_EMAIL
  private lastEmail = DEFAULT_DEMO_EMAIL
  private remember = true
  private offline = false
  private logoutStorageError = false
  private avatarStorageError = false

  constructor(options?: { signedIn?: boolean; configured?: boolean; offline?: boolean }) {
    this.reset(options)
  }

  reset(options?: { signedIn?: boolean; configured?: boolean; offline?: boolean }): void {
    this.users.clear()
    this.codes.clear()
    this.users.set(DEFAULT_DEMO_EMAIL, { email: DEFAULT_DEMO_EMAIL, password: DEFAULT_DEMO_PASS, avatar: '' })
    this.users.set('nosave@example.com', { email: 'nosave@example.com', password: DEFAULT_DEMO_PASS, avatar: '' })
    this.accountServiceConfigured = options?.configured ?? true
    this.platform = 'windows'
    this.offline = options?.offline ?? false
    this.logoutStorageError = false
    this.avatarStorageError = false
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
    if (patch.platform === 'windows' || patch.platform === 'android') {
      this.platform = patch.platform
    }
    if (typeof patch.logout_storage_error === 'boolean') {
      this.logoutStorageError = patch.logout_storage_error
    }
    if (typeof patch.avatar_storage_error === 'boolean') {
      this.avatarStorageError = patch.avatar_storage_error
    }
    if (typeof patch.signed_in === 'boolean') {
      if (patch.signed_in) {
        const email = (patch.email || this.lastEmail || DEFAULT_DEMO_EMAIL).trim().toLowerCase()
        if (!this.users.has(email)) {
          this.users.set(email, { email, password: DEFAULT_DEMO_PASS, avatar: '' })
        }
        this.signedInEmail = email
        this.lastEmail = email
      } else {
        this.signedInEmail = null
      }
    }
    if (typeof patch.avatar === 'string' && this.signedInEmail) {
      const user = this.users.get(this.signedInEmail)
      if (user) user.avatar = patch.avatar
    }
    return { app: this.getApp(), account: this.getAccount() }
  }

  getApp(): AppInfo {
    return {
      version: this.version,
      account_service_configured: this.accountServiceConfigured,
      platform: this.platform,
    }
  }

  getAccount(): Account {
    const user = this.signedInEmail ? this.users.get(this.signedInEmail) : undefined
    if (!user) {
      return {
        signed_in: false,
        email: '',
        avatar: '',
        has_password: false,
        remember: false,
        offline: false,
        last_email: this.lastEmail,
      }
    }
    return {
      signed_in: true,
      email: user.email,
      avatar: user.avatar,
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

    this.users.set(email, { email, password, avatar: '' })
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

  updateAvatar(payload: Record<string, unknown>): MockResponse {
    if (!this.signedInEmail) {
      return apiErr(403, 'sign_in_required', '请先登录账号')
    }
    const invalidMsg = checkMockAvatar(payload.avatar)
    if (invalidMsg) {
      return apiErr(400, 'invalid_avatar', invalidMsg)
    }
    if (this.avatarStorageError) {
      return apiErr(500, 'storage_error', '未能保存头像，请重试')
    }
    const user = this.users.get(this.signedInEmail)!
    user.avatar = payload.avatar as string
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
