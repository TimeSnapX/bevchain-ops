import { useSyncExternalStore } from 'react'
import { idbGet, idbSet } from '../services/idb'

/** Low-clearance bridge / overhead hazard dataset + driver-flagged structures (kept locally in IndexedDB). */

export interface BridgeHazard {
  id: string
  lat: number
  lng: number
  /** Posted clearance in metres, or null when no source publishes one. */
  clearanceM: number | null
  clearanceSource: string
  road: string
  overhead: string
  kind: 'road' | 'height_restrictor' | 'level_crossing' | 'car_park' | 'path' | 'driver'
  sources: string
  disagree: boolean
  onRoute: boolean
  nearStop: boolean
  routeCount: number
  notes: string
}

export interface StopBridgeInfo {
  /** Nearest structure below 4.3 m within 1 km of the stop. */
  near?: { id: string; d: number }
  /** Lowest structure below 4.3 m within 30 m of the depot→stop driving route. */
  route?: { id: string; n: number }
}

export interface BridgeDataset {
  version: string
  generatedAt: string
  sourceNote: string
  hazards: BridgeHazard[]
  stops: Record<string, StopBridgeInfo>
}

export interface DriverBridgeFlag {
  id: string
  lat: number
  lng: number
  accuracyM: number | null
  clearanceM: number | null
  road: string
  overhead: string
  note: string
  photoDataUrl: string | null
  stopId: string | null
  createdAt: string
}

export const DEFAULT_TRUCK_HEIGHT_M = 4.3
export const DEFAULT_SAFETY_MARGIN_M = 0.1
export const LOW_BRIDGE_THRESHOLD_M = 4.3

const FLAG_KEY = 'bridge-flags-v1'
let dataset: BridgeDataset | null = null
let datasetPromise: Promise<BridgeDataset> | null = null
let flags: DriverBridgeFlag[] | null = null
let flagsLoading: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

export function loadBridgeDataset(): Promise<BridgeDataset> {
  if (dataset) return Promise.resolve(dataset)
  if (!datasetPromise) {
    datasetPromise = fetch(import.meta.env.BASE_URL + 'data/bridges.json')
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load bridges.json (' + res.status + ')')
        return res.json() as Promise<BridgeDataset>
      })
      .then((d) => {
        dataset = d
        emit()
        return d
      })
      .catch((err) => {
        datasetPromise = null
        throw err
      })
  }
  return datasetPromise
}

export function loadBridgeFlags(): Promise<void> {
  if (flags) return Promise.resolve()
  if (!flagsLoading) {
    flagsLoading = idbGet<DriverBridgeFlag[]>(FLAG_KEY).then((v) => {
      flags = Array.isArray(v) ? v : []
      emit()
    })
  }
  return flagsLoading
}

const EMPTY_FLAGS: DriverBridgeFlag[] = []

export function getBridgeFlags(): DriverBridgeFlag[] {
  return flags ?? EMPTY_FLAGS
}

export async function saveBridgeFlag(flag: DriverBridgeFlag): Promise<void> {
  await loadBridgeFlags()
  const list = [...(flags ?? [])]
  const idx = list.findIndex((f) => f.id === flag.id)
  if (idx >= 0) list[idx] = flag
  else list.unshift(flag)
  flags = list
  await idbSet(FLAG_KEY, flags)
  emit()
}

export async function deleteBridgeFlag(id: string): Promise<void> {
  await loadBridgeFlags()
  flags = (flags ?? []).filter((f) => f.id !== id)
  await idbSet(FLAG_KEY, flags)
  emit()
}

export async function replaceBridgeFlags(next: DriverBridgeFlag[]): Promise<void> {
  flags = Array.isArray(next) ? next : []
  await idbSet(FLAG_KEY, flags)
  emit()
}

export function useBridgeFlags(): DriverBridgeFlag[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      void loadBridgeFlags()
      return () => {
        listeners.delete(cb)
      }
    },
    () => flags ?? EMPTY_FLAGS,
  )
}

export function useBridgeDataset(): BridgeDataset | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      loadBridgeDataset().catch(() => undefined)
      return () => {
        listeners.delete(cb)
      }
    },
    () => dataset,
  )
}

export function driverFlagToHazard(f: DriverBridgeFlag): BridgeHazard {
  return {
    id: f.id,
    lat: f.lat,
    lng: f.lng,
    clearanceM: f.clearanceM,
    clearanceSource: 'Driver flag (this device)',
    road: f.road,
    overhead: f.overhead || 'driver-flagged low structure',
    kind: 'driver',
    sources: 'Flagged by driver in BevChain Ops',
    disagree: false,
    onRoute: false,
    nearStop: false,
    routeCount: 0,
    notes: f.note,
  }
}

export type BridgeSeverity = 'low' | 'tight' | 'ok' | 'unknown'

