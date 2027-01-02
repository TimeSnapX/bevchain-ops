import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultState, loadPersistedState, savePersistedState, STORAGE_KEY } from '../services/storage'
import { beginBreak, beginShift, brisbaneLocalInput, computeShiftFatigue, editShiftStart, finishBreak, finishShift, isShiftActive, parseBrisbaneLocalInput } from './shift'
import { brisbaneDateTimeToMs, MINUTE } from './time'

const t = (hhmm: string, day = '2027-01-02') => brisbaneDateTimeToMs(day, hhmm)!
const persist = (s: ReturnType<typeof createDefaultState>) => {
  expect(savePersistedState(s)).toBe(true)
  return loadPersistedState()
}

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v) },
    removeItem: (k: string) => { data.delete(k) },
    clear: () => data.clear(),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('Shift and break lifecycle', () => {
  it('starts a shift now on the current day, even if saved data is from yesterday', () => {
    const old = createDefaultState()
    old.shift.date = '2027-01-01'
    expect(computeShiftFatigue(old, t('06:00')).alertState).toBe('not_started')
    const s = beginShift(old, t('06:00'))
    expect(isShiftActive(s)).toBe(true)
    expect(s.shift.date).toBe('2027-01-02')
    expect(s.shift.shiftStartedAt).toBe(new Date(t('06:00')).toISOString())
    expect(computeShiftFatigue(s, t('06:00')).nextBreakDueMs).toBe(t('11:15'))
    expect(beginShift(s, t('06:10'))).toBe(s)
  })

  it('supports an edited start time and rejects future starts', () => {
    let s = beginShift(createDefaultState(), t('06:30'), t('05:00'))
    expect(s.shift.shiftStartHHMM).toBe('05:00')
    s = editShiftStart(s, t('05:30'), t('06:30'))
    expect(computeShiftFatigue(s, t('06:30')).nextBreakDueMs).toBe(t('10:45'))
    expect(() => beginShift(createDefaultState(), t('06:00'), t('07:00'))).toThrow()
    expect(() => editShiftStart(s, t('07:00'), t('06:30'))).toThrow()
    expect(parseBrisbaneLocalInput(brisbaneLocalInput(t('05:30')))).toBe(t('05:30'))
  })

  it('starts and ends one break at a time and logs each break', () => {
    let s = createDefaultState()
    expect(() => beginBreak(s, '', t('05:00'))).toThrow()
    s = beginShift(s, t('05:00'))
    s = beginBreak(s, 'BP Eagle Farm', t('10:00'))
    expect(beginBreak(s, 'duplicate', t('10:01'))).toBe(s)
    expect(computeShiftFatigue(s, t('10:10')).alertState).toBe('on_break')
    s = finishBreak(s, t('10:30'))
    expect(s.breaks).toHaveLength(1)
    expect(s.breaks[0]).toMatchObject({
      startAt: new Date(t('10:00')).toISOString(),
      endAt: new Date(t('10:30')).toISOString(),
      note: 'BP Eagle Farm',
    })
    expect(finishBreak(s, t('10:31'))).toBe(s)
    const f = computeShiftFatigue(s, t('10:31'))
    expect(f.activeBreak).toBeNull()
    expect(f.nextBreakDueMs).toBe(t('15:15'))
    expect(f.countdownMs).toBe(t('15:15') - t('10:31'))
    s = beginBreak(s, '', t('15:40'))
    s = finishBreak(s, t('16:10'))
    expect(s.breaks).toHaveLength(2)
    expect(computeShiftFatigue(s, t('16:10')).nextBreakDueMs).toBe(t('20:55'))
  })

  it('keeps the reminder after a short break and counts only 15-minute rest for NHVR', () => {
    let s = beginShift(createDefaultState(), t('05:00'))
    s = beginBreak(s, '', t('07:00'))
    s = finishBreak(s, t('07:05'))
    let f = computeShiftFatigue(s, t('07:10'))
    expect(f.nextBreakDueMs).toBe(t('10:15'))
    expect(f.nhvrRestMs).toBe(0)
    s = beginBreak(s, '', t('10:00'))
    s = finishBreak(s, t('10:30'))
    f = computeShiftFatigue(s, t('11:00'))
    expect(f.nhvrRestMs).toBe(30 * MINUTE)
    for (const r of f.nhvrRules) {
      expect(r.restMs).toBe(30 * MINUTE)
    }
    expect(f.nhvrRules.find((r) => r.key === '8h')?.workMs).toBe(330 * MINUTE)
    expect(f.nhvrRules.find((r) => r.key === '8h')?.status).toBe('ok')

    const noBreak = computeShiftFatigue(beginShift(createDefaultState(), t('05:00')), t('11:00'))
    expect(noBreak.nhvrRules.find((r) => r.key === '5.5h')?.status).toBe('breach')
  })


  it("matches Jarrad's schedule: 5 AM start, 10:15 AM break, next break at 3:30 PM", () => {
    let s = beginShift(createDefaultState(), t('05:00'))
    s = beginBreak(s, '', t('10:15'))
    s = finishBreak(s, t('10:45'))
    const f = computeShiftFatigue(persist(s), t('15:30'))
    expect(f.break1DueMs).toBe(t('10:15'))
    expect(f.break2DueMs).toBe(t('15:30'))
    expect(f.nextBreakDueMs).toBe(t('15:30'))
    expect(f.alertState).toBe('due')
  })

  it('persists active shift and break, completed breaks, and ended shift', () => {
    let s = beginShift(createDefaultState(), t('05:00'))
    s = persist(s)
    expect(isShiftActive(s)).toBe(true)
    s = persist(beginBreak(s, 'Rest stop', t('09:00')))
    expect(s.breaks[0].endAt).toBeNull()
    expect(computeShiftFatigue(s, t('09:20')).activeBreak?.id).toBe(s.breaks[0].id)

    s = persist(finishShift(s, t('09:30')))
    expect(isShiftActive(s)).toBe(false)
    expect(s.shift.shiftEndedAt).toBe(new Date(t('09:30')).toISOString())
    expect(s.breaks[0].endAt).toBe(s.shift.shiftEndedAt)
    const ended = computeShiftFatigue(s, t('20:00'))
    expect(ended.alertState).toBe('ended')
    expect(ended.totalWorkMs).toBe(240 * MINUTE)
    expect(ended.totalRestMs).toBe(30 * MINUTE)

    const next = persist(beginShift(s, t('05:00', '2027-01-03')))
    expect(next.breaks).toEqual([])
    expect(next.shiftHistory?.[0].breaks).toHaveLength(1)
    expect(next.shift.shiftEndedAt).toBeNull()
    expect(isShiftActive(next)).toBe(true)
  })

  it('preserves and can end a break recorded before this update', () => {
    const old = createDefaultState()
    old.shift.date = '2027-01-01'
    old.shift.shiftStartHHMM = '12:00'
    old.breaks = [{ id: 'legacy', startAt: new Date(t('08:00')).toISOString(), endAt: null, note: '' }]
    localStorage.setItem(STORAGE_KEY, JSON.stringify(old))
    const loaded = loadPersistedState()
    expect(computeShiftFatigue(loaded, t('08:20')).activeBreak?.id).toBe('legacy')
    expect(finishBreak(loaded, t('08:20')).breaks[0].endAt).toBe(new Date(t('08:20')).toISOString())
    const started = beginShift(loaded, t('08:20'))
    expect(started.breaks[0].id).toBe('legacy')
  })

  it('keeps an overnight shift active across midnight', () => {
    let s = beginShift(createDefaultState(), t('22:00'))
    s = beginBreak(s, '', t('02:00', '2027-01-03'))
    s = finishBreak(s, t('02:30', '2027-01-03'))
    const f = computeShiftFatigue(persist(s), t('03:00', '2027-01-03'))
    expect(f.nextBreakDueMs).toBe(t('07:15', '2027-01-03'))
    expect(f.totalWorkMs).toBe(270 * MINUTE)
  })

  it('counts previous shifts within the last 24 hours', () => {
    let s = beginShift(createDefaultState(), t('05:00'))
    s = finishShift(s, t('09:00'))
    s = beginShift(s, t('11:00'))
    const f = computeShiftFatigue(s, t('12:00'))
    expect(f.nhvrRules.find((r) => r.key === '24h')?.workMs).toBe(300 * MINUTE)
  })
})
