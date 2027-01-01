/** Fleet Manager business rules ported client-side (alerts, assignment checks, fuel, pallets, fatigue). */
import type {
  Assignment, Defect, Driver, FatigueEntry, FleetSnapshot, FuelEntry, Job, LicenceClass, PalletAccount,
  PalletMovement, Vehicle,
} from './types'
import { LICENCE_CLASSES } from './types'
import { brisbaneTodayISO } from '../domain/time'

const DAY = 86_400_000
const HOUR = 3_600_000
const MINUTE = 60_000
export const WARNING_DAYS = 30
export const SERVICE_WARNING_KM = 1000

export function daysBetween(a: DateOnlyLike, b: DateOnlyLike): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY)
}
type DateOnlyLike = string

export function addDays(d: string, n: number): string {
  return new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
}

export function formatDateAU(d: string | null | undefined): string {
  if (!d) return '—'
  const ms = d.length === 10 ? Date.parse(d + 'T00:00:00+10:00') : Date.parse(d)
  if (!Number.isFinite(ms)) return d
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Brisbane',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(d.length === 10 ? {} : { hour: 'numeric', minute: '2-digit' }),
  }).format(new Date(ms))
}

export function ago(iso: string, now: number): string {
  const diff = now - Date.parse(iso)
  if (!Number.isFinite(diff)) return '—'
  const m = Math.round(diff / MINUTE)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

export function licenceCovers(held: LicenceClass, required: LicenceClass): boolean {
  return LICENCE_CLASSES.indexOf(held) >= LICENCE_CLASSES.indexOf(required)
}

export function requiredLicenceFor(vehicle: Vehicle, trailer?: Vehicle | null): LicenceClass {
  let required = vehicle.requiredLicence
  if (trailer) {
    const trailerReq: LicenceClass = (trailer.maxMassKg ?? 0) > 9000 ? 'HC' : required
    if (LICENCE_CLASSES.indexOf(trailerReq) > LICENCE_CLASSES.indexOf(required)) required = trailerReq
    if (vehicle.kind === 'prime_mover' && LICENCE_CLASSES.indexOf(required) < LICENCE_CLASSES.indexOf('HC')) required = 'HC'
  }
  return required
}

export function isGrounding(d: Defect): boolean {
  return !d.deletedAt && d.status !== 'closed' && (d.severity === 'major' || d.severity === 'critical')
}

export interface Alert {
  id: string
  severity: 'critical' | 'warning'
  category: 'vehicle' | 'driver' | 'maintenance' | 'defect' | 'fatigue' | 'equipment'
  title: string
  detail: string
  section: string
  entityId: string
  order: number
}

export type DateState = 'none' | 'ok' | 'soon' | 'overdue'
export function dateState(date: string | null, nowDate: string): DateState {
  if (!date) return 'none'
  const d = daysBetween(nowDate, date)
  if (d < 0) return 'overdue'
  if (d <= WARNING_DAYS) return 'soon'
  return 'ok'
}

export function describeDue(date: string, nowDate: string): string {
  const d = daysBetween(nowDate, date)
  if (d < 0) return `overdue by ${-d} day${d === -1 ? '' : 's'} (${formatDateAU(date)})`
  if (d === 0) return `due today (${formatDateAU(date)})`
  return `due in ${d} day${d === 1 ? '' : 's'} (${formatDateAU(date)})`
}

function dateAlerts(
  out: Alert[],
  base: { id: string; category: Alert['category']; title: string; section: string; entityId: string },
  date: string | null,
  nowDate: string,
): void {
  const s = dateState(date, nowDate)
  if (!date || (s !== 'soon' && s !== 'overdue')) return
  out.push({ ...base, severity: s === 'overdue' ? 'critical' : 'warning', detail: `${base.title} ${describeDue(date, nowDate)}`, order: daysBetween(nowDate, date) })
}

export function serviceStatus(v: Vehicle, nowDate: string): 'overdue' | 'soon' | 'ok' | 'none' {
  const ds = dateState(v.nextServiceDate, nowDate)
  const kmLeft = v.kind !== 'trailer' && v.nextServiceKm !== null ? v.nextServiceKm - v.odometerKm : null
  if (ds === 'overdue' || (kmLeft !== null && kmLeft <= 0)) return 'overdue'
  if (ds === 'soon' || (kmLeft !== null && kmLeft <= SERVICE_WARNING_KM)) return 'soon'
  if (ds === 'none' && kmLeft === null) return 'none'
  return 'ok'
}

// ---------- Fatigue (NHVR standard hours, solo) ----------
export interface FatigueRule { key: string; label: string; windowMs: number; maxWorkMs: number; minRestMs: number }
export const STANDARD_RULES: readonly FatigueRule[] = [
  { key: '5.5h', label: '5½ hours', windowMs: 5.5 * HOUR, maxWorkMs: 5.25 * HOUR, minRestMs: 15 * MINUTE },
  { key: '8h', label: '8 hours', windowMs: 8 * HOUR, maxWorkMs: 7.5 * HOUR, minRestMs: 30 * MINUTE },
  { key: '11h', label: '11 hours', windowMs: 11 * HOUR, maxWorkMs: 10 * HOUR, minRestMs: 60 * MINUTE },
  { key: '24h', label: '24 hours', windowMs: 24 * HOUR, maxWorkMs: 12 * HOUR, minRestMs: 7 * HOUR },
  { key: '7d', label: '7 days', windowMs: 7 * DAY, maxWorkMs: 72 * HOUR, minRestMs: 24 * HOUR },
  { key: '14d', label: '14 days', windowMs: 14 * DAY, maxWorkMs: 144 * HOUR, minRestMs: 48 * HOUR },
]
export type FatigueLevel = 'ok' | 'warning' | 'breach' | 'no_data'
export interface FatigueWindow { rule: FatigueRule; workMs: number; restMs: number; unknownMs: number; level: 'ok' | 'warning' | 'breach' }
export interface FatigueAssessment { level: FatigueLevel; windows: FatigueWindow[]; messages: { level: 'warning' | 'breach'; text: string }[] }

function fmtDur(ms: number): string {
  const m = Math.round(ms / MINUTE)
  const h = Math.floor(m / 60)
  return h ? `${h}h ${m % 60}m` : `${m}m`
}

export function assessFatigue(driverId: string, all: FatigueEntry[], now: number): FatigueAssessment {
  const entries = all.filter((e) => e.driverId === driverId && !e.deletedAt)
  const segs = entries
    .map((e) => ({ start: Date.parse(e.start), end: Math.min(e.end ? Date.parse(e.end) : now, now), kind: e.kind }))
    .filter((e) => e.end > e.start)
    .map((e) => (e.kind !== 'work' && e.end - e.start < 15 * MINUTE && e.end < now ? { ...e, kind: 'work' as const } : e))
  const messages: FatigueAssessment['messages'] = []
  const windows = STANDARD_RULES.map((rule) => {
    const from = now - rule.windowMs
    let workMs = 0
    let restMs = 0
    for (const s of segs) {
      const ms = Math.max(0, Math.min(s.end, now) - Math.max(s.start, from))
      if (s.kind === 'work') workMs += ms
      else restMs += ms
    }
    let level: FatigueWindow['level'] = 'ok'
    if (workMs > rule.maxWorkMs) {
      level = 'breach'
      messages.push({ level, text: `${fmtDur(workMs)} worked in the last ${rule.label}; limit ${fmtDur(rule.maxWorkMs)}.` })
    } else {
      const remaining = rule.maxWorkMs - workMs
      const threshold = rule.windowMs <= 11 * HOUR ? 30 * MINUTE : rule.windowMs <= DAY ? HOUR : 6 * HOUR
      if (remaining <= threshold) {
        level = 'warning'
        messages.push({ level, text: `${fmtDur(remaining)} of work left in the rolling ${rule.label} window.` })
      }
    }
    return { rule, workMs, restMs, unknownMs: Math.max(0, rule.windowMs - workMs - restMs), level }
  })
  const recent = segs.some((s) => s.end > now - 14 * DAY)
  let level: FatigueLevel = recent ? 'ok' : 'no_data'
  if (messages.some((m) => m.level === 'warning')) level = 'warning'
  if (messages.some((m) => m.level === 'breach')) level = 'breach'
  messages.sort((a, b) => (a.level === b.level ? 0 : a.level === 'breach' ? -1 : 1))
  return { level, windows, messages }
}

export function vehicleAlerts(v: Vehicle, now: number): Alert[] {
  if (v.status === 'retired' || v.deletedAt) return []
  const t = brisbaneTodayISO(new Date(now))
  const out: Alert[] = []
  const b = { entityId: v.id, section: 'vehicles' }
  dateAlerts(out, { ...b, id: v.id + ':rego', category: 'vehicle', title: 'Registration' }, v.regoExpiry, t)
  dateAlerts(out, { ...b, id: v.id + ':coi', category: 'vehicle', title: 'Certificate of inspection' }, v.coiExpiry, t)
  dateAlerts(out, { ...b, id: v.id + ':insurance', category: 'vehicle', title: 'Insurance' }, v.insuranceExpiry, t)
  const ds = dateState(v.nextServiceDate, t)
  const kmLeft = v.kind !== 'trailer' && v.nextServiceKm !== null ? v.nextServiceKm - v.odometerKm : null
  const kmOver = kmLeft !== null && kmLeft <= 0
  const kmSoon = kmLeft !== null && kmLeft > 0 && kmLeft <= SERVICE_WARNING_KM
  if (ds === 'overdue' || ds === 'soon' || kmOver || kmSoon) {
    const parts: string[] = []
    if (v.nextServiceDate && (ds === 'overdue' || ds === 'soon')) parts.push(describeDue(v.nextServiceDate, t))
    if (kmLeft !== null && (kmOver || kmSoon)) parts.push(kmLeft < 0 ? `overdue by ${-kmLeft} km` : kmLeft === 0 ? 'due now by odometer' : `due in ${kmLeft} km`)
    const critical = ds === 'overdue' || kmOver
    out.push({ id: v.id + ':service', category: 'maintenance', severity: critical ? 'critical' : 'warning', title: 'Service', detail: 'Service ' + parts.join('; '), section: 'maintenance', entityId: v.id, order: critical ? -1 : 10 })
  }
  return out
}

export function driverAlerts(d: Driver, now: number): Alert[] {
  if (d.status === 'inactive' || d.deletedAt) return []
  const out: Alert[] = []
  const t = brisbaneTodayISO(new Date(now))
  const b = { entityId: d.id, category: 'driver' as const, section: 'drivers' }
  dateAlerts(out, { ...b, id: d.id + ':licence', title: `${d.licenceClass} licence` }, d.licenceExpiry, t)
  if (d.fatiguePlan !== 'standard') dateAlerts(out, { ...b, id: d.id + ':accreditation', title: 'Fatigue accreditation' }, d.accreditationExpiry, t)
  return out
}

export function allAlerts(data: FleetSnapshot, now: number): Alert[] {
  const out: Alert[] = []
  const vehicles = new Map(data.vehicles.map((v) => [v.id, v]))
  for (const v of data.vehicles) {
    out.push(...vehicleAlerts(v, now))
    if (v.status === 'off_road') out.push({ id: v.id + ':offroad', severity: 'critical', category: 'vehicle', title: 'Off road', detail: v.offRoadReason || 'Vehicle is off road', entityId: v.id, section: 'vehicles', order: -100 })
  }
  for (const d of data.drivers) {
    out.push(...driverAlerts(d, now))
    if (d.status === 'inactive') continue
    const f = assessFatigue(d.id, data.fatigueEntries, now)
    if (f.level === 'warning' || f.level === 'breach') {
      out.push({ id: d.id + ':fatigue', severity: f.level === 'breach' ? 'critical' : 'warning', category: 'fatigue', title: f.level === 'breach' ? 'Fatigue limit exceeded' : 'Fatigue warning', detail: `${d.name}: ${f.messages[0]?.text ?? ''}`, entityId: d.id, section: 'drivers', order: f.level === 'breach' ? -90 : -2 })
    }
  }
  for (const d of data.defects) {
    if (d.status === 'closed') continue
    out.push({ id: d.id + ':defect', severity: d.severity === 'minor' ? 'warning' : 'critical', category: 'defect', title: `${d.category} defect`, detail: d.description, entityId: d.vehicleId, section: 'checks', order: d.severity === 'minor' ? 5 : -80 })
  }
  for (const j of data.palletJacks) {
    if (j.status === 'retired') continue
    dateAlerts(out, { id: j.id + ':service', category: 'equipment', title: `Pallet jack ${j.assetNo} service`, section: 'equipment', entityId: j.id }, j.nextServiceDate, brisbaneTodayISO(new Date(now)))
    if (j.kind === 'electric' && j.chargeState === 'needs_charge') out.push({ id: j.id + ':charge', category: 'equipment', severity: 'warning', title: 'Pallet jack needs charging', detail: `${j.assetNo} is not on charge`, section: 'equipment', entityId: j.id, order: 3 })
    if (j.status === 'fault') out.push({ id: j.id + ':fault', category: 'equipment', severity: 'warning', title: 'Pallet jack fault', detail: `${j.assetNo} is out of use`, section: 'equipment', entityId: j.id, order: 1 })
  }
  for (const ty of data.tyres) {
    if (ty.status === 'fitted' && ty.treadMm < 1.5 && vehicles.get(ty.vehicleId)?.status !== 'retired') {
      out.push({ id: ty.id + ':tread', category: 'maintenance', severity: 'critical', title: 'Tyre tread below 1.5 mm', detail: `${ty.position}: ${ty.treadMm} mm`, entityId: ty.vehicleId, section: 'maintenance', order: -50 })
    }
  }
  return out.sort((a, b) => (a.severity === b.severity ? a.order - b.order : a.severity === 'critical' ? -1 : 1))
}

export function checkAssignment(
  a: Pick<Assignment, 'date' | 'driverId' | 'vehicleId' | 'trailerId' | 'startTime' | 'endTime' | 'status' | 'jackId'>,
  data: FleetSnapshot,
  now: number,
  selfId?: string,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  if (a.status === 'cancelled' || a.status === 'completed') return { errors, warnings }
  const driver = data.drivers.find((d) => d.id === a.driverId)
  const vehicle = data.vehicles.find((v) => v.id === a.vehicleId)
  const trailer = a.trailerId ? data.vehicles.find((v) => v.id === a.trailerId) : undefined
  if (!driver) errors.push('Choose a driver.')
  if (!vehicle || vehicle.kind === 'trailer') errors.push('Choose a truck.')
  if (a.trailerId && (!trailer || trailer.kind !== 'trailer')) errors.push('Choose a trailer.')
  if (vehicle?.kind === 'prime_mover' && !a.trailerId) errors.push('A prime mover needs a trailer.')
  if (driver) {
    if (driver.status !== 'available') errors.push(`${driver.name} is ${driver.status === 'leave' ? 'on leave' : 'inactive'}.`)
    if (driver.licenceExpiry < a.date) errors.push(`${driver.name}'s licence expires before this run.`)
    if (vehicle) {
      const req = requiredLicenceFor(vehicle, trailer)
      if (!licenceCovers(driver.licenceClass, req)) errors.push(`This combination requires ${req}; ${driver.name} holds ${driver.licenceClass}.`)
    }
    if (a.date === brisbaneTodayISO(new Date(now))) {
      const f = assessFatigue(driver.id, data.fatigueEntries, now)
      if (f.level === 'breach') errors.push(`${driver.name} has exceeded a fatigue limit.`)
      else if (f.level === 'warning') warnings.push(`${driver.name}: ${f.messages[0]?.text ?? 'fatigue warning'}`)
    }
  }
  for (const v of [vehicle, trailer]) {
    if (!v) continue
    if (v.status !== 'active') errors.push(`${v.fleetNo} is ${v.status === 'off_road' ? 'off road' : 'retired'}.`)
    if (v.regoExpiry && v.regoExpiry < a.date) errors.push(`${v.fleetNo} registration will be expired.`)
    if (v.coiExpiry && v.coiExpiry < a.date) errors.push(`${v.fleetNo} certificate of inspection will be expired.`)
    if (v.nextServiceDate && v.nextServiceDate < a.date) warnings.push(`${v.fleetNo} service will be overdue.`)
    else if (v.kind !== 'trailer' && v.nextServiceKm !== null && v.odometerKm >= v.nextServiceKm) warnings.push(`${v.fleetNo} service is overdue by kilometres.`)
  }
  if (a.jackId) {
    const j = data.palletJacks.find((x) => x.id === a.jackId)
    if (!j || j.status !== 'available') errors.push('The selected pallet jack is not available.')
  }
  if (a.endTime <= a.startTime) errors.push('Finish time must be after start time on the same day.')
  else {
    const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
    if (mins(a.endTime) - mins(a.startTime) > 12 * 60) warnings.push('This run is longer than 12 hours. Check rest breaks and fatigue limits.')
  }
  for (const o of data.assignments) {
    if (o.id === selfId || o.deletedAt || o.date !== a.date || o.status === 'cancelled' || o.status === 'completed') continue
    if (!(a.startTime < o.endTime && o.startTime < a.endTime)) continue
    if (o.driverId === a.driverId) errors.push(`Driver is already assigned to ${o.runName}.`)
    const ids = [a.vehicleId, a.trailerId].filter(Boolean)
    if (ids.includes(o.vehicleId) || (o.trailerId && ids.includes(o.trailerId))) errors.push(`Vehicle is already assigned to ${o.runName}.`)
    if (a.jackId && o.jackId === a.jackId) errors.push(`Pallet jack is already assigned to ${o.runName}.`)
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] }
}

