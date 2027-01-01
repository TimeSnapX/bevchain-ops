import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { StopRecord } from '../domain/types'
import { CATEGORY_LABELS } from '../domain/types'
import { getEffectiveCoords } from '../domain/geo'
import { useApp } from '../app/AppContext'
import {
  compressImageFile,
  deleteMudMap,
  emptyAccess,
  hasMudMapContent,
  loadMudMaps,
  saveMudMap,
  useMudMaps,
} from './mudStore'
import type { MudMapRecord, MudPhoto, MudStroke } from './mudStore'

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const ESRI_LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'

const TOOLS: Array<{ key: MudStroke['tool'] | 'erase'; label: string; color: string }> = [
  { key: 'pen', label: '✏️ Draw', color: '#f2b632' },
  { key: 'arrow', label: '➜ Arrow', color: '#ff6b6b' },
  { key: 'entry', label: '🚪 Entry', color: '#4cc38a' },
  { key: 'dock', label: '📦 Dock', color: '#6cb6ff' },
  { key: 'reverse', label: '↩ Reverse', color: '#c084fc' },
  { key: 'erase', label: '🧽 Undo', color: '#ffffff' },
]

const NOTE_FIELDS: Array<{ key: keyof MudMapRecord['access']; label: string; placeholder: string }> = [
  { key: 'entry', label: 'Entry point / gate', placeholder: 'e.g. Truck entry off Creek Rd, gate 2' },
  { key: 'route', label: 'Route through centre / carpark', placeholder: 'e.g. Follow service lane behind Woolworths, keep left' },
  { key: 'dock', label: 'Dock location', placeholder: 'e.g. Rear dock, roller door 3' },
  { key: 'reversing', label: 'Reversing side', placeholder: 'e.g. Reverse in driver side to dock' },
  { key: 'limits', label: 'Height / width limits', placeholder: 'e.g. 4.2 m clearance under awning' },
  { key: 'gate', label: 'Gate codes / keys', placeholder: 'e.g. Ask store for dock key / code from receiver' },
  { key: 'parking', label: 'Parking / waiting spot', placeholder: 'e.g. Wait in truck bay near loading ramp' },
  { key: 'hazards', label: 'Hazards', placeholder: 'e.g. Tight turn, pedestrians, slope, low branches' },
  { key: 'notes', label: 'Other notes', placeholder: 'Anything else drivers should know' },
]

