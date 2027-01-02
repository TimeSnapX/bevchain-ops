import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useApp } from '../app/AppContext'
import type { StopRecord } from '../domain/types'
import { CATEGORY_SHORT } from '../domain/types'
import { getEffectiveCoords } from '../domain/geo'
import { diffMs, formatBrisbaneTime, formatDuration } from '../domain/time'
import { downloadTextFile } from '../domain/csv'
import {
  JOB_STATUSES, JOB_TRANSITIONS, PRESTART_ITEMS, isTerminal, label, money, num, uid, vehicleName,
} from './types'
import type {
  Assignment, CheckResult, Defect, Driver, FleetSnapshot, Job, JobStatus, PalletJack, RegisterStore, TruckPosition, Vehicle,
} from './types'
import {
  ago, allAlerts, assessFatigue, checkAssignment, compass, dateState, formatDateAU, freshness, fuelStats, palletBalance, serviceStatus,
} from './logic'
import {
  currentFleet, deleteRecord, loadFleet, newRecord, parseFleetManagerBackup, replaceFleetRoot, resetDemoFleet, setWorkspace,
  updateFleet, upsertRecord, useFleetRoot,
} from './store'
import { DEFINITIONS } from './forms'
import type { Field } from './forms'

type Section =
  | 'dashboard' | 'map' | 'dispatch' | 'vehicles' | 'drivers' | 'checks' | 'maintenance' | 'fuel'
  | 'pallets' | 'runs' | 'equipment' | 'incidents' | 'report' | 'settings'

const SECTIONS: Array<{ key: Section; label: string; icon: string }> = [
  { key: 'dashboard', label: 'Dashboard', icon: '📊' },
  { key: 'map', label: 'Live map', icon: '🗺️' },
  { key: 'dispatch', label: 'Dispatch', icon: '📋' },
  { key: 'vehicles', label: 'Vehicles', icon: '🚛' },
  { key: 'drivers', label: 'Drivers', icon: '👷' },
  { key: 'checks', label: 'Checks', icon: '✅' },
  { key: 'maintenance', label: 'Maintenance', icon: '🔧' },
  { key: 'fuel', label: 'Fuel & costs', icon: '⛽' },
  { key: 'pallets', label: 'Pallets', icon: '📦' },
  { key: 'runs', label: 'Runs', icon: '🧾' },
  { key: 'equipment', label: 'Pallet jacks', icon: '🛒' },
  { key: 'incidents', label: 'Incidents', icon: '⚠️' },
  { key: 'report', label: 'Driver reporting', icon: '📱' },
  { key: 'settings', label: 'Settings', icon: '⚙️' },
]

const todayAU = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date())

function badgeClass(v: string): string {
  if (['critical', 'breach', 'off_road', 'fail', 'overdue', 'fault', 'failed', 'offline', 'needs_charge'].includes(v)) return 'pill pill--red'
  if (['warning', 'soon', 'in_repair', 'awaiting_signoff', 'stale', 'investigating', 'leave', 'partial', 'major'].includes(v)) return 'pill pill--amber'
  if (['ok', 'good', 'active', 'available', 'pass', 'complete', 'live', 'charged', 'confirmed', 'closed'].includes(v)) return 'pill pill--green'
  return 'pill'
}
function Badge({ value, text }: { value: string; text?: string }) {
  return <span className={badgeClass(value)}>{text ?? label(value)}</span>
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row row--between">
          <h2>{title}</h2>
          <button type="button" className="btn btn--sm btn--ghost" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  )
}

function Stat({ label: l, value, detail, tone }: { label: string; value: React.ReactNode; detail?: string; tone?: 'critical' | 'warning' | 'good' }) {
  return (
    <div className="kpi">
      <span className="kpi__label">{l}</span>
      <span className={`kpi__val ${tone === 'critical' ? 'red' : tone === 'warning' ? 'amber' : tone === 'good' ? 'green' : ''}`}>{value}</span>
      {detail && <span className="xs muted">{detail}</span>}
    </div>
  )
}

// ---------------- Generic record form ----------------
function toLocalInput(iso: unknown): string {
  if (typeof iso !== 'string' || !iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms + 10 * 3600_000)
  return d.toISOString().slice(0, 16)
}
function fromLocalInput(s: string): string {
  return new Date(s + ':00+10:00').toISOString()
}

function RecordForm({
  store, record, data, initial, onClose, onSaved,
}: {
  store: RegisterStore
  record: (Record<string, unknown> & { id: string }) | null
  data: FleetSnapshot
  initial?: Record<string, unknown>
  onClose: () => void
  onSaved?: (id: string) => void
}) {
  const def = DEFINITIONS[store]!
  const { pushToast } = useApp()
  const original = useMemo(() => (record ? { ...record } : { ...def.defaults(), ...(initial ?? {}) }), [record, def, initial])
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {}
    for (const fd of def.fields) {
      const v = original[fd.key]
      if (fd.type === 'checkbox') out[fd.key] = Boolean(v)
      else if (fd.type === 'datetime') out[fd.key] = toLocalInput(v)
      else out[fd.key] = v === null || v === undefined ? '' : String(v)
    }
    return out
  })
  const [error, setError] = useState('')

  function optionsFor(fd: Field): { value: string; label: string }[] {
    if (!fd.options) return []
    if (typeof fd.options === 'function') return fd.options(data)
    return fd.options.map((o) => (typeof o === 'string' ? { value: o, label: label(o) } : (o as unknown as { value: string; label: string })))
  }

  async function save() {
    try {
      const out: Record<string, unknown> = { ...original }
      for (const fd of def.fields) {
        const v = values[fd.key]
        if (fd.type === 'checkbox') { out[fd.key] = Boolean(v); continue }
        const s = typeof v === 'string' ? v.trim() : ''
        if (fd.type === 'number') {
          if (!s) {
            if (fd.required) throw new Error(`${fd.label} is required.`)
            out[fd.key] = fd.nullable ? null : 0
          } else {
            const n = Number(s)
            if (!Number.isFinite(n)) throw new Error(`${fd.label} must be a number.`)
            if (n < 0 && store !== 'palletMovements') throw new Error(`${fd.label} must be zero or more.`)
            out[fd.key] = n
          }
        } else if (fd.type === 'datetime') {
          out[fd.key] = s ? fromLocalInput(s) : fd.nullable ? null : ''
        } else {
          out[fd.key] = s === '' && fd.nullable ? null : s
        }
        if (fd.required && (out[fd.key] === '' || out[fd.key] === null || out[fd.key] === undefined)) throw new Error(`${fd.label} is required.`)
      }
      if (store === 'vehicles') {
        out.registration = String(out.registration).toUpperCase()
        const others = data.vehicles.filter((v) => v.id !== record?.id)
        if (others.some((v) => v.fleetNo.trim().toUpperCase() === String(out.fleetNo).trim().toUpperCase())) throw new Error('Another vehicle already uses this fleet number.')
        if (out.status !== 'off_road' && out.status !== 'retired') {
          const g = data.defects.find((d) => d.vehicleId === record?.id && d.status !== 'closed' && (d.severity === 'major' || d.severity === 'critical'))
          if (g) throw new Error(`This vehicle has an unresolved ${g.severity} defect and must stay off road until it is signed off.`)
        }
        if (out.status === 'off_road' && record?.status !== 'off_road') out.manualOffRoad = true
        if (out.status === 'active') out.manualOffRoad = false
      }
      if (store === 'palletJacks') {
        if (data.palletJacks.some((j) => j.id !== record?.id && j.assetNo.toUpperCase() === String(out.assetNo).toUpperCase())) throw new Error('Another pallet jack uses this asset number.')
      }
      if (store === 'fuelEntries') {
        if (Number(out.litres) <= 0) throw new Error('Litres must be greater than zero.')
      }
      if (store === 'palletMovements') {
        const q = Number(out.quantity)
        if (!Number.isInteger(q) || q === 0) throw new Error('Quantity must be a whole number other than zero.')
        if (out.type !== 'adjustment' && q < 0) throw new Error('Quantity must be greater than zero.')
        if (out.confirmed && out.type !== 'adjustment' && !String(out.docket ?? '').trim()) throw new Error('Docket reference is required when the movement is confirmed.')
      }
      if (store === 'assignments') {
        const res = checkAssignment(out as unknown as Assignment, data, Date.now(), record?.id)
        if (res.errors.length) throw new Error(res.errors.join(' '))
      }
      if (record) out.id = record.id
      const id = await upsertRecord(store, out as Record<string, unknown> & { id?: string })
      pushToast(`Saved ${def.singular}.`)
      onSaved?.(id)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const assignmentWarn = store === 'assignments' && values.driverId && values.vehicleId
    ? checkAssignment({ ...(values as unknown as Assignment), trailerId: (values.trailerId as string) || null, jackId: (values.jackId as string) || null }, data, Date.now(), record?.id)
    : null

  return (
    <Modal title={`${record ? 'Edit' : 'Add'} ${def.singular}`} onClose={onClose}>
      {def.fields.map((fd) => (
        <label key={fd.key} className="field">
          <span className="field__label">{fd.label}{fd.required ? ' *' : ''}</span>
          {fd.type === 'select' ? (
            <select className="select" value={String(values[fd.key] ?? '')} onChange={(e) => {
              const v = e.target.value
              setValues((o) => {
                const next = { ...o, [fd.key]: v }
                if (store === 'vehicles' && fd.key === 'kind' && v === 'prime_mover') next.requiredLicence = 'HC'
                if (store === 'palletJacks' && fd.key === 'kind') next.chargeState = v === 'manual' ? 'not_applicable' : o.chargeState === 'not_applicable' ? 'charged' : o.chargeState
                return next
              })
            }}>
              {(fd.nullable || !fd.required) && <option value="">{fd.nullable ? 'None' : 'Choose…'}</option>}
              {fd.required && fd.nullable === undefined && typeof fd.options !== 'function' && !optionsFor(fd).some((o) => o.value === values[fd.key]) && <option value="">Choose…</option>}
              {optionsFor(fd).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : fd.type === 'textarea' ? (
            <textarea className="textarea" value={String(values[fd.key] ?? '')} onChange={(e) => setValues((o) => ({ ...o, [fd.key]: e.target.value }))} />
          ) : fd.type === 'checkbox' ? (
            <input type="checkbox" style={{ width: 22, height: 22 }} checked={Boolean(values[fd.key])} onChange={(e) => setValues((o) => ({ ...o, [fd.key]: e.target.checked }))} />
          ) : (
            <input
              className="input"
              type={fd.type === 'number' ? 'number' : fd.type === 'date' ? 'date' : fd.type === 'time' ? 'time' : fd.type === 'datetime' ? 'datetime-local' : 'text'}
              step={fd.step}
              value={String(values[fd.key] ?? '')}
              onChange={(e) => setValues((o) => ({ ...o, [fd.key]: e.target.value }))}
            />
          )}
          {fd.hint && <span className="xs muted">{fd.hint}</span>}
        </label>
      ))}
      {assignmentWarn && assignmentWarn.errors.length > 0 && <p className="small red">{assignmentWarn.errors.join(' ')}</p>}
      {assignmentWarn && assignmentWarn.warnings.length > 0 && <p className="small amber">{assignmentWarn.warnings.join(' ')}</p>}
      {error && <p className="small red" role="alert">{error}</p>}
      <div className="grid-2">
        <button type="button" className="btn btn--green" onClick={() => void save()}>Save</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
      {record && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => {
          if (window.confirm(`Delete this ${def.singular}?`)) {
            void deleteRecord(store, record.id).then(onClose)
          }
        }}>Delete {def.singular}</button>
      )}
    </Modal>
  )
}

type EditState = { store: RegisterStore; record: (Record<string, unknown> & { id: string }) | null; initial?: Record<string, unknown> } | null

function names(data: FleetSnapshot) {
  return {
    vehicle: (id: string | null | undefined) => (id ? vehicleName(data.vehicles.find((v) => v.id === id)) : '—'),
    truck: (id: string | null | undefined) => { const v = data.vehicles.find((x) => x.id === id); return v ? v.fleetNo : '—' },
    driver: (id: string | null | undefined) => (id ? data.drivers.find((d) => d.id === id)?.name ?? '—' : '—'),
  }
}

// ---------------- Map ----------------
function FleetMapView({ data, now, compact, gps }: { data: FleetSnapshot; now: number; compact?: boolean; gps: { lat: number; lng: number } | null }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const nm = names(data)
  useEffect(() => {
    if (!ref.current || mapRef.current) return
    const map = L.map(ref.current, { center: [-27.4224168, 153.0915125], zoom: 10 })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map)
    L.marker([-27.4224168, 153.0915125], { icon: L.divIcon({ className: '', html: '<div class="fm-depot">DEPOT</div>', iconSize: [46, 18] }) }).addTo(map)
    layer.current = L.layerGroup().addTo(map)
    mapRef.current = map
    setTimeout(() => map.invalidateSize(), 200)
    return () => { map.remove(); mapRef.current = null }
  }, [])
  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    for (const p of data.positions) {
      const fr = freshness(p, now)
      const color = fr === 'live' ? '#4cc38a' : fr === 'stale' ? '#f2b632' : '#ff6b6b'
      L.circleMarker([p.lat, p.lng], { radius: 9, color: '#0f1410', weight: 2, fillColor: color, fillOpacity: 0.95 })
        .bindPopup(`<b>${nm.truck(p.vehicleId)}</b><br/>${nm.driver(p.driverId)}<br/>${label(fr)} · ${ago(p.recordedAt, now)}${p.speedKmh != null ? ' · ' + Math.round(p.speedKmh) + ' km/h' : ''}`)
        .addTo(g)
    }
    for (const j of data.jobs) {
      if (isTerminal(j.status)) continue
      L.circleMarker([j.destination.lat, j.destination.lng], { radius: 5, color: '#6cb6ff', weight: 2, fillOpacity: 0.3 })
        .bindPopup(`<b>${j.reference}</b> ${j.customer}<br/>${label(j.status)}`)
        .addTo(g)
    }
    if (gps) L.circleMarker([gps.lat, gps.lng], { radius: 7, color: '#fff', weight: 3, fillColor: '#3b82f6', fillOpacity: 1 }).bindPopup('This phone').addTo(g)
  }, [data, now, gps]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className="map-box" style={compact ? { height: 260 } : undefined} aria-label="Live fleet map" />
}

