/* Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor */

import { useEffect, useState } from 'react'
import { pad2 } from '../paipan/constants'
import { STRINGS } from '../strings'

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

export function formatBeijingClockParts(nowMs: number): { date: string; time: string } {
  const d = new Date(nowMs + BEIJING_OFFSET_MS)
  return {
    date: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`,
  }
}

export function formatBeijingClock(nowMs: number): string {
  const { date, time } = formatBeijingClockParts(nowMs)
  return `${date} ${time}`
}

/* Isolated 1-second Beijing-time ticker so ticking never re-renders TopBar or PaipanPage. */
export function BeijingClock() {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const { date, time } = formatBeijingClockParts(nowMs)
  return (
    <span className="qm-clock" aria-label={STRINGS.paipanClockAria}>
      <small>{STRINGS.paipanClockLabel}</small>
      <time dateTime={`${date}T${time}+08:00`}>
        <i>{date} </i>
        {time}
      </time>
    </span>
  )
}
