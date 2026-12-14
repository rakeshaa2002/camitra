// Shared helpers for service modules: actor resolution, audit trail, notifications, communications.
import { fail } from '../domain/errors.ts'
import { syncRoles } from '../domain/rbac.ts'
import { uid } from '../lib/rng.ts'
import { todayIso } from '../lib/dates.ts'
import type { Db, Store, User } from '../types.ts'

type AuditNote = { target?: any; summary?: string; entityId?: string | null; before?: any; after?: any }
type Options = { now?: () => number; today?: () => string; device?: string; client?: (() => { ip?: string; device?: string }) | null }
// What tx() gives back: the result handed to done(), or whatever the function returned.
type Result<R> = R extends { result: infer T; __audit: any } ? T : R

// `client` gives the real address and browser behind a change (the backend); without it the demo shows made-up ones.
export function makeCtx(store: Store, { now = () => Date.now(), today = () => todayIso(), device = 'Chrome · Windows', client = null }: Options = {}) {
  syncRoles(store.get()?.roles)
  const db = () => store.get()
  const userOf = (d: Db, id: string) => d.users.find((u) => u.id === id)
  function actor(d: Db, id: string): User {
    const u = userOf(d, id)
    if (!u) fail('UNAUTHENTICATED', 'Unknown user')
    if (u.active === false) fail('UNAUTHENTICATED', 'This account has been deactivated')
    return u
  }
  function audit(d: Db, u: User | null, action: string, { target = null, summary = '', entityId = null, before = null, after = null }: AuditNote = {}) {
    d.audit.unshift({ id: uid('au'), at: now(), actorId: u?.id || 'system', actorRole: u?.role || 'system', tenantId: d.firm.id, entityId, action, target, summary, before, after, ...(client ? { ip: client().ip || '', device: client().device || '' } : { ip: u?.role === 'client' ? '106.51.x.x (mobile)' : '10.20.4.17', device: u?.role === 'client' ? 'Mobile browser' : device }) })
    if (d.audit.length > 1500) d.audit.length = 1500
  }
  function notify(d: Db, userId: string | null, { type = 'info', title, body = '', link = '' }: { type?: string; title: string; body?: string; link?: string }) {
    if (!userId) return
    d.notifications.unshift({ id: uid('nt'), userId, at: now(), type, title, body, link, read: false })
    const mine = d.notifications.filter((n) => n.userId === userId)
    if (mine.length > 150) d.notifications.splice(d.notifications.lastIndexOf(mine.at(-1)), 1)
  }
  function comm(d, { entityId = null, leadId = null, taskId = null, channel, direction = 'out', from, body, subject = '', status, auto = false, template = null }: { entityId?: string | null; leadId?: string | null; taskId?: string | null; channel: string; direction?: string; from?: any; body: string; subject?: string; status?: string; auto?: boolean; template?: string | null }) {
    const c = { id: uid('cm'), entityId, leadId, taskId, channel, direction, at: now(), body, subject, from, status: status || (direction === 'out' ? 'sent' : 'received'), auto, template }
    d.communications.push(c)
    return c
  }
  // Runs fn inside an atomic transaction as the given actor, recording one audit event.
  function tx<R>(actorId: string, action: string, fn: (d: Db, u: User) => R): Result<R> {
    try {
      return store.transact((d) => {
        syncRoles(d.roles)
        const u = actorId === 'system' ? null : actor(d, actorId)
        const res: any = fn(d, u)
        if (res && res.__audit) { audit(d, u, action, res.__audit); return res.result }
        audit(d, u, action, { summary: action })
        return res
      })
    } finally {
      syncRoles(store.get()?.roles)
    }
  }
  const done = <T>(result: T, a?: AuditNote) => ({ result, __audit: a })
  return { db, store, now, today, actor, userOf, audit, notify, comm, tx, done }
}