// ---------------- Workspace ----------------
export function FleetWorkspace({ goToTab }: { goToTab: (tab: 'run' | 'stops' | 'fatigue' | 'chep' | 'summary') => void }) {
  const app = useApp()
  const root = useFleetRoot()
  const data = currentFleet(root)
  const ws = root.workspace
  const now = app.nowMs
  const [section, setSection] = useState<Section>('dashboard')
  const [edit, setEdit] = useState<EditState>(null)
  const nm = names(data)
  const demo = ws === 'demo'

  useEffect(() => { void loadFleet() }, [])

  // Demo simulation: move demo trucks slowly around SEQ.
  useEffect(() => {
    if (!demo) return
    const tick = () => {
      void updateFleet((s) => {
        const trucks = s.vehicles.filter((v) => v.kind !== 'trailer' && v.status === 'active')
        const t = Date.now()
        const positions: TruckPosition[] = trucks.map((v, i) => {
          const a = t / 60000 + i * 1.3
          return {
            vehicleId: v.id, driverId: s.assignments.find((x) => x.vehicleId === v.id)?.driverId ?? null,
            lat: -27.47 + Math.sin(a) * (0.08 + i * 0.02), lng: 153.03 + Math.cos(a * 0.8) * (0.07 + i * 0.015),
            speedKmh: 35 + ((i * 7) % 40), headingDeg: (a * 57) % 360, accuracyM: 10, recordedAt: new Date(t - (i === 5 ? 4 * 60000 : i === 6 ? 15 * 60000 : 0)).toISOString(),
            source: 'simulator', ended: false,
          }
        })
        return { ...s, positions }
      })
    }
    tick()
    const id = setInterval(tick, 15000)
    return () => clearInterval(id)
  }, [demo])

  // Operational: this phone's GPS becomes the position of the truck chosen in Driver reporting.
  const reportingTruck = (() => { try { return localStorage.getItem('bcops-fleet-reporting-truck') ?? '' } catch { return '' } })()
  const [reporting, setReporting] = useState<boolean>(() => { try { return localStorage.getItem('bcops-fleet-reporting') === '1' } catch { return false } })
  useEffect(() => {
    if (demo || !reporting || !app.gpsPos || !reportingTruck) return
    const p = app.gpsPos
    void updateFleet((s) => ({
      ...s,
      positions: [...s.positions.filter((x) => x.vehicleId !== reportingTruck), {
        vehicleId: reportingTruck, driverId: null, lat: p.lat, lng: p.lng, speedKmh: p.speedKmh, headingDeg: null,
        accuracyM: p.accuracy, recordedAt: new Date(p.timestamp).toISOString(), source: 'phone', ended: false,
      }],
    }))
  }, [demo, reporting, app.gpsPos, reportingTruck])

  // Link: geofence arrival / start / finish on today's run updates matching dispatch jobs for the same stop.
  const runSig = app.state.runStops.map((e) => `${e.entryId}:${e.arrivedAt ? 1 : 0}${e.startedAt ? 1 : 0}${e.finishedAt ? 1 : 0}`).join('|')
  useEffect(() => {
    const entries = app.state.runStops
    if (!entries.some((e) => e.arrivedAt)) return
    void updateFleet((s) => {
      let changed = false
      const jobs = s.jobs.map((j) => {
        if (!j.stopId || isTerminal(j.status)) return j
        const e = entries.find((x) => x.stopId === j.stopId)
        if (!e) return j
        let to: JobStatus | null = null
        let source: 'geofence' | 'manual' = 'geofence'
        if (e.finishedAt && (j.status === 'arrived' || j.status === 'in_progress')) { to = 'complete'; source = 'manual' }
        else if (e.startedAt && j.status === 'arrived') { to = 'in_progress'; source = 'manual' }
        else if (e.arrivedAt && (j.status === 'assigned' || j.status === 'en_route')) { to = 'arrived'; source = e.arrivalMethod === 'manual' ? 'manual' : 'geofence' }
        if (!to || to === j.status) return j
        changed = true
        const at = (to === 'complete' ? e.finishedAt : to === 'in_progress' ? e.startedAt : e.arrivedAt) ?? new Date().toISOString()
        return { ...j, status: to, version: j.version + 1, history: [...j.history, { id: uid('jt'), from: j.status, to, at, location: null, locationSource: source, actor: 'Run / GPS geofence', note: 'Updated from today\'s run' }] }
      })
      return changed ? { ...s, jobs } : s
    })
  }, [runSig]) // eslint-disable-line react-hooks/exhaustive-deps

  const props: SectionProps = { data, now, demo, nm, setEdit, setSection, app, goToTab, reporting, setReporting }

  return (
    <div className="col" style={{ gap: 12 }} data-testid="fleet-workspace">
      <div className="card card--amber" style={{ padding: 12 }}>
        <div className="row row--between row--wrap">
          <div className="col" style={{ gap: 2 }}>
            <strong style={{ fontSize: 18 }}>Fleet Manager</strong>
            <span className="xs muted">Eagle Farm depot · {ws === 'demo' ? 'DEMO DATA (fictional fleet)' : 'Operational workspace (this device)'}</span>
          </div>
          <button type="button" className="btn btn--sm" onClick={() => setSection('settings')}>Workspace</button>
        </div>
      </div>
      <div className="chip-bar" role="tablist" aria-label="Fleet Manager sections">
        {SECTIONS.map((s) => (
          <button key={s.key} type="button" role="tab" aria-selected={section === s.key} className={`chip ${section === s.key ? 'chip--active' : ''}`} onClick={() => { setSection(s.key); window.scrollTo(0, 0); document.querySelector('.main')?.scrollTo(0, 0) }}>
            {s.icon} {s.label}
          </button>
        ))}
      </div>

      {section === 'dashboard' && <Dashboard {...props} />}
      {section === 'map' && <MapSection {...props} />}
      {section === 'dispatch' && <Dispatch {...props} />}
      {section === 'vehicles' && <Vehicles {...props} />}
      {section === 'drivers' && <Drivers {...props} />}
      {section === 'checks' && <Checks {...props} />}
      {section === 'maintenance' && <Maintenance {...props} />}
      {section === 'fuel' && <Fuel {...props} />}
      {section === 'pallets' && <Pallets {...props} />}
      {section === 'runs' && <Runs {...props} />}
      {section === 'equipment' && <Equipment {...props} />}
      {section === 'incidents' && <Incidents {...props} />}
      {section === 'report' && <DriverReporting {...props} />}
      {section === 'settings' && <FleetSettings {...props} root={root} />}

      {edit && <RecordForm store={edit.store} record={edit.record} initial={edit.initial} data={data} onClose={() => setEdit(null)} />}
    </div>
  )
}

interface SectionProps {
  data: FleetSnapshot
  now: number
  demo: boolean
  nm: ReturnType<typeof names>
  setEdit: (e: EditState) => void
  setSection: (s: Section) => void
  app: ReturnType<typeof useApp>
  goToTab: (tab: 'run' | 'stops' | 'fatigue' | 'chep' | 'summary') => void
  reporting: boolean
  setReporting: (b: boolean) => void
}

function Header({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="row row--between row--wrap">
      <div className="col" style={{ gap: 2 }}>
        <h2>{title}</h2>
        {subtitle && <span className="xs muted">{subtitle}</span>}
      </div>
      <div className="row row--wrap">{children}</div>
    </div>
  )
}

