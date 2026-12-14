// /api/v1/staff, /users, /roles and /audit.
// All staff see the staff directory. Clients are never part of it (routes/clients.ts). Accounts: the managing partner manages all of them, HR and Admin all except
// the partners', and a manager sees (and can only switch off) their own team's.
import { Router } from 'express'
import { fail } from '../errors.ts'
import { mergeRoles } from '../../../frontend/src/domain/rbac.ts'
import { PARTNER_ROLES, ROLES, STAFF_ROLES, can, permsOf, requirePerm } from '../rbac.ts'
import * as V from '../validate.ts'
import { STAFF, addPerson, audit, ofFirm, card, closeSessions, issueInvite, lockFirm, lockUser, resetAccess, staffCards } from '../accounts.ts'
import { allow, firmOf, signedIn } from '../auth.ts'
import { fromOf } from './workspace.ts'
import { firstPassword, hashPassword } from '../crypto.ts'
import { staffSignIn, tryMail } from '../mail.ts'
import type { Request, RequestHandler } from 'express'
import type { Ctx, FirmData, FirmRoles, Tx, User } from '../types.ts'

type Log = (action: string, target: { id: string }, summary: string, before?: object | null, after?: object | null) => ReturnType<typeof audit>
type Details = { title: string; phone: string; team: string; branchId: string }

// What the people managing accounts see.
const view = (u: User) => ({ ...card(u), mfaEnabled: u.mfa_enabled, invited: !u.password_hash || !u.last_login_at, lastLoginAt: u.last_login_at })

// Plain text details: field in the request, its column and its label.
const DETAILS: [field: keyof Details, column: 'title' | 'phone' | 'team' | 'branch_id', label: string][] = [['title', 'title', 'Title'], ['phone', 'phone', 'Phone'], ['team', 'team', 'Team'], ['branchId', 'branch_id', 'Branch']]
const details = (b: Record<string, unknown>) => Object.fromEntries(DETAILS.map(([field, , label]) => [field, V.text(b[field], label, { optional: true })])) as Details

