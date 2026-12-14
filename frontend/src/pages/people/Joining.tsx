// Joining: HR adds a person and sends them the joining form, checks what comes back, and creates their staff sign-in.
import { useState } from 'react'
import { Check, Copy, Eye, FileText, Mail, Plus, RotateCcw, Send } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useStaffChange } from '../../store/hooks.ts'
import SignInLink from '../../components/SignInLink.tsx'
import { Avatar, Button, Chip, Drawer, Empty, Field, Modal, Tile } from '../../components/ui.tsx'
import { can, ROLES, STAFF_ROLES } from '../../domain/rbac.ts'
import * as H from '../../domain/hrlife.ts'
import * as J from '../../domain/joining.ts'
import { SERVER, server } from '../../lib/server.ts'
import { userName } from '../../state/selectors.ts'
import { fmtDate, fmtDateTime } from '../../lib/dates.ts'
import '../../styles/join.css'

const STEPS = ['Form sent', 'Details received', 'Verified', 'Sign-in created']
const stepOf = (c) => (c.stage === 'joined' ? 4 : { none: 0, sent: 1, changes: 1, submitted: 2, verified: 3 }[J.formStatus(c)])
const chipOf = (c): [string, string] => (c.stage === 'joining' && c.form ? [J.JOIN_STATUS[J.formStatus(c)].label, J.JOIN_STATUS[J.formStatus(c)].tone] : [H.CANDIDATE_STAGES[c.stage], c.stage === 'joined' ? 'ok' : c.stage === 'rejected' ? 'bad' : 'info'])

// Sends the form, also for someone added at the same moment. `sent` is what to show afterwards.
function useSendForm() {
  const change = useStaffChange(); const [sent, setSent] = useState(null); const [busy, setBusy] = useState(false)
  const send = async (person: { id?: string; add?: any; email: string; name: string }, more: { joinDate?: string; note?: string } = {}) => {
    let id = person.id
    setBusy(true)
    const r = await change((a) => { if (person.add) id = a.hrlife.addCandidate(person.add); a.hrlife.sendForm(id, more); return id }, (s) => s.sendJoiningForm(id), (_res, reply) => (reply?.emailed ? `Joining form emailed to ${person.email}` : 'Joining form ready'))
    setBusy(false)
    if (r?.result && !r.reply?.emailed) setSent({ ...person, token: r.reply?.joinToken || `demo-${r.result}`, emailed: r.reply?.emailed, emailError: r.reply?.emailError })
    return !!r?.result
  }
  return { send, busy, sent, clear: () => setSent(null) }
}