function Dashboard({ data, now, nm, setSection, app, goToTab }: SectionProps) {
  const alerts = useMemo(() => allAlerts(data, now), [data, now])
  const [filter, setFilter] = useState('all')
  const trucks = data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired')
  const offRoad = data.vehicles.filter((v) => v.status === 'off_road')
  const live = data.positions.filter((p) => freshness(p, now) === 'live').length
  const due = alerts.filter((a) => a.category === 'maintenance' || a.category === 'driver' || (a.category === 'vehicle' && a.title !== 'Off road'))
  const fatigue = data.drivers.filter((d) => d.status !== 'inactive').map((d) => ({ d, f: assessFatigue(d.id, data.fatigueEntries, now) }))
    .filter((x) => x.f.level === 'warning' || x.f.level === 'breach')
  const openJobs = data.jobs.filter((j) => !isTerminal(j.status))
  const month = todayAU().slice(0, 7)
  const inMonth = (d: string) => d.slice(0, 7) === month
  const costs = data.fuelEntries.filter((f) => inMonth(f.date)).reduce((s, f) => s + f.cost, 0)
    + data.serviceRecords.filter((s) => inMonth(s.date)).reduce((s, r) => s + r.partsCost + r.labourCost, 0)
    + data.expenses.filter((e) => inMonth(e.date)).reduce((s, e) => s + e.amount, 0)
  const filtered = alerts.filter((a) => filter === 'all' || (filter === 'critical' ? a.severity === 'critical' : a.category === filter))
  const run = app.state.runStops
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Dashboard" subtitle={`Eagle Farm depot · ${formatDateAU(todayAU())}`}>
        <button type="button" className="btn btn--sm" onClick={() => setSection('checks')}>New pre-start</button>
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setSection('dispatch')}>Open dispatch</button>
      </Header>
      <div className="grid-2">
        <Stat label="Trucks" value={trucks.length} detail={`${data.vehicles.filter((v) => v.kind === 'trailer' && v.status !== 'retired').length} trailers · ${live} reporting live`} />
        <Stat label="Off road" value={offRoad.length} detail={offRoad.map((v) => v.fleetNo).join(', ') || 'All vehicles available'} tone={offRoad.length ? 'critical' : 'good'} />
        <Stat label="Due or overdue" value={due.length} detail={`${due.filter((a) => a.severity === 'critical').length} overdue · ${due.filter((a) => a.severity === 'warning').length} coming due`} tone={due.some((a) => a.severity === 'critical') ? 'critical' : undefined} />
        <Stat label="Fatigue alerts" value={fatigue.length} detail={`${fatigue.filter((x) => x.f.level === 'breach').length} limit exceeded`} tone={fatigue.some((x) => x.f.level === 'breach') ? 'critical' : fatigue.length ? 'warning' : 'good'} />
        <Stat label="Open jobs" value={openJobs.length} detail={`${data.jobs.filter((j) => j.status === 'complete').length} completed`} />
        <Stat label="Costs this month" value={money(costs)} detail="Fuel, maintenance and other costs" />
      </div>
      <div className="card">
        <div className="row row--between">
          <h3>Alerts ({alerts.length})</h3>
          <select className="select" style={{ width: 'auto' }} aria-label="Filter alerts" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All alerts</option><option value="critical">Critical only</option>
            <option value="vehicle">Vehicles</option><option value="driver">Driver licences</option>
            <option value="maintenance">Maintenance</option><option value="defect">Defects</option>
            <option value="fatigue">Fatigue</option><option value="equipment">Pallet jacks</option>
          </select>
        </div>
        {filtered.length === 0 ? <p className="small muted">No alerts.</p> : filtered.slice(0, 30).map((a) => (
          <button key={a.id} type="button" className="kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setSection(a.section as Section)}>
            <div className="row row--between"><strong className="small">{a.title}</strong><Badge value={a.severity} /></div>
            <span className="xs muted">{a.category === 'driver' || a.category === 'fatigue' ? '' : a.category === 'equipment' ? '' : nm.truck(a.entityId) + ' · '}{a.detail}</span>
          </button>
        ))}
      </div>
      <div className="card">
        <div className="row row--between"><h3>Fleet map</h3><button type="button" className="btn btn--sm" onClick={() => setSection('map')}>Open map</button></div>
        <FleetMapView data={data} now={now} compact gps={app.gpsPos} />
      </div>
      <div className="card">
        <div className="row row--between"><h3>Fatigue</h3><button type="button" className="btn btn--sm" onClick={() => setSection('drivers')}>All drivers</button></div>
        {fatigue.length === 0 ? <p className="small muted">No driver fatigue warnings.</p> : fatigue.map((x) => (
          <div key={x.d.id} className="row row--between small"><span>{x.d.name}</span><Badge value={x.f.level} /></div>
        ))}
        <div className="divider" />
        <div className="row row--between small">
          <span>My shift today (Fatigue tab): {app.fatigue.nextBreakLabel}</span>
          <Badge value={app.fatigue.overallLevel} />
        </div>
        <button type="button" className="btn btn--sm" onClick={() => goToTab('fatigue')}>Open Fatigue tracker</button>
      </div>
      <div className="card">
        <h3>Off-road vehicles</h3>
        {offRoad.length === 0 ? <p className="small muted">None.</p> : offRoad.map((v) => (
          <div key={v.id} className="row row--between small"><span>{vehicleName(v)}</span><span className="muted">{v.offRoadReason}</span></div>
        ))}
      </div>
      <div className="card">
        <div className="row row--between"><h3>Today's run (BevChain Ops)</h3><button type="button" className="btn btn--sm" onClick={() => goToTab('run')}>Open run</button></div>
        <div className="grid-3">
          <Stat label="Stops" value={run.length} />
          <Stat label="Done" value={run.filter((e) => e.finishedAt || e.departedAt).length} />
          <Stat label="CHEP dockets" value={run.filter((e) => e.chepOff !== e.chepOn).length} tone={run.some((e) => e.chepOff !== e.chepOn) ? 'critical' : 'good'} />
        </div>
      </div>
    </div>
  )
}

function MapSection({ data, now, demo, nm, app }: SectionProps) {
  const [filter, setFilter] = useState<'all' | 'live' | 'stale' | 'offline'>('all')
  const trucks = data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired')
  const rows = trucks.map((v) => { const p = data.positions.find((x) => x.vehicleId === v.id); return { v, p, state: freshness(p, now) } })
  const count = (s: string) => rows.filter((r) => r.state === s).length
  const shown = rows.filter((r) => filter === 'all' || r.state === filter)
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Live fleet map" subtitle="Current reported position of each truck. Stale after 2 minutes; offline after 10 minutes." />
      <div className="grid-2">
        <Stat label="Trucks" value={rows.length} />
        <Stat label="Live" value={count('live')} tone="good" />
        <Stat label="Stale" value={count('stale')} tone={count('stale') ? 'warning' : undefined} />
        <Stat label="Offline" value={count('offline') + count('none')} tone={count('offline') ? 'critical' : undefined} />
      </div>
      <div className="card">
        <FleetMapView data={data} now={now} gps={app.gpsPos} />
        <p className="xs muted">{demo ? 'Demo positions are simulated.' : 'Positions come from this phone while Driver reporting is on. There is no shared server (the Fleet Manager backend is not deployed).'}</p>
      </div>
      <div className="card">
        <div className="row row--between">
          <h3>Truck positions</h3>
          <select className="select" style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="all">All trucks</option><option value="live">Live</option><option value="stale">Stale</option><option value="offline">Offline</option>
          </select>
        </div>
        {shown.map(({ v, p, state }) => (
          <div key={v.id} className="kpi">
            <div className="row row--between"><strong>{vehicleName(v)}</strong><Badge value={state === 'none' ? 'offline' : state} text={state === 'none' ? 'No report' : undefined} /></div>
            <span className="xs muted">{nm.driver(p?.driverId ?? null)} · {p?.speedKmh == null ? '—' : Math.round(p.speedKmh) + ' km/h'} · {compass(p?.headingDeg ?? null)} · {p ? ago(p.recordedAt, now) : 'Never'}{p ? ` · ${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` : ''}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function JobDialog({ data, job, stops, onClose }: { data: FleetSnapshot; job: Job | null; stops: StopRecord[]; onClose: () => void }) {
  const app = useApp()
  const [stopId, setStopId] = useState(job?.stopId ?? '')
  const [query, setQuery] = useState('')
  const [reference, setReference] = useState(job?.reference ?? `JOB-${String(data.jobs.length + 1).padStart(3, '0')}`)
  const [customer, setCustomer] = useState(job?.customer ?? '')
  const [vehicleId, setVehicleId] = useState(job?.vehicleId ?? '')
  const [driverId, setDriverId] = useState(job?.driverId ?? '')
  const [assignmentId, setAssignmentId] = useState(job?.assignmentId ?? '')
  const [pallets, setPallets] = useState(String(job?.pallets ?? 0))
  const [windowText, setWindowText] = useState(job?.deliveryWindow ?? '')
  const [error, setError] = useState('')
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? stops.filter((s) => s.name.toLowerCase().includes(q) || s.suburb.toLowerCase().includes(q)) : stops
    return list.slice(0, 60)
  }, [query, stops])

  async function save() {
    const stop = stops.find((s) => s.id === stopId)
    if (!stop && !customer.trim()) { setError('Choose a stop from the master list or enter a customer.'); return }
    const coords = stop ? getEffectiveCoords(stop, app.state.flaggedLocations[stop.id]) : job?.destination ?? { lat: -27.4224168, lng: 153.0915125 }
    const win = stop && (stop.windowStart || stop.windowEnd) ? `${stop.windowStart || '?'}–${stop.windowEnd || '?'}` : windowText
    await updateFleet((s) => {
      if (job) {
        return { ...s, jobs: s.jobs.map((j) => j.id === job.id ? { ...j, reference, customer: stop?.name ?? customer, address: stop?.address ?? j.address, stopId: stop?.id ?? null, destination: { lat: coords.lat, lng: coords.lng }, vehicleId, driverId, assignmentId: assignmentId || null, pallets: Number(pallets) || 0, deliveryWindow: win, version: j.version + 1 } : j) }
      }
      const at = new Date().toISOString()
      const nj: Job = {
        id: uid('job'), reference, customer: stop?.name ?? customer, address: stop?.address ?? '', stopId: stop?.id ?? null,
        destination: { lat: coords.lat, lng: coords.lng }, vehicleId, driverId, assignmentId: assignmentId || null, pallets: Number(pallets) || 0,
        deliveryWindow: win, status: 'assigned', version: 1, createdAt: at,
        history: [{ id: uid('jt'), from: null, to: 'assigned', at, location: null, locationSource: 'manual', actor: 'Dispatch', note: '' }],
      }
      return { ...s, jobs: [nj, ...s.jobs] }
    })
    if (stop && !app.state.runStops.some((e) => e.stopId === stop.id) && !job) app.addStopToRun(stop.id)
    app.pushToast(job ? 'Job updated.' : 'Job created.')
    onClose()
  }

  return (
    <Modal title={job ? `Edit ${job.reference}` : 'New delivery job'} onClose={onClose}>
      <label className="field"><span className="field__label">Reference</span><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} /></label>
      <label className="field"><span className="field__label">Stop from master delivery list</span>
        <input className="input" type="search" placeholder="Search store or suburb…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="select" value={stopId} onChange={(e) => setStopId(e.target.value)}>
          <option value="">No linked stop</option>
          {stopId && !matches.some((m) => m.id === stopId) && <option value={stopId}>{stops.find((s) => s.id === stopId)?.name ?? stopId}</option>}
          {matches.map((s) => <option key={s.id} value={s.id}>{s.name} ({CATEGORY_SHORT[s.category]} · {s.suburb})</option>)}
        </select>
      </label>
      {!stopId && <label className="field"><span className="field__label">Customer</span><input className="input" value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>}
      <div className="grid-2">
        <label className="field"><span className="field__label">Truck</span>
          <select className="select" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}><option value="">None</option>{data.vehicles.filter((v) => v.kind !== 'trailer').map((v) => <option key={v.id} value={v.id}>{vehicleName(v)}</option>)}</select>
        </label>
        <label className="field"><span className="field__label">Driver</span>
          <select className="select" value={driverId} onChange={(e) => setDriverId(e.target.value)}><option value="">None</option>{data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        </label>
      </div>
      <label className="field"><span className="field__label">Run allocation</span>
        <select className="select" value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)}><option value="">None</option>{data.assignments.map((a) => <option key={a.id} value={a.id}>{a.runName} · {a.date}</option>)}</select>
      </label>
      <div className="grid-2">
        <label className="field"><span className="field__label">Pallets</span><input className="input" type="number" min={0} value={pallets} onChange={(e) => setPallets(e.target.value)} /></label>
        <label className="field"><span className="field__label">Delivery window</span><input className="input" placeholder="e.g. 06:00–09:00" value={windowText} onChange={(e) => setWindowText(e.target.value)} /></label>
      </div>
      {!job && <p className="xs muted">A linked stop is also added to today's run, so GPS geofence arrival, CHEP and kegs line up with this job.</p>}
      {error && <p className="small red">{error}</p>}
      <button type="button" className="btn btn--green" onClick={() => void save()}>Save job</button>
    </Modal>
  )
}

