export type StopCategory =
  | 'depot'
  | 'coles'
  | 'coles_liquorland'
  | 'liquorland'
  | 'first_choice'
  | 'vintage_cellars'
  | 'pub_club'

export type WindowStrictness = 'strict' | 'standard' | 'flexible' | ''

export interface StopRecord {
  id: string
  category: StopCategory
  name: string
  address: string
  suburb: string
  state: string
  postcode: string
  lat: number
  lng: number
  dockLat: number | null
  dockLng: number | null
  dockStatus: string
  colocatedWithColes?: boolean
  pairedColesStore?: string
  windowStart: string // "HH:MM" or ""
  windowEnd: string   // "HH:MM" or ""
  strictness: WindowStrictness
  windowNotes: string
  notes: string
  distanceFromDepotKm: number
  kegCustomer: string // intentionally blank until real BevChain data arrives
}

export interface StopsDataset {
  version: string
  generatedAt: string
  isSample: boolean
  sourceNote: string
  stops: StopRecord[]
}

export interface FlaggedLocation {
  stopId: string
  stopName: string
  lat: number
  lng: number
  accuracyM: number | null
  note: string
  flaggedAt: string // ISO timestamp
}

export interface StopOverride {
  stopId: string
  windowStart?: string
  windowEnd?: string
  strictness?: WindowStrictness
  windowNotes?: string
  geofenceRadiusM?: number
  kegCustomer?: string
}

export type DropStage = 'pending' | 'arrived' | 'started' | 'finished' | 'departed'

export interface RunStopEntry {
  entryId: string
  stopId: string
  sequence: number
  arrivedAt: string | null
  arrivalMethod: 'gps' | 'manual' | 'sim' | null
  startedAt: string | null
  finishedAt: string | null
  departedAt: string | null
  departureMethod: 'gps' | 'manual' | 'sim' | null
  chepOff: number // delivered
  chepOn: number  // returned
  chepDocketRef: string
  chepSignOff: string
  chepNotes: string
  kegsDelivered: number
  kegsEmptyPickup: number
  kegCustomer: string
  notes: string
}

export interface FatigueBreak {
  id: string
  startAt: string // ISO
  endAt: string | null // ISO, null if currently on break
  note: string
}

export interface PreStartChecks {
  tyresAndWheels: boolean
  lightsAndMirrors: boolean
  tailLiftAndCurtains: boolean
  loadRestraint: boolean
  workDiaryChecked: boolean
  fridgeOrChiller: boolean
}

export interface ShiftInfo {
  date: string // YYYY-MM-DD (Australia/Brisbane)
  shiftStartHHMM: string // default "05:00"
  shiftStartedAt: string | null // ISO
  shiftEndedAt?: string | null // ISO
  vehicleRego: string
  fleetNumber: string
  odometerStart: string
  odometerEnd: string
  preStart: PreStartChecks
  shiftNotes: string
}

export interface ShiftRecord {
  startAt: string | null
  endAt: string
  breaks: FatigueBreak[]
}

export interface AppSettings {
  defaultGeofenceRadiusM: number // default 150
  soundAlerts: boolean
  vibrateAlerts: boolean
  gpsTrackingEnabled: boolean
  simulationMode: boolean
  /** Truck height in metres (legal max 4.3). */
  truckHeightM: number
  /** Extra clearance margin in metres added to truck height for low-bridge warnings. */
  bridgeSafetyMarginM: number
  /** Show the Bridges layer on the Stops map. */
  showBridgeLayer: boolean
}

export interface PersistedState {
  schemaVersion: number
  shift: ShiftInfo
  runStops: RunStopEntry[]
  completedHistory: RunStopEntry[]
  breaks: FatigueBreak[]
  shiftHistory?: ShiftRecord[]
  flaggedLocations: Record<string, FlaggedLocation>
  stopOverrides: Record<string, StopOverride>
  customStops: StopRecord[]
  settings: AppSettings
}

export const CATEGORY_LABELS: Record<StopCategory, string> = {
  depot: 'Eagle Farm Depot',
  coles: 'Coles',
  coles_liquorland: 'Coles Liquorland (Co-located)',
  liquorland: 'Liquorland (Standalone)',
  first_choice: 'First Choice',
  vintage_cellars: 'Vintage Cellars',
  pub_club: 'Pub / Club (Metro)',
}

export const CATEGORY_SHORT: Record<StopCategory, string> = {
  depot: 'Depot',
  coles: 'Coles',
  coles_liquorland: 'Coles LL',
  liquorland: 'Liquorland',
  first_choice: 'First Choice',
  vintage_cellars: 'Vintage',
  pub_club: 'Pub/Club',
}

export const CATEGORY_COLORS: Record<StopCategory, string> = {
  depot: '#f2b632',
  coles: '#ff6b6b',
  coles_liquorland: '#ff965a',
  liquorland: '#c084fc',
  first_choice: '#6cb6ff',
  vintage_cellars: '#f472b6',
  pub_club: '#4cc38a',
}

export const EAGLE_FARM_DEPOT = {
  lat: -27.4224168,
  lng: 153.0915125,
}
