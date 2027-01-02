import { useApp } from '../app/AppContext'
import {
  SEVERITY_COLORS,
  bridgeSeverity,
  formatClearance,
  hazardIndex,
  lowBridgesNearStop,
  stopBridgeWarning,
  stopWarningText,
  useBridgeDataset,
} from './bridgeStore'
import type { StopRecord } from '../domain/types'
import { getEffectiveCoords } from '../domain/geo'

export const BRIDGE_DISCLAIMER =
  'Alpha aid only: low-bridge data may be incomplete or out of date. Always obey the posted clearance signs and check the NHVR route planner before driving.'

export function useStopBridgeWarning(stopId: string) {
  const { state } = useApp()
  const ds = useBridgeDataset()
  return stopBridgeWarning(ds, stopId, state.settings.truckHeightM ?? 4.3, state.settings.bridgeSafetyMarginM ?? 0.1)
}

export function StopBridgeWarningBadge({ stopId, compact = true }: { stopId: string; compact?: boolean }) {
  const w = useStopBridgeWarning(stopId)
  if (!w) return null
  return (
    <span className={'pill bridge-warn ' + (compact ? 'xs' : 'small')} title={w.hazard.road + ' · ' + w.hazard.overhead}>
      {stopWarningText(w)}
    </span>
  )
}

export function StopBridgeDetails({ stop }: { stop: StopRecord }) {
  const { state } = useApp()
  const ds = useBridgeDataset()
  const truck = state.settings.truckHeightM ?? 4.3
  const margin = state.settings.bridgeSafetyMarginM ?? 0.1
  const eff = getEffectiveCoords(stop, state.flaggedLocations[stop.id])
  const near = lowBridgesNearStop(ds, eff.lat, eff.lng, 1000)
  const info = ds?.stops[stop.id]
  const routeHazard = info?.route ? hazardIndex(ds!).get(info.route.id) : undefined
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row row--between">
        <h3>🌉 Low bridges</h3>
        <span className="xs muted">
          Truck {(truck + margin).toFixed(2)} m incl. margin
        </span>
      </div>
      {near.length === 0 ? (
        <p className="xs muted">No structure under 4.3 m recorded within 1 km of this stop.</p>
      ) : (
        <div className="col" style={{ gap: 4 }}>
          {near.slice(0, 6).map(({ hazard, distanceM }) => {
            const sev = bridgeSeverity(hazard.clearanceM, truck, margin)
            return (
              <div key={hazard.id} className="row row--between xs">
                <span>
                  <span className="bridge-dot" style={{ background: SEVERITY_COLORS[sev] }} />{' '}
                  <strong>{formatClearance(hazard.clearanceM)}</strong> · {hazard.road || 'Unnamed road'} · {hazard.overhead}
                </span>
                <span className="muted">{Math.round(distanceM)} m</span>
              </div>
            )
          })}
        </div>
      )}
      {routeHazard && info?.route && (
        <p className="xs">
          Lowest structure under 4.3 m on the driving route from Eagle Farm: <strong>{formatClearance(routeHazard.clearanceM)}</strong> ·{' '}
          {routeHazard.road || 'Unnamed road'} · {routeHazard.overhead} ({info.route.n} route{info.route.n === 1 ? '' : 's'} checked)
        </p>
      )}
      <p className="xs muted">{BRIDGE_DISCLAIMER}</p>
    </div>
  )
}
