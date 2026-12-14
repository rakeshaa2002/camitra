// The joining form a new joiner opens from their email. They have no account: the link is their key. Files are saved as
// they are chosen; the details when they press Send.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Check, CheckCircle2, FileText, Link2Off, LoaderCircle, Upload } from 'lucide-react'
import { Field } from '../components/ui.tsx'
import { Problem, Submit, useRequest } from './signin.tsx'
import * as J from '../domain/joining.ts'
import { SERVER, server } from '../lib/server.ts'
import { storeDocument } from '../lib/uploads.ts'
import { api } from '../store/hooks.ts'
import { fmtDate } from '../lib/dates.ts'
import '../styles/login.css'
import '../styles/join.css'

// In the demo the form works on this browser's own data.
const demo = (token: string) => {
  const id = token.replace(/^demo-/, ''); const show = async () => api.hrlife.joinForm(id)
  return { open: show, upload: async (key, file) => { api.hrlife.saveJoinDoc(id, key, await storeDocument(file)); return show() }, submit: async (f) => { api.hrlife.submitJoinForm(id, f); return show() } }
}
const live = (token: string) => ({ open: () => server.joinForm(token), upload: (key, file) => server.joinUpload(token, key, file), submit: (f) => server.joinSubmit(token, f) })

function Paper({ id, name, busy, off, onFile }: { id: string; name?: string; busy: boolean; off: boolean; onFile: any }) {
  const d = J.JOIN_DOCS[id]
  return (
    <label className={`join-doc pick ${name ? 'has' : ''}`}>
      {busy ? <LoaderCircle size={18} className="si-spin" /> : name ? <CheckCircle2 size={18} /> : <FileText size={18} />}
      <span className="grow"><b>{d.label}{d.optional && <em> · optional</em>}</b><span className="tiny muted">{name || d.hint || 'PDF or photo'}</span></span>
      <span className="btn sm"><Upload size={14} />{name ? 'Replace' : 'Upload'}</span>
      <input type="file" accept={J.JOIN_ACCEPT} disabled={off} aria-label={d.label} onChange={(e) => { const file = e.target.files[0]; e.target.value = ''; if (file) onFile(file) }} />
    </label>
  )
}

const Message = ({ icon: I, title, children }: { icon: any; title: string; children: ReactNode }) => <div className="join-card join-done"><span><I size={26} /></span><h1>{title}</h1><p>{children}</p></div>
const BANK = ['pan', 'uan', 'bankAccount', 'ifsc']

export default function Join() {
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
    const bad = J.checkJoinFile(file)
    if (bad) return setUpError(`${J.JOIN_DOCS[key].label}: ${bad}`)
    setUp(key); setUpError('')
    try { const x = await link.upload(key, file); setForm((old) => ({ ...old, docs: x.docs })) } catch (e) { setUpError(`${J.JOIN_DOCS[key].label}: ${e.message}`) } finally { setUp('') }
  }
  const submit = (e) => { e.preventDefault(); send(async () => { setForm(await link.submit(f)); setF({}); window.scrollTo(0, 0) }) }
  const input = ([k, x]: [string, any]) => {
    const kept = form.kept.includes(k)
    return <Field key={k} label={x.label} hint={kept ? 'blank keeps what you sent' : x.optional && !x.hint ? 'optional' : x.hint} className={x.wide ? 'span2' : ''}><input className="input" type={x.type || 'text'} required={!x.optional && !kept} maxLength={x.wide ? 400 : 120} autoComplete={x.secret ? 'off' : undefined} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>
  }
  const left = form ? Object.entries(J.JOIN_DOCS).filter(([k, d]) => !d.optional && !form.docs[k]).length : 0
  const sent = form && ['submitted', 'verified'].includes(form.status)
  return (
    <main className="join-page">
      {lost ? <Message icon={Link2Off} title="This link does not open">{lost}</Message>
        : !form ? <div className="empty">Loading…</div>
          : !form.open ? <Message icon={Check} title={form.status === 'joined' ? `Welcome to ${form.firm}` : sent ? 'Thank you, we have your details' : 'This form is closed'}>{form.status === 'joined' ? 'Your staff account is ready. Look for the email with your sign-in.' : sent ? `${form.firm} will check them. After that you get your staff sign-in by email.` : `Please contact ${form.firm}.`}</Message>
            : <form className="join-card" onSubmit={submit}>
              <header><span className="si-mark">{form.firm.slice(0, 1).toUpperCase()}</span><div><h1>Joining form</h1><p>{form.firm} · {form.position}{form.joinDate && ` · from ${fmtDate(form.joinDate)}`}</p></div></header>
              {form.note && <div className="join-note"><b>Please change this:</b> {form.note}</div>}
              <h2>1. About you</h2>
              <div className="form-grid">{J.joinFields(form.kind).filter(([k]) => !BANK.includes(k)).map(input)}</div>
              <h2>2. PAN and bank</h2>
              <div className="form-grid">{J.joinFields(form.kind).filter(([k]) => BANK.includes(k)).map(input)}</div>
              <h2>3. Documents <small>{left ? `${left} to upload` : 'all uploaded'} · PDF or photo, up to {J.JOIN_MB} MB each</small></h2>
              <div className="join-docs">{Object.keys(J.JOIN_DOCS).map((k) => <Paper key={k} id={k} name={form.docs[k]} busy={up === k} off={!!up} onFile={(file) => upload(k, file)} />)}</div>
              <Problem>{upError}</Problem>
              <label className="join-agree"><input type="checkbox" required checked={!!f.agree} onChange={(e) => setF({ ...f, agree: e.target.checked })} /><span>These details are correct, and {form.firm} may keep them and my documents for my employment.</span></label>
              <Problem>{error}</Problem>
              <Submit busy={busy} disabled={!!up}>Send my details</Submit>
            </form>}
    </main>
  )
}