function JobDetail({ job, data, onClose, onEdit, app }: { job: Job; data: FleetSnapshot; onClose: () => void; onEdit: () => void; app: SectionProps['app'] }) {
  const nm = names(data)
  const [to, setTo] = useState<JobStatus | ''>(JOB_TRANSITIONS[job.status][0] ?? '')
  const [note, setNote] = useState('')
  const live = data.jobs.find((j) => j.id === job.id) ?? job
  const runEntry = live.stopId ? [...app.state.runStops, ...app.state.completedHistory].find((e) => e.stopId === live.stopId) : undefined
  const next = JOB_TRANSITIONS[live.status]
  async function apply() {
    if (!to) return
    if ((to === 'partial' || to === 'failed' || to === 'cancelled') && !note.trim()) { app.pushToast('Add a note for partial, failed or cancelled.'); return }
    const pos = app.gpsPos
    await updateFleet((s) => ({ ...s, jobs: s.jobs.map((j) => j.id === live.id ? { ...j, status: to, version: j.version + 1, history: [...j.history, { id: uid('jt'), from: j.status, to, at: new Date().toISOString(), location: pos ? { lat: pos.lat, lng: pos.lng, accuracyM: pos.accuracy } : null, locationSource: pos ? 'phone' : 'manual', actor: 'Driver', note }] } : j) }))
    app.pushToast(`${live.reference}: ${label(to)}`)
    setNote('')
  }
  return (
    <Modal title={`${live.reference} · ${live.customer}`} onClose={onClose}>
      <div className="row row--wrap"><Badge value={live.status} />{live.stopId && <span className="pill pill--blue">Linked stop {live.stopId}</span>}<span className="pill">{live.pallets} pallets</span>{live.deliveryWindow && <span className="pill">Window {live.deliveryWindow}</span>}</div>
      <p className="small muted">{live.address || 'No address'} · {live.destination.lat.toFixed(5)}, {live.destination.lng.toFixed(5)}</p>
      <p className="small">Truck {nm.vehicle(live.vehicleId)} · Driver {nm.driver(live.driverId)}</p>
      {runEntry && (
        <div className="kpi">
          <strong className="small">From today's run / GPS log</strong>
          <span className="xs">Arrived {formatBrisbaneTime(runEntry.arrivedAt)} ({runEntry.arrivalMethod ?? '—'}) · Started {formatBrisbaneTime(runEntry.startedAt)} · Finished {formatBrisbaneTime(runEntry.finishedAt)} · Departed {formatBrisbaneTime(runEntry.departedAt)}</span>
          <span className="xs muted">Dock wait {formatDuration(diffMs(runEntry.arrivedAt, runEntry.startedAt))} · Job {formatDuration(diffMs(runEntry.startedAt, runEntry.finishedAt))} · CHEP {runEntry.chepOff} off / {runEntry.chepOn} on{runEntry.chepOff !== runEntry.chepOn ? ' · CHEP DOCKET REQUIRED' : ''} · Kegs {runEntry.kegsDelivered} del / {runEntry.kegsEmptyPickup} empty</span>
        </div>
      )}
      {next.length > 0 && (
        <div className="col">
          <div className="grid-2">
            <select className="select" value={to} onChange={(e) => setTo(e.target.value as JobStatus)}>{next.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
            <button type="button" className="btn btn--primary" onClick={() => void apply()}>Update status</button>
          </div>
          <input className="input" placeholder="Note (required for partial / failed / cancelled)" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      <h3>Status history (Brisbane time)</h3>
      {live.history.map((h) => (
        <div key={h.id} className="row row--between xs"><span><Badge value={h.to} /> {h.note}</span><span className="muted">{formatDateAU(h.at)} · {h.actor} · {h.locationSource}{h.location ? ` · ${h.location.lat.toFixed(4)}, ${h.location.lng.toFixed(4)}` : ''}</span></div>
      ))}
      <div className="grid-2">
        <button type="button" className="btn" onClick={onEdit}>Edit job</button>
        <button type="button" className="btn btn--ghost" onClick={() => { if (window.confirm('Delete this job?')) { void updateFleet((s) => ({ ...s, jobs: s.jobs.filter((j) => j.id !== live.id) })).then(onClose) } }}>Delete job</button>
      </div>
    </Modal>
  )
}

function Dispatch({ data, nm, app }: SectionProps) {
  const [query, setQuery] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [status, setStatus] = useState<'all' | JobStatus>('all')
  const [detail, setDetail] = useState<Job | null>(null)
  const [editing, setEditing] = useState<Job | null | 'new'>(null)
  const jobs = data.jobs.filter((j) => (!vehicle || j.vehicleId === vehicle) && (status === 'all' || j.status === status) && (!query || `${j.reference} ${j.customer} ${j.address}`.toLowerCase().includes(query.toLowerCase())))
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Dispatch board" subtitle="Delivery jobs by status. Each change records its time and location.">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEditing('new')}>New delivery job</button>
      </Header>
      <input className="input" type="search" placeholder="Search jobs…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="grid-2">
        <select className="select" value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="">All trucks</option>{data.vehicles.filter((v) => v.kind !== 'trailer').map((v) => <option key={v.id} value={v.id}>{v.fleetNo}</option>)}</select>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="all">All statuses</option>{JOB_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
      </div>
      {JOB_STATUSES.map((s) => {
        const col = jobs.filter((j) => j.status === s)
        if (col.length === 0) return null
        return (
          <div key={s} className="card">
            <div className="row row--between"><h3>{label(s)}</h3><span className="pill">{col.length}</span></div>
            {col.map((j) => (
              <button key={j.id} type="button" className="kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setDetail(j)}>
                <div className="row row--between"><strong>{j.reference} · {j.customer}</strong><Badge value={j.status} /></div>
                <span className="xs muted">{nm.truck(j.vehicleId)} · {nm.driver(j.driverId)} · {j.pallets} plt{j.stopId ? ' · linked stop' : ''}</span>
              </button>
            ))}
          </div>
        )
      })}
      {jobs.length === 0 && <div className="card"><p className="small muted">No jobs. Tap “New delivery job” and pick a stop from the master list.</p></div>}
      {detail && <JobDetail job={detail} data={data} app={app} onClose={() => setDetail(null)} onEdit={() => { setEditing(detail); setDetail(null) }} />}
      {editing && <JobDialog data={data} job={editing === 'new' ? null : editing} stops={app.allStops} onClose={() => setEditing(null)} />}
    </div>
  )
}

function Vehicles({ data, now, setEdit }: SectionProps) {
  const [kind, setKind] = useState('all')
  const rows = data.vehicles.filter((v) => kind === 'all' || (kind === 'trucks' ? v.kind !== 'trailer' : kind === 'off_road' ? v.status === 'off_road' : v.kind === 'trailer'))
  const t = todayAU()
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Vehicles" subtitle="Trucks and trailers, with registration, inspection and service dates.">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'vehicles', record: null })}>Add vehicle</button>
      </Header>
      <div className="grid-2">
        <Stat label="Trucks" value={data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired').length} />
        <Stat label="Trailers" value={data.vehicles.filter((v) => v.kind === 'trailer' && v.status !== 'retired').length} />
        <Stat label="Active" value={data.vehicles.filter((v) => v.status === 'active').length} tone="good" />
        <Stat label="Off road" value={data.vehicles.filter((v) => v.status === 'off_road').length} tone={data.vehicles.some((v) => v.status === 'off_road') ? 'critical' : undefined} />
      </div>
      <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="all">All vehicles</option><option value="trucks">Trucks</option><option value="trailer">Trailers</option><option value="off_road">Off road</option>
      </select>
      {rows.map((v: Vehicle) => (
        <div key={v.id} className="card">
          <div className="row row--between"><strong>{vehicleName(v)}</strong><Badge value={v.status} /></div>
          <span className="xs muted">{label(v.kind)} · {v.make} {v.model} · {v.requiredLicence} · {v.kind === 'trailer' ? '' : num(v.odometerKm) + ' km · '}{v.palletCapacity ?? '—'} plt</span>
          <div className="row row--wrap">
            <span className={`pill ${dateState(v.regoExpiry, t) === 'overdue' ? 'pill--red' : dateState(v.regoExpiry, t) === 'soon' ? 'pill--amber' : ''}`}>Rego {formatDateAU(v.regoExpiry)}</span>
            <span className={`pill ${dateState(v.coiExpiry, t) === 'overdue' ? 'pill--red' : dateState(v.coiExpiry, t) === 'soon' ? 'pill--amber' : ''}`}>COI {formatDateAU(v.coiExpiry)}</span>
            <span className={`pill ${serviceStatus(v, t) === 'overdue' ? 'pill--red' : serviceStatus(v, t) === 'soon' ? 'pill--amber' : ''}`}>Service {formatDateAU(v.nextServiceDate)}{v.nextServiceKm ? ' / ' + num(v.nextServiceKm) + ' km' : ''}</span>
          </div>
          {v.status === 'off_road' && v.offRoadReason && <span className="xs red">{v.offRoadReason}</span>}
          <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'vehicles', record: v as unknown as Record<string, unknown> & { id: string } })}>Edit</button>
        </div>
      ))}
      {rows.length === 0 && <div className="card"><p className="small muted">No vehicles yet. Add your truck, or import a Fleet Manager backup in Settings.</p></div>}
      <span className="xs muted">Updated {formatDateAU(new Date(now).toISOString())}</span>
    </div>
  )
}

function FatigueLog({ driver, data, onClose, setEdit }: { driver: Driver; data: FleetSnapshot; onClose: () => void; setEdit: (e: EditState) => void }) {
  const a = assessFatigue(driver.id, data.fatigueEntries, Date.now())
  const entries = data.fatigueEntries.filter((e) => e.driverId === driver.id).sort((x, y) => y.start.localeCompare(x.start))
  return (
    <Modal title={`Work and rest · ${driver.name}`} onClose={onClose}>
      <Badge value={a.level} />
      {a.messages.map((m, i) => <p key={i} className={`xs ${m.level === 'breach' ? 'red' : 'amber'}`}>{m.text}</p>)}
      {a.windows.map((w) => (
        <div key={w.rule.key} className="row row--between xs"><span>{w.rule.label}</span><span>Work {formatDuration(w.workMs)} / max {formatDuration(w.rule.maxWorkMs)} · rest {formatDuration(w.restMs)}</span><Badge value={w.level} /></div>
      ))}
      <div className="row row--between"><h3>Log</h3><button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'fatigueEntries', record: null, initial: { driverId: driver.id } })}>Add entry</button></div>
      {entries.map((e) => (
        <div key={e.id} className="row row--between xs">
          <span><Badge value={e.kind} /> {formatDateAU(e.start)} → {e.end ? formatDateAU(e.end) : 'Ongoing'} · {formatDuration((e.end ? Date.parse(e.end) : Date.now()) - Date.parse(e.start))}</span>
          <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'fatigueEntries', record: e as unknown as Record<string, unknown> & { id: string } })}>Edit</button>
        </div>
      ))}
      <p className="xs muted">Advisory check against NHVR standard hours for solo drivers. The official work diary remains the legal record.</p>
    </Modal>
  )
}

