// Onboard a client: business details, contact person and services, with a summary that stays in view.
// With the backend the client can get a portal sign-in at once: the client and the sign-in are saved together,
// and the server emails the link when email is set up.
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { UploadCloud, FileText, ScanText, CheckCircle2, AlertTriangle, ArrowLeft, Sparkles, Building2, UserRound, Users, ListChecks, Mail, Circle } from 'lucide-react'
import { useApi, useDb, useRun, useStaffChange, useToday } from '../../store/hooks.ts'
import { PageHeader, Tile, Chip, Button, Field, Toggle } from '../../components/ui.tsx'
import SignInLink from '../../components/SignInLink.tsx'
import { TeamFields } from '../../components/ClientTeam.tsx'
import { sampleDocs, extractFromFile, mergeFields, NEEDS_REVIEW } from '../../domain/extract.ts'
import { generateObligations, ruleSetsFor, CATEGORIES } from '../../domain/compliance.ts'
import { SERVICES } from '../../data/templates.ts'
import { coversCategory } from '../../data/seed/entities.ts'
import { isPan, isGstin, isTan, isCin, isLlpin, isEmail, STATES, panHolderType } from '../../lib/validate.ts'
import { clientFromForm } from '../../domain/intake.ts'
import { sha256Hex } from '../../lib/csv.ts'
import { fyOf } from '../../lib/dates.ts'
import { SERVER } from '../../lib/server.ts'

const FIELDS = [['legalName', 'Legal name'], ['tradeName', 'Trade name'], ['type', 'Entity type'], ['pan', 'PAN'], ['gstin', 'GSTIN'], ['tan', 'TAN'], ['cin', 'CIN'], ['incorporatedOn', 'Incorporated on'], ['address', 'Registered address'], ['stateCode', 'State']]
const TYPES = ['Pvt Ltd', 'Public Ltd', 'LLP', 'Partnership', 'Proprietorship', 'Individual', 'Trust']
const SUGGEST = { 'Pvt Ltd': ['gst_monthly', 'tds', 'roc_annual', 'stat_audit', 'itr', 'bookkeeping'], LLP: ['gst_monthly', 'tds', 'itr'], Individual: ['itr'], Proprietorship: ['gst_monthly', 'itr', 'bookkeeping'], Partnership: ['gst_monthly', 'tds', 'itr'] }
const CODES = ['pan', 'gstin', 'tan', 'cin']
const HINTS = { pan: 'e.g. ABCPK1234L', gstin: '15 characters', tan: 'if they deduct TDS', cin: 'companies only', legalName: 'as on the PAN' }

