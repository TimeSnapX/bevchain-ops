import { useSyncExternalStore } from 'react'
import { idbDelete, idbGet, idbSet } from '../services/idb'

export interface MudStroke {
  tool: 'pen' | 'arrow' | 'entry' | 'dock' | 'reverse'
  color: string
  /** Normalised 0..1 coordinates relative to the sketch canvas. */
  points: { x: number; y: number }[]
}

export interface MudPhoto {
  id: string
  dataUrl: string
  name: string
  addedAt: string
}

export interface MudAccessNotes {
  entry: string
  route: string
  dock: string
  reversing: string
  limits: string
  gate: string
  parking: string
  hazards: string
  notes: string
}

export interface MudMapRecord {
  stopId: string
  stopName: string
  lat: number | null
  lng: number | null
  gpsLat: number | null
  gpsLng: number | null
  background: 'satellite' | 'blank'
  strokes: MudStroke[]
  photos: MudPhoto[]
  access: MudAccessNotes
  createdAt: string
  updatedAt: string
}

const KEY = 'mudmaps-v1'
type MudMapIndex = Record<string, MudMapRecord>
const EMPTY: MudMapIndex = {}

let cache: MudMapIndex | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

export function emptyAccess(): MudAccessNotes {
  return { entry: '', route: '', dock: '', reversing: '', limits: '', gate: '', parking: '', hazards: '', notes: '' }
}

export function loadMudMaps(): Promise<void> {
  if (cache) return Promise.resolve()
  if (!loading) {
    loading = idbGet<MudMapIndex>(KEY).then((v) => {
      cache = v ?? {}
      emit()
    })
  }
  return loading
}

export function getMudMaps(): MudMapIndex {
  return cache ?? EMPTY
}

export function hasMudMapContent(m: MudMapRecord | undefined | null): boolean {
  if (!m) return false
  if (m.strokes.length > 0 || m.photos.length > 0) return true
  return Object.values(m.access).some((v) => v.trim().length > 0)
}

async function persist() {
  await idbSet(KEY, cache ?? {})
}

export async function saveMudMap(rec: MudMapRecord): Promise<void> {
  await loadMudMaps()
  cache = { ...(cache ?? {}), [rec.stopId]: rec }
  await persist()
  emit()
}

export async function deleteMudMap(stopId: string): Promise<void> {
  await loadMudMaps()
  const next = { ...(cache ?? {}) }
  delete next[stopId]
  cache = next
  await persist()
  emit()
}

export async function replaceMudMaps(next: MudMapIndex): Promise<void> {
  cache = next ?? {}
  await persist()
  emit()
}

export async function clearMudMaps(): Promise<void> {
  cache = {}
  await idbDelete(KEY)
  emit()
}

export function useMudMaps(): MudMapIndex {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      void loadMudMaps()
      return () => {
        listeners.delete(cb)
      }
    },
    () => cache ?? EMPTY,
  )
}

export async function compressImageFile(file: File, maxSide = 1280, quality = 0.72): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('image load failed'))
      i.src = dataUrl
    })
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', quality)
  } catch {
    return dataUrl
  }
}
