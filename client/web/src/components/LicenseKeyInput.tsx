/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useRef } from 'react'
import type { ClipboardEvent, KeyboardEvent } from 'react'
import { formatLicenseKey, isCompleteLicenseKey } from '../licenseFormat'
import { STRINGS } from '../strings'

export interface LicenseKeyInputProps {
  id: string
  value: string
  disabled?: boolean
  invalid?: boolean
  errorId?: string
  onChange: (next: string) => void
}

/*
 * Avoid rewriting the input value on every keystroke: older Android WebViews (e.g. WebView 69)
 * conflict with IME composition when JS mutates the controlled input value mid-typing and end
 * up inserting duplicate QMDJ- prefixes. Keep raw text during typing (styled uppercase via CSS)
 * and normalize only on paste, blur, or form submission outside IME composition.
 */
export function LicenseKeyInput({
  id,
  value,
  disabled = false,
  invalid = false,
  errorId,
  onChange,
}: LicenseKeyInputProps) {
  const composingRef = useRef(false)

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    if (composingRef.current) return
    const pasted = event.clipboardData?.getData('text') ?? ''
    if (!pasted) return

    const formattedPasted = formatLicenseKey(pasted)
    let next: string
    if (isCompleteLicenseKey(formattedPasted)) {
      next = formattedPasted
    } else {
      const start = event.currentTarget.selectionStart ?? value.length
      const end = event.currentTarget.selectionEnd ?? value.length
      next = formatLicenseKey(value.slice(0, start) + pasted + value.slice(end))
    }
    event.preventDefault()
    onChange(next)
  }

  const handleBlur = () => {
    if (composingRef.current) return
    if (!value.trim()) {
      if (value !== '') onChange('')
      return
    }
    const formatted = formatLicenseKey(value)
    if (formatted !== value) {
      onChange(formatted)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const isIme = composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229
    if (event.key === 'Enter' && isIme) {
      event.preventDefault()
    }
  }

  return (
    <input
      id={id}
      type="text"
      className={invalid ? 'qm-input qm-license-key-input is-invalid' : 'qm-input qm-license-key-input'}
      placeholder={STRINGS.licenseKeyPlaceholder}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="characters"
      spellCheck={false}
      value={value}
      disabled={disabled}
      aria-invalid={invalid ? 'true' : undefined}
      aria-describedby={invalid && errorId ? errorId : undefined}
      onCompositionStart={() => {
        composingRef.current = true
      }}
      onCompositionEnd={() => {
        composingRef.current = false
      }}
      onChange={(e) => {
        onChange(e.target.value)
      }}
      onPaste={handlePaste}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  )
}