function Drivers({ data, now, setEdit, app }: SectionProps) {
  const [log, setLog] = useState<Driver | null>(null)
  const assessments = new Map(data.drivers.map((d) => [d.id, assessFatigue(d.id, data.fatigueEntries, now)]))
  const t = todayAU()
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Drivers" subtitle="Driver pool, licences and work and rest against NHVR standard hours.">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'drivers', record: null })}>Add driver</button>
      </Header>
      <div className="grid-2">
        <Stat label="Driver pool" value={data.drivers.filter((d) => d.status !== 'inactive').length} />
        <Stat label="Available" value={data.drivers.filter((d) => d.status === 'available').length} tone="good" />
        <Stat label="Licence warnings" value={data.drivers.filter((d) => d.status !== 'inactive' && ['soon', 'overdue'].includes(dateState(d.licenceExpiry, t))).length} />
        <Stat label="Fatigue alerts" value={[...assessments.values()].filter((a) => a.level === 'warning' || a.level === 'breach').length} tone="critical" />
      </div>
      {data.drivers.map((d) => {
        const a = assessments.get(d.id)
        return (
          <div key={d.id} className="card">
            <div className="row row--between"><strong>{d.name}</strong><Badge value={d.status} /></div>
            <span className="xs muted">{label(d.employment)} · {d.licenceClass} {d.licenceState} · expires {formatDateAU(d.licenceExpiry)} · {d.fatiguePlan.toUpperCase()}</span>
            <div className="row row--wrap xs">
              <span className="pill">5½ h: {formatDuration(a?.windows[0]?.workMs ?? 0)}</span>
              <span className="pill">24 h: {formatDuration(a?.windows[3]?.workMs ?? 0)}</span>
              <span className="pill">7 days: {formatDuration(a?.windows[4]?.workMs ?? 0)}</span>
              {d.status !== 'inactive' && a && <Badge value={a.level} />}
            </div>
            <div className="row">
              <button type="button" className="btn btn--sm" onClick={() => setLog(d)}>View log</button>
              <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'drivers', record: d as unknown as Record<string, unknown> & { id: string } })}>Edit</button>
            </div>
          </div>
        )
      })}
      {data.drivers.length === 0 && <div className="card"><p className="small muted">No drivers yet.</p></div>}
      <div className="card">
        <div className="row row--between"><h3>My breaks today (Fatigue tab)</h3><Badge value={app.fatigue.overallLevel} /></div>
        {app.state.breaks.length === 0 ? <p className="small muted">No breaks logged today.</p> : app.state.breaks.map((b) => (
          <div key={b.id} className="row row--between xs"><span>{formatBrisbaneTime(b.startAt)} → {b.endAt ? formatBrisbaneTime(b.endAt) : 'On break'}</span><span>{formatDuration((b.endAt ? Date.parse(b.endAt) : now) - Date.parse(b.startAt))}</span></div>
        ))}
      </div>
      {log && <FatigueLog driver={log} data={data} onClose={() => setLog(null)} setEdit={setEdit} />}
    </div>
  )
}

