/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { STRINGS } from '../strings'
import { Glyph } from './Glyph'

export interface FilterSelectOption {
  value: string
  label: string
  keywords?: readonly string[]
}

export interface FilterSelectProps {
  id: string
  label: string
  unit: string
  value: string
  options: readonly (string | FilterSelectOption)[]
  segmentClass?: string
  mobileArrows?: boolean
  placeholder?: string
  disabled?: boolean
  allowCustomValue?: boolean
  onChange: (value: string) => void
}

const OPEN_EVENT = 'qm:filter-select-open'
const POPUP_MAX_HEIGHT = 236
const POPUP_GAP = 6
const VIEWPORT_EDGE_PAD = 10
const OPTION_ROW_HEIGHT = 32
export const COMPACT_PAIPAN_MEDIA_QUERY =
  '(max-width: 559px), (max-height: 500px) and (orientation: landscape)'

export function useIsCompactPaipan(): boolean {
  const [compact, setCompact] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(COMPACT_PAIPAN_MEDIA_QUERY).matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(COMPACT_PAIPAN_MEDIA_QUERY)
    const update = () => setCompact(mq.matches)
    update()
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update)
      return () => mq.removeEventListener('change', update)
    }
    if (typeof mq.addListener === 'function') {
      mq.addListener(update)
      return () => mq.removeListener(update)
    }
    return undefined
  }, [])

  return compact
}

function normalizeOption(item: string | FilterSelectOption): FilterSelectOption {
  return typeof item === 'string' ? { value: item, label: item } : item
}

function isExactMatch(opt: FilterSelectOption, rawKeyword: string): boolean {
  const kw = rawKeyword.trim()
  if (!kw) return false
  if (opt.label === kw || opt.value === kw) return true
  if (opt.keywords?.includes(kw)) return true
  if (/^\d+$/.test(kw)) {
    const normalizedNum = String(Number(kw))
    if (opt.value === normalizedNum || opt.label === normalizedNum) return true
    if (opt.keywords?.includes(normalizedNum)) return true
  }
  return false
}

function matchesOption(opt: FilterSelectOption, rawKeyword: string): boolean {
  const kw = rawKeyword.trim()
  if (!kw) return true
  if (opt.label.includes(kw) || opt.value.includes(kw)) return true
  if (opt.keywords?.some((k) => k.includes(kw))) return true
  if (/^\d+$/.test(kw)) {
    const normalizedNum = String(Number(kw))
    if (opt.value.includes(normalizedNum) || opt.label.includes(normalizedNum)) return true
    if (opt.keywords?.some((k) => k.includes(normalizedNum))) return true
  }
  return false
}

function filterAndRank(options: readonly FilterSelectOption[], keyword: string): FilterSelectOption[] {
  const kw = keyword.trim()
  if (!kw) return [...options]
  const exact: FilterSelectOption[] = []
  const partial: FilterSelectOption[] = []
  for (const opt of options) {
    if (isExactMatch(opt, kw)) {
      exact.push(opt)
    } else if (matchesOption(opt, kw)) {
      partial.push(opt)
    }
  }
  return [...exact, ...partial]
}

/*
 * Searchable segment combobox shared across solar, lunar, and ganzhi modes.
 * Uses an invisible same-font sizer behind the input (avoiding field-sizing for old WebViews)
 * so the unit label hugs typed text tightly; renders anchored popovers on desktop and
 * touch-friendly bottom sheets on phones (never opening native OS pickers).
 */
