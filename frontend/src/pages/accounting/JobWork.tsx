// Job work status: our material still with job workers (and the ITC-04 working), and customers' goods held by us.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Boxes, Hammer } from 'lucide-react'
import { Button, Chip, Empty, Field, Seg, Tile } from '../../components/ui.tsx'
import * as L from '../../domain/ledger.ts'
import * as S from '../../domain/stockdocs.ts'
import { qtyText } from '../../domain/stock.ts'
import { fmtShort, diffDays, addMonths, addDays } from '../../lib/dates.ts'
import { DataTable, Head, Note, Select, Stat, useCan } from './kit.tsx'
import { linkTo } from './DocView.tsx'
import { useBooks } from './useBooks.ts'

const NoStock = () => <Empty icon={Boxes} title="This client does not keep stock in these books" />
const Due = ({ due, today }: { due: string; today: string }) => { const d = diffDays(due, today); return d < 0 ? <Chip tone="bad">{-d} d overdue</Chip> : d <= 30 ? <Chip tone="warn">{d} d left</Chip> : <span className="small">{fmtShort(due)}</span> }

// The quarters of the year, for the ITC-04 working.
const quarters = (fy) => [0, 3, 6, 9].map((m) => { const from = addMonths(fy.start, m); return { from, to: addDays(addMonths(from, 3), -1), label: `${fmtShort(from)} to ${fmtShort(addDays(addMonths(from, 3), -1))}` } })

