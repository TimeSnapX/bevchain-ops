import type { FatigueBreak, ShiftRecord } from './types'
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
  alertState: 'ok' | 'soon' | 'due' | 'on_break' | 'not_started' | 'ended'
  activeBreak: FatigueBreak | null
  totalRestMs: number
  totalWorkMs: number
  nhvrRules: NhvrRuleStatus[]
  nhvrRestMs: number
  overallLevel: 'ok' | 'warning' | 'breach'
}


function unionLength(intervals: [number, number][]): number {
  const valid = intervals.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((a, b) => a[0] - b[0])
  let total = 0
  let current: [number, number] | null = null
  for (const iv of valid) {
    if (!current) current = [...iv]
    else if (iv[0] <= current[1]) current[1] = Math.max(current[1], iv[1])
    else {
      total += current[1] - current[0]
      current = [...iv]
    }
  }
  if (current) total += current[1] - current[0]
  return total
}

/** NHVR counts continuous rest blocks of at least 15 minutes. */
function qualifyingRest(breaks: FatigueBreak[], from: number, to: number, nowMs: number): number {
  const intervals: [number, number][] = []
  for (const b of breaks) {
    const s = Date.parse(b.startAt)
    const e = b.endAt ? Math.min(Date.parse(b.endAt), nowMs) : nowMs
    if (Number.isFinite(s) && Number.isFinite(e) && e - s >= 15 * MINUTE) {
      intervals.push([Math.max(from, s), Math.min(to, e)])
    }
  }
  return unionLength(intervals)
}

export interface FatigueOptions {
  explicit?: boolean
  startMs?: number
  endMs?: number | null
  previousShifts?: ShiftRecord[]
  /** Actual current time, used for rolling previous-shift work after ending a shift. */
  currentMs?: number
}

/**
 * Computes Jarrad's 5h 15m HR break schedule + NHVR Standard Hours (solo) backstop.
 * Example: 05:00 start -> Break 1 at 10:15 AM -> Break 2 at 3:30 PM (5h 15m later).
 */
