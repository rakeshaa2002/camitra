// /api/v1/joining: the form a new joiner gets by email. HR sends it; the joiner answers with the link's token instead of an
// account. Their answers and papers go into the candidate record (frontend/src/domain/joining.ts), which HR verifies.
// Their staff account is made afterwards by POST /users, which emails the sign-in.
import { Router, json, raw } from 'express'
import { JOIN_MB, checkJoinFile } from '../../../frontend/src/domain/joining.ts'
import { mergeRoles } from '../../../frontend/src/domain/rbac.ts'
import { audit, ofFirm } from '../accounts.ts'
import { firmOf, signedIn } from '../auth.ts'
import { POLICY } from '../config.ts'
import { newToken, sha256 } from '../crypto.ts'
import { fail } from '../errors.ts'
import { appUrl, joiningForm, tryMail } from '../mail.ts'
import { requirePerm } from '../rbac.ts'
import { attempt } from '../throttle.ts'
import * as V from '../validate.ts'
import { fromOf, typeOf } from './workspace.ts'
import type { NextFunction, Request, Response } from 'express'
import type { Ctx, FirmData } from '../types.ts'

type Form = { tenant_id: string; candidate_id: string; sent_by: string }
// The person may be added in the same request. Nothing else can be saved with a form.
const OPS = ['hrlife.addCandidate', 'hrlife.sendForm']

export function joiningRoutes(ctx: Ctx) {
  const { db, spaces } = ctx
  const r = Router()

  // Sends the form, or sends it again. `ops` is the same change in the app's data. The old link stops working.
  r.post('/send', signedIn(ctx), json({ limit: '50kb' }), async (req, res) => {
    const id = V.text(req.body?.candidateId, 'Candidate', { max: 60 }), ops = Array.isArray(req.body.ops) ? req.body.ops : []
    if (ops.length > 2 || ops.some((op: FirmData) => !OPS.includes(`${op?.group}.${op?.method}`)) || ops.at(-1)?.method !== 'sendForm' || ops.at(-1).args?.[0] !== id) fail('VALIDATION', 'The request could not be read')
    requirePerm(req.user, 'people.manage', 'send joining forms', await req.roles())
    await attempt(db, `joining mail ${req.user.id}`, POLICY.joinMails)
    const token = newToken(), link = { token_hash: sha256(token), expires_at: new Date(Date.now() + POLICY.joinDays * 86400000), sent_by: req.user.id }
    const c = await spaces.within(firmOf(req), async (tx, work) => {
      const actor = await tx.user.findUniqueOrThrow({ where: { id: req.user.id } }); const tenant_id = firmOf(req)
      requirePerm(actor, 'people.manage', 'send joining forms', mergeRoles(work.space.state.roles))
      for (const op of ops) await work.run(actor, op, fromOf(req), op.method === 'sendForm')
      const { name, email, position, joinDate, form } = work.space.state.candidates.find((x: FirmData) => x.id === id) || fail('NOT_FOUND', 'Candidate not found')
      await tx.joiningForm.upsert({ where: { tenant_id_candidate_id: { tenant_id, candidate_id: id } }, create: { tenant_id, candidate_id: id, ...link }, update: link })
      await audit(tx, { tenantId: tenant_id, actor, action: 'joining.send', summary: `Joining form link made for ${name}`, ip: req.ip })
      return { name, email, position, joinDate, note: form.note }
    })
    res.json({ joinToken: token, ...await tryMail(joiningForm({ firm: req.firm?.name || 'Your new firm', ...c, link: `${appUrl()}/#/join?t=${token}`, days: POLICY.joinDays })) })
  })

  // Everything below is for the joiner, who has only the link. It is checked before anything they send is read.
  const form = Router()
  form.use(async (req: Request, res: Response, next: NextFunction) => {
    await attempt(db, `joining ${req.ip}`, POLICY.joinTries)
    const token = req.get('x-join-token') || ''
    const f = /^[\w-]{20,100}$/.test(token) ? await db.joiningForm.findUnique({ where: { token_hash: sha256(token) }, include: { tenant: { select: { active: true } } } }) : null
    if (!f || f.expires_at <= new Date() || !f.tenant.active) fail('NOT_FOUND', 'This link no longer works. Ask the firm to send you a new one.')
    res.locals.form = f
    next()
  })
  const of = (res: Response) => res.locals.form as Form
  const show = (f: Form) => spaces.within(f.tenant_id, (c, { space }) => space.attempt((api) => api.hrlife.joinForm(f.candidate_id)))
  form.get('/', async (req, res) => { res.json({ form: await show(of(res)) }) })
  form.post('/', json({ limit: '20kb' }), async (req, res) => {
    const f = of(res)
    await spaces.within(f.tenant_id, (c, { space }) => space.attempt((api) => api.hrlife.submitJoinForm(f.candidate_id, req.body || {}), fromOf(req)))
    res.json({ form: await show(f) })
  })
  form.post('/files/:key', async (req, res, next) => { if (!(await show(of(res))).open) fail('INVALID_TRANSITION', 'This form has already been sent'); next() }, raw({ type: () => true, limit: `${JOIN_MB + 1}mb` }), async (req, res) => {
    const f = of(res), data: Buffer<ArrayBuffer> = Buffer.isBuffer(req.body) ? req.body as Buffer<ArrayBuffer> : Buffer.alloc(0)
    const name = V.text(req.query.name, 'File name', { max: 200 }), bad = checkJoinFile({ name, size: data.length })
    if (bad) fail('VALIDATION', bad)
    const type = typeOf(name, data), mine = ofFirm(f.tenant_id)
    // saved under the HR person who sent the form, because the joiner has no account
    const { id } = await db.file.create({ data: { ...mine, user_id: f.sent_by, name, type, size: data.length, sha256: sha256(data), data }, select: { id: true } })
    try {
      await spaces.within(f.tenant_id, async (c, { space }) => {
        const old = space.attempt((api) => api.hrlife.saveJoinDoc(f.candidate_id, req.params.key, { id, name, size: data.length }), fromOf(req))
        if (V.isUuid(old)) await c.file.deleteMany({ where: { id: old, ...mine } })
      })
    } catch (e) { await db.file.deleteMany({ where: { id, ...mine } }); throw e }
    res.status(201).json({ form: await show(f) })
  })
  r.use('/form', form)
  return r
}
