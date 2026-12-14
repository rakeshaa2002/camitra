// Onboarding forms: email a new client a form, see who has answered, check what came back, and create the client from it.
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Copy, FileText, Mail, RotateCcw, Send, UserPlus, X } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useStaffChange } from '../../store/hooks.ts'
import { Button, Chip, Drawer, Empty, Field, Modal, Tile } from '../../components/ui.tsx'
import { can } from '../../domain/rbac.ts'
import * as I from '../../domain/intake.ts'
import { SERVER, server } from '../../lib/server.ts'
import { userName } from '../../state/selectors.ts'
import { stateName } from '../../lib/validate.ts'
import { maskPan, maskGstin } from '../../lib/format.ts'
import { fmtDate, fmtDateTime } from '../../lib/dates.ts'
import '../../styles/join.css'

const STEPS = ['Form sent', 'Details received', 'Client created']
const stepOf = (f) => ({ sent: 1, changes: 1, submitted: 2, approved: 3 }[f.status] || 0)

// Sends a new form, sends it again, or sends a filled-in one back with a note. `sent` is the link to show when no email went.
// Resolves to 'emailed', 'link' (no email went, so the link is shown) or null when nothing was sent.
function useSend() {
  const change = useStaffChange(); const [sent, setSent] = useState(null); const [busy, setBusy] = useState(false)
  const send = async (args: Record<string, any>, who: { name: string; email: string }) => {
    setBusy(true)
    const r = await change((a) => a.clients.sendIntake(args), (s) => s.sendClientForm(), (_res, reply) => (reply?.emailed ? `Onboarding form emailed to ${who.email}` : 'Onboarding form ready'))
    setBusy(false)
    if (!r?.result) return null
    if (r.reply?.emailed) return 'emailed'
    setSent({ ...who, token: r.reply?.formToken || `demo-${r.result}`, emailError: r.reply?.emailError })
    return 'link'
  }
  return { send, busy, sent, clear: () => setSent(null) }
}