export function computeFatigueSnapshot(
  dateYMD: string,
  shiftStartHHMM: string,
  breaks: FatigueBreak[],
  clockMs: number,
  options?: FatigueOptions,
): FatigueSnapshot {
  const shiftStartMs = options?.startMs ?? brisbaneDateTimeToMs(dateYMD, shiftStartHHMM) ?? clockMs
  const nowMs = options?.endMs != null ? Math.min(clockMs, options.endMs) : clockMs

  // An open break must always remain visible so the driver can end it.
  const sortedBreaks = [...breaks]
    .filter((b) => {
      const s = Date.parse(b.startAt)
      const e = b.endAt ? Date.parse(b.endAt) : nowMs
      return Number.isFinite(s) && (b.endAt === null || (options?.explicit ? e >= shiftStartMs : s >= shiftStartMs - 2 * HOUR))
    })
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))

  const activeBreak = sortedBreaks.find((b) => b.endAt === null) ?? null
  const break1DueMs = shiftStartMs + BREAK_INTERVAL_MS
  const completedBreaks = sortedBreaks
    .filter((b) => b.endAt !== null && Number.isFinite(Date.parse(b.endAt!)))
    .sort((a, b) => Date.parse(a.endAt!) - Date.parse(b.endAt!))

  // Jarrad's schedule: a break starting at 10:15 means the next break is due at 3:30 PM.
  // Only continuous rest of at least 15 minutes resets this reminder.
  const qualifyingBreaks = completedBreaks
    .filter((b) => Date.parse(b.endAt!) - Date.parse(b.startAt) >= 15 * MINUTE)
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
  const lastBreak = qualifyingBreaks[qualifyingBreaks.length - 1]
  const break2DueMs = qualifyingBreaks[0]
    ? Date.parse(qualifyingBreaks[0].startAt) + BREAK_INTERVAL_MS
    : break1DueMs + BREAK_INTERVAL_MS

  let nextBreakLabel = 'Break 1 (5h 15m)'
  let nextBreakDueMs = break1DueMs
  if (lastBreak) {
    nextBreakLabel = `Break ${qualifyingBreaks.length + 1} (5h 15m after last break started)`
    nextBreakDueMs = Date.parse(lastBreak.startAt) + BREAK_INTERVAL_MS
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

  function calcWindow(windowMs: number): { workMs: number; restMs: number } {
    const winStart = Math.max(shiftStartMs, nowMs - windowMs)
    if (nowMs <= shiftStartMs) return { workMs: 0, restMs: 0 }
    const restMs = qualifyingRest(sortedBreaks, winStart, nowMs, nowMs)
    return { workMs: Math.max(0, nowMs - winStart - restMs), restMs }
  }

  // Include all logged break time in the displayed rest total, clipped to an explicit shift.
  function loggedRest(from: number, to: number): number {
    return unionLength(sortedBreaks.map((b) => [
      Math.max(from, Date.parse(b.startAt)),
      Math.min(to, b.endAt ? Date.parse(b.endAt) : nowMs),
    ] as [number, number]))
  }
  const totalFrom = options?.explicit ? shiftStartMs : Math.min(shiftStartMs, ...sortedBreaks.map((b) => Date.parse(b.startAt)))
  const totalRestMs = loggedRest(totalFrom, nowMs)
  const shiftRestMs = loggedRest(shiftStartMs, nowMs)
  const elapsedSinceStart = Math.max(0, nowMs - shiftStartMs)
  const totalWorkMs = Math.max(0, elapsedSinceStart - shiftRestMs)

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
      label: '5¼ hours work, then 15 minutes rest',
      requirement: 'In any 5½ hours: max 5¼ h work, min 15 min continuous rest',
      windowMs: 5.5 * HOUR,
      maxWorkMs: 5.25 * HOUR,
      minRestMs: 15 * MINUTE,
    },
    {
      key: '8h',
      label: '7½ hours work, then 30 minutes rest',
      requirement: 'In any 8 hours: max 7½ h work, min 30 min rest (15-min blocks)',
      windowMs: 8 * HOUR,
      maxWorkMs: 7.5 * HOUR,
      minRestMs: 30 * MINUTE,
    },
    {
      key: '11h',
      label: '10 hours work, then 60 minutes rest',
      requirement: 'In any 11 hours: max 10 h work, min 60 min rest (15-min blocks)',
      windowMs: 11 * HOUR,
      maxWorkMs: 10 * HOUR,
      minRestMs: 60 * MINUTE,
    },
    {
      key: '24h',
      label: '12 hours work max per 24 hours',
      requirement: 'In any 24 hours: max 12 h work, min 7 h continuous stationary rest',
      windowMs: 24 * HOUR,
      maxWorkMs: 12 * HOUR,
      minRestMs: 7 * HOUR,
    },
  ]

  const nhvrRules: NhvrRuleStatus[] = ruleDefs.map((r) => {
    let { workMs, restMs } = calcWindow(r.windowMs)
    if (r.key === '24h' && options?.previousShifts) {
      const current = options.currentMs ?? clockMs
      for (const prev of options.previousShifts) {
        if (!prev.startAt) continue
        const ps = Date.parse(prev.startAt)
        const pe = Date.parse(prev.endAt)
        const from = Math.max(ps, current - 24 * HOUR)
        const to = Math.min(pe, current)
        if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
          const rest = qualifyingRest(prev.breaks, from, to, current)
          workMs += Math.max(0, to - from - rest)
          restMs += rest
        }
      }
    }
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
    const elapsed = Math.max(0, nowMs - shiftStartMs)
    if (status === 'ok' && r.key !== '24h' && elapsed >= r.windowMs && restMs < r.minRestMs) {
      status = 'breach'
      message = `Only ${Math.floor(restMs / MINUTE)}m qualifying rest — take rest now`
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
    nhvrRestMs: qualifyingRest(sortedBreaks, shiftStartMs, nowMs, nowMs),
    nhvrRules,
    overallLevel,
  }
}
