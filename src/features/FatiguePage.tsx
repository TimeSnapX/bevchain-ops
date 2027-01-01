import { useState } from 'react'
import { formatBrisbaneTime, formatCountdown, formatDuration } from '../domain/time'
import { requestNotificationPermission } from '../services/alerts'
import { useApp } from '../app/AppContext'

export function FatiguePage() {
  const { state, fatigue, nowMs, startBreak, endBreak, deleteBreak, updateShift, pushToast } = useApp()
  const [breakNote, setBreakNote] = useState('')
  const [notifStatus, setNotifStatus] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  )

  async function enableNotifications() {
    const res = await requestNotificationPermission()
    setNotifStatus(res)
    pushToast(res === 'granted' ? 'Break notifications enabled.' : `Notification permission: ${res}`)
  }

  const activeBreakElapsedMs = fatigue.activeBreak
    ? Math.max(0, nowMs - Date.parse(fatigue.activeBreak.startAt))
    : 0

  return (
    <div className="col" style={{ gap: 12 }}>
      {/* Mandatory Alpha Disclaimer */}
      <div className="card card--amber">
        <div className="row row--between">
          <strong>HR Fatigue Tracker — Alpha Aid Only</strong>
          <span className="pill pill--amber">Not a legal work diary</span>
        </div>
        <p className="xs muted">
          This tracker is an alpha/beta reminder aid only. Heavy Rigid (HR) drivers must verify all rest breaks against
          official NHVR Standard Hours rules and maintain their official work diary.
        </p>
      </div>

      {/* Live Countdown Card */}
      <div
        className={`card ${
          fatigue.alertState === 'due'
            ? 'card--red'
            : fatigue.alertState === 'soon'
              ? 'card--amber'
              : fatigue.alertState === 'on_break'
                ? 'card--green'
                : ''
        }`}
      >
        <div className="row row--between">
          <span className="small muted">{fatigue.nextBreakLabel}</span>
          <span
            className={`pill ${
              fatigue.alertState === 'due'
                ? 'pill--red'
                : fatigue.alertState === 'soon'
                  ? 'pill--amber'
                  : fatigue.alertState === 'on_break'
                    ? 'pill--green'
                    : 'pill--green'
            }`}
          >
            {fatigue.alertState === 'on_break'
              ? 'ON BREAK'
              : fatigue.alertState === 'due'
                ? 'BREAK DUE NOW'
                : fatigue.alertState === 'soon'
                  ? 'DUE IN ≤15 MIN'
                  : 'ON TRACK'}
          </span>
        </div>

        <div style={{ fontSize: 34, fontWeight: 900, letterSpacing: '0.02em' }} className="mono">
          {fatigue.activeBreak ? formatDuration(activeBreakElapsedMs) : formatCountdown(fatigue.countdownMs)}
        </div>

        <div className="grid-2">
          <div className="kpi">
            <span className="kpi__label">Break 1 (5h 15m)</span>
            <span className="kpi__val mono amber">{formatBrisbaneTime(fatigue.break1DueMs)}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Break 2 (+5h 15m)</span>
            <span className="kpi__val mono amber">{formatBrisbaneTime(fatigue.break2DueMs)}</span>
          </div>
        </div>

        {/* Break Start / Stop */}
        {fatigue.activeBreak ? (
          <button type="button" className="btn btn--green btn--lg btn--full" onClick={endBreak}>
            END BREAK (Rested {formatDuration(activeBreakElapsedMs)})
          </button>
        ) : (
          <div className="col">
            <input
              type="text"
              className="input"
              placeholder="Optional break location / note (e.g. BP Eagle Farm)"
              value={breakNote}
              onChange={(e) => setBreakNote(e.target.value)}
            />
            <button
              type="button"
              className="btn btn--primary btn--lg btn--full"
              onClick={() => {
                startBreak(breakNote)
                setBreakNote('')
              }}
            >
              START REST BREAK (≥15 min)
            </button>
          </div>
        )}
      </div>

      {/* Shift Start Time & Alerts */}
      <div className="card">
        <div className="row row--between">
          <h2>Shift Start (Australia/Brisbane)</h2>
          {notifStatus !== 'granted' && notifStatus !== 'unsupported' && (
            <button type="button" className="btn btn--sm btn--blue" onClick={enableNotifications}>
              Enable Alerts
            </button>
          )}
        </div>
        <div className="grid-2">
          <label className="field">
            <span className="field__label">Shift Start Time (Default 05:00)</span>
            <input
              type="time"
              className="input mono"
              value={state.shift.shiftStartHHMM}
              onChange={(e) => updateShift({ shiftStartHHMM: e.target.value })}
            />
          </label>
          <div className="field">
            <span className="field__label">Shift Totals</span>
            <div className="kpi" style={{ padding: '7px 10px' }}>
              <span className="xs">
                Work: <strong className="mono">{formatDuration(fatigue.totalWorkMs)}</strong> · Rest:{' '}
                <strong className="mono green">{formatDuration(fatigue.totalRestMs)}</strong>
              </span>
            </div>
          </div>
        </div>
        <p className="xs muted">
          Example: 5:00 AM start → Break 1 at 10:15 AM (5h 15m) → Break 2 at 3:30 PM (+5h 15m). Alerts fire 15 min before due and at due time.
        </p>
      </div>

      {/* NHVR Standard Hours Backstop */}
      <div className="card">
        <h2>NHVR Standard Hours (Solo Driver Backstop)</h2>
        <div className="col" style={{ gap: 10 }}>
          {fatigue.nhvrRules.map((r) => {
            const pct = Math.min(100, Math.round((r.workMs / r.maxWorkMs) * 100))
            const color = r.status === 'breach' ? 'var(--red)' : r.status === 'warning' ? 'var(--amber)' : 'var(--green)'
            return (
              <div key={r.key} className="col" style={{ gap: 4 }}>
                <div className="row row--between">
                  <strong className="small">{r.label}</strong>
                  <span
                    className={`pill ${
                      r.status === 'breach' ? 'pill--red' : r.status === 'warning' ? 'pill--amber' : 'pill--green'
                    }`}
                  >
                    {formatDuration(r.workMs)} / {formatDuration(r.maxWorkMs)}
                  </span>
                </div>
                <div className="bar">
                  <div className="bar__fill" style={{ width: `${pct}%`, background: color }} />
                </div>
                <div className="row row--between xs muted">
                  <span>{r.requirement}</span>
                  <span style={{ color }}>{r.message}</span>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Logged Breaks Today */}
      <div className="card">
        <h2>Logged Breaks ({state.breaks.length})</h2>
        {state.breaks.length === 0 ? (
          <p className="small muted">No breaks logged yet today.</p>
        ) : (
          <div className="col" style={{ gap: 6 }}>
            {state.breaks.map((b) => {
              const dur = (b.endAt ? Date.parse(b.endAt) : nowMs) - Date.parse(b.startAt)
              return (
                <div key={b.id} className="kpi">
                  <div className="row row--between">
                    <span className="mono small">
                      {formatBrisbaneTime(b.startAt)} → {b.endAt ? formatBrisbaneTime(b.endAt) : 'In progress'}
                    </span>
                    <div className="row">
                      <span className="pill pill--green">{formatDuration(dur)}</span>
                      <button type="button" className="btn btn--sm btn--ghost" onClick={() => deleteBreak(b.id)}>
                        ✕
                      </button>
                    </div>
                  </div>
                  {b.note && <span className="xs muted">{b.note}</span>}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
