import type { FleetSnapshot, RegisterStore } from './types'
import { AU_STATES, LICENCE_CLASSES } from './types'
import { vehicleName } from './types'

export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'time' | 'select' | 'checkbox'
export interface Field {
  key: string
  label: string
  type?: FieldType
  required?: boolean
  options?: (string | { value: string; label: string })[] | ((d: FleetSnapshot) => { value: string; label: string }[])
  nullable?: boolean
  step?: string
  hint?: string
}
export interface Definition { singular: string; fields: Field[]; defaults: () => Record<string, unknown> }

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date())
const f = (key: string, label: string, type: FieldType = 'text', extra: Partial<Field> = {}): Field => ({ key, label, type, ...extra })
const sel = (key: string, label: string, options: Field['options'], extra: Partial<Field> = {}): Field => f(key, label, 'select', { options, ...extra })
const req = { required: true }
const opt = { nullable: true }
const notes: Field = f('notes', 'Notes', 'textarea')

const vehicleOptions = (d: FleetSnapshot) => [...d.vehicles].sort((a, b) => a.fleetNo.localeCompare(b.fleetNo, 'en', { numeric: true }))
  .map((v) => ({ value: v.id, label: vehicleName(v) + (v.status !== 'active' ? ` (${v.status.replace('_', ' ')})` : '') }))
const truckOptions = (d: FleetSnapshot) => vehicleOptions({ ...d, vehicles: d.vehicles.filter((v) => v.kind !== 'trailer') })
const trailerOptions = (d: FleetSnapshot) => vehicleOptions({ ...d, vehicles: d.vehicles.filter((v) => v.kind === 'trailer') })
const driverOptions = (d: FleetSnapshot) => [...d.drivers].sort((a, b) => a.name.localeCompare(b.name)).map((v) => ({ value: v.id, label: `${v.name} (${v.licenceClass})` }))

