// One CA firm for the super admin: the add / edit form, recording a payment, and the details panel.
import { useEffect, useState } from 'react'
import { IndianRupee, Pencil, RefreshCw } from 'lucide-react'
import { cleanPassword, server, suggestPassword } from '../../lib/server.ts'
import { STATES, stateName } from '../../lib/validate.ts'
import { addDays, fmtDate, isoOfMs, timeAgo } from '../../lib/dates.ts'
import { inrP } from '../../lib/format.ts'
import { fromPaise, toPaise } from '../../lib/amount.ts'
import { METHODS, PLANS, firmState, nextEnd } from '../../domain/platform.ts'
import { useToday } from '../../store/hooks.ts'
import { Button, Chip, Drawer, Field, IconButton, Modal } from '../../components/ui.tsx'

const byName = Object.entries(STATES).sort((a, b) => a[1].name.localeCompare(b[1].name))
const Options = ({ of, skip }: { of: any; skip?: any }) => Object.entries<any>(of).filter(([k]) => k !== skip).map(([k, label]) => <option key={k} value={k}>{label}</option>)
export const priceOf = (f) => (f.plan !== 'trial' && f.pricePaise ? `${inrP(f.pricePaise, { dec: f.pricePaise % 100 ? 2 : 0 })} / ${f.plan === 'yearly' ? 'year' : 'month'}` : '')

// Sends the form once and shows the server's answer when it refuses.
function Form({ title, button, onClose, onSubmit, children }: { title: string; button: any; onClose: any; onSubmit: any; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const save = async (e) => { e.preventDefault(); if (busy) return; setBusy(true); setError(''); try { await onSubmit() } catch (err) { setError(err.message); setBusy(false) } }
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">{children}</div>
        {error && <p className="small mt" role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
        <div className="row mt" style={{ justifyContent: 'flex-end' }}><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : button}</Button></div>
      </form>
    </Modal>
  )
}

// The password the super admin gives to a managing partner. Shown as text: it is about to be copied and sent.
const PasswordField = ({ value, onChange, ...p }: { value: string; onChange: any; [prop: string]: any }) => (
  <Field label="Password" hint="at least 12 characters"><span className="row gap-s"><input className="input grow" required minLength={12} maxLength={128} autoComplete="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} {...p} /><IconButton icon={RefreshCw} label="Suggest another password" type="button" onClick={() => onChange(suggestPassword())} /></span></Field>
)

export function GivePassword({ firm, partner, resetMfa, onClose, onDone }: { firm?: any; partner?: any; resetMfa?: any; onClose: any; onDone: any }) {
  const [password, setPassword] = useState(suggestPassword)
  const save = async () => { await server.resetPartner(firm.id, partner.id, { resetMfa, password }); onDone({ name: partner.name, email: partner.email, password: cleanPassword(password) }) }
  return (
    <Form title={`New password for ${partner.name}`} button="Save password" onClose={onClose} onSubmit={save}>
      <p className="small muted span2">The old password stops working and {partner.name} is signed out.{resetMfa && ' The authenticator app is switched off too.'}</p>
      <PasswordField value={password} onChange={setPassword} autoFocus />
    </Form>
  )
}

// Without `firm` it adds a new one, with its managing partner.
export function FirmForm({ firm, onClose, onDone }: { firm?: any; onClose: any; onDone: any }) {
  const today = useToday()
  const [f, setF] = useState(() => (firm ? { name: firm.name, plan: firm.plan, price: firm.pricePaise ? String(fromPaise(firm.pricePaise)) : '', validUntil: firm.validUntil || '', staffLimit: firm.staffLimit || '', note: firm.note }
    : { name: '', stateCode: '', ownerName: '', ownerEmail: '', password: suggestPassword(), ownerPhone: '', plan: 'trial', price: '', validUntil: addDays(today, 14), staffLimit: '', note: '' }))
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const input = (k, props) => <input className="input" value={f[k]} onChange={on(k)} {...props} />
  const save = async () => {
    const { price, staffLimit, ...rest } = f
    const body = { ...rest, pricePaise: f.plan === 'trial' ? 0 : toPaise(price), validUntil: f.validUntil || null, staffLimit: Number(staffLimit) || null }
    if (firm) onDone(await server.updateFirm(firm.id, body))
    else { const [p] = (await server.addFirm(body)).firm.partners; onDone({ name: p.name, email: p.email, password: cleanPassword(f.password) }) }
  }
  return (
    <Form title={firm ? 'Edit company and plan' : 'Add company'} button={firm ? 'Save' : 'Add company'} onClose={onClose} onSubmit={save}>
      <Field label="Company name" className={firm ? 'span2' : ''}>{input('name', { required: true, autoFocus: true, maxLength: 120, placeholder: 'e.g. Rao & Associates' })}</Field>
      {!firm && <>
        <Field label="State"><select className="select" required value={f.stateCode} onChange={on('stateCode')}><option value="">Choose…</option>{byName.map(([code, s]) => <option key={code} value={code}>{s.name}</option>)}</select></Field>
        <Field label="Managing partner">{input('ownerName', { required: true, maxLength: 120, placeholder: 'Full name' })}</Field>
        <Field label="Their email" hint="used to sign in">{input('ownerEmail', { required: true, type: 'email', autoComplete: 'off', placeholder: 'name@firm.com' })}</Field>
        <PasswordField value={f.password} onChange={(password) => setF({ ...f, password })} />
        <Field label="Phone" hint="optional">{input('ownerPhone', { type: 'tel', maxLength: 20 })}</Field>
      </>}
      <Field label="Plan"><select className="select" value={f.plan} onChange={on('plan')}><Options of={PLANS} /></select></Field>
      <Field label={f.plan === 'trial' ? 'Trial ends on' : 'Plan ends on'} hint="empty = no end date">{input('validUntil', { type: 'date' })}</Field>
      {f.plan !== 'trial' && <Field label={`Price per ${f.plan === 'yearly' ? 'year' : 'month'} (₹)`}>{input('price', { type: 'number', min: 0, step: '0.01', placeholder: '0' })}</Field>}
      <Field label="Staff limit" hint="empty = no limit">{input('staffLimit', { type: 'number', min: 1, max: 10000, step: 1 })}</Field>
      <Field label="Private note" hint="only you see it" className={f.plan === 'trial' ? '' : 'span2'}>{input('note', { maxLength: 1000 })}</Field>
    </Form>
  )
}

