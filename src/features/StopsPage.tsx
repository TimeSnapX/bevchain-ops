import { useMemo, useState } from 'react'
import type { StopCategory, StopRecord } from '../domain/types'
import { CATEGORY_SHORT } from '../domain/types'
import { downloadTextFile, exportFlaggedCsv, parseMasterStopsCsv } from '../domain/csv'
import { formatDistance, getEffectiveCoords, googleMapsNavUrl, haversineMeters } from '../domain/geo'
import { evaluateDeliveryWindow } from '../domain/time'
import { useApp } from '../app/AppContext'
import { StopsMap } from '../components/StopsMap'
import { StopDetailModal } from '../components/StopDetailModal'
import { MudMapModal } from '../mud/MudMapModal'
import { hasMudMapContent, useMudMaps } from '../mud/mudStore'
import { StopBridgeWarningBadge, BRIDGE_DISCLAIMER } from '../bridges/BridgeWarnings'
import {
  driverFlagToHazard,
  stopBridgeWarning,
  useBridgeDataset,
  useBridgeFlags,
} from '../bridges/bridgeStore'

type ViewMode = 'list' | 'map' | 'flagged'
type SortKey = 'depot' | 'gps' | 'name' | 'category'
type FilterCat = 'all' | StopCategory | 'flagged' | 'has_mud' | 'needs_mud' | 'low_bridge'

const FILTER_CHIPS: Array<{ key: FilterCat; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'depot', label: 'Depot' },
  { key: 'coles', label: 'Coles' },
  { key: 'coles_liquorland', label: 'Coles LL' },
  { key: 'liquorland', label: 'Liquorland' },
  { key: 'first_choice', label: 'First Choice' },
  { key: 'vintage_cellars', label: 'Vintage' },
  { key: 'pub_club', label: 'Pub / Club' },
  { key: 'flagged', label: 'Flagged' },
  { key: 'has_mud', label: 'Has mud map' },
  { key: 'needs_mud', label: 'Needs mud map' },
  { key: 'low_bridge', label: '⚠ Low bridge nearby' },
]

