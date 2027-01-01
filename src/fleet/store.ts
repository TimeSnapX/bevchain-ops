import { useSyncExternalStore } from 'react'
import { idbGet, idbSet } from '../services/idb'
import type { BaseEntity, FleetRoot, FleetSnapshot, RegisterStore, Workspace } from './types'
import { baseEntity, emptyFleet } from './types'
import { createDemoFleet } from './seed'

const KEY = 'fleet-manager-v1'

let root: FleetRoot | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const EMPTY_ROOT: FleetRoot = { version: 1, workspace: 'operational', demo: emptyFleet(), operational: emptyFleet() }

function normalise(s: Partial<FleetSnapshot> | undefined): FleetSnapshot {
  return { ...emptyFleet(), ...(s ?? {}) }
}

export function loadFleet(): Promise<void> {
  if (root) return Promise.resolve()
  if (!loading) {
    loading = idbGet<FleetRoot>(KEY).then(async (saved) => {
      if (saved && saved.demo && saved.operational) {
        root = { version: 1, workspace: saved.workspace === 'demo' ? 'demo' : 'operational', demo: normalise(saved.demo), operational: normalise(saved.operational) }
      } else {
        // First run: operational workspace starts with the CHEP/Loscam/Plain accounts and no vehicles.
        const op = emptyFleet()
        for (const [provider, name] of [['CHEP', 'CHEP account'], ['Loscam', 'Loscam account'], ['Plain', 'Plain pallets']] as const) {
          op.palletAccounts.push({ ...baseEntity(`acct-${provider.toLowerCase()}`, false), provider, name, accountNumber: '', openingBalance: 0, dailyHireRate: 0, lastStatementBalance: null, lastStatementDate: null, notes: '' })
        }
        root = { version: 1, workspace: 'operational', demo: createDemoFleet(), operational: op }
        await idbSet(KEY, root)
      }
      emit()
    })
  }
  return loading
}

function emit() {
  listeners.forEach((l) => l())
}

async function persist() {
  if (root) await idbSet(KEY, root)
}

export function getFleetRoot(): FleetRoot {
  return root ?? EMPTY_ROOT
}

export function useFleetRoot(): FleetRoot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      void loadFleet()
      return () => {
        listeners.delete(cb)
      }
    },
    getFleetRoot,
  )
}

export function currentFleet(r: FleetRoot = getFleetRoot()): FleetSnapshot {
  return r.workspace === 'demo' ? r.demo : r.operational
}

export async function updateFleet(fn: (s: FleetSnapshot) => FleetSnapshot): Promise<void> {
  await loadFleet()
  if (!root) return
  const ws = root.workspace
  root = { ...root, [ws]: fn(ws === 'demo' ? root.demo : root.operational) }
  await persist()
  emit()
}

export async function setWorkspace(ws: Workspace): Promise<void> {
  await loadFleet()
  if (!root) return
  root = { ...root, workspace: ws }
  await persist()
  emit()
}

export async function resetDemoFleet(): Promise<void> {
  await loadFleet()
  if (!root) return
  root = { ...root, demo: createDemoFleet() }
  await persist()
  emit()
}

export async function replaceFleetRoot(next: FleetRoot): Promise<void> {
  root = { version: 1, workspace: next.workspace === 'demo' ? 'demo' : 'operational', demo: normalise(next.demo), operational: normalise(next.operational) }
  await persist()
  emit()
}

export function newRecord<T extends object>(draft: T, demo: boolean, prefix: string): T & BaseEntity {
  return { ...draft, ...baseEntity(`${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, demo) }
}

export async function upsertRecord(store: RegisterStore, record: Record<string, unknown> & { id?: string }): Promise<string> {
  let id = record.id ?? ''
  await updateFleet((s) => {
    const list = s[store] as unknown as (Record<string, unknown> & BaseEntity)[]
    if (id && list.some((r) => r.id === id)) {
      return { ...s, [store]: list.map((r) => (r.id === id ? { ...r, ...record, updatedAt: new Date().toISOString(), version: r.version + 1 } : r)) }
    }
    const created = newRecord(record, s === getFleetRoot().demo, store)
    id = created.id
    return { ...s, [store]: [...list, created] }
  })
  return id
}

export async function deleteRecord(store: RegisterStore, id: string): Promise<void> {
  await updateFleet((s) => ({ ...s, [store]: (s[store] as { id: string }[]).filter((r) => r.id !== id) }))
}

/** Import a Fleet Manager backup ({app:'fleet-manager', data:{...}}) into the current workspace. */
export function parseFleetManagerBackup(text: string): Partial<FleetSnapshot> {
  const p = JSON.parse(text) as Record<string, unknown>
  if (p && p.app === 'fleet-manager' && p.data && typeof p.data === 'object') return p.data as Partial<FleetSnapshot>
  if (p && Array.isArray((p as { vehicles?: unknown }).vehicles)) return p as Partial<FleetSnapshot>
  throw new Error('Not a Fleet Manager backup.')
}
