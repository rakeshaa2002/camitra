// Every firm's data: loading and saving it, running one change at a time per firm, and telling each browser what changed.
// The database is the truth. Memory is a copy that is thrown away when a save fails or another server changed the data.
import { buildNewFirm } from '../../../frontend/src/data/newFirm.ts'
import { mergeRoles } from '../../../frontend/src/domain/rbac.ts'
import { SEED_VERSION } from '../../../frontend/src/data/seed/index.ts'
import { clientCards, staffCards } from '../accounts.ts'
import { ApiError, fail } from '../errors.ts'
import { isUuid } from '../validate.ts'
import { allowed, readOp, stayInside } from './guard.ts'
import { Space } from './space.ts'
import { viewFor } from './view.ts'
import type { Db, FirmData, FirmRoles, From, Part, Tx, User } from '../types.ts'

const TAB_MS = 5 * 60000 // a browser tab that has not asked for this long starts again with everything
const IDLE_MS = 15 * 60000 // a firm nobody is using is dropped from memory
const JOBS_EVERY = 6 * 3600000 // how often reminders run for a firm nobody has open

// A browser tab: the last answer it got.
type Tab = { at: number; seq: number; rev: number; role: string; view: Map<string, Part> }
type Firm = { space: Space | null; turn: Promise<unknown>; used: number; jobs: number; tabs: Map<string, Tab>; people: string }
type Links = Record<string, string>
// What a change can do while the firm is locked.
export type Tools = { space: Space; people: (links?: Links) => Promise<void>; run: (user: User, op: unknown, from: From, linked?: boolean) => Promise<void> }

// Saves new and changed records (rows from Space.take()); removed ones are left to the caller.
export async function writeRecords(c: Tx, tenantId: string, rows: ReturnType<Space['take']>) {
  const set = rows.filter((r) => r.after)
  for (let i = 0; i < set.length; i += 2000) {
    const some = set.slice(i, i + 2000)
    await c.$executeRaw`INSERT INTO records (tenant_id, part, id, pos, data) SELECT ${tenantId}::uuid, r.part, r.id, r.pos, r.data::json
      FROM unnest(${some.map((r) => r.part)}::text[], ${some.map((r) => r.id)}::text[], ${some.map((r) => r.after!.pos)}::float8[], ${some.map((r) => r.after!.text)}::text[]) AS r(part, id, pos, data)
      ON CONFLICT (tenant_id, part, id) DO UPDATE SET pos = excluded.pos, data = excluded.data, live = true, updated_at = now()`
  }
}

