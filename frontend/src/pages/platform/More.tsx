// The super admin's other pages: payments received, announcements to firms, and the activity log.
import { useCallback, useEffect, useState } from 'react'
import { Ban, IndianRupee, Megaphone, Plus, Trash2 } from 'lucide-react'
import { useToday, useToast } from '../../store/hooks.ts'
import { server } from '../../lib/server.ts'
import { addDays, fmtDate, fmtDateTime, fyOf, isoOfMs, monthStart } from '../../lib/dates.ts'
import { inrP } from '../../lib/format.ts'
import { METHODS, PLANS, received } from '../../domain/platform.ts'
import { Button, Chip, Confirm, Empty, Field, PageHeader, Tile } from '../../components/ui.tsx'
import RowMenu from '../../components/RowMenu.tsx'
import { PaymentForm } from './Company.tsx'

export function Payments({ firms, payments, load }: { firms?: any; payments?: any; load?: any }) {
  const today = useToday(); const toast = useToast(); const fy = fyOf(today)
  const [adding, setAdding] = useState(false); const [wrong, setWrong] = useState(null)
  const cancel = async () => { try { await server.cancelPayment(wrong.id); toast('Entry cancelled') } catch (e) { toast(e.message, 'bad') } setWrong(null); load() }
  const total = (label, from) => <div className="kpi"><span className="l">{label}</span><span className="v">{inrP(received(payments, from, today))}</span></div>
  return <>
    <PageHeader title="Payments" subtitle="Money received from companies. Recording a payment also extends that company’s plan." actions={<Button variant="primary" icon={Plus} disabled={!firms.length} onClick={() => setAdding(true)}>Record payment</Button>} />
    {!payments.length ? <Tile><Empty icon={IndianRupee} title="No payments yet">Record the first one when a company pays you.</Empty></Tile> : <>
      <div className="pf-totals mb">{total('Received this month', monthStart(today))}{total('Received this financial year', fy.start)}</div>
      <Tile pad={false}><div className="table-wrap"><table className="table"><thead><tr><th>Received on</th><th>Company</th><th>Paid by</th><th>Plan</th><th className="num">Amount</th><th /></tr></thead>
        <tbody>{payments.map((p) => (
          <tr key={p.id} className={p.cancelledAt ? 'pf-off' : ''}>
            <td className="small">{fmtDate(p.paidOn)}</td><td><b>{p.firm}</b></td>
            <td className="small">{METHODS[p.method]}{p.reference && <div className="tiny muted">{p.reference}</div>}</td>
            <td className="small">{PLANS[p.plan]}<div className="tiny muted">until {fmtDate(p.validUntil)}</div></td>
            <td className="num"><b>{inrP(p.amountPaise)}</b></td>
            <td>{p.cancelledAt ? <Chip>Cancelled</Chip> : <RowMenu label={`Options for the payment from ${p.firm}`} items={[{ label: 'Cancel this entry', icon: Ban, onClick: () => setWrong(p) }]} />}</td>
          </tr>))}</tbody></table></div></Tile>
    </>}
    {adding && <PaymentForm firms={firms} onClose={() => setAdding(false)} onDone={() => { toast('Payment recorded'); setAdding(false); load() }} />}
    {wrong && <Confirm title="Cancel this entry?" body={`${inrP(wrong.amountPaise)} from ${wrong.firm} will no longer count as received. The plan’s end date stays as it is; change it under Edit company and plan if needed.`} confirmLabel="Cancel entry" onConfirm={cancel} onClose={() => setWrong(null)} />}
  </>
}

