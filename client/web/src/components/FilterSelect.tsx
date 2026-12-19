/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent } from 'react'
import { STRINGS } from '../strings'

export interface FilterSelectProps {
  id: string
  label: string
  value: string
  options: readonly string[]
  placeholder?: string
  disabled?: boolean
  onChange: (value: string) => void
}

/*
 * Keyboard-accessible searchable combobox for 60 Jiazi and 24 solar terms.
 * Typing filters options immediately while preserving free input so server-side
 * validation still surfaces clear feedback if an unrecognized value is submitted.
 */
export function FilterSelect({
  id,
  label,
  value,
  options,
  placeholder,
  disabled = false,
  onChange,
}: FilterSelectProps) {
  const listboxId = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const lastEmittedRef = useRef(value)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(value)
  const [filtering, setFiltering] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value
      setQuery(value)
      setFiltering(false)
    }
  }, [value])

  const filtered = useMemo(() => {
    const keyword = filtering ? query.trim() : ''
    if (!keyword) return options
    return options.filter((opt) => opt.includes(keyword))
  }, [filtering, options, query])

  useEffect(() => {
    if (!open) return
    const selectedIdx = filtered.indexOf(value)
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0)
  }, [open, filtered, value])

  useEffect(() => {
    if (!open) return
    const onOutside = (event: MouseEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        setOpen(false)
        setFiltering(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [open])

  useEffect(() => {
    if (!open || !listRef.current) return
    const activeEl = listRef.current.children[activeIndex]
    if (activeEl instanceof HTMLElement && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  }, [open, activeIndex])

  const commit = (next: string) => {
    lastEmittedRef.current = next
    onChange(next)
    setQuery(next)
    setFiltering(false)
    setOpen(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length)
      }
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length)
      }
      return
    }
    if (event.key === 'Enter' && open && filtered.length > 0) {
      event.preventDefault()
      commit(filtered[Math.min(activeIndex, filtered.length - 1)])
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      setFiltering(false)
      setQuery(value)
    }
  }

  const activeOptionId = open && filtered.length > 0 ? `${listboxId}-opt-${activeIndex}` : undefined

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextFocused = event.relatedTarget
    if (nextFocused instanceof Node && rootRef.current?.contains(nextFocused)) {
      return
    }
    setOpen(false)
    setFiltering(false)
  }

  return (
    <div ref={rootRef} className="qm-combo" onBlur={handleBlur}>
      <input
        id={id}
        type="text"
        role="combobox"
        className="qm-input qm-combo-input"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        autoComplete="off"
        placeholder={placeholder}
        value={query}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          const next = e.target.value
          lastEmittedRef.current = next
          setQuery(next)
          setFiltering(true)
          setOpen(true)
          onChange(next)
        }}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="qm-combo-toggle"
        tabIndex={-1}
        aria-label={STRINGS.paipanToggleOptions(label)}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg viewBox="0 0 20 20" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={1.8}>
          <path
            d={open ? 'M5.5 12.5L10 8l4.5 4.5' : 'M5.5 8l4.5 4.5L14.5 8'}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <ul id={listboxId} ref={listRef} role="listbox" aria-label={label} className="qm-combo-pop">
          {filtered.length === 0 ? (
            <li className="qm-combo-empty" role="presentation">
              {STRINGS.paipanNoMatch}
            </li>
          ) : (
            filtered.map((opt, idx) => (
              <li
                key={opt}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={opt === value}
                data-active={idx === activeIndex ? 'true' : undefined}
                className="qm-combo-opt"
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  commit(opt)
                }}
              >
                {opt}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}
