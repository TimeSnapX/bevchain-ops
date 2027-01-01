import type { FatigueBreak } from './types'
import { HOUR, MINUTE, brisbaneDateTimeToMs } from './time'

export const BREAK_INTERVAL_MS = 5.25 * HOUR // 5 hours 15 minutes
export const ALERT_BEFORE_MS = 15 * MINUTE

export interface NhvrRuleStatus {
  key: '5.5h' | '8h' | '11h' | '24h'
  label: string
  requirement: string
  workMs: number
  restMs: number
  maxWorkMs: number
  minRestMs: number
  status: 'ok' | 'warning' | 'breach'
  message: string
}

export interface FatigueSnapshot {
  shiftStartMs: number
  break1DueMs: number
  break2DueMs: number
  nextBreakLabel: string
  nextBreakDueMs: number
  countdownMs: number
  alertState: 'ok' | 'soon' | 'due' | 'on_break'
  activeBreak: FatigueBreak | null
  totalRestMs: number
  totalWorkMs: number
  nhvrRules: NhvrRuleStatus[]
  overallLevel: 'ok' | 'warning' | 'breach'
}

/**
 * Computes Jarrad's 5h 15m HR break schedule + NHVR Standard Hours (solo) backstop.
 * Example: 05:00 start -> Break 1 at 10:15 AM -> Break 2 at 3:30 PM (5h 15m later).
 */
