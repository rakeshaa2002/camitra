// /api/v1/clients: a firm's clients and their portal sign-in. The managing partner manages them; a client sees only itself.
import { Router } from 'express'
import { fail } from '../errors.ts'
import { mergeRoles } from '../../../frontend/src/domain/rbac.ts'
import { requirePerm } from '../rbac.ts'
import * as V from '../validate.ts'
import { addPerson, audit, ofFirm, clientCards, closeSessions, lockFirm, lockUser, resetAccess } from '../accounts.ts'
import { firmOf, signedIn } from '../auth.ts'
import { signInLink } from '../admin.ts'
import { portalInvite, sendMail, mailOn } from '../mail.ts'
import { fromOf } from './workspace.ts'
import type { Request } from 'express'
import type { Ctx, Tx, User } from '../types.ts'

type Log = (action: string, targetId: string, summary: string) => ReturnType<typeof audit>
type Contact = { name: string; email: string; phone: string }

export function clientRoutes(ctx: Ctx) {
  const { db, spaces } = ctx
  const r = Router()
  r.use(signedIn(ctx))
  const list = (req: Request, id: string | null) => clientCards(db, firmOf(req), id || undefined)

  // Runs a change with the firm locked and the actor's rights checked again, like account changes in users.js.
  // `ops` may hold the new client's record (clients.create), saved together with its sign-in, or neither.
  const change = <T>(req: Request, fn: (c: Tx, actor: User, log: Log) => Promise<T>) => spaces.within(firmOf(req), async (c, work) => {
    await lockFirm(c, firmOf(req))
    const actor = await c.user.findUniqueOrThrow({ where: { id: req.user.id } })
    requirePerm(actor, 'clients.manage', 'manage client sign-ins', mergeRoles(work.space.state.roles))
    for (const op of Array.isArray(req.body.ops) ? req.body.ops.slice(0, 1) : []) { // first, so the sign-in finds its client
      if (`${op?.group}.${op?.method}` !== 'clients.create') fail('VALIDATION', 'Only a new client can be saved with a sign-in')
      await work.run(actor, op, fromOf(req))
    }
    const done = await fn(c, actor, (action, targetId, summary) => audit(c, { tenantId: actor.tenant_id, actor, action, targetId, summary, ip: req.ip }))
    const made = (done as { id?: string } | undefined)?.id
    await work.people(made && typeof req.body.entityId === 'string' ? { [made]: req.body.entityId } : {})
    return done
  })
  const contact = (b: Record<string, unknown>): Contact => ({ name: V.text(b.contactName, 'Contact name'), email: V.email(b.email), phone: V.text(b.phone, 'Phone', { max: 20, optional: true }) })
  const signIn = async (c: Tx, actor: User, id: string) => {
    const u = V.isUuid(id) && await c.user.findFirst({ where: { client_id: id, ...ofFirm(actor.tenant_id) }, select: { id: true } })
    return u ? lockUser(c, u.id) : fail('NOT_FOUND', 'Client not found')
  }
  const taken = (): never => fail('DUPLICATE', 'An account with this email already exists')
  // Emails the client their link, once the change is saved. A failed email does not undo it: the link is shown instead.
  const mail = async (req: Request, p: Contact, invite: { inviteToken: string }) => {
    if (!mailOn()) return { emailed: false }
    try {
      return { emailed: await sendMail(portalInvite({ firm: req.firm?.name || 'Your CA firm', name: p.name, email: p.email, link: signInLink(invite) })) }
    } catch (e) {
      console.error('[mail]', (e as Error).message)
      return { emailed: false, emailError: 'The email could not be sent. Copy the link and send it yourself.' }
    }
  }

  r.get('/', async (req, res) => {
    if (req.user.role !== 'client') requirePerm(req.user, 'clients.manage', 'see client sign-ins', await req.roles())
    res.json({ clients: await list(req, req.user.client_id) })
  })

  // A client with its first sign-in. `entityId` is the client in the app's data that it belongs to; without it, one with
  // the same name is used, or a new one is made. The invite token is returned once.
  r.post('/', async (req, res) => {
    requirePerm(req.user, 'clients.manage', 'manage client sign-ins', await req.roles())
    const name = V.text(req.body.name, 'Client name', { max: 200 }), type = V.text(req.body.type, 'Type', { max: 40, optional: true }), state = V.stateCode(req.body.stateCode), p = contact(req.body)
    const { id, invite } = await change(req, async (c, actor, log) => {
      const made = await c.client.create({ data: { tenant_id: firmOf(req), name, type, state_code: state } })
      const u = await addPerson(c, { tenant_id: actor.tenant_id, client_id: made.id, ...p, role: 'client', title: 'Client' })
      if (!u) return taken()
      await log('clients.sign_in', u.id, `Portal sign-in created for ${name} (${p.name})`)
      return { id: made.id, invite: await resetAccess(c, u.id) }
    })
    res.status(201).json({ client: (await list(req, id))[0], ...invite, ...await mail(req, p, invite) })
  })

  // A new link, also for a new contact person or after the sign-in was turned off. The old password stops working.
  r.post('/:id/sign-in', async (req, res) => {
    requirePerm(req.user, 'clients.manage', 'manage client sign-ins', await req.roles())
    const p = contact(req.body)
    const invite = await change(req, async (c, actor, log) => {
      const u = await signIn(c, actor, req.params.id)
      if (await c.user.count({ where: { email: p.email, id: { not: u.id } } })) taken()
      await c.user.update({ where: { id: u.id }, data: { ...p, active: true } })
      await log('clients.sign_in', u.id, `New portal sign-in link for ${p.name}`)
      return resetAccess(c, u.id, { mfa: true }) // the authenticator may belong to the previous contact
    })
    res.json({ client: (await list(req, req.params.id))[0], ...invite, ...await mail(req, p, invite) })
  })
  r.post('/:id/sign-in/off', async (req, res) => {
    await change(req, async (c, actor, log) => {
      const u = await signIn(c, actor, req.params.id)
      await c.user.update({ where: { id: u.id }, data: { active: false } })
      await closeSessions(c, u.id)
      await c.invite.deleteMany({ where: { user_id: u.id } })
      await log('clients.sign_in_off', u.id, `Portal sign-in turned off for ${u.name}`)
    })
    res.json({ client: (await list(req, req.params.id))[0] })
  })
  return r
}
