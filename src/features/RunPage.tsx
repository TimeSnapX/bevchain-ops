import { useMemo, useState } from 'react'
import { CATEGORY_SHORT, EAGLE_FARM_DEPOT } from '../domain/types'
import type { StopRecord } from '../domain/types'
import { formatDistance, getEffectiveCoords, googleMapsNavUrl, haversineKm, haversineMeters } from '../domain/geo'
import { diffMs, evaluateDeliveryWindow, formatBrisbaneTime, formatDuration } from '../domain/time'
import { useApp } from '../app/AppContext'
import { StopDetailModal } from '../components/StopDetailModal'
import { MudMapModal } from '../mud/MudMapModal'
import { hasMudMapContent, useMudMaps } from '../mud/mudStore'
import { StopBridgeWarningBadge, StopBridgeDetails, BRIDGE_DISCLAIMER } from '../bridges/BridgeWarnings'

export function RunPage() {
  const {
    state,
    allStops,
    stopsById,
    nowMs,
    gpsPos,
    gpsError,
    addStopToRun,
    removeStopFromRun,
    moveRunStop,
    updateRunEntry,
    markArrived,
    markStarted,
    markFinished,
    markDeparted,
    completeAndArchiveRun,
    updateSettings,
  } = useApp()

  const [pickerStopId, setPickerStopId] = useState('')
  const [detailStop, setDetailStop] = useState<StopRecord | null>(null)
  const [mudStop, setMudStop] = useState<StopRecord | null>(null)
  const mudMaps = useMudMaps()
  const [showKegsOnNonPub, setShowKegsOnNonPub] = useState(false)

  // Current active drop = first un-departed stop in run
  const activeEntry = useMemo(() => state.runStops.find((e) => !e.departedAt) ?? null, [state.runStops])
  const activeStop = activeEntry ? stopsById.get(activeEntry.stopId) ?? null : null

  const activeCoords = useMemo(() => {
    if (!activeStop) return null
    return getEffectiveCoords(activeStop, state.flaggedLocations[activeStop.id])
  }, [activeStop, state.flaggedLocations])

  const activeRadiusM = activeStop
    ? state.stopOverrides[activeStop.id]?.geofenceRadiusM ?? state.settings.defaultGeofenceRadiusM
    : state.settings.defaultGeofenceRadiusM

  const distToActiveM = useMemo(() => {
    if (!gpsPos || !activeCoords) return null
    return haversineMeters(gpsPos.lat, gpsPos.lng, activeCoords.lat, activeCoords.lng)
  }, [gpsPos, activeCoords])

  // Total run distance starting from Eagle Farm Depot
  const totalRunKm = useMemo(() => {
    let prevLat = EAGLE_FARM_DEPOT.lat
    let prevLng = EAGLE_FARM_DEPOT.lng
    let sum = 0
    for (const e of state.runStops) {
      const s = stopsById.get(e.stopId)
      if (!s) continue
      const c = getEffectiveCoords(s, state.flaggedLocations[s.id])
      sum += haversineKm(prevLat, prevLng, c.lat, c.lng)
      prevLat = c.lat
      prevLng = c.lng
    }
    return Math.round(sum * 10) / 10
  }, [state.runStops, state.flaggedLocations, stopsById])

  const deliverableStops = useMemo(() => allStops.filter((s) => s.category !== 'depot'), [allStops])

  const activeChepDiff = activeEntry ? activeEntry.chepOff - activeEntry.chepOn : 0
  const activeWin =
    activeStop
      ? evaluateDeliveryWindow(
          state.shift.date,
          activeStop.windowStart,
          activeStop.windowEnd,
          activeStop.strictness,
          nowMs,
        )
      : null

  const liveWaitMs =
    activeEntry?.arrivedAt && !activeEntry.startedAt
      ? Math.max(0, nowMs - Date.parse(activeEntry.arrivedAt))
      : diffMs(activeEntry?.arrivedAt ?? null, activeEntry?.startedAt ?? null)

  const liveJobMs =
    activeEntry?.startedAt && !activeEntry.finishedAt
      ? Math.max(0, nowMs - Date.parse(activeEntry.startedAt))
      : diffMs(activeEntry?.startedAt ?? null, activeEntry?.finishedAt ?? null)

  return (
    <div className="col" style={{ gap: 12 }}>
      {/* GPS Geofence Auto-Arrival Control Strip */}
      <div className={`card ${state.settings.gpsTrackingEnabled ? 'card--green' : 'card--amber'}`}>
        <div className="row row--between row--wrap">
          <div className="col" style={{ gap: 2 }}>
            <div className="row">
              <strong>GPS Geofence Auto-Arrival</strong>
              <span className={`pill ${state.settings.gpsTrackingEnabled ? 'pill--green' : 'pill--amber'}`}>
                {state.settings.gpsTrackingEnabled ? 'WATCHING' : 'PAUSED'}
              </span>
            </div>
            <span className="xs muted">
              Radius: {activeRadiusM} m · Auto-logs Arrival & Departure · Manual Start & Finished
            </span>
          </div>
          <button
            type="button"
            className={`btn btn--sm ${state.settings.gpsTrackingEnabled ? 'btn--ghost' : 'btn--green'}`}
            onClick={() => updateSettings({ gpsTrackingEnabled: !state.settings.gpsTrackingEnabled })}
          >
            {state.settings.gpsTrackingEnabled ? 'Pause GPS' : 'Start GPS Watch'}
          </button>
        </div>

        <div className="row row--wrap xs">
          {gpsPos ? (
            <>
              <span className="pill pill--blue mono">
                GPS ±{Math.round(gpsPos.accuracy)} m
                {gpsPos.speedKmh !== null ? ` · ${Math.round(gpsPos.speedKmh)} km/h` : ''}
              </span>
              {distToActiveM !== null && (
                <span className={`pill ${distToActiveM <= activeRadiusM ? 'pill--green' : ''}`}>
                  Next stop: {formatDistance(distToActiveM)}
                  {distToActiveM <= activeRadiusM ? ' (INSIDE GEOFENCE)' : ''}
                </span>
              )}
            </>
          ) : gpsError ? (
            <span className="red">{gpsError}</span>
          ) : (
            <span className="muted">Tap Start GPS Watch in the cab for automatic arrival detection.</span>
          )}
        </div>
      </div>

      {/* Active Drop Card */}
      {activeEntry && activeStop && activeCoords && (
        <div className="card card--amber">
          <div className="row row--between">
            <span className="pill pill--amber">
              ACTIVE DROP #{activeEntry.sequence} of {state.runStops.length}
            </span>
            <span className="pill">{CATEGORY_SHORT[activeStop.category]}</span>
          </div>

          <div className="col" style={{ gap: 2 }}>
            <h1>{activeStop.name}</h1>
            <span className="small muted">{activeStop.address || activeStop.suburb}</span>
          </div>

          {/* Delivery Window status */}
          {activeWin && (
            <div className="row row--wrap">
              <span
                className={`pill ${
                  activeWin.state === 'past'
                    ? 'pill--red'
                    : activeWin.state === 'ending_soon'
                      ? 'pill--amber'
                      : activeWin.strict
                        ? 'pill--amber'
                        : 'pill--green'
                }`}
              >
                {activeWin.label}
              </span>
              <span className="pill">{activeStop.distanceFromDepotKm} km from depot</span>
              {activeCoords.source === 'flagged' && <span className="pill pill--green">Flagged dock pin</span>}
            </div>
          )}

          <StopBridgeWarningBadge stopId={activeStop.id} compact={false} />

          {/* Navigate + Flag quick actions */}
          <div className="grid-2">
            <a
              href={googleMapsNavUrl(activeCoords.lat, activeCoords.lng, activeStop.name)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn--blue"
            >
              Navigate (Maps)
            </a>
            <button type="button" className="btn" onClick={() => setDetailStop(activeStop)}>
              Flag / Window
            </button>
            <button type="button" className="btn btn--blue" onClick={() => setMudStop(activeStop)}>
              {hasMudMapContent(mudMaps[activeStop.id]) ? '🗺 Mud Map' : 'Add / Update Mud Map'}
            </button>
          </div>

          <div className="divider" />

          {/* 4-Stage Drop Workflow: Auto-Arrival -> Manual Start -> Manual Finished -> Auto-Departure */}
          <div className="grid-2">
            <div className="kpi">
              <span className="kpi__label">1. Arrival ({activeEntry.arrivalMethod ?? 'auto GPS'})</span>
              <span className="kpi__val mono">{formatBrisbaneTime(activeEntry.arrivedAt)}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Dock Wait (Arr → Start)</span>
              <span className="kpi__val mono amber">{formatDuration(liveWaitMs)}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">2. Started (Manual)</span>
              <span className="kpi__val mono">{formatBrisbaneTime(activeEntry.startedAt)}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Job Time (Start → Fin)</span>
              <span className="kpi__val mono green">{formatDuration(liveJobMs)}</span>
            </div>
          </div>

          {/* Primary Cab Action Button */}
          {!activeEntry.arrivedAt && (
            <div className="col">
              <button
                type="button"
                className="btn btn--lg btn--full"
                onClick={() => markArrived(activeEntry.entryId, state.settings.simulationMode ? 'sim' : 'manual')}
              >
                {state.settings.simulationMode ? 'Simulate GPS Auto-Arrival' : 'Waiting for GPS Arrival (Tap for Manual)'}
              </button>
            </div>
          )}

          {activeEntry.arrivedAt && !activeEntry.startedAt && (
            <button
              type="button"
              className="btn btn--primary btn--lg btn--full"
              onClick={() => markStarted(activeEntry.entryId)}
            >
              START JOB (Dock Clear)
            </button>
          )}

          {activeEntry.startedAt && !activeEntry.finishedAt && (
            <button
              type="button"
              className="btn btn--green btn--lg btn--full"
              onClick={() => markFinished(activeEntry.entryId)}
            >
              FINISHED JOB
            </button>
          )}

          {activeEntry.finishedAt && !activeEntry.departedAt && (
            <button
              type="button"
              className="btn btn--blue btn--lg btn--full"
              onClick={() => markDeparted(activeEntry.entryId, state.settings.simulationMode ? 'sim' : 'manual')}
            >
              {state.settings.simulationMode
                ? 'Simulate GPS Auto-Departure → Next Stop'
                : 'Auto-Departing on Geofence Exit (Tap for Manual)'}
            </button>
          )}

          <div className="divider" />

          {/* CHEP In / Out */}
          <div className="col">
            <div className="row row--between">
              <h3>CHEP Pallets</h3>
              {activeChepDiff !== 0 ? (
                <span className="pill pill--red">
                  CHEP DOCKET REQUIRED ({activeChepDiff > 0 ? `+${activeChepDiff}` : activeChepDiff})
                </span>
              ) : (
                <span className="pill pill--green">Balanced (0 diff)</span>
              )}
            </div>

            <div className="grid-2">
              <div className="field">
                <span className="field__label">Delivered (Off)</span>
                <div className="stepper">
                  <button
                    type="button"
                    className="stepper__btn"
                    onClick={() => updateRunEntry(activeEntry.entryId, { chepOff: Math.max(0, activeEntry.chepOff - 1) })}
                  >
                    −
                  </button>
                  <span className="stepper__val">{activeEntry.chepOff}</span>
                  <button
                    type="button"
                    className="stepper__btn"
                    onClick={() => updateRunEntry(activeEntry.entryId, { chepOff: activeEntry.chepOff + 1 })}
                  >
                    +
                  </button>
                </div>
              </div>
              <div className="field">
                <span className="field__label">Returned (On)</span>
                <div className="stepper">
                  <button
                    type="button"
                    className="stepper__btn"
                    onClick={() => updateRunEntry(activeEntry.entryId, { chepOn: Math.max(0, activeEntry.chepOn - 1) })}
                  >
                    −
                  </button>
                  <span className="stepper__val">{activeEntry.chepOn}</span>
                  <button
                    type="button"
                    className="stepper__btn"
                    onClick={() => updateRunEntry(activeEntry.entryId, { chepOn: activeEntry.chepOn + 1 })}
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            {activeChepDiff !== 0 && (
              <div className="card card--red" style={{ padding: 10 }}>
                <strong className="red">CHEP Docket Required</strong>
                <span className="xs">
                  Customer: <strong>{activeStop.name}</strong> · Diff:{' '}
                  <strong>{activeChepDiff > 0 ? `+${activeChepDiff} off` : `${activeChepDiff} extra returned`}</strong> ·{' '}
                  {formatBrisbaneTime(nowMs)}
                </span>
                <div className="grid-2">
                  <input
                    type="text"
                    className="input"
                    placeholder="CHEP Docket #"
                    value={activeEntry.chepDocketRef}
                    onChange={(e) => updateRunEntry(activeEntry.entryId, { chepDocketRef: e.target.value })}
                  />
                  <input
                    type="text"
                    className="input"
                    placeholder="Driver / Receiver sign-off"
                    value={activeEntry.chepSignOff}
                    onChange={(e) => updateRunEntry(activeEntry.entryId, { chepSignOff: e.target.value })}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Metro Kegs (automatic for pubs/clubs, optional toggle otherwise) */}
          {(activeStop.category === 'pub_club' || showKegsOnNonPub) ? (
            <>
              <div className="divider" />
              <div className="col">
                <div className="row row--between">
                  <h3>Metro Kegs</h3>
                  <span className="xs muted">Keg customer blank until BevChain data</span>
                </div>
                <div className="grid-2">
                  <div className="field">
                    <span className="field__label">Kegs Delivered</span>
                    <div className="stepper">
                      <button
                        type="button"
                        className="stepper__btn"
                        onClick={() =>
                          updateRunEntry(activeEntry.entryId, { kegsDelivered: Math.max(0, activeEntry.kegsDelivered - 1) })
                        }
                      >
                        −
                      </button>
                      <span className="stepper__val">{activeEntry.kegsDelivered}</span>
                      <button
                        type="button"
                        className="stepper__btn"
                        onClick={() => updateRunEntry(activeEntry.entryId, { kegsDelivered: activeEntry.kegsDelivered + 1 })}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="field">
                    <span className="field__label">Empty Kegs Pickup</span>
                    <div className="stepper">
                      <button
                        type="button"
                        className="stepper__btn"
                        onClick={() =>
                          updateRunEntry(activeEntry.entryId, {
                            kegsEmptyPickup: Math.max(0, activeEntry.kegsEmptyPickup - 1),
                          })
                        }
                      >
                        −
                      </button>
                      <span className="stepper__val">{activeEntry.kegsEmptyPickup}</span>
                      <button
                        type="button"
                        className="stepper__btn"
                        onClick={() =>
                          updateRunEntry(activeEntry.entryId, { kegsEmptyPickup: activeEntry.kegsEmptyPickup + 1 })
                        }
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
                <input
                  type="text"
                  className="input"
                  placeholder="Keg customer flag / ref (blank until real BevChain data)"
                  value={activeEntry.kegCustomer}
                  onChange={(e) => updateRunEntry(activeEntry.entryId, { kegCustomer: e.target.value })}
                />
              </div>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={() => setShowKegsOnNonPub(true)}
            >
              + Show Metro Keg Counters
            </button>
          )}
        </div>
      )}

      {/* E-Run Sheet Builder (Placeholder) */}
      <div className="card">
        <div className="row row--between row--wrap">
          <div>
            <h2>Today&apos;s E-Run Sheet</h2>
            <p className="xs muted">
              Placeholder run builder — real BevChain e-run sheet data format coming 2 Jan 2027.
            </p>
          </div>
          <span className="pill">{totalRunKm} km from Eagle Farm</span>
        </div>

        <div className="row">
          <select
            className="select"
            value={pickerStopId}
            onChange={(e) => setPickerStopId(e.target.value)}
            aria-label="Pick a stop to add to run"
          >
            <option value="">Select stop to add…</option>
            {deliverableStops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({CATEGORY_SHORT[s.category]} · {s.distanceFromDepotKm} km)
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!pickerStopId}
            onClick={() => {
              if (!pickerStopId) return
              addStopToRun(pickerStopId)
              setPickerStopId('')
            }}
          >
            + Add
          </button>
        </div>

        {state.runStops.length === 0 ? (
          <p className="small muted">
            No stops in today&apos;s run yet. Pick stops above or tap <strong>+ Run</strong> from the Stops tab.
          </p>
        ) : (
          <div className="col" style={{ gap: 8 }}>
            {state.runStops.map((entry, idx) => {
              const s = stopsById.get(entry.stopId)
              const done = Boolean(entry.departedAt)
              const isCurrent = activeEntry?.entryId === entry.entryId
              const chepDiff = entry.chepOff - entry.chepOn
              return (
                <div
                  key={entry.entryId}
                  className="kpi"
                  style={{
                    borderColor: isCurrent ? 'var(--amber)' : done ? 'var(--green)' : 'var(--border)',
                  }}
                >
                  <div className="row row--between">
                    <div className="row" style={{ minWidth: 0 }}>
                      <span className={`pill ${done ? 'pill--green' : isCurrent ? 'pill--amber' : ''}`}>
                        #{entry.sequence}
                      </span>
                      <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s?.name ?? entry.stopId}
                      </strong>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost"
                        disabled={idx === 0}
                        onClick={() => moveRunStop(entry.entryId, -1)}
                        aria-label="Move up"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost"
                        disabled={idx === state.runStops.length - 1}
                        onClick={() => moveRunStop(entry.entryId, 1)}
                        aria-label="Move down"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost"
                        onClick={() => removeStopFromRun(entry.entryId)}
                        aria-label="Remove stop"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  {entry.arrivedAt && (!isCurrent || entry.departedAt) && !entry.finishedAt && (
                    <div className="grid-2" style={{ marginTop: 8 }}>
                      {!entry.startedAt ? (
                        <button type="button" className="btn btn--primary" onClick={() => markStarted(entry.entryId)}>START JOB</button>
                      ) : (
                        <button type="button" className="btn btn--green" onClick={() => markFinished(entry.entryId)}>FINISHED JOB</button>
                      )}
                    </div>
                  )}
                  <div className="row row--wrap xs muted">
                    {entry.arrivedAt ? (
                      <>
                        <span>Arr {formatBrisbaneTime(entry.arrivedAt)}</span>
                        <span>Wait {formatDuration(diffMs(entry.arrivedAt, entry.startedAt))}</span>
                        <span>Job {formatDuration(diffMs(entry.startedAt, entry.finishedAt))}</span>
                        <span>
                          On-site {formatDuration(diffMs(entry.arrivedAt, entry.departedAt ?? entry.finishedAt))}
                        </span>
                      </>
                    ) : (
                      <span>Pending · {s?.distanceFromDepotKm ?? '?'} km from depot</span>
                    )}
                    {chepDiff !== 0 && <span className="red">CHEP Docket ({chepDiff > 0 ? `+${chepDiff}` : chepDiff})</span>}
                    {s && <StopBridgeWarningBadge stopId={s.id} />}
                  </div>
                </div>
              )
            })}

            <div className="row row--between">
              <span className="xs muted">
                {state.runStops.filter((e) => e.departedAt).length} / {state.runStops.length} completed
              </span>
              <button type="button" className="btn btn--sm btn--green" onClick={completeAndArchiveRun}>
                Archive Run to History
              </button>
            </div>
          </div>
        )}
      </div>

      {activeStop && (
        <div className="card">
          <StopBridgeDetails stop={activeStop} />
        </div>
      )}
      <p className="xs muted">{BRIDGE_DISCLAIMER}</p>

      {detailStop && <StopDetailModal stop={detailStop} onClose={() => setDetailStop(null)} />}
      {mudStop && <MudMapModal stop={mudStop} startInEdit={false} onClose={() => setMudStop(null)} />}
    </div>
  )
}
