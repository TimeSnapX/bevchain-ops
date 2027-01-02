import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { FlaggedLocation, StopRecord } from '../domain/types'
import { CATEGORY_COLORS, CATEGORY_SHORT, EAGLE_FARM_DEPOT } from '../domain/types'
import { getEffectiveCoords, googleMapsNavUrl } from '../domain/geo'
import { useBridgeLayer } from '../bridges/BridgeLayer'
import type { BridgeHazard } from '../bridges/bridgeStore'

interface StopsMapProps {
  stops: StopRecord[]
  flaggedLocations: Record<string, FlaggedLocation>
  gpsPos: { lat: number; lng: number; accuracy: number } | null
  activeStopId: string | null
  geofenceRadiusM: number
  onSelectStop: (stop: StopRecord) => void
  bridgeLayer?: boolean
  bridgeHazards?: BridgeHazard[]
  truckHeightM?: number
  bridgeMarginM?: number
  showAllBridges?: boolean
}

export function StopsMap({
  stops,
  flaggedLocations,
  gpsPos,
  activeStopId,
  geofenceRadiusM,
  onSelectStop,
  bridgeLayer = false,
  bridgeHazards = [],
  truckHeightM = 4.3,
  bridgeMarginM = 0.1,
  showAllBridges = true,
}: StopsMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = L.map(containerRef.current, {
      center: [EAGLE_FARM_DEPOT.lat, EAGLE_FARM_DEPOT.lng],
      zoom: 11,
      zoomControl: true,
    })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map)
    layerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      layerRef.current = null
    }
  }, [])

  useEffect(() => {
    const group = layerRef.current
    const map = mapRef.current
    if (!group || !map) return
    group.clearLayers()

    for (const stop of stops) {
      const flagged = flaggedLocations[stop.id]
      const { lat, lng, source } = getEffectiveCoords(stop, flagged)
      const color = CATEGORY_COLORS[stop.category] ?? '#f2b632'
      const isDepot = stop.category === 'depot'
      const isActive = stop.id === activeStopId

      const marker = L.circleMarker([lat, lng], {
        radius: isDepot ? 10 : isActive ? 9 : 7,
        fillColor: color,
        color: isActive ? '#ffffff' : flagged ? '#4cc38a' : '#0f1410',
        weight: isActive || flagged ? 3 : 2,
        fillOpacity: 0.92,
      })

      const navUrl = googleMapsNavUrl(lat, lng)
      const popupHtml = `
        <div style="min-width:190px;font-family:system-ui,sans-serif;color:#111">
          <strong>${stop.name}</strong><br/>
          <span style="font-size:12px;color:#444">${CATEGORY_SHORT[stop.category]} · ${stop.distanceFromDepotKm} km from depot</span><br/>
          <span style="font-size:11px;color:#555">${stop.address || stop.suburb}</span><br/>
          <span style="font-size:11px;color:#2b6cb0">Pin: ${source} (${lat.toFixed(5)}, ${lng.toFixed(5)})</span><br/>
          <div style="margin-top:6px;display:flex;gap:6px">
            <a href="${navUrl}" target="_blank" rel="noopener" style="font-weight:700;color:#0b57d0">Navigate</a>
            <button data-stop-id="${stop.id}" class="bc-map-open-btn" style="font-weight:700;cursor:pointer;padding:2px 6px">Details</button>
          </div>
        </div>
      `
      marker.bindPopup(popupHtml)
      marker.on('popupopen', (ev) => {
        const el = ev.popup.getElement()?.querySelector('.bc-map-open-btn')
        if (el) {
          el.addEventListener('click', () => onSelectStop(stop), { once: true })
        }
      })
      marker.addTo(group)

      if (isActive) {
        L.circle([lat, lng], {
          radius: geofenceRadiusM,
          color: '#f2b632',
          fillColor: '#f2b632',
          fillOpacity: 0.14,
          weight: 2,
          dashArray: '6 4',
        }).addTo(group)
      }
    }

    if (gpsPos) {
      L.circleMarker([gpsPos.lat, gpsPos.lng], {
        radius: 8,
        fillColor: '#3b82f6',
        color: '#ffffff',
        weight: 3,
        fillOpacity: 1,
      })
        .bindPopup(`Your GPS (±${Math.round(gpsPos.accuracy)} m)`)
        .addTo(group)
    }
  }, [stops, flaggedLocations, gpsPos, activeStopId, geofenceRadiusM, onSelectStop])

  useBridgeLayer(mapRef, bridgeLayer, bridgeHazards, truckHeightM, bridgeMarginM, showAllBridges)

  return <div ref={containerRef} className="map-box" aria-label="SEQ stops map" />
}
