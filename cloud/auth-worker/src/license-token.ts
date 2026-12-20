import { RequestError } from './types.ts'

export const DAY = 86_400_000
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const codeFormat = new RegExp(`^QMDJ(?:-[${ALPHABET}]{5}){4}$`)
const encoder = new TextEncoder()

export function generateCode() {
  const bytes = new Uint8Array(32)
  const cutoff = 256 - 256 % ALPHABET.length
  let chars = ''
  while (chars.length < 20) {
    crypto.getRandomValues(bytes)
    for (const byte of bytes) {
      // 跳过末尾不足一组的数，保证每个字符的概率相同。
      if (byte < cutoff) chars += ALPHABET[byte % ALPHABET.length]
      if (chars.length === 20) break
    }
  }
  return 'QMDJ-' + chars.match(/.{5}/g)!.join('-')
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

async function signingMaterial(value?: string) {
  try {
    if (!value) throw new Error()
    const data = Uint8Array.from(atob(value), char => char.charCodeAt(0))
    const key = await crypto.subtle.importKey('pkcs8', data, 'Ed25519', false, ['sign'])
    return { key, data }
  } catch {
    throw new RequestError(503, 'network_error', '许可服务暂时不可用，请稍后再试')
  }
}

export async function signingKey(value?: string) {
  return (await signingMaterial(value)).key
}

export async function codeKey(value?: string) {
  // 必须先确认为有效签名密钥，避免误配置时用错误的机密保存新码。
  const { data } = await signingMaterial(value)
  const source = await crypto.subtle.importKey('raw', data, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode('qmdj license code v1') },
    source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export async function sealCode(key: CryptoKey, id: string, code: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(id) }, key, encoder.encode(code),
  )
  return 'v1.' + btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)))
}

export async function openCode(key: CryptoKey | null, id: string, value: unknown) {
  // 单条旧记录或损坏的密文不能影响其他记录，也不能把密文作为结果回传。
  if (!key || typeof value !== 'string' || !value.startsWith('v1.') || value.length > 128) return ''
  try {
    const data = Uint8Array.from(atob(value.slice(3)), char => char.charCodeAt(0))
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: data.subarray(0, 12), additionalData: encoder.encode(id) }, key, data.subarray(12),
    )
    const code = new TextDecoder().decode(plain)
    return codeFormat.test(code) ? code : ''
  } catch {
    return ''
  }
}

export async function issueLicense(
  key: CryptoKey, uid: string, dev: string, now: number, kid: string, label: string, exp: number, tail: string,
) {
  const ren = Math.min(now + 7 * DAY, exp || Infinity)
  const payload = { v: 1, kid, uid, dev, label, exp, ren, iat: now }
  const body = encode(encoder.encode(JSON.stringify(payload)))
  // Go 端先对第一段原文验签，再解码 JSON，避免两端重新序列化的差异。
  const signature = await crypto.subtle.sign('Ed25519', key, encoder.encode(body))
  return { state: 'active', token: body + '.' + encode(new Uint8Array(signature)), owner: kid === 'owner', tail }
}