export function StopsPage() {
  const {
    state,
    dataset,
    allStops,
    gpsPos,
    nowMs,
    addStopToRun,
    removeFlaggedLocation,
    importCustomStops,
    pushToast,
    updateSettings,
  } = useApp()

  const [view, setView] = useState<ViewMode>('list')
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<FilterCat>('all')
  const [sortBy, setSortBy] = useState<SortKey>('depot')
  const [selectedStop, setSelectedStop] = useState<StopRecord | null>(null)
  const [mudStop, setMudStop] = useState<{ stop: StopRecord; edit: boolean } | null>(null)
  const mudMaps = useMudMaps()
  const bridgeDs = useBridgeDataset()
  const bridgeFlags = useBridgeFlags()
  const [showAllBridges, setShowAllBridges] = useState(true)
  const truckH = state.settings.truckHeightM ?? 4.3
  const bridgeMargin = state.settings.bridgeSafetyMarginM ?? 0.1
  const bridgeHazards = useMemo(
    () => [...(bridgeDs?.hazards ?? []), ...bridgeFlags.map(driverFlagToHazard)],
    [bridgeDs, bridgeFlags],
  )

  const flaggedList = useMemo(() => Object.values(state.flaggedLocations), [state.flaggedLocations])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = allStops.filter((s) => {
      if (cat === 'flagged' && !state.flaggedLocations[s.id]) return false
      if (cat === 'has_mud' && !hasMudMapContent(mudMaps[s.id])) return false
      if (cat === 'needs_mud' && hasMudMapContent(mudMaps[s.id])) return false
      if (cat === 'low_bridge' && !stopBridgeWarning(bridgeDs, s.id, truckH, bridgeMargin)) return false
      if (cat !== 'all' && cat !== 'flagged' && cat !== 'has_mud' && cat !== 'needs_mud' && cat !== 'low_bridge' && s.category !== cat) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.suburb.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.notes.toLowerCase().includes(q)
      )
    })

    return [...list].sort((a, b) => {
      // Keep Eagle Farm Depot pinned first when sorting by depot
      if (sortBy === 'depot') {
        if (a.category === 'depot') return -1
        if (b.category === 'depot') return 1
        return a.distanceFromDepotKm - b.distanceFromDepotKm
      }
      if (sortBy === 'gps' && gpsPos) {
        const ca = getEffectiveCoords(a, state.flaggedLocations[a.id])
        const cb = getEffectiveCoords(b, state.flaggedLocations[b.id])
        return (
          haversineMeters(gpsPos.lat, gpsPos.lng, ca.lat, ca.lng) -
          haversineMeters(gpsPos.lat, gpsPos.lng, cb.lat, cb.lng)
        )
      }
      if (sortBy === 'category') {
        return a.category.localeCompare(b.category) || a.name.localeCompare(b.name)
      }
      return a.name.localeCompare(b.name)
    })
  }, [allStops, cat, gpsPos, query, sortBy, state.flaggedLocations, mudMaps, bridgeDs, truckH, bridgeMargin])

  const activeRunStopId = state.runStops.find((e) => !e.departedAt)?.stopId ?? null

  async function handleImportStopsFile(file: File) {
    try {
      const text = await file.text()
      let parsed: StopRecord[] = []
      if (file.name.toLowerCase().endsWith('.json')) {
        const json = JSON.parse(text)
        parsed = Array.isArray(json) ? json : Array.isArray(json.stops) ? json.stops : []
      } else {
        parsed = parseMasterStopsCsv(text)
      }
      if (parsed.length === 0) {
        pushToast('No valid stops found in file.')
        return
      }
      importCustomStops(parsed, true)
    } catch {
      pushToast('Failed to read stops file.')
    }
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      {/* Dataset status banner */}
      {dataset?.isSample && state.customStops.length === 0 ? (
        <div className="card card--amber">
          <div className="row row--between row--wrap">
            <div>
              <strong>Sample SEQ Dataset ({allStops.length} stops)</strong>
              <p className="xs muted" style={{ marginTop: 2 }}>
                Full SEQ master delivery list is being compiled. You can drop in the real CSV/JSON here anytime.
              </p>
            </div>
            <label className="btn btn--sm btn--primary" style={{ cursor: 'pointer' }}>
              Import CSV / JSON
              <input
                type="file"
                accept=".csv,.json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleImportStopsFile(f)
                  e.target.value = ''
                }}
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="row row--between xs muted">
          <span>
            Master Delivery List: <strong>{allStops.length}</strong> SEQ stops (Eagle Farm base)
          </span>
          <label style={{ color: 'var(--blue)', cursor: 'pointer', fontWeight: 700 }}>
            Import CSV/JSON
            <input
              type="file"
              accept=".csv,.json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleImportStopsFile(f)
                e.target.value = ''
              }}
            />
          </label>
        </div>
      )}

      {/* View toggle */}
      <div className="grid-3">
        <button
          type="button"
          className={`btn btn--sm ${view === 'list' ? 'btn--primary' : ''}`}
          onClick={() => setView('list')}
        >
          List ({filtered.length})
        </button>
        <button
          type="button"
          className={`btn btn--sm ${view === 'map' ? 'btn--primary' : ''}`}
          onClick={() => setView('map')}
        >
          Map
        </button>
        <button
          type="button"
          className={`btn btn--sm ${view === 'flagged' ? 'btn--primary' : ''}`}
          onClick={() => setView('flagged')}
        >
          Flagged ({flaggedList.length})
        </button>
      </div>

      {view !== 'flagged' && (
        <>
          <div className="row">
            <input
              type="search"
              className="input"
              placeholder="Search store, suburb, ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className="select"
              style={{ width: 'auto', minWidth: 132 }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort stops"
            >
              <option value="depot">Depot dist</option>
              <option value="gps" disabled={!gpsPos}>
                {gpsPos ? 'My GPS dist' : 'GPS (off)'}
              </option>
              <option value="name">Name A–Z</option>
              <option value="category">Category</option>
            </select>
          </div>

          <div className="chip-bar">
            {FILTER_CHIPS.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`chip ${cat === c.key ? 'chip--active' : ''}`}
                onClick={() => setCat(c.key)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </>
      )}

      {view === 'map' && (
        <div className="card">
          <StopsMap
            stops={filtered.slice(0, 300)}
            flaggedLocations={state.flaggedLocations}
            gpsPos={gpsPos}
            activeStopId={activeRunStopId}
            geofenceRadiusM={state.settings.defaultGeofenceRadiusM}
            onSelectStop={setSelectedStop}
            bridgeLayer={state.settings.showBridgeLayer ?? true}
            bridgeHazards={bridgeHazards}
            truckHeightM={truckH}
            bridgeMarginM={bridgeMargin}
            showAllBridges={showAllBridges}
          />
          <div className="row row--wrap" style={{ marginTop: 6 }}>
            <label className="check-item">
              <input
                type="checkbox"
                checked={state.settings.showBridgeLayer ?? true}
                onChange={(e) => updateSettings({ showBridgeLayer: e.target.checked })}
              />
              <span className="small">🌉 Bridges layer</span>
            </label>
            <label className="check-item">
              <input type="checkbox" checked={showAllBridges} onChange={(e) => setShowAllBridges(e.target.checked)} />
              <span className="small">Show higher clearances & car park entries</span>
            </label>
          </div>
          <p className="xs muted">
            Bridge markers show clearance in metres: <span style={{ color: '#ff3b30' }}>red</span> = below truck{' '}
            {truckH.toFixed(2)} m + {bridgeMargin.toFixed(2)} m margin, <span style={{ color: '#ff9500' }}>orange</span> = within 0.3 m
            above that, grey = higher, purple ? = clearance unknown. Tap a marker for road, overhead type and source.
          </p>
          <p className="xs muted">{BRIDGE_DISCLAIMER}</p>
          <p className="xs muted">
            Tap any pin for Navigate or Details. OpenStreetMap tiles are cached automatically by the service worker for offline cab use.
          </p>
        </div>
      )}

      {view === 'list' && (
        <div className="col" style={{ gap: 8 }}>
          {filtered.slice(0, 150).map((stop) => {
            const flagged = state.flaggedLocations[stop.id]
            const eff = getEffectiveCoords(stop, flagged)
            const distGps = gpsPos ? haversineMeters(gpsPos.lat, gpsPos.lng, eff.lat, eff.lng) : null
            const win = evaluateDeliveryWindow(state.shift.date, stop.windowStart, stop.windowEnd, stop.strictness, nowMs)
            return (
              <div key={stop.id} className={`card ${stop.category === 'depot' ? 'card--amber' : ''}`}>
                <div className="row row--between">
                  <div className="col" style={{ gap: 2, minWidth: 0 }}>
                    <strong>{stop.name}</strong>
                    <span className="xs muted">{stop.address || `${stop.suburb} ${stop.state}`}</span>
                  </div>
                  <span className="pill">{CATEGORY_SHORT[stop.category]}</span>
                </div>

                <div className="row row--wrap">
                  <span className="pill">{stop.distanceFromDepotKm} km depot</span>
                  {distGps !== null && <span className="pill pill--blue">{formatDistance(distGps)} away</span>}
                  {stop.strictness === 'strict' && (
                    <span
                      className={`pill ${
                        win.state === 'past' ? 'pill--red' : win.state === 'ending_soon' ? 'pill--amber' : 'pill--amber'
                      }`}
                    >
                      {win.label}
                    </span>
                  )}
                  {hasMudMapContent(mudMaps[stop.id]) && <span className="pill pill--blue">🗺 Mud map</span>}
                  <StopBridgeWarningBadge stopId={stop.id} />
                  {flagged ? (
                    <span className="pill pill--green">Flagged dock pin</span>
                  ) : (
                    <span className="pill">{stop.dockStatus || 'store pin'}</span>
                  )}
                </div>

                <div className="row row--wrap">
                  <a
                    href={googleMapsNavUrl(eff.lat, eff.lng, stop.name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--sm btn--blue"
                  >
                    Navigate
                  </a>
                  {stop.category !== 'depot' && (
                    <button type="button" className="btn btn--sm btn--primary" onClick={() => addStopToRun(stop.id)}>
                      + Run
                    </button>
                  )}
                  <button type="button" className="btn btn--sm" onClick={() => setSelectedStop(stop)}>
                    Flag / Details
                  </button>
                  <button
                    type="button"
                    className={`btn btn--sm ${hasMudMapContent(mudMaps[stop.id]) ? 'btn--blue' : ''}`}
                    onClick={() => setMudStop({ stop, edit: !hasMudMapContent(mudMaps[stop.id]) })}
                  >
                    {hasMudMapContent(mudMaps[stop.id]) ? 'Mud Map' : 'Add / Update Mud Map'}
                  </button>
                </div>
              </div>
            )
          })}
          {filtered.length > 150 && (
            <p className="xs muted" style={{ textAlign: 'center' }}>
              Showing first 150 of {filtered.length} matching stops. Narrow your search or category filter.
            </p>
          )}
          {filtered.length === 0 && (
            <div className="card">
              <p className="muted">No stops match that search/filter.</p>
            </div>
          )}
        </div>
      )}

      {view === 'flagged' && (
        <div className="col" style={{ gap: 10 }}>
          <div className="card">
            <div className="row row--between row--wrap">
              <div>
                <h2>Flagged Dock Locations ({flaggedList.length})</h2>
                <p className="xs muted">In-field corrected GPS pins saved by you.</p>
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  disabled={flaggedList.length === 0}
                  onClick={() => downloadTextFile(`bevchain-flagged-${state.shift.date}.csv`, exportFlaggedCsv(flaggedList))}
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={flaggedList.length === 0}
                  onClick={() =>
                    downloadTextFile(
                      `bevchain-flagged-${state.shift.date}.json`,
                      JSON.stringify(flaggedList, null, 2),
                      'application/json',
                    )
                  }
                >
                  JSON
                </button>
              </div>
            </div>
          </div>

          {flaggedList.length === 0 ? (
            <div className="card">
              <p className="small muted">
                No flagged locations yet. Open any stop and tap <strong>Flag / Details → Use My Current GPS</strong> when you&apos;re at the real loading dock.
              </p>
            </div>
          ) : (
            flaggedList.map((f) => (
              <div key={f.stopId} className="card card--green">
                <div className="row row--between">
                  <strong>{f.stopName}</strong>
                  <span className="pill pill--green mono">
                    {f.lat.toFixed(5)}, {f.lng.toFixed(5)}
                  </span>
                </div>
                {f.note && <p className="small">{f.note}</p>}
                <div className="row row--between xs muted">
                  <span>
                    Saved {new Date(f.flaggedAt).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane' })}
                    {f.accuracyM !== null ? ` (±${Math.round(f.accuracyM)} m)` : ''}
                  </span>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => removeFlaggedLocation(f.stopId)}>
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {selectedStop && <StopDetailModal stop={selectedStop} onClose={() => setSelectedStop(null)} />}
      {mudStop && (
        <MudMapModal stop={mudStop.stop} startInEdit={mudStop.edit} onClose={() => setMudStop(null)} />
      )}
    </div>
  )
}