export function Announcements({ firms }: { firms?: any }) {
  const today = useToday(); const toast = useToast()
  const blank = { message: '', firmId: '', endsOn: addDays(today, 7) }
  const [f, setF] = useState(blank); const [busy, setBusy] = useState(false); const [list, setList] = useState(null)
  const load = useCallback(async () => { try { setList((await server.announcements()).announcements) } catch (e) { toast(e.message, 'bad') } }, [toast])
  useEffect(() => { load() }, [load])
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const send = async (fn, ok) => { setBusy(true); try { await fn(); toast(ok); return true } catch (e) { toast(e.message, 'bad'); return false } finally { setBusy(false); load() } }
  const post = async (e) => { e.preventDefault(); if (!busy && await send(() => server.announce(f), 'Announcement posted')) setF(blank) }
  return <>
    <PageHeader title="Announcements" subtitle="A message at the top of the app for company staff, for example about an update. Their clients do not see it." />
    <Tile className="mb"><form onSubmit={post}>
      <Field label="Message"><input className="input" required maxLength={300} placeholder="e.g. The app will be updated on Sunday from 10 pm to 11 pm." value={f.message} onChange={on('message')} /></Field>
      <div className="pf-post">
        <Field label="Show to"><select className="select" value={f.firmId} onChange={on('firmId')}><option value="">All companies</option>{firms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Show until" hint="empty = until you take it down"><input className="input" type="date" min={today} value={f.endsOn} onChange={on('endsOn')} /></Field>
        <Button type="submit" variant="primary" icon={Megaphone} disabled={busy || !f.message.trim()}>Post</Button>
      </div>
    </form></Tile>
    {list && !list.length && <Tile><Empty icon={Megaphone} title="No announcements yet" /></Tile>}
    {!!list?.length && <Tile pad={false}><div className="table-wrap"><table className="table"><thead><tr><th>Message</th><th>Shown to</th><th>Posted</th><th>Until</th><th>Status</th><th /></tr></thead>
      <tbody>{list.map((a) => (
        <tr key={a.id}>
          <td style={{ whiteSpace: 'normal', minWidth: 260 }}>{a.message}</td><td className="small">{a.firm || 'All companies'}</td><td className="small">{fmtDate(isoOfMs(Date.parse(a.createdAt)))}</td><td className="small">{a.endsOn ? fmtDate(a.endsOn) : a.live ? 'You take it down' : 'Taken down'}</td>
          <td>{a.live ? <Chip tone="ok" dot>Showing</Chip> : <Chip>Ended</Chip>}</td>
          <td>{a.live && <RowMenu label="Options for this announcement" items={[{ label: 'Take down', icon: Trash2, onClick: () => send(() => server.endAnnouncement(a.id), 'Announcement taken down') }]} />}</td>
        </tr>))}</tbody></table></div></Tile>}
  </>
}

export function Activity({ firms }: { firms?: any }) {
  const toast = useToast()
  const [firm, setFirm] = useState(''); const [page, setPage] = useState(null); const [busy, setBusy] = useState(false)
  useEffect(() => {
    let on = true
    setPage(null); server.activity(firm).then((r) => on && setPage(r), (e) => { if (on) { toast(e.message, 'bad'); setPage({ events: [] }) } })
    return () => { on = false }
  }, [firm, toast])
  const older = async () => {
    setBusy(true)
    try { const r = await server.activity(firm, page.events.at(-1).id); setPage((p) => ({ ...r, events: [...p.events, ...r.events] })) } catch (e) { toast(e.message, 'bad') }
    setBusy(false)
  }
  return <>
    <PageHeader title="Activity" subtitle="Sign-ins and account changes in every company. It does not show their work or clients." actions={<select className="select" aria-label="Company" disabled={busy} value={firm} onChange={(e) => setFirm(e.target.value)}><option value="">All companies</option>{firms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>} />
    {!page ? <div className="empty">Loading…</div> : !page.events.length ? <Tile><Empty title="Nothing here yet" /></Tile> : <Tile pad={false}>
      <div className="table-wrap"><table className="table"><thead><tr><th>When</th><th>Company</th><th>Person</th><th>What happened</th></tr></thead>
        <tbody>{page.events.map((e) => <tr key={e.id}><td className="small">{fmtDateTime(Date.parse(e.at))}</td><td className="small">{e.firm || 'Platform'}</td><td className="small">{e.by || 'Command line'}</td><td style={{ whiteSpace: 'normal', color: e.action === 'auth.login_failed' ? 'var(--bad)' : undefined }}>{e.summary}</td></tr>)}</tbody></table></div>
      {page.more && <div className="center" style={{ padding: 12 }}><Button size="sm" disabled={busy} onClick={older}>Show older</Button></div>}
    </Tile>}
  </>
}