function PreStartForm({ data, onClose }: { data: FleetSnapshot; onClose: () => void }) {
  const { pushToast } = useApp()
  const [vehicleId, setVehicle] = useState('')
  const [trailerId, setTrailer] = useState('')
  const [driverId, setDriver] = useState('')
  const [odo, setOdo] = useState('')
  const [results, setResults] = useState<Record<string, CheckResult | ''>>({})
  const [failures, setFailures] = useState<Record<string, { severity: Defect['severity']; description: string }>>({})
  const [notesText, setNotes] = useState('')
  const [error, setError] = useState('')
  function chooseVehicle(id: string) {
    setVehicle(id)
    const v = data.vehicles.find((x) => x.id === id)
    setOdo(v ? String(v.odometerKm) : '')
    const a = data.assignments.find((x) => x.vehicleId === id && x.date === todayAU() && (x.status === 'active' || x.status === 'planned'))
    setTrailer(a?.trailerId ?? '')
    if (a) setDriver(a.driverId)
  }
  async function submit() {
    try {
      if (!vehicleId || !driverId) throw new Error('Choose a vehicle and driver.')
      if (PRESTART_ITEMS.some((i) => !results[i.key])) throw new Error('Answer every checklist item.')
      if (odo.trim() === '') throw new Error('Enter the odometer reading.')
      const failed = PRESTART_ITEMS.filter((i) => results[i.key] === 'fail')
      for (const i of failed) if (!failures[i.key]?.description.trim()) throw new Error(`Describe the problem with: ${i.label}.`)
      const at = new Date().toISOString()
      const demo = data.vehicles.find((v) => v.id === vehicleId)?.demo ?? false
      const check = newRecord({ vehicleId, trailerId: trailerId || null, driverId, checkedAt: at, odometerKm: Number(odo), items: PRESTART_ITEMS.map((i) => ({ ...i, result: results[i.key] as CheckResult })), result: failed.length ? 'fail' as const : 'pass' as const, notes: notesText.trim() }, demo, 'check')
      const driverName = data.drivers.find((d) => d.id === driverId)?.name ?? 'Driver'
      const defects: Defect[] = failed.map((i) => newRecord({
        vehicleId, driverId, preStartId: check.id, category: i.label, severity: failures[i.key]?.severity ?? 'minor', description: failures[i.key]?.description.trim() ?? '',
        reportedAt: at, status: 'open' as const, repairNotes: '', repairedBy: '', repairedAt: null, signedOffBy: '', signedOffAt: null, signoffNotes: '', cost: 0,
        history: [{ at, status: 'open' as const, by: driverName, note: 'Raised from pre-start check' }],
      }, demo, 'defect'))
      await updateFleet((s) => ({
        ...s,
        preStartChecks: [check, ...s.preStartChecks],
        defects: [...defects, ...s.defects],
        vehicles: s.vehicles.map((v) => {
          if (v.id !== vehicleId && v.id !== trailerId) return v
          const odoNext = v.id === vehicleId ? Math.max(v.odometerKm, Number(odo)) : v.odometerKm
          const grounded = defects.some((d) => d.severity !== 'minor') && v.id === vehicleId
          return { ...v, odometerKm: odoNext, status: grounded ? 'off_road' : v.status, offRoadReason: grounded ? defects.find((d) => d.severity !== 'minor')?.description ?? v.offRoadReason : v.offRoadReason }
        }),
      }))
      pushToast(failed.length ? 'Pre-start saved and defects raised.' : 'Pre-start check saved: passed.')
      onClose()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  return (
    <Modal title="New pre-start check" onClose={onClose}>
      <label className="field"><span className="field__label">Vehicle *</span><select className="select" value={vehicleId} onChange={(e) => chooseVehicle(e.target.value)}><option value="">Choose…</option>{data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired').map((v) => <option key={v.id} value={v.id}>{vehicleName(v)}</option>)}</select></label>
      <div className="grid-2">
        <label className="field"><span className="field__label">Trailer</span><select className="select" value={trailerId} onChange={(e) => setTrailer(e.target.value)}><option value="">None</option>{data.vehicles.filter((v) => v.kind === 'trailer').map((v) => <option key={v.id} value={v.id}>{vehicleName(v)}</option>)}</select></label>
        <label className="field"><span className="field__label">Driver *</span><select className="select" value={driverId} onChange={(e) => setDriver(e.target.value)}><option value="">Choose…</option>{data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      </div>
      <label className="field"><span className="field__label">Odometer (km) *</span><input className="input" type="number" value={odo} onChange={(e) => setOdo(e.target.value)} /></label>
      <button type="button" className="btn btn--sm" onClick={() => setResults(Object.fromEntries(PRESTART_ITEMS.map((i) => [i.key, 'pass'])))}>Mark all pass</button>
      {PRESTART_ITEMS.map((i) => (
        <div key={i.key} className="kpi">
          <div className="row row--between">
            <span className="small">{i.label}</span>
            <div className="row" style={{ gap: 4 }}>
              {(['pass', 'fail', 'na'] as CheckResult[]).map((r) => (
                <button key={r} type="button" className={`btn btn--sm ${results[i.key] === r ? (r === 'fail' ? 'btn--red' : 'btn--green') : ''}`} onClick={() => setResults((o) => ({ ...o, [i.key]: r }))}>{r === 'na' ? 'N/A' : label(r)}</button>
              ))}
            </div>
          </div>
          {results[i.key] === 'fail' && (
            <div className="col">
              <select className="select" value={failures[i.key]?.severity ?? 'minor'} onChange={(e) => setFailures((o) => ({ ...o, [i.key]: { severity: e.target.value as Defect['severity'], description: o[i.key]?.description ?? '' } }))}>
                <option value="minor">Minor — vehicle may stay in use</option><option value="major">Major — take off road</option><option value="critical">Critical — take off road</option>
              </select>
              <input className="input" placeholder="Describe the problem" value={failures[i.key]?.description ?? ''} onChange={(e) => setFailures((o) => ({ ...o, [i.key]: { severity: o[i.key]?.severity ?? 'minor', description: e.target.value } }))} />
            </div>
          )}
        </div>
      ))}
      <textarea className="textarea" placeholder="Notes" value={notesText} onChange={(e) => setNotes(e.target.value)} />
      {error && <p className="small red">{error}</p>}
      <button type="button" className="btn btn--green" onClick={() => void submit()}>Save pre-start</button>
    </Modal>
  )
}

function DefectDialog({ id, data, onClose }: { id: string; data: FleetSnapshot; onClose: () => void }) {
  const { pushToast } = useApp()
  const d = data.defects.find((x) => x.id === id)
  const [action, setAction] = useState<'start' | 'repair' | 'signoff' | 'reject' | null>(null)
  const [by, setBy] = useState('')
  const [note, setNote] = useState('')
  const [cost, setCost] = useState('')
  const [error, setError] = useState('')
  if (!d) return null
  const labels = { start: 'Start repair', repair: 'Record repair', signoff: 'Sign off', reject: 'Send back to repair' }
  const available: Array<keyof typeof labels> = d.status === 'open' ? ['start'] : d.status === 'in_repair' ? ['repair'] : d.status === 'awaiting_signoff' ? ['signoff', 'reject'] : []
  async function submit() {
    if (!action || !d) return
    try {
      if (!by.trim()) throw new Error('Enter the name of the person doing this step.')
      if ((action === 'repair' || action === 'reject') && !note.trim()) throw new Error(action === 'repair' ? 'Describe the repair.' : 'Give a reason for sending the repair back.')
      const at = new Date().toISOString()
      const status: Defect['status'] = action === 'start' || action === 'reject' ? 'in_repair' : action === 'repair' ? 'awaiting_signoff' : 'closed'
      const patch: Partial<Defect> = { status }
      if (action === 'repair') Object.assign(patch, { repairNotes: note.trim(), repairedBy: by.trim(), repairedAt: at, cost: cost !== '' ? Number(cost) : d.cost })
      if (action === 'signoff') Object.assign(patch, { signedOffBy: by.trim(), signedOffAt: at, signoffNotes: note.trim() })
      await updateFleet((s) => {
        const defects = s.defects.map((x) => x.id === d.id ? { ...x, ...patch, history: [...x.history, { at, status, by: by.trim(), note: note.trim() }] } : x)
        let serviceRecords = s.serviceRecords
        const finalCost = action === 'repair' && cost !== '' ? Number(cost) : d.cost
        if (action === 'signoff' && finalCost > 0) {
          const v = s.vehicles.find((x) => x.id === d.vehicleId)
          serviceRecords = [newRecord({ vehicleId: d.vehicleId, type: 'repair' as const, date: todayAU(), odometerKm: v?.odometerKm ?? 0, description: d.repairNotes || note.trim(), workshop: d.repairedBy, partsCost: 0, labourCost: finalCost, nextDueDate: null, nextDueKm: null, defectId: d.id }, d.demo, 'svc'), ...serviceRecords]
        }
        const vehicles = s.vehicles.map((v) => {
          if (v.id !== d.vehicleId) return v
          const stillGrounded = defects.some((x) => x.vehicleId === v.id && x.status !== 'closed' && x.severity !== 'minor')
          if (!stillGrounded && v.status === 'off_road' && !v.manualOffRoad) return { ...v, status: 'active' as const, offRoadReason: '' }
          return v
        })
        return { ...s, defects, serviceRecords, vehicles }
      })
      pushToast('Defect updated.')
      setAction(null); setNote(''); setBy(''); setCost('')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  return (
    <Modal title={`Defect · ${vehicleName(data.vehicles.find((v) => v.id === d.vehicleId))}`} onClose={onClose}>
      <div className="row"><Badge value={d.severity} /><Badge value={d.status} /></div>
      <p><b>{d.category}</b><br />{d.description}</p>
      {d.history.map((h, i) => <div key={i} className="xs"><Badge value={h.status} /> {formatDateAU(h.at)} · {h.by} {h.note && '· ' + h.note}</div>)}
      {d.cost > 0 && <p className="small">Repair cost: {money(d.cost)}</p>}
      {!action && available.length > 0 && <div className="row row--wrap">{available.map((a) => <button key={a} type="button" className={`btn ${a === 'reject' ? '' : 'btn--primary'}`} onClick={() => setAction(a)}>{labels[a]}</button>)}</div>}
      {action && (
        <div className="col">
          <input className="input" placeholder={action === 'signoff' || action === 'reject' ? 'Manager name *' : 'Mechanic or workshop *'} value={by} onChange={(e) => setBy(e.target.value)} />
          <textarea className="textarea" placeholder={action === 'repair' ? 'Repair details *' : action === 'reject' ? 'Reason *' : 'Notes'} value={note} onChange={(e) => setNote(e.target.value)} />
          {action === 'repair' && <input className="input" type="number" placeholder="Repair cost ($)" value={cost} onChange={(e) => setCost(e.target.value)} />}
          {error && <p className="small red">{error}</p>}
          <div className="grid-2"><button type="button" className="btn btn--primary" onClick={() => void submit()}>{labels[action]}</button><button type="button" className="btn" onClick={() => setAction(null)}>Cancel</button></div>
        </div>
      )}
    </Modal>
  )
}

function Checks({ data, nm }: SectionProps) {
  const { pushToast } = useApp()
  const [tab, setTab] = useState<'defects' | 'checks'>('defects')
  const [modal, setModal] = useState<'check' | 'defect' | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const [nd, setNd] = useState({ vehicleId: '', severity: 'minor' as Defect['severity'], driverId: '', category: '', description: '', by: '' })
  const defects = data.defects.filter((d) => showClosed || d.status !== 'closed')
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Checks and defects" subtitle="Daily pre-start checks. Major and critical defects keep a vehicle off road until the repair is signed off.">
        <button type="button" className="btn btn--sm" onClick={() => setModal('defect')}>Report defect</button>
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setModal('check')}>New pre-start check</button>
      </Header>
      <div className="grid-2">
        <Stat label="Open defects" value={data.defects.filter((d) => d.status === 'open').length} />
        <Stat label="In repair" value={data.defects.filter((d) => d.status === 'in_repair').length} tone="warning" />
        <Stat label="Awaiting sign-off" value={data.defects.filter((d) => d.status === 'awaiting_signoff').length} tone="warning" />
        <Stat label="Pre-start checks" value={data.preStartChecks.length} detail={`${data.preStartChecks.filter((c) => c.result === 'fail').length} with faults`} />
      </div>
      <div className="grid-2">
        <button type="button" className={`btn btn--sm ${tab === 'defects' ? 'btn--primary' : ''}`} onClick={() => setTab('defects')}>Defects</button>
        <button type="button" className={`btn btn--sm ${tab === 'checks' ? 'btn--primary' : ''}`} onClick={() => setTab('checks')}>Pre-start history</button>
      </div>
      {tab === 'defects' ? (
        <div className="card">
          <label className="row small"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed</label>
          {defects.length === 0 && <p className="small muted">No defects to show.</p>}
          {defects.map((d) => (
            <div key={d.id} className="kpi">
              <div className="row row--between"><strong>{nm.vehicle(d.vehicleId)}</strong><div className="row"><Badge value={d.severity} /><Badge value={d.status} /></div></div>
              <span className="small">{d.description}</span>
              <div className="row row--between xs muted"><span>{d.category} · {formatDateAU(d.reportedAt)} · {nm.driver(d.driverId)}</span><button type="button" className="btn btn--sm" onClick={() => setSelected(d.id)}>{d.status === 'closed' ? 'View' : 'Update'}</button></div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card">
          <h3>Pre-start history</h3>
          {data.preStartChecks.length === 0 && <p className="small muted">No pre-start checks yet.</p>}
          {[...data.preStartChecks].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)).map((c) => (
            <div key={c.id} className="kpi">
              <div className="row row--between"><strong>{nm.vehicle(c.vehicleId)}{c.trailerId ? ' + ' + nm.truck(c.trailerId) : ''}</strong><Badge value={c.result} /></div>
              <span className="xs muted">{formatDateAU(c.checkedAt)} · {nm.driver(c.driverId)} · {num(c.odometerKm)} km · {c.items.filter((i) => i.result === 'fail').length} failed of {c.items.length}</span>
            </div>
          ))}
        </div>
      )}
      {modal === 'check' && <PreStartForm data={data} onClose={() => setModal(null)} />}
      {modal === 'defect' && (
        <Modal title="Report defect" onClose={() => setModal(null)}>
          <select className="select" value={nd.vehicleId} onChange={(e) => setNd({ ...nd, vehicleId: e.target.value })}><option value="">Vehicle *</option>{data.vehicles.map((v) => <option key={v.id} value={v.id}>{vehicleName(v)}</option>)}</select>
          <select className="select" value={nd.severity} onChange={(e) => setNd({ ...nd, severity: e.target.value as Defect['severity'] })}><option value="minor">Minor</option><option value="major">Major — take off road</option><option value="critical">Critical — take off road</option></select>
          <select className="select" value={nd.driverId} onChange={(e) => setNd({ ...nd, driverId: e.target.value })}><option value="">Driver (optional)</option>{data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <input className="input" placeholder="Category (e.g. Lights)" value={nd.category} onChange={(e) => setNd({ ...nd, category: e.target.value })} />
          <textarea className="textarea" placeholder="Describe the defect *" value={nd.description} onChange={(e) => setNd({ ...nd, description: e.target.value })} />
          <input className="input" placeholder="Reported by *" value={nd.by} onChange={(e) => setNd({ ...nd, by: e.target.value })} />
          <button type="button" className="btn btn--green" onClick={() => {
            if (!nd.vehicleId || !nd.description.trim() || !nd.by.trim()) { pushToast('Vehicle, description and reporter are required.'); return }
            const at = new Date().toISOString()
            const demo = data.vehicles.find((v) => v.id === nd.vehicleId)?.demo ?? false
            const d = newRecord({ vehicleId: nd.vehicleId, driverId: nd.driverId || null, preStartId: null, category: nd.category.trim() || 'General', severity: nd.severity, description: nd.description.trim(), reportedAt: at, status: 'open' as const, repairNotes: '', repairedBy: '', repairedAt: null, signedOffBy: '', signedOffAt: null, signoffNotes: '', cost: 0, history: [{ at, status: 'open' as const, by: nd.by.trim(), note: 'Defect reported' }] }, demo, 'defect')
            void updateFleet((s) => ({ ...s, defects: [d, ...s.defects], vehicles: s.vehicles.map((v) => v.id === nd.vehicleId && nd.severity !== 'minor' ? { ...v, status: 'off_road', offRoadReason: nd.description.trim() } : v) }))
            pushToast('Defect reported.')
            setModal(null)
          }}>Save defect</button>
        </Modal>
      )}
      {selected && <DefectDialog id={selected} data={data} onClose={() => setSelected(null)} />}
    </div>
  )
}

function Maintenance({ data, now, nm, setEdit }: SectionProps) {
  const [vehicle, setVehicle] = useState('')
  const [tab, setTab] = useState<'schedule' | 'history' | 'tyres'>('schedule')
  const t = todayAU()
  const vehicles = data.vehicles.filter((v) => v.status !== 'retired' && (!vehicle || v.id === vehicle))
  const records = data.serviceRecords.filter((r) => !vehicle || r.vehicleId === vehicle).sort((a, b) => b.date.localeCompare(a.date))
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Maintenance" subtitle="Services are due on the scheduled date or at the odometer limit, whichever comes first.">
        <select className="select" style={{ width: 'auto' }} value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="">All vehicles</option>{data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.fleetNo}</option>)}</select>
      </Header>
      <div className="grid-2">
        <Stat label="Overdue services" value={vehicles.filter((v) => serviceStatus(v, t) === 'overdue').length} tone="critical" />
        <Stat label="Due soon" value={vehicles.filter((v) => serviceStatus(v, t) === 'soon').length} detail="Within 30 days or 1,000 km" tone="warning" />
        <Stat label="Service records" value={records.length} />
        <Stat label="Total maintenance cost" value={money(records.reduce((s, r) => s + r.partsCost + r.labourCost, 0))} />
      </div>
      <div className="grid-3">
        {(['schedule', 'history', 'tyres'] as const).map((k) => <button key={k} type="button" className={`btn btn--sm ${tab === k ? 'btn--primary' : ''}`} onClick={() => setTab(k)}>{k === 'schedule' ? 'Service schedule' : k === 'history' ? 'Service history' : 'Tyres'}</button>)}
      </div>
      {tab === 'schedule' && vehicles.map((v) => {
        const last = data.serviceRecords.filter((r) => r.vehicleId === v.id).sort((a, b) => b.date.localeCompare(a.date))[0]
        const left = v.kind !== 'trailer' && v.nextServiceKm !== null ? v.nextServiceKm - v.odometerKm : null
        const st = serviceStatus(v, t)
        return (
          <div key={v.id} className="card">
            <div className="row row--between"><strong>{vehicleName(v)}</strong><Badge value={st} text={st === 'soon' ? 'Due soon' : st === 'none' ? 'Not scheduled' : undefined} /></div>
            <span className="xs muted">{v.make} {v.model} · {v.kind === 'trailer' ? '' : num(v.odometerKm) + ' km · '}due {formatDateAU(v.nextServiceDate)}{v.nextServiceKm ? ' / ' + num(v.nextServiceKm) + ' km' : ''}{left !== null ? ` · ${num(left)} km remaining` : ''} · last {last ? formatDateAU(last.date) : '—'}</span>
            <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'serviceRecords', record: null, initial: { vehicleId: v.id, odometerKm: v.odometerKm } })}>Record service</button>
          </div>
        )
      })}
      {tab === 'history' && (
        <div className="card">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'serviceRecords', record: null, initial: vehicle ? { vehicleId: vehicle } : undefined })}>Add service record</button>
          {records.map((r) => (
            <div key={r.id} className="kpi">
              <div className="row row--between"><strong>{nm.vehicle(r.vehicleId)}</strong><Badge value={r.type} /></div>
              <span className="small">{r.description}</span>
              <div className="row row--between xs muted"><span>{formatDateAU(r.date)} · {num(r.odometerKm)} km · {r.workshop}</span><button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'serviceRecords', record: r as unknown as Record<string, unknown> & { id: string } })}>{money(r.partsCost + r.labourCost)} · Edit</button></div>
            </div>
          ))}
        </div>
      )}
      {tab === 'tyres' && (
        <div className="card">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'tyres', record: null, initial: vehicle ? { vehicleId: vehicle } : undefined })}>Add tyre</button>
          {data.tyres.filter((x) => !vehicle || x.vehicleId === vehicle).map((ty) => (
            <div key={ty.id} className="kpi">
              <div className="row row--between"><strong>{nm.vehicle(ty.vehicleId)} · {ty.position}</strong><Badge value={ty.treadMm < 1.5 && ty.status === 'fitted' ? 'critical' : ty.status} text={ty.treadMm < 1.5 && ty.status === 'fitted' ? 'Tread < 1.5 mm' : undefined} /></div>
              <div className="row row--between xs muted"><span>{ty.brand} {ty.serial} · {ty.treadMm} mm{ty.pressureKpa ? ' · ' + ty.pressureKpa + ' kPa' : ''} · inspected {formatDateAU(ty.inspectedDate)}</span><button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'tyres', record: ty as unknown as Record<string, unknown> & { id: string } })}>Edit</button></div>
            </div>
          ))}
        </div>
      )}
      <span className="xs muted">As at {formatDateAU(new Date(now).toISOString())}</span>
    </div>
  )
}

