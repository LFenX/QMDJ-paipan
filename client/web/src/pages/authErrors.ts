import type { ApiErrorCode } from '../api/types'

export type AccountErrorTarget = 'email' | 'code' | 'password' | 'current_password' | 'form'

export type VisibleAccountFields = Record<Exclude<AccountErrorTarget, 'form'>, boolean>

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

/* Fall back to the form-level alert whenever the mapped input is not rendered in the current view. */
export function resolveAccountErrorTarget(
  code: ApiErrorCode,
  visible: VisibleAccountFields,
): AccountErrorTarget {
  const mapped = mapAccountErrorTarget(code)
  if (mapped === 'form') return 'form'
  return visible[mapped] ? mapped : 'form'
}

export function isRetryableAccountError(code: ApiErrorCode): boolean {
  return code === 'mail_failed' || code === 'network_error' || code === 'storage_error'
}
