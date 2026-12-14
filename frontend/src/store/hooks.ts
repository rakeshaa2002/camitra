import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { store, api, onServer, rehearse, remote } from './index.ts'
import { server, SERVER, withChanges } from '../lib/server.ts'
import { useServerSession } from './serverSession.ts'
import { bindActor } from './api/index.ts'
import { todayIso } from '../lib/dates.ts'
import type { BoundApi, Db } from '../types.ts'

// The store changes its state in place, so `db` is a fresh top-level view for every revision: useMemo(…, [db])
// then recalculates after each change. Keyed on the source too, because a failed transaction swaps the state
// back without a new revision. Never write to this view; change data through the API.
let view: { rev: number; source: Db | null; db: Db | null } = { rev: -1, source: null, db: null }
function currentView(rev: number): Db {
  const source = store.get()
  if (view.rev !== rev || view.source !== source) view = { rev, source, db: { ...source } }
  return view.db
}
// Re-render on any store change.
export function useDb() {
  const rev = useSyncExternalStore(store.subscribe, store.rev)
  return { db: currentView(rev), rev }
}
export const useToday = () => todayIso()

const SESSION_KEY = 'caos.session'
const readSession = () => { try { return sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) } catch { return null } }
export const SessionCtx = createContext<any>(null)
function useDemoSession() {
  const [userId, setUserId] = useState(readSession)
  const signIn = useCallback((id) => { try { sessionStorage.setItem(SESSION_KEY, id); localStorage.setItem(SESSION_KEY, id) } catch { /* ignore */ } setUserId(id) }, [])
  const signOut = useCallback(() => { try { sessionStorage.removeItem(SESSION_KEY); localStorage.removeItem(SESSION_KEY) } catch { /* ignore */ } setUserId(null) }, [])
  return { userId, signIn, signOut, ready: true }
}
export const useSessionState = SERVER ? useServerSession : useDemoSession
export function useSession() {
  const s = useContext(SessionCtx)
  const { db } = useDb()
  const user = db.users.find((u) => u.id === s.userId && u.active !== false) || null
  return { ...s, user }
}
export function useApi() {
  const { userId } = useContext(SessionCtx)
  return useMemo(() => bindActor(api, userId), [userId])
}
export { api, store }

// Toasts
export const ToastCtx = createContext<(message: string, tone?: string) => void>(() => {})
export const useToast = () => useContext(ToastCtx)
// Run an API call; show success or the ApiError message.
export function useRun() {
  const toast = useToast()
  return useCallback(<R>(fn: () => R, ok?: string | ((result: R) => string)): any => {
    try {
      const res: any = fn()
      if (res?.needsConfirm) return res
      if (ok) toast(typeof ok === 'function' ? ok(res) : ok, 'ok')
      return res
    } catch (e) {
      toast(e.message || 'Something went wrong', e.code === 'FORBIDDEN' || e.code === 'MAKER_CHECKER' ? 'warn' : 'bad')
      return undefined
    }
  }, [toast])
}

// With the backend: how many changes are not saved yet, and whether the server can be reached.
const ALONE = { pending: 0, offline: false }
export const useSaving = () => useSyncExternalStore(remote?.subscribe || (() => () => {}), remote?.status || (() => ALONE))
// Shows changes the server refused. It took them back, so the screen already shows the real data again.
export function useRefusals() {
  const toast = useToast()
  useEffect(() => { onServer.refused = (message) => toast(`Not saved: ${message}`, 'bad') }, [toast])
}

// A change to a staff account. In the demo it is only `local(api)`. With the backend the app's own rules are checked
// first; then the server changes the account (`ask(server)`) and the firm's data together. Resolves to undefined when refused.
export function useStaffChange() {
  const run = useRun(); const toast = useToast(); const bound = useApi()
  const { userId, refresh } = useContext(SessionCtx)
  return useCallback(async (local: (api: BoundApi) => any, ask: (s: typeof server) => Promise<any>, ok: string | ((result: any, reply?: any) => string)): Promise<{ result: any; reply?: any } | undefined> => {
    if (!SERVER) return { result: run(() => local(bound), ok) }
    try {
      const { result, ops } = rehearse(userId, local)
      const reply = await withChanges(ops, () => ask(server))
      await refresh()
      const msg = typeof ok === 'function' ? ok(result, reply) : ok
      if (msg) toast(msg, 'ok')
      return { result, reply }
    } catch (e) { toast(e.message, ['FORBIDDEN', 'MAKER_CHECKER'].includes(e.code) ? 'warn' : 'bad'); return undefined }
  }, [run, toast, bound, userId, refresh])
}
