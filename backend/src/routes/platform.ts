// /api/v1/platform: the super admin runs the platform: CA firms, their plans and payments, announcements and the activity log.
// Accounts only: nothing here reads a firm's work or its clients.
import { Router } from 'express'
import { fail } from '../errors.ts'
import { ROLES } from '../rbac.ts'
import * as V from '../validate.ts'
import { hashPassword } from '../crypto.ts'
import { STAFF, addPerson, audit, issueInvite, lockFirm, lockUser, resetAccess } from '../accounts.ts'
import { day, dayText, today } from '../db.ts'
import { allow, signedIn } from '../auth.ts'
import type { Request } from 'express'
import type { Prisma, Tenant } from '@prisma/client'
import type { Ctx, Tx } from '../types.ts'

const PLANS = ['trial', 'monthly', 'yearly']
const METHODS = ['upi', 'bank', 'cheque', 'cash', 'card', 'other']

// What the super admin may change about a firm: field in the request, its column and its check.
const FIELDS: [field: string, column: keyof Tenant, check: (v: unknown) => unknown][] = [
  ['name', 'name', (v) => V.text(v, 'Company name')],
  ['active', 'active', (v) => V.bool(v, 'Active')],
  ['plan', 'plan', (v) => V.oneOf(v, 'plan', PLANS)],
  ['pricePaise', 'price_paise', (v) => BigInt(V.whole(v, 'Price'))],
  ['validUntil', 'valid_until', (v) => day(V.date(v, 'Plan ends on', { optional: true }))],
  ['staffLimit', 'staff_limit', (v) => V.whole(v, 'Staff limit', { min: 1, max: 10000, optional: true })],
  ['note', 'note', (v) => V.text(String(v ?? '').replace(/\s+/g, ' '), 'Note', { max: 1000, optional: true })],
]
const changes = (b: Record<string, unknown>, skip: string[] = []): Partial<Omit<Tenant, 'id' | 'created_at'>> => Object.fromEntries(FIELDS.filter(([field]) => field in b && !skip.includes(field)).map(([field, column, check]) => [column, check(b[field])]))

