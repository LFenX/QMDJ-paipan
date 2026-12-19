export interface Env {
  DB: D1Database
  DEV_MODE?: string
  OWNER_EMAIL?: string
  LICENSE_SIGNING_KEY?: string
  MAIL_FROM?: string
  RESEND_API_KEY?: string
}

export type Purpose = 'register' | 'login' | 'reset'

export interface User {
  id: string
  email: string
  password_hash: string | null
  password_salt: string | null
}

export type Input = Record<string, unknown>

export class RequestError extends Error {
  status: number
  code: string
  retry?: number

  constructor(status: number, code: string, message: string, retry?: number) {
    super(message)
    this.status = status
    this.code = code
    this.retry = retry
  }
}
