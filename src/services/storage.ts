import type { PersistedState, StopsDataset } from '../domain/types'
import { brisbaneTodayISO } from '../domain/time'

export const STORAGE_KEY = 'bevchain_ops_state_v1'

export function createDefaultState(): PersistedState {
  return {
    schemaVersion: 1,
    shift: {
      date: brisbaneTodayISO(),
      shiftStartHHMM: '05:00',
      shiftStartedAt: null,
      vehicleRego: '',
      fleetNumber: '',
      odometerStart: '',
      odometerEnd: '',
      preStart: {
        tyresAndWheels: false,
        lightsAndMirrors: false,
        tailLiftAndCurtains: false,
        loadRestraint: false,
        workDiaryChecked: false,
        fridgeOrChiller: false,
      },
      shiftNotes: '',
    },
    runStops: [],
    completedHistory: [],
    breaks: [],
    flaggedLocations: {},
    stopOverrides: {},
    customStops: [],
    settings: {
      defaultGeofenceRadiusM: 150,
      soundAlerts: true,
      vibrateAlerts: true,
      gpsTrackingEnabled: false,
      simulationMode: false,
      truckHeightM: 4.3,
      bridgeSafetyMarginM: 0.1,
      showBridgeLayer: true,
    },
  }
}

export function loadPersistedState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return createDefaultState()
    const parsed = JSON.parse(raw) as Partial<PersistedState>
    const def = createDefaultState()
    return {
      ...def,
      ...parsed,
      shift: {
        ...def.shift,
        ...(parsed.shift ?? {}),
        preStart: { ...def.shift.preStart, ...(parsed.shift?.preStart ?? {}) },
      },
      settings: { ...def.settings, ...(parsed.settings ?? {}) },
      runStops: Array.isArray(parsed.runStops) ? parsed.runStops : [],
      completedHistory: Array.isArray(parsed.completedHistory) ? parsed.completedHistory : [],
      breaks: Array.isArray(parsed.breaks) ? parsed.breaks : [],
      flaggedLocations: parsed.flaggedLocations ?? {},
      stopOverrides: parsed.stopOverrides ?? {},
      customStops: Array.isArray(parsed.customStops) ? parsed.customStops : [],
    }
  } catch {
    return createDefaultState()
  }
}

export function savePersistedState(state: PersistedState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    return true
  } catch {
    // Storage quota exceeded or disabled.
    return false
  }
}

export async function fetchMasterStops(): Promise<StopsDataset> {
  const url = `${import.meta.env.BASE_URL}data/stops.json`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to load stops.json (${res.status})`)
  return (await res.json()) as StopsDataset
}