export const DEFINITIONS: Partial<Record<RegisterStore, Definition>> = {
  vehicles: {
    singular: 'vehicle',
    fields: [
      f('fleetNo', 'Fleet number', 'text', req), sel('kind', 'Type', ['rigid', 'prime_mover', 'trailer'], req),
      f('registration', 'Registration', 'text', req), sel('regoState', 'Registration state', [...AU_STATES], req),
      f('make', 'Make'), f('model', 'Model'), f('year', 'Year', 'number', opt), f('vin', 'VIN'), f('body', 'Body type'),
      sel('requiredLicence', 'Required licence', [...LICENCE_CLASSES], req), sel('status', 'Status', ['active', 'off_road', 'retired'], req),
      f('offRoadReason', 'Off-road reason'), f('odometerKm', 'Odometer (km)', 'number', { ...req, step: '1' }),
      f('maxMassKg', 'GVM / trailer ATM (kg)', 'number', opt), f('gcmKg', 'GCM (kg)', 'number', opt),
      f('heightM', 'Height (m)', 'number', { ...opt, step: '0.01' }), f('palletCapacity', 'Pallet capacity', 'number', { ...opt, step: '1' }),
      f('regoExpiry', 'Registration expiry', 'date', opt), f('coiExpiry', 'Certificate of inspection expiry', 'date', opt),
      f('insuranceExpiry', 'Insurance expiry', 'date', opt), f('nextServiceDate', 'Next service date', 'date', opt),
      f('nextServiceKm', 'Next service (km)', 'number', { ...opt, step: '1' }), notes,
    ],
    defaults: () => ({ fleetNo: '', kind: 'rigid', registration: '', regoState: 'QLD', make: '', model: '', year: null, vin: '', body: '', requiredLicence: 'HR', status: 'active', manualOffRoad: false, offRoadReason: '', odometerKm: 0, maxMassKg: null, gcmKg: null, heightM: null, palletCapacity: null, regoExpiry: null, coiExpiry: null, insuranceExpiry: null, nextServiceDate: null, nextServiceKm: null, notes: '' }),
  },
  drivers: {
    singular: 'driver',
    fields: [
      f('name', 'Name', 'text', req), sel('employment', 'Employment', ['permanent', 'casual', 'agency'], req), f('phone', 'Phone'),
      sel('status', 'Availability', ['available', 'leave', 'inactive'], req), sel('licenceClass', 'Licence class', [...LICENCE_CLASSES], req),
      sel('licenceState', 'Licence state', [...AU_STATES], req), f('licenceExpiry', 'Licence expiry', 'date', req), f('licenceConditions', 'Licence conditions'),
      sel('fatiguePlan', 'Fatigue plan', ['standard', 'bfm', 'ach'], req), f('accreditationExpiry', 'Fatigue accreditation expiry', 'date', opt), notes,
    ],
    defaults: () => ({ name: '', employment: 'permanent', phone: '', status: 'available', licenceClass: 'HR', licenceState: 'QLD', licenceExpiry: '', licenceConditions: '', fatiguePlan: 'standard', accreditationExpiry: null, notes: '' }),
  },
  serviceRecords: {
    singular: 'service record',
    fields: [
      sel('vehicleId', 'Vehicle', vehicleOptions, req), sel('type', 'Work type', ['scheduled', 'repair', 'inspection', 'tyres'], req),
      f('date', 'Date', 'date', req), f('odometerKm', 'Odometer (km)', 'number', { ...req, step: '1' }), f('description', 'Work performed', 'textarea', req),
      f('workshop', 'Workshop'), f('partsCost', 'Parts cost ($)', 'number', { ...req, step: '0.01' }), f('labourCost', 'Labour cost ($)', 'number', { ...req, step: '0.01' }),
      f('nextDueDate', 'Next service date', 'date', opt), f('nextDueKm', 'Next service (km)', 'number', { ...opt, step: '1' }),
    ],
    defaults: () => ({ vehicleId: '', type: 'scheduled', date: today(), odometerKm: 0, description: '', workshop: '', partsCost: 0, labourCost: 0, nextDueDate: null, nextDueKm: null, defectId: null }),
  },
  fuelEntries: {
    singular: 'fuel entry',
    fields: [
      sel('vehicleId', 'Truck', truckOptions, req), sel('driverId', 'Driver', driverOptions, opt), f('date', 'Date', 'date', req),
      f('odometerKm', 'Odometer (km)', 'number', { ...req, step: '1' }), sel('fuelType', 'Fuel type', ['diesel', 'adblue'], req),
      f('litres', 'Litres', 'number', { ...req, step: '0.01' }), f('cost', 'Total cost ($)', 'number', { ...req, step: '0.01' }),
      f('fullTank', 'Full tank', 'checkbox', { hint: 'Consumption is measured between full tanks.' }), f('station', 'Station'), notes,
    ],
    defaults: () => ({ vehicleId: '', driverId: null, date: today(), odometerKm: 0, fuelType: 'diesel', litres: 0, cost: 0, fullTank: true, station: '', notes: '' }),
  },
  expenses: {
    singular: 'expense',
    fields: [sel('vehicleId', 'Vehicle', vehicleOptions, opt), f('date', 'Date', 'date', req), sel('category', 'Category', ['registration', 'insurance', 'tolls', 'tyres', 'other'], req), f('amount', 'Amount ($)', 'number', { ...req, step: '0.01' }), f('description', 'Description', 'text', req)],
    defaults: () => ({ vehicleId: null, date: today(), category: 'tolls', amount: 0, description: '' }),
  },
  palletAccounts: {
    singular: 'pallet account',
    fields: [sel('provider', 'Provider', ['CHEP', 'Loscam', 'Plain'], req), f('name', 'Account name', 'text', req), f('accountNumber', 'Account number'), f('openingBalance', 'Opening balance', 'number', { ...req, step: '1' }), f('dailyHireRate', 'Daily hire per pallet ($)', 'number', { ...req, step: '0.001' }), f('lastStatementBalance', 'Latest provider statement balance', 'number', { ...opt, step: '1' }), f('lastStatementDate', 'Statement date', 'date', opt), notes],
    defaults: () => ({ provider: 'CHEP', name: '', accountNumber: '', openingBalance: 0, dailyHireRate: 0, lastStatementBalance: null, lastStatementDate: null, notes: '' }),
  },
  palletMovements: {
    singular: 'pallet movement',
    fields: [
      sel('accountId', 'Pallet account', (d) => d.palletAccounts.map((a) => ({ value: a.id, label: a.name })), req),
      sel('type', 'Movement', [{ value: 'received', label: 'Received onto account (+)' }, { value: 'transferred', label: 'Transferred to customer (−)' }, { value: 'returned', label: 'Returned to pallet provider (−)' }, { value: 'adjustment', label: 'Stock adjustment (+/−)' }], req),
      f('quantity', 'Quantity', 'number', { ...req, step: '1', hint: 'Use a negative number only for an adjustment.' }), f('date', 'Date', 'date', req),
      f('counterparty', 'Counterparty', 'text', req), sel('vehicleId', 'Truck', truckOptions, opt), f('docket', 'Docket reference', 'text', { hint: 'Required when the movement is confirmed.' }),
      f('confirmed', 'Transfer confirmed', 'checkbox', { hint: 'Unconfirmed movements do not change the balance.' }), notes,
    ],
    defaults: () => ({ accountId: '', type: 'transferred', quantity: 1, date: today(), counterparty: '', vehicleId: null, docket: '', confirmed: false, notes: '' }),
  },
  assignments: {
    singular: 'run',
    fields: [
      f('runName', 'Run name', 'text', req), f('region', 'Region'), f('date', 'Date', 'date', req), sel('status', 'Status', ['planned', 'active', 'completed', 'cancelled'], req),
      sel('driverId', 'Driver', driverOptions, req), sel('vehicleId', 'Truck', truckOptions, req), sel('trailerId', 'Trailer', trailerOptions, opt),
      sel('jackId', 'Pallet jack', (d) => d.palletJacks.map((j) => ({ value: j.id, label: j.assetNo })), opt),
      f('startTime', 'Start time', 'time', req), f('endTime', 'Finish time', 'time', req), notes,
    ],
    defaults: () => ({ runName: '', region: '', date: today(), status: 'planned', driverId: '', vehicleId: '', trailerId: null, jackId: null, startTime: '05:00', endTime: '15:30', notes: '' }),
  },
  fatigueEntries: {
    singular: 'work/rest entry',
    fields: [sel('driverId', 'Driver', driverOptions, req), sel('kind', 'Activity', ['work', 'rest', 'stationary_rest'], req), f('start', 'Start (Brisbane time)', 'datetime', req), f('end', 'End (Brisbane time)', 'datetime', { nullable: true, hint: 'Leave blank if still running.' }), notes],
    defaults: () => ({ driverId: '', kind: 'work', start: new Date().toISOString(), end: null, notes: '' }),
  },
  palletJacks: {
    singular: 'pallet jack',
    fields: [f('assetNo', 'Asset number', 'text', req), sel('kind', 'Type', ['electric', 'manual'], req), sel('vehicleId', 'Assigned truck', truckOptions, opt), sel('status', 'Status', ['available', 'fault', 'retired'], req), sel('chargeState', 'Charging state', ['charged', 'charging', 'needs_charge', 'not_applicable'], req), f('nextServiceDate', 'Next service date', 'date', opt), notes],
    defaults: () => ({ assetNo: '', kind: 'electric', vehicleId: null, status: 'available', chargeState: 'charged', chargeUpdatedAt: null, nextServiceDate: null, notes: '' }),
  },
  incidents: {
    singular: 'incident',
    fields: [f('occurredAt', 'Occurred (Brisbane time)', 'datetime', req), sel('type', 'Type', ['collision', 'vehicle_damage', 'stock_damage', 'injury', 'near_miss'], req), sel('vehicleId', 'Vehicle', vehicleOptions, req), sel('driverId', 'Driver', driverOptions, opt), f('location', 'Location', 'text', req), f('description', 'Description', 'textarea', req), sel('status', 'Status', ['open', 'investigating', 'closed'], req), f('cost', 'Cost ($)', 'number', { ...req, step: '0.01' }), f('actions', 'Corrective actions', 'textarea')],
    defaults: () => ({ occurredAt: new Date().toISOString(), type: 'vehicle_damage', vehicleId: '', driverId: null, location: '', description: '', status: 'open', cost: 0, actions: '' }),
  },
  tyres: {
    singular: 'tyre',
    fields: [sel('vehicleId', 'Vehicle', vehicleOptions, req), f('position', 'Position', 'text', req), f('serial', 'Serial number'), f('brand', 'Brand'), f('fittedDate', 'Fitted date', 'date', req), f('treadMm', 'Tread depth (mm)', 'number', { ...req, step: '0.1' }), f('pressureKpa', 'Pressure (kPa)', 'number', opt), f('inspectedDate', 'Last inspected', 'date', req), sel('status', 'Status', ['fitted', 'replaced'], req)],
    defaults: () => ({ vehicleId: '', position: '', serial: '', brand: '', fittedDate: today(), treadMm: 0, pressureKpa: null, inspectedDate: today(), status: 'fitted' }),
  },
}