function Fuel({ data, now, nm, setEdit }: SectionProps) {
  const [period, setPeriod] = useState('30')
  const [vehicle, setVehicle] = useState('')
  const [tab, setTab] = useState<'summary' | 'fuel' | 'expenses'>('summary')
  const cutoff = period === 'all' ? '0000' : new Date(now - Number(period) * 86400_000).toISOString().slice(0, 10)
  const fuel = data.fuelEntries.filter((f) => f.date >= cutoff && (!vehicle || f.vehicleId === vehicle))
  const expenses = data.expenses.filter((e) => e.date >= cutoff && (!vehicle || e.vehicleId === vehicle))
  const services = data.serviceRecords.filter((s) => s.date >= cutoff && (!vehicle || s.vehicleId === vehicle))
  const fuelCost = fuel.reduce((s, f) => s + f.cost, 0)
  const litres = fuel.filter((f) => f.fuelType === 'diesel').reduce((s, f) => s + f.litres, 0)
  const maintenance = services.reduce((s, r) => s + r.partsCost + r.labourCost, 0)
  const other = expenses.reduce((s, e) => s + e.amount, 0)
  const rows = data.vehicles.filter((v) => !vehicle || v.id === vehicle).map((v) => {
    const f = fuelStats(v.id, fuel)
    const m = services.filter((s) => s.vehicleId === v.id).reduce((s, r) => s + r.partsCost + r.labourCost, 0)
    const o = expenses.filter((e) => e.vehicleId === v.id).reduce((s, e) => s + e.amount, 0)
    return { v, f, maintenance: m, other: o, total: f.fuelCost + m + o }
  })
  const measured = rows.reduce((s, r) => s + r.f.measuredLitres, 0)
  const distance = rows.reduce((s, r) => s + r.f.distanceKm, 0)
  const max = Math.max(1, ...rows.map((r) => r.total))
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Fuel and costs" subtitle="Diesel consumption, AdBlue, maintenance and other costs by vehicle.">
        <button type="button" className="btn btn--sm" onClick={() => downloadTextFile('fleet-costs-' + todayAU() + '.csv', ['Vehicle,Diesel L,L/100km,Fuel cost,Maintenance,Other,Total', ...rows.map((r) => [nm.vehicle(r.v.id), r.f.litres, r.f.litresPer100Km?.toFixed(1) ?? '', r.f.fuelCost, r.maintenance, r.other, r.total].join(','))].join('\n'))}>Export CSV</button>
      </Header>
      <div className="grid-2">
        <select className="select" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="all">All time</option></select>
        <select className="select" value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="">All vehicles</option>{data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.fleetNo}</option>)}</select>
      </div>
      <div className="grid-2">
        <Stat label="Fuel and AdBlue" value={money(fuelCost)} detail={num(litres) + ' L diesel'} />
        <Stat label="Fleet consumption" value={distance ? num(measured / distance * 100, 1) : '—'} detail="Litres per 100 km, full tank to full tank" />
        <Stat label="Maintenance" value={money(maintenance)} />
        <Stat label="Total costs" value={money(fuelCost + maintenance + other)} detail={'Includes ' + money(other) + ' other costs'} />
      </div>
      <div className="grid-3">
        {(['summary', 'fuel', 'expenses'] as const).map((k) => <button key={k} type="button" className={`btn btn--sm ${tab === k ? 'btn--primary' : ''}`} onClick={() => setTab(k)}>{k === 'summary' ? 'Cost by vehicle' : k === 'fuel' ? 'Fuel log' : 'Other expenses'}</button>)}
      </div>
      {tab === 'summary' && rows.map((r) => (
        <div key={r.v.id} className="kpi">
          <div className="row row--between"><strong>{vehicleName(r.v)}</strong><strong>{money(r.total)}</strong></div>
          <div className="bar"><div className="bar__fill" style={{ width: (r.total / max * 100) + '%', background: 'var(--amber)' }} /></div>
          <span className="xs muted">{r.v.kind === 'trailer' ? '' : num(r.f.litres) + ' L · '}{r.f.litresPer100Km === null ? '' : num(r.f.litresPer100Km, 1) + ' L/100 km · '}fuel {money(r.f.fuelCost)} · maint {money(r.maintenance)} · other {money(r.other)}{r.f.distanceKm ? ' · $' + num(r.f.fuelCost / r.f.distanceKm, 2) + '/km' : ''}</span>
        </div>
      ))}
      {tab === 'fuel' && (
        <div className="card">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'fuelEntries', record: null, initial: vehicle ? { vehicleId: vehicle } : undefined })}>Add fuel entry</button>
          {[...fuel].sort((a, b) => b.date.localeCompare(a.date)).map((f) => (
            <div key={f.id} className="kpi">
              <div className="row row--between"><strong>{nm.vehicle(f.vehicleId)}</strong><span>{money(f.cost)}</span></div>
              <div className="row row--between xs muted"><span>{formatDateAU(f.date)} · {label(f.fuelType)} {f.litres} L · {num(f.odometerKm)} km{f.fullTank ? ' · full' : ''} · {f.station}</span><button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'fuelEntries', record: f as unknown as Record<string, unknown> & { id: string } })}>Edit</button></div>
            </div>
          ))}
        </div>
      )}
      {tab === 'expenses' && (
        <div className="card">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'expenses', record: null })}>Add expense</button>
          {[...expenses].sort((a, b) => b.date.localeCompare(a.date)).map((e) => (
            <div key={e.id} className="kpi">
              <div className="row row--between"><strong>{e.description}</strong><span>{money(e.amount)}</span></div>
              <div className="row row--between xs muted"><span>{formatDateAU(e.date)} · {label(e.category)} · {e.vehicleId ? nm.vehicle(e.vehicleId) : 'Fleet'}</span><button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'expenses', record: e as unknown as Record<string, unknown> & { id: string } })}>Edit</button></div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Pallets({ data, nm, setEdit, app, goToTab }: SectionProps) {
  const [account, setAccount] = useState('')
  const totals = (p: string) => data.palletAccounts.filter((a) => a.provider === p).reduce((s, a) => s + palletBalance(a, data.palletMovements).balance, 0)
  const hire = data.palletAccounts.reduce((s, a) => s + palletBalance(a, data.palletMovements).dailyHire, 0)
  const pending = data.palletMovements.filter((m) => !m.confirmed).length
  const runChepOff = app.state.runStops.reduce((s, e) => s + e.chepOff, 0)
  const runChepOn = app.state.runStops.reduce((s, e) => s + e.chepOn, 0)
  const runDockets = app.state.runStops.filter((e) => e.chepOff !== e.chepOn)
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Pallets" subtitle="Balances are the pallets on the operator's account. Unconfirmed transfers remain the operator's responsibility.">
        <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'palletAccounts', record: null })}>Add pallet account</button>
      </Header>
      <div className="grid-2">
        <Stat label="CHEP balance" value={num(totals('CHEP'))} />
        <Stat label="Loscam balance" value={num(totals('Loscam'))} />
        <Stat label="Estimated daily hire" value={money(hire)} detail="At the rates entered for each account" />
        <Stat label="Unconfirmed movements" value={pending} tone={pending ? 'warning' : 'good'} />
      </div>
      {data.palletAccounts.map((a) => {
        const b = palletBalance(a, data.palletMovements)
        return (
          <div key={a.id} className="card">
            <div className="row row--between"><div className="row"><Badge value={a.provider} /><strong>{a.name}</strong></div><button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'palletAccounts', record: a as unknown as Record<string, unknown> & { id: string } })}>Edit</button></div>
            <div className="grid-3">
              <Stat label="Balance" value={num(b.balance)} />
              <Stat label="Received" value={num(b.received)} />
              <Stat label="Out / returned" value={num(b.transferred + b.returned)} />
            </div>
            <span className="xs muted">Pending out {b.pendingOut} · pending in {b.pendingIn} · daily hire {money(b.dailyHire)}{b.statementDifference !== null ? ` · statement difference ${b.statementDifference}` : ''}</span>
          </div>
        )
      })}
      <div className="card">
        <div className="row row--between"><h3>Today's CHEP from the run</h3><button type="button" className="btn btn--sm" onClick={() => goToTab('chep')}>Open CHEP</button></div>
        <span className="small">{runChepOff} off / {runChepOn} on · {runDockets.length} docket(s) required</span>
        {runDockets.length > 0 && (
          <button type="button" className="btn btn--sm btn--primary" onClick={() => {
            const chep = data.palletAccounts.find((a) => a.provider === 'CHEP')
            if (!chep) { app.pushToast('Add a CHEP account first.'); return }
            void updateFleet((s) => ({ ...s, palletMovements: [...runDockets.map((e) => newRecord({ accountId: chep.id, date: todayAU(), type: (e.chepOff > e.chepOn ? 'transferred' : 'received') as 'transferred' | 'received', quantity: Math.abs(e.chepOff - e.chepOn), counterparty: app.stopsById.get(e.stopId)?.name ?? e.stopId, vehicleId: null, docket: e.chepDocketRef, confirmed: Boolean(e.chepDocketRef), notes: 'From run CHEP mismatch' }, false, 'pm')), ...s.palletMovements] }))
            app.pushToast('CHEP mismatches added as pallet movements.')
          }}>Add today's CHEP mismatches to ledger</button>
        )}
      </div>
      <div className="card">
        <div className="row row--between"><h3>Pallet movements</h3>
          <select className="select" style={{ width: 'auto' }} value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All accounts</option>{data.palletAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        </div>
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'palletMovements', record: null, initial: account ? { accountId: account } : undefined })}>Record movement</button>
        {[...data.palletMovements].filter((m) => !account || m.accountId === account).sort((a, b) => b.date.localeCompare(a.date)).map((m) => (
          <div key={m.id} className="kpi">
            <div className="row row--between"><strong>{m.counterparty}</strong>{m.confirmed ? <Badge value="confirmed" /> : <button type="button" className="btn btn--sm" onClick={() => {
              const docket = m.docket || window.prompt('Docket reference to confirm this movement:') || ''
              if (!docket.trim()) return
              void updateFleet((s) => ({ ...s, palletMovements: s.palletMovements.map((x) => x.id === m.id ? { ...x, confirmed: true, docket: docket.trim() } : x) }))
            }}>Confirm</button>}</div>
            <div className="row row--between xs muted"><span>{formatDateAU(m.date)} · {label(m.type)} · {m.quantity} · {data.palletAccounts.find((a) => a.id === m.accountId)?.name}{m.vehicleId ? ' · ' + nm.truck(m.vehicleId) : ''}{m.docket ? ' · ' + m.docket : ''}</span><button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'palletMovements', record: m as unknown as Record<string, unknown> & { id: string } })}>Edit</button></div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Runs({ data, nm, setEdit, app, goToTab }: SectionProps) {
  const [date, setDate] = useState(todayAU())
  const rows = data.assignments.filter((a) => !date || a.date === date).sort((a, b) => a.startTime.localeCompare(b.startTime))
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Run allocation" subtitle="Assign drivers, trucks, trailers and pallet jacks. Licence, availability, vehicle and overlap checks apply.">
        <input className="input" type="date" style={{ width: 'auto' }} value={date} onChange={(e) => setDate(e.target.value)} />
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'assignments', record: null, initial: { date: date || todayAU() } })}>Add run</button>
      </Header>
      {rows.map((a) => {
        const chk = checkAssignment(a, data, Date.now(), a.id)
        const jobs = data.jobs.filter((j) => j.assignmentId === a.id)
        return (
          <div key={a.id} className="card">
            <div className="row row--between"><strong>{a.runName}</strong><Badge value={a.status} /></div>
            <span className="xs muted">{a.startTime}–{a.endTime} · {nm.driver(a.driverId)} · {nm.vehicle(a.vehicleId)}{a.trailerId ? ' + ' + nm.truck(a.trailerId) : ''}{a.jackId ? ' · jack ' + (data.palletJacks.find((j) => j.id === a.jackId)?.assetNo ?? '') : ''} · {jobs.length} job(s)</span>
            {chk.warnings.map((w) => <span key={w} className="xs amber">{w}</span>)}
            <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'assignments', record: a as unknown as Record<string, unknown> & { id: string } })}>Edit</button>
          </div>
        )
      })}
      {rows.length === 0 && <div className="card"><p className="small muted">No runs allocated for this date.</p></div>}
      <div className="card">
        <div className="row row--between"><h3>Today's driver run (BevChain Ops)</h3><button type="button" className="btn btn--sm" onClick={() => goToTab('run')}>Open run</button></div>
        {app.state.runStops.length === 0 ? <p className="small muted">No stops in today's run.</p> : app.state.runStops.map((e) => (
          <div key={e.entryId} className="row row--between xs"><span>#{e.sequence} {app.stopsById.get(e.stopId)?.name ?? e.stopId}</span><span className="muted">{e.departedAt ? 'Departed ' + formatBrisbaneTime(e.departedAt) : e.arrivedAt ? 'Arrived ' + formatBrisbaneTime(e.arrivedAt) : 'Pending'}</span></div>
        ))}
      </div>
    </div>
  )
}

