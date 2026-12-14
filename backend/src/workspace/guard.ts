// Which of the app's methods a browser may call, and a last check on what a call changed. The rules themselves
// (permissions, client access, maker-checker) are in the methods, in frontend/src/store/api.
import { takesActor } from '../../../frontend/src/store/api/index.ts'
import { can, canSeeEntity, visibleEntityIds } from '../../../frontend/src/domain/rbac.ts'
import { fail } from '../errors.ts'
import { STAFF_ROLES } from '../rbac.ts'
import type { Change, FirmData, Op } from '../types.ts'
import type { Space } from './space.ts'

// Whether a person of the firm may make this call with these arguments.
type Check = (db: FirmData, u: FirmData, args: any[]) => boolean

// Everything else a client could call is for staff.
const CLIENT = new Set(['docs.upload', 'docs.downloadLink', 'docs.finishScan', 'portal.sendOtp', 'portal.approveFiling', 'portal.acceptLetter', 'portal.message',
  'practice.seenChat', 'practice.startCall', 'practice.joinCall', 'practice.declineCall', 'practice.leaveCall', 'practice.raiseQuery', 'practice.replyQuery', 'billing.recordClientApprovalExtra'])
// They change an account or send an email as well, so they run only as part of that request (routes/users.ts, routes/joining.ts).
const LINKED = new Set(['admin.addUser', 'admin.updateUser', 'admin.setUserBranch', 'hrlife.convertCandidate', 'hrlife.closeExit', 'hrlife.sendForm', 'clients.sendIntake'])
// New roles would need new sign-in roles on the server (src/rbac.ts), and the rest belong to the demo.
const OFF = new Set(['admin.createRole', 'admin.deleteRole', 'admin.requestSupport', 'clients.sendMagicLink'])
// Further rules for some methods. Only the managing partner changes what a built-in role may do, and only its permissions:
// its name and which clients it sees are what the server's own checks use (src/rbac.ts).
const ONLY: Record<string, Check> = {
  'admin.updateRole': (db, u, [key, patch]) => u.role === 'partner' && STAFF_ROLES.includes(key) && !!patch && typeof patch === 'object' && Object.keys(patch).every((k) => k === 'perms') && Array.isArray(patch.perms),
}
// Methods that run as the system, with who may start them.
const SYSTEM: Record<string, Check> = {
  'docs.finishScan': (db, u, [id]) => canSeeEntity(db, u, db.documents.find((d: FirmData) => d.id === id)?.entityId),
  'docs.runNudges': (db, u) => can(u, 'documents.request'),
  'portal.sendOtp': (db, u, [token]) => db.portalLinks.some((l: FirmData) => l.token === token && l.userId === u.id),
}

const SEED = /^[a-z0-9]{16}$/
export function readOp(op: any): Op {
  if (!op || typeof op !== 'object' || ![op.group, op.method].every((s) => typeof s === 'string' && /^[a-zA-Z0-9]{2,40}$/.test(s)) || !SEED.test(op.seed) || !Array.isArray(op.args)) fail('VALIDATION', 'The change could not be read')
  return { group: op.group, method: op.method, seed: op.seed, args: op.args.map((a: unknown) => revive(a)) }
}
// JSON has no "undefined", but for the rules it means "use the default". And no input may reach an object's own machinery.
function revive(v: any, depth = 0): unknown {
  if (v === '__proto__' || depth > 40) fail('VALIDATION', 'The change could not be read')
  if (Array.isArray(v)) return v.map((x) => revive(x, depth + 1))
  if (!v || typeof v !== 'object') return v
  if (v.$undefined === true) return undefined
  return Object.fromEntries(Object.entries(v).map(([k, x]) => { if (['__proto__', 'constructor', 'prototype'].includes(k)) fail('VALIDATION', 'The change could not be read'); return [k, revive(x, depth + 1)] }))
}

// Returns the arguments to call the method with.
export function allowed(space: Space, user: FirmData, { group, method, args }: Pick<Op, 'group' | 'method' | 'args'>, linked: boolean): unknown[] {
  const id = `${group}.${method}`; const { state } = space; const api: FirmData = space.api
  space.useRoles()
  const no = (): never => fail('FORBIDDEN', 'This is not available')
  if (['ctx', 'session'].includes(group) || !Object.hasOwn(api, group) || !Object.hasOwn(api[group], method) || typeof api[group][method] !== 'function' || OFF.has(id) || LINKED.has(id) !== linked) no()
  if (user.role === 'client' ? !CLIENT.has(id) : group === 'portal') no()
  if (Object.hasOwn(ONLY, id) && !ONLY[id](state, user, args)) no()
  if (takesActor(method)) return [user.id, ...args]
  if (!Object.hasOwn(SYSTEM, id) || !SYSTEM[id](state, user, args)) no()
  return args
}

// A change may only touch clients the person can see, before or after it, or clients it just created. The methods check
// this themselves; this catches one that forgets. Handing over a leaver's work is meant to cross clients.
const WIDE = new Set(['people.handover', 'people.signoffHandover', 'hrlife.closeExit'])
export function stayInside(space: Space, user: FirmData, id: string): ((rows: Change[]) => void) | undefined {
  if (WIDE.has(id)) return undefined
  space.useRoles()
  const before = visibleEntityIds(space.state, user)
  return (rows: Change[]) => {
    const made = new Set(rows.filter((r) => r.part === 'entities' && !r.before).map((r) => r.id))
    let after: Set<string> | null = null
    for (const r of rows) {
      if (['audit', 'notifications', 'users'].includes(r.part) || !r.id) continue
      for (const row of [r.before, r.after]) {
        if (!row) continue
        const eid = r.part === 'entities' || ['books.settings', 'books.budgets', 'books.gst2b'].includes(r.part) ? r.id : JSON.parse(row.text)?.entityId
        if (!eid || eid === space.state.firm.entityId || before.has(eid) || made.has(eid)) continue
        after ||= visibleEntityIds(space.state, space.state.users.find((u: FirmData) => u.id === user.id))
        if (after.has(eid)) continue
        console.error(`[workspace] ${id} by ${user.role} changed ${r.part} of a client they cannot see`)
        fail('FORBIDDEN', 'You do not have access to this client')
      }
    }
  }
}
