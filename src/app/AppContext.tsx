import type { SetStateAction } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  AppSettings,
  FatigueBreak,
  FlaggedLocation,
  PersistedState,
  PreStartChecks,
  RunStopEntry,
  ShiftInfo,
  StopOverride,
  StopRecord,
  StopsDataset,
} from '../domain/types'
import type { FatigueSnapshot } from '../domain/fatigue'
import { getEffectiveCoords, haversineMeters } from '../domain/geo'
import { brisbaneTodayISO } from '../domain/time'
import { playChime, sendBrowserNotification, vibrate } from '../services/alerts'
import { STORAGE_KEY, createDefaultState, fetchMasterStops, loadPersistedState, savePersistedState } from '../services/storage'
import { beginBreak, beginShift, computeShiftFatigue, editShiftStart, finishBreak, finishShift } from '../domain/shift'

export interface GpsPosition {
  lat: number
  lng: number
  accuracy: number
  speedKmh: number | null
  timestamp: number
  heading?: number | null
}

export interface ToastMsg {
  id: string
  text: string
}

interface AppContextValue {
  state: PersistedState
  dataset: StopsDataset | null
  allStops: StopRecord[]
  stopsById: Map<string, StopRecord>
  nowMs: number
  gpsPos: GpsPosition | null
  gpsError: string | null
  fatigue: FatigueSnapshot
  toasts: ToastMsg[]
  dismissToast: (id: string) => void
  pushToast: (text: string) => void

  // Run & GPS geofence actions
  addStopToRun: (stopId: string) => void
  removeStopFromRun: (entryId: string) => void
  moveRunStop: (entryId: string, dir: -1 | 1) => void
  clearRun: () => void
  updateRunEntry: (entryId: string, patch: Partial<RunStopEntry>) => void
  markArrived: (entryId: string, method: 'gps' | 'manual' | 'sim') => void
  markStarted: (entryId: string) => void
  markFinished: (entryId: string) => void
  markDeparted: (entryId: string, method: 'gps' | 'manual' | 'sim') => void
  completeAndArchiveRun: () => void

  // Flagged locations & overrides
  flagStopLocation: (stop: StopRecord, coords: { lat: number; lng: number; accuracyM: number | null }, note: string) => void
  removeFlaggedLocation: (stopId: string) => void
  updateStopOverride: (stopId: string, patch: Partial<StopOverride>) => void
  importCustomStops: (stops: StopRecord[], replace: boolean) => void

  // Fatigue & shift
  startShift: (customStartMs?: number) => boolean
  changeShiftStart: (startMs: number) => boolean
  endShift: () => void
  startBreak: (note?: string) => void
  endBreak: () => void
  deleteBreak: (id: string) => void
  updateShift: (patch: Partial<ShiftInfo>) => void
  togglePreStart: (key: keyof PreStartChecks) => void
  updateSettings: (patch: Partial<AppSettings>) => void

  // Backup / restore
  replaceState: (next: PersistedState) => void
  resetAllData: () => void
}