export function computeFatigueSnapshot(
  dateYMD: string,
  shiftStartHHMM: string,
  breaks: FatigueBreak[],
  nowMs: number,
): FatigueSnapshot {
  const shiftStartMs = brisbaneDateTimeToMs(dateYMD, shiftStartHHMM) ?? nowMs

  // Sort breaks chronologically and keep only those overlapping today's shift
  const sortedBreaks = [...breaks]
    .filter((b) => {
      const s = Date.parse(b.startAt)
      return Number.isFinite(s) && s >= shiftStartMs - 2 * HOUR
    })
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))

  const activeBreak = sortedBreaks.find((b) => b.endAt === null) ?? null

  // Jarrad's rule:
  // Break 1 due at shiftStart + 5h 15m (e.g. 05:00 -> 10:15 AM)
  const break1DueMs = shiftStartMs + BREAK_INTERVAL_MS

  // Break 2 due 5h 15m after Break 1 (if Break 1 taken, anchored at Break 1 start so 10:15 -> 3:30 PM;
  // or if Break 1 not yet taken, scheduled at break1DueMs + 5h 15m = 3:30 PM)
  const completedBreaks = sortedBreaks.filter((b) => b.endAt !== null)
  const qualifyingBreaks = completedBreaks.filter((b) => {
    const dur = Date.parse(b.endAt!) - Date.parse(b.startAt)
    return dur >= 15 * MINUTE
  })

  const break1AnchorMs = qualifyingBreaks[0]
    ? Date.parse(qualifyingBreaks[0].startAt)
    : break1DueMs
  const break2DueMs = break1AnchorMs + BREAK_INTERVAL_MS

  let nextBreakLabel = 'Break 1 (5h 15m)'
  let nextBreakDueMs = break1DueMs
  if (qualifyingBreaks.length >= 1) {
    nextBreakLabel = 'Break 2 (5h 15m after Break 1)'
    nextBreakDueMs = break2DueMs
  }
  if (qualifyingBreaks.length >= 2) {
    const lastEnd = Date.parse(qualifyingBreaks[qualifyingBreaks.length - 1].startAt)
    nextBreakLabel = `Break ${qualifyingBreaks.length + 1} (5h 15m)`
    nextBreakDueMs = lastEnd + BREAK_INTERVAL_MS
  }

  const countdownMs = nextBreakDueMs - nowMs
  let alertState: FatigueSnapshot['alertState'] = 'ok'
  if (activeBreak) {
    alertState = 'on_break'
  } else if (countdownMs <= 0) {
    alertState = 'due'
  } else if (countdownMs <= ALERT_BEFORE_MS) {
    alertState = 'soon'
  }

  // Calculate work & rest in rolling windows [windowStart, nowMs] since shiftStartMs
  function calcWindow(windowMs: number): { workMs: number; restMs: number } {
    const winStart = Math.max(shiftStartMs, nowMs - windowMs)
    if (nowMs <= shiftStartMs) return { workMs: 0, restMs: 0 }
    const elapsed = Math.max(0, nowMs - winStart)
    let restMs = 0
    for (const b of sortedBreaks) {
      const bs = Date.parse(b.startAt)
      const be = b.endAt ? Date.parse(b.endAt) : nowMs
      if (!Number.isFinite(bs) || !Number.isFinite(be)) continue
      const ovStart = Math.max(winStart, bs)
      const ovEnd = Math.min(nowMs, be)
      if (ovEnd > ovStart) {
        // NHVR counts rest in continuous blocks of >= 15 min (while on break, count live elapsed)
        const fullBlock = be - bs
        if (fullBlock >= 15 * MINUTE || b.endAt === null) {
          restMs += ovEnd - ovStart
        }
      }
    }
    const workMs = Math.max(0, elapsed - restMs)
    return { workMs, restMs }
  }

  const totalRestMs = sortedBreaks.reduce((acc, b) => {
    const s = Date.parse(b.startAt)
    const e = b.endAt ? Date.parse(b.endAt) : nowMs
    return Number.isFinite(s) && Number.isFinite(e) && e > s ? acc + (e - s) : acc
  }, 0)

  const elapsedSinceStart = Math.max(0, nowMs - shiftStartMs)
  const totalWorkMs = Math.max(0, elapsedSinceStart - totalRestMs)

  const ruleDefs: Array<{
    key: NhvrRuleStatus['key']
    label: string
    requirement: string
    windowMs: number
    maxWorkMs: number
    minRestMs: number
  }> = [
    {
      key: '5.5h',
      label: '5.5 h rolling',
      requirement: 'Max 5h 15m work · Min 15m rest',
      windowMs: 5.5 * HOUR,
      maxWorkMs: 5.25 * HOUR,
      minRestMs: 15 * MINUTE,
    },
    {
      key: '8h',
      label: '8 h rolling',
      requirement: 'Max 7h 30m work · Min 30m rest',
      windowMs: 8 * HOUR,
      maxWorkMs: 7.5 * HOUR,
      minRestMs: 30 * MINUTE,
    },
    {
      key: '11h',
      label: '11 h rolling',
      requirement: 'Max 10h work · Min 60m rest',
      windowMs: 11 * HOUR,
      maxWorkMs: 10 * HOUR,
      minRestMs: 60 * MINUTE,
    },
    {
      key: '24h',
      label: '24 h daily max',
      requirement: 'Max 12h work in 24h',
      windowMs: 24 * HOUR,
      maxWorkMs: 12 * HOUR,
      minRestMs: 7 * HOUR,
    },
  ]

  const nhvrRules: NhvrRuleStatus[] = ruleDefs.map((r) => {
    const { workMs, restMs } = calcWindow(r.windowMs)
    const remaining = r.maxWorkMs - workMs
    let status: NhvrRuleStatus['status'] = 'ok'
    let message = 'Within limit'
    if (workMs > r.maxWorkMs) {
      status = 'breach'
      message = `Exceeded ${r.label} work limit — take rest now`
    } else if (remaining <= 30 * MINUTE) {
      status = 'warning'
      message = `${Math.max(0, Math.round(remaining / MINUTE))}m work left before ${r.label} limit`
    }
    return {
      key: r.key,
      label: r.label,
      requirement: r.requirement,
      workMs,
      restMs,
      maxWorkMs: r.maxWorkMs,
      minRestMs: r.minRestMs,
      status,
      message,
    }
  })

  let overallLevel: FatigueSnapshot['overallLevel'] = 'ok'
  if (nhvrRules.some((r) => r.status === 'breach') || alertState === 'due') {
    overallLevel = 'breach'
  } else if (nhvrRules.some((r) => r.status === 'warning') || alertState === 'soon') {
    overallLevel = 'warning'
  }

  return {
    shiftStartMs,
    break1DueMs,
    break2DueMs,
    nextBreakLabel,
    nextBreakDueMs,
    countdownMs,
    alertState,
    activeBreak,
    totalRestMs,
    totalWorkMs,
    nhvrRules,
    overallLevel,
  }
}
