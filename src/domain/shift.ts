import type { PersistedState } from './types'
import type { FatigueSnapshot } from './fatigue'
import { computeFatigueSnapshot } from './fatigue'
import { brisbaneTodayISO } from './time'

function id(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function brisbaneLocalInput(ms: number): string {
  return new Date(ms + 10 * 3600_000).toISOString().slice(0, 16)
}

export function parseBrisbaneLocalInput(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN
  return Date.parse(value + ':00+10:00')
}

export function isShiftActive(state: PersistedState): boolean {
  return Boolean(state.shift.shiftStartedAt && !state.shift.shiftEndedAt)
}

function withStart(state: PersistedState, startMs: number): PersistedState['shift'] {
  const local = brisbaneLocalInput(startMs)
  return {
    ...state.shift,
    date: brisbaneTodayISO(new Date(startMs)),
    shiftStartHHMM: local.slice(11, 16),
    shiftStartedAt: new Date(startMs).toISOString(),
  }
}

function validateStart(state: PersistedState, startMs: number, nowMs: number): void {
  if (!Number.isFinite(startMs)) throw new Error('Enter a valid shift start time.')
  if (startMs > nowMs) throw new Error('Shift start time cannot be in the future.')
  const previous = state.shiftHistory?.[0]
  if (previous?.startAt && startMs < Date.parse(previous.endAt)) {
    throw new Error('Shift start time cannot be before the previous shift ended.')
  }
}

export function beginShift(state: PersistedState, nowMs = Date.now(), customStartMs?: number): PersistedState {
  if (isShiftActive(state)) return state
  let startMs = customStartMs ?? nowMs
  let history = [...(state.shiftHistory ?? [])]

  if (state.shift.shiftStartedAt && state.shift.shiftEndedAt) {
    history = [{ startAt: state.shift.shiftStartedAt, endAt: state.shift.shiftEndedAt, breaks: state.breaks }, ...history]
  } else if (state.breaks.some((b) => b.endAt !== null)) {
    // Preserve completed breaks recorded by the old version.
    const old = state.breaks.filter((b) => b.endAt !== null && Date.parse(b.endAt) < startMs)
    if (old.length) history = [{ startAt: null, endAt: new Date(nowMs).toISOString(), breaks: old }, ...history]
  }

  // Minute-precision edits may fall within the minute the previous shift ended.
  const previous = history[0]
  if (customStartMs !== undefined && previous?.startAt) {
    const prevEnd = Date.parse(previous.endAt)
    if (startMs < prevEnd && brisbaneLocalInput(startMs) === brisbaneLocalInput(prevEnd)) startMs = prevEnd
  }
  const next = { ...state, shiftHistory: history }
  validateStart(next, startMs, nowMs)

  let carried = state.breaks.filter((b) => b.endAt === null)
  if (!state.shift.shiftStartedAt) {
    carried = state.breaks.filter((b) => b.endAt === null || Date.parse(b.endAt) >= startMs)
  }

  return {
    ...next,
    shift: { ...withStart(state, startMs), shiftEndedAt: null },
    breaks: carried,
  }
}

export function editShiftStart(state: PersistedState, startMs: number, nowMs = Date.now()): PersistedState {
  if (!isShiftActive(state)) throw new Error('Start a shift before editing its start time.')
  const previous = state.shiftHistory?.[0]
  if (previous?.startAt) {
    const prevEnd = Date.parse(previous.endAt)
    if (startMs < prevEnd && brisbaneLocalInput(startMs) === brisbaneLocalInput(prevEnd)) startMs = prevEnd
  }
  validateStart(state, startMs, nowMs)
  const firstBreak = state.breaks
    .map((b) => Date.parse(b.startAt))
    .filter(Number.isFinite)
    .sort((a, b) => a - b)[0]
  if (firstBreak !== undefined && startMs > firstBreak && brisbaneLocalInput(startMs) !== brisbaneLocalInput(firstBreak)) {
    throw new Error('Shift start must be before the first logged break of this shift.')
  }
  return { ...state, shift: withStart(state, startMs) }
}

export function beginBreak(state: PersistedState, note = '', nowMs = Date.now()): PersistedState {
  if (state.breaks.some((b) => b.endAt === null)) return state
  if (!isShiftActive(state)) throw new Error('Start your shift before starting a break.')
  const startMs = Math.max(nowMs, Date.parse(state.shift.shiftStartedAt!))
  return {
    ...state,
    breaks: [...state.breaks, { id: id('brk'), startAt: new Date(startMs).toISOString(), endAt: null, note: note.trim() }],
  }
}

export function finishBreak(state: PersistedState, nowMs = Date.now()): PersistedState {
  if (!state.breaks.some((b) => b.endAt === null)) return state
  return {
    ...state,
    breaks: state.breaks.map((b) =>
      b.endAt === null
        ? { ...b, endAt: new Date(Math.max(nowMs, Date.parse(b.startAt))).toISOString() }
        : b,
    ),
  }
}

export function finishShift(state: PersistedState, nowMs = Date.now()): PersistedState {
  if (!isShiftActive(state)) return state
  const endMs = Math.max(nowMs, Date.parse(state.shift.shiftStartedAt!))
  const next = finishBreak(state, endMs)
  return { ...next, shift: { ...next.shift, shiftEndedAt: new Date(endMs).toISOString() } }
}

export function computeShiftFatigue(state: PersistedState, nowMs: number): FatigueSnapshot {
  const { shift } = state
  const start = shift.shiftStartedAt ? Date.parse(shift.shiftStartedAt) : NaN
  const ended = shift.shiftEndedAt ? Date.parse(shift.shiftEndedAt) : null

  if (Number.isFinite(start)) {
    const snap = computeFatigueSnapshot(shift.date, shift.shiftStartHHMM, state.breaks, nowMs, {
      explicit: true,
      startMs: start,
      endMs: ended,
      previousShifts: state.shiftHistory,
      currentMs: nowMs,
    })
    if (ended !== null) {
      return { ...snap, activeBreak: null, alertState: 'ended', nextBreakLabel: 'Shift ended' }
    }
    return snap
  }

  const snap = computeFatigueSnapshot(brisbaneTodayISO(new Date(nowMs)), shift.shiftStartHHMM, [], nowMs, { startMs: nowMs })
  const legacyBreak = state.breaks.find((b) => b.endAt === null) ?? null
  return {
    ...snap,
    activeBreak: legacyBreak,
    alertState: legacyBreak ? 'on_break' : 'not_started',
    nextBreakLabel: legacyBreak ? 'Break in progress' : 'Shift not started',
    nhvrRules: snap.nhvrRules.map((r) => ({ ...r, workMs: 0, restMs: 0, status: 'ok', message: 'Shift not started' })),
    overallLevel: 'ok',
  }
}
