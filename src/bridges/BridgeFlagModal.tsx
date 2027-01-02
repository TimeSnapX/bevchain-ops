import { useState } from 'react'
import { useApp } from '../app/AppContext'
import { compressImageFile } from '../mud/mudStore'
import { deleteBridgeFlag, saveBridgeFlag, useBridgeFlags } from './bridgeStore'
import type { DriverBridgeFlag } from './bridgeStore'

export function BridgeFlagModal({ onClose }: { onClose: () => void }) {
  const { gpsPos, pushToast } = useApp()
  const flags = useBridgeFlags()
  const [lat, setLat] = useState(gpsPos ? gpsPos.lat.toFixed(6) : '')
  const [lng, setLng] = useState(gpsPos ? gpsPos.lng.toFixed(6) : '')
  const [accuracy, setAccuracy] = useState<number | null>(gpsPos ? gpsPos.accuracy : null)
  const [clearance, setClearance] = useState('')
  const [road, setRoad] = useState('')
  const [overhead, setOverhead] = useState('rail bridge')
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function useGps() {
    if (!gpsPos) {
      setBusy(true)
      navigator.geolocation.getCurrentPosition(
        (p) => {
          setLat(p.coords.latitude.toFixed(6))
          setLng(p.coords.longitude.toFixed(6))
          setAccuracy(p.coords.accuracy)
          setBusy(false)
        },
        () => {
          pushToast('Could not get GPS position.')
          setBusy(false)
        },
        { enableHighAccuracy: true, timeout: 15000 },
      )
      return
    }
    setLat(gpsPos.lat.toFixed(6))
    setLng(gpsPos.lng.toFixed(6))
    setAccuracy(gpsPos.accuracy)
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return
    try {
      setPhoto(await compressImageFile(file, 1024, 0.7))
    } catch {
      pushToast('Could not read that photo.')
    }
  }

  async function save() {
    const la = Number(lat)
    const ln = Number(lng)
    if (!Number.isFinite(la) || !Number.isFinite(ln) || lat.trim() === '' || lng.trim() === '') {
      pushToast('Set the GPS position of the low bridge first.')
      return
    }
    const c = clearance.trim() === '' ? null : Number(clearance)
    if (c !== null && (!Number.isFinite(c) || c <= 0 || c > 10)) {
      pushToast('Enter the posted clearance in metres, e.g. 3.6')
      return
    }
    const flag: DriverBridgeFlag = {
      id: 'DRV-' + Date.now().toString(36),
      lat: la,
      lng: ln,
      accuracyM: accuracy,
      clearanceM: c,
      road: road.trim(),
      overhead,
      note: note.trim(),
      photoDataUrl: photo,
      stopId: null,
      createdAt: new Date().toISOString(),
    }
    await saveBridgeFlag(flag)
    pushToast('Low bridge flagged on this device.')
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row row--between">
          <h2>🌉 Flag a low bridge</h2>
          <button type="button" className="btn btn--sm btn--ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="xs muted">
          Saved on this device only and included in the JSON backup. Read the clearance from the posted sign.
        </p>
        <div className="grid-2">
          <label className="field">
            <span className="field__label">Latitude</span>
            <input className="input" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">Longitude</span>
            <input className="input" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
          </label>
        </div>
        <button type="button" className="btn btn--sm btn--blue" onClick={useGps} disabled={busy}>
          📍 Use my current GPS
        </button>
        <label className="field">
          <span className="field__label">Posted clearance (metres)</span>
          <input
            className="input"
            inputMode="decimal"
            placeholder="e.g. 3.6"
            value={clearance}
            onChange={(e) => setClearance(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field__label">Road</span>
          <input className="input" value={road} onChange={(e) => setRoad(e.target.value)} placeholder="Road name" />
        </label>
        <label className="field">
          <span className="field__label">What is overhead</span>
          <select className="select" value={overhead} onChange={(e) => setOverhead(e.target.value)}>
            <option>rail bridge</option>
            <option>road bridge</option>
            <option>pedestrian bridge</option>
            <option>tunnel</option>
            <option>height restrictor bar</option>
            <option>car park entry</option>
            <option>overhead wires / gantry</option>
            <option>other</option>
          </select>
        </label>
        <label className="field">
          <span className="field__label">Note</span>
          <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">Photo of the sign / bridge</span>
          <input type="file" accept="image/*" capture="environment" onChange={(e) => void onPhoto(e.target.files?.[0])} />
        </label>
        {photo && <img src={photo} alt="Low bridge" style={{ maxWidth: '100%', borderRadius: 8 }} />}
        <div className="row">
          <button type="button" className="btn btn--primary" onClick={() => void save()}>
            Save low bridge flag
          </button>
        </div>

        {flags.length > 0 && (
          <>
            <div className="divider" />
            <h3>Driver-flagged low bridges ({flags.length})</h3>
            <div className="col" style={{ gap: 6 }}>
              {flags.map((f) => (
                <div key={f.id} className="kpi">
                  <div className="row row--between">
                    <strong>
                      {f.clearanceM !== null ? f.clearanceM + ' m' : 'clearance not entered'} · {f.road || 'Unnamed road'}
                    </strong>
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => void deleteBridgeFlag(f.id)}>
                      Remove
                    </button>
                  </div>
                  <span className="xs muted">
                    {f.overhead} · {f.lat.toFixed(5)}, {f.lng.toFixed(5)} ·{' '}
                    {new Date(f.createdAt).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane' })}
                  </span>
                  {f.note && <span className="small">{f.note}</span>}
                  {f.photoDataUrl && <img src={f.photoDataUrl} alt="" style={{ maxWidth: 160, borderRadius: 6 }} />}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
