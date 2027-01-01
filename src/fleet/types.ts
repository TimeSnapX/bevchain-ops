/** Fleet Manager workspace data model — ported from Fleet Manager (/workspace/fleet-manager). */

export type ID = string
export type DateOnly = string
export const LICENCE_CLASSES = ['LR', 'MR', 'HR', 'HC', 'MC'] as const
export type LicenceClass = (typeof LICENCE_CLASSES)[number]
export const AU_STATES = ['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT'] as const

export interface BaseEntity {
  id: ID
  createdAt: string
  updatedAt: string
  version: number
  deletedAt: string | null
  demo: boolean
}

export interface Vehicle extends BaseEntity {
  fleetNo: string
  kind: 'rigid' | 'prime_mover' | 'trailer'
  registration: string
  regoState: string
  make: string
  model: string
  year: number | null
  vin: string
  body: string
  requiredLicence: LicenceClass
  status: 'active' | 'off_road' | 'retired'
  manualOffRoad: boolean
  offRoadReason: string
  odometerKm: number
  maxMassKg: number | null
  gcmKg: number | null
  heightM: number | null
  palletCapacity: number | null
  regoExpiry: DateOnly | null
  coiExpiry: DateOnly | null
  insuranceExpiry: DateOnly | null
  nextServiceDate: DateOnly | null
  nextServiceKm: number | null
  notes: string
}

export interface Driver extends BaseEntity {
  name: string
  employment: 'permanent' | 'casual' | 'agency'
  phone: string
  licenceClass: LicenceClass
  licenceState: string
  licenceExpiry: DateOnly
  licenceConditions: string
  fatiguePlan: 'standard' | 'bfm' | 'ach'
  accreditationExpiry: DateOnly | null
  status: 'available' | 'leave' | 'inactive'
  notes: string
}

export type CheckResult = 'pass' | 'fail' | 'na'
export interface CheckItem { key: string; label: string; result: CheckResult }

export interface PreStartCheck extends BaseEntity {
  vehicleId: ID
  trailerId: ID | null
  driverId: ID
  checkedAt: string
  odometerKm: number
  items: CheckItem[]
  result: 'pass' | 'fail'
  notes: string
}

export interface Defect extends BaseEntity {
  vehicleId: ID
  driverId: ID | null
  preStartId: ID | null
  category: string
  severity: 'minor' | 'major' | 'critical'
  description: string
  reportedAt: string
  status: 'open' | 'in_repair' | 'awaiting_signoff' | 'closed'
  repairNotes: string
  repairedBy: string
  repairedAt: string | null
  signedOffBy: string
  signedOffAt: string | null
  signoffNotes: string
  cost: number
  history: { at: string; status: Defect['status']; by: string; note: string }[]
}

export interface ServiceRecord extends BaseEntity {
  vehicleId: ID
  type: 'scheduled' | 'repair' | 'inspection' | 'tyres'
  date: DateOnly
  odometerKm: number
  description: string
  workshop: string
  partsCost: number
  labourCost: number
  nextDueDate: DateOnly | null
  nextDueKm: number | null
  defectId: ID | null
}

export interface FuelEntry extends BaseEntity {
  vehicleId: ID
  driverId: ID | null
  date: DateOnly
  odometerKm: number
  fuelType: 'diesel' | 'adblue'
  litres: number
  cost: number
  fullTank: boolean
  station: string
  notes: string
}

export interface Expense extends BaseEntity {
  vehicleId: ID | null
  date: DateOnly
  category: 'registration' | 'insurance' | 'tolls' | 'tyres' | 'other'
  amount: number
  description: string
}

export type PalletProvider = 'CHEP' | 'Loscam' | 'Plain'
export interface PalletAccount extends BaseEntity {
  provider: PalletProvider
  name: string
  accountNumber: string
  openingBalance: number
  dailyHireRate: number
  lastStatementBalance: number | null
  lastStatementDate: DateOnly | null
  notes: string
}

export interface PalletMovement extends BaseEntity {
  accountId: ID
  date: DateOnly
  type: 'received' | 'transferred' | 'returned' | 'adjustment'
  quantity: number
  counterparty: string
  vehicleId: ID | null
  docket: string
  confirmed: boolean
  notes: string
}

export interface Assignment extends BaseEntity {
  date: DateOnly
  runName: string
  region: string
  driverId: ID
  vehicleId: ID
  trailerId: ID | null
  jackId: ID | null
  startTime: string
  endTime: string
  status: 'planned' | 'active' | 'completed' | 'cancelled'
  notes: string
}

export interface FatigueEntry extends BaseEntity {
  driverId: ID
  kind: 'work' | 'rest' | 'stationary_rest'
  start: string
  end: string | null
  notes: string
}

export interface PalletJack extends BaseEntity {
  assetNo: string
  kind: 'electric' | 'manual'
  vehicleId: ID | null
  status: 'available' | 'fault' | 'retired'
  chargeState: 'charged' | 'charging' | 'needs_charge' | 'not_applicable'
  chargeUpdatedAt: string | null
  nextServiceDate: DateOnly | null
  notes: string
}

