// Keeps this browser's copy of the firm's data in step with the server. A change runs here first, so screens react at
// once, and is then sent. The server runs the same change on the real data and answers with everything that is
// different for this person, including other people's work. A change it refuses is taken back and shown as a message.
import { applyChanges } from './parts.ts'
import { takesActor } from './api/index.ts'
import { withSeed } from '../lib/rng.ts'
import type { Api, Store } from '../types.ts'

const NOTHING = { $undefined: true } // JSON has no "undefined", but for the rules it means "use the default"
const pack = (args) => JSON.parse(JSON.stringify(args.map((a) => (a === undefined ? NOTHING : a))))
const unpack = (args) => args.map((a) => (a?.$undefined ? undefined : a))
const newSeed = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => (b % 36).toString(36)).join('')
const LATER = { idle: 2500, hidden: 5000, offline: 3000 }

// `post` sends to /workspace/sync. `onRefused(message)` and `onSignedOut()` tell the app. The api's methods are replaced
// by ones that also send, so every screen can keep calling them as before.
type Link = { store: Store; api: Api; post: (body: any) => Promise<any>; onRefused?: (message: string) => void; onSignedOut?: () => void; later?: typeof LATER }
export function connect({ store, api, post, onRefused = () => {}, onSignedOut = () => {}, later = LATER }: Link) {
  const raw = {}
  let queue = [] // changes the server has not answered yet
  let base = null // the data as the server last confirmed it, while there are such changes
  let order = new Map(); let seq = 0; let tab = ''; let me = null; let open = 0; let batch = 50
  let inside = false; let first = null; let busy = null; let timer = null
  let status = { pending: 0, offline: false }
  const listeners = new Set<() => void>()
  const show = (patch?) => {
    const next = { ...status, pending: queue.length, ...patch }
    if (next.pending === status.pending && next.offline === status.offline) return
    status = next
    for (const l of listeners) l()
  }
  store.onTransact((before) => { if (inside) first ||= before })

  for (const [group, methods] of Object.entries<any>(api)) {
    if (group === 'ctx') continue
    raw[group] = { ...methods }
    for (const [m, fn] of Object.entries(methods)) if (typeof fn === 'function') methods[m] = (...args) => run(group, m, args)
  }
  // All of a method's work, or none of it.
  function local(group, method, args, seed) {
    inside = true; first = null
    try { return withSeed(seed, () => raw[group][method].apply(api[group], args)) } catch (e) { if (first) store.replace(first); throw e } finally { inside = false }
  }
  function run(group, method, args) {
    if (inside || !tab) return raw[group][method].apply(api[group], args)
    const sent = pack(args); const seed = newSeed()
    const res = local(group, method, unpack(sent), seed)
    if (!first) return res // it only read something
    if (!queue.length) base = first
    queue.push({ group, method, args: sent, seed })
    show()
    if (!status.offline) plan(0)
    return res
  }

  const message = ({ group, method, args, seed }) => ({ group, method, seed, args: takesActor(method) ? args.slice(1) : args })
  function exchange() {
    if (busy) return busy
    const mine = busy = (async () => {
      const now = open
      do {
        const ops = queue.slice(0, batch)
        let reply
        try { reply = await post({ tab, seq, ops: ops.map(message) }) } catch (e) {
          if (now !== open) return
          if (['UNAUTHENTICATED', 'MFA_REQUIRED'].includes(e.code)) { onSignedOut(); return }
          if (e.code !== 'VALIDATION' || !ops.length) { show({ offline: true }); throw e }
          if (ops.length > 1) { batch = 1; continue } // one of them cannot be read: find out which
          reply = { results: [e], changes: { seq } }
        }
        if (now !== open) return
        batch = 50
        take(reply)
      } while (queue.length)
    })().finally(() => { if (busy === mine) { busy = null; plan() } })
    return busy
  }
  function take({ results, changes }) {
    const done = queue.splice(0, results.length)
    let data = base || store.get()
    if (changes.parts) data = applyChanges(data, order, changes)
    seq = changes.seq; me = changes.me || me
    if (changes.parts || done.length) {
      data.meta.updatedAt = Date.now()
      base = queue.length ? data : null
      store.replace(base ? structuredClone(data) : data)
      for (const op of queue) try { local(op.group, op.method, unpack(op.args), op.seed) } catch { /* the server says why */ }
    }
    show({ offline: false })
    for (const r of results) if (r) onRefused(r.message)
  }
  function plan(wait = status.offline ? later.offline : typeof document !== 'undefined' && document.hidden ? later.hidden : later.idle) {
    clearTimeout(timer)
    if (tab) timer = setTimeout(() => exchange().catch(() => {}), wait)
  }
  const reset = () => { clearTimeout(timer); open++; queue = []; base = null; order = new Map(); seq = 0; me = null; busy = null; batch = 50; show({ offline: false }) }

  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (!document.hidden && tab) plan(0) })
    window.addEventListener('online', () => { if (tab) plan(0) })
    window.addEventListener('beforeunload', (e) => { if (queue.length) e.preventDefault() })
  }
  return {
    status: () => status, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    // Gets everything this person may see. Returns their id in the data.
    async open() {
      reset(); tab = crypto.randomUUID()
      try { await exchange() } catch (e) { tab = ''; reset(); throw e }
      return me
    },
    close() { tab = ''; reset() },
    // Sends what is waiting and gets what is new.
    async pull() { while (busy) await busy; await exchange(); return me },
    // Runs fn on a copy and returns the changes it makes, to send them along with a change to someone's account.
    record(copy, fn) {
      const ops = []
      for (const [group, methods] of Object.entries<any>(copy)) {
        if (group === 'ctx') continue
        const real = { ...methods }
        for (const method of Object.keys(real)) if (typeof real[method] === 'function') methods[method] = (...args) => { const sent = pack(args); const seed = newSeed(); ops.push(message({ group, method, args: sent, seed })); return withSeed(seed, () => real[method](...unpack(sent))) }
      }
      return { result: fn(copy), ops }
    },
  }
}