function LinkShown({ sent, onClose }: { sent: any; onClose: any }) {
  const [copied, setCopied] = useState(false)
  const link = `${location.origin}${location.pathname}#/client-form?t=${sent.token}`
  return (
    <Modal title="Onboarding form link" onClose={onClose} footer={<><Button icon={Copy} onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy link'}</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="callout small mb">{sent.emailError || (SERVER ? 'Email is not set up on the server.' : 'The demo does not send email.')} Send this link to {sent.name} yourself.</div>
      <Field label="Form link"><input className="input mono" readOnly value={link} onFocus={(e) => e.target.select()} /></Field>
      <p className="tiny muted mt-s">{SERVER && 'It works for 14 days and replaces any earlier link. '}Only {sent.name} should have it.{/^(localhost|127\.)/.test(location.hostname) && ' This address opens only on this computer until the app is online.'}</p>
    </Modal>
  )
}

// Onboarding a client: the firm enters only who the client is and how to reach them, and picks the documents to ask for.
// The client fills in their business details and uploads the documents from the emailed link.
function NewForm({ onClose, onSent, send, busy }: { onClose: any; onSent: (how: string) => void; send: any; busy: boolean }) {
  const nav = useNavigate()
  const [f, setF] = useState({ name: '', phone: '', email: '', type: '' }); const [docs, setDocs] = useState<string[]>(I.defaultDocs(''))
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const go = async (e) => { e.preventDefault(); const how = await send({ ...f, docs }, f); if (how) onSent(how) }
  return (
    <Modal title="Onboard a client" onClose={onClose} footer={<><Button variant="ghost" onClick={() => { onClose(); nav('/clients/new') }}>Enter all details yourself</Button><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={Send} disabled={busy || !docs.length} onClick={go}>Send onboarding email</Button></>}>
      <form className="col gap" onSubmit={go}>
        <p className="small muted">Enter the client’s name, mobile and email. They get an email with a form to fill in their business details and upload the documents you ask for. You check what comes back, then create the client in one step.</p>
        <div className="form-grid">
          <Field label="Client’s name"><input className="input" required maxLength={120} autoFocus value={f.name} onChange={set('name')} placeholder="The person you deal with" /></Field>
          <Field label="Mobile number"><input className="input" type="tel" inputMode="numeric" required maxLength={16} value={f.phone} onChange={set('phone')} placeholder="10 digits" /></Field>
          <Field label="Email" hint="the form is sent here"><input className="input" type="email" required maxLength={200} value={f.email} onChange={set('email')} /></Field>
          <Field label="Type of business" hint="optional, picks the usual documents"><select className="select" value={f.type} onChange={(e) => { setF({ ...f, type: e.target.value }); setDocs(I.defaultDocs(e.target.value)) }}><option value="">Not sure</option>{I.FORM_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        </div>
        <Field label="Documents to ask for">
          <div className="col gap-s">{Object.entries(I.FORM_DOCS).map(([k, d]) => (
            <label key={k} className="row gap-s small"><input type="checkbox" checked={docs.includes(k)} onChange={(e) => setDocs(e.target.checked ? [...docs, k] : docs.filter((x) => x !== k))} />{d.label}</label>
          ))}</div>
        </Field>
        <p className="tiny muted">They can also add any other document they want to share.</p>
      </form>
    </Modal>
  )
}

// The "Onboard client" button's window, used from the Clients page. Once sent, it shows the onboarding forms list.
export function OnboardClient({ onClose }: { onClose: () => void }) {
  const nav = useNavigate(); const { send, busy, sent, clear } = useSend()
  const finish = () => { onClose(); nav('/clients?tab=forms') }
  if (sent) return <LinkShown sent={sent} onClose={() => { clear(); finish() }} />
  return <NewForm onClose={onClose} onSent={(how) => { if (how === 'emailed') finish() }} send={send} busy={busy} />
}

function Answers({ f }: { f: any }) {
  const a = f.details || {}
  const show = (k, v) => (!v ? '—' : k === 'pan' ? maskPan(v) : k === 'gstin' ? maskGstin(v) : k === 'stateCode' ? stateName(v) : I.FORM_FIELDS[k].type === 'date' ? fmtDate(v) : v)
  return (
    <>
      <Tile title="Details">
        <dl className="join-facts">
          {Object.entries(I.FORM_FIELDS).map(([k, x]) => <div key={k} className={x.wide ? 'wide' : ''}><dt>{x.label}</dt><dd>{show(k, a[k])}</dd></div>)}
          <div><dt>Email</dt><dd>{f.email}</dd></div>
        </dl>
      </Tile>
      <Tile title="Documents">
        {Object.entries<any>(f.files).map(([k, x]) => (
          <div key={k} className="join-doc"><FileText size={17} /><span className="grow"><b>{I.docLabel(k)}</b><span className="tiny muted">{x.name}</span></span>{SERVER && x.fileId ? <a className="btn xs" href={server.fileUrl(x.fileId)} target="_blank" rel="noreferrer">Open</a> : <span className="tiny faint">Demo: not stored</span>}</div>
        ))}
        {!Object.keys(f.files).length && <span className="small muted">Nothing uploaded yet.</span>}
      </Tile>
    </>
  )
}

function FormDrawer({ f, onClose, send, busy }: { f: any; onClose: any; send: any; busy: boolean }) {
  const { db } = useDb(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const [note, setNote] = useState(''); const [asking, setAsking] = useState(false)
  const step = stepOf(f); const st = I.FORM_STATUS[f.status]
  const back = async () => { if (await send({ id: f.id, note }, f)) { setAsking(false); setNote('') } }
  return (
    <Drawer wide title={f.business || f.name} subtitle={[f.name, f.email, f.phone].filter(Boolean).join(' · ')} onClose={onClose}
      footer={f.status === 'submitted' ? (asking
        ? <><Button onClick={() => setAsking(false)}>Back</Button><Button variant="primary" icon={RotateCcw} disabled={busy || !note.trim()} onClick={back}>Send back</Button></>
        : <><Button icon={RotateCcw} onClick={() => setAsking(true)}>Ask for changes</Button><Button variant="primary" icon={UserPlus} onClick={() => nav(`/clients/new?form=${f.id}`)}>Check and create client</Button></>)
        : I.formIsOpen(f) ? <><Button icon={X} onClick={() => { if (run(() => api.clients.cancelIntake(f.id), 'Form cancelled')) onClose() }}>Cancel form</Button><Button variant="primary" icon={Mail} disabled={busy} onClick={() => send({ id: f.id }, f)}>Send again</Button></>
          : f.status === 'approved' && f.entityId ? <Button variant="primary" onClick={() => nav(`/clients/${f.entityId}`)}>Open client</Button> : null}>
      <div className="col gap">
        <ol className="join-steps">{STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''}><i>{i + 1}</i>{s}</li>)}</ol>
        <div className="row gap-s"><Chip tone={st.tone}>{st.label}</Chip><span className="tiny muted">Sent {fmtDateTime(f.sentAt)} by {userName(db, f.sentBy)}</span></div>
        {asking && <Field label="What should they change?"><textarea className="textarea" rows={3} maxLength={500} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: the PAN card photo is not readable, please upload a clear copy" /></Field>}
        {f.status === 'changes' && <div className="callout small"><b>Asked to change:</b> {f.note}</div>}
        {['submitted', 'approved'].includes(f.status) ? <Answers f={f} /> : <Tile title="Documents asked for"><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{f.docs.map((k) => <li key={k}>{I.docLabel(k)}{f.files[k] ? ' · uploaded' : ''}</li>)}</ul></Tile>}
        <Tile title="History">{f.history.slice().reverse().map((h, i) => <div key={i} className="small" style={{ padding: '3px 0' }}><span className="muted">{fmtDateTime(h.at)}</span> · {h.text}{h.by && h.by !== 'system' ? ` (${userName(db, h.by)})` : ''}</div>)}</Tile>
      </div>
    </Drawer>
  )
}

export function ClientForms() {
  const { db } = useDb(); const { user } = useSession(); const [sp, setSp] = useSearchParams()
  const [show, setShow] = useState('open')
  const { send, busy, sent, clear } = useSend()
  const all = db.clientForms || []
  const list = all.filter((f) => (show === 'open' ? !['approved', 'cancelled'].includes(f.status) : true))
  const open = all.find((f) => f.id === sp.get('form'))
  const pick = (id) => setSp(id ? { tab: 'forms', form: id } : { tab: 'forms' })
  if (!can(user, 'clients.manage')) return <Empty title="Onboarding forms are for people who add clients" />
  return (
    <>
      <div className="row wrap mb">
        <span className="small muted">Forms sent with <b>Onboard client</b>: who has answered, and what is waiting for you to check.</span>
        <span className="grow" />
        <select className="select" style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value)}><option value="open">Waiting or to check</option><option value="all">All forms</option></select>
      </div>
      {!list.length ? <Empty icon={Mail} title={show === 'open' ? 'No forms waiting' : 'No forms yet'}>Click Onboard client to email a new client a form. They fill in their details and upload their documents, and you create the client from it.</Empty> : (
        <div className="tile"><table className="table">
          <thead><tr><th>Client</th><th>Email and mobile</th><th>Status</th><th>Documents</th><th>Sent</th></tr></thead>
          <tbody>{list.map((f) => (
            <tr key={f.id} className="click" onClick={() => pick(f.id)}>
              <td><b>{f.business || f.name}</b>{f.business && <div className="tiny muted">{f.name}</div>}</td>
              <td className="small">{f.email}{f.phone && <div className="tiny muted">{f.phone}</div>}</td>
              <td><Chip tone={I.FORM_STATUS[f.status].tone}>{I.FORM_STATUS[f.status].label}</Chip></td>
              <td className="small">{f.docs.filter((k) => f.files[k]).length} of {f.docs.length}</td>
              <td className="small muted">{fmtDate(new Date(f.sentAt).toISOString().slice(0, 10))}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {open && <FormDrawer key={open.id} f={open} onClose={() => pick(null)} send={send} busy={busy} />}
      {sent && <LinkShown sent={sent} onClose={clear} />}
    </>
  )
}