const AppContext = createContext<AppContextValue | null>(null)

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setReactState] = useState<PersistedState>(() => loadPersistedState())
  const stateRef = useRef(state)
  const [storageError, setStorageError] = useState(false)

  // Save synchronously so closing the app immediately after a tap cannot lose a shift, break or job.
  const setState = useCallback((action: SetStateAction<PersistedState>) => {
    const prev = stateRef.current
    const next = typeof action === 'function' ? (action as (p: PersistedState) => PersistedState)(prev) : action
    if (next === prev) return
    stateRef.current = next
    setStorageError(!savePersistedState(next))
    setReactState(next)
  }, [])
  const [dataset, setDataset] = useState<StopsDataset | null>(null)
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  const [gpsPos, setGpsPos] = useState<GpsPosition | null>(null)
  const [gpsError, setGpsError] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastMsg[]>([])

  const notifiedBreakRef = useRef<Set<string>>(new Set())

  const pushToast = useCallback((text: string) => {
    const id = uid('t')
    setToasts((prev) => [...prev.slice(-2), { id, text }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 5500)
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  // Persist initial state and keep multiple open tabs consistent.
  useEffect(() => {
    savePersistedState(stateRef.current)
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        const next = loadPersistedState()
        stateRef.current = next
        setReactState(next)
      }
    }
    const onResume = () => {
      if (document.visibilityState === 'visible') setNowMs(Date.now())
      else savePersistedState(stateRef.current)
    }
    const onHide = () => savePersistedState(stateRef.current)
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [])

  // Load master stops.json
  useEffect(() => {
    fetchMasterStops()
      .then(setDataset)
      .catch(() => {
        pushToast('Could not load data/stops.json — check offline cache.')
      })
  }, [pushToast])

  // 1-second live clock for countdowns & timers
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // Merge base stops + custom imported stops + overrides
  const allStops = useMemo<StopRecord[]>(() => {
    const base = state.customStops.length > 0 ? state.customStops : (dataset?.stops ?? [])
    return base.map((s) => {
      const ov = state.stopOverrides[s.id]
      if (!ov) return s
      return {
        ...s,
        windowStart: ov.windowStart ?? s.windowStart,
        windowEnd: ov.windowEnd ?? s.windowEnd,
        strictness: ov.strictness ?? s.strictness,
        windowNotes: ov.windowNotes ?? s.windowNotes,
        kegCustomer: ov.kegCustomer ?? s.kegCustomer,
      }
    })
  }, [dataset, state.customStops, state.stopOverrides])

  const stopsById = useMemo(() => {
    const m = new Map<string, StopRecord>()
    for (const s of allStops) m.set(s.id, s)
    return m
  }, [allStops])

  // Fatigue snapshot + 15-min & due alerts
  const fatigue = useMemo(
    () => computeShiftFatigue(state, nowMs),
    [state, nowMs],
  )

  useEffect(() => {
    if (fatigue.alertState === 'soon' || fatigue.alertState === 'due') {
      const key = `${fatigue.nextBreakDueMs}-${fatigue.alertState}`
      if (!notifiedBreakRef.current.has(key)) {
        notifiedBreakRef.current.add(key)
        const msg =
          fatigue.alertState === 'due'
            ? `BREAK DUE NOW: ${fatigue.nextBreakLabel}`
            : `Break due in ≤15 min: ${fatigue.nextBreakLabel}`
        pushToast(msg)
        if (state.settings.soundAlerts) playChime(fatigue.alertState === 'due' ? 'urgent' : 'warn')
        if (state.settings.vibrateAlerts) vibrate(fatigue.alertState === 'due' ? [300, 100, 300, 100, 300] : [200, 100, 200])
        sendBrowserNotification('BevChain Ops — Fatigue Break', msg)
      }
    }
  }, [fatigue.alertState, fatigue.nextBreakDueMs, fatigue.nextBreakLabel, pushToast, state.settings.soundAlerts, state.settings.vibrateAlerts])

  // Core stop timing transitions
  const markArrived = useCallback(
    (entryId: string, method: 'gps' | 'manual' | 'sim') => {
      const nowIso = new Date().toISOString()
      setState((prev) => ({
        ...prev,
        runStops: prev.runStops.map((e) =>
          e.entryId === entryId && !e.arrivedAt ? { ...e, arrivedAt: nowIso, arrivalMethod: method } : e,
        ),
      }))
      const entry = state.runStops.find((e) => e.entryId === entryId)
      const stopName = entry ? (stopsById.get(entry.stopId)?.name ?? entry.stopId) : 'Stop'
      const tag = method === 'gps' ? 'GPS Auto-Arrived' : method === 'sim' ? 'Sim Auto-Arrived' : 'Arrived'
      pushToast(`${tag}: ${stopName}. Tap START when dock is clear.`)
      if (state.settings.soundAlerts) playChime('arrival')
      if (state.settings.vibrateAlerts) vibrate([160, 70, 160])
      if (method === 'gps') sendBrowserNotification('Auto-Arrived at Stop', `${stopName} — tap Start when ready.`)
    },
    [pushToast, state.runStops, state.settings.soundAlerts, state.settings.vibrateAlerts, stopsById],
  )

  const markStarted = useCallback((entryId: string) => {
    const nowIso = new Date().toISOString()
    setState((prev) => ({
      ...prev,
      runStops: prev.runStops.map((e) =>
        e.entryId === entryId
          ? {
              ...e,
              arrivedAt: e.arrivedAt ?? nowIso,
              arrivalMethod: e.arrivalMethod ?? 'manual',
              startedAt: e.startedAt ?? nowIso,
            }
          : e,
      ),
    }))
  }, [])

  const markFinished = useCallback((entryId: string) => {
    const nowIso = new Date().toISOString()
    setState((prev) => ({
      ...prev,
      runStops: prev.runStops.map((e) =>
        e.entryId === entryId && !e.finishedAt
          ? {
              ...e,
              arrivedAt: e.arrivedAt ?? nowIso,
              arrivalMethod: e.arrivalMethod ?? 'manual',
              startedAt: e.startedAt ?? nowIso,
              finishedAt: nowIso,
            }
          : e,
      ),
    }))
  }, [])

  const markDeparted = useCallback(
    (entryId: string, method: 'gps' | 'manual' | 'sim') => {
      const nowIso = new Date().toISOString()
      setState((prev) => ({
        ...prev,
        runStops: prev.runStops.map((e) =>
          e.entryId === entryId && !e.departedAt ? { ...e, departedAt: nowIso, departureMethod: method } : e,
        ),
      }))
      const entry = state.runStops.find((e) => e.entryId === entryId)
      const stopName = entry ? (stopsById.get(entry.stopId)?.name ?? entry.stopId) : 'Stop'
      if (method === 'gps' || method === 'sim') {
        pushToast(`Auto-Departed: ${stopName}`)
        if (state.settings.soundAlerts) playChime('arrival')
      }
    },
    [pushToast, state.runStops, state.settings.soundAlerts, stopsById],
  )

  // Live GPS watcher + Geofence Auto-Arrival / Auto-Departure
  useEffect(() => {
    if (!state.settings.gpsTrackingEnabled) return
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsError('Geolocation not supported on this device.')
      return
    }
    setGpsError(null)
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const next: GpsPosition = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speedKmh: pos.coords.speed !== null && Number.isFinite(pos.coords.speed) ? pos.coords.speed * 3.6 : null,
          timestamp: pos.timestamp,
          heading: pos.coords.heading !== null && Number.isFinite(pos.coords.heading) ? pos.coords.heading : null,
        }
        setGpsPos(next)
        setGpsError(null)
      },
      (err) => {
        setGpsError(err.message || 'GPS unavailable')
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
    )
    return () => navigator.geolocation.clearWatch(watchId)
  }, [state.settings.gpsTrackingEnabled])

  // Evaluate geofences whenever GPS position updates
  useEffect(() => {
    if (!gpsPos || !state.settings.gpsTrackingEnabled) return
    const activeCandidates = state.runStops.filter((e) => !e.departedAt).slice(0, 2)
    for (const entry of activeCandidates) {
      const stop = stopsById.get(entry.stopId)
      if (!stop) continue
      const coords = getEffectiveCoords(stop, state.flaggedLocations[stop.id])
      const distM = haversineMeters(gpsPos.lat, gpsPos.lng, coords.lat, coords.lng)
      const radiusM = state.stopOverrides[stop.id]?.geofenceRadiusM ?? state.settings.defaultGeofenceRadiusM

      // Auto-arrive on entering geofence
      if (!entry.arrivedAt && distM <= radiusM) {
        markArrived(entry.entryId, 'gps')
      }
      // Auto-depart on leaving geofence (with hysteresis buffer)
      else if (entry.arrivedAt && !entry.departedAt) {
        const departThreshold = entry.finishedAt ? radiusM + 40 : radiusM + 100
        if (distM > departThreshold) {
          markDeparted(entry.entryId, 'gps')
        }
      }
    }
  }, [
    gpsPos,
    state.settings.gpsTrackingEnabled,
    state.settings.defaultGeofenceRadiusM,
    state.runStops,
    state.flaggedLocations,
    state.stopOverrides,
    stopsById,
    markArrived,
    markDeparted,
  ])

  const addStopToRun = useCallback(
    (stopId: string) => {
      setState((prev) => {
        const seq = prev.runStops.length + 1
        const stop = stopsById.get(stopId)
        const entry: RunStopEntry = {
          entryId: uid('run'),
          stopId,
          sequence: seq,
          arrivedAt: null,
          arrivalMethod: null,
          startedAt: null,
          finishedAt: null,
          departedAt: null,
          departureMethod: null,
          chepOff: 0,
          chepOn: 0,
          chepDocketRef: '',
          chepSignOff: '',
          chepNotes: '',
          kegsDelivered: 0,
          kegsEmptyPickup: 0,
          kegCustomer: stop?.kegCustomer ?? '',
          notes: '',
        }
        return { ...prev, runStops: [...prev.runStops, entry] }
      })
      const name = stopsById.get(stopId)?.name ?? stopId
      pushToast(`Added to run: ${name}`)
    },
    [pushToast, stopsById],
  )

  const removeStopFromRun = useCallback((entryId: string) => {
    setState((prev) => {
      const next = prev.runStops
        .filter((e) => e.entryId !== entryId)
        .map((e, i) => ({ ...e, sequence: i + 1 }))
      return { ...prev, runStops: next }
    })
  }, [])

  const moveRunStop = useCallback((entryId: string, dir: -1 | 1) => {
    setState((prev) => {
      const idx = prev.runStops.findIndex((e) => e.entryId === entryId)
      const target = idx + dir
      if (idx < 0 || target < 0 || target >= prev.runStops.length) return prev
      const arr = [...prev.runStops]
      const [item] = arr.splice(idx, 1)
      arr.splice(target, 0, item)
      return { ...prev, runStops: arr.map((e, i) => ({ ...e, sequence: i + 1 })) }
    })
  }, [])

  const clearRun = useCallback(() => {
    setState((prev) => ({ ...prev, runStops: [] }))
  }, [])

  const updateRunEntry = useCallback((entryId: string, patch: Partial<RunStopEntry>) => {
    setState((prev) => ({
      ...prev,
      runStops: prev.runStops.map((e) => (e.entryId === entryId ? { ...e, ...patch } : e)),
    }))
  }, [])

  const completeAndArchiveRun = useCallback(() => {
    setState((prev) => ({
      ...prev,
      completedHistory: [...prev.runStops, ...prev.completedHistory].slice(0, 500),
      runStops: [],
    }))
    pushToast('Run archived to history.')
  }, [pushToast])

  const flagStopLocation = useCallback(
    (stop: StopRecord, coords: { lat: number; lng: number; accuracyM: number | null }, note: string) => {
      const rec: FlaggedLocation = {
        stopId: stop.id,
        stopName: stop.name,
        lat: coords.lat,
        lng: coords.lng,
        accuracyM: coords.accuracyM,
        note: note.trim(),
        flaggedAt: new Date().toISOString(),
      }
      setState((prev) => ({
        ...prev,
        flaggedLocations: { ...prev.flaggedLocations, [stop.id]: rec },
      }))
      pushToast(`Flagged dock location for ${stop.name}`)
    },
    [pushToast],
  )

  const removeFlaggedLocation = useCallback((stopId: string) => {
    setState((prev) => {
      const next = { ...prev.flaggedLocations }
      delete next[stopId]
      return { ...prev, flaggedLocations: next }
    })
  }, [])

  const updateStopOverride = useCallback((stopId: string, patch: Partial<StopOverride>) => {
    setState((prev) => ({
      ...prev,
      stopOverrides: {
        ...prev.stopOverrides,
        [stopId]: { ...(prev.stopOverrides[stopId] ?? { stopId }), ...patch, stopId },
      },
    }))
  }, [])

  const importCustomStops = useCallback(
    (stops: StopRecord[], replace: boolean) => {
      setState((prev) => ({
        ...prev,
        customStops: replace ? stops : [...prev.customStops, ...stops],
      }))
      pushToast(`Loaded ${stops.length} stops into master list.`)
    },
    [pushToast],
  )


  const runShiftAction = useCallback(
    (action: (s: PersistedState, now: number) => PersistedState, message: string): boolean => {
      try {
        const now = Date.now()
        const prev = stateRef.current
        const next = action(prev, now)
        if (next === prev) return false
        setState(next)
        setNowMs(now)
        pushToast(message)
        return true
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not update shift.')
        return false
      }
    },
    [pushToast, setState],
  )

  const startShift = useCallback((customStartMs?: number) => runShiftAction((s, now) => beginShift(s, now, customStartMs), 'Shift started.'), [runShiftAction])
  const changeShiftStart = useCallback((startMs: number) => runShiftAction((s, now) => editShiftStart(s, startMs, now), 'Shift start time updated.'), [runShiftAction])
  const endShift = useCallback(() => { runShiftAction(finishShift, 'Shift ended.') }, [runShiftAction])
  const startBreak = useCallback((note = '') => { runShiftAction((s, now) => beginBreak(s, note, now), 'Break started — rest timer running.') }, [runShiftAction])
  const endBreak = useCallback(() => { runShiftAction(finishBreak, 'Break ended and logged — back on duty.') }, [runShiftAction])

  const deleteBreak = useCallback((id: string) => {
    setState((prev) => ({ ...prev, breaks: prev.breaks.filter((b) => b.id !== id) }))
  }, [])

  const updateShift = useCallback((patch: Partial<ShiftInfo>) => {
    setState((prev) => ({ ...prev, shift: { ...prev.shift, ...patch } }))
  }, [])

  const togglePreStart = useCallback((key: keyof PreStartChecks) => {
    setState((prev) => ({
      ...prev,
      shift: {
        ...prev.shift,
        preStart: { ...prev.shift.preStart, [key]: !prev.shift.preStart[key] },
      },
    }))
  }, [])

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }))
  }, [])

  const replaceState = useCallback((next: PersistedState) => {
    setState(next)
    pushToast('Backup restored.')
  }, [pushToast])

  const resetAllData = useCallback(() => {
    const fresh = createDefaultState()
    fresh.shift.date = brisbaneTodayISO()
    setState(fresh)
    pushToast('App data reset.')
  }, [pushToast])

  const value: AppContextValue = {
    state,
    dataset,
    allStops,
    stopsById,
    nowMs,
    gpsPos,
    gpsError,
    fatigue,
    toasts,
    dismissToast,
    pushToast,
    addStopToRun,
    removeStopFromRun,
    moveRunStop,
    clearRun,
    updateRunEntry,
    markArrived,
    markStarted,
    markFinished,
    markDeparted,
    completeAndArchiveRun,
    flagStopLocation,
    removeFlaggedLocation,
    updateStopOverride,
    importCustomStops,
    startShift,
    changeShiftStart,
    endShift,
    startBreak,
    endBreak,
    deleteBreak,
    updateShift,
    togglePreStart,
    updateSettings,
    replaceState,
    resetAllData,
  }

  useEffect(() => {
    if (storageError) pushToast('Could not save on this device. Export a backup from Summary.')
  }, [storageError, pushToast])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}
