import { useMemo } from 'react'
import type { PersistedState, PreStartChecks } from '../domain/types'
import { downloadTextFile, exportDayLogCsv, exportFlaggedCsv } from '../domain/csv'
import { diffMs, formatDuration } from '../domain/time'
import { useApp } from '../app/AppContext'
import { BRIDGE_DISCLAIMER } from '../bridges/BridgeWarnings'
import { getBridgeFlags, loadBridgeFlags, replaceBridgeFlags } from '../bridges/bridgeStore'
import { InstallButton } from '../components/InstallButton'
import { getMudMaps, loadMudMaps, replaceMudMaps } from '../mud/mudStore'
import { getFleetRoot, loadFleet, replaceFleetRoot } from '../fleet/store'

const PRESTART_ITEMS: Array<{ key: keyof PreStartChecks; label: string }> = [
  { key: 'tyresAndWheels', label: 'Tyres, wheel nuts & hubs checked' },
  { key: 'lightsAndMirrors', label: 'Lights, indicators, horn & mirrors OK' },
  { key: 'tailLiftAndCurtains', label: 'Tail-lift, curtains & gates secure' },
  { key: 'loadRestraint', label: 'Load restraint / straps & pallet jacks stowed' },
  { key: 'workDiaryChecked', label: 'NHVR work diary / fatigue hours checked' },
  { key: 'fridgeOrChiller', label: 'Chiller / cargo temp OK (if applicable)' },
]