export interface FuelStats { vehicleId: string; litres: number; fuelCost: number; distanceKm: number; measuredLitres: number; litresPer100Km: number | null }

export function fuelStats(vehicleId: string, entries: FuelEntry[]): FuelStats {
  const list = entries.filter((e) => e.vehicleId === vehicleId && !e.deletedAt).sort((a, b) => a.odometerKm - b.odometerKm || a.date.localeCompare(b.date))
  const diesel = list.filter((e) => e.fuelType === 'diesel')
  let baseline: number | null = null
  let pending = 0
  let distanceKm = 0
  let measuredLitres = 0
  for (const e of diesel) {
    if (baseline === null) {
      if (e.fullTank) baseline = e.odometerKm
      continue
    }
    pending += e.litres
    if (e.fullTank) {
      const dist = e.odometerKm - baseline
      if (dist > 0) {
        distanceKm += dist
        measuredLitres += pending
      }
      baseline = e.odometerKm
      pending = 0
    }
  }
  return { vehicleId, litres: diesel.reduce((s, e) => s + e.litres, 0), fuelCost: list.reduce((s, e) => s + e.cost, 0), distanceKm, measuredLitres, litresPer100Km: distanceKm > 0 ? (measuredLitres / distanceKm) * 100 : null }
}

export function movementDelta(m: Pick<PalletMovement, 'type' | 'quantity' | 'confirmed'>): number {
  if (!m.confirmed) return 0
  switch (m.type) {
    case 'received': return m.quantity
    case 'transferred':
    case 'returned': return -m.quantity
    case 'adjustment': return m.quantity
  }
}

