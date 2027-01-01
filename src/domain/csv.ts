import type { FlaggedLocation, RunStopEntry, StopCategory, StopRecord, WindowStrictness } from './types'
import { distanceFromDepotKm } from './geo'
import { diffMs, formatBrisbaneTime, formatDuration } from './time'

/** Minimal RFC-4180 CSV parser supporting quoted fields and newlines inside quotes. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  if (rows.length < 2) return []
  const headers = rows[0].map((h) => h.trim().toLowerCase())
  const out: Record<string, string>[] = []
  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r]
    if (vals.every((v) => !v.trim())) continue
    const obj: Record<string, string> = {}
    headers.forEach((h, idx) => {
      obj[h] = (vals[idx] ?? '').trim()
    })
    out.push(obj)
  }
  return out
}

function escapeCsvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCsvCell).join(',')]
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','))
  }
  return lines.join('\n')
}

export function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function normaliseCategory(raw: string, colocated: boolean): StopCategory {
  const s = raw.toLowerCase()
  if (s.includes('depot')) return 'depot'
  if (s.includes('first choice') || s.includes('first_choice')) return 'first_choice'
  if (s.includes('vintage')) return 'vintage_cellars'
  if (s.includes('pub') || s.includes('club') || s.includes('hotel') || s.includes('tavern') || s.includes('metro')) return 'pub_club'
  if (s.includes('liquorland')) {
    return colocated || s.includes('co-located') || s.includes('coles_liquorland') || s.includes('coles liquorland')
      ? 'coles_liquorland'
      : 'liquorland'
  }
  if (s.includes('coles')) return 'coles'
  return 'pub_club'
}

export function parseMasterStopsCsv(csvText: string): StopRecord[] {
  const rows = parseCsv(csvText)
  const out: StopRecord[] = []
  rows.forEach((r, idx) => {
    const lat = Number.parseFloat(r.lat || r.latitude || r.store_lat || '')
    const lng = Number.parseFloat(r.lng || r.lon || r.longitude || r.store_lng || '')
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
    const dockLatRaw = Number.parseFloat(r.dock_lat || '')
    const dockLngRaw = Number.parseFloat(r.dock_lng || '')
    const colocated = (r.colocated_with_coles || '').toLowerCase() === 'true' || r.colocated_with_coles === '1' || r.colocated_with_coles === 'yes'
    const category = normaliseCategory(r.category || r.banner || r.type || '', colocated)
    const strictDefault: WindowStrictness =
      category === 'coles' || category === 'coles_liquorland' || category === 'liquorland' ? 'strict' : ''
    const strictRaw = (r.window_strictness || r.strictness || '').toLowerCase()
    const strictness: WindowStrictness =
      strictRaw === 'strict' || strictRaw === 'standard' || strictRaw === 'flexible'
        ? strictRaw
        : strictDefault
    const distRaw = Number.parseFloat(r.distance_from_depot_km || r.distance_km || '')
    out.push({
      id: r.site_id || r.id || r.stop_id || `STOP-${String(idx + 1).padStart(4, '0')}`,
      category,
      name: r.name || r.store_name || r.venue_name || `Stop ${idx + 1}`,
      address: r.address || r.street_address || '',
      suburb: r.suburb || '',
      state: r.state || 'QLD',
      postcode: r.postcode || '',
      lat,
      lng,
      dockLat: Number.isFinite(dockLatRaw) ? dockLatRaw : null,
      dockLng: Number.isFinite(dockLngRaw) ? dockLngRaw : null,
      dockStatus: r.dock_status || (Number.isFinite(dockLatRaw) ? 'OSM dock' : 'store pin only'),
      colocatedWithColes: colocated,
      pairedColesStore: r.paired_coles_store || '',
      windowStart: r.window_start || '',
      windowEnd: r.window_end || '',
      strictness,
      windowNotes: r.window_notes || '',
      notes: r.notes || '',
      distanceFromDepotKm: Number.isFinite(distRaw) ? distRaw : distanceFromDepotKm(lat, lng),
      kegCustomer: r.keg_customer || '',
    })
  })
  return out
}

export function exportDayLogCsv(entries: RunStopEntry[], stopsById: Map<string, StopRecord>): string {
  const headers = [
    'Seq', 'Stop ID', 'Stop Name', 'Category',
    'Arrived', 'Arrival Method', 'Started', 'Finished', 'Departed', 'Departure Method',
    'Dock Wait', 'Job Time', 'On-Site Time',
    'CHEP Off', 'CHEP On', 'CHEP Diff', 'CHEP Docket Required', 'CHEP Docket Ref', 'CHEP Sign-off',
    'Kegs Delivered', 'Empty Kegs Pickup', 'Keg Customer', 'Notes',
  ]
  const rows = entries.map((e) => {
    const s = stopsById.get(e.stopId)
    const diff = e.chepOff - e.chepOn
    return [
      e.sequence,
      e.stopId,
      s?.name ?? e.stopId,
      s?.category ?? '',
      formatBrisbaneTime(e.arrivedAt),
      e.arrivalMethod ?? '',
      formatBrisbaneTime(e.startedAt),
      formatBrisbaneTime(e.finishedAt),
      formatBrisbaneTime(e.departedAt),
      e.departureMethod ?? '',
      formatDuration(diffMs(e.arrivedAt, e.startedAt)),
      formatDuration(diffMs(e.startedAt, e.finishedAt)),
      formatDuration(diffMs(e.arrivedAt, e.departedAt ?? e.finishedAt)),
      e.chepOff,
      e.chepOn,
      diff,
      diff !== 0 ? 'YES' : 'NO',
      e.chepDocketRef,
      e.chepSignOff,
      e.kegsDelivered,
      e.kegsEmptyPickup,
      e.kegCustomer,
      e.notes,
    ]
  })
  return toCsv(headers, rows)
}

export function exportFlaggedCsv(flagged: FlaggedLocation[]): string {
  const headers = ['Stop ID', 'Stop Name', 'Corrected Lat', 'Corrected Lng', 'GPS Accuracy (m)', 'Note', 'Flagged At']
  const rows = flagged.map((f) => [
    f.stopId,
    f.stopName,
    f.lat.toFixed(6),
    f.lng.toFixed(6),
    f.accuracyM !== null ? Math.round(f.accuracyM) : '',
    f.note,
    f.flaggedAt,
  ])
  return toCsv(headers, rows)
}
