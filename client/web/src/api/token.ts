const SESSION_TOKEN_KEY = 'qmdj-launch-token'

interface TokenLocation {
  pathname: string
  search: string
  hash: string
}

interface TokenHistory {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void
}

interface TokenStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

interface TokenWindow {
  location: TokenLocation
  history: TokenHistory
  sessionStorage?: TokenStorage
}

function extractHashToken(rawHash: string): { token: string | null; remainingHash: string } {
  const hash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash
  if (!hash) return { token: null, remainingHash: '' }

  const segments = hash.split('&')
  let token: string | null = null
  const kept: string[] = []

  for (const segment of segments) {
    const eqIndex = segment.indexOf('=')
    if (eqIndex > 0 && segment.slice(0, eqIndex) === 'token') {
      const value = segment.slice(eqIndex + 1)
      try {
        token = decodeURIComponent(value)
      } catch {
        token = value
      }
      continue
    }
    if (segment) kept.push(segment)
  }

  return {
    token,
    remainingHash: kept.length > 0 ? `#${kept.join('&')}` : '',
  }
}

/*
 * The desktop host injects #token=<launch-token> into the initial URL. Strip it from the
 * address bar immediately and keep it only in sessionStorage so refreshes keep working
 * without leaking the token into history, localStorage, or logs.
 */
export function consumeLaunchToken(win: TokenWindow | undefined = globalThis.window): string {
  if (!win) return ''

  const { token: hashToken, remainingHash } = extractHashToken(win.location.hash)
  if (hashToken !== null) {
    const cleanUrl = `${win.location.pathname}${win.location.search}${remainingHash}`
    win.history.replaceState(null, '', cleanUrl)
    if (hashToken) {
      try {
        win.sessionStorage?.setItem(SESSION_TOKEN_KEY, hashToken)
      } catch {
        // Keep the token in memory even if storage is unavailable in the host WebView.
      }
      return hashToken
    }
  }

  try {
    return win.sessionStorage?.getItem(SESSION_TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

export function getSessionTokenKey(): string {
  return SESSION_TOKEN_KEY
}