export function PendingMaterial() {
  const { eid, books, st, today, fy, asOf } = useBooks(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const [view, setView] = useState('pending')
  const qs = quarters(fy)
  const [q, setQ] = useState(() => String(Math.max(0, qs.findIndex((x) => asOf >= x.from && asOf <= x.to))))
  const period = qs[Number(q)] || qs[0]
  const accs = useMemo(() => L.accountMap(books), [books])
  const name = (l) => books.items.find((i) => i.id === l.itemId)?.name || l.desc || 'Item'
  const unit = (l) => books.items.find((i) => i.id === l.itemId)?.unit || l.unit || ''
  const rows = useMemo(() => (st.inventory ? S.jobWorkLines(books, eid).filter((r) => r.open > 0).map((r, i) => ({ ...r, id: `${r.doc.id}|${r.line.id}|${i}`, party: accs.get(r.doc.partyId)?.name || '—' })) : []), [books, eid, st.inventory, accs])
  const itc = useMemo(() => (st.inventory ? S.itc04(books, eid, period) : { sent: [], back: [] }), [books, eid, period, st.inventory])
  if (!st.inventory) return <NoStock />
  const overdue = rows.filter((r) => r.due < today), soon = rows.filter((r) => r.due >= today && diffDays(r.due, today) <= 30)
  const workers = new Set(rows.map((r) => r.doc.partyId))
  const goods = (d) => (d.goodsType === 'capital' ? 'Capital goods' : 'Inputs')
  return (
    <>
      <Head title="Pending material and ITC-04" help="Material sent to job workers that has not come back, and the quarterly ITC-04 working. Inputs must return within one year and capital goods within three (section 143), or the challan is treated as a supply.">
        <Seg value={view} onChange={setView} options={[['pending', 'With job workers'], ['itc04', 'ITC-04 working']]} />
      </Head>
      {view === 'pending' ? <>
        <div className="bk-stats">
          <Stat label="Open challan lines" value={rows.length} hint={`${workers.size} job worker${workers.size === 1 ? '' : 's'}`} />
          <Stat label="Overdue" value={overdue.length} tone={overdue.length ? 'bad' : undefined} hint="past the return deadline" />
          <Stat label="Due within 30 days" value={soon.length} tone={soon.length ? 'warn' : undefined} />
        </div>
        <DataTable rows={rows} onRow={(r) => nav(`/accounting/${eid}/${linkTo(r.doc.kind, r.doc.id)}`)} file="job-work-pending" placeholder="Job worker, challan or item" empty="Nothing is with a job worker" emptyHelp="Material sent on a job work challan shows here until it comes back or is used."
          search={(r) => `${r.party} ${r.doc.number} ${name(r.line)} ${r.doc.process || ''}`}
          tabs={[['all', 'All', () => true], ['over', 'Overdue', (r) => r.due < today], ['soon', 'Due in 30 days', (r) => r.due >= today && diffDays(r.due, today) <= 30]]}
          cols={[
            { h: 'Challan', c: (r) => <><b>{r.doc.number}</b><div className="tiny faint">{fmtShort(r.doc.date)}{r.doc.process ? ` · ${r.doc.process}` : ''}</div></>, csv: (r) => r.doc.number },
            { h: 'Job worker', c: (r) => r.party, csv: (r) => r.party },
            { h: 'Material', c: (r) => <>{name(r.line)}<div className="tiny faint">{goods(r.doc)}</div></>, csv: (r) => name(r.line) },
            { h: 'Sent', amt: true, c: (r) => `${qtyText(r.line.qty)} ${unit(r.line)}`, csv: (r) => r.line.qty },
            { h: 'Used', amt: true, c: (r) => (r.used ? qtyText(r.used) : '—'), csv: (r) => r.used },
            { h: 'Returned unused', amt: true, c: (r) => (r.returned ? qtyText(r.returned) : '—'), csv: (r) => r.returned },
            { h: 'Still out', amt: true, c: (r) => <b>{qtyText(r.open)}</b>, csv: (r) => r.open },
            { h: 'Must return by', c: (r) => <Due due={r.due} today={today} />, csv: (r) => r.due },
            { h: '', c: (r) => edit && <Button size="xs" icon={Hammer} onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/jobwork-receipts?new=1&party=${encodeURIComponent(r.doc.partyId)}`) }}>Record receipt</Button> },
          ]} />
      </> : <>
        <Tile className="mb"><div className="row wrap gap">
          <Field label="Quarter"><Select value={q} onChange={setQ} options={qs.map((x, i) => [String(i), x.label])} /></Field>
          <span className="grow" />
          <div className="bk-stats" style={{ margin: 0 }}><Stat label="Sent out" value={itc.sent.length} hint="challan lines" /><Stat label="Came back or used" value={itc.back.length} hint="receipt lines" /></div>
        </div></Tile>
        <h3 className="small mb-s">Table 4: goods sent to job workers</h3>
        <DataTable rows={itc.sent.map((r, i) => ({ ...r, id: `s${i}` }))} onRow={(r) => nav(`/accounting/${eid}/${linkTo(r.doc.kind, r.doc.id)}`)} file={`itc04-sent-${period.from}`} empty="Nothing was sent out in this quarter"
          cols={[{ h: 'Challan', c: (r) => <b>{r.doc.number}</b>, csv: (r) => r.doc.number }, { h: 'Date', c: (r) => fmtShort(r.doc.date), csv: (r) => r.doc.date }, { h: 'Job worker', c: (r) => accs.get(r.doc.partyId)?.name || '—', csv: (r) => accs.get(r.doc.partyId)?.name || '' }, { h: 'Their GSTIN', c: (r) => (accs.get(r.doc.partyId)?.gstin ? 'Registered' : 'Unregistered'), csv: (r) => accs.get(r.doc.partyId)?.gstin || '' }, { h: 'Goods', c: (r) => <>{name(r.line)}<div className="tiny faint">{goods(r.doc)}</div></>, csv: (r) => name(r.line) }, { h: 'Quantity', amt: true, c: (r) => `${qtyText(r.line.qty)} ${unit(r.line)}`, csv: (r) => r.line.qty }]} />
        <h3 className="small mb-s mt">Table 5: goods received back or used</h3>
        <DataTable rows={itc.back.map((r, i) => ({ ...r, id: `b${i}` }))} onRow={(r) => nav(`/accounting/${eid}/${linkTo(r.doc.kind, r.doc.id)}`)} file={`itc04-back-${period.from}`} empty="Nothing came back in this quarter"
          cols={[{ h: 'Receipt', c: (r) => <b>{r.doc.number}</b>, csv: (r) => r.doc.number }, { h: 'Date', c: (r) => fmtShort(r.doc.date), csv: (r) => r.doc.date }, { h: 'Job worker', c: (r) => accs.get(r.doc.partyId)?.name || '—', csv: (r) => accs.get(r.doc.partyId)?.name || '' }, { h: 'Goods', c: (r) => name(r.line), csv: (r) => name(r.line) }, { h: 'Quantity', amt: true, c: (r) => `${qtyText(r.line.qty)} ${unit(r.line)}`, csv: (r) => r.line.qty }, { h: 'How', c: (r) => r.how, csv: (r) => r.how }]} />
        <Tile className="mt"><Note>ITC-04 is filed half-yearly by businesses with turnover above ₹5 crore and yearly by others (demo rule: check the current notification). Export the two tables as CSV for the return.</Note></Tile>
      </>}
    </>
  )
}

export function HeldGoods() {
  const { eid, books, st, today } = useBooks(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const accs = useMemo(() => L.accountMap(books), [books])
  const name = (l) => books.items.find((i) => i.id === l.itemId)?.name || l.desc || 'Material'
  const unit = (l) => books.items.find((i) => i.id === l.itemId)?.unit || l.unit || ''
  const rows = useMemo(() => (st.inventory ? S.heldForCustomers(books, eid).map((r, i) => ({ ...r, id: `${r.doc.id}|${r.line.id}|${i}`, party: accs.get(r.doc.partyId)?.name || '—' })) : []), [books, eid, st.inventory, accs])
  if (!st.inventory) return <NoStock />
  const open = rows.filter((r) => r.open > 0), overdue = open.filter((r) => r.due < today)
  return (
    <>
      <Head title="Customers’ goods with us" help="Material customers sent for job work. It is theirs, so it is never counted in stock: this list is the only record. Return it within a year (inputs) or three (capital goods), and invoice the job charges separately." />
      <div className="bk-stats">
        <Stat label="Open lines" value={open.length} hint={`${new Set(open.map((r) => r.doc.partyId)).size} customer${new Set(open.map((r) => r.doc.partyId)).size === 1 ? '' : 's'}`} />
        <Stat label="Overdue to return" value={overdue.length} tone={overdue.length ? 'bad' : undefined} />
        <Stat label="Fully returned" value={rows.length - open.length} />
      </div>
      <DataTable rows={rows} onRow={(r) => nav(`/accounting/${eid}/${linkTo(r.doc.kind, r.doc.id)}`)} file="customer-goods-held" placeholder="Customer, challan or material" empty="No customer material is with us" emptyHelp="Record what a customer sends under Job Work Inward → Receive Material."
        search={(r) => `${r.party} ${r.doc.number} ${r.doc.refNo || ''} ${name(r.line)}`}
        tabs={[['open', 'With us', (r) => r.open > 0], ['over', 'Overdue', (r) => r.open > 0 && r.due < today], ['done', 'Returned', (r) => !(r.open > 0)], ['all', 'All', () => true]]}
        cols={[
          { h: 'Customer', c: (r) => <><b>{r.party}</b><div className="tiny faint">{r.doc.process || ''}</div></>, csv: (r) => r.party },
          { h: 'Received on', c: (r) => <>{r.doc.number}<div className="tiny faint">{fmtShort(r.doc.date)}{r.doc.refNo ? ` · their ${r.doc.refNo}` : ''}</div></>, csv: (r) => r.doc.number },
          { h: 'Material', c: (r) => name(r.line), csv: (r) => name(r.line) },
          { h: 'Received', amt: true, c: (r) => `${qtyText(r.line.qty)} ${unit(r.line)}`, csv: (r) => r.line.qty },
          { h: 'Returned', amt: true, c: (r) => (r.back ? qtyText(r.back) : '—'), csv: (r) => r.back },
          { h: 'With us', amt: true, c: (r) => <b>{qtyText(r.open)}</b>, csv: (r) => r.open },
          { h: 'Return by', c: (r) => (r.open > 0 ? <Due due={r.due} today={today} /> : <Chip tone="ok">Returned</Chip>), csv: (r) => r.due },
          { h: '', c: (r) => edit && r.open > 0 && <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/jobwork-in-returns?new=1&party=${encodeURIComponent(r.doc.partyId)}`) }}>Return goods</Button> },
        ]} />
    </>
  )
}