export default function Onboard() {
  const { db } = useDb(); const today = useToday(); const nav = useNavigate(); const api = useApi(); const run = useRun(); const change = useStaffChange()
  const [results, setResults] = useState([]); const [over, setOver] = useState(false); const [busy, setBusy] = useState(false)
  // Opened from a client's onboarding form: their answers fill the fields, and their documents are filed when the client is created.
  const formId = useSearchParams()[0].get('form') || ''
  const fromForm = (db.clientForms || []).find((x) => x.id === formId && x.status === 'submitted') || null
  const given = fromForm ? clientFromForm(fromForm) : null
  const [vals, setVals] = useState(() => (given ? Object.fromEntries(FIELDS.map(([k]) => [k, k === 'cin' ? given.cin || given.llpin : given[k] || '']).filter(([, v]) => v)) : {})); const [verified, setVerified] = useState({}); const [services, setServices] = useState(null)
  const [contact, setContact] = useState(() => ({ contactName: given?.contactName || '', phone: given?.phone || '', email: given?.email || '', whatsappConsent: true }))
  const [invite, setInvite] = useState(SERVER); const [saving, setSaving] = useState(false); const [link, setLink] = useState(null)
  const [team, setTeam] = useState({ preparerId: '', partnerId: '' })
  const fileRef = useRef(null)
  const merged = useMemo(() => mergeFields(results), [results])
  const value = (k) => vals[k] ?? merged.fields[k]?.value ?? ''
  const conf = (k) => (vals[k] != null && vals[k] !== merged.fields[k]?.value ? 1 : merged.fields[k]?.confidence ?? null)
  const ingest = async (files) => {
    setBusy(true)
    const out = []
    for (const f of files) {
      const r: any = extractFromFile(f, today)
      if (f.arrayBuffer) try { r.sha256 = await sha256Hex(await f.arrayBuffer()) } catch { /* ignore */ }
      out.push({ ...r, file: f.name })
    }
    setTimeout(() => { setResults((x) => [...x, ...out]); setBusy(false) }, 700)
  }
  const type = value('type') || (isPan(value('pan')) ? ({ C: 'Pvt Ltd', F: 'LLP', P: 'Individual', T: 'Trust' }[value('pan')[3]] || '') : '')
  const svc = services || SUGGEST[type] || ['itr']
  const stateCode = value('stateCode') || db.firm.stateCode
  const draft = { id: 'preview', type, stateCode, tan: value('tan'), turnoverCr: 1, gstins: value('gstin') ? [{ gstin: value('gstin'), frequency: 'monthly' }] : [], flags: { employees: !!value('tan'), advanceTax: true }, services: svc }
  const fy = fyOf(today)
  const obs = useMemo(() => (type ? generateObligations(draft, fy, ruleSetsFor(fy)).filter((o) => coversCategory(draft, o.category) && o.dueDate >= today) : []), [type, value('gstin'), value('tan'), stateCode, svc.join(','), today]) // eslint-disable-line
  const provenance = FIELDS.filter(([k]) => value(k)).map(([k, label]) => ({ key: k, label, value: value(k), confidence: conf(k) ?? 1, source: merged.fields[k]?.source || 'Entered manually', verified: !!verified[k] || (conf(k) ?? 1) >= NEEDS_REVIEW, edited: vals[k] != null }))
  const unverified = provenance.filter((p) => !p.verified)
  const errors = {
    pan: value('pan') && !isPan(value('pan')) && 'Not a valid PAN', gstin: value('gstin') && !isGstin(value('gstin')) && 'Not a valid GSTIN', tan: value('tan') && !isTan(value('tan')) && 'Not a valid TAN', cin: value('cin') && !isCin(value('cin')) && !isLlpin(value('cin')) && 'Not a valid CIN',
    link: value('gstin') && value('pan') && value('gstin').slice(2, 12) !== value('pan') && 'This GSTIN does not contain the PAN above',
    email: contact.email.trim() && !isEmail(contact.email.trim()) && 'Not a valid email',
  }
  const portal = SERVER && invite
  const missing = [
    !value('legalName').trim() && 'Legal name', !type && 'Entity type',
    portal && !contact.contactName.trim() && 'Contact name', portal && !contact.email.trim() && 'Contact email',
    ...unverified.map((u) => `Verify ${u.label}`),
  ].filter(Boolean)
  const ready = !missing.length && !Object.values(errors).some(Boolean) && !saving
  const set = (k) => (e) => setVals({ ...vals, [k]: CODES.includes(k) ? e.target.value.toUpperCase().trim() : e.target.value })

  const create = async () => {
    const legalName = value('legalName').trim().replace(/\b\w+/g, (w) => (w.length > 3 ? w[0] + w.slice(1).toLowerCase() : w))
    const form = { legalName, tradeName: value('tradeName').trim(), type, pan: value('pan'), gstin: value('gstin'), tan: value('tan'), cin: value('cin'), address: value('address'), stateCode, city: (value('address').match(/(Bengaluru|Chennai|Hyderabad|Mumbai|Mysuru|Coimbatore)/) || [])[1] || '', incorporatedOn: value('incorporatedOn'), employees: !!value('tan'), ...team, ...contact, email: contact.email.trim(), contactName: contact.contactName.trim(), ...(given?.city ? { city: given.city } : {}), ...(isLlpin(value('cin')) ? { cin: '', llpin: value('cin') } : {}) }
    const opts = { provenance, services: svc, ...(fromForm ? { formId: fromForm.id } : {}) }
    const said = (x: any, reply?: any) => `Client created — ${x.obligations} compliance item${x.obligations === 1 ? '' : 's'}, ${x.tasks} task${x.tasks === 1 ? '' : 's'}${reply?.emailed ? ` · invite emailed to ${form.email}` : ''}`
    if (!portal) { const r = run(() => api.clients.create(form, opts), said); if (r) nav(`/clients/${r.entityId}`); return }
    // the client and its sign-in are saved together, or neither
    setSaving(true); let made = null
    const done = await change((a) => (made = a.clients.create(form, opts)), (s) => s.addClient({ name: legalName, type, stateCode, contactName: form.contactName, email: form.email, phone: contact.phone.trim(), entityId: made.entityId }), said)
    setSaving(false)
    if (done?.reply) {
      if (done.reply.emailed) nav(`/clients/${made.entityId}`)
      else setLink({ name: form.contactName, email: form.email, token: done.reply.inviteToken, emailed: done.reply.emailed, emailError: done.reply.emailError, to: made.entityId })
    }
  }

  const input = (k) => k === 'stateCode' ? <select className="select" value={stateCode} onChange={set(k)}>{Object.entries(STATES).map(([code, s]) => <option key={code} value={code}>{s.name}</option>)}</select>
    : k === 'type' ? <select className="select" value={type} onChange={set(k)}><option value="">Choose…</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
    : k === 'address' ? <textarea className="textarea" rows={2} value={value(k)} onChange={set(k)} placeholder="Building, street, city, PIN" />
    : <input className={`input ${CODES.includes(k) ? 'mono' : ''} ${errors[k] ? 'err' : ''}`} type={k === 'incorporatedOn' ? 'date' : 'text'} maxLength={CODES.includes(k) ? 21 : 200} value={value(k)} onChange={set(k)} placeholder={k === 'legalName' ? 'e.g. Kiran Stores' : ''} autoFocus={k === 'legalName' && SERVER} />
  const field = (k, label, className = '') => {
    const c = conf(k); const low = c != null && c < NEEDS_REVIEW
    return (
      <Field key={k} label={<>{label}{['legalName', 'type'].includes(k) && <b style={{ color: 'var(--bad)' }}> *</b>}</>} hint={HINTS[k]} error={errors[k]} className={className}>
        {input(k)}
        {k === 'pan' && isPan(value('pan')) && <span className="tiny faint">Holder type: {panHolderType(value('pan'))}</span>}
        {!SERVER && c != null && <span className="row gap-s tiny"><Chip tone={c >= NEEDS_REVIEW ? 'ok' : c >= 0.6 ? 'warn' : 'bad'}>{Math.round(c * 100)}%</Chip><span className="faint ellipsis grow">{merged.fields[k]?.source}</span>{low && <label className="row tiny"><input type="checkbox" checked={!!verified[k]} onChange={(e) => setVerified({ ...verified, [k]: e.target.checked })} />verified</label>}</span>}
      </Field>
    )
  }
  const counts = CATEGORIES.map((c) => [c, obs.filter((o) => o.category === c).length]).filter(([, n]) => n)

  return (
    <>
      <PageHeader title={fromForm ? 'Check and create the client' : 'Add a client yourself'} subtitle={fromForm ? 'The client filled in this form. Check the details, choose who looks after them and their services, then create the client.' : SERVER ? 'Fill in the client’s details. Their compliance calendar and tasks are set up for you.' : 'Drop the PAN card, incorporation certificate or GST certificate — fields are extracted, you verify, and the compliance calendar is mapped automatically.'} actions={<Button variant="ghost" icon={ArrowLeft} onClick={() => nav('/clients')}>Back</Button>} />
      <div className="onboard">
        <div className="col gap-l">
          {fromForm && <div className="callout small"><b>From {fromForm.name}’s onboarding form.</b> Check the details, choose the services and the team, then create the client. The {Object.keys(fromForm.files).length} document(s) they sent are filed in the client’s “Client onboarding” folder as verified.</div>}
          {/* Reading documents is simulated, so real firms type the details in. */}
          {!SERVER && !fromForm && <div className="grid g2">
            <div className={`tile ${over ? 'click' : ''}`} style={{ borderStyle: 'dashed', borderWidth: 2, borderColor: over ? 'var(--accent)' : 'var(--line)', textAlign: 'center' }} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); ingest([...e.dataTransfer.files]) }}>
              <div className="tile-b col" style={{ alignItems: 'center', padding: 22 }}>
                <UploadCloud size={32} style={{ color: 'var(--accent)' }} />
                <b>Drag & drop documents here</b><span className="small muted">PAN card, Certificate of Incorporation, GST REG-06, Form 26AS</span>
                <input ref={fileRef} type="file" multiple hidden onChange={(e) => ingest([...e.target.files])} />
                <Button size="sm" onClick={() => fileRef.current.click()}>Choose files</Button>
                {busy && <div className="row small"><ScanText size={14} className="faint" />Reading documents…</div>}
              </div>
            </div>
            <Tile title="Try with sample documents">
              <div className="col gap-s">{sampleDocs(today).map((s) => <button key={s.id} className="persona" onClick={() => ingest([{ name: s.file, size: 120000 }])}><FileText size={18} className="faint" /><span className="grow"><b className="small">{s.kind}</b><span className="tiny muted" style={{ display: 'block' }}>{s.file}</span></span><Sparkles size={14} /></button>)}</div>
              <p className="tiny faint mt-s">Demo: sample files return their known fields; other files return low-confidence placeholders (OCR service not connected in this MVP).</p>
              {results.length > 0 && <div className="mt-s">{results.map((r, i) => <div key={i} className="row small" style={{ padding: '3px 0' }}><FileText size={14} className="faint" /><span className="grow ellipsis">{r.file}</span><Chip tone={r.simulated ? 'warn' : 'ok'}>{r.kind}</Chip></div>)}{merged.conflicts.map((c, i) => <div key={i} className="row small" style={{ color: 'var(--warn)' }}><AlertTriangle size={13} />{c.key}: “{c.a.value}” vs “{c.b.value}” — higher confidence kept</div>)}</div>}
            </Tile>
          </div>}

          <Tile title={<span className="row gap-s"><Building2 size={16} />Business details</span>}>
            <div className="form-grid">
              {field('legalName', 'Legal name', 'span2')}
              {field('tradeName', 'Trade name')}{field('type', 'Entity type')}
              {field('pan', 'PAN')}{field('gstin', 'GSTIN')}
              {field('tan', 'TAN')}{field('cin', 'CIN')}
              {field('incorporatedOn', 'Incorporated on')}{field('stateCode', 'State')}
              {field('address', 'Registered address', 'span2')}
            </div>
            {errors.link && <div className="row small mt-s" style={{ color: 'var(--bad)' }}><AlertTriangle size={14} />{errors.link}</div>}
          </Tile>

          <Tile title={<span className="row gap-s"><UserRound size={16} />Contact person</span>}>
            <div className="form-grid">
              <Field label={<>Name{portal && <b style={{ color: 'var(--bad)' }}> *</b>}</>}><input className="input" maxLength={120} value={contact.contactName} onChange={(e) => setContact({ ...contact, contactName: e.target.value })} placeholder="Who you deal with" /></Field>
              <Field label="Mobile"><input className="input" type="tel" maxLength={15} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} placeholder="10-digit mobile" /></Field>
              <Field label={<>Email{portal && <b style={{ color: 'var(--bad)' }}> *</b>}</>} error={errors.email} className="span2"><input className={`input ${errors.email ? 'err' : ''}`} type="email" maxLength={200} value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} placeholder="name@company.com" /></Field>
            </div>
            <label className="row small mt"><Toggle on={contact.whatsappConsent} label="WhatsApp consent" onChange={(v) => setContact({ ...contact, whatsappConsent: v })} />The client agreed to messages on WhatsApp</label>
            {SERVER && <div className="callout mt" style={{ background: invite ? undefined : 'var(--sunken)' }}>
              <label className="row small"><Toggle on={invite} label="Give portal access" onChange={setInvite} /><b>Give portal access</b></label>
              <p className="tiny muted" style={{ margin: '6px 0 0 46px' }}>{invite ? 'We create their sign-in and email them a link to choose a password. In the portal they upload documents, approve returns and see their bills.' : 'You can do this later from the client’s page with “Portal sign-in”.'}</p>
            </div>}
          </Tile>

          <Tile title={<span className="row gap-s"><Users size={16} />Who looks after them</span>}>
            <TeamFields value={team} onChange={setTeam} anyJunior />
            <div className="tiny faint mt-s">Their documents and messages go to the junior. Finished work goes to the junior’s senior, then the manager, then this partner.</div>
          </Tile>

          <Tile title={<span className="row gap-s"><ListChecks size={16} />Services</span>} action={<span className="tiny faint">{type ? `suggested for ${type}` : 'choose the entity type for suggestions'}</span>}>
            <div className="row wrap gap-s">{Object.entries(SERVICES).filter(([k]) => !['llp_registration', 'company_incorporation'].includes(k)).map(([k, s]) => <label key={k} className={`svc-pick ${svc.includes(k) ? 'on' : ''}`}><input type="checkbox" checked={svc.includes(k)} onChange={() => setServices(svc.includes(k) ? svc.filter((x) => x !== k) : [...svc, k])} />{s.name}</label>)}</div>
            <div className="tiny faint mt">Tasks are made for anything due in the next 30 days and given to the engagement team.</div>
          </Tile>
        </div>

        <aside className="onboard-side">
          <Tile title="Summary">
            <div className="row gap-s"><span className="avatar" style={{ width: 38, height: 38, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 10, background: 'var(--accent-soft)', color: 'var(--accent)' }}><Building2 size={18} /></span>
              <div style={{ minWidth: 0 }}><b className="ellipsis" style={{ display: 'block' }}>{value('legalName').trim() || 'New client'}</b><span className="tiny muted">{[type, STATES[stateCode]?.name].filter(Boolean).join(' · ') || 'Entity type not chosen'}</span></div></div>
            <div className="col gap-s mt small">
              <div className="row sb"><span className="muted">Services</span><b>{svc.length}</b></div>
              <div className="row sb"><span className="muted">Compliance items in {fy.label}</span><b>{obs.length}</b></div>
              {counts.length > 0 && <div className="row wrap gap-s">{counts.map(([c, n]) => <Chip key={c} tone="accent">{c} · {n}</Chip>)}</div>}
              {SERVER && <div className="row sb"><span className="muted">Portal access</span><span className="row gap-s">{portal ? <><Mail size={13} />{contact.email.trim() ? 'email the link' : 'needs an email'}</> : 'later'}</span></div>}
            </div>
            {missing.length > 0 && <div className="col gap-s mt tiny">{missing.map((m) => <span key={m} className="row gap-s muted"><Circle size={10} />{m}</span>)}</div>}
            <Button variant="primary" icon={CheckCircle2} className="mt" style={{ width: '100%', justifyContent: 'center' }} disabled={!ready} onClick={create}>{saving ? 'Creating…' : portal ? 'Create client & send invite' : 'Create client'}</Button>
            {!SERVER && <p className="tiny faint mt-s">Extraction provenance and confidence are stored with the client record.</p>}
          </Tile>
        </aside>
      </div>
      {link && <SignInLink {...link} onClose={() => nav(`/clients/${link.to}`)} />}
    </>
  )
}
