// The super admin's list of CA firms: count boxes that filter one table, and everything that can be done to a firm.
import { useState } from 'react'
import { BadgeIndianRupee, Building2, CalendarClock, Download, Eye, Hourglass, IndianRupee, KeyRound, LogOut, Pause, Pencil, Play, Plus, Search, Smartphone, type LucideIcon } from 'lucide-react'
import { useToday, useToast } from '../../store/hooks.ts'
import { server } from '../../lib/server.ts'
import { stateName } from '../../lib/validate.ts'
import { fmtDate, isoOfMs, timeAgo } from '../../lib/dates.ts'
import { fromPaise } from '../../lib/amount.ts'
import { download, toCsv } from '../../lib/csv.ts'
import { FIRM_FILTERS, PLANS, WARN_DAYS, firmState } from '../../domain/platform.ts'
import { Button, Chip, Confirm, Empty, PageHeader, Tile } from '../../components/ui.tsx'
import CountBox from '../../components/CountBox.tsx'
import RowMenu from '../../components/RowMenu.tsx'
import SignInLink from '../../components/SignInLink.tsx'
import { FirmDrawer, FirmForm, GivePassword, PaymentForm, priceOf } from './Company.tsx'

const BOXES: [string, string, LucideIcon][] = [['all', 'All companies', Building2], ['trial', 'On trial', Hourglass], ['paid', 'Paid plans', BadgeIndianRupee], ['renew', `Renewal due (${WARN_DAYS} days)`, CalendarClock], ['paused', 'Paused', Pause]]
const safe = (v) => (/^[=+\-@]/.test(v) ? `'${v}` : v) // a name typed as a formula must not run in Excel

