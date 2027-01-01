import type { WindowStrictness } from './types'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const BRISBANE_TZ = 'Australia/Brisbane'

/** Returns YYYY-MM-DD in Australia/Brisbane (UTC+10, no DST). */
export function brisbaneTodayISO(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRISBANE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = parts.find((p) => p.type === 'year')?.value ?? '2027'
  const m = parts.find((p) => p.type === 'month')?.value ?? '01'
  const d = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

/** Converts a Brisbane local date (YYYY-MM-DD) + time (HH:MM) to epoch ms. Brisbane is fixed UTC+10. */
export function brisbaneDateTimeToMs(dateYMD: string, hhmm: string): number | null {
  if (!dateYMD || !hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null
  const ms = Date.parse(`${dateYMD}T${hhmm}:00+10:00`)
  return Number.isFinite(ms) ? ms : null
}

/** Format epoch ms or ISO string as Brisbane clock time e.g. "10:15 AM". */
export function formatBrisbaneTime(input: number | string | null | undefined): string {
  if (input === null || input === undefined) return '—'
  const ms = typeof input === 'number' ? input : Date.parse(input)
  if (!Number.isFinite(ms)) return '—'
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: BRISBANE_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms))
}

/** Format epoch ms or ISO string as 24h HH:MM in Brisbane. */
export function formatBrisbaneHHMM(input: number | string): string {
  const ms = typeof input === 'number' ? input : Date.parse(input)
  if (!Number.isFinite(ms)) return '05:00'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: BRISBANE_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms))
}

/** Format duration in ms as human readable e.g. "12m", "1h 15m", "45s". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  const totalSec = Math.round(ms / 1000)
  if (totalSec < 60) return `${totalSec}s`
  const totalMin = Math.floor(totalSec / 60)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

/** Format countdown ms as HH:MM:SS (or +HH:MM:SS if overdue). */
export function formatCountdown(ms: number): string {
  const neg = ms < 0
  const abs = Math.abs(Math.round(ms / 1000))
  const h = Math.floor(abs / 3600)
  const m = Math.floor((abs % 3600) / 60)
  const s = abs % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${neg ? 'OVERDUE ' : ''}${pad(h)}:${pad(m)}:${pad(s)}`
}

export function diffMs(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) return null
  const s = Date.parse(startIso)
  const e = Date.parse(endIso)
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return null
  return e - s
}

export interface WindowStatus {
  state: 'unset' | 'upcoming' | 'open' | 'ending_soon' | 'past'
  label: string
  strict: boolean
  minutesToEnd: number | null
}

export function evaluateDeliveryWindow(
  dateYMD: string,
  windowStart: string,
  windowEnd: string,
  strictness: WindowStrictness,
  nowMs: number,
): WindowStatus {
  const strict = strictness === 'strict'
  if (!windowStart && !windowEnd) {
    return {
      state: 'unset',
      label: strict ? 'Window TBC (Strict)' : 'Window TBC',
      strict,
      minutesToEnd: null,
    }
  }
  const startMs = windowStart ? brisbaneDateTimeToMs(dateYMD, windowStart) : null
  const endMs = windowEnd ? brisbaneDateTimeToMs(dateYMD, windowEnd) : null
  if (endMs !== null) {
    const minsLeft = Math.round((endMs - nowMs) / MINUTE)
    if (minsLeft < 0) {
      return {
        state: 'past',
        label: `PAST WINDOW by ${Math.abs(minsLeft)}m`,
        strict,
        minutesToEnd: minsLeft,
      }
    }
    if (minsLeft <= 30) {
      return {
        state: 'ending_soon',
        label: `Window closes in ${minsLeft}m`,
        strict,
        minutesToEnd: minsLeft,
      }
    }
  }
  if (startMs !== null && nowMs < startMs) {
    const minsUntil = Math.round((startMs - nowMs) / MINUTE)
    return {
      state: 'upcoming',
      label: `Opens in ${formatDuration(minsUntil * MINUTE)}`,
      strict,
      minutesToEnd: endMs !== null ? Math.round((endMs - nowMs) / MINUTE) : null,
    }
  }
  return {
    state: 'open',
    label: `Open (${windowStart || '?'}–${windowEnd || '?'})`,
    strict,
    minutesToEnd: endMs !== null ? Math.round((endMs - nowMs) / MINUTE) : null,
  }
}