/** low = below truck height + margin; tight = within 0.3 m above that; ok = higher; unknown = no clearance published. */
export function bridgeSeverity(clearanceM: number | null, truckHeightM: number, marginM: number): BridgeSeverity {
  if (clearanceM === null || !Number.isFinite(clearanceM)) return 'unknown'
  const limit = truckHeightM + marginM
  if (clearanceM < limit) return 'low'
  if (clearanceM < limit + 0.3) return 'tight'
  return 'ok'
}

export const SEVERITY_COLORS: Record<BridgeSeverity, string> = {
  low: '#ff3b30',
  tight: '#ff9500',
  ok: '#8e8e93',
  unknown: '#bf5af2',
}

export function formatClearance(c: number | null): string {
  if (c === null) return 'unknown'
  return c.toFixed(Math.abs(c * 10 - Math.round(c * 10)) < 1e-6 ? 1 : 2) + ' m'
}

export function formatMetres(m: number): string {
  if (m < 1000) return Math.round(m / 10) * 10 + ' m'
  return (m / 1000).toFixed(1) + ' km'
}

const R = 6371000
export function distM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Initial bearing from point 1 to point 2, degrees 0..360. */
export function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2))
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1))
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

export interface ProximityHit {
  hazard: BridgeHazard
  distanceM: number
  ahead: boolean
}

/**
 * Structures lower than truck height + margin within radiusM. When a heading is known, structures
 * more than 100 degrees off the heading and further than 150 m away are treated as behind and skipped.
 */
export function findNearbyLowBridges(
  hazards: BridgeHazard[],
  lat: number,
  lng: number,
  truckHeightM: number,
  marginM: number,
  headingDeg: number | null,
  radiusM = 500,
): ProximityHit[] {
  const limit = truckHeightM + marginM
  const hits: ProximityHit[] = []
  for (const h of hazards) {
    if (h.clearanceM === null || h.clearanceM >= limit) continue
    if (Math.abs(h.lat - lat) > 0.01 || Math.abs(h.lng - lng) > 0.01) continue
    const d = distM(lat, lng, h.lat, h.lng)
    if (d > radiusM) continue
    let ahead = true
    if (headingDeg !== null && Number.isFinite(headingDeg) && d > 40) {
      const off = angleDiff(headingDeg, bearingDeg(lat, lng, h.lat, h.lng))
      ahead = off <= 100
      if (!ahead && d > 150) continue
    }
    hits.push({ hazard: h, distanceM: d, ahead })
  }
  return hits.sort((a, b) => a.distanceM - b.distanceM)
}

export interface StopBridgeWarning {
  hazard: BridgeHazard
  distanceM: number
  reason: 'near_stop' | 'on_route'
}

/** Warning for a stop: nearest low structure within 1 km, otherwise the lowest low structure on the depot route. */
export function stopBridgeWarning(
  ds: BridgeDataset | null,
  stopId: string,
  truckHeightM: number,
  marginM: number,
): StopBridgeWarning | null {
  if (!ds) return null
  const info = ds.stops[stopId]
  if (!info) return null
  const byId = hazardIndex(ds)
  const limit = truckHeightM + marginM
  if (info.near) {
    const h = byId.get(info.near.id)
    if (h && h.clearanceM !== null && h.clearanceM < limit) return { hazard: h, distanceM: info.near.d, reason: 'near_stop' }
  }
  if (info.route) {
    const h = byId.get(info.route.id)
    if (h && h.clearanceM !== null && h.clearanceM < limit) return { hazard: h, distanceM: 0, reason: 'on_route' }
  }
  return null
}

let indexFor: BridgeDataset | null = null
let index: Map<string, BridgeHazard> = new Map()
export function hazardIndex(ds: BridgeDataset): Map<string, BridgeHazard> {
  if (indexFor !== ds) {
    index = new Map(ds.hazards.map((h) => [h.id, h]))
    indexFor = ds
  }
  return index
}

export function stopWarningText(w: StopBridgeWarning): string {
  const c = formatClearance(w.hazard.clearanceM)
  if (w.reason === 'near_stop') return '⚠ Low bridge nearby: ' + c + ', ' + formatMetres(w.distanceM) + ' away'
  return '⚠ Low bridge on route from depot: ' + c + (w.hazard.road ? ' (' + w.hazard.road + ')' : '')
}

/** Low structures (below 4.3 m) within radius of a point, for detail lists. */
export function lowBridgesNearStop(
  ds: BridgeDataset | null,
  lat: number,
  lng: number,
  radiusM = 1000,
): { hazard: BridgeHazard; distanceM: number }[] {
  if (!ds) return []
  return ds.hazards
    .filter((h) => h.clearanceM !== null && h.clearanceM < LOW_BRIDGE_THRESHOLD_M)
    .map((h) => ({ hazard: h, distanceM: distM(lat, lng, h.lat, h.lng) }))
    .filter((x) => x.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM)
}
