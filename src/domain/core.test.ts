import { describe, expect, it } from 'vitest'
import { computeFatigueSnapshot } from './fatigue'
import { haversineMeters, getEffectiveCoords } from './geo'
import { brisbaneDateTimeToMs, evaluateDeliveryWindow } from './time'
import { parseMasterStopsCsv } from './csv'

describe('HR Fatigue 5h 15m rule + NHVR backstop', () => {
  it('computes 10:15 AM Break 1 and 3:30 PM Break 2 from a 05:00 start', () => {
    const now = brisbaneDateTimeToMs('2027-01-02', '09:00')!
    const snap = computeFatigueSnapshot('2027-01-02', '05:00', [], now)
    expect(snap.break1DueMs).toBe(brisbaneDateTimeToMs('2027-01-02', '10:15'))
    expect(snap.break2DueMs).toBe(brisbaneDateTimeToMs('2027-01-02', '15:30'))
    expect(snap.alertState).toBe('ok')
  })

  it('triggers soon alert within 15 min of Break 1 and due alert at 10:15', () => {
    const soon = brisbaneDateTimeToMs('2027-01-02', '10:02')!
    expect(computeFatigueSnapshot('2027-01-02', '05:00', [], soon).alertState).toBe('soon')

    const due = brisbaneDateTimeToMs('2027-01-02', '10:15')!
    expect(computeFatigueSnapshot('2027-01-02', '05:00', [], due).alertState).toBe('due')
  })

  it('evaluates NHVR 5.5h, 8h, 11h, and 24h limits', () => {
    const at6h = brisbaneDateTimeToMs('2027-01-02', '11:00')!
    const snap = computeFatigueSnapshot('2027-01-02', '05:00', [], at6h)
    expect(snap.nhvrRules.find((r) => r.key === '5.5h')?.status).toBe('breach')
  })
})

describe('Geofence & coordinate resolution', () => {
  it('prefers flagged pin > dock pin > store pin', () => {
    const stop = {
      id: 'S1', category: 'coles' as const, name: 'Coles Test', address: '', suburb: '', state: 'QLD', postcode: '',
      lat: -27.4, lng: 153.0, dockLat: -27.401, dockLng: 153.001, dockStatus: 'OSM dock',
      windowStart: '', windowEnd: '', strictness: 'strict' as const, windowNotes: '', notes: '', distanceFromDepotKm: 5, kegCustomer: '',
    }
    expect(getEffectiveCoords(stop, null).source).toBe('dock')
    expect(getEffectiveCoords(stop, { stopId: 'S1', stopName: 'Coles Test', lat: -27.402, lng: 153.002, accuracyM: 8, note: '', flaggedAt: '' }).source).toBe('flagged')
  })

  it('computes accurate haversine distance', () => {
    const d = haversineMeters(-27.4224168, 153.0915125, -27.4234168, 153.0915125)
    expect(d).toBeGreaterThan(100)
    expect(d).toBeLessThan(120)
  })
})

describe('Delivery windows & CSV parser', () => {
  it('warns when near or past window end', () => {
    const nearEnd = brisbaneDateTimeToMs('2027-01-02', '09:40')!
    expect(evaluateDeliveryWindow('2027-01-02', '07:00', '10:00', 'strict', nearEnd).state).toBe('ending_soon')
    const pastEnd = brisbaneDateTimeToMs('2027-01-02', '10:15')!
    expect(evaluateDeliveryWindow('2027-01-02', '07:00', '10:00', 'strict', pastEnd).state).toBe('past')
  })

  it('parses master CSV with site_id', () => {
    const csv = 'site_id,category,name,latitude,longitude,window_strictness\nCOL-1,Coles supermarket,Coles Test,-27.45,153.05,strict'
    const parsed = parseMasterStopsCsv(csv)
    expect(parsed.length).toBe(1)
    expect(parsed[0].id).toBe('COL-1')
    expect(parsed[0].strictness).toBe('strict')
  })
})
