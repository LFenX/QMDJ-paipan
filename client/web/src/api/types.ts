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
}

export type ApiErrorCode =
  | 'bad_token'
  | 'sign_in_required'
  | 'license_required'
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
  | 'open_failed'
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

export interface AppInfo {
  version: string
  account_service_configured: boolean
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
