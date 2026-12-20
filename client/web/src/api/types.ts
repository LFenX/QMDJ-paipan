export type UpdateAction = 'check' | 'download' | 'cancel' | 'apply' | 'notes'
export type Update = {
  state: 'dev' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'applying' | 'error'
  during: '' | 'check' | 'download' | 'apply'
  message: string
  current: string
  version: string
  size: number
  done: number
  checked_at?: number
}

export interface ApiServiceStatus {
  running: boolean
  port: number
  url: string
  requests: number
  error: string
  concurrency?: number
  cores?: number
}

export interface OfficialApiKey {
  id: string
  name: string
  tail: string
  created_at: number
  last_used: number
  calls: number
}

export interface OfficialApiResponse {
  url: string
  keys: OfficialApiKey[]
}

export interface CreateOfficialApiKeyResponse {
  key: string
  record: OfficialApiKey
}

export type LicenseState = 'off' | 'active' | 'missing' | 'expired' | 'revoked' | 'stale'

export interface LicenseUsageSummary {
  today_seconds: number
  total_seconds: number
}

export interface License {
  state: LicenseState
  owner: boolean
  label: string
  expires_at: number
  tail: string
  problem: string
  usage: LicenseUsageSummary
}

export type AdminKeyState = 'unused' | 'active' | 'expired' | 'revoked'

export interface AdminDevice {
  id: string
  name: string
  os: string
  version: string
  first_seen: number
  last_seen: number
}

export interface AdminKey {
  id: string
  code?: string
  tail: string
  label: string
  state: AdminKeyState
  days: number
  max_devices: number
  email: string
  created_at: number
  activated_at: number
  expires_at: number
  revoked_at: number
  devices: AdminDevice[]
}

export interface AdminKeysResponse {
  keys: AdminKey[]
}

export interface CreateAdminKeyRequest {
  label: string
  days: number
  max_devices: number
}

export interface CreateAdminKeyResponse {
  key: string
  record: AdminKey
}

export type AdminKeyActionRequest =
  | { action: 'revoke' }
  | { action: 'restore' }
  | { action: 'extend'; days: number }

export interface AdminUsageTotals {
  users: number
  active_users: number
  seconds: number
  charts: number
  api_calls: number
}

export interface AdminUsageDay {
  day: string
  users: number
  seconds: number
  charts: number
  api_calls: number
}

export interface AdminUsageUser {
  email: string
  key_id: string
  label: string
  owner?: boolean
  first_seen: number
  last_seen: number
  active_days: number
  seconds: number
  total_seconds: number
  charts: number
  api_calls: number
  devices: number
}

export interface AdminUsage {
  from: string
  to: string
  total: AdminUsageTotals
  days: AdminUsageDay[]
  users: AdminUsageUser[]
}

export type ApiErrorCode =
  | 'bad_token'
  | 'sign_in_required'
  | 'license_required'
  | 'invalid_key'
  | 'key_expired'
  | 'key_revoked'
  | 'key_bound'
  | 'key_device_limit'
  | 'owner_required'
  | 'account_not_found'
  | 'account_exists'
  | 'invalid_email'
  | 'invalid_code'
  | 'code_expired'
  | 'weak_password'
  | 'invalid_credentials'
  | 'current_password_required'
  | 'otp_cooldown'
  | 'rate_limited'
  | 'mail_failed'
  | 'network_error'
  | 'invalid_avatar'
  | 'storage_error'
  | 'port_in_use'
  | 'invalid_port'
  | 'invalid_concurrency'
  | 'open_failed'
  | 'api_key_limit'
  | 'invalid_name'
  | 'auth_unavailable'
  | 'busy'
  | 'service_not_configured'
  | 'invalid_date'
  | 'out_of_range'
  | 'not_leap_month'
  | 'invalid_ganzhi'
  | 'invalid_jieqi'
  | 'bad_request'
  | 'not_found'
  | (string & {})

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode
    message: string
    retry_after_seconds?: number
  }
}

export type AppPlatform = 'windows' | 'android'

export interface AppInfo {
  version: string
  account_service_configured: boolean
  platform?: AppPlatform
}

export function resolvePlatform(platform?: string | null): AppPlatform {
  return platform === 'android' ? 'android' : 'windows'
}

export interface Account {
  signed_in: boolean
  email: string
  avatar?: string
  has_password: boolean
  remember: boolean
  offline: boolean
  last_email: string
}

export type CodePurpose = 'register' | 'login' | 'reset'

export interface SendCodeRequest {
  email: string
  purpose: CodePurpose
}

export interface SendCodeResponse {
  cooldown_seconds: number
  expires_in_seconds: number
}

export interface RegisterRequest {
  email: string
  code: string
  remember: boolean
  password?: string
}

export interface LoginCodeRequest {
  email: string
  code: string
  remember: boolean
}

export interface LoginPasswordRequest {
  email: string
  password: string
  remember: boolean
}

export interface ResetPasswordRequest {
  email: string
  code: string
  new_password: string
}

export interface UpdatePasswordRequest {
  new_password: string
  current_password?: string
}

export interface UpdateAvatarRequest {
  avatar: string
}

export interface LunarMonthOption {
  month: number
  is_leap_month: boolean
  name: string
  days: number
}

export interface LunarYearResponse {
  year: number
  leap_month: number
  months: LunarMonthOption[]
}

export interface SolarInput {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

export interface LunarInput {
  year: number
  month: number
  day: number
  is_leap_month: boolean
  hour: number
  minute: number
}

export interface GanzhiInput {
  year: string
  month: string
  day: string
  hour: string
  jieqi: string
}

export interface CalendarNowResponse {
  solar: SolarInput
  lunar: LunarInput
  ganzhi?: GanzhiInput
}

export interface LunarInfo {
  year: number
  month: number
  day: number
  is_leap_month: boolean
  text: string
  zodiac: string
}

export interface Pillars {
  year: string
  month: string
  day: string
  hour: string
}

export interface Palace {
  number: number
  palace: string
  row: number
  col: number
  god: string
  door: string
  is_zhishi: boolean
  star: string
  earth: string[]
  heaven: string[]
}

export interface PaipanChart {
  board_key: string
  header: string
  pillars: Pillars
  jieqi: string
  dun: string
  yuan: string
  ju: {
    number: number
    palace: string
  }
  xunshou: string
  zhifu: {
    star: string
    palace: string
  }
  zhishi: {
    door: string
    palace: string
  }
  solar: SolarInput | null
  lunar: LunarInfo | null
  palaces: Palace[]
}
