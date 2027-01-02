import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../app/AppContext'
import { playChime, vibrate } from '../services/alerts'
import {
  bridgeSeverity,
  driverFlagToHazard,
  findNearbyLowBridges,
  formatClearance,
  useBridgeDataset,
  useBridgeFlags,
} from './bridgeStore'
import type { BridgeHazard, ProximityHit } from './bridgeStore'
import { BridgeFlagModal } from './BridgeFlagModal'

interface SimState {
  lat: number
  lng: number
  heading: number
  targetId: string
}

function offsetPoint(lat: number, lng: number, bearing: number, distM: number): { lat: number; lng: number } {
  const rad = (bearing * Math.PI) / 180
  const dLat = (distM * Math.cos(rad)) / 111320
  const dLng = (distM * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180))
  return { lat: lat + dLat, lng: lng + dLng }
}

/** Live low-bridge proximity alert. Shows a loud banner, chimes and vibrates at ~500 m and again at ~200 m. */
export function BridgeAlert({ dock }: { dock: HTMLElement | null }) {
  const { state, gpsPos } = useApp()
  const ds = useBridgeDataset()
  const flags = useBridgeFlags()
  const [sim, setSim] = useState<SimState | null>(null)
  const [dismissed, setDismissed] = useState<Record<string, number>>({})
  const [showFlag, setShowFlag] = useState(false)
  const [showSimPicker, setShowSimPicker] = useState(false)
  const lastFix = useRef<{ lat: number; lng: number } | null>(null)
  const derivedHeading = useRef<number | null>(null)
  const alerted = useRef<Map<string, number>>(new Map())

  const truck = state.settings.truckHeightM ?? 4.3
  const margin = state.settings.bridgeSafetyMarginM ?? 0.1

  const hazards: BridgeHazard[] = useMemo(() => {
    const base = ds?.hazards ?? []
    return [...base, ...flags.map(driverFlagToHazard)]
  }, [ds, flags])

  // Simulation steps toward the target every 1.5 s.
  useEffect(() => {
    if (!sim) return
    const target = hazards.find((h) => h.id === sim.targetId)
    if (!target) return
    const t = window.setInterval(() => {
      setSim((prev) => {
        if (!prev) return prev
        const next = offsetPoint(prev.lat, prev.lng, prev.heading, 60)
        const dLat = (target.lat - next.lat) * 111320
        const dLng = (target.lng - next.lng) * 111320 * Math.cos((next.lat * Math.PI) / 180)
        if (Math.hypot(dLat, dLng) < 40) return { ...prev, lat: target.lat, lng: target.lng }
        return { ...prev, lat: next.lat, lng: next.lng }
      })
    }, 1500)
    return () => window.clearInterval(t)
  }, [sim?.targetId, hazards])

  // Derive heading from successive GPS fixes when the device doesn't report one.
  let heading: number | null = null
  let pos: { lat: number; lng: number } | null = null
  if (sim) {
    pos = { lat: sim.lat, lng: sim.lng }
    heading = sim.heading
  } else if (gpsPos && state.settings.gpsTrackingEnabled) {
    pos = { lat: gpsPos.lat, lng: gpsPos.lng }
    const h = (gpsPos as unknown as { heading?: number | null }).heading
    if (h !== undefined && h !== null && Number.isFinite(h)) heading = h
    else {
      const prev = lastFix.current
      if (prev) {
        const dLat = (gpsPos.lat - prev.lat) * 111320
        const dLng = (gpsPos.lng - prev.lng) * 111320 * Math.cos((gpsPos.lat * Math.PI) / 180)
        if (Math.hypot(dLat, dLng) > 15) {
          derivedHeading.current = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360
          lastFix.current = { lat: gpsPos.lat, lng: gpsPos.lng }
        }
      } else {
        lastFix.current = { lat: gpsPos.lat, lng: gpsPos.lng }
      }
      heading = derivedHeading.current
    }
  }

  const hits: ProximityHit[] = pos ? findNearbyLowBridges(hazards, pos.lat, pos.lng, truck, margin, heading, 500) : []
  const top = hits.find((h) => (dismissed[h.hazard.id] ?? Infinity) > h.distanceM) ?? null
  const stage = top ? (top.distanceM <= 200 ? 2 : 1) : 0

  useEffect(() => {
    if (!top) return
    const prevStage = alerted.current.get(top.hazard.id) ?? 0
    if (stage > prevStage) {
      alerted.current.set(top.hazard.id, stage)
      if (state.settings.soundAlerts) playChime('urgent')
      if (state.settings.vibrateAlerts) vibrate(stage === 2 ? [500, 150, 500, 150, 500] : [350, 120, 350])
    }
  }, [top?.hazard.id, stage, state.settings.soundAlerts, state.settings.vibrateAlerts])

  // Forget alerts for structures that are now far away so they can alert again later.
  useEffect(() => {
    if (!pos) return
    for (const id of [...alerted.current.keys()]) {
      const h = hazards.find((x) => x.id === id)
      if (!h) continue
      const d = Math.hypot((h.lat - pos!.lat) * 111320, (h.lng - pos!.lng) * 111320 * Math.cos((pos!.lat * Math.PI) / 180))
      if (d > 800) alerted.current.delete(id)
    }
  }, [pos?.lat, pos?.lng, hazards])

  const simTargets = useMemo(() => {
    const names = ['The Underpass', 'Oxley Road', 'Quarry Road', 'Dunlop Terrace', 'Long Street East', 'Bridge Street']
    const picks: BridgeHazard[] = []
    for (const n of names) {
      const h = hazards.find((x) => x.road === n && x.clearanceM !== null && x.clearanceM < 4.3)
      if (h) picks.push(h)
    }
    return picks
  }, [hazards])

  function startSim(h: BridgeHazard) {
    const start = offsetPoint(h.lat, h.lng, 180, 700)
    alerted.current.clear()
    setDismissed({})
    setSim({ lat: start.lat, lng: start.lng, heading: 0, targetId: h.id })
    setShowSimPicker(false)
  }

  const sev = top ? bridgeSeverity(top.hazard.clearanceM, truck, margin) : 'ok'

  return (
    <>
      {top && (
        <div className={'bridge-banner ' + (stage === 2 ? 'bridge-banner--urgent' : '')} role="alert" aria-live="assertive">
          <div className="bridge-banner__main">
            <span className="bridge-banner__icon">⚠️</span>
            <div>
              <strong>
                LOW BRIDGE {top.ahead ? 'AHEAD' : 'NEARBY'}: {formatClearance(top.hazard.clearanceM)} clearance,{' '}
                {Math.round(top.distanceM / 10) * 10} m {top.ahead ? 'ahead' : 'away'}
              </strong>
              <div className="small">
                {top.hazard.road || 'Unnamed road'} · {top.hazard.overhead}
                {top.hazard.disagree ? ' · sources differ' : ''}
              </div>
              <div className="xs">
                Your truck {truck.toFixed(2)} m + {margin.toFixed(2)} m margin = {(truck + margin).toFixed(2)} m ·{' '}
                {top.hazard.clearanceSource}
                {hits.length > 1 ? ' · ' + (hits.length - 1) + ' more low structure(s) within 500 m' : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setDismissed((d) => ({ ...d, [top.hazard.id]: stage === 2 ? -1 : 200 }))}
          >
            Dismiss
          </button>
        </div>
      )}
      {sim && (
        <div className="bridge-sim xs">
          Simulation: driving north toward {hazards.find((h) => h.id === sim.targetId)?.road || 'low bridge'} ({sev === 'low' ? 'too low for this truck' : 'checking'})
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setSim(null)}>
            Stop simulation
          </button>
        </div>
      )}
      {dock && createPortal(
        <div className="bridge-tools">
          <button type="button" className="bridge-fab" onClick={() => setShowFlag(true)} title="Flag a low bridge here">
            🌉 Flag low bridge
          </button>
          {state.settings.simulationMode && !sim && (
            <button type="button" className="bridge-fab bridge-fab--sim" onClick={() => setShowSimPicker((v) => !v)}>
              ▶ Simulate bridge approach
            </button>
          )}
        </div>,
        dock,
      )}
      {showSimPicker && (
        <div className="bridge-sim-picker card">
          <strong>Simulate approaching a low bridge</strong>
          <p className="xs muted">Starts 700 m south and drives north toward the bridge. Alerts fire at about 500 m and 200 m.</p>
          <div className="col" style={{ gap: 6 }}>
            {simTargets.map((h) => (
              <button key={h.id} type="button" className="btn btn--sm" onClick={() => startSim(h)}>
                {h.road} · {formatClearance(h.clearanceM)}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setShowSimPicker(false)}>
            Close
          </button>
        </div>
      )}
      {showFlag && <BridgeFlagModal onClose={() => setShowFlag(false)} />}
    </>
  )
}