export function SummaryPage() {
  const {
    state,
    stopsById,
    fatigue,
    updateShift,
    togglePreStart,
    updateSettings,
    replaceState,
    resetAllData,
    pushToast,
  } = useApp()

  const totals = useMemo(() => {
    let completed = 0
    let waitMs = 0
    let jobMs = 0
    let onSiteMs = 0
    let chepOff = 0
    let chepOn = 0
    let chepDockets = 0
    let kegsDel = 0
    let kegsEmp = 0
    for (const e of state.runStops) {
      if (e.finishedAt || e.departedAt) completed++
      waitMs += diffMs(e.arrivedAt, e.startedAt) ?? 0
      jobMs += diffMs(e.startedAt, e.finishedAt) ?? 0
      onSiteMs += diffMs(e.arrivedAt, e.departedAt ?? e.finishedAt) ?? 0
      chepOff += e.chepOff
      chepOn += e.chepOn
      if (e.chepOff !== e.chepOn) chepDockets++
      kegsDel += e.kegsDelivered
      kegsEmp += e.kegsEmptyPickup
    }
    return { completed, total: state.runStops.length, waitMs, jobMs, onSiteMs, chepOff, chepOn, chepDockets, kegsDel, kegsEmp }
  }, [state.runStops])

  async function handleImportBackup(file: File) {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as PersistedState
      if (!parsed || typeof parsed !== 'object' || !parsed.shift) {
        pushToast('Invalid backup JSON file.')
        return
      }
      const extra = parsed as PersistedState & { mudMaps?: Record<string, unknown> }
      const fleetExtra = parsed as PersistedState & { fleet?: unknown }
      if (fleetExtra.fleet && typeof fleetExtra.fleet === 'object') await replaceFleetRoot(fleetExtra.fleet as never)
      if (extra.mudMaps && typeof extra.mudMaps === 'object') {
        await replaceMudMaps(extra.mudMaps as never)
      }
      const bridgeExtra = parsed as PersistedState & { bridgeFlags?: unknown }
      if (Array.isArray(bridgeExtra.bridgeFlags)) await replaceBridgeFlags(bridgeExtra.bridgeFlags as never)
      replaceState(parsed)
    } catch {
      pushToast('Could not parse backup JSON.')
    }
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      {/* Day Summary KPIs */}
      <div className="card">
        <div className="row row--between">
          <h2>Shift & Day Summary</h2>
          <span className="pill">{state.shift.date} (AEST)</span>
        </div>
        <div className="grid-2">
          <div className="kpi">
            <span className="kpi__label">Stops Done</span>
            <span className="kpi__val">
              {totals.completed} / {totals.total}
            </span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Total Dock Wait</span>
            <span className="kpi__val amber">{formatDuration(totals.waitMs)}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Total Job Time</span>
            <span className="kpi__val green">{formatDuration(totals.jobMs)}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Total On-Site</span>
            <span className="kpi__val">{formatDuration(totals.onSiteMs)}</span>
          </div>
          <div className="kpi">
            <span className="kpi__label">CHEP (Off / On)</span>
            <span className="kpi__val">
              {totals.chepOff} / {totals.chepOn}
              {totals.chepDockets > 0 ? ` (${totals.chepDockets} dkt)` : ''}
            </span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Kegs (Del / Empty)</span>
            <span className="kpi__val">
              {totals.kegsDel} / {totals.kegsEmp}
            </span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Breaks Taken</span>
            <span className="kpi__val">
              {state.breaks.length} ({formatDuration(fatigue.totalRestMs)})
            </span>
          </div>
          <div className="kpi">
            <span className="kpi__label">Flagged Pins</span>
            <span className="kpi__val">{Object.keys(state.flaggedLocations).length}</span>
          </div>
        </div>
      </div>

      {/* Vehicle & Pre-Start (from Fleet Manager / Dock Runner) */}
      <div className="card">
        <h2>Vehicle & Pre-Start</h2>
        <div className="grid-2">
          <label className="field">
            <span className="field__label">Truck Rego</span>
            <input
              type="text"
              className="input"
              placeholder="e.g. 123-ABC"
              value={state.shift.vehicleRego}
              onChange={(e) => updateShift({ vehicleRego: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">Fleet / Unit #</span>
            <input
              type="text"
              className="input"
              placeholder="e.g. BC-HR04"
              value={state.shift.fleetNumber}
              onChange={(e) => updateShift({ fleetNumber: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">Odometer Start</span>
            <input
              type="number"
              className="input mono"
              placeholder="km"
              value={state.shift.odometerStart}
              onChange={(e) => updateShift({ odometerStart: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">Odometer End</span>
            <input
              type="number"
              className="input mono"
              placeholder="km"
              value={state.shift.odometerEnd}
              onChange={(e) => updateShift({ odometerEnd: e.target.value })}
            />
          </label>
        </div>

        <div className="col" style={{ gap: 6 }}>
          {PRESTART_ITEMS.map((item) => (
            <label key={item.key} className="check-item">
              <input
                type="checkbox"
                checked={state.shift.preStart[item.key]}
                onChange={() => togglePreStart(item.key)}
              />
              <span className="small">{item.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Low bridge settings */}
      <div className="card">
        <h2>🌉 Low Bridges & Truck Height</h2>
        <div className="grid-2">
          <label className="field">
            <span className="field__label">Truck height (m)</span>
            <input
              className="input"
              type="number"
              inputMode="decimal"
              min={2}
              max={5}
              step={0.05}
              value={state.settings.truckHeightM ?? 4.3}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v >= 2 && v <= 5) updateSettings({ truckHeightM: v })
              }}
            />
          </label>
          <label className="field">
            <span className="field__label">Safety margin (m)</span>
            <input
              className="input"
              type="number"
              inputMode="decimal"
              min={0}
              max={1}
              step={0.05}
              value={state.settings.bridgeSafetyMarginM ?? 0.1}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v >= 0 && v <= 1) updateSettings({ bridgeSafetyMarginM: v })
              }}
            />
          </label>
        </div>
        <div className="row row--wrap">
          <button type="button" className="btn btn--sm" onClick={() => updateSettings({ truckHeightM: 4.3 })}>
            Legal max 4.3 m
          </button>
          <button type="button" className="btn btn--sm" onClick={() => updateSettings({ truckHeightM: 3.8 })}>
            Typical HR 3.8 m
          </button>
        </div>
        <p className="xs muted">
          Warnings trigger for structures below {(state.settings.truckHeightM ?? 4.3).toFixed(2)} m +{' '}
          {(state.settings.bridgeSafetyMarginM ?? 0.1).toFixed(2)} m ={' '}
          {((state.settings.truckHeightM ?? 4.3) + (state.settings.bridgeSafetyMarginM ?? 0.1)).toFixed(2)} m. Use your actual
          vehicle height including the load. Live alerts run while GPS watch is on (Run tab) or during a bridge simulation.
        </p>
        <p className="xs muted">{BRIDGE_DISCLAIMER}</p>
      </div>

      {/* GPS & Alert Settings */}
      <div className="card">
        <h2>GPS Geofence & Alert Settings</h2>
        <label className="field">
          <span className="field__label">
            Default Geofence Radius: <strong>{state.settings.defaultGeofenceRadiusM} m</strong>
          </span>
          <input
            type="range"
            min={50}
            max={500}
            step={10}
            value={state.settings.defaultGeofenceRadiusM}
            onChange={(e) => updateSettings({ defaultGeofenceRadiusM: Number(e.target.value) })}
          />
        </label>
        <label className="check-item">
          <input
            type="checkbox"
            checked={state.settings.soundAlerts}
            onChange={(e) => updateSettings({ soundAlerts: e.target.checked })}
          />
          <span className="small">Sound chime on GPS auto-arrival & fatigue alerts</span>
        </label>
        <label className="check-item">
          <input
            type="checkbox"
            checked={state.settings.vibrateAlerts}
            onChange={(e) => updateSettings({ vibrateAlerts: e.target.checked })}
          />
          <span className="small">Vibrate on GPS auto-arrival & fatigue alerts</span>
        </label>
        <label className="check-item">
          <input
            type="checkbox"
            checked={state.settings.simulationMode}
            onChange={(e) => updateSettings({ simulationMode: e.target.checked })}
          />
          <span className="small">GPS Simulation Mode (test auto-arrival/departure indoors)</span>
        </label>
      </div>

      {/* Exports, JSON Backup & Install */}
      <div className="card">
        <h2>Exports & Offline Backup</h2>
        <div className="grid-2">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() =>
              downloadTextFile(
                `bevchain-ops-daylog-${state.shift.date}.csv`,
                exportDayLogCsv([...state.runStops, ...state.completedHistory], stopsById),
              )
            }
          >
            Export Day Log CSV
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              downloadTextFile(
                `bevchain-ops-flagged-${state.shift.date}.csv`,
                exportFlaggedCsv(Object.values(state.flaggedLocations)),
              )
            }
          >
            Export Flagged CSV
          </button>
          <button
            type="button"
            className="btn btn--blue"
            onClick={() => {
              void Promise.all([loadMudMaps(), loadFleet(), loadBridgeFlags()]).then(() =>
                downloadTextFile(
                  `bevchain-ops-backup-${state.shift.date}.json`,
                  JSON.stringify({ ...state, mudMaps: getMudMaps(), fleet: getFleetRoot(), bridgeFlags: getBridgeFlags() }, null, 2),
                  'application/json',
                ),
              )
            }}
          >
            Export JSON Backup
          </button>
          <label className="btn" style={{ cursor: 'pointer' }}>
            Import JSON Backup
            <input
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleImportBackup(f)
                e.target.value = ''
              }}
            />
          </label>
        </div>

        <div className="divider" />
        <InstallButton compact={false} />
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            if (window.confirm('Reset today’s run, breaks, and local settings? Export a backup first if needed.')) {
              resetAllData()
            }
          }}
        >
          Reset Local Data
        </button>
      </div>
    </div>
  )
}