export function PaymentForm({ firm: given, firms, onClose, onDone }: { firm?: any; firms?: any; onClose: any; onDone: any }) {
  const today = useToday()
  const start = (firm) => {
    const plan = firm?.plan === 'yearly' ? 'yearly' : 'monthly'
    return { firm, plan, amount: firm?.pricePaise ? String(fromPaise(firm.pricePaise)) : '', validUntil: firm ? nextEnd(firm.validUntil, plan, today) : '' }
  }
  const [f, setF] = useState(() => ({ ...start(given), paidOn: today, method: 'upi', reference: '' }))
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = async () => { const { firm, amount, ...rest } = f; await server.addPayment(firm.id, { ...rest, amountPaise: toPaise(amount) }); onDone() }
  return (
    <Form title={given ? `Payment from ${given.name}` : 'Record payment'} button="Record payment" onClose={onClose} onSubmit={save}>
      {!given && <Field label="Company" className="span2"><select className="select" required autoFocus value={f.firm?.id || ''} onChange={(e) => setF({ ...f, ...start(firms.find((x) => x.id === e.target.value)) })}><option value="">Choose…</option>{firms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      <Field label="Amount received (₹)"><input className="input" type="number" required min="0.01" step="0.01" autoFocus={!!given} value={f.amount} onChange={on('amount')} /></Field>
      <Field label="Received on"><input className="input" type="date" required max={today} value={f.paidOn} onChange={on('paidOn')} /></Field>
      <Field label="Paid by"><select className="select" value={f.method} onChange={on('method')}><Options of={METHODS} /></select></Field>
      <Field label="Reference" hint="UTR, cheque no."><input className="input" maxLength={60} value={f.reference} onChange={on('reference')} /></Field>
      <Field label="Plan"><select className="select" value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value, validUntil: f.firm ? nextEnd(f.firm.validUntil, e.target.value, today) : '' })}><Options of={PLANS} skip="trial" /></select></Field>
      <Field label="Plan now ends on"><input className="input" type="date" required min={f.paidOn} value={f.validUntil} onChange={on('validUntil')} /></Field>
    </Form>
  )
}

export function FirmDrawer({ firm: f, payments, onClose, onEdit, onPay }: { firm: any; payments: any; onClose: any; onEdit: any; onPay: any }) {
  const today = useToday(); const state = firmState(f, today)
  const [staff, setStaff] = useState(null)
  useEffect(() => { let on = true; server.firmStaff(f.id).then((r) => on && setStaff(r.staff), (e) => on && setStaff(e.message)); return () => { on = false } }, [f.id])
  const paid = payments.filter((p) => p.firmId === f.id && !p.cancelledAt)
  const fact = (label, value) => <div><div className="tiny muted">{label}</div><b className="small">{value}</b></div>
  const signIn = (u) => (!u.active ? 'Sign-in off' : u.invited ? 'Invited' : u.lastLoginAt ? timeAgo(Date.parse(u.lastLoginAt)) : 'Not signed in yet')
  return (
    <Drawer title={f.name} subtitle={`${stateName(f.stateCode)} · added ${fmtDate(isoOfMs(Date.parse(f.createdAt)))}`} onClose={onClose} footer={<><Button icon={Pencil} onClick={onEdit}>Edit company and plan</Button><Button variant="primary" icon={IndianRupee} onClick={onPay}>Record payment</Button></>}>
      <div className="pf-facts">
        {fact('Status', <Chip tone={state.tone} dot>{state.label}</Chip>)}
        {fact('Plan', [PLANS[f.plan], priceOf(f)].filter(Boolean).join(' · '))}
        {fact('Ends on', f.validUntil ? fmtDate(f.validUntil) : 'No end date')}
        {fact('Active staff', f.staffLimit ? `${f.staff} of ${f.staffLimit}` : f.staff)}
        {fact('Clients with a sign-in', f.clients)}
        {fact('Last sign-in', f.lastLoginAt ? timeAgo(Date.parse(f.lastLoginAt)) : 'Never')}
      </div>
      {f.note && <p className="small pf-note">{f.note}</p>}
      <h4 className="mt mb">Staff</h4>
      {!staff ? <p className="small muted">Loading…</p> : typeof staff === 'string' ? <p className="small muted">{staff}</p> : staff.map((u) => (
        <div key={u.id} className="row sb pf-line"><div style={{ minWidth: 0 }}><b className="small">{u.name}</b><div className="tiny muted ellipsis">{u.role} · {u.email}</div></div><span className="tiny muted" style={{ flex: 'none' }}>{signIn(u)}</span></div>
      ))}
      <h4 className="mt mb">Payments</h4>
      {!paid.length ? <p className="small muted">None recorded yet</p> : paid.map((p) => (
        <div key={p.id} className="row sb pf-line"><div><b className="small">{inrP(p.amountPaise)}</b><div className="tiny muted">{METHODS[p.method]}{p.reference && ` · ${p.reference}`}</div></div><span className="tiny muted">{fmtDate(p.paidOn)}</span></div>
      ))}
    </Drawer>
  )
}
