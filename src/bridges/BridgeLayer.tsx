import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { SEVERITY_COLORS, bridgeSeverity, formatClearance } from './bridgeStore'
import type { BridgeHazard } from './bridgeStore'

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
}

export function popupHtml(h: BridgeHazard, truck: number, margin: number): string {
  const sev = bridgeSeverity(h.clearanceM, truck, margin)
  const verdict =
    sev === 'low'
      ? '<strong style="color:#c00">Below your truck height + margin (' + (truck + margin).toFixed(2) + ' m)</strong>'
      : sev === 'tight'
        ? '<strong style="color:#c60">Tight: within 0.3 m of your truck height + margin</strong>'
        : sev === 'unknown'
          ? '<strong style="color:#7a3fb0">Clearance unknown – check signs</strong>'
          : '<span style="color:#2a7a2a">Above your truck height + margin</span>'
  return (
    '<div style="min-width:200px;font-family:system-ui,sans-serif;color:#111">' +
    '<strong style="font-size:15px">🌉 ' + esc(formatClearance(h.clearanceM)) + '</strong> clearance<br/>' +
    verdict +
    '<br/><span style="font-size:12px">Road: ' + esc(h.road || 'Unnamed') + '</span>' +
    '<br/><span style="font-size:12px">Overhead: ' + esc(h.overhead) + '</span>' +
    '<br/><span style="font-size:11px;color:#555">Clearance source: ' + esc(h.clearanceSource) + '</span>' +
    (h.disagree ? '<br/><span style="font-size:11px;color:#c60">⚠ Sources disagree – see notes</span>' : '') +
    '<br/><span style="font-size:11px;color:#555">' + esc(h.sources) + '</span>' +
    (h.notes ? '<br/><span style="font-size:11px;color:#555">' + esc(h.notes) + '</span>' : '') +
    '<br/><span style="font-size:10px;color:#777">' + esc(h.id) + ' · ' + h.lat.toFixed(5) + ', ' + h.lng.toFixed(5) + '</span>' +
    '</div>'
  )
}

/** Adds bridge markers to a Leaflet map; redraws when the view changes. */
export function useBridgeLayer(
  mapRef: React.RefObject<L.Map | null>,
  enabled: boolean,
  hazards: BridgeHazard[],
  truck: number,
  margin: number,
  showAll: boolean,
) {
  const groupRef = useRef<L.LayerGroup | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (!enabled) {
      if (groupRef.current) {
        groupRef.current.remove()
        groupRef.current = null
      }
      return
    }
    const group = L.layerGroup().addTo(map)
    groupRef.current = group
    const draw = () => {
      group.clearLayers()
      const b = map.getBounds().pad(0.2)
      const zoom = map.getZoom()
      for (const h of hazards) {
        if (!b.contains([h.lat, h.lng])) continue
        const sev = bridgeSeverity(h.clearanceM, truck, margin)
        if (!showAll && sev === 'ok') continue
        if (!showAll && h.kind === 'car_park' && zoom < 14) continue
        if (zoom < 11 && sev !== 'low') continue
        const marker = L.marker([h.lat, h.lng], {
          icon: L.divIcon({
            className: 'bridge-marker',
            html:
              '<div class="bridge-marker__box" style="background:' +
              SEVERITY_COLORS[sev] +
              (h.kind === 'driver' ? ';border-style:dashed' : '') +
              '">' +
              (h.clearanceM === null ? '?' : h.clearanceM.toFixed(1)) +
              '</div>',
            iconSize: [30, 18],
            iconAnchor: [15, 9],
          }),
          keyboard: false,
        })
        marker.bindPopup(popupHtml(h, truck, margin))
        marker.addTo(group)
      }
    }
    draw()
    map.on('moveend zoomend', draw)
    return () => {
      map.off('moveend zoomend', draw)
      group.remove()
      groupRef.current = null
    }
  }, [mapRef, enabled, hazards, truck, margin, showAll])
}
