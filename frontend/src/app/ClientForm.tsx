// The onboarding form a new client opens from their email. They have no account: the link is their key. Files are saved
// as they are chosen; the details when they press Send.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Check, CheckCircle2, FileText, Link2Off, LoaderCircle, Upload } from 'lucide-react'
import { Field } from '../components/ui.tsx'
import { Problem, Submit, useRequest } from './signin.tsx'
import * as I from '../domain/intake.ts'
import { STATES } from '../lib/validate.ts'
import { SERVER, server } from '../lib/server.ts'
import { storeDocument } from '../lib/uploads.ts'
import { api } from '../store/hooks.ts'
import '../styles/login.css'
import '../styles/join.css'

// In the demo the form works on this browser's own data.
const demo = (token: string) => {
  const id = token.replace(/^demo-/, ''); const show = async () => api.clients.intakeForm(id)
  return { open: show, upload: async (key, file) => { api.clients.saveIntakeDoc(id, key, await storeDocument(file)); return show() }, submit: async (f) => { api.clients.submitIntake(id, f); return show() } }
}
const live = (token: string) => ({ open: () => server.clientForm(token), upload: (key, file) => server.clientFormUpload(token, key, file), submit: (f) => server.clientFormSubmit(token, f) })

function Paper({ id, name, busy, off, optional, onFile }: { id: string; name?: string; busy: boolean; off: boolean; optional?: boolean; onFile: any }) {
  const d = I.FORM_DOCS[id]
  return (
    <label className={`join-doc pick ${name ? 'has' : ''}`}>
      {busy ? <LoaderCircle size={18} className="si-spin" /> : name ? <CheckCircle2 size={18} /> : <FileText size={18} />}
      <span className="grow"><b>{I.docLabel(id)}{optional && <em> · optional</em>}</b><span className="tiny muted">{name || d?.hint || 'PDF or photo'}</span></span>
      <span className="btn sm"><Upload size={14} />{name ? 'Replace' : 'Upload'}</span>
      <input type="file" accept={I.FORM_ACCEPT} disabled={off} aria-label={I.docLabel(id)} onChange={(e) => { const file = e.target.files[0]; e.target.value = ''; if (file) onFile(file) }} />
    </label>
  )
}

const Message = ({ icon: Icon, title, children }: { icon: any; title: string; children: ReactNode }) => <div className="join-card join-done"><span><Icon size={26} /></span><h1>{title}</h1><p>{children}</p></div>
const BUSINESS = ['legalName', 'tradeName', 'type', 'incorporatedOn', 'pan', 'gstin', 'tan', 'cin']
const PLACE = ['address', 'city', 'stateCode']
const YOU = ['contactName', 'phone', 'notes']

export default function ClientForm() {
  const token = new URLSearchParams(useLocation().search).get('t') || ''
  const [form, setForm] = useState(null); const [f, setF] = useState<Record<string, any>>({}); const [lost, setLost] = useState(''); const [up, setUp] = useState(''); const [upError, setUpError] = useState('')
  const { busy, error, send } = useRequest()
  const link = SERVER ? live(token) : demo(token)
  useEffect(() => {
    let on = true
    setForm(null); setLost('')
    link.open().then((x) => { if (on) { setForm(x); setF({ ...x.details }) } }, (e) => on && setLost(e.message))
    return () => { on = false }
  }, [token])
  const upload = async (key, file) => {
    const bad = I.checkFormFile(file)
    if (bad) return setUpError(`${I.docLabel(key)}: ${bad}`)
    setUp(key); setUpError('')
    try { const x = await link.upload(key, file); setForm((old) => ({ ...old, files: x.files })) } catch (e) { setUpError(`${I.docLabel(key)}: ${e.message}`) } finally { setUp('') }
  }
  const submit = (e) => { e.preventDefault(); send(async () => { setForm(await link.submit(f)); setF({}); window.scrollTo(0, 0) }) }
  const input = (k: string) => {
    const x = I.FORM_FIELDS[k]; const set = (v) => setF({ ...f, [k]: v })
    const control = k === 'type' ? <select className="select" required value={f[k] || ''} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{I.FORM_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
      : k === 'stateCode' ? <select className="select" required value={f[k] || ''} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{Object.entries<any>(STATES).map(([code, s]) => <option key={code} value={code}>{s.name}</option>)}</select>
        : <input className={`input ${x.code ? 'mono' : ''}`} type={x.type || 'text'} required={!x.optional} maxLength={x.wide ? 400 : x.code ? 21 : 120} value={f[k] || ''} onChange={(e) => set(x.code ? e.target.value.toUpperCase() : e.target.value)} />
    return <Field key={k} label={x.label} hint={x.optional && !x.hint ? 'optional' : x.hint} className={x.wide ? 'span2' : ''}>{control}</Field>
  }
  const left = form ? form.asked.filter((k) => !form.files[k]).length : 0
  return (
    <main className="join-page">
      {lost ? <Message icon={Link2Off} title="This link does not open">{lost}</Message>
        : !form ? <div className="empty">Loading…</div>
          : !form.open ? <Message icon={Check} title={form.status === 'approved' ? `Welcome to ${form.firm}` : form.status === 'submitted' ? 'Thank you, we have your details' : 'This form is closed'}>{form.status === 'approved' ? 'You are set up as our client. If we gave you portal access, look for the email with your sign-in.' : form.status === 'submitted' ? `${form.firm} will check them and get back to you.` : `Please contact ${form.firm}.`}</Message>
            : <form className="join-card" onSubmit={submit}>
              <header><span className="si-mark">{form.firm.slice(0, 1).toUpperCase()}</span><div><h1>Client onboarding form</h1><p>{form.firm} · for {form.name}</p></div></header>
              {form.note && <div className="join-note"><b>Please change this:</b> {form.note}</div>}
              <h2>1. Your business</h2>
              <div className="form-grid">{BUSINESS.map(input)}</div>
              <h2>2. Address</h2>
              <div className="form-grid">{PLACE.map(input)}</div>
              <h2>3. Contact</h2>
              <div className="form-grid">{YOU.slice(0, 2).map(input)}<Field label="Email" hint="where this form was sent"><input className="input" readOnly value={form.email} /></Field>{input('notes')}</div>
              <h2>4. Documents <small>{left ? `${left} to upload` : 'all uploaded'} · PDF or photo, up to {I.FORM_MB} MB each</small></h2>
              <div className="join-docs">
                {form.asked.map((k) => <Paper key={k} id={k} name={form.files[k]} busy={up === k} off={!!up} onFile={(file) => upload(k, file)} />)}
                <Paper id={I.OTHER_DOC} name={form.files[I.OTHER_DOC]} optional busy={up === I.OTHER_DOC} off={!!up} onFile={(file) => upload(I.OTHER_DOC, file)} />
              </div>
              <Problem>{upError}</Problem>
              <label className="join-agree"><input type="checkbox" required checked={!!f.agree} onChange={(e) => setF({ ...f, agree: e.target.checked })} /><span>These details are correct, and {form.firm} may keep them and my documents to provide its services to me.</span></label>
              <Problem>{error}</Problem>
              <Submit busy={busy} disabled={!!up}>Send my details</Submit>
            </form>}
    </main>
  )
}
