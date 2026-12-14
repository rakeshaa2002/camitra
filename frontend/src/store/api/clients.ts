// Clients: onboarding (zero-touch ingestion with human verification), protected fields, magic links,
// communications with consent checks (blueprint §5, §10, §16).
import { fail } from '../../domain/errors.ts'
import { requirePerm, requireEntity, can } from '../../domain/rbac.ts'
import { isPan, isGstin, isTan, isCin, isLlpin } from '../../lib/validate.ts'
import { CLIENT_CHANNELS, SEND_CHANNELS, channelMessages, unanswered } from '../../domain/comms.ts'
import { containsPii } from '../../domain/chatbot.ts'
import { uid } from '../../lib/rng.ts'
import { SERVICES } from '../../data/templates.ts'
import { coversCategory } from '../../data/seed/entities.ts'
import { handlerOf, pathOf } from '../../domain/route.ts'
import { isOpen, reassign } from '../../domain/tasks.ts'
import { createEngagement, newClient, defaultTeam, generateForEntity, withPreparer, portalToken, chatExtra } from './helpers.ts'
import * as I from '../../domain/intake.ts'
import { scanVerdict, RESTRICTED_CATEGORIES } from '../../domain/documents.ts'
const RESTRICTED_CATEGORIES_OF = (c) => (RESTRICTED_CATEGORIES.includes(c) ? 'restricted' : 'confidential')
import type { Ctx } from '../../types.ts'

