// /api/v1/intake: the onboarding form a new client gets by email. Staff send it; the client answers with the link's token
// instead of an account. Their answers and papers go into the firm's data (clientForms, frontend/src/domain/intake.ts),
// and staff create the client from it on the Onboard screen (clients.create with formId).
import { Router, json, raw } from 'express'
import { FORM_MB, checkFormFile, docLabel } from '../../../frontend/src/domain/intake.ts'
import { mergeRoles } from '../../../frontend/src/domain/rbac.ts'
import { audit, ofFirm } from '../accounts.ts'
import { firmOf, signedIn } from '../auth.ts'
import { POLICY } from '../config.ts'
import { newToken, sha256 } from '../crypto.ts'
import { fail } from '../errors.ts'
import { appUrl, clientForm, tryMail } from '../mail.ts'
import { requirePerm } from '../rbac.ts'
import { attempt } from '../throttle.ts'
import * as V from '../validate.ts'
import { fromOf, typeOf } from './workspace.ts'
import type { NextFunction, Request, Response } from 'express'
import type { Ctx, FirmData } from '../types.ts'

type Link = { tenant_id: string; form_id: string; sent_by: string }

export function intakeRoutes(ctx: Ctx) {
  const { db, spaces } = ctx
  const r = Router()

  // Sends a new form (no formId), sends it again, or sends a filled-in one back with a note. `op` is that change in the
  // app's data (clients.sendIntake). The old link stops working.
  r.post('/send', signedIn(ctx), json({ limit: '50kb' }), async (req, res) => {
    const ops = Array.isArray(req.body?.ops) ? req.body.ops : [], op = ops[0]
    if (ops.length !== 1 || `${op?.group}.${op?.method}` !== 'clients.sendIntake') fail('VALIDATION', 'The request could not be read')
    requirePerm(req.user, 'clients.manage', 'send onboarding forms', await req.roles())
    await attempt(db, `client form mail ${req.user.id}`, POLICY.joinMails)
    const token = newToken(), link = { token_hash: sha256(token), expires_at: new Date(Date.now() + POLICY.joinDays * 86400000), sent_by: req.user.id }
    const f = await spaces.within(firmOf(req), async (tx, work) => {
      const actor = await tx.user.findUniqueOrThrow({ where: { id: req.user.id } }); const tenant_id = firmOf(req)
      requirePerm(actor, 'clients.manage', 'send onboarding forms', mergeRoles(work.space.state.roles))
      await work.run(actor, op, fromOf(req), true)
      const id = op.args?.[0]?.id, forms: FirmData[] = work.space.state.clientForms || []
      const form = (id ? forms.find((x) => x.id === id) : forms[0]) || fail('NOT_FOUND', 'Form not found') // a new form is put first
      await tx.clientForm.upsert({ where: { tenant_id_form_id: { tenant_id, form_id: form.id } }, create: { tenant_id, form_id: form.id, ...link }, update: link })
      await audit(tx, { tenantId: tenant_id, actor, action: 'client_form.send', summary: `Onboarding form link made for ${form.name}`, ip: req.ip })
      return form
    })
    const mail = await tryMail(clientForm({ firm: req.firm?.name || 'Your CA firm', name: f.name, email: f.email, docs: f.docs.map(docLabel), note: f.status === 'changes' ? f.note : '', link: `${appUrl()}/#/client-form?t=${token}`, days: POLICY.joinDays }))
    res.json({ formId: f.id, ...mail, ...(mail.emailed ? {} : { formToken: token }) }) // the link goes to the client, unless the email failed
  })

  // Everything below is for the client, who has only the link. It is checked before anything they send is read.
  const form = Router()
  form.use(async (req: Request, res: Response, next: NextFunction) => {
    await attempt(db, `client form ${req.ip}`, POLICY.joinTries)
    const token = req.get('x-form-token') || ''
    const f = /^[\w-]{20,100}$/.test(token) ? await db.clientForm.findUnique({ where: { token_hash: sha256(token) }, include: { tenant: { select: { active: true } } } }) : null
    if (!f || f.expires_at <= new Date() || !f.tenant.active) fail('NOT_FOUND', 'This link no longer works. Ask the firm to send you a new one.')
    res.locals.form = f
    next()
  })
  const of = (res: Response) => res.locals.form as Link
  const show = (f: Link) => spaces.within(f.tenant_id, (c, { space }) => space.attempt((api) => api.clients.intakeForm(f.form_id)))
  form.get('/', async (req, res) => { res.json({ form: await show(of(res)) }) })
  form.post('/', json({ limit: '20kb' }), async (req, res) => {
    const f = of(res)
    await spaces.within(f.tenant_id, (c, { space }) => space.attempt((api) => api.clients.submitIntake(f.form_id, req.body || {}), fromOf(req)))
    res.json({ form: await show(f) })
  })
  form.post('/files/:key', async (req, res, next) => { if (!(await show(of(res))).open) fail('INVALID_TRANSITION', 'This form has already been sent'); next() }, raw({ type: () => true, limit: `${FORM_MB + 1}mb` }), async (req, res) => {
    const f = of(res), data: Buffer<ArrayBuffer> = Buffer.isBuffer(req.body) ? req.body as Buffer<ArrayBuffer> : Buffer.alloc(0)
    const name = V.text(req.query.name, 'File name', { max: 200 }), bad = checkFormFile({ name, size: data.length })
    if (bad) fail('VALIDATION', bad)
    const type = typeOf(name, data), mine = ofFirm(f.tenant_id), hash = sha256(data)
    // saved under the person who sent the form, because the client has no account yet
    const { id } = await db.file.create({ data: { ...mine, user_id: f.sent_by, name, type, size: data.length, sha256: hash, data }, select: { id: true } })
    try {
      await spaces.within(f.tenant_id, async (c, { space }) => {
        const old = space.attempt((api) => api.clients.saveIntakeDoc(f.form_id, req.params.key, { id, name, size: data.length, sha256: hash }), fromOf(req))
        if (V.isUuid(old)) await c.file.deleteMany({ where: { id: old, ...mine } })
      })
    } catch (e) { await db.file.deleteMany({ where: { id, ...mine } }); throw e }
    res.status(201).json({ form: await show(f) })
  })
  r.use('/form', form)
  return r
}
