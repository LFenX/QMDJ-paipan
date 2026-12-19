import type { ApiErrorCode } from '../api/types'

export type AccountErrorTarget = 'email' | 'code' | 'password' | 'current_password' | 'form'

export function mapAccountErrorTarget(code: ApiErrorCode): AccountErrorTarget {
  switch (code) {
    case 'invalid_email':
      return 'email'
    case 'invalid_code':
    case 'code_expired':
      return 'code'
    case 'weak_password':
    case 'invalid_credentials':
      return 'password'
    case 'current_password_required':
      return 'current_password'
    default:
      return 'form'
  }
}

export function isRetryableAccountError(code: ApiErrorCode): boolean {
  return code === 'mail_failed' || code === 'network_error' || code === 'storage_error'
}