export function platformRoutes(ctx: Ctx) {
  const { db } = ctx
  const r = Router()
  r.use(signedIn(ctx), allow('platform.manage', 'manage firms'))

  // Each change to a firm is also written to the firm's own audit log, so its partners can see it. No amounts or notes there.
  const log = (c: Tx, req: Request, tenantId: string | null, action: string, targetId: string | null, summary: string) => audit(c, { tenantId, actor: req.user, action, targetId, summary, ip: req.ip })
  async function firms(id: string | undefined = undefined) {
    const [list, counts, partners] = await Promise.all([
      db.tenant.findMany({ where: { id }, orderBy: [{ created_at: 'desc' }, { id: 'asc' }] }),
      db.user.groupBy({ by: ['tenant_id', 'role', 'active'], where: { tenant_id: id ?? { not: null } }, _count: true, _max: { last_login_at: true } }),
      db.user.findMany({ where: { tenant_id: id ?? { not: null }, role: 'partner', active: true }, orderBy: { created_at: 'asc' } }),
    ])
    return list.map((t) => {
      const mine = counts.filter((g) => g.tenant_id === t.id), active = (client: boolean) => mine.filter((g) => g.active && (g.role === 'client') === client).reduce((n, g) => n + g._count, 0)
      return {
        id: t.id, name: t.name, stateCode: t.state_code, active: t.active, createdAt: t.created_at, plan: t.plan, pricePaise: Number(t.price_paise), validUntil: dayText(t.valid_until), staffLimit: t.staff_limit, note: t.note,
        staff: active(false), clients: active(true), lastLoginAt: mine.flatMap((g) => g._max.last_login_at ?? []).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
        partners: partners.filter((u) => u.tenant_id === t.id).map((u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, invited: !u.password_hash || !u.last_login_at, mfaEnabled: u.mfa_enabled })),
      }
    })
  }
  const uuid = (v: unknown, what: string): string => (V.isUuid(v) ? v : fail('NOT_FOUND', `${what} not found`))
  // The firm's row, locked.
  const lock = lockFirm
  const taken = (c: Tx, name: string, exceptId: string) => c.tenant.count({ where: { name: { equals: name.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }, id: { not: exceptId } } })
  const set = (c: Tx, id: string, data: Prisma.TenantUpdateInput) => c.tenant.update({ where: { id }, data })
  const signOut = (c: Tx, id: string) => c.session.deleteMany({ where: { user: { tenant_id: id } } })

  // The super admin may choose a partner's password and hand it over, instead of a link. Hash it before the transaction: it is slow on purpose.
  const chosen = async (v: unknown, email?: string) => {
    if (v == null) return null
    const password = V.newPassword(v)
    if (password.toLowerCase() === email) fail('VALIDATION', 'The password cannot be the email')
    return hashPassword(password)
  }
  // With a password there is no invite to return.
  const give = async (c: Tx, userId: string, hash: string | null, invite: { inviteToken: string; expiresAt: Date }) => {
    if (!hash) return invite
    await c.user.update({ where: { id: userId }, data: { password_hash: hash } })
    await c.invite.deleteMany({ where: { user_id: userId } })
    return {}
  }

  r.get('/firms', async (req, res) => res.json({ firms: await firms() }))

  // A new firm with its managing partner, who signs in with the given password, or else with the invite token returned once.
  r.post('/firms', async (req, res) => {
    const b = req.body
    const name = V.text(b.name, 'Company name'), owner = V.text(b.ownerName, 'Owner name'), email = V.email(b.ownerEmail), phone = V.text(b.ownerPhone, 'Phone', { max: 20, optional: true })
    const state = V.stateCode(b.stateCode), rest = changes(b, ['name', 'active']), hash = await chosen(b.password, email)
    const out = await db.$transaction(async (c) => {
      const [t] = await c.tenant.createManyAndReturn({ data: { name, state_code: state, ...rest }, skipDuplicates: true })
      if (!t) fail('DUPLICATE', 'A company with this name already exists')
      const u = await addPerson(c, { tenant_id: t.id, email, name: owner, phone, role: 'partner', title: 'Managing Partner', team: 'Leadership' })
      if (!u) fail('DUPLICATE', 'An account with this email already exists')
      await log(c, req, t.id, 'firm.create', u.id, `${name} added, with ${owner} as managing partner`)
      return { id: t.id, ...await give(c, u.id, hash, await issueInvite(c, u.id)) }
    })
    const { id, ...invite } = out
    res.status(201).json({ firm: (await firms(id))[0], ...invite })
  })

  // Rename, change the plan, pause or resume. Pausing signs the whole firm out; nothing is deleted.
  r.patch('/firms/:id', async (req, res) => {
    const id = uuid(req.params.id, 'Company'), next = changes(req.body)
    await db.$transaction(async (c) => {
      const t = await lock(c, id)
      if (next.name && await taken(c, next.name, id)) fail('DUPLICATE', 'A company with this name already exists')
      await set(c, id, next)
      if (next.active === false) await signOut(c, id)
      const changed = (k: keyof typeof next) => k in next && String(next[k]) !== String(t[k])
      if (changed('name')) await log(c, req, id, 'firm.rename', null, `${t.name} renamed to ${next.name}`)
      if ((['plan', 'price_paise', 'valid_until', 'staff_limit'] as const).some(changed)) await log(c, req, id, 'firm.plan', null, `Plan changed for ${next.name || t.name}`)
      if (changed('active')) await log(c, req, id, next.active ? 'firm.resume' : 'firm.pause', null, `${t.name} ${next.active ? 'resumed' : 'paused'}`)
    })
    res.json({ firm: (await firms(id))[0] })
  })

  // Staff accounts, for support calls. Clients are the firm's own business and are only counted.
  r.get('/firms/:id/staff', async (req, res) => {
    const rows = await db.user.findMany({ where: { tenant_id: uuid(req.params.id, 'Company'), ...STAFF }, orderBy: [{ active: 'desc' }, { created_at: 'asc' }, { name: 'asc' }] })
    res.json({ staff: rows.map((u) => ({ id: u.id, name: u.name, email: u.email, role: ROLES[u.role].label, active: u.active, invited: !u.password_hash, lastLoginAt: u.last_login_at })) })
  })
  // For a lost or stolen device. Everyone, clients included, signs in again.
  r.post('/firms/:id/sign-out', async (req, res) => {
    const id = uuid(req.params.id, 'Company')
    await db.$transaction(async (c) => { const t = await lock(c, id); await signOut(c, id); await log(c, req, id, 'firm.sign_out', null, `Everyone in ${t.name} signed out`) })
    res.json({ ok: true })
  })

  // A new password or sign-in link for a managing partner who is locked out. Other staff are reset inside the firm.
  r.post('/firms/:id/partners/:userId/reset-access', async (req, res) => {
    const id = uuid(req.params.id, 'Company'), userId = uuid(req.params.userId, 'Partner')
    const mfa = req.body.resetMfa == null ? false : V.bool(req.body.resetMfa, 'resetMfa')
    const known = await db.user.findUnique({ where: { id: userId }, select: { email: true } }), hash = await chosen(req.body.password, known?.email)
    res.json(await db.$transaction(async (c) => {
      await lockFirm(c, id)
      const u = await lockUser(c, userId)
      if (u?.tenant_id !== id || u.role !== 'partner' || !u.active) fail('NOT_FOUND', 'Partner not found')
      const out = await give(c, u.id, hash, await resetAccess(c, u.id, { mfa }))
      await log(c, req, id, 'users.reset_access', u.id, `Reset access for ${u.name}${hash ? ' with a new password' : ''}${mfa ? ', including the authenticator app' : ''}`)
      return out
    }))
  })

  // Money received from firms. Recording a payment also sets the firm's plan and its new end date.
  r.get('/payments', async (req, res) => res.json({
    payments: (await db.payment.findMany({ include: { tenant: { select: { name: true } } }, orderBy: [{ paid_on: 'desc' }, { created_at: 'desc' }] })).map((p) => ({
      id: p.id, firmId: p.tenant_id, firm: p.tenant.name, paidOn: dayText(p.paid_on), amountPaise: Number(p.amount_paise), method: p.method, reference: p.reference, plan: p.plan, validUntil: dayText(p.valid_until), cancelledAt: p.cancelled_at,
    })),
  }))
  r.post('/firms/:id/payments', async (req, res) => {
    const id = uuid(req.params.id, 'Company'), b = req.body
    const p = { paid_on: day(V.date(b.paidOn, 'Paid on')), amount_paise: BigInt(V.whole(b.amountPaise, 'Amount', { min: 1 })), method: V.oneOf(b.method, 'payment method', METHODS), reference: V.text(b.reference, 'Reference', { max: 60, optional: true }), plan: V.oneOf(b.plan, 'plan', PLANS.slice(1)), valid_until: day(V.date(b.validUntil, 'Plan ends on')) }
    if (Date.parse(b.paidOn) > Date.now() + 864e5) fail('VALIDATION', 'The payment date is in the future')
    if (b.validUntil < b.paidOn) fail('VALIDATION', 'The plan must end after the payment date')
    await db.$transaction(async (c) => {
      const t = await lock(c, id)
      await c.payment.create({ data: { tenant_id: id, ...p } })
      await set(c, id, { plan: p.plan, valid_until: p.valid_until })
      await log(c, req, id, 'payment.record', null, `Payment recorded for ${t.name}`)
    })
    res.status(201).json({ firm: (await firms(id))[0] })
  })
  r.post('/payments/:id/cancel', async (req, res) => {
    await db.$transaction(async (c) => {
      const [p] = await c.payment.updateManyAndReturn({ where: { id: uuid(req.params.id, 'Payment'), cancelled_at: null }, data: { cancelled_at: new Date() } })
      if (!p) fail('NOT_FOUND', 'Payment not found, or already cancelled')
      await log(c, req, p.tenant_id, 'payment.cancel', null, 'Payment entry cancelled')
    })
    res.json({ ok: true })
  })

  // Messages shown at the top of the app to all staff, or to one firm's staff. GET /auth/me delivers them.
  r.get('/announcements', async (req, res) => res.json({
    announcements: (await db.announcement.findMany({ include: { tenant: { select: { name: true } } }, orderBy: { created_at: 'desc' }, take: 100 })).map((a) => ({
      id: a.id, message: a.message, firmId: a.tenant_id, firm: a.tenant?.name ?? null, endsOn: dayText(a.ends_on), createdAt: a.created_at, live: !a.ended_at && (!a.ends_on || a.ends_on >= today()),
    })),
  }))
  r.post('/announcements', async (req, res) => {
    const b = req.body, message = V.text(b.message, 'Message', { max: 300 }), endsOn = day(V.date(b.endsOn, 'Show until', { optional: true })), id = b.firmId ? uuid(b.firmId, 'Company') : null
    await db.$transaction(async (c) => {
      if (id) await lock(c, id)
      await c.announcement.create({ data: { tenant_id: id, message, ends_on: endsOn } })
      await log(c, req, id, 'announcement.post', null, `Announcement: ${message}`)
    })
    res.status(201).json({ ok: true })
  })
  r.post('/announcements/:id/end', async (req, res) => {
    await db.$transaction(async (c) => {
      const [a] = await c.announcement.updateManyAndReturn({ where: { id: uuid(req.params.id, 'Announcement'), ended_at: null }, data: { ended_at: new Date() } })
      if (!a) fail('NOT_FOUND', 'Announcement not found, or already taken down')
      await log(c, req, a.tenant_id, 'announcement.end', null, `Announcement taken down: ${a.message}`)
    })
    res.json({ ok: true })
  })

  // Sign-ins and account changes across the platform, newest first. Anything that names a firm's clients is left out.
  r.get('/activity', async (req, res) => {
    const before = typeof req.query.before === 'string' && /^\d{1,15}$/.test(req.query.before) ? req.query.before : null, firm = req.query.firm ? uuid(req.query.firm, 'Company') : null
    const rows = await db.auditEvent.findMany({
      where: { actor_role: { not: 'client' }, action: { not: { startsWith: 'clients.' } }, ...(before ? { id: { lt: BigInt(before) } } : {}), ...(firm ? { tenant_id: firm } : {}) },
      include: { tenant: { select: { name: true } }, actor: { select: { name: true } } }, orderBy: { id: 'desc' }, take: 51,
    })
    res.json({ events: rows.slice(0, 50).map((e) => ({ id: String(e.id), at: e.at, action: e.action, summary: e.summary, firm: e.tenant?.name ?? null, by: e.actor?.name ?? null })), more: rows.length > 50 })
  })
  return r
}
