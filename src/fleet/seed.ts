import type { FleetSnapshot, Job, JobStatus, LicenceClass, Vehicle } from './types'
import { baseEntity, emptyFleet, uid } from './types'
import { addDays } from './logic'
import { brisbaneTodayISO } from '../domain/time'

const HOUR = 3_600_000

/** Fictional demo fleet (same idea as Fleet Manager's demo workspace). No real people or registrations. */
export function createDemoFleet(now = Date.now()): FleetSnapshot {
  const d = emptyFleet()
  const t = brisbaneTodayISO(new Date(now))
  const iso = (ms: number) => new Date(ms).toISOString()
  const models: [Vehicle['kind'], string, string][] = [
    ['rigid', 'Isuzu', 'FVR 165-300'], ['rigid', 'Hino', 'FG 1628'], ['prime_mover', 'Kenworth', 'K200'],
    ['rigid', 'Isuzu', 'FYH 300-350'], ['rigid', 'Hino', 'FM 2628'], ['prime_mover', 'Volvo', 'FH16'],
    ['rigid', 'Isuzu', 'FRR 110-240'], ['rigid', 'Hino', 'FG 1628'],
  ]
  models.forEach(([kind, make, model], i) => {
    const odo = 68000 + i * 13750
    let nextServiceDate = addDays(t, 35 + i * 5)
    let nextServiceKm = odo + 3500 + i * 450
    if (i === 1) nextServiceDate = addDays(t, -4)
    if (i === 3) nextServiceKm = odo - 650
    if (i === 6) nextServiceDate = addDays(t, 6)
    const off = i === 7
    d.vehicles.push({
      ...baseEntity(`demo-truck-${i + 1}`, true),
      fleetNo: `T${String(i + 1).padStart(2, '0')}`, kind, registration: `DEMO${101 + i}`, regoState: 'QLD', make, model,
      year: 2017 + (i % 8), vin: '', body: kind === 'prime_mover' ? 'Prime mover' : 'Curtainsider',
      requiredLicence: kind === 'prime_mover' ? 'HC' : 'HR', status: off ? 'off_road' : 'active', manualOffRoad: false,
      offRoadReason: off ? 'Air leak on rear brake line' : '', odometerKm: odo, maxMassKg: kind === 'prime_mover' ? 23000 : 26000,
      gcmKg: kind === 'prime_mover' ? 60000 : 35000, heightM: 4.1, palletCapacity: kind === 'prime_mover' ? 0 : 16,
      regoExpiry: addDays(t, i === 0 ? 12 : 60 + i * 13), coiExpiry: addDays(t, i === 5 ? 23 : 80 + i * 11),
      insuranceExpiry: addDays(t, 150), nextServiceDate, nextServiceKm, notes: 'Demo vehicle — fictional.',
    })
  })
  for (let i = 0; i < 3; i++) {
    d.vehicles.push({
      ...baseEntity(`demo-trailer-${i + 1}`, true), fleetNo: `TR0${i + 1}`, kind: 'trailer', registration: `DEMOTR${i + 1}`,
      regoState: 'QLD', make: 'Vawdrey', model: 'Curtainsider', year: 2019, vin: '', body: 'Curtainsider', requiredLicence: 'HC',
      status: 'active', manualOffRoad: false, offRoadReason: '', odometerKm: 0, maxMassKg: i === 2 ? 12000 : 8000, gcmKg: null,
      heightM: 4.3, palletCapacity: 22, regoExpiry: addDays(t, 90 + i * 20), coiExpiry: addDays(t, 120), insuranceExpiry: addDays(t, 200),
      nextServiceDate: addDays(t, 40 + i * 10), nextServiceKm: null, notes: 'Demo trailer — fictional.',
    })
  }
  const drivers: [string, LicenceClass, number, 'permanent' | 'casual' | 'agency'][] = [
    ['Demo Driver A', 'HR', 200, 'permanent'], ['Demo Driver B', 'HR', 18, 'casual'], ['Demo Driver C', 'HC', 400, 'permanent'],
    ['Demo Driver D', 'MC', 25, 'agency'], ['Demo Driver E', 'MR', 300, 'casual'], ['Demo Driver F', 'HR', 150, 'permanent'],
  ]
  drivers.forEach(([name, lic, exp, emp], i) => {
    d.drivers.push({
      ...baseEntity(`demo-driver-${i + 1}`, true), name, employment: emp, phone: '', licenceClass: lic, licenceState: 'QLD',
      licenceExpiry: addDays(t, exp), licenceConditions: '', fatiguePlan: 'standard', accreditationExpiry: null,
      status: i === 5 ? 'leave' : 'available', notes: 'Demo driver — fictional person.',
    })
    // Work/rest history: start work early this morning
    const start = now - (5 + i) * HOUR
    d.fatigueEntries.push({ ...baseEntity(`demo-fat-${i + 1}a`, true), driverId: `demo-driver-${i + 1}`, kind: 'work', start: iso(start), end: iso(start + 5.25 * HOUR), notes: '' })
    if (i !== 2) d.fatigueEntries.push({ ...baseEntity(`demo-fat-${i + 1}b`, true), driverId: `demo-driver-${i + 1}`, kind: 'rest', start: iso(start + 5.25 * HOUR), end: iso(start + 5.75 * HOUR), notes: '' })
    d.fatigueEntries.push({ ...baseEntity(`demo-fat-${i + 1}c`, true), driverId: `demo-driver-${i + 1}`, kind: 'work', start: iso(start + (i !== 2 ? 5.75 : 5.25) * HOUR), end: null, notes: '' })
  })

  d.defects.push({
    ...baseEntity('demo-defect-1', true), vehicleId: 'demo-truck-8', driverId: 'demo-driver-2', preStartId: null,
    category: 'Brakes, air pressure and air lines', severity: 'major', description: 'Air leak on rear brake line', reportedAt: iso(now - 20 * HOUR),
    status: 'open', repairNotes: '', repairedBy: '', repairedAt: null, signedOffBy: '', signedOffAt: null, signoffNotes: '', cost: 0,
    history: [{ at: iso(now - 20 * HOUR), status: 'open', by: 'Demo Driver B', note: 'Raised from pre-start check' }],
  })
  d.defects.push({
    ...baseEntity('demo-defect-2', true), vehicleId: 'demo-truck-2', driverId: 'demo-driver-1', preStartId: null,
    category: 'Lights, indicators and reflectors', severity: 'minor', description: 'Left rear marker light out', reportedAt: iso(now - 50 * HOUR),
    status: 'in_repair', repairNotes: '', repairedBy: '', repairedAt: null, signedOffBy: '', signedOffAt: null, signoffNotes: '', cost: 0,
    history: [
      { at: iso(now - 50 * HOUR), status: 'open', by: 'Demo Driver A', note: 'Defect reported' },
      { at: iso(now - 30 * HOUR), status: 'in_repair', by: 'Demo workshop', note: '' },
    ],
  })
  d.preStartChecks.push({
    ...baseEntity('demo-check-1', true), vehicleId: 'demo-truck-8', trailerId: null, driverId: 'demo-driver-2', checkedAt: iso(now - 20 * HOUR),
    odometerKm: 164250, result: 'fail', notes: '',
    items: [{ key: 'brakes', label: 'Brakes, air pressure and air lines', result: 'fail' }, { key: 'tyres', label: 'Tyres, wheels and wheel nuts', result: 'pass' }],
  })

  for (let i = 0; i < 6; i++) {
    const vid = `demo-truck-${i + 1}`
    const v = d.vehicles[i]
    d.fuelEntries.push({ ...baseEntity(`demo-fuel-${i}a`, true), vehicleId: vid, driverId: `demo-driver-${(i % 6) + 1}`, date: addDays(t, -12), odometerKm: v.odometerKm - 1400, fuelType: 'diesel', litres: 310, cost: 560, fullTank: true, station: 'Demo fuel stop', notes: '' })
    d.fuelEntries.push({ ...baseEntity(`demo-fuel-${i}b`, true), vehicleId: vid, driverId: `demo-driver-${(i % 6) + 1}`, date: addDays(t, -5), odometerKm: v.odometerKm - 500, fuelType: 'diesel', litres: 290 + i * 8, cost: 530 + i * 12, fullTank: true, station: 'Demo fuel stop', notes: '' })
    d.serviceRecords.push({ ...baseEntity(`demo-svc-${i}`, true), vehicleId: vid, type: 'scheduled', date: addDays(t, -60 - i * 7), odometerKm: v.odometerKm - 9000, description: 'Scheduled service — oils, filters, brake inspection', workshop: 'Demo workshop', partsCost: 420, labourCost: 680, nextDueDate: v.nextServiceDate, nextDueKm: v.nextServiceKm, defectId: null })
  }
  d.expenses.push({ ...baseEntity('demo-exp-1', true), vehicleId: 'demo-truck-1', date: addDays(t, -3), category: 'tolls', amount: 38.5, description: 'Airport Link tolls' })
  d.expenses.push({ ...baseEntity('demo-exp-2', true), vehicleId: null, date: addDays(t, -9), category: 'tyres', amount: 1450, description: 'Steer tyres x2' })

  d.palletAccounts.push(
    { ...baseEntity('demo-pal-chep', true), provider: 'CHEP', name: 'Eagle Farm CHEP account', accountNumber: 'DEMO-CHEP-01', openingBalance: 320, dailyHireRate: 0.08, lastStatementBalance: 318, lastStatementDate: addDays(t, -6), notes: '' },
    { ...baseEntity('demo-pal-loscam', true), provider: 'Loscam', name: 'Eagle Farm Loscam account', accountNumber: 'DEMO-LOS-01', openingBalance: 145, dailyHireRate: 0.07, lastStatementBalance: null, lastStatementDate: null, notes: '' },
    { ...baseEntity('demo-pal-plain', true), provider: 'Plain', name: 'Depot plain pallets', accountNumber: '', openingBalance: 60, dailyHireRate: 0, lastStatementBalance: null, lastStatementDate: null, notes: '' },
  )
  d.palletMovements.push(
    { ...baseEntity('demo-pm-1', true), accountId: 'demo-pal-chep', date: addDays(t, -2), type: 'transferred', quantity: 24, counterparty: 'Demo customer', vehicleId: 'demo-truck-1', docket: 'CHEP-10021', confirmed: true, notes: '' },
    { ...baseEntity('demo-pm-2', true), accountId: 'demo-pal-chep', date: addDays(t, -1), type: 'received', quantity: 18, counterparty: 'Demo customer', vehicleId: 'demo-truck-2', docket: '', confirmed: false, notes: 'Awaiting docket' },
    { ...baseEntity('demo-pm-3', true), accountId: 'demo-pal-loscam', date: addDays(t, -4), type: 'returned', quantity: 30, counterparty: 'Loscam depot', vehicleId: 'demo-truck-3', docket: 'LOS-5521', confirmed: true, notes: '' },
  )

  const regions = ['Northside', 'Southside', 'Ipswich', 'Bayside', 'Metro kegs']
  regions.forEach((region, i) => {
    d.assignments.push({
      ...baseEntity(`demo-run-${i + 1}`, true), date: t, runName: `Run ${String(i + 1).padStart(2, '0')} – ${region}`, region,
      driverId: `demo-driver-${i + 1}`, vehicleId: `demo-truck-${i + 1}`, trailerId: i === 2 ? 'demo-trailer-1' : null,
      jackId: i < 3 ? `demo-jack-${i + 1}` : null, startTime: '05:00', endTime: '15:30', status: i < 3 ? 'active' : 'planned', notes: '',
    })
  })

  for (let i = 0; i < 5; i++) {
    d.palletJacks.push({
      ...baseEntity(`demo-jack-${i + 1}`, true), assetNo: `PJ0${i + 1}`, kind: i < 4 ? 'electric' : 'manual',
      vehicleId: i < 3 ? `demo-truck-${i + 1}` : null, status: i === 3 ? 'fault' : 'available',
      chargeState: i === 4 ? 'not_applicable' : i === 1 ? 'needs_charge' : i === 2 ? 'charging' : 'charged',
      chargeUpdatedAt: iso(now - 10 * HOUR), nextServiceDate: addDays(t, i === 0 ? 14 : 80), notes: '',
    })
  }
  d.incidents.push({
    ...baseEntity('demo-inc-1', true), occurredAt: iso(now - 6 * 24 * HOUR), vehicleId: 'demo-truck-4', driverId: 'demo-driver-4',
    type: 'vehicle_damage', location: 'Demo shopping centre dock', description: 'Curtain rail scraped reversing onto dock', status: 'investigating', cost: 350, actions: 'Dock approach photos added to driver briefing.',
  })
  d.tyres.push(
    { ...baseEntity('demo-tyre-1', true), vehicleId: 'demo-truck-1', position: 'Steer left', serial: 'DT-001', brand: 'Demo', fittedDate: addDays(t, -200), treadMm: 8.5, pressureKpa: 830, inspectedDate: addDays(t, -10), status: 'fitted' },
    { ...baseEntity('demo-tyre-2', true), vehicleId: 'demo-truck-5', position: 'Drive right outer', serial: 'DT-002', brand: 'Demo', fittedDate: addDays(t, -400), treadMm: 1.3, pressureKpa: 800, inspectedDate: addDays(t, -3), status: 'fitted' },
  )

  const jobSeed: [string, JobStatus, number][] = [
    ['Demo job – Northside', 'en_route', 1], ['Demo job – Southside', 'arrived', 2], ['Demo job – Ipswich', 'assigned', 3],
    ['Demo job – Bayside', 'in_progress', 4], ['Demo job – Metro kegs', 'complete', 5],
  ]
  jobSeed.forEach(([customer, status, n], i) => {
    const created = iso(now - (6 - i) * HOUR)
    const job: Job = {
      id: uid('demo-job'), reference: `JOB-${String(n).padStart(3, '0')}`, customer, address: 'Demo destination', stopId: null,
      destination: { lat: -27.42 + i * 0.02, lng: 153.05 + i * 0.015 }, vehicleId: `demo-truck-${n}`, driverId: `demo-driver-${n}`,
      assignmentId: `demo-run-${Math.min(n, 5)}`, pallets: 6 + i * 2, deliveryWindow: '', status, version: 1, createdAt: created,
      history: [{ id: uid('jt'), from: null, to: 'assigned', at: created, location: null, locationSource: 'simulator', actor: 'Dispatch', note: '' }],
    }
    if (status !== 'assigned') job.history.push({ id: uid('jt'), from: 'assigned', to: status, at: iso(now - (3 - i * 0.3) * HOUR), location: null, locationSource: 'simulator', actor: 'Demo driver', note: '' })
    d.jobs.push(job)
  })
  return d
}