export function clientsApi(ctx: Ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  const ent = (d, id) => d.entities.find((e) => e.id === id) || fail('NOT_FOUND', 'Client not found')

  // the junior and the partner chosen for a client
  const checkTeam = (d, { preparerId, partnerId }) => {
    const ok = (id, fn) => d.users.some((x) => x.id === id && x.active !== false && fn(x))
    if (preparerId && !ok(preparerId, (x) => can(x, 'tasks.file'))) fail('VALIDATION', 'Choose an active staff member who does client work')
    if (partnerId && !ok(partnerId, (x) => ['ca', 'partner'].includes(x.role))) fail('VALIDATION', 'Choose an active partner')
  }

  return {
    // Who looks after a client. The senior and the manager are the ones the junior reports to.
    setTeam(actorId, entityId, { preparerId, partnerId, moveTasks = true }: { preparerId?: any; partnerId?: any; moveTasks?: boolean } = {}) {
      return tx(actorId, 'client.team', (d, u) => {
        requirePerm(u, 'tasks.assign', 'change who looks after a client')
        const e = ent(d, entityId); requireEntity(d, u, entityId)
        if (!preparerId || !partnerId) fail('VALIDATION', 'Choose the junior and the partner')
        checkTeam(d, { preparerId, partnerId })
        if (d.conflicts.some((c) => c.userId === preparerId && c.entityId === entityId)) fail('VALIDATION', 'This person has a conflict of interest with this client')
        const jobs = d.engagements.filter((g) => g.entityId === entityId && g.status === 'active')
        if (!jobs.length) fail('VALIDATION', 'Add a service for this client first')
        const name = (id) => d.users.find((x) => x.id === id)?.name || '—'
        const before = handlerOf(d, entityId); const was = new Set([before, ...jobs.map((g) => g.team?.preparer)])
        for (const g of jobs) { g.team = { ...withPreparer(d, g.team || {}, preparerId), approver: partnerId }; g.partnerId = partnerId }
        e.partnerId = partnerId
        const moved = d.tasks.filter((t) => moveTasks && t.entityId === entityId && isOpen(t) && !['ready_for_review', 'approved'].includes(t.status) && was.has(t.assigneeId) && t.assigneeId !== preparerId)
        for (const t of moved) reassign(t, preparerId, u, { now: now(), reason: `${name(preparerId)} now looks after ${e.tradeName}` })
        for (const t of d.tasks) if (t.entityId === entityId && isOpen(t)) Object.assign(t, pathOf(d, t))
        if (preparerId !== u.id && (before !== preparerId || moved.length)) notify(d, preparerId, { type: 'task', title: `You now look after ${e.tradeName}`, body: moved.length ? `${moved.length} open task(s) moved to you by ${u.name}` : `Given to you by ${u.name}`, link: `/clients/${entityId}` })
        return done({ moved: moved.length }, { target: { type: 'client', id: entityId, label: e.tradeName }, entityId, summary: `${e.tradeName}: ${name(preparerId)} looks after the client, partner ${name(partnerId)}; ${moved.length} task(s) moved`, before: { preparer: before }, after: { preparer: preparerId, partner: partnerId } })
      })
    },
    // ── client onboarding form (domain/intake.ts) ──
    // Sends the form, sends it again, or sends a filled-in one back with what to change. With the backend this runs only
    // together with the email (routes/intake.ts). Returns the form's id.
    sendIntake(actorId, { id = '', note = '', ...req }: { id?: string; note?: string; name?: string; email?: string; phone?: string; business?: string; type?: string; docs?: string[] } = {}) {
      return tx(actorId, 'client.form_send', (d, u) => {
        requirePerm(u, 'clients.manage', 'send onboarding forms')
        d.clientForms ||= []
        let f = id ? d.clientForms.find((x) => x.id === id) || fail('NOT_FOUND', 'Form not found') : null
        if (f && ['approved', 'cancelled'].includes(f.status)) fail('INVALID_TRANSITION', 'This form is closed')
        const back = f && ['submitted', 'changes'].includes(f.status)
        const why = String(note || '').replace(/\s+/g, ' ').trim() || (f?.status === 'changes' ? f.note : '')
        if (back && !why) fail('VALIDATION', 'Write what the client needs to change')
        if (why.length > 500) fail('VALIDATION', 'Keep the note under 500 characters')
        if (!f) {
          const r = I.cleanRequest(req)
          if (d.clientForms.some((x) => x.email === r.email && I.formIsOpen(x))) fail('DUPLICATE', `A form is already waiting for ${r.email}`)
          f = { id: uid('cf'), ...r, status: 'sent', note: '', details: {}, files: {}, sentBy: u.id, sentAt: now(), history: [] }
          d.clientForms.unshift(f)
        } else Object.assign(f, { status: back ? 'changes' : 'sent', note: back ? why : '', sentAt: now(), sentBy: u.id })
        f.history.push({ at: now(), by: u.id, text: back ? `Sent back: ${why}` : f.history.length ? 'Form sent again' : 'Form sent' })
        return done(f.id, { target: { type: 'client_form', id: f.id, label: f.business || f.name }, summary: `Onboarding form ${back ? 'sent back for changes' : 'sent'} to ${f.name}` })
      })
    },
    cancelIntake(actorId, id) {
      return tx(actorId, 'client.form_cancel', (d, u) => {
        requirePerm(u, 'clients.manage', 'cancel onboarding forms')
        const f = (d.clientForms || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Form not found')
        if (['approved', 'cancelled'].includes(f.status)) fail('INVALID_TRANSITION', 'This form is already closed')
        f.status = 'cancelled'; f.history.push({ at: now(), by: u.id, text: 'Cancelled' })
        return done(true, { target: { type: 'client_form', id: f.id, label: f.business || f.name }, summary: `Onboarding form for ${f.name} cancelled` })
      })
    },
    // The client's side. They have no account: the link they were emailed is checked before these run.
    intakeForm(id) {
      const d = ctx.db(); const f = (d.clientForms || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Form not found'); const open = I.formIsOpen(f)
      return {
        firm: d.firm.name, name: f.name, email: f.email, open, status: f.status, note: open ? f.note : '', asked: f.docs,
        details: open ? { contactName: f.name, phone: f.phone || '', legalName: f.business, type: f.type, stateCode: d.firm.stateCode, ...f.details } : {},
        files: open ? Object.fromEntries(Object.entries<any>(f.files).map(([k, x]) => [k, x.name])) : {},
      }
    },
    // Returns the id of the file it replaces.
    saveIntakeDoc(id, key, file) {
      return tx('system', 'client.form_file', (d) => {
        const f = (d.clientForms || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Form not found')
        if (!I.formIsOpen(f)) fail('INVALID_TRANSITION', 'This form has already been sent')
        if (!f.docs.includes(key) && key !== I.OTHER_DOC) fail('VALIDATION', 'Unknown document')
        const bad = I.checkFormFile(file); if (bad) fail('VALIDATION', bad)
        const old = f.files[key]?.fileId || null
        f.files[key] = { fileId: file.id || null, name: String(file.name).slice(0, 200), size: file.size, sha256: file.sha256 || '', at: now() }
        return done(old, { target: { type: 'client_form', id: f.id, label: f.business || f.name }, summary: `${f.name} uploaded: ${I.docLabel(key)}` })
      })
    },
    submitIntake(id, input) {
      return tx('system', 'client.form_submit', (d) => {
        const f = (d.clientForms || []).find((x) => x.id === id) || fail('NOT_FOUND', 'Form not found')
        if (!I.formIsOpen(f)) fail('INVALID_TRANSITION', 'This form has already been sent')
        const details = I.cleanAnswers(input)
        const missing = f.docs.filter((k) => !f.files[k]).map(I.docLabel)
        if (missing.length) fail('VALIDATION', `Still to upload: ${missing.join(', ')}`)
        if (input?.agree !== true) fail('VALIDATION', 'Tick the box to confirm your details are correct')
        Object.assign(f, { status: 'submitted', note: '', submittedAt: now(), details, business: details.legalName })
        f.history.push({ at: now(), by: 'system', text: 'Form received' })
        const tell = new Set([f.sentBy, ...d.users.filter((x) => x.active !== false && x.role === 'partner').map((x) => x.id)])
        for (const who of tell) if (d.users.some((x) => x.id === who)) notify(d, who, { type: 'approval', title: `Onboarding form received — ${details.legalName}`, body: 'Check the details and documents, then create the client', link: `/clients?tab=forms&form=${f.id}` })
        return done(true, { target: { type: 'client_form', id: f.id, label: details.legalName }, summary: `${details.legalName} sent their onboarding form` })
      })
    },
    create(actorId, f, { provenance = [], services = [], formId = '' }: { provenance?: any[]; services?: string[]; formId?: string } = {}) {
      return tx(actorId, 'client.create', (d, u) => {
        requirePerm(u, 'clients.manage', 'onboard clients')
        const form = formId ? (d.clientForms || []).find((x) => x.id === formId) || fail('NOT_FOUND', 'Form not found') : null
        if (form && form.status !== 'submitted') fail('INVALID_TRANSITION', 'This form is not waiting to be checked')
        if (!f.legalName?.trim()) fail('VALIDATION', 'Legal name is required')
        if (f.pan && !isPan(f.pan)) fail('VALIDATION', 'PAN format is invalid')
        if (f.gstin && !isGstin(f.gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        if (f.tan && !isTan(f.tan)) fail('VALIDATION', 'TAN format is invalid')
        if (f.cin && !isCin(f.cin)) fail('VALIDATION', 'CIN format is invalid')
        if (f.llpin && !isLlpin(f.llpin)) fail('VALIDATION', 'LLPIN format is invalid')
        if (f.pan && d.entities.some((e) => e.pan === f.pan)) fail('DUPLICATE', 'A client with this PAN already exists')
        checkTeam(d, f)
        const unverified = provenance.filter((p) => p.confidence < 0.9 && !p.verified)
        if (unverified.length) fail('VALIDATION', `Verify low-confidence fields first: ${unverified.map((p) => p.label).join(', ')}`)
        const e = {
          ...newClient(d, f, { today: today(), now: now() }),
          ingestion: { at: now(), by: u.id, fields: provenance.map((p) => ({ key: p.key, label: p.label, value: p.value, confidence: p.confidence, source: p.source, verified: !!p.verified, edited: !!p.edited })) },
        }
        d.entities.push(e)
        if (form) {
          for (const [key, x] of Object.entries<any>(form.files)) {
            const at = now(), category = I.FORM_DOCS[key]?.category || 'Other'
            d.documents.push({
              id: uid('d'), entityId: e.id, folder: I.FORM_FOLDER, category, title: I.docLabel(key), docType: null, period: '', sensitivity: RESTRICTED_CATEGORIES_OF(category), retentionYears: 8, expiresOn: null, requestId: null, taskId: null, tags: ['onboarding form'], ocrText: '',
              versions: [{ v: 1, fileName: x.name, size: x.size, mime: '', sha256: x.sha256 || '', at, by: form.sentBy, byType: 'client', scan: scanVerdict(x.name), note: 'Sent with the onboarding form', ...(x.fileId ? { fileId: String(x.fileId) } : {}) }],
              verified: { v: 1, by: u.id, at },
            })
          }
          Object.assign(form, { status: 'approved', entityId: e.id, approvedBy: u.id, approvedAt: now() })
          form.history.push({ at: now(), by: u.id, text: `Checked and approved; client created` })
        }
        for (const s of services) createEngagement(d, e, s, { fee: SERVICES[s]?.fee, team: defaultTeam(s, null, d, { entity: e, preparerId: f.preparerId, partnerId: f.partnerId }), partnerId: e.partnerId, now: now() })
        const gen = generateForEntity(d, e, { today: today(), now: now(), coversCategory })
        for (const t of gen.tasks) notify(d, t.assigneeId, { type: 'task', title: `New client task: ${t.title}`, body: e.tradeName, link: `/work/task/${t.id}` })
        return done({ entityId: e.id, obligations: gen.obligations, tasks: gen.tasks.length }, { target: { type: 'client', id: e.id, label: e.legalName }, entityId: e.id, summary: `Client onboarded from ${form ? 'their onboarding form' : provenance.length ? `${new Set(provenance.map((p) => p.source.split(' · ')[0])).size} document(s) — ${provenance.length} extracted fields verified` : 'manual entry'}; ${gen.obligations} obligations mapped from rule set`, after: { pan: e.pan ? `${e.pan.slice(0, 3)}•••` : '', gstin: e.gstins[0]?.gstin ? 'set' : 'none' } })
      })
    },
    // POST /api/clients/{id}/engagements — add a service: engagement + recurring obligations + near-term tasks
    addEngagement(actorId, entityId, { service, fee, billingTerms = '', notes = '' }) {
      return tx(actorId, 'engagement.create', (d, u) => {
        requirePerm(u, 'clients.manage', 'add engagements')
        const e = ent(d, entityId); requireEntity(d, u, entityId)
        if (!SERVICES[service]) fail('VALIDATION', 'Choose a service')
        if (d.engagements.some((g) => g.entityId === entityId && g.service === service && g.status === 'active')) fail('DUPLICATE', `${SERVICES[service].name} is already an active engagement`)
        const amount = Math.round(Number(fee) || 0)
        if (amount < 0) fail('VALIDATION', 'Fee cannot be negative')
        const g: any = createEngagement(d, e, service, { fee: amount || SERVICES[service].fee, team: defaultTeam(service, null, d, { entity: e }), partnerId: e.partnerId, now: now() })
        if (billingTerms) g.billingTerms = billingTerms
        if (notes) g.notes = notes
        if (e.status === 'former') { e.status = 'active'; delete e.leftOn; delete e.leftReason }
        const gen = generateForEntity(d, e, { today: today(), now: now(), coversCategory })
        for (const t of gen.tasks) notify(d, t.assigneeId, { type: 'task', title: `New task: ${t.title}`, body: e.tradeName, link: `/work/task/${t.id}` })
        return done({ engagementId: g.id, tasks: gen.tasks.length }, { target: { type: 'engagement', id: g.id, label: g.name }, entityId, summary: `Engagement added: ${g.name} for ${e.tradeName} — ₹${g.fee.toLocaleString('en-IN')} ${g.frequency}; ${gen.tasks.length} task(s) generated` })
      })
    },
    endEngagement(actorId, engagementId, { reason, endDate }: { reason: any; endDate?: any }) {
      return tx(actorId, 'engagement.end', (d, u) => {
        requirePerm(u, 'clients.manage', 'end engagements')
        const g = d.engagements.find((x) => x.id === engagementId) || fail('NOT_FOUND', 'Engagement not found')
        requireEntity(d, u, g.entityId)
        if (g.status !== 'active') fail('INVALID_TRANSITION', 'Engagement is not active')
        if (!reason?.trim()) fail('VALIDATION', 'Record why the engagement is ending')
        const end = endDate || today()
        const open = d.tasks.filter((t) => t.engagementId === g.id && !['filed', 'completed', 'archived'].includes(t.status))
        g.status = 'ended'; g.end = end; g.endReason = reason.trim()
        // keep history; future obligations of an ended service no longer generate tasks
        const e = ent(d, g.entityId); e.services = e.services.filter((s) => s !== g.service || d.engagements.some((x) => x.id !== g.id && x.entityId === e.id && x.service === s && x.status === 'active'))
        if (!d.engagements.some((x) => x.entityId === e.id && x.status === 'active')) { e.status = 'former'; e.leftOn = end; e.leftReason = reason.trim() }
        return done({ openTasks: open.length }, { target: { type: 'engagement', id: g.id, label: g.name }, entityId: g.entityId, summary: `Engagement ended: ${g.name} (${reason.trim()}) — ${open.length} open task(s) left for the team to close or archive`, before: { status: 'active' }, after: { status: 'ended', end } })
      })
    },
    update(actorId, id, patch) {
      return tx(actorId, 'client.update', (d, u) => {
        requirePerm(u, 'clients.manage', 'edit client masters')
        const e = ent(d, id)
        const before = {}; const after = {}
        for (const k of ['legalName', 'tradeName', 'address', 'city', 'industry', 'tan', 'cin', 'llpin']) if (k in patch && patch[k] !== e[k]) { before[k] = e[k]; after[k] = patch[k]; e[k] = patch[k] }
        if (patch.tan && !isTan(patch.tan)) fail('VALIDATION', 'TAN format is invalid')
        return done(true, { target: { type: 'client', id }, entityId: id, summary: `Client master updated: ${Object.keys(after).join(', ') || 'no changes'}`, before, after })
      })
    },
    addGstin(actorId, id, { gstin, frequency = 'monthly' }) {
      return tx(actorId, 'client.gstin', (d, u) => {
        requirePerm(u, 'clients.manage', 'edit registrations')
        const e = ent(d, id)
        if (!isGstin(gstin)) fail('VALIDATION', 'GSTIN format or checksum is invalid')
        if (gstin.slice(2, 12) !== e.pan && e.pan) fail('VALIDATION', 'GSTIN does not belong to this PAN')
        if (e.gstins.some((g) => g.gstin === gstin)) fail('DUPLICATE', 'GSTIN already added')
        e.gstins.push({ gstin, stateCode: gstin.slice(0, 2), frequency, primary: false })
        return done(true, { target: { type: 'client', id }, entityId: id, summary: `Additional GST registration added (${gstin.slice(0, 2)} — ${frequency})` })
      })
    },
    revealSecret(actorId, entityId, vaultId, reason) {
      return tx(actorId, 'vault.reveal', (d, u) => {
        requirePerm(u, 'vault.view', 'reveal portal credentials')
        requireEntity(d, u, entityId)
        if (!reason?.trim()) fail('VALIDATION', 'State why you need the credential — it is logged')
        const v = ent(d, entityId).vault.find((x) => x.id === vaultId) || fail('NOT_FOUND', 'Credential not found')
        return done({ username: v.username, secret: v.secret, ttlSec: 30 }, { target: { type: 'vault', id: vaultId, label: v.portal }, entityId, summary: `Revealed ${v.portal} credential — reason: ${reason}` })
      })
    },
    revealId(actorId, entityId, field) {
      return tx(actorId, 'client.reveal_id', (d, u) => {
        requirePerm(u, 'clients.reveal', 'view full identifiers')
        requireEntity(d, u, entityId)
        const e = ent(d, entityId)
        const value = field === 'gstin' ? e.gstins.map((g) => g.gstin).join(', ') : field === 'bank' ? e.banks.map((b) => `${b.bank} ${b.acc} (${b.ifsc})`).join('; ') : e[field]
        return done(value, { target: { type: 'client', id: entityId }, entityId, summary: `Viewed full ${field.toUpperCase()} of ${e.tradeName}` })
      })
    },
    sendMagicLink(actorId, entityId) {
      return tx(actorId, 'portal.invite', (d, u) => {
        requirePerm(u, 'documents.request', 'invite clients to the portal')
        requireEntity(d, u, entityId)
        const e = ent(d, entityId)
        const c = e.contacts?.[0] || fail('VALIDATION', 'Add a contact first')
        let user = d.users.find((x) => x.role === 'client' && x.entityId === entityId)
        if (!user) { user = { id: uid('c'), name: c.name, role: 'client', title: `${c.designation}, ${e.tradeName}`, entityId, contactId: c.id, email: c.email, phone: c.phone, active: true, status: 'active' }; d.users.push(user) }
        const token = portalToken()
        d.portalLinks.push({ token, entityId, userId: user.id, createdAt: now(), expiresAt: now() + 30 * 86400000, createdBy: u.id, lastUsedAt: null, channel: c.whatsappConsent?.given ? 'whatsapp' : 'email' })
        comm(d, { entityId, channel: c.whatsappConsent?.given ? 'whatsapp' : 'email', from: u.id, body: `Your secure ${d.firm.shortName} link (no password, OTP on your phone): ${token}`, template: 'magic_link', auto: true })
        return done(token, { target: { type: 'client', id: entityId }, entityId, summary: `Magic-link portal invite sent to ${c.name} via ${c.whatsappConsent?.given ? 'WhatsApp' : 'email'} (valid 30 days)` })
      })
    },
    sendMessage(actorId, { entityId, channel, body = '', subject = '', taskId = null, file = null, replyTo = null }) {
      return tx(actorId, 'comm.send', (d, u) => {
        requirePerm(u, 'comms.view', 'send messages to clients')
        requireEntity(d, u, entityId)
        if (!SEND_CHANNELS.includes(channel)) fail('VALIDATION', 'Choose WhatsApp, email, the portal or an internal note')
        if (file && channel !== 'portal') fail('VALIDATION', 'Files can be sent only in the client chat')
        const more: any = chatExtra({ file, replyTo }, (id) => channelMessages(d, entityId, channel).some((m) => m.id === id))
        if (!body?.trim() && !more.file) fail('VALIDATION', 'Message is empty')
        if (containsPii(`${subject} ${body}`)) fail('VALIDATION', 'Do not put PAN or Aadhaar numbers in messages or notes')
        const e = ent(d, entityId)
        const c = e.contacts?.[0]
        if (channel === 'whatsapp' && !c?.whatsappConsent?.given) fail('CONSENT', `${c?.name || 'Client'} has not consented to WhatsApp (or opted out) — use email or the portal`)
        const m = comm(d, { entityId, taskId, channel, from: u.id, body: body.trim(), subject, status: channel === 'note' ? 'logged' : 'sent' })
        Object.assign(m, more)
        return done(m.id, { target: { type: 'client', id: entityId }, entityId, summary: channel === 'note' ? `Internal note added for ${e.tradeName}` : `${channel} message sent to ${e.tradeName}` })
      })
    },
    // The client's last messages on a channel need no answer (e.g. "Thanks").
    noReplyNeeded(actorId, entityId, channel) {
      return tx(actorId, 'comm.no_reply', (d, u) => {
        requirePerm(u, 'comms.view', 'manage client messages')
        requireEntity(d, u, entityId)
        if (!CLIENT_CHANNELS.includes(channel)) fail('VALIDATION', 'Choose a client channel')
        const waiting = unanswered(channelMessages(d, entityId, channel))
        if (!waiting.length) fail('INVALID_TRANSITION', 'Nothing here is waiting for a reply')
        for (const m of waiting) m.noReply = { by: u.id, at: now() }
        return done(waiting.length, { target: { type: 'client', id: entityId }, entityId, summary: `${waiting.length} ${channel} message(s) from ${ent(d, entityId).tradeName} marked as needing no reply` })
      })
    },
    setConsent(actorId, entityId, { whatsapp }) {
      return tx(actorId, 'client.consent', (d, u) => {
        requirePerm(u, 'clients.manage', 'change consent')
        const c = ent(d, entityId).contacts?.[0] || fail('VALIDATION', 'No contact')
        c.whatsappConsent = whatsapp ? { given: true, at: now() } : { given: false, at: null, optedOutAt: now() }
        return done(true, { target: { type: 'client', id: entityId }, entityId, summary: `WhatsApp consent ${whatsapp ? 'recorded' : 'withdrawn'} for ${c.name}` })
      })
    },
    canReveal: (user) => can(user, 'clients.reveal'),
  }
}
