import { useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent, MouseEvent } from 'react'

const length = 6

function digits(text: string) {
  return text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, '')
}

interface CodeInputProps {
  value: string
  onChange: (code: string) => void
  disabled: boolean
  invalid: boolean
}

export function CodeInput({ value, onChange, disabled, invalid }: CodeInputProps) {
  const input = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState({ start: value.length, end: value.length })
  const [draft, setDraft] = useState<string | null>(null)
  const display = draft === null ? value : digits(draft).slice(0, length)

  // React 回写规整后的值时，浏览器可能把插入点移到末尾。
  useLayoutEffect(() => {
    if (draft === null && input.current === document.activeElement) {
      input.current?.setSelectionRange(selection.start, selection.end)
    }
  }, [selection, draft])

  function move(position: number) {
    setSelection({ start: position, end: position })
  }

  function update(field: HTMLInputElement) {
    const raw = field.value
    const pos = digits(raw.slice(0, field.selectionStart ?? raw.length)).length
    let next = digits(raw)
    // 输入法可能一次提交多位，只覆盖相应位置，避免未编辑的后半段错位。
    const inserted = next.length - value.length
    if (inserted > 0 && pos >= inserted && pos < next.length) {
      next = next.slice(0, pos) + next.slice(pos + inserted)
    }
    onChange(next.slice(0, length))
    move(Math.min(pos, length))
  }

  function paste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    const text = digits(event.clipboardData.getData('text/plain')).slice(0, length)
    if (!text) return
    const field = event.currentTarget
    const start = text.length === length ? 0 : (field.selectionStart ?? 0)
    const end = Math.max(field.selectionEnd ?? 0, start + text.length)
    setDraft(null)
    onChange((value.slice(0, start) + text + value.slice(end)).slice(0, length))
    move(Math.min(length, start + text.length))
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (
      draft !== null ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey
    )
      return
    const { selectionStart: start, selectionEnd: end } = event.currentTarget
    if (start === null || end === null) return
    switch (event.key) {
      case 'Home':
        move(0)
        break
      case 'End':
        move(value.length)
        break
      case 'ArrowLeft':
        move(start === end ? Math.max(0, start - 1) : start)
        break
      case 'ArrowRight':
        move(start === end ? Math.min(value.length, end + 1) : end)
        break
      default:
        return
    }
    event.preventDefault()
  }

  function pick(event: MouseEvent<HTMLInputElement>) {
    if (draft !== null || (!event.detail && !event.clientX)) return
    const cells = event.currentTarget.parentElement!.querySelectorAll('.qm-code-cell')
    // 透明输入框的字宽和显示格不一致，按实际格子中心确定点击位置。
    let nearest = value.length
    let distance = Infinity
    cells.forEach((cell, index) => {
      const { left, width } = cell.getBoundingClientRect()
      const delta = Math.abs(event.clientX - left - width / 2)
      if (width && delta < distance) {
        nearest = index
        distance = delta
      }
    })
    move(Math.min(value.length, nearest))
  }

  return (
    <div className="qm-code">
      <input
        ref={input}
        id="qm-auth-code"
        className="qm-code-control"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        value={draft ?? value}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'qm-auth-code-err' : undefined}
        disabled={disabled}
        onFocus={() => move(value.length)}
        onClick={pick}
        onKeyDown={navigate}
        onPaste={paste}
        onSelect={({ currentTarget }) => {
          if (draft !== null) return
          const start = currentTarget.selectionStart ?? 0
          const end = currentTarget.selectionEnd ?? start
          if (start !== selection.start || end !== selection.end) setSelection({ start, end })
        }}
        onCompositionStart={(event) => setDraft(event.currentTarget.value)}
        onCompositionEnd={(event) => {
          setDraft(null)
          update(event.currentTarget)
        }}
        onChange={(event) => {
          // 输入法合成中必须保留原始文本，结束时再统一转换，避免重复提交同一位。
          if (draft !== null || (event.nativeEvent as InputEvent).isComposing)
            setDraft(event.currentTarget.value)
          else update(event.currentTarget)
        }}
      />
      {Array.from({ length }, (_, i) => (
        <span
          key={i}
          className="qm-code-cell"
          aria-hidden="true"
          data-filled={!!display[i]}
          data-active={i === Math.min(draft === null ? selection.start : display.length, length - 1)}
          data-selected={i >= selection.start && i < selection.end}
          data-end={selection.start === length}
        >
          {display[i] && <span key={display[i]}>{display[i]}</span>}
        </span>
      ))}
    </div>
  )
}