export function FilterSelect({
  id,
  label,
  unit,
  value,
  options,
  segmentClass,
  mobileArrows = false,
  placeholder = STRINGS.paipanSelectPlaceholder,
  disabled = false,
  allowCustomValue = false,
  onChange,
}: FilterSelectProps) {
  const instanceId = useId()
  const listboxId = `${instanceId}-listbox`
  const isSheet = useIsCompactPaipan()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const valRef = useRef<HTMLSpanElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const lastEmittedRef = useRef(value)
  const shouldCenterScrollRef = useRef(false)
  const justFocusedRef = useRef(false)

  const normalized = useMemo(() => options.map(normalizeOption), [options])
  const selectedIndex = useMemo(
    () => normalized.findIndex((opt) => opt.value === value),
    [normalized, value],
  )
  const selectedOption = selectedIndex >= 0 ? normalized[selectedIndex] : null
  const displayLabel = selectedOption ? selectedOption.label : allowCustomValue ? value : ''

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(displayLabel)
  const [sheetQuery, setSheetQuery] = useState('')
  const [filtering, setFiltering] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [placement, setPlacement] = useState<'bottom' | 'top'>('bottom')
  const [popMaxHeight, setPopMaxHeight] = useState(POPUP_MAX_HEIGHT)

  // Sync displayed text whenever external value or loaded option labels change.
  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value
      setQuery(displayLabel)
      setFiltering(false)
    } else if (!filtering) {
      setQuery(displayLabel)
    }
  }, [displayLabel, filtering, value])

  const filtered = useMemo(() => {
    if (isSheet) {
      return sheetQuery.trim() ? filterAndRank(normalized, sheetQuery) : normalized
    }
    return filtering ? filterAndRank(normalized, query) : normalized
  }, [filtering, isSheet, normalized, query, sheetQuery])

  const emitChange = useCallback(
    (nextValue: string) => {
      if (nextValue === lastEmittedRef.current && nextValue === value) return
      lastEmittedRef.current = nextValue
      onChange(nextValue)
    },
    [onChange, value],
  )

  const finalizeStrictInput = useCallback(
    (text: string) => {
      if (allowCustomValue) return
      const exact = normalized.find((opt) => isExactMatch(opt, text))
      if (exact) {
        emitChange(exact.value)
        setQuery(exact.label)
      } else {
        setQuery(displayLabel)
      }
      setFiltering(false)
    },
    [allowCustomValue, displayLabel, emitChange, normalized],
  )

  const closePopup = useCallback(
    (commitPending = true) => {
      if (!isSheet) {
        if (commitPending && filtering) {
          finalizeStrictInput(query)
        } else {
          setFiltering(false)
          if (!allowCustomValue) setQuery(displayLabel)
        }
      } else {
        setSheetQuery('')
      }
      setOpen(false)
    },
    [allowCustomValue, displayLabel, filtering, finalizeStrictInput, isSheet, query],
  )

  const openPopup = useCallback(() => {
    if (disabled) return
    window.dispatchEvent(new CustomEvent<string>(OPEN_EVENT, { detail: instanceId }))
    if (!open) {
      shouldCenterScrollRef.current = true
      setSheetQuery('')
      setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    }
    setOpen(true)
  }, [disabled, instanceId, open, selectedIndex])

  // Close immediately when any sibling FilterSelect opens so at most one popup is visible.
  useEffect(() => {
    if (!open) return
    const onSiblingOpen = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      if (detail !== instanceId) {
        closePopup(true)
      }
    }
    window.addEventListener(OPEN_EVENT, onSiblingOpen)
    return () => window.removeEventListener(OPEN_EVENT, onSiblingOpen)
  }, [closePopup, instanceId, open])

  // Close desktop popover on outside click; close mobile sheet on Escape key.
  useEffect(() => {
    if (!open) return
    if (isSheet) {
      const onKey = (event: globalThis.KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          closePopup(false)
          inputRef.current?.focus()
        }
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }
    const onOutside = (event: MouseEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        closePopup(true)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [closePopup, isSheet, open])

  // Sync highlighted option when opening or filtering.
  useEffect(() => {
    if (!open) return
    if ((!isSheet && filtering) || (isSheet && sheetQuery.trim() !== '')) {
      setActiveIndex(0)
      return
    }
    const idx = filtered.findIndex((opt) => opt.value === value)
    setActiveIndex(idx >= 0 ? idx : 0)
  }, [filtering, filtered, isSheet, open, sheetQuery, value])

  // Decide downward vs upward popover placement on desktop based on viewport space.
  useLayoutEffect(() => {
    if (!open || isSheet) return
    const measure = () => {
      const anchor = valRef.current ?? rootRef.current
      if (!anchor) return
      const rect = anchor.getBoundingClientRect()
      if (rect.height === 0 && rect.top === 0 && rect.bottom === 0) {
        setPlacement('bottom')
        setPopMaxHeight(POPUP_MAX_HEIGHT)
        return
      }
      const estimatedHeight = Math.min(
        POPUP_MAX_HEIGHT,
        Math.max(1, filtered.length) * OPTION_ROW_HEIGHT + 12,
      )
      const spaceBelow = window.innerHeight - rect.bottom - POPUP_GAP - VIEWPORT_EDGE_PAD
      const spaceAbove = rect.top - POPUP_GAP - VIEWPORT_EDGE_PAD
      if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
        setPlacement('top')
        setPopMaxHeight(Math.max(120, Math.min(POPUP_MAX_HEIGHT, Math.floor(spaceAbove))))
      } else {
        setPlacement('bottom')
        setPopMaxHeight(Math.max(120, Math.min(POPUP_MAX_HEIGHT, Math.floor(spaceBelow))))
      }
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [filtered.length, isSheet, open])

  // Scroll the selected/active option inside the list without scrolling the page.
  useLayoutEffect(() => {
    if (!open || !listRef.current) return
    const listEl = listRef.current
    const activeEl = listEl.children[activeIndex]
    if (!(activeEl instanceof HTMLElement)) return
    const elTop = activeEl.offsetTop
    const elHeight = activeEl.offsetHeight
    if (shouldCenterScrollRef.current) {
      shouldCenterScrollRef.current = false
      listEl.scrollTop = Math.max(0, elTop - (listEl.clientHeight - elHeight) / 2)
      return
    }
    if (elTop < listEl.scrollTop) {
      listEl.scrollTop = Math.max(0, elTop - 5)
    } else if (elTop + elHeight > listEl.scrollTop + listEl.clientHeight) {
      listEl.scrollTop = elTop + elHeight - listEl.clientHeight + 5
    }
  }, [activeIndex, open])

  const commitOption = (opt: FilterSelectOption) => {
    lastEmittedRef.current = opt.value
    onChange(opt.value)
    setQuery(opt.label)
    setSheetQuery('')
    setFiltering(false)
    setOpen(false)
  }

  const canStepPrev = !disabled && normalized.length > 0 && selectedIndex > 0
  const canStepNext =
    !disabled &&
    normalized.length > 0 &&
    (selectedIndex === -1 || selectedIndex < normalized.length - 1)

  const handleStep = (delta: -1 | 1) => {
    if (disabled || normalized.length === 0) return
    const targetIdx =
      selectedIndex === -1 ? (delta > 0 ? 0 : -1) : selectedIndex + delta
    if (targetIdx < 0 || targetIdx >= normalized.length) return
    commitOption(normalized[targetIdx])
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return
    if (isSheet) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
        event.preventDefault()
        openPopup()
      }
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        openPopup()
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
        openPopup()
        return
      }
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length)
      }
      return
    }
    if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (filtered.length > 0) {
        commitOption(filtered[Math.min(activeIndex, filtered.length - 1)])
      } else {
        closePopup(true)
      }
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setQuery(displayLabel)
      setFiltering(false)
      setOpen(false)
    }
  }

  const handleSegmentBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (isSheet) return
    const nextFocused = event.relatedTarget
    if (nextFocused instanceof Node && rootRef.current?.contains(nextFocused)) {
      return
    }
    closePopup(true)
  }

  const handleSegmentMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (disabled || isSheet) return
    const target = event.target instanceof Element ? event.target : null
    if (!target || target.closest('.qm-seg-steps') || target.closest('.qm-combo-pop')) {
      return
    }
    if (target !== inputRef.current) {
      event.preventDefault()
      inputRef.current?.focus()
      justFocusedRef.current = false
      openPopup()
    }
  }

  const handleSegmentClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (disabled || !isSheet) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('.qm-combo-pop') || target?.closest('.qm-sheet-backdrop')) return
    openPopup()
  }

  const activeOptionId =
    open && filtered.length > 0 ? `${listboxId}-opt-${Math.min(activeIndex, filtered.length - 1)}` : undefined
  const showSheetSearch = normalized.length > 12 || allowCustomValue
  const isEmpty = !query
  const segClasses = [
    'qm-seg',
    segmentClass || '',
    open ? 'is-open' : '',
    isEmpty ? 'is-empty' : '',
    disabled ? 'is-disabled' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const segmentEl = (
    <div
      ref={rootRef}
      className={segClasses}
      onMouseDown={handleSegmentMouseDown}
      onClick={handleSegmentClick}
      onBlur={handleSegmentBlur}
    >
      <span ref={valRef} className="qm-seg-val">
        <span className="qm-seg-sizer" aria-hidden="true">
          {query || placeholder}
        </span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          className="qm-field-input"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          readOnly={isSheet}
          placeholder={placeholder}
          value={query}
          disabled={disabled}
          onFocus={(e) => {
            if (isSheet) return
            openPopup()
            justFocusedRef.current = true
            e.currentTarget.select()
          }}
          onMouseUp={(e) => {
            if (!isSheet && justFocusedRef.current) {
              justFocusedRef.current = false
              e.preventDefault()
            }
          }}
          onClick={(e) => {
            e.stopPropagation()
            openPopup()
          }}
          onChange={(e) => {
            if (isSheet) return
            const next = e.target.value
            setQuery(next)
            setFiltering(true)
            openPopup()
            if (allowCustomValue) {
              lastEmittedRef.current = next
              onChange(next)
            } else {
              const matches = filterAndRank(normalized, next)
              if (matches.length === 1 && isExactMatch(matches[0], next)) {
                emitChange(matches[0].value)
              }
            }
          }}
          onKeyDown={handleKeyDown}
        />
      </span>

      <label className="qm-field-unit" htmlFor={id}>
        {unit}
      </label>

      {!isSheet && (
        <span className="qm-seg-steps">
          <button
            type="button"
            className="qm-seg-step is-up"
            tabIndex={-1}
            disabled={!canStepNext}
            aria-label={STRINGS.paipanStepNext(label)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation()
              handleStep(1)
            }}
          >
            <svg
              width={9}
              height={6}
              viewBox="0 0 9 6"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M1.2 4.6 4.5 1.4l3.3 3.2" />
            </svg>
          </button>
          <button
            type="button"
            className="qm-seg-step is-down"
            tabIndex={-1}
            disabled={!canStepPrev}
            aria-label={STRINGS.paipanStepPrev(label)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation()
              handleStep(-1)
            }}
          >
            <svg
              width={9}
              height={6}
              viewBox="0 0 9 6"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M1.2 1.4l3.3 3.2 3.3-3.2" />
            </svg>
          </button>
        </span>
      )}

      {open && !isSheet && (
        <ul
          id={listboxId}
          ref={listRef}
          role="listbox"
          aria-label={label}
          data-placement={placement}
          data-presentation="popover"
          style={{ maxHeight: `${popMaxHeight}px` }}
          className={placement === 'top' ? 'qm-combo-pop is-above' : 'qm-combo-pop'}
        >
          {filtered.length === 0 ? (
            <li className="qm-combo-empty" role="presentation">
              {STRINGS.paipanNoMatch}
            </li>
          ) : (
            filtered.map((opt, idx) => (
              <li
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={opt.value === value}
                data-active={idx === activeIndex ? 'true' : undefined}
                className="qm-combo-opt"
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  commitOption(opt)
                }}
              >
                {opt.label}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )

  const sheetPortal =
    open && isSheet
      ? createPortal(
          <div
            className="qm-sheet-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                closePopup(false)
              }
            }}
          >
            <div
              className="qm-sheet"
              role="dialog"
              aria-modal="true"
              aria-label={STRINGS.paipanSheetTitle(label)}
            >
              <div className="qm-sheet-handle" aria-hidden="true" />
              <div className="qm-sheet-head">
                <strong>{STRINGS.paipanSheetTitle(label)}</strong>
                <button
                  type="button"
                  className="qm-btn ghost icon qm-sheet-close"
                  aria-label={STRINGS.avatarDialogClose}
                  onClick={() => closePopup(false)}
                >
                  <Glyph name="close" size={16} />
                </button>
              </div>

              {showSheetSearch && (
                <div className="qm-sheet-search">
                  <input
                    type="search"
                    className="qm-input"
                    aria-label={STRINGS.paipanSheetSearchPlaceholder(label)}
                    placeholder={STRINGS.paipanSheetSearchPlaceholder(label)}
                    value={sheetQuery}
                    onChange={(e) => setSheetQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        if (filtered.length > 0) {
                          commitOption(filtered[0])
                        } else if (allowCustomValue && sheetQuery.trim()) {
                          commitOption({ value: sheetQuery.trim(), label: sheetQuery.trim() })
                        }
                      }
                    }}
                  />
                </div>
              )}

              <ul
                id={listboxId}
                ref={listRef}
                role="listbox"
                aria-label={label}
                data-presentation="sheet"
                className="qm-sheet-list"
              >
                {filtered.length === 0 ? (
                  <li className="qm-combo-empty" role="presentation">
                    {STRINGS.paipanNoMatch}
                  </li>
                ) : (
                  filtered.map((opt, idx) => (
                    <li
                      key={opt.value}
                      id={`${listboxId}-opt-${idx}`}
                      role="option"
                      aria-selected={opt.value === value}
                      className="qm-sheet-opt"
                      onClick={() => commitOption(opt)}
                    >
                      <span>{opt.label}</span>
                      {opt.value === value && (
                        <Glyph name="check" size={16} className="qm-sheet-check" />
                      )}
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>,
          document.body,
        )
      : null

  if (isSheet && mobileArrows) {
    return (
      <>
        <button
          type="button"
          className="qm-seg-arr is-prev"
          tabIndex={-1}
          disabled={!canStepPrev}
          aria-label={STRINGS.paipanStepPrev(label)}
          onClick={() => handleStep(-1)}
        >
          <svg
            width={8}
            height={12}
            viewBox="0 0 8 12"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6.2 1.5 1.8 6l4.4 4.5" />
          </svg>
        </button>
        {segmentEl}
        <button
          type="button"
          className="qm-seg-arr is-next"
          tabIndex={-1}
          disabled={!canStepNext}
          aria-label={STRINGS.paipanStepNext(label)}
          onClick={() => handleStep(1)}
        >
          <svg
            width={8}
            height={12}
            viewBox="0 0 8 12"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M1.8 1.5 6.2 6l-4.4 4.5" />
          </svg>
        </button>
        {sheetPortal}
      </>
    )
  }

  return (
    <>
      {segmentEl}
      {sheetPortal}
    </>
  )
}