export function createSpaces({ db }: { db: Db }) {
  const firms = new Map<string, Firm>() // tenant id → { space, turn, used, jobs, tabs, people }
  const firmOf = (id: string): Firm => { if (!firms.has(id)) firms.set(id, { space: null, turn: Promise.resolve(), used: 0, jobs: 0, tabs: new Map(), people: '' }); return firms.get(id)! }
  function turn<T>(id: string, fn: (f: Firm) => T | Promise<T>): Promise<T> {
    const f = firmOf(id)
    f.used = Date.now()
    const mine = f.turn.then(() => fn(f))
    f.turn = mine.catch(() => {})
    return mine
  }

  // Loads the data unless memory already has the newest, creating it the first time a firm is used. Locks it for `c`.
  async function open(c: Tx, f: Firm, tenantId: string): Promise<Space> {
    const made = await c.workspace.createMany({ data: { tenant_id: tenantId }, skipDuplicates: true })
    const [w] = await c.$queryRaw<{ rev: number }[]>`SELECT rev FROM workspaces WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`
    if (f.space && f.space.rev === w.rev) return f.space
    // as text, exactly as the app wrote it
    const rows = made.count ? [] : await c.$queryRaw<{ part: string; id: string; pos: number; text: string }[]>`SELECT part, id, pos, data::text AS text FROM records WHERE tenant_id = ${tenantId}::uuid AND live ORDER BY part, pos, id`
    const t = await c.tenant.findUniqueOrThrow({ where: { id: tenantId } }), firm = { id: t.id, name: t.name, stateCode: t.state_code }
    const space = f.space = new Space(rows, w.rev)
    f.people = ''
    space.attempt(() => space.fill(buildNewFirm(firm, SEED_VERSION))) // everything for a new firm, or parts added by a newer app
    await people(c, f, space, tenantId)
    return space
  }
  async function save(c: Tx, space: Space, tenantId: string) {
    const rows = space.take()
    if (!rows.length) return
    const gone = rows.filter((r) => !r.after)
    await writeRecords(c, tenantId, rows)
    for (const part of new Set(gone.map((r) => r.part))) {
      const ids = gone.filter((r) => r.part === part).map((r) => r.id)
      for (let i = 0; i < ids.length; i += 2000) {
        const where = { tenant_id: tenantId, part, id: { in: ids.slice(i, i + 2000) } }
        if (part === 'audit') await c.record.updateMany({ where, data: { live: false } }) // the audit log is never deleted
        else await c.record.deleteMany({ where })
      }
    }
    space.rev = (await c.workspace.update({ where: { tenant_id: tenantId }, data: { rev: { increment: 1 }, updated_at: new Date() } })).rev
  }
  // Copies the firm's name and its staff and client sign-ins into its data.
  async function people(c: Tx, f: Firm, space: Space, tenantId: string, links: Links = {}) {
    const firm = await c.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } })
    const staff = JSON.parse(JSON.stringify(await staffCards(c, tenantId))) // dates as text, as the app expects
    const clients = (await clientCards(c, tenantId)).map((x) => ({ ...x, entityId: links[x.id] }))
    const now = JSON.stringify([firm, staff, clients])
    if (f.people === now) return
    space.attempt((api) => { api.session.syncFirm(firm); api.session.syncStaff(staff); api.session.syncClients(clients) })
    f.people = now
  }
  const me = (space: Space, user: User): FirmData => space.state.users.find((u: FirmData) => u.serverId === user.id && u.role === user.role && u.active !== false)

  // Runs fn(c, tools) in one database transaction with the firm's data locked: what it changes is saved together with
  // whatever else it does with `c`, or not at all. tools.run carries out a browser's change as `user`, and tools.people
  // copies changed accounts into the data (`links`: client account id → the client's id in the app).
  const within = <T>(tenantId: string, fn: (c: Tx, tools: Tools) => T | Promise<T>): Promise<T> => turn(tenantId, async (f) => {
    let saving = false
    try {
      return await db.$transaction(async (c) => {
        const space = await open(c, f, tenantId)
        const res = await fn(c, {
          space,
          people: (links) => people(c, f, space, tenantId, links),
          async run(user, op, from, linked = false) {
            const { group, method, args, seed } = readOp(op)
            const added = await c.workspaceOp.createMany({ data: { tenant_id: tenantId, seed, user_id: user.id, method: `${group}.${method}` }, skipDuplicates: true })
            if (!added.count) return // saved before; only the answer was lost
            if (!me(space, user)) await people(c, f, space, tenantId)
            const actor = me(space, user) || fail('UNAUTHENTICATED', 'Your account has changed. Sign in again.')
            const full = allowed(space, actor, { group, method, args }, linked)
            const res = space.call(group, method, full, { seed, from, check: stayInside(space, actor, `${group}.${method}`) })
            if (`${group}.${method}` === 'practice.deleteChat' && isUuid(res)) await c.file.deleteMany({ where: { tenant_id: tenantId, id: res, user_id: user.id } })
          },
        })
        saving = true
        await save(c, space, tenantId)
        return res
      })
    } catch (e) { if (saving || f.space?.changed.size || !(e instanceof ApiError)) f.space = null; throw e } // anything but a rule's "no": memory may be ahead of the database
  })

  // What changed for this browser tab since its last answer, as JSON text; everything if the tab or the server lost count.
  async function changes(user: User & { tenant_id: string }, { tab, seq }: { tab: string; seq: number }): Promise<string> {
    const f = firmOf(user.tenant_id)
    const w = await db.workspace.findUnique({ where: { tenant_id: user.tenant_id } })
    if (!w || !f.space || f.space.rev !== w.rev || !me(f.space, user)) await within(user.tenant_id, (c, t) => t.people())
    return turn(user.tenant_id, (f) => {
      const space = f.space || fail('CONFLICT', 'Please try again')
      const actor = me(space, user) || fail('CONFLICT', 'Please try again')
      const key = `${user.id} ${tab}`; const old = f.tabs.get(key)
      const known = old && old.seq === seq && old.role === actor.role
      if (known) old.at = Date.now()
      if (known && old.rev === space.rev) return `{"seq":${seq}}`
      const view = viewFor(space, actor)
      f.tabs.set(key, { at: Date.now(), seq: seq + 1, rev: space.rev, role: actor.role, view })
      return `{"seq":${seq + 1},"me":${JSON.stringify(actor.id)},"reset":${!known},${difference(known ? old.view : null, view)}}`
    })
  }

  // Document checks, client reminders and scheduled messages, which nobody has to have the app open for.
  const jobs = (tenantId: string) => within(tenantId, async (c, { space, people: sync }) => {
    await sync()
    const run = (fn: (api: Space['api']) => unknown) => { try { space.attempt(fn) } catch (e) { console.error('[jobs]', tenantId, (e as Error).message) } }
    const old = Date.now() - 60000
    for (const d of space.state.documents) for (const v of d.versions) if (v.scan === 'pending' && v.at < old) run((api) => api.docs.finishScan(d.id, v.v))
    run((api) => api.docs.runNudges())
    if ((space.state.scheduledMsgs || []).some((s: FirmData) => s.status === 'scheduled' && s.sendAt <= Date.now())) run((api) => api.practice.runScheduled())
  })
  async function tick() {
    const now = Date.now()
    const all = await db.workspace.findMany({ where: { tenant: { active: true } }, select: { tenant_id: true } })
    for (const { tenant_id: id } of all) {
      const f = firmOf(id); const idle = now - f.used > IDLE_MS
      for (const [k, t] of f.tabs) if (now - t.at > TAB_MS) f.tabs.delete(k)
      if (!idle || now - f.jobs > JOBS_EVERY) { const { used } = f; f.jobs = now; await jobs(id).catch((e: Error) => console.error('[jobs]', id, e.message)); f.used = used } // running the jobs is not "using" it
      if (idle) turn(id, () => { f.space = null; f.used = 0 })
    }
  }

  // What a person may have, and whether anything in the firm's data mentions a file.
  const fresh = async (tenantId: string) => { if (!firmOf(tenantId).space) await within(tenantId, () => {}) }
  const seen = async (user: User & { tenant_id: string }, fn: (view: Map<string, Part>, actor: FirmData) => boolean): Promise<boolean> => { await fresh(user.tenant_id); return turn(user.tenant_id, (f) => { const actor = f.space && me(f.space, user); return !!f.space && !!actor && fn(viewFor(f.space, actor), actor) }) }
  // Reads, without changing anything, what a person may have and the firm's whole data; null when they are not in it.
  const peek = async <T>(user: User & { tenant_id: string }, fn: (view: Map<string, Part>, actor: FirmData, state: FirmData) => T): Promise<T | null> => { await fresh(user.tenant_id); return turn(user.tenant_id, (f) => { const actor = f.space && me(f.space, user); return f.space && actor ? fn(viewFor(f.space, actor), actor, f.space.state) : null }) }
  const used = async (tenantId: string, text: string) => { await fresh(tenantId); return turn(tenantId, (f) => !f.space || [...f.space.parts.values()].some((p) => [...p.rows?.values() || []].some((r) => r.text.includes(text)))) }

  // The firm's roles with its own changes, for the account routes' checks (src/rbac.ts can()).
  const roles = async (tenantId: string): Promise<FirmRoles> => { await fresh(tenantId); return turn(tenantId, (f) => mergeRoles(f.space?.state.roles)) }

  return { within, changes, seen, peek, used, tick, roles }
}

const q = JSON.stringify
function difference(old: Map<string, Part> | null, view: Map<string, Part>) {
  const parts: string[] = []
  for (const [name, p] of view) {
    const o = old?.get(name)
    if (p.kind === 'value') { if (o?.text !== p.text) parts.push(`${q(name)}:{"kind":"value","v":${p.text}}`); continue }
    const set: string[] = []; const del: string[] = []
    for (const [id, r] of p.rows!) { const w = o?.rows!.get(id); if (w !== r && (w?.text !== r.text || w.pos !== r.pos)) set.push(`[${q(id)},${r.pos},${r.text}]`) }
    if (o) for (const id of o.rows!.keys()) if (!p.rows!.has(id)) del.push(q(id))
    if (!o || set.length || del.length) parts.push(`${q(name)}:{"kind":"${p.kind}","set":[${set}],"del":[${del}]}`)
  }
  return `"parts":{${parts}},"drop":${q(old ? [...old.keys()].filter((n) => !view.has(n)) : [])}`
}