export default function Companies({ firms, payments, load }: { firms?: any; payments?: any; load?: any }) {
  const today = useToday(); const toast = useToast()
  const [q, setQ] = useState(''); const [box, setBox] = useState('all')
  const [dialog, setDialog] = useState(null); const [link, setLink] = useState(null)
  const close = () => setDialog(null)
  const send = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); close(); load(); return r } catch (e) { toast(e.message, 'bad'); return null } }
  const handOver = (credentials) => { close(); load(); setLink(credentials) }
  const items = (f) => {
    const many = f.partners.length > 1
    return [
      { label: 'View details', icon: Eye, onClick: () => setDialog({ view: f.id }) },
      { label: 'Record payment', icon: IndianRupee, onClick: () => setDialog({ pay: f }) },
      { label: 'Edit company and plan', icon: Pencil, onClick: () => setDialog({ edit: f }) },
      ...(f.active ? [
        ...f.partners.flatMap((p) => [
          { label: `New password${many ? ` — ${p.name}` : ''}`, icon: KeyRound, onClick: () => setDialog({ give: { firm: f, partner: p, resetMfa: false } }) },
          ...(p.mfaEnabled ? [{ label: `Lost phone: reset authenticator${many ? ` — ${p.name}` : ''}`, icon: Smartphone, onClick: () => setDialog({ give: { firm: f, partner: p, resetMfa: true } }) }] : []),
        ]),
        { label: 'Sign everyone out', icon: LogOut, onClick: () => setDialog({ title: `Sign everyone out of ${f.name}?`, body: 'Use this if a laptop or phone is lost. Staff and clients can sign in again with their password.', confirmLabel: 'Sign out', onConfirm: () => send(() => server.signOutFirm(f.id), 'Everyone was signed out') }) },
        { label: 'Pause company', icon: Pause, onClick: () => setDialog({ title: `Pause ${f.name}?`, body: 'Everyone in this company is signed out and cannot sign in until you resume it. Nothing is deleted.', confirmLabel: 'Pause', onConfirm: () => send(() => server.updateFirm(f.id, { active: false }), `${f.name} paused`) }) },
      ] : [{ label: 'Resume company', icon: Play, onClick: () => send(() => server.updateFirm(f.id, { active: true }), `${f.name} can sign in again`) }]),
    ]
  }
  const inBox = (k) => firms.filter((f) => FIRM_FILTERS[k](f, today))
  const shown = inBox(box).filter((f) => `${f.name} ${f.partners.map((p) => `${p.name} ${p.email} ${p.phone}`).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
  const exportCsv = () => download(`companies-${today}.csv`, `﻿${toCsv([['Company', 'State', 'Managing partner', 'Email', 'Phone', 'Plan', 'Price', 'Ends on', 'Active staff', 'Staff limit', 'Status'],
    ...shown.map((f) => { const [p = {}] = f.partners; return [safe(f.name), stateName(f.stateCode), safe(p.name || ''), safe(p.email || ''), safe(p.phone || ''), PLANS[f.plan], fromPaise(f.pricePaise), f.validUntil, f.staff, f.staffLimit, firmState(f, today).label] })])}`)
  const viewed = dialog?.view && firms.find((f) => f.id === dialog.view)
  return <>
    <PageHeader title="Companies" subtitle="Every CA firm using the platform. Each one sees only its own staff and data." actions={<>{!!firms.length && <Button icon={Download} onClick={exportCsv}>Export</Button>}<Button variant="primary" icon={Plus} onClick={() => setDialog({ add: true })}>Add company</Button></>} />
    {!firms.length ? <Tile><Empty icon={Building2} title="No companies yet">Add the first CA firm and send its managing partner the credentials.</Empty></Tile> : <>
      <div className="cw-boxes five mb">{BOXES.map(([k, label, icon]) => { const n = inBox(k).length; return <CountBox key={k} icon={icon} label={label} value={n} tone={k === 'renew' && n ? 'warn' : undefined} on={box === k} onClick={() => setBox(k)} /> })}</div>
      <Tile title={`${shown.length} ${shown.length === 1 ? 'company' : 'companies'}`} pad={false} action={<span className="search-pill pf-search"><Search size={14} /><input placeholder="Search" aria-label="Search companies" value={q} onChange={(e) => setQ(e.target.value)} /></span>}>
        <div className="table-wrap"><table className="table"><thead><tr><th>Company</th><th>Managing partner</th><th>Plan</th><th>Active staff</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
          <tbody>{shown.map((f) => {
            const s = firmState(f, today)
            return (
              <tr key={f.id}>
                <td><button type="button" className="pf-name" onClick={() => setDialog({ view: f.id })}>{f.name}</button><div className="tiny muted">{stateName(f.stateCode)} · added {fmtDate(isoOfMs(Date.parse(f.createdAt)))}</div></td>
                <td className="small">{f.partners.map((p) => <div key={p.id}>{p.name}<div className="tiny muted">{p.email}{p.phone && ` · ${p.phone}`}</div></div>)}</td>
                <td className="small">{PLANS[f.plan]}{priceOf(f) && ` · ${priceOf(f)}`}<div className="tiny muted">{f.validUntil ? `${f.validUntil < today ? 'ended' : 'until'} ${fmtDate(f.validUntil)}` : 'No end date'}</div></td>
                <td>{f.staff}{f.staffLimit && <span className="muted"> of {f.staffLimit}</span>}</td>
                <td className="small">{f.lastLoginAt ? timeAgo(Date.parse(f.lastLoginAt)) : 'Never'}</td>
                <td><Chip tone={s.tone} dot>{s.label}</Chip></td>
                <td><RowMenu label={`Options for ${f.name}`} items={items(f)} /></td>
              </tr>
            )
          })}</tbody></table></div>
        {!shown.length && <div className="empty">{q.trim() ? `No company matches “${q}”` : 'No companies here'}</div>}
      </Tile>
    </>}
    {dialog?.add && <FirmForm onClose={close} onDone={handOver} />}
    {dialog?.give && <GivePassword {...dialog.give} onClose={close} onDone={handOver} />}
    {dialog?.edit && <FirmForm firm={dialog.edit} onClose={close} onDone={() => { toast('Saved'); close(); load() }} />}
    {dialog?.pay && <PaymentForm firm={dialog.pay} onClose={close} onDone={() => { toast('Payment recorded'); close(); load() }} />}
    {viewed && <FirmDrawer firm={viewed} payments={payments} onClose={close} onEdit={() => setDialog({ edit: viewed })} onPay={() => setDialog({ pay: viewed })} />}
    {dialog?.onConfirm && <Confirm {...dialog} onClose={close} />}
    {link && <SignInLink {...link} onClose={() => setLink(null)} />}
  </>
}