function FormSent({ sent, onClose }: { sent: any; onClose: any }) {
  const [copied, setCopied] = useState(false)
  const link = `${location.origin}${location.pathname}#/join?t=${sent.token}`
  return (
    <Modal title={sent.emailed ? 'Form emailed' : 'Joining form link'} onClose={onClose} footer={<><Button icon={Copy} onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy link'}</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
      {sent.emailed ? <div className="callout small mb"><b>Sent to {sent.email}.</b> You get a notification when {sent.name} sends it back.</div>
        : <div className="callout small mb">{sent.emailError || (SERVER ? 'Email is not set up on the server.' : 'The demo does not send email.')} Send this link to {sent.name} yourself.</div>}
      <Field label="Form link"><input className="input mono" readOnly value={link} onFocus={(e) => e.target.select()} /></Field>
      <p className="tiny muted mt-s">{SERVER && 'It works for 14 days and replaces any earlier link. '}Only {sent.name} should have it.{/^(localhost|127\.)/.test(location.hostname) && ' This address opens only on this computer until the app is online.'}</p>
    </Modal>
  )
}

function Secret({ id, field, value }: { id: string; field: string; value: string }) {
  const api = useApi(); const run = useRun(); const [shown, setShown] = useState(null)
  if (!value) return <>—</>
  return <span className="row gap-s">{shown ?? `•••• ${value.slice(-3)}`}{shown == null && <button type="button" className="icon-btn sm" aria-label={`Show ${J.JOIN_FIELDS[field].label}`} onClick={() => { const v = run(() => api.hrlife.revealJoinField(id, field)); if (v !== undefined) setShown(v) }}><Eye size={13} /></button>}</span>
}

function Answers({ c }: { c: any }) {
  const { details, docs } = c.form
  return (
    <>
      <Tile title="Details">
        <dl className="join-facts">{J.joinFields(c.kind).map(([k, f]) => <div key={k} className={f.wide ? 'wide' : ''}><dt>{f.label}</dt><dd>{f.secret ? <Secret key={details[k]} id={c.id} field={k} value={details[k]} /> : !details[k] ? '—' : f.type === 'date' ? fmtDate(details[k]) : details[k]}</dd></div>)}</dl>
      </Tile>
      <Tile title="Documents">
        {Object.entries(J.JOIN_DOCS).filter(([k]) => docs[k]).map(([k, f]) => (
          <div key={k} className="join-doc"><FileText size={17} /><span className="grow"><b>{f.label}</b><span className="tiny muted">{docs[k].name}</span></span>{SERVER && docs[k].fileId ? <a className="btn xs" href={server.fileUrl(docs[k].fileId)} target="_blank" rel="noreferrer">Open</a> : <span className="tiny faint">Demo: not stored</span>}</div>
        ))}
      </Tile>
    </>
  )
}

function CreateAccount({ c, onLink }: { c: any; onLink: any }) {
  const { db } = useDb(); const change = useStaffChange(); const [busy, setBusy] = useState(false)
  const roles = STAFF_ROLES.filter((r) => !ROLES[r].perms.some((p) => ['settings.users', 'settings.manage'].includes(p)))
  const verified = J.formStatus(c) === 'verified'
  const [f, setF] = useState({ email: verified ? c.email : '', role: c.kind === 'article' ? 'article' : 'senior', department: 'Tax', managerId: '', ctcAnnual: '' as any, stipend: '' as any, principalId: '' })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const create = async () => {
    const managerId = db.users.find((u) => u.id === f.managerId)?.serverId || null
    setBusy(true)
    const done = await change((a) => a.hrlife.convertCandidate(c.id, f), (s) => s.addUser({ name: c.name, email: f.email, role: f.role, title: c.position, team: f.department.trim() || 'Tax', phone: c.phone || '', branchId: db.firm.branches[0]?.id || '', managerId, candidateId: c.id }), (_res, reply) => (reply?.emailed ? `Staff account created — sign-in emailed to ${reply.sentTo || f.email}` : 'Staff account created — pay is waiting for approval'))
    setBusy(false)
    if (done?.reply && !done.reply.emailed) onLink({ ...done.reply, token: done.reply.inviteToken, email: f.email })
  }
  return (
    <Tile title="Create staff account">
      <div className="form-grid">
        <Field label="Sign-in email"><input className="input" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="Access role"><select className="select" value={f.role} onChange={(e) => set({ role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}</select></Field>
        <Field label="Department"><input className="input" value={f.department} onChange={(e) => set({ department: e.target.value })} /></Field>
        <Field label="Reports to"><select className="select" value={f.managerId} onChange={(e) => set({ managerId: e.target.value })}><option value="">—</option>{H.activeStaff(db).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        {c.kind === 'article' ? <><Field label="Principal"><select className="select" value={f.principalId} onChange={(e) => set({ principalId: e.target.value })}><option value="">—</option>{H.activeStaff(db).filter((u) => can(u, 'tasks.approve')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field><Field label="Stipend a month ₹"><input className="input num" value={f.stipend} onChange={(e) => set({ stipend: e.target.value })} /></Field></> : <Field label="CTC a year ₹"><input className="input num" value={f.ctcAnnual} onChange={(e) => set({ ctcAnnual: e.target.value })} /></Field>}
      </div>
      <Button className="mt" variant="primary" icon={verified && SERVER ? Mail : Check} disabled={busy} onClick={create}>{verified && SERVER ? 'Create account and email sign-in' : 'Create account'}</Button>
      {verified && SERVER && <div className="tiny muted mt-s">Their email and password go to {c.email}.</div>}
    </Tile>
  )
}

function Candidate({ id, onClose }: { id: any; onClose: any }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const c = db.candidates.find((x) => x.id === id)
  const form = useSendForm(); const [link, setLink] = useState(null); const [back, setBack] = useState(null)
  const [join, setJoin] = useState(c?.joinDate || '')
  if (!c) return null
  const status = J.formStatus(c); const over = ['joined', 'rejected'].includes(c.stage); const step = stepOf(c)
  const person = { id: c.id, name: c.name, email: c.email }
  const items = Object.entries(H.joinItems(c)).filter(([k]) => status === 'none' || !J.FORM_ITEMS.includes(k))
  return (
    <Drawer title={c.name} subtitle={`${c.position} · ${c.kind === 'article' ? 'article' : 'employee'} · ${c.email}`} onClose={onClose}>
      <div className="col gap-l">
        {c.form && c.stage !== 'rejected' ? <ol className="join-steps">{STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}><i>{i < step ? <Check size={13} /> : i + 1}</i>{s}</li>)}</ol>
          : <div><Chip tone={chipOf(c)[1]} dot>{chipOf(c)[0]}</Chip></div>}
        {!over && <div className="form-grid"><Field label="Joining date"><input type="date" className="input" value={join} onChange={(e) => setJoin(e.target.value)} /></Field>
          <Field label="Stage"><select className="select" value={c.stage} onChange={(e) => run(() => api.hrlife.moveCandidate(c.id, e.target.value, { joinDate: join }), 'Updated')}>{Object.entries(H.CANDIDATE_STAGES).filter(([k]) => k !== 'joined').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>}
        {!over && status === 'none' && <div className="join-ask"><div className="grow"><b>Send the joining form</b><div className="small muted">They fill in their details and upload their documents themselves.{!join && ' Enter the joining date first.'}</div></div><Button variant="primary" icon={Send} disabled={form.busy || !join} onClick={() => form.send(person, { joinDate: join })}>Send form</Button></div>}
        {!over && ['sent', 'changes'].includes(status) && <div className="join-ask"><div className="grow"><b>Waiting for {c.name}</b><div className="small muted">{status === 'changes' ? `Sent back: ${c.form.note}` : `Form sent ${fmtDateTime(c.form.sentAt)}`}</div></div><Button icon={Send} disabled={form.busy} onClick={() => form.send(person, { joinDate: join })}>Send again</Button></div>}
        {!over && ['submitted', 'verified'].includes(status) && <Answers c={c} />}
        {c.stage === 'joining' && status === 'submitted' && <div className="row wrap gap-s"><Button variant="primary" icon={Check} onClick={() => run(() => api.hrlife.verifyForm(c.id), 'Verified')}>Verify details and documents</Button><Button icon={RotateCcw} onClick={() => setBack('')}>Ask for changes</Button></div>}
        {c.stage === 'joining' && status === 'verified' && <div className="row small gap-s"><Chip tone="ok" dot>Verified</Chip><span className="muted grow">by {userName(db, c.form.verifiedBy)}</span><Button size="xs" onClick={() => setBack('')}>Ask for changes</Button></div>}
        {c.stage === 'joining' && ['none', 'verified'].includes(status) && (can(user, 'settings.users') ? <CreateAccount key={status} c={c} onLink={setLink} /> : status === 'verified' && <div className="callout small">Someone who can add staff accounts creates the sign-in now.</div>)}
        {['offered', 'joining', 'joined'].includes(c.stage) && <Tile title={status === 'none' ? 'Joining checklist' : 'Other joining steps'}>{items.map(([k, label]) => <label key={k} className="row small gap-s" style={{ padding: '3px 0' }}><input type="checkbox" checked={!!c.checklist[k]} onChange={(e) => run(() => api.hrlife.tickJoining(c.id, k, e.target.checked), 'Updated')} /> {label as string}</label>)}</Tile>}
        <Tile title="History">{c.history.map((h, i) => <div key={i} className="small" style={{ padding: '2px 0' }}>{h.text} <span className="tiny faint">· {h.by === 'system' ? c.name : userName(db, h.by)} · {fmtDateTime(h.at)}</span></div>)}</Tile>
      </div>
      {back != null && <Modal title="Ask for changes" onClose={() => setBack(null)} footer={<><Button onClick={() => setBack(null)}>Cancel</Button><Button variant="primary" icon={Send} disabled={form.busy || !back.trim()} onClick={async () => { if (await form.send(person, { note: back })) setBack(null) }}>Send back</Button></>}>
        <Field label={`What should ${c.name} change?`}><textarea className="textarea" rows={3} autoFocus value={back} onChange={(e) => setBack(e.target.value)} placeholder="For example: the PAN card photo is not clear, please upload it again" /></Field></Modal>}
      {form.sent && <FormSent sent={form.sent} onClose={form.clear} />}
      {link && <SignInLink name={c.name} email={link.email} token={link.token} password={link.password} emailed={link.emailed} sentTo={link.sentTo} emailError={link.emailError} onClose={() => setLink(null)} />}
    </Drawer>
  )
}

const BLANK = { name: '', email: '', phone: '', position: '', kind: 'employee', joinDate: '' }
export default function Joining() {
  const { db } = useDb(); const api = useApi(); const run = useRun(); const form = useSendForm()
  const [open, setOpen] = useState(null); const [add, setAdd] = useState(null)
  const rank = (c) => (c.stage === 'joining' ? { submitted: 0, verified: 1 }[J.formStatus(c)] ?? 2 : { offered: 3, interview: 4, shortlisted: 5, applied: 6, joined: 7 }[c.stage] ?? 8)
  const list = [...(db.candidates || [])].sort((a, b) => rank(a) - rank(b)); const check = list.filter((c) => rank(c) === 0).length
  const set = (k) => ({ value: add[k], onChange: (e) => setAdd({ ...add, [k]: e.target.value }) })
  const ready = add && add.name.trim() && add.position.trim() && /^\S+@\S+\.\S+$/.test(add.email.trim())
  return (
    <div className="col gap-l">
      <div className="row"><span className="small muted grow">{check ? <b>{check} joining form{check > 1 ? 's' : ''} to verify</b> : 'Send a joining form, check the details and documents, then create the staff sign-in.'}</span><Button variant="primary" icon={Plus} onClick={() => setAdd(BLANK)}>Add new joiner</Button></div>
      <Tile title={`People (${list.length})`} pad={false}>{!list.length ? <Empty title="Nobody yet">Add a new joiner to send them the form.</Empty> : list.map((c) => <button key={c.id} type="button" className="list-item click" style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left' }} onClick={() => setOpen(c.id)}><Avatar name={c.name} size={28} /><span className="grow small"><b>{c.name}</b><span className="tiny muted" style={{ display: 'block' }}>{c.position}{c.joinDate ? ` · joining ${fmtDate(c.joinDate)}` : ''}</span></span><Chip tone={chipOf(c)[1]}>{chipOf(c)[0]}</Chip></button>)}</Tile>
      {open && <Candidate key={open} id={open} onClose={() => setOpen(null)} />}
      {add && <Modal title="Add new joiner" onClose={() => setAdd(null)} footer={<><Button disabled={!ready || form.busy} title="Only adds them to the list" onClick={() => { if (run(() => api.hrlife.addCandidate(add), 'Added')) setAdd(null) }}>Save as applicant</Button><Button variant="primary" icon={Send} disabled={!ready || !add.joinDate || form.busy} onClick={async () => { if (await form.send({ add, name: add.name.trim(), email: add.email.trim() })) setAdd(null) }}>Send joining form</Button></>}>
        <div className="form-grid">
          <Field label="Name"><input className="input" autoFocus {...set('name')} /></Field><Field label="Email" hint="the form goes here"><input className="input" type="email" {...set('email')} /></Field>
          <Field label="Position"><input className="input" placeholder="e.g. Audit Associate" {...set('position')} /></Field><Field label="Joining as"><select className="select" {...set('kind')}><option value="employee">Employee</option><option value="article">Article</option></select></Field>
          <Field label="Joining date"><input type="date" className="input" {...set('joinDate')} /></Field><Field label="Mobile" hint="optional"><input className="input" type="tel" {...set('phone')} /></Field>
        </div></Modal>}
      {form.sent && <FormSent sent={form.sent} onClose={form.clear} />}
    </div>
  )
}
