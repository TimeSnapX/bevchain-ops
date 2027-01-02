import { useState } from 'react'
import type { StopRecord, WindowStrictness } from '../domain/types'
import { CATEGORY_LABELS } from '../domain/types'
import { formatDistance, getEffectiveCoords, googleMapsNavUrl, haversineMeters } from '../domain/geo'
import { diffMs, evaluateDeliveryWindow, formatBrisbaneTime, formatDuration } from '../domain/time'
import { useApp } from '../app/AppContext'
import { MudMapModal } from '../mud/MudMapModal'
import { hasMudMapContent, useMudMaps } from '../mud/mudStore'
import { StopBridgeDetails } from '../bridges/BridgeWarnings'

export function StopDetailModal({ stop, onClose }: { stop: StopRecord; onClose: () => void }) {
  const {
    state,
    gpsPos,
    nowMs,
    addStopToRun,
    flagStopLocation,
    removeFlaggedLocation,
    updateStopOverride,
    pushToast,
  } = useApp()

  const flagged = state.flaggedLocations[stop.id]
  const ov = state.stopOverrides[stop.id]
  const effective = getEffectiveCoords(stop, flagged)
  const distGpsM = gpsPos ? haversineMeters(gpsPos.lat, gpsPos.lng, effective.lat, effective.lng) : null

  const [winStart, setWinStart] = useState(stop.windowStart)
  const [winEnd, setWinEnd] = useState(stop.windowEnd)
  const [strictness, setStrictness] = useState<WindowStrictness>(stop.strictness)
  const [winNotes, setWinNotes] = useState(stop.windowNotes)
  const [radiusM, setRadiusM] = useState(String(ov?.geofenceRadiusM ?? state.settings.defaultGeofenceRadiusM))
  const [kegCustomer, setKegCustomer] = useState(stop.kegCustomer)

  const [flagLat, setFlagLat] = useState(flagged ? String(flagged.lat) : gpsPos ? gpsPos.lat.toFixed(6) : '')
  const [flagLng, setFlagLng] = useState(flagged ? String(flagged.lng) : gpsPos ? gpsPos.lng.toFixed(6) : '')
  const [flagNote, setFlagNote] = useState(flagged?.note ?? '')
  const [capturing, setCapturing] = useState(false)
  const [showMud, setShowMud] = useState(false)
  const mudMaps = useMudMaps()

  const winStatus = evaluateDeliveryWindow(state.shift.date, winStart, winEnd, strictness, nowMs)
  const stopHistory = [...state.runStops, ...state.completedHistory].filter((e) => e.stopId === stop.id && e.arrivedAt)

  function saveWindowAndSettings() {
    const r = Number.parseInt(radiusM, 10)
    updateStopOverride(stop.id, {
      windowStart: winStart,
      windowEnd: winEnd,
      strictness,
      windowNotes: winNotes,
      geofenceRadiusM: Number.isFinite(r) && r >= 30 && r <= 1000 ? r : state.settings.defaultGeofenceRadiusM,
      kegCustomer,
    })
    pushToast('Saved stop window & geofence settings.')
  }

  function captureGpsForFlag() {
    if (gpsPos) {
      setFlagLat(gpsPos.lat.toFixed(6))
      setFlagLng(gpsPos.lng.toFixed(6))
      pushToast(`Captured live GPS (±${Math.round(gpsPos.accuracy)} m)`)
      return
    }
    if (!('geolocation' in navigator)) {
      pushToast('Geolocation not available on this device.')
      return
    }
    setCapturing(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFlagLat(pos.coords.latitude.toFixed(6))
        setFlagLng(pos.coords.longitude.toFixed(6))
        setCapturing(false)
        pushToast(`Captured GPS (±${Math.round(pos.coords.accuracy)} m)`)
      },
      (err) => {
        setCapturing(false)
        pushToast(`GPS error: ${err.message}`)
      },
      { enableHighAccuracy: true, timeout: 12000 },
    )
  }

  function saveFlag() {
    const lat = Number.parseFloat(flagLat)
    const lng = Number.parseFloat(flagLng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      pushToast('Tap "Use My GPS" or enter valid lat/lng first.')
      return
    }
    flagStopLocation(stop, { lat, lng, accuracyM: gpsPos?.accuracy ?? null }, flagNote)
  }

  return (
    <>
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row row--between">
          <div className="col" style={{ gap: 2 }}>
            <h2>{stop.name}</h2>
            <span className="xs muted">
              {stop.id} · {CATEGORY_LABELS[stop.category]}
            </span>
          </div>
          <button type="button" className="btn btn--sm btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="small muted">{stop.address || `${stop.suburb} ${stop.state} ${stop.postcode}`}</div>

        <div className="row row--wrap">
          <span className="pill">{stop.distanceFromDepotKm} km from Eagle Farm</span>
          {distGpsM !== null && <span className="pill pill--blue">{formatDistance(distGpsM)} from you</span>}
          <span className={`pill ${effective.source === 'flagged' ? 'pill--green' : ''}`}>
            Pin: {effective.source} ({effective.lat.toFixed(5)}, {effective.lng.toFixed(5)})
          </span>
        </div>

        <div className="grid-2">
          <a
            href={googleMapsNavUrl(effective.lat, effective.lng, stop.name)}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn--blue"
          >
            Navigate (Maps)
          </a>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              addStopToRun(stop.id)
              onClose()
            }}
          >
            + Add to Run
          </button>
          <button type="button" className="btn btn--blue" onClick={() => setShowMud(true)}>
            {hasMudMapContent(mudMaps[stop.id]) ? '🗺 Mud Map' : 'Add / Update Mud Map'}
          </button>
        </div>

        <div className="divider" />
        <StopBridgeDetails stop={stop} />

        <div className="divider" />

        {/* Delivery Window & Geofence */}
        <div className="col">
          <div className="row row--between">
            <h3>Delivery Window & Geofence</h3>
            <span
              className={`pill ${
                winStatus.state === 'past'
                  ? 'pill--red'
                  : winStatus.state === 'ending_soon'
                    ? 'pill--amber'
                    : winStatus.strict
                      ? 'pill--amber'
                      : ''
              }`}
            >
              {winStatus.label}
            </span>
          </div>
          <div className="grid-2">
            <label className="field">
              <span className="field__label">Window Start</span>
              <input type="time" className="input" value={winStart} onChange={(e) => setWinStart(e.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">Window End</span>
              <input type="time" className="input" value={winEnd} onChange={(e) => setWinEnd(e.target.value)} />
            </label>
          </div>
          <div className="grid-2">
            <label className="field">
              <span className="field__label">Strictness</span>
              <select
                className="select"
                value={strictness}
                onChange={(e) => setStrictness(e.target.value as WindowStrictness)}
              >
                <option value="">Not set</option>
                <option value="strict">Strict (Coles / Liquorland)</option>
                <option value="standard">Standard</option>
                <option value="flexible">Flexible</option>
              </select>
            </label>
            <label className="field">
              <span className="field__label">Geofence Radius (m)</span>
              <input
                type="number"
                min={30}
                max={1000}
                step={10}
                className="input"
                value={radiusM}
                onChange={(e) => setRadiusM(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            <span className="field__label">Window / Dock Notes</span>
            <input
              type="text"
              className="input"
              placeholder="e.g. Reverse in off side street, call dock bell"
              value={winNotes}
              onChange={(e) => setWinNotes(e.target.value)}
            />
          </label>
          {stop.category === 'pub_club' && (
            <label className="field">
              <span className="field__label">BevChain Keg Customer (blank until confirmed)</span>
              <input
                type="text"
                className="input"
                placeholder="Leave blank until BevChain customer list arrives"
                value={kegCustomer}
                onChange={(e) => setKegCustomer(e.target.value)}
              />
            </label>
          )}
          <button type="button" className="btn btn--green btn--sm" onClick={saveWindowAndSettings}>
            Save Window & Geofence
          </button>
        </div>

        <div className="divider" />

        {/* In-field Coordinate Flagging */}
        <div className="col">
          <div className="row row--between">
            <h3>Flag Corrected Dock Location</h3>
            {flagged && <span className="pill pill--green">Flagged</span>}
          </div>
          <p className="xs muted">
            Standing at the real loading dock? Tap below to save your current GPS as the corrected dock pin.
          </p>
          <button type="button" className="btn btn--sm btn--blue" onClick={captureGpsForFlag} disabled={capturing}>
            {capturing ? 'Getting GPS…' : 'Use My Current GPS'}
          </button>
          <div className="grid-2">
            <label className="field">
              <span className="field__label">Dock Lat</span>
              <input
                type="text"
                inputMode="decimal"
                className="input mono"
                placeholder="-27.431600"
                value={flagLat}
                onChange={(e) => setFlagLat(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">Dock Lng</span>
              <input
                type="text"
                inputMode="decimal"
                className="input mono"
                placeholder="153.089000"
                value={flagLng}
                onChange={(e) => setFlagLng(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            <span className="field__label">Flag Note</span>
            <input
              type="text"
              className="input"
              placeholder="e.g. Actual truck dock entrance is off Creek Rd"
              value={flagNote}
              onChange={(e) => setFlagNote(e.target.value)}
            />
          </label>
          <div className="row">
            <button type="button" className="btn btn--primary btn--sm" onClick={saveFlag}>
              Save Flagged Location
            </button>
            {flagged && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => removeFlaggedLocation(stop.id)}
              >
                Clear Flag
              </button>
            )}
          </div>
        </div>

        {/* Stop history */}
        {stopHistory.length > 0 && (
          <>
            <div className="divider" />
            <div className="col">
              <h3>Recent Drops at This Stop ({stopHistory.length})</h3>
              {stopHistory.slice(0, 5).map((h) => (
                <div key={h.entryId} className="kpi">
                  <div className="row row--between xs">
                    <span>Arrived {formatBrisbaneTime(h.arrivedAt)}</span>
                    <span className="muted">
                      Wait {formatDuration(diffMs(h.arrivedAt, h.startedAt))} · Job{' '}
                      {formatDuration(diffMs(h.startedAt, h.finishedAt))}
                    </span>
                  </div>
                  <div className="xs muted">
                    CHEP {h.chepOff} off / {h.chepOn} on
                    {h.kegsDelivered > 0 || h.kegsEmptyPickup > 0
                      ? ` · Kegs ${h.kegsDelivered} del / ${h.kegsEmptyPickup} empty`
                      : ''}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
    {showMud && <MudMapModal stop={stop} startInEdit={!hasMudMapContent(mudMaps[stop.id])} onClose={() => setShowMud(false)} />}
    </>
  )
}