export function userRoutes(ctx: Ctx) {
  const { db, spaces } = ctx
  const r = Router()
  const manage: RequestHandler[] = [signedIn(ctx), allow('settings.users', 'manage accounts')]

  // Only accounts the signed-in user may see: the whole firm, or themselves and their direct reports.
  const seen = async (req: Request, id: string | undefined = undefined) => db.user.findMany({
    where: { ...ofFirm(req.user.tenant_id), ...STAFF, id, ...(can(req.user, 'settings.users', await req.roles()) ? {} : { OR: [{ id: req.user.id }, { manager_id: req.user.id }] }) }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })

  // Account changes run one at a time per firm, and the actor's rights are checked again once it is their turn.
  // Otherwise two partners could remove each other at the same moment and leave the firm with none. `roles` is the firm's, `state` its data.
  // `ops` in the request is the same change in the app's own data (a new person's record, a closed exit). Both are saved, or neither.
  const change = <T>(req: Request, fn: (c: Tx, actor: User, log: Log, roles: FirmRoles, state: FirmData) => Promise<T>, perm = 'settings.users') => spaces.within(firmOf(req), async (c, work) => {
    await lockFirm(c, firmOf(req))
    const actor = await c.user.findUniqueOrThrow({ where: { id: req.user.id } })
    const roles = mergeRoles(work.space.state.roles)
    requirePerm(actor, perm, 'manage accounts', roles)
    const log: Log = (action, target, summary, before, after) => audit(c, { tenantId: actor.tenant_id, actor, action, targetId: target.id, summary, before, after, ip: req.ip })
    const done = await fn(c, actor, log, roles, work.space.state)
    for (const op of Array.isArray(req.body.ops) ? req.body.ops.slice(0, 5) : []) await work.run(actor, op, fromOf(req), true)
    await work.people()
    return done
  })
  const partnersOnly = (actor: User, role: string) => { if (PARTNER_ROLES.includes(role) && actor.role !== 'partner') fail('FORBIDDEN', 'Only the managing partner can manage partner accounts') }
  async function target(c: Tx, actor: User, id: unknown) {
    const ours = V.isUuid(id) && await c.user.count({ where: { id, ...ofFirm(actor.tenant_id), ...STAFF } }) ? id : null
    const t = ours ? await lockUser(c, ours) : fail('NOT_FOUND', 'Person not found')
    partnersOnly(actor, t.role)
    return t
  }
  // The firm's plan may limit how many people can be active. Call inside change(), which locks the firm.
  async function room(c: Tx, actor: User) {
    const { staff_limit: max } = await c.tenant.findFirstOrThrow({ where: { id: ofFirm(actor.tenant_id).tenant_id } })
    if (max != null && await c.user.count({ where: { ...ofFirm(actor.tenant_id), active: true, ...STAFF } }) >= max) fail('CONFLICT', `Your plan allows ${max} active staff. Contact Arquette Digital to add more.`)
  }
  async function manager(c: Tx, actor: User, id: unknown, selfId: string | null = null) {
    if (id == null) return null
    const ok = V.isUuid(id) && id.toLowerCase() !== selfId && await c.user.count({ where: { id, ...ofFirm(actor.tenant_id), active: true, ...STAFF } })
    return ok && typeof id === 'string' ? id.toLowerCase() : fail('VALIDATION', 'Choose an active colleague as the reporting manager')
  }

  r.get('/staff', signedIn(ctx), async (req, res) => {
    if (req.user.role === 'client') fail('FORBIDDEN', 'Clients cannot see the staff list')
    res.json({ staff: req.user.tenant_id ? await staffCards(db, req.user.tenant_id) : [] })
  })
  r.get('/users', signedIn(ctx), allow('people.view', 'view staff'), async (req, res) => res.json({ users: (await seen(req)).map(view) }))
  r.get('/users/:id', signedIn(ctx), allow('people.view', 'view staff'), async (req, res) => {
    const u = V.isUuid(req.params.id) ? (await seen(req, req.params.id))[0] : null
    res.json({ user: view(u || fail('NOT_FOUND', 'Person not found')) })
  })

  // The invite token is returned once, to be passed to the person. Someone whose joining form is verified (`candidateId`)
  // gets a password by email instead, at the address the form went to. It is returned only when that email could not be sent.
  r.post('/users', ...manage, async (req, res) => {
    const b = req.body
    const p = { name: V.text(b.name, 'Name'), email: V.email(b.email), role: V.role(b.role), ...details(b), mfaRequired: b.mfaRequired == null ? false : V.bool(b.mfaRequired, 'mfaRequired') }
    let to = ''
    const password = firstPassword(), hash = b.candidateId == null ? null : await hashPassword(password) // before the transaction: it is slow on purpose
    const out = await change(req, async (c, actor, log, roles, state) => {
      if (b.candidateId != null) {
        const j = state.candidates.find((x: FirmData) => x.id === b.candidateId && x.stage === 'joining')
        if (j?.form?.status === 'verified') to = j.email
      }
      partnersOnly(actor, p.role)
      await room(c, actor)
      const managerId = await manager(c, actor, b.managerId)
      const u = await addPerson(c, { tenant_id: actor.tenant_id, email: p.email, name: p.name, role: p.role, manager_id: managerId, title: p.title, phone: p.phone, team: p.team, branch_id: p.branchId, mfa_required: p.mfaRequired, password_hash: to ? hash : null })
      if (!u) fail('DUPLICATE', 'An account with this email already exists')
      await log('users.create', u, `Added ${u.name} (${ROLES[u.role].label})`, null, { ...p, managerId })
      return { user: view(u), ...(to ? {} : await issueInvite(c, u.id)) }
    })
    if (!to) { res.status(201).json(out); return }
    const mail = await tryMail(staffSignIn({ to, firm: req.firm?.name || 'Your firm', name: p.name, email: p.email, password }))
    res.status(201).json({ ...out, sentTo: to, ...mail, ...(mail.emailed ? {} : { password }) })
  })

  r.patch('/users/:id', ...manage, async (req, res) => {
    const b = req.body
    const user = await change(req, async (c, actor, log) => {
      const t = await target(c, actor, req.params.id)
      const next: Partial<User> = {}
      if ('name' in b) next.name = V.text(b.name, 'Name')
      for (const [field, column] of DETAILS) if (field in b) next[column] = details(b)[field]
      if ('role' in b) { next.role = V.role(b.role); partnersOnly(actor, next.role) }
      if ('mfaRequired' in b) next.mfa_required = V.bool(b.mfaRequired, 'mfaRequired')
      if ('active' in b) next.active = V.bool(b.active, 'Active')
      if ('managerId' in b) next.manager_id = await manager(c, actor, b.managerId, t.id)
      const keys = (Object.keys(next) as (keyof User)[]).filter((k) => next[k] !== t[k])
      if (!keys.length) return t
      // Nobody can demote or remove themselves, so the firm always keeps a managing partner.
      const access = (['role', 'active', 'mfa_required'] as const).some((k) => keys.includes(k))
      if (access && t.id === actor.id) fail('MAKER_CHECKER', 'You cannot change your own role or access')
      if (next.active && !t.active) await room(c, actor)
      const u = await c.user.update({ where: { id: t.id }, data: next })
      if (access) await closeSessions(c, t.id)
      if (!u.active) await c.invite.deleteMany({ where: { user_id: t.id } })
      const pick = (o: User) => Object.fromEntries(keys.map((k) => [k, o[k]]))
      await log('users.update', t, `Updated ${u.name}: ${keys.join(', ')}`, pick(t), pick(u))
      return u
    })
    res.json({ user: view(user) })
  })

  // Someone is leaving. Managers may do this for their own team, as part of an exit handover in the app.
  r.post('/users/:id/deactivate', signedIn(ctx), allow('handover.manage', 'remove access'), async (req, res) => {
    const user = await change(req, async (c, actor, log, roles) => {
      const t = await target(c, actor, req.params.id)
      if (t.id === actor.id) fail('MAKER_CHECKER', 'You cannot remove your own access')
      if (!can(actor, 'settings.users', roles) && t.manager_id !== actor.id) fail('FORBIDDEN', 'Managers can remove access only for their own team')
      if (!t.active) return t
      const u = await c.user.update({ where: { id: t.id }, data: { active: false } })
      await closeSessions(c, t.id)
      await c.invite.deleteMany({ where: { user_id: t.id } })
      await log('users.deactivate', t, `Access removed for ${t.name}`, { active: true }, { active: false })
      return u
    }, 'handover.manage')
    res.json({ user: card(user) })
  })

  // For a forgotten password, an expired invite or (resetMfa) a lost phone.
  r.post('/users/:id/reset-access', ...manage, async (req, res) => {
    const mfa = req.body.resetMfa == null ? false : V.bool(req.body.resetMfa, 'resetMfa')
    res.json(await change(req, async (c, actor, log) => {
      const t = await target(c, actor, req.params.id)
      if (t.id === actor.id) fail('MAKER_CHECKER', 'Another partner must reset your access. To change your password, use change-password.')
      if (!t.active) fail('CONFLICT', 'Reactivate this account first')
      const invite = await resetAccess(c, t.id, { mfa })
      await log('users.reset_access', t, `Reset access for ${t.name}${mfa ? ', including the authenticator app' : ''}`)
      return invite
    }))
  })

  r.get('/roles', ...manage, async (req, res) => { const firm = await req.roles(); res.json({ roles: STAFF_ROLES.map((key) => ({ key, label: ROLES[key].label, scope: ROLES[key].scope, mfaRequired: ROLES[key].mfa, permissions: permsOf(key, firm) })) }) })

  // Newest first. Pass the last id back as ?before= for the next page.
  r.get('/audit', signedIn(ctx), allow('audit.view', 'view the audit log'), async (req, res) => {
    const before = req.query.before ?? null
    if (before !== null && !(typeof before === 'string' && /^[0-9]{1,18}$/.test(before))) fail('VALIDATION', 'before must be an event id')
    const rows = await db.auditEvent.findMany({ where: { ...ofFirm(req.user.tenant_id), ...(before ? { id: { lt: BigInt(String(before)) } } : {}) }, orderBy: { id: 'desc' }, take: 50 })
    res.json({ events: rows.map((e) => ({ id: String(e.id), at: e.at, actorId: e.actor_id, actorRole: e.actor_role, action: e.action, targetId: e.target_id, summary: e.summary, before: e.before, after: e.after, ip: e.ip })) })
  })
  return r
}