function drawStroke(ctx: CanvasRenderingContext2D, s: MudStroke, w: number, h: number) {
  if (s.points.length === 0) return
  const pts = s.points.map((p) => ({ x: p.x * w, y: p.y * h }))
  ctx.save()
  ctx.strokeStyle = s.color
  ctx.fillStyle = s.color
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = 'rgba(0,0,0,0.6)'
  ctx.shadowBlur = 3
  if (s.tool === 'entry' || s.tool === 'dock') {
    const p = pts[pts.length - 1]
    ctx.beginPath()
    ctx.arc(p.x, p.y, 16, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.fillStyle = '#0f1410'
    ctx.font = 'bold 13px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(s.tool === 'entry' ? 'IN' : 'DK', p.x, p.y)
    ctx.restore()
    return
  }
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y)
  if (s.tool === 'reverse') ctx.setLineDash([10, 7])
  ctx.stroke()
  if ((s.tool === 'arrow' || s.tool === 'reverse') && pts.length >= 2) {
    const a = pts[pts.length - 2]
    const b = pts[pts.length - 1]
    const ang = Math.atan2(b.y - a.y, b.x - a.x)
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.moveTo(b.x, b.y)
    ctx.lineTo(b.x - 18 * Math.cos(ang - 0.45), b.y - 18 * Math.sin(ang - 0.45))
    ctx.lineTo(b.x - 18 * Math.cos(ang + 0.45), b.y - 18 * Math.sin(ang + 0.45))
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

function SketchCanvas({
  strokes,
  center,
  background,
  editable,
  tool,
  color,
  onChange,
}: {
  strokes: MudStroke[]
  center: { lat: number; lng: number }
  background: 'satellite' | 'blank'
  editable: boolean
  tool: MudStroke['tool']
  color: string
  onChange: (next: MudStroke[]) => void
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const mapElRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const current = useRef<MudStroke | null>(null)
  const strokesRef = useRef(strokes)
  strokesRef.current = strokes

  const redraw = () => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const rect = c.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    if (c.width !== Math.round(rect.width * dpr) || c.height !== Math.round(rect.height * dpr)) {
      c.width = Math.round(rect.width * dpr)
      c.height = Math.round(rect.height * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, rect.width, rect.height)
    if (background === 'blank') {
      ctx.fillStyle = '#f4f1e8'
      ctx.fillRect(0, 0, rect.width, rect.height)
      ctx.strokeStyle = 'rgba(0,0,0,0.08)'
      ctx.lineWidth = 1
      for (let x = 0; x < rect.width; x += 28) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, rect.height); ctx.stroke()
      }
      for (let y = 0; y < rect.height; y += 28) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(rect.width, y); ctx.stroke()
      }
    }
    for (const s of strokesRef.current) drawStroke(ctx, s, rect.width, rect.height)
    if (current.current) drawStroke(ctx, current.current, rect.width, rect.height)
  }

  useEffect(() => {
    if (background !== 'satellite' || !mapElRef.current || mapRef.current) return
    const map = L.map(mapElRef.current, {
      center: [center.lat, center.lng],
      zoom: 18,
      zoomControl: true,
      dragging: !editable,
      scrollWheelZoom: false,
      attributionControl: true,
    })
    L.tileLayer(ESRI, { maxZoom: 20, attribution: 'Imagery &copy; Esri' }).addTo(map)
    L.tileLayer(ESRI_LABELS, { maxZoom: 20 }).addTo(map)
    L.circleMarker([center.lat, center.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#f2b632', fillOpacity: 1 }).addTo(map)
    mapRef.current = map
    setTimeout(() => map.invalidateSize(), 150)
    return () => {
      map.remove()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [background])

  useEffect(() => {
    redraw()
  })

  function pos(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }

  return (
    <div ref={wrapRef} className="mud-sketch">
      {background === 'satellite' && <div ref={mapElRef} className="mud-sketch__map" />}
      <canvas
        ref={canvasRef}
        className="mud-sketch__canvas"
        style={{ pointerEvents: editable ? 'auto' : background === 'satellite' ? 'none' : 'auto', touchAction: editable ? 'none' : 'auto' }}
        onPointerDown={(e) => {
          if (!editable) return
          e.currentTarget.setPointerCapture(e.pointerId)
          current.current = { tool, color, points: [pos(e)] }
          redraw()
        }}
        onPointerMove={(e) => {
          if (!editable || !current.current) return
          if (tool === 'entry' || tool === 'dock') current.current.points = [pos(e)]
          else current.current.points.push(pos(e))
          redraw()
        }}
        onPointerUp={() => {
          if (!editable || !current.current) return
          onChange([...strokesRef.current, current.current])
          current.current = null
        }}
      />
    </div>
  )
}

export function MudMapModal({
  stop,
  startInEdit,
  onClose,
}: {
  stop: StopRecord
  startInEdit: boolean
  onClose: () => void
}) {
  const { state, gpsPos, pushToast } = useApp()
  const maps = useMudMaps()
  const existing = maps[stop.id]
  const eff = getEffectiveCoords(stop, state.flaggedLocations[stop.id])
  const [editing, setEditing] = useState(startInEdit || !hasMudMapContent(existing))
  const [draft, setDraft] = useState<MudMapRecord | null>(null)
  const [tool, setTool] = useState<MudStroke['tool']>('pen')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    void loadMudMaps().then(() => setLoaded(true))
  }, [])

  useEffect(() => {
    if (!loaded || draft) return
    const now = new Date().toISOString()
    const base: MudMapRecord = existing
      ? { ...existing, access: { ...emptyAccess(), ...existing.access } }
      : {
          stopId: stop.id,
          stopName: stop.name,
          lat: eff.lat,
          lng: eff.lng,
          gpsLat: null,
          gpsLng: null,
          background: 'satellite',
          strokes: [],
          photos: [],
          access: emptyAccess(),
          createdAt: now,
          updatedAt: now,
        }
    // Pre-fill with the current GPS when adding/updating.
    if (gpsPos) {
      base.gpsLat = gpsPos.lat
      base.gpsLng = gpsPos.lng
    }
    base.lat = eff.lat
    base.lng = eff.lng
    setDraft(base)
  }, [loaded, draft, existing, stop, eff.lat, eff.lng, gpsPos])

  async function save() {
    if (!draft) return
    await saveMudMap({ ...draft, stopName: stop.name, updatedAt: new Date().toISOString() })
    pushToast(`Mud map saved for ${stop.name}`)
    setEditing(false)
  }

  const view = draft
  const color = TOOLS.find((t) => t.key === tool)?.color ?? '#f2b632'

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row row--between">
          <div className="col" style={{ gap: 2 }}>
            <h2>Mud Map · {stop.name}</h2>
            <span className="xs muted">
              {CATEGORY_LABELS[stop.category]} · pin {eff.source} ({eff.lat.toFixed(5)}, {eff.lng.toFixed(5)})
            </span>
          </div>
          <button type="button" className="btn btn--sm btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>

        {!view ? (
          <p className="muted">Loading mud map…</p>
        ) : (
          <>
            <div className="row row--between row--wrap">
              <div className="row">
                <button
                  type="button"
                  className={`btn btn--sm ${view.background === 'satellite' ? 'btn--primary' : ''}`}
                  onClick={() => setDraft({ ...view, background: 'satellite' })}
                >
                  🛰 Satellite
                </button>
                <button
                  type="button"
                  className={`btn btn--sm ${view.background === 'blank' ? 'btn--primary' : ''}`}
                  onClick={() => setDraft({ ...view, background: 'blank' })}
                >
                  Blank canvas
                </button>
              </div>
              {!editing && (
                <button type="button" className="btn btn--sm btn--green" onClick={() => setEditing(true)}>
                  Add / Update Mud Map
                </button>
              )}
            </div>

            {editing && (
              <div className="chip-bar">
                {TOOLS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`chip ${tool === t.key ? 'chip--active' : ''}`}
                    onClick={() => {
                      if (t.key === 'erase') setDraft({ ...view, strokes: view.strokes.slice(0, -1) })
                      else setTool(t.key)
                    }}
                  >
                    {t.label}
                  </button>
                ))}
                <button type="button" className="chip" onClick={() => setDraft({ ...view, strokes: [] })}>
                  Clear sketch
                </button>
              </div>
            )}

              <SketchCanvas
                key={`${view.background}-${editing ? 'edit' : 'view'}`}
                strokes={view.strokes}
                center={{ lat: eff.lat, lng: eff.lng }}
                background={view.background}
                editable={editing}
                tool={tool}
                color={color}
                onChange={(strokes) => setDraft({ ...view, strokes })}
              />
            <p className="xs muted">
              {editing
                ? 'Draw with your finger over the satellite view: arrows for the route, IN = entry, DK = dock, dashed = reverse direction.'
                : 'Satellite view centred on the dock/store pin. Pinch or use +/− to zoom.'}
              {view.gpsLat !== null && view.gpsLng !== null
                ? ` GPS at save: ${view.gpsLat.toFixed(5)}, ${view.gpsLng.toFixed(5)}.`
                : ''}
            </p>

            <div className="divider" />
            <div className="row row--between">
              <h3>Photos ({view.photos.length})</h3>
              {editing && (
                <label className="btn btn--sm btn--blue" style={{ cursor: 'pointer' }}>
                  📷 Add photo
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const files = Array.from(e.target.files ?? [])
                      e.target.value = ''
                      const added: MudPhoto[] = []
                      for (const f of files) {
                        added.push({
                          id: `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                          dataUrl: await compressImageFile(f),
                          name: f.name,
                          addedAt: new Date().toISOString(),
                        })
                      }
                      setDraft((d) => (d ? { ...d, photos: [...d.photos, ...added] } : d))
                    }}
                  />
                </label>
              )}
            </div>
            {view.photos.length > 0 && (
              <div className="mud-photos">
                {view.photos.map((p) => (
                  <div key={p.id} className="mud-photo">
                    <img src={p.dataUrl} alt={p.name || 'Mud map photo'} />
                    {editing && (
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost"
                        onClick={() => setDraft({ ...view, photos: view.photos.filter((x) => x.id !== p.id) })}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="divider" />
            <h3>Access notes</h3>
            {NOTE_FIELDS.map((f) =>
              editing ? (
                <label key={f.key} className="field">
                  <span className="field__label">{f.label}</span>
                  <input
                    type="text"
                    className="input"
                    placeholder={f.placeholder}
                    value={view.access[f.key]}
                    onChange={(e) => setDraft({ ...view, access: { ...view.access, [f.key]: e.target.value } })}
                  />
                </label>
              ) : (
                <div key={f.key} className="row row--between small" style={{ alignItems: 'flex-start' }}>
                  <span className="muted" style={{ minWidth: 130 }}>{f.label}</span>
                  <span style={{ textAlign: 'right' }}>{view.access[f.key] || '—'}</span>
                </div>
              ),
            )}

            {editing ? (
              <div className="grid-2">
                <button type="button" className="btn btn--green btn--lg" onClick={() => void save()}>
                  Save Mud Map
                </button>
                <button
                  type="button"
                  className="btn btn--lg"
                  onClick={() => {
                    if (existing) {
                      setDraft({ ...existing })
                      setEditing(false)
                    } else onClose()
                  }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="row row--wrap">
                <button type="button" className="btn btn--primary" onClick={() => setEditing(true)}>
                  Add / Update Mud Map
                </button>
                {existing && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => {
                      if (window.confirm(`Delete the mud map for ${stop.name}?`)) {
                        void deleteMudMap(stop.id).then(() => {
                          pushToast('Mud map deleted.')
                          onClose()
                        })
                      }
                    }}
                  >
                    Delete
                  </button>
                )}
              </div>
            )}
            {existing && (
              <span className="xs muted">
                Last updated {new Date(existing.updatedAt).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane' })}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
