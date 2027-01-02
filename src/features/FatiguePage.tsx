import { useState } from 'react'
import { formatBrisbaneTime, formatCountdown, formatDuration, MINUTE } from '../domain/time'
import { brisbaneLocalInput, isShiftActive, parseBrisbaneLocalInput } from '../domain/shift'
import { requestNotificationPermission } from '../services/alerts'
import { useApp } from '../app/AppContext'

function timer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

export function FatiguePage() {
  const { state, fatigue, nowMs, startShift, changeShiftStart, endShift, startBreak, endBreak, deleteBreak, pushToast } = useApp()
  const [breakNote, setBreakNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [editValue, setEditValue] = useState('')
  const [customStart, setCustomStart] = useState<string | null>(null)
  const [notifStatus, setNotifStatus] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  )

  async function enableNotifications() {
    const res = await requestNotificationPermission()
    setNotifStatus(res)
    pushToast(res === 'granted' ? 'Break notifications enabled.' : 'Notification permission: ' + res)
  }

  const active = isShiftActive(state)
  const ended = Boolean(state.shift.shiftStartedAt && state.shift.shiftEndedAt)
  const brk = state.breaks.find((b) => b.endAt === null) ?? null
  const breakElapsed = brk ? Math.max(0, nowMs - Date.parse(brk.startAt)) : 0

  function toggleEdit() {
    if (editing) {
      setEditing(false)
      return
    }
    const initial = active && state.shift.shiftStartedAt
      ? brisbaneLocalInput(Date.parse(state.shift.shiftStartedAt))
      : customStart ?? brisbaneLocalInput(Date.now())
    setEditValue(initial)
    setEditing(true)
  }

  function saveEdit() {
    const ms = parseBrisbaneLocalInput(editValue)
    if (!Number.isFinite(ms)) {
      pushToast('Enter a valid shift start time.')
      return
    }
    if (ms > Date.now()) {
      pushToast('Shift start time cannot be in the future.')
      return
    }
    if (active) {
      if (changeShiftStart(ms)) setEditing(false)
    } else {
      setCustomStart(editValue)
      setEditing(false)
    }
  }

  function handleStartShift() {
    let custom = customStart
    if (editing) custom = editValue
    const ms = custom ? parseBrisbaneLocalInput(custom) : undefined
    if (startShift(ms)) {
      setCustomStart(null)
      setEditing(false)
    }
  }

  const status = brk
    ? 'ON BREAK'
    : !active
      ? ended ? 'SHIFT ENDED' : 'NOT STARTED'
      : fatigue.alertState === 'due'
        ? 'BREAK DUE NOW'
        : fatigue.alertState === 'soon'
          ? 'DUE IN ≤15 MIN'
          : 'SHIFT ACTIVE'

  const cardTone = brk
    ? 'card--green'
    : active && fatigue.alertState === 'due'
      ? 'card--red'
      : active && fatigue.alertState === 'soon'
        ? 'card--amber'
        : ''

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className={'card fatigue-controls ' + cardTone} data-testid="fatigue-controls">
        <div className="row row--between">
          <h2>Shift & Fatigue</h2>
          <span className={'pill ' + (active && fatigue.alertState === 'due' ? 'pill--red' : 'pill--green')}>{status}</span>
        </div>

        <div className="row row--between row--wrap">
          <span className="small" data-testid="shift-status">
            {active
              ? 'Started ' + formatBrisbaneTime(state.shift.shiftStartedAt) + ' · ' + formatDuration(Math.max(0, nowMs - fatigue.shiftStartMs)) + ' on shift'
              : ended
                ? 'Ended ' + formatBrisbaneTime(state.shift.shiftEndedAt ?? null) + ' · started ' + formatBrisbaneTime(state.shift.shiftStartedAt)
                : customStart
                  ? 'Will start at ' + formatBrisbaneTime(parseBrisbaneLocalInput(customStart)) + ' AEST'
                  : 'Start Shift uses the current time (AEST)'}
          </span>
          <button type="button" className="btn btn--sm btn--ghost" onClick={toggleEdit} aria-expanded={editing}>
            {editing ? 'Cancel edit' : 'Edit start time'}
          </button>
        </div>

        {editing && (
          <div className="col">
            <label className="field">
              <span className="field__label">Shift start date and time (Australia/Brisbane)</span>
              <input
                type="datetime-local"
                className="input mono"
                value={editValue}
                max={brisbaneLocalInput(nowMs)}
                onChange={(e) => setEditValue(e.target.value)}
              />
            </label>
            <div className="grid-2">
              <button type="button" className="btn btn--blue" onClick={saveEdit}>Use this time</button>
              {!active && (
                <button type="button" className="btn" onClick={() => { setCustomStart(null); setEditing(false) }}>
                  Use current time
                </button>
              )}
            </div>
          </div>
        )}

        {active ? (
          <button type="button" className="btn btn--lg btn--full" onClick={endShift}>End Shift</button>
        ) : (
          <button type="button" className="btn btn--primary btn--lg btn--full" onClick={handleStartShift}>Start Shift</button>
        )}

        <div className="fatigue-clock">
          <span className="small muted">
            {brk
              ? 'Break timer · started ' + formatBrisbaneTime(brk.startAt)
              : active
                ? 'Next: ' + fatigue.nextBreakLabel + ' · due ' + formatBrisbaneTime(fatigue.nextBreakDueMs)
                : ended ? 'Shift ended — timers stopped' : 'Start your shift to begin the break countdown'}
          </span>
          <div className={'fatigue-clock__time mono ' + (brk ? 'green' : '')} data-testid="fatigue-timer">
            {brk ? timer(breakElapsed) : active ? formatCountdown(fatigue.countdownMs) : '—'}
          </div>
        </div>

        <div className="grid-2">
          <button
            type="button"
            className={'btn btn--lg ' + (active && !brk ? 'btn--primary' : '')}
            disabled={!active || Boolean(brk)}
            onClick={() => { startBreak(breakNote); setBreakNote('') }}
          >
            Start Break
          </button>
          <button
            type="button"
            className={'btn btn--lg ' + (brk ? 'btn--green' : '')}
            disabled={!brk}
            onClick={endBreak}
          >
            End Break
          </button>
        </div>

        <div className="grid-2 fatigue-totals">
          <span className="small">Work: <strong className="mono">{formatDuration(fatigue.totalWorkMs)}</strong></span>
          <span className="small">Rest: <strong className="mono green">{formatDuration(fatigue.totalRestMs)}</strong></span>
        </div>
        {active && !brk && (
          <input
            type="text"
            className="input"
            aria-label="Break location or note"
            placeholder="Optional break location / note (e.g. BP Eagle Farm)"
            value={breakNote}
            onChange={(e) => setBreakNote(e.target.value)}
          />
        )}
        {brk && brk.note && <span className="xs muted">{brk.note}</span>}
      </div>

      <div className="card" data-testid="break-log">
        <h2>Logged Breaks ({state.breaks.length})</h2>
        {state.breaks.length === 0 ? (
          <p className="small muted">No breaks logged for this shift.</p>
        ) : (
          <div className="col" style={{ gap: 6 }}>
            {[...state.breaks].reverse().map((b) => {
              const dur = Math.max(0, (b.endAt ? Date.parse(b.endAt) : nowMs) - Date.parse(b.startAt))
              return (
                <div key={b.id} className="kpi">
                  <div className="row row--between">
                    <span className="mono small">
                      {formatBrisbaneTime(b.startAt)} → {b.endAt ? formatBrisbaneTime(b.endAt) : 'In progress'}
                    </span>
                    <div className="row">
                      <span className="pill pill--green">{formatDuration(dur)}</span>
                      <button type="button" className="btn btn--sm btn--ghost" aria-label="Delete break" disabled={!b.endAt || ended} onClick={() => {
                        if (window.confirm('Delete this break from the log?')) deleteBreak(b.id)
                      }}>
                        ✕
                      </button>
                    </div>
                  </div>
                  {b.endAt && dur < 15 * MINUTE && <span className="xs muted">Under 15 minutes — not counted as NHVR rest.</span>}
                  {b.note && <span className="xs muted">{b.note}</span>}
                </div>
              )
            })}
          </div>
        )}
        <p className="xs muted">
          The next break is due 5h 15m after the shift starts, then 5h 15m after each break of at least 15 minutes starts. Shorter breaks are logged but do not reset the reminder.
          Alerts fire 15 min before due and at due time. Take at least 15 minutes of continuous rest.
        </p>
        {notifStatus !== 'granted' && notifStatus !== 'unsupported' && (
          <button type="button" className="btn btn--sm btn--blue" onClick={enableNotifications}>Enable Alerts</button>
        )}
      </div>

      <div className="card">
        <h2>NHVR Standard Hours (Solo Driver Backstop)</h2>
        <p className="xs muted">
          Qualifying rest logged this shift: {formatDuration(fatigue.nhvrRestMs)}. NHVR rest counts in continuous blocks of 15 minutes or more.
        </p>
        <div className="col" style={{ gap: 10 }}>
          {fatigue.nhvrRules.map((r) => {
            const pct = Math.min(100, Math.round((r.workMs / r.maxWorkMs) * 100))
            const color = r.status === 'breach' ? 'var(--red)' : r.status === 'warning' ? 'var(--amber)' : 'var(--green)'
            return (
              <div key={r.key} className="col" style={{ gap: 4 }} data-testid={'nhvr-' + r.key}>
                <div className="row row--between">
                  <strong className="small">{r.label}</strong>
                  <span className={'pill ' + (r.status === 'breach' ? 'pill--red' : r.status === 'warning' ? 'pill--amber' : 'pill--green')}>
                    {formatDuration(r.workMs)} / {formatDuration(r.maxWorkMs)}
                  </span>
                </div>
                <div className="bar"><div className="bar__fill" style={{ width: pct + '%', background: color }} /></div>
                <div className="row row--between row--wrap xs muted">
                  <span>{r.requirement}</span>
                  <span style={{ color }}>{r.message}</span>
                </div>
                <span className="xs muted">Logged qualifying rest in this window: {formatDuration(r.restMs)}</span>
              </div>
            )
          })}
        </div>
      </div>

      {(state.shiftHistory?.length ?? 0) > 0 && (
        <details className="card">
          <summary>Previous shifts ({state.shiftHistory!.length})</summary>
          {state.shiftHistory!.map((h, i) => (
            <div className="kpi" key={h.endAt + '-' + i}>
              <span className="small">
                {h.startAt ? brisbaneLocalInput(Date.parse(h.startAt)).replace('T', ' ') : 'Earlier breaks'}
                {' → '}{brisbaneLocalInput(Date.parse(h.endAt)).replace('T', ' ')} AEST
              </span>
              <span className="xs muted">{h.breaks.length} break(s)</span>
              {h.breaks.map((b) => (
                <span className="xs muted" key={b.id}>
                  {formatBrisbaneTime(b.startAt)} → {formatBrisbaneTime(b.endAt)} · {formatDuration(b.endAt ? Math.max(0, Date.parse(b.endAt) - Date.parse(b.startAt)) : 0)}
                  {b.note ? ' · ' + b.note : ''}
                </span>
              ))}
            </div>
          ))}
        </details>
      )}

      <div className="card card--amber">
        <div className="row row--between row--wrap">
          <strong>HR Fatigue Tracker — Alpha Aid Only</strong>
          <span className="pill pill--amber">Not a legal work diary</span>
        </div>
        <p className="xs muted">
          This tracker is an alpha/beta reminder aid only. Heavy Rigid (HR) drivers must verify all rest breaks against
          official NHVR Standard Hours rules and maintain their official work diary.
        </p>
      </div>
    </div>
  )
}
