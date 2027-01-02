import { describe, expect, it } from 'vitest'
import {
  bearingDeg,
  bridgeSeverity,
  findNearbyLowBridges,
  stopBridgeWarning,
  stopWarningText,
} from '../bridges/bridgeStore'
import type { BridgeDataset, BridgeHazard } from '../bridges/bridgeStore'

function hz(id: string, lat: number, lng: number, clearanceM: number | null): BridgeHazard {
  return {
    id, lat, lng, clearanceM, clearanceSource: 'OSM maxheight', road: 'Test Rd', overhead: 'rail bridge',
    kind: 'road', sources: 'OpenStreetMap', disagree: false, onRoute: false, nearStop: false, routeCount: 0, notes: '',
  }
}

describe('low bridge severity vs truck height', () => {
  it('flags structures below height + margin as low and tight ones orange', () => {
    expect(bridgeSeverity(3.6, 4.3, 0.1)).toBe('low')
    expect(bridgeSeverity(4.35, 4.3, 0.1)).toBe('low')
    expect(bridgeSeverity(4.5, 4.3, 0.1)).toBe('tight')
    expect(bridgeSeverity(5.0, 4.3, 0.1)).toBe('ok')
    expect(bridgeSeverity(3.9, 3.8, 0.1)).toBe('tight')
    expect(bridgeSeverity(null, 4.3, 0.1)).toBe('unknown')
  })
})

describe('proximity alert', () => {
  const bridge = hz('B1', -27.53683, 152.982163, 3.6)
  it('detects a low bridge ~450 m ahead', () => {
    const lat = bridge.lat - 450 / 111320
    const hits = findNearbyLowBridges([bridge], lat, bridge.lng, 4.3, 0.1, 0, 500)
    expect(hits).toHaveLength(1)
    expect(hits[0].distanceM).toBeGreaterThan(430)
    expect(hits[0].distanceM).toBeLessThan(470)
    expect(hits[0].ahead).toBe(true)
  })
  it('ignores bridges the truck clears and bridges behind', () => {
    const lat = bridge.lat - 450 / 111320
    expect(findNearbyLowBridges([bridge], lat, bridge.lng, 3.4, 0.1, 0, 500)).toHaveLength(0)
    expect(findNearbyLowBridges([bridge], lat, bridge.lng, 4.3, 0.1, 180, 500)).toHaveLength(0)
  })
  it('computes bearings', () => {
    expect(Math.round(bearingDeg(-27.5, 153.0, -27.49, 153.0))).toBe(0)
  })
})

describe('stop warnings', () => {
  const ds: BridgeDataset = {
    version: 't', generatedAt: '', sourceNote: '',
    hazards: [hz('N1', -27.1, 152.95, 3.9), hz('R1', -27.2, 152.96, 2.8)],
    stops: { 'S-1': { near: { id: 'N1', d: 420 } }, 'S-2': { route: { id: 'R1', n: 3 } }, 'S-3': {} },
  }
  it('reports nearby low bridge with distance', () => {
    const w = stopBridgeWarning(ds, 'S-1', 4.3, 0.1)!
    expect(stopWarningText(w)).toBe('⚠ Low bridge nearby: 3.9 m, 420 m away')
  })
  it('reports route low bridge and respects truck height', () => {
    expect(stopWarningText(stopBridgeWarning(ds, 'S-2', 4.3, 0.1)!)).toContain('on route from depot: 2.8 m')
    expect(stopBridgeWarning(ds, 'S-1', 3.5, 0.1)).toBeNull()
    expect(stopBridgeWarning(ds, 'S-3', 4.3, 0.1)).toBeNull()
  })
})
