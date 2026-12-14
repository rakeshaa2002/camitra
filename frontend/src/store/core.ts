// Minimal transactional store. Works in the browser (localStorage + cross-tab sync) and in Node tests.
// transact() is atomic: on any error the state is restored from a snapshot, so a failed posting can
// never leave partial changes (blueprint §18 "atomic commit").
import type { Db } from '../types.ts'

type Options = { initial?: any; storage?: Pick<Storage, 'getItem' | 'setItem'> | null; key?: string | null }
export function createStore({ initial, storage = null, key = 'caos.db' }: Options = {}) {
  let state: Db = initial
  let current = key
  let rev = 0
  let after: ((before: Db) => void) | null = null
  const listeners = new Set<() => void>()
  const notify = () => { rev++; for (const l of listeners) l() }
  const persist = () => {
    if (!storage || !current) return
    try { storage.setItem(current, JSON.stringify(state)) } catch (e) { console.warn('[store] could not persist', e?.message) }
  }
  return {
    get: () => state,
    rev: () => rev,
    subscribe(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn) },
    transact<R>(fn: (d: Db) => R): R {
      const snapshot = structuredClone(state)
      try {
        const res = fn(state)
        state.meta.updatedAt = Date.now()
        after?.(snapshot)
        persist(); notify()
        return res
      } catch (e) { state = snapshot; throw e }
    },
    replace(next: Db, { save = true } = {}) { state = next; if (save) persist(); notify() },
    adoptExternal(next: Db) { state = next; notify() },
    // Changes to another database: `nextKey` is where it is saved, or null to keep it in memory only.
    open(nextKey: string | null, next: Db) { current = nextKey; state = next; persist(); notify() },
    key: () => current,
    onTransact(fn: (before: Db) => void) { after = fn }, // called with the data as it was before each change
  }
}

export function loadPersisted(storage: Storage | null, key: string, minVersion: number): Db | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const db = JSON.parse(raw)
    if (!db?.meta || db.meta.version !== minVersion) return null
    return db
  } catch { return null }
}
