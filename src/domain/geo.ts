import type { FlaggedLocation, StopRecord } from './types'
import { EAGLE_FARM_DEPOT } from './types'

const R_EARTH_M = 6371000

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R_EARTH_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return Math.round((haversineMeters(lat1, lng1, lat2, lng2) / 1000) * 10) / 10
}

export function distanceFromDepotKm(lat: number, lng: number): number {
  return haversineKm(EAGLE_FARM_DEPOT.lat, EAGLE_FARM_DEPOT.lng, lat, lng)
}

export function getEffectiveCoords(
  stop: StopRecord,
  flagged?: FlaggedLocation | null,
): { lat: number; lng: number; source: 'flagged' | 'dock' | 'store' } {
  if (flagged && Number.isFinite(flagged.lat) && Number.isFinite(flagged.lng)) {
    return { lat: flagged.lat, lng: flagged.lng, source: 'flagged' }
  }
  if (stop.dockLat !== null && stop.dockLng !== null && Number.isFinite(stop.dockLat) && Number.isFinite(stop.dockLng)) {
    return { lat: stop.dockLat, lng: stop.dockLng, source: 'dock' }
  }
  return { lat: stop.lat, lng: stop.lng, source: 'store' }
}

export function googleMapsNavUrl(lat: number, lng: number, label?: string): string {
  const dest = `${lat.toFixed(6)},${lng.toFixed(6)}`
  const q = new URLSearchParams({ api: '1', destination: dest, travelmode: 'driving' })
  if (label) q.set('destination_place_id', '')
  // Keep URL clean so Android Google Maps intent opens straight into turn-by-turn nav.
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—'
  if (meters < 1000) return `${Math.round(meters)} m`
  return `${(meters / 1000).toFixed(1)} km`
}