function Equipment({ data, nm, setEdit }: SectionProps) {
  const jacks = data.palletJacks
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Pallet jacks" subtitle="Equipment assigned to trucks and the end-of-shift charging status.">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'palletJacks', record: null })}>Add pallet jack</button>
      </Header>
      <div className="grid-2">
        <Stat label="Electric jacks" value={jacks.filter((j) => j.kind === 'electric' && j.status !== 'retired').length} />
        <Stat label="Charged" value={jacks.filter((j) => j.chargeState === 'charged').length} tone="good" />
        <Stat label="Charging" value={jacks.filter((j) => j.chargeState === 'charging').length} />
        <Stat label="Needs charging" value={jacks.filter((j) => j.chargeState === 'needs_charge').length} tone="warning" />
      </div>
      {jacks.map((j) => (
        <div key={j.id} className="card">
          <div className="row row--between"><strong>{j.assetNo}</strong><Badge value={j.status} /></div>
          <span className="xs muted">{label(j.kind)} · {j.vehicleId ? nm.vehicle(j.vehicleId) : 'Unassigned'} · next service {formatDateAU(j.nextServiceDate)}</span>
          {j.kind === 'electric' && (
            <select className="select" aria-label={'Charging state for ' + j.assetNo} value={j.chargeState} onChange={(e) => { const v = e.target.value as PalletJack['chargeState']; void updateFleet((s) => ({ ...s, palletJacks: s.palletJacks.map((x) => x.id === j.id ? { ...x, chargeState: v, chargeUpdatedAt: new Date().toISOString() } : x) })) }}>
              <option value="charged">Charged</option><option value="charging">Charging</option><option value="needs_charge">Needs charging</option>
            </select>
          )}
          <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'palletJacks', record: j as unknown as Record<string, unknown> & { id: string } })}>Edit</button>
        </div>
      ))}
    </div>
  )
}

function Incidents({ data, nm, setEdit }: SectionProps) {
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Incidents and damage" subtitle="Record incidents and follow-up actions. Report notifiable workplace incidents to the relevant regulator.">
        <button type="button" className="btn btn--sm btn--primary" onClick={() => setEdit({ store: 'incidents', record: null })}>Add incident</button>
      </Header>
      {[...data.incidents].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).map((i) => (
        <div key={i.id} className="card">
          <div className="row row--between"><strong>{label(i.type)}</strong><Badge value={i.status} /></div>
          <span className="small">{i.description}</span>
          <span className="xs muted">{formatDateAU(i.occurredAt)} · {nm.vehicle(i.vehicleId)} · {nm.driver(i.driverId)} · {i.location} · {money(i.cost)}</span>
          {i.actions && <span className="xs">Actions: {i.actions}</span>}
          <button type="button" className="btn btn--sm" onClick={() => setEdit({ store: 'incidents', record: i as unknown as Record<string, unknown> & { id: string } })}>Edit</button>
        </div>
      ))}
      {data.incidents.length === 0 && <div className="card"><p className="small muted">No incidents recorded.</p></div>}
    </div>
  )
}

function DriverReporting({ data, nm, app, reporting, setReporting, demo, setSection }: SectionProps) {
  const [truck, setTruck] = useState(() => { try { return localStorage.getItem('bcops-fleet-reporting-truck') ?? '' } catch { return '' } })
  const [ack, setAck] = useState(false)
  const [driverId, setDriverId] = useState('')
  const jobs = data.jobs.filter((j) => !isTerminal(j.status) && (!truck || j.vehicleId === truck))
  async function duty(kind: 'work' | 'rest' | 'stationary_rest') {
    if (!driverId) { app.pushToast('Choose your driver name first.'); return }
    const at = new Date().toISOString()
    await updateFleet((s) => {
      const open = s.fatigueEntries.find((e) => e.driverId === driverId && e.end === null)
      const closed = s.fatigueEntries.map((e) => e.id === open?.id ? { ...e, end: at } : e)
      return { ...s, fatigueEntries: [...closed, newRecord({ driverId, kind, start: at, end: null, notes: '' }, demo, 'fat')] }
    })
  }
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Driver reporting" subtitle="Share truck location during a shift and update delivery jobs." />
      <div className="card">
        <h3>Location tracking</h3>
        <select className="select" value={truck} onChange={(e) => { setTruck(e.target.value); try { localStorage.setItem('bcops-fleet-reporting-truck', e.target.value) } catch { /* ignore */ } }}>
          <option value="">Choose truck…</option>{data.vehicles.filter((v) => v.kind !== 'trailer').map((v) => <option key={v.id} value={v.id}>{vehicleName(v)}</option>)}
        </select>
        <label className="check-item"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span className="small">I understand my location is recorded on this device while tracking is on.</span></label>
        {reporting ? (
          <button type="button" className="btn btn--red" onClick={() => { setReporting(false); try { localStorage.setItem('bcops-fleet-reporting', '0') } catch { /* ignore */ } }}>Stop tracking</button>
        ) : (
          <button type="button" className="btn btn--primary" disabled={!ack || !truck} onClick={() => { setReporting(true); app.updateSettings({ gpsTrackingEnabled: true }); try { localStorage.setItem('bcops-fleet-reporting', '1') } catch { /* ignore */ } }}>Start tracking</button>
        )}
        <span className="xs muted">{reporting ? `Tracking on${app.gpsPos ? ' · GPS ±' + Math.round(app.gpsPos.accuracy) + ' m' : ' · waiting for GPS'}` : 'Tracking off'}{demo ? ' · demo workspace shows simulated trucks' : ''}. Phone browsers pause GPS when the screen is locked.</span>
      </div>
      <div className="card">
        <h3>Work and rest</h3>
        <select className="select" value={driverId} onChange={(e) => setDriverId(e.target.value)}><option value="">Choose driver…</option>{data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <div className="grid-3">
          <button type="button" className="btn btn--sm" onClick={() => void duty('work')}>Start work</button>
          <button type="button" className="btn btn--sm" onClick={() => void duty('rest')}>Start rest</button>
          <button type="button" className="btn btn--sm" onClick={() => void duty('stationary_rest')}>Stationary rest</button>
        </div>
        <span className="xs muted">Breaks from the Fatigue tab today: {app.state.breaks.length}</span>
      </div>
      <div className="card">
        <div className="row row--between"><h3>Delivery jobs</h3><button type="button" className="btn btn--sm" onClick={() => setSection('dispatch')}>Dispatch board</button></div>
        {jobs.length === 0 && <p className="small muted">No open jobs{truck ? ' for ' + nm.truck(truck) : ''}.</p>}
        {jobs.map((j) => {
          const next = JOB_TRANSITIONS[j.status]
          return (
            <div key={j.id} className="kpi">
              <div className="row row--between"><strong>{j.reference} · {j.customer}</strong><Badge value={j.status} /></div>
              <div className="row row--wrap">
                {next.map((s, i) => <button key={s} type="button" className={`btn btn--sm ${i === 0 ? 'btn--primary' : ''}`} onClick={() => {
                  if ((s === 'partial' || s === 'failed' || s === 'cancelled') && !window.confirm(`Mark ${j.reference} as ${label(s)}?`)) return
                  const pos = app.gpsPos
                  void updateFleet((st) => ({ ...st, jobs: st.jobs.map((x) => x.id === j.id ? { ...x, status: s, version: x.version + 1, history: [...x.history, { id: uid('jt'), from: x.status, to: s, at: new Date().toISOString(), location: pos ? { lat: pos.lat, lng: pos.lng, accuracyM: pos.accuracy } : null, locationSource: pos ? 'phone' : 'manual', actor: 'Driver', note: '' }] } : x) }))
                }}>{label(s)}</button>)}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function FleetSettings({ root, demo, app }: SectionProps & { root: ReturnType<typeof useFleetRoot> }) {
  const [msg, setMsg] = useState('')
  return (
    <div className="col" style={{ gap: 12 }}>
      <Header title="Settings" />
      <div className="card">
        <h3>Workspace</h3>
        <p className="xs muted">Demo uses a fictional fleet. Operational is your own register, stored on this device.</p>
        <div className="grid-2">
          <button type="button" className="btn" disabled={demo} onClick={() => void setWorkspace('demo')}>Use demo workspace</button>
          <button type="button" className="btn" disabled={!demo} onClick={() => void setWorkspace('operational')}>Use operational workspace</button>
        </div>
        {demo && <button type="button" className="btn btn--ghost btn--sm" onClick={() => { if (window.confirm('Reset demo data?')) void resetDemoFleet() }}>Reset demo data</button>}
      </div>
      <div className="card">
        <h3>Shared fleet server</h3>
        <p className="xs muted">Fleet Manager's Cloudflare backend was never deployed, so BevChain Ops keeps all fleet data locally (IndexedDB). Nothing is sent to a server.</p>
      </div>
      <div className="card">
        <h3>Backup and restore</h3>
        <p className="xs muted">Download the current workspace's fleet register, or restore a Fleet Manager backup file.</p>
        <div className="grid-2">
          <button type="button" className="btn" onClick={() => downloadTextFile(`fleet-manager-${root.workspace}-${todayAU()}.json`, JSON.stringify({ app: 'fleet-manager', version: 1, exportedAt: new Date().toISOString(), demo, data: demo ? root.demo : root.operational }, null, 2), 'application/json')}>Download backup</button>
          <label className="btn" style={{ cursor: 'pointer' }}>Restore backup
            <input type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try {
                const text = await file.text()
                const parsed = JSON.parse(text) as Record<string, unknown>
                if (parsed.fleet && typeof parsed.fleet === 'object') {
                  await replaceFleetRoot(parsed.fleet as never)
                } else {
                  const data = parseFleetManagerBackup(text)
                  await updateFleet((s) => ({ ...s, ...data, jobs: Array.isArray((data as { jobs?: unknown }).jobs) ? (data as { jobs: Job[] }).jobs : s.jobs }))
                }
                setMsg('Backup restored.')
              } catch (err) { setMsg(err instanceof Error ? err.message : 'Restore failed.') }
            }} />
          </label>
        </div>
        {msg && <span className="small green">{msg}</span>}
        <span className="xs muted">The Summary tab's JSON backup also includes this fleet workspace and mud maps.</span>
      </div>
      <div className="card">
        <h3>Linked BevChain Ops data</h3>
        <span className="xs muted">Today's run: {app.state.runStops.length} stops · flagged dock pins: {Object.keys(app.state.flaggedLocations).length} · breaks: {app.state.breaks.length}</span>
      </div>
    </div>
  )
}