export interface Incident extends BaseEntity {
  occurredAt: string
  vehicleId: ID
  driverId: ID | null
  type: 'collision' | 'vehicle_damage' | 'stock_damage' | 'injury' | 'near_miss'
  location: string
  description: string
  status: 'open' | 'investigating' | 'closed'
  cost: number
  actions: string
}

export interface Tyre extends BaseEntity {
  vehicleId: ID
  position: string
  serial: string
  brand: string
  fittedDate: DateOnly
  treadMm: number
  pressureKpa: number | null
  inspectedDate: DateOnly
  status: 'fitted' | 'replaced'
}

export const JOB_STATUSES = ['assigned', 'en_route', 'arrived', 'in_progress', 'complete', 'partial', 'failed', 'cancelled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  assigned: ['en_route', 'cancelled'],
  en_route: ['arrived', 'failed', 'cancelled'],
  arrived: ['in_progress', 'failed', 'cancelled'],
  in_progress: ['complete', 'partial', 'failed', 'cancelled'],
  complete: [], partial: [], failed: [], cancelled: [],
}

export interface JobTransition {
  id: string
  from: JobStatus | null
  to: JobStatus
  at: string
  location: { lat: number; lng: number; accuracyM: number | null } | null
  locationSource: 'phone' | 'simulator' | 'geofence' | 'manual' | 'unavailable'
  actor: string
  note: string
}

/** Delivery job. stopId links to the BevChain Ops master delivery list. */
export interface Job {
  id: string
  reference: string
  customer: string
  address: string
  stopId: string | null
  destination: { lat: number; lng: number }
  vehicleId: string
  driverId: string
  assignmentId: string | null
  pallets: number
  deliveryWindow: string
  status: JobStatus
  version: number
  createdAt: string
  history: JobTransition[]
}

export interface TruckPosition {
  vehicleId: string
  driverId: string | null
  lat: number
  lng: number
  speedKmh: number | null
  headingDeg: number | null
  accuracyM: number | null
  recordedAt: string
  source: 'phone' | 'simulator' | 'gps-watch'
  ended: boolean
}

export interface FleetSnapshot {
  vehicles: Vehicle[]
  drivers: Driver[]
  preStartChecks: PreStartCheck[]
  defects: Defect[]
  serviceRecords: ServiceRecord[]
  fuelEntries: FuelEntry[]
  expenses: Expense[]
  palletAccounts: PalletAccount[]
  palletMovements: PalletMovement[]
  assignments: Assignment[]
  fatigueEntries: FatigueEntry[]
  palletJacks: PalletJack[]
  incidents: Incident[]
  tyres: Tyre[]
  jobs: Job[]
  positions: TruckPosition[]
}

export const REGISTER_STORES = [
  'vehicles', 'drivers', 'preStartChecks', 'defects', 'serviceRecords', 'fuelEntries', 'expenses',
  'palletAccounts', 'palletMovements', 'assignments', 'fatigueEntries', 'palletJacks', 'incidents', 'tyres',
] as const
export type RegisterStore = (typeof REGISTER_STORES)[number]

export type Workspace = 'demo' | 'operational'

export interface FleetRoot {
  version: 1
  workspace: Workspace
  demo: FleetSnapshot
  operational: FleetSnapshot
}

export function emptyFleet(): FleetSnapshot {
  return {
    vehicles: [], drivers: [], preStartChecks: [], defects: [], serviceRecords: [], fuelEntries: [],
    expenses: [], palletAccounts: [], palletMovements: [], assignments: [], fatigueEntries: [],
    palletJacks: [], incidents: [], tyres: [], jobs: [], positions: [],
  }
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function baseEntity(id: string, demo: boolean): BaseEntity {
  const now = new Date().toISOString()
  return { id, createdAt: now, updatedAt: now, version: 1, deletedAt: null, demo }
}

export const PRESTART_ITEMS: readonly { key: string; label: string }[] = [
  { key: 'tyres', label: 'Tyres, wheels and wheel nuts' },
  { key: 'brakes', label: 'Brakes, air pressure and air lines' },
  { key: 'lights', label: 'Lights, indicators and reflectors' },
  { key: 'fluids', label: 'Engine fluids, leaks and windscreen' },
  { key: 'steering', label: 'Steering, mirrors and horn' },
  { key: 'body', label: 'Curtains, doors, straps and load restraint' },
  { key: 'tailgate', label: 'Tail lift and steps' },
  { key: 'coupling', label: 'Trailer coupling and turntable' },
  { key: 'emergency', label: 'Fire extinguisher, first aid and emergency kit' },
]

export function label(s: string): string {
  const t = s.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export function money(n: number): string {
  return n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 2 })
}

export function num(n: number, digits = 0): string {
  return n.toLocaleString('en-AU', { maximumFractionDigits: digits, minimumFractionDigits: 0 })
}

export function vehicleName(v: Vehicle | undefined): string {
  return v ? `${v.fleetNo} · ${v.registration}` : 'Unknown vehicle'
}

export function isTerminal(s: JobStatus): boolean {
  return JOB_TRANSITIONS[s].length === 0
}