export function palletBalance(account: PalletAccount, movements: PalletMovement[]) {
  const list = movements.filter((m) => m.accountId === account.id && !m.deletedAt)
  const sum = (type: PalletMovement['type']) => list.filter((m) => m.type === type && m.confirmed).reduce((s, m) => s + m.quantity, 0)
  const balance = account.openingBalance + list.reduce((s, m) => s + movementDelta(m), 0)
  const pending = list.filter((m) => !m.confirmed)
  return {
    balance,
    received: sum('received'),
    transferred: sum('transferred'),
    returned: sum('returned'),
    pendingOut: pending.filter((m) => m.type === 'transferred' || m.type === 'returned').reduce((s, m) => s + m.quantity, 0),
    pendingIn: pending.filter((m) => m.type === 'received').reduce((s, m) => s + m.quantity, 0),
    dailyHire: Math.max(0, balance) * account.dailyHireRate,
    statementDifference: account.lastStatementBalance === null ? null : account.lastStatementBalance - balance,
  }
}

export type Freshness = 'live' | 'stale' | 'offline' | 'none'
export function freshness(p: { recordedAt: string; ended: boolean } | undefined, now: number): Freshness {
  if (!p) return 'none'
  if (p.ended) return 'offline'
  const age = now - Date.parse(p.recordedAt)
  if (age <= 2 * MINUTE) return 'live'
  if (age <= 10 * MINUTE) return 'stale'
  return 'offline'
}

export function compass(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return '—'
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8]
}

export function jobAgeLabel(j: Job, now: number): string {
  const last = j.history[j.history.length - 1]
  return last ? ago(last.at, now) : ''
}
