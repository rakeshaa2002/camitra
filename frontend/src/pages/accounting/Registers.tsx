// Stock reports, pending orders, the period-end cut-off list and the bulk screens that make many documents at once.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Boxes, Check, Layers } from 'lucide-react'
import { useApi, useToast } from '../../store/hooks.ts'
import { Button, Chip, Empty, Field, Seg, Tile, Toggle } from '../../components/ui.tsx'
import * as L from '../../domain/ledger.ts'
import * as E from '../../domain/erp.ts'
import { calcLine, DOC_KINDS } from '../../domain/trade.ts'
import { placeName, mainPlace, locationsOf, notBilledValue, ownQty, qtyText, stockByPlace, stockSummary } from '../../domain/stock.ts'
import { inrP, inrShort } from '../../lib/format.ts'
import { fmtShort, addDays, diffDays } from '../../lib/dates.ts'
import { DataTable, DateInput, Head, Note, Select, Stat, useCan } from './kit.tsx'
import { ItemDrawer } from './Items.tsx'
import { linkTo } from './DocView.tsx'
import { useBooks } from './useBooks.ts'

const NoStock = () => <Empty icon={Boxes} title="This client does not keep stock in these books" />
const money = (p) => (p / 100).toFixed(2)

// ───────────── stock summary and stock by location ─────────────
export function StockReport() {
  const { eid, books, st, fy, asOf } = useBooks()
  const [sp, setSp] = useSearchParams()
  const view = sp.get('v') === 'place' ? 'place' : 'summary'
  const at = sp.get('at') || ''
  const [from, setFrom] = useState(fy.start); const [to, setTo] = useState(asOf)
  const [open, setOpen] = useState(null)
  useEffect(() => { setFrom(fy.start); setTo(asOf) }, [fy.id, fy.start, asOf])
  const setView = (v) => { const n = new URLSearchParams(sp); if (v === 'place') n.set('v', 'place'); else { n.delete('v'); n.delete('at') } setSp(n) }
  const setAt = (id) => { const n = new URLSearchParams(sp); if (id) n.set('at', id); else n.delete('at'); setSp(n) }
  const sum = useMemo(() => (st.inventory ? stockSummary(books, eid, { from, to }) : { rows: [], total: 0 }), [books, eid, from, to, st.inventory])
  const places = useMemo(() => (st.inventory ? stockByPlace(books, eid, to) : []), [books, eid, to, st.inventory])
  if (!st.inventory) return <NoStock />
  const live = (r) => r.item.active !== false || r.qty || r.inQty || r.outQty || r.openQty
  const rows = sum.rows.filter((r) => !E.isParent(books, r.item.id) && live(r)).map((r) => ({ ...r, id: r.item.id })).sort((a, b) => a.item.name.localeCompare(b.item.name))
  const stores = locationsOf(books, eid).filter((l) => l.active !== false || places.some((r) => Math.abs(r.places.get(l.id) || 0) > 1e-6))
  const atRows = places.filter((r) => !E.isParent(books, r.item.id) && (at ? (r.places.get(at) || 0) > 1e-6 : Math.abs(r.qty) > 1e-6 || r.places.size)).map((r) => ({ ...r, id: r.item.id, unit: r.qty ? r.value / r.qty : 0 })).sort((a, b) => a.item.name.localeCompare(b.item.name))
  const share = (r, q) => Math.round(r.unit * q)
  const elsewhere = (r) => Math.round((r.qty - ownQty(r.places)) * 1000) / 1000
  const low = rows.filter((r) => r.item.reorder > 0 && r.qty < r.item.reorder)
  const dead = rows.filter((r) => r.qty > 0 && !r.outQty)
  return (
    <>
      <Head title={view === 'place' ? 'Stock by location' : 'Stock summary'} help={view === 'place' ? 'What is at each store, branch, floor, job worker or customer, valued at the item’s average cost.' : 'Opening, receipts, issues and closing stock for the period, valued at weighted average cost.'}>
        <Seg value={view} onChange={setView} options={[['summary', 'Summary'], ['place', 'By location']]} />
      </Head>
      <Tile className="mb"><div className="bk-fields">
        {view === 'summary' && <Field label="From"><DateInput value={from} min={fy.start} max={to} onChange={setFrom} /></Field>}
        <Field label={view === 'summary' ? 'To' : 'As at'}><DateInput value={to} min={from} max={fy.end} onChange={setTo} /></Field>
        {view === 'place' && <Field label="Location" className="wide"><Select value={at} blank="Every location" onChange={setAt} options={stores.map((l) => [l.id, l.name])} /></Field>}
      </div></Tile>
      {view === 'summary' ? <>
        <div className="bk-stats">
          <Stat label="Closing stock" value={inrShort(sum.total / 100)} hint={`${rows.filter((r) => r.qty > 0).length} items in stock`} />
          <Stat label="Received in the period" value={inrShort(rows.reduce((t, r) => t + r.inValue, 0) / 100)} />
          <Stat label="Issued or sold" value={inrShort(rows.reduce((t, r) => t + r.outValue, 0) / 100)} />
          <Stat label="Below reorder level" value={low.length} tone={low.length ? 'warn' : undefined} />
          <Stat label="No movement out" value={dead.length} hint="in stock, nothing issued" />
        </div>
        <DataTable rows={rows} onRow={(r) => setOpen(r.id)} file="stock-summary" placeholder="Item, code, brand or category" empty="No items yet" size={80}
          search={(r) => `${r.item.name} ${r.item.code || ''} ${r.item.brand || ''} ${r.item.category || ''} ${r.item.type || ''}`}
          tabs={[['all', 'All', () => true], ['stock', 'In stock', (r) => r.qty > 0], ['low', 'Below reorder', (r) => r.item.reorder > 0 && r.qty < r.item.reorder], ['nil', 'Nil stock', (r) => !r.qty]]}
          cols={[
            { h: 'Item', c: (r) => <><b>{r.item.name}</b><div className="tiny faint">{[r.item.code, r.item.brand, r.item.unit].filter(Boolean).join(' · ')}</div></>, csv: (r) => r.item.name },
            { h: 'Opening', amt: true, c: (r) => <>{qtyText(r.openQty)}<div className="tiny faint">{inrP(r.openValue)}</div></>, csv: (r) => r.openQty },
            { h: 'In', amt: true, c: (r) => (r.inQty ? <>{qtyText(r.inQty)}<div className="tiny faint">{inrP(r.inValue)}</div></> : '—'), csv: (r) => r.inQty },
            { h: 'Out', amt: true, c: (r) => (r.outQty ? <>{qtyText(r.outQty)}<div className="tiny faint">{inrP(r.outValue)}</div></> : '—'), csv: (r) => r.outQty },
            { h: 'Closing', amt: true, c: (r) => <b>{qtyText(r.qty)} <span className="tiny faint">{r.item.unit}</span></b>, csv: (r) => r.qty },
            { h: 'Average cost', amt: true, c: (r) => (r.qty ? inrP(r.avgCost) : '—'), csv: (r) => money(r.avgCost) },
            { h: 'Closing value', amt: true, c: (r) => inrP(r.value), csv: (r) => money(r.value) },
          ]}
          foot={(list) => <tr className="total"><td className="small">Total of {list.length} shown</td><td className="amt">{inrP(list.reduce((t, r) => t + r.openValue, 0))}</td><td className="amt">{inrP(list.reduce((t, r) => t + r.inValue, 0))}</td><td className="amt">{inrP(list.reduce((t, r) => t + r.outValue, 0))}</td><td colSpan={2} /><td className="amt">{inrP(list.reduce((t, r) => t + r.value, 0))}</td></tr>} />
      </> : at ? (
        <DataTable rows={atRows} onRow={(r) => setOpen(r.id)} file="stock-at-location" placeholder="Item, code or brand" empty="Nothing is kept here" search={(r) => `${r.item.name} ${r.item.code || ''} ${r.item.brand || ''}`}
          cols={[
            { h: 'Item', c: (r) => <><b>{r.item.name}</b><div className="tiny faint">{[r.item.code, r.item.brand].filter(Boolean).join(' · ')}</div></>, csv: (r) => r.item.name },
            { h: `At ${placeName(books, eid, at)}`, amt: true, c: (r) => <b>{qtyText(r.places.get(at) || 0)} <span className="tiny faint">{r.item.unit}</span></b>, csv: (r) => r.places.get(at) || 0 },
            { h: 'Everywhere', amt: true, c: (r) => qtyText(r.qty), csv: (r) => r.qty },
            { h: 'Average cost', amt: true, c: (r) => inrP(Math.round(r.unit)), csv: (r) => money(Math.round(r.unit)) },
            { h: 'Value here', amt: true, c: (r) => inrP(share(r, r.places.get(at) || 0)), csv: (r) => money(share(r, r.places.get(at) || 0)) },
          ]}
          foot={(list) => <tr className="total"><td className="small">Total of {list.length} shown</td><td colSpan={3} /><td className="amt">{inrP(list.reduce((t, r) => t + share(r, r.places.get(at) || 0), 0))}</td></tr>} />
      ) : (
        <DataTable rows={atRows} onRow={(r) => setOpen(r.id)} file="stock-by-location" placeholder="Item, code or brand" empty="No stock yet" search={(r) => `${r.item.name} ${r.item.code || ''} ${r.item.brand || ''}`}
          cols={[
            { h: 'Item', c: (r) => <><b>{r.item.name}</b><div className="tiny faint">{r.item.unit}</div></>, csv: (r) => r.item.name },
            ...stores.map((l) => ({ h: l.name, amt: true, c: (r) => { const q = r.places.get(l.id) || 0; return Math.abs(q) > 1e-6 ? qtyText(q) : <span className="faint">—</span> }, csv: (r) => r.places.get(l.id) || 0 })),
            { h: 'Elsewhere', amt: true, c: (r) => { const q = elsewhere(r); return Math.abs(q) > 1e-6 ? <span title="In transit, with a job worker or out on approval">{qtyText(q)}</span> : <span className="faint">—</span> }, csv: (r) => elsewhere(r) },
            { h: 'Total', amt: true, c: (r) => <b>{qtyText(r.qty)}</b>, csv: (r) => r.qty },
            { h: 'Value', amt: true, c: (r) => inrP(r.value), csv: (r) => money(r.value) },
          ]}
          foot={(list) => <tr className="total"><td className="small">Total of {list.length} shown</td>{stores.map((l) => <td key={l.id} className="amt">{inrP(list.reduce((t, r) => t + share(r, r.places.get(l.id) || 0), 0))}</td>)}<td colSpan={2} /><td className="amt">{inrP(list.reduce((t, r) => t + r.value, 0))}</td></tr>} />
      )}
      <Tile className="mt"><Note>Goods in transit between locations, with a job worker or out on a returnable challan are still this business’s stock, so they are counted under “Elsewhere”. A customer’s material received for job work is never counted.</Note></Tile>
      {open && <ItemDrawer itemId={open} onClose={() => setOpen(null)} />}
    </>
  )
}

// ───────────── pending orders ─────────────
// Confirmed sales orders not yet fully dispatched or invoiced, and purchase orders not yet fully received or billed.
export function PendingOrders() {
  const { eid, books, today } = useBooks(); const nav = useNavigate()
  const [side, setSide] = useState('so')
  const rows = useMemo(() => {
    const map = E.taken(books, eid); const accs = L.accountMap(books)
    return (books.docs || []).filter((d) => d.entityId === eid && d.kind === side && DOC_KINDS[side].ready.includes(d.status)).map((d) => {
      const lines = E.openLines(d, map), open = lines.filter((l) => l.open > 0)
      if (!open.length) return null
      const value = open.reduce((t, l) => t + calcLine({ ...l, qty: l.open }, { inclusive: !!d.inclusive }).total, 0)
      return { id: d.id, d, open, value, party: accs.get(d.partyId)?.name || '—', part: lines.some((l) => l.used > 0), late: !!d.neededBy && d.neededBy < today, items: open.map((l) => `${books.items.find((i) => i.id === l.itemId)?.name || l.desc || 'Item'}: ${qtyText(l.open)}`) }
    }).filter(Boolean).sort((a, b) => (a.d.neededBy || '9').localeCompare(b.d.neededBy || '9') || a.d.date.localeCompare(b.d.date))
  }, [books, eid, side, today])
  const sales = side === 'so'
  const late = rows.filter((r) => r.late)
  return (
    <>
      <Head title="Pending orders" help="Orders still to be delivered or received, with what is left open on each. Dispatch, invoice, receive or bill from the order itself.">
        <Seg value={side} onChange={setSide} options={[['so', 'Sales orders'], ['po', 'Purchase orders']]} />
      </Head>
      <div className="bk-stats">
        <Stat label="Open orders" value={rows.length} />
        <Stat label="Open value" value={inrShort(rows.reduce((t, r) => t + r.value, 0) / 100)} hint="including GST" />
        <Stat label="Past the needed-by date" value={late.length} tone={late.length ? 'bad' : undefined} />
        <Stat label="Partly done" value={rows.filter((r) => r.part).length} />
      </div>
      <DataTable rows={rows} onRow={(r) => nav(`/accounting/${eid}/${linkTo(r.d.kind, r.d.id)}`)} file={sales ? 'pending-sales-orders' : 'pending-purchase-orders'} placeholder={`${sales ? 'Customer' : 'Supplier'}, number or item`} empty={`No pending ${sales ? 'sales' : 'purchase'} orders`} emptyHelp="Confirmed orders appear here until everything on them is delivered and billed."
        search={(r) => `${r.party} ${r.d.number} ${r.d.refNo || ''} ${r.items.join(' ')}`}
        tabs={[['all', 'All', () => true], ['late', 'Overdue', (r) => r.late], ['part', 'Partly done', (r) => r.part], ['fresh', 'Not started', (r) => !r.part]]}
        cols={[
          { h: 'Date', c: (r) => fmtShort(r.d.date), csv: (r) => r.d.date },
          { h: 'Number', c: (r) => <><b>{r.d.number}</b>{r.d.refNo && <div className="tiny faint">Ref. {r.d.refNo}</div>}</>, csv: (r) => r.d.number },
          { h: sales ? 'Customer' : 'Supplier', c: (r) => r.party, csv: (r) => r.party },
          { h: 'Needed by', c: (r) => (r.d.neededBy ? <span className={r.late ? 'row gap-s' : ''}>{fmtShort(r.d.neededBy)}{r.late && <Chip tone="bad">{diffDays(today, r.d.neededBy)} d late</Chip>}</span> : '—'), csv: (r) => r.d.neededBy || '' },
          { h: 'Still open', c: (r) => <>{r.items.slice(0, 3).map((x) => <div key={x} className="tiny">{x}</div>)}{r.items.length > 3 && <div className="tiny faint">and {r.items.length - 3} more</div>}</>, csv: (r) => r.items.join('; ') },
          { h: 'Open value', amt: true, c: (r) => inrP(r.value), csv: (r) => money(r.value) },
          { h: '', c: (r) => <Chip tone={r.part ? 'warn' : 'info'}>{r.part ? DOC_KINDS[side].part : 'Open'}</Chip> },
        ]}
        foot={(list) => <tr className="total"><td className="small" colSpan={5}>Total of {list.length} shown</td><td className="amt">{inrP(list.reduce((t, r) => t + r.value, 0))}</td><td /></tr>} />
    </>
  )
}

// ───────────── cut-off: received but not billed, dispatched but not invoiced ─────────────
export function CutOff() {
  const { eid, books, st, fy, asOf } = useBooks(); const nav = useNavigate()
  const [date, setDate] = useState(asOf)
  useEffect(() => { setDate(asOf) }, [fy.id, asOf])
  const data = useMemo(() => {
    if (!st.inventory) return { grn: [], dispatch: [], accrued: 0 }
    // only what existed on that date counts: a bill or invoice made later does not close the gap
    const upTo = { ...books, docs: (books.docs || []).filter((d) => d.date <= date), stockDocs: (books.stockDocs || []).filter((d) => d.date <= date), journals: books.journals.filter((j) => j.date <= date) }
    const map = E.taken(upTo, eid); const accs = L.accountMap(books)
    const list = (kind) => upTo.docs.filter((d) => d.entityId === eid && d.kind === kind && d.status === 'confirmed').map((d) => {
      const open = E.openLines(d, map).filter((l) => l.open > 0)
      if (!open.length) return null
      const value = open.reduce((t, l) => t + (kind === 'grn' ? Math.round(((l.value || 0) * l.open) / (l.qty || 1)) : calcLine({ ...l, qty: l.open }, { inclusive: !!d.inclusive }).taxable), 0)
      return { id: d.id, d, open, value, party: accs.get(d.partyId)?.name || '—', items: open.map((l) => `${books.items.find((i) => i.id === l.itemId)?.name || l.desc || 'Item'}: ${qtyText(l.open)}`), age: diffDays(date, d.date) }
    }).filter(Boolean).sort((a, b) => a.d.date.localeCompare(b.d.date))
    return { grn: list('grn'), dispatch: list('dispatch'), accrued: notBilledValue(books, eid, date) }
  }, [books, eid, date, st.inventory])
  if (!st.inventory) return <NoStock />
  const table = (rows, sales, file) => (
    <DataTable rows={rows} onRow={(r) => nav(`/accounting/${eid}/${linkTo(r.d.kind, r.d.id)}`)} file={file} empty={sales ? 'Every dispatch up to this date has been invoiced' : 'Every goods receipt up to this date has been billed'}
      cols={[
        { h: 'Date', c: (r) => <>{fmtShort(r.d.date)}<div className="tiny faint">{r.age} days</div></>, csv: (r) => r.d.date },
        { h: 'Number', c: (r) => <><b>{r.d.number}</b>{r.d.refNo && <div className="tiny faint">Ref. {r.d.refNo}</div>}</>, csv: (r) => r.d.number },
        { h: sales ? 'Customer' : 'Supplier', c: (r) => r.party, csv: (r) => r.party },
        { h: sales ? 'Not invoiced' : 'Not billed', c: (r) => <>{r.items.slice(0, 3).map((x) => <div key={x} className="tiny">{x}</div>)}{r.items.length > 3 && <div className="tiny faint">and {r.items.length - 3} more</div>}</>, csv: (r) => r.items.join('; ') },
        { h: sales ? 'Value (before GST)' : 'Cost', amt: true, c: (r) => inrP(r.value), csv: (r) => money(r.value) },
        { h: '', c: (r) => <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/${sales ? 'bulk-invoice?from=dispatch' : 'bulk-bill?from=grn'}`) }}>{sales ? 'Invoice' : 'Enter bill'}</Button> },
      ]}
      foot={(list) => <tr className="total"><td className="small" colSpan={4}>Total of {list.length} shown</td><td className="amt">{inrP(list.reduce((t, r) => t + r.value, 0))}</td><td /></tr>} />
  )
  return (
    <>
      <Head title="Not billed or not invoiced" help="For the period end: goods that came in without the supplier’s bill, and goods that went out without an invoice. Use it before closing a month or the year.">
        <span className="row gap-s small muted">As at <DateInput aria-label="Cut-off date" value={date} min={fy.start} max={fy.end} onChange={setDate} /></span>
      </Head>
      <div className="bk-stats">
        <Stat label="Received, not billed" value={inrShort(data.grn.reduce((t, r) => t + r.value, 0) / 100)} hint={`${data.grn.length} goods receipt${data.grn.length === 1 ? '' : 's'}`} tone={data.grn.length ? 'warn' : undefined} />
        <Stat label="Accrued in the books" value={inrShort(data.accrued / 100)} hint="goods received, bill not posted" />
        <Stat label="Dispatched, not invoiced" value={inrShort(data.dispatch.reduce((t, r) => t + r.value, 0) / 100)} hint={`${data.dispatch.length} dispatch${data.dispatch.length === 1 ? '' : 'es'}`} tone={data.dispatch.length ? 'warn' : undefined} />
      </div>
      <h3 className="small mb-s">Goods received, supplier’s bill not entered</h3>
      {table(data.grn, false, 'grn-not-billed')}
      <h3 className="small mb-s mt">Goods dispatched, invoice not raised</h3>
      {table(data.dispatch, true, 'dispatched-not-invoiced')}
      <Tile className="mt"><Note>Goods received are already in stock and accrued to “Goods received, not billed”, so the purchase shows in the right period even before the bill. A dispatch without an invoice means revenue, GST and the customer’s debit are all missing: invoice it before the GST return for that month.</Note></Tile>
    </>
  )
}

// What each bulk screen makes, and from what. Dispatches and receipts are documents; invoices and bills are vouchers.
const BULK = {
  dispatch: { title: 'Bulk dispatch from orders', from: [['so', 'Sales orders']], made: 'dispatches', sales: true },
  invoice: { title: 'Bulk sales invoices', from: [['so', 'From orders'], ['dispatch', 'From dispatches']], made: 'invoices', sales: true },
  grn: { title: 'Bulk goods receipt from orders', from: [['po', 'Purchase orders']], made: 'goods receipt notes', sales: false },
  bill: { title: 'Bulk purchase bills', from: [['po', 'From orders'], ['grn', 'From goods receipts']], made: 'bills', sales: false },
}
const isDoc = (target) => ['dispatch', 'grn'].includes(target)

// Turns many open orders or challans into the next document at once, one for each. One that cannot be made (for example
// short of stock) is listed with the reason and the others still go through.
export function Bulk({ target }: { target?: any }) {
  const { eid, books, fy, today } = useBooks(); const api = useApi(); const toast = useToast(); const nav = useNavigate(); const edit = useCan('accounting.create')
  const cfg = BULK[target] || BULK.invoice
  const [sp, setSp] = useSearchParams()
  const from = cfg.from.some((x) => x[0] === sp.get('from')) ? sp.get('from') : cfg.from[0][0]
  const setFrom = (v) => { const n = new URLSearchParams(sp); n.set('from', v); setSp(n, { replace: true }) }
  const [f, setF] = useState({ partyId: '', agentId: '', start: addDays(today, -30) < fy.start ? fy.start : addDays(today, -30), end: today > fy.end ? fy.end : today })
  const [date, setDate] = useState(today > fy.end ? fy.end : today)
  const [confirm, setConfirm] = useState(true)
  const [pick, setPick] = useState({}); const [billNo, setBillNo] = useState({})
  const [busy, setBusy] = useState(false); const [result, setResult] = useState(null)
  const parties = L.accountsOf(books, eid).filter((a) => a.group === (cfg.sales ? 'sundry_debtors' : 'sundry_creditors')).sort((a, b) => a.name.localeCompare(b.name))
  const agents = (books.agents || []).filter((a) => a.entityId === eid && a.sides.includes(cfg.sales ? 'sales' : 'purchase'))
  const rows = useMemo(() => E.sourcesFor(books, eid, target).filter((s) => s.kind === from && s.date >= f.start && s.date <= f.end && (!f.partyId || s.partyId === f.partyId) && (!f.agentId || s.doc?.agentId === f.agentId)).map((s) => {
    const open = s.lines.filter((l) => l.open > 0)
    return { s, open, value: open.reduce((t, l) => t + calcLine(E.pulledLine(s, l, l.open), { inclusive: s.inclusive }).total, 0), part: open.some((l) => l.open < l.qty) || open.length < s.lines.length }
  }).reverse(), [books, eid, target, from, f])
  const chosen = rows.filter((r) => pick[r.s.id])
  const name = (id) => books.accounts.find((a) => a.id === id)?.name || ''
  const many = (n) => (n === 1 ? cfg.made.replace(/s$/, '') : cfg.made)
  const all = rows.length > 0 && rows.every((r) => pick[r.s.id])

  const make = async () => {
    if (target === 'bill' && chosen.some((r) => !(billNo[r.s.id] || '').trim())) return toast('Enter the supplier’s bill number for each one', 'bad')
    setBusy(true)
    const done = [], failed = []
    for (const { s, open } of chosen) {
      try {
        if (isDoc(target)) {
          const d = s.doc
          api.accounting.saveDoc(eid, { kind: target, partyId: s.partyId, date, lines: open.map((l) => E.pulledLine(s, l, l.open)), inclusive: s.inclusive, agentId: d.agentId || '', placeId: d.placeId || mainPlace(eid), shipTo: d.shipTo || '', refNo: d.refNo || '', terms: d.terms || '', logistics: d.logistics || {} }, { confirm })
        } else api.accounting.convertDoc(s.id, { date, invoiceNo: (billNo[s.id] || '').trim() || undefined })
        done.push(s.number)
      } catch (e) { failed.push(`${s.number}: ${e.message}`) }
    }
    setBusy(false); setPick({}); setResult({ done, failed })
    toast(`${done.length} ${many(done.length)} made${failed.length ? `, ${failed.length} could not be made` : ''}`, failed.length ? 'warn' : 'ok')
  }

  return (
    <>
      <Head title={cfg.title} help={`Choose open ${cfg.from.map((x) => x[1].replace('From ', '').toLowerCase()).join(' or ')} and make one ${cfg.made.replace(/s$/, '')} for each, with everything still open on it.`} />
      <Tile className="mb"><div className="bk-fields">
        {cfg.from.length > 1 && <div className="full"><Seg value={from} onChange={(v) => { setFrom(v); setPick({}) }} options={cfg.from} /></div>}
        <Field label={cfg.sales ? 'Customer' : 'Supplier'} className="wide"><Select value={f.partyId} blank="Everyone" onChange={(v) => setF({ ...f, partyId: v })} options={parties.map((a) => [a.id, a.name])} /></Field>
        {agents.length > 0 && <Field label={cfg.sales ? 'Salesman or agent' : 'Agent'}><Select value={f.agentId} blank="Everyone" onChange={(v) => setF({ ...f, agentId: v })} options={agents.map((a) => [a.id, a.name])} /></Field>}
        <Field label="From"><DateInput value={f.start} max={f.end} onChange={(v) => setF({ ...f, start: v })} /></Field>
        <Field label="To"><DateInput value={f.end} min={f.start} onChange={(v) => setF({ ...f, end: v })} /></Field>
      </div></Tile>
      <Tile pad={false}>
        {!rows.length ? <Empty icon={Layers} title="Nothing open here">Change the filters, or confirm the {cfg.from.find((x) => x[0] === from)[1].replace('From ', '').toLowerCase()} first.</Empty> : <div className="table-wrap"><table className="table dense">
          <thead><tr><th style={{ width: 34 }}><input type="checkbox" aria-label="Choose all" checked={all} onChange={() => setPick(all ? {} : Object.fromEntries(rows.map((r) => [r.s.id, true])))} /></th><th>Date</th><th>Number</th><th>Their ref.</th><th>{cfg.sales ? 'Customer' : 'Supplier'}</th><th>Location</th><th className="amt">Open value</th>{target === 'bill' && <th style={{ width: 170 }}>Supplier’s bill no.</th>}</tr></thead>
          <tbody>{rows.map(({ s, value, part }) => <tr key={s.id} className="click" onClick={(e) => { if ((e.target as HTMLElement).closest('input')) return; setPick({ ...pick, [s.id]: !pick[s.id] }) }}>
            <td><input type="checkbox" aria-label={`Choose ${s.number}`} checked={!!pick[s.id]} onChange={() => setPick({ ...pick, [s.id]: !pick[s.id] })} /></td>
            <td className="small">{fmtShort(s.date)}</td><td className="small"><b>{s.number}</b>{part && <div className="tiny muted">Partly used</div>}</td><td className="small">{s.doc?.refNo || '—'}</td>
            <td className="small">{name(s.partyId)}</td><td className="small">{placeName(books, eid, s.doc?.placeId || mainPlace(eid))}</td><td className="amt">{inrP(value)}</td>
            {target === 'bill' && <td><input className="input" aria-label={`Bill number for ${s.number}`} value={billNo[s.id] || ''} onChange={(e) => setBillNo({ ...billNo, [s.id]: e.target.value })} /></td>}
          </tr>)}</tbody></table></div>}
      </Tile>
      {result && <div className="mt">{result.done.length > 0 && <Note>Made from {result.done.join(', ')}. {isDoc(target) ? (confirm ? '' : 'They are drafts: confirm them on the list.') : `They are drafts: check and post them on the ${cfg.made} list.`}</Note>}
        {result.failed.length > 0 && <div className="bk-msg bad mt-s">{result.failed.map((x) => <div key={x}>{x}</div>)}</div>}
        <Button size="sm" className="mt-s" onClick={() => nav(`/accounting/${eid}/${E.kindConfig(target).route}`)}>Open the {cfg.made}</Button></div>}
      {edit && <div className="bk-bar">
        <span className="row gap-s small muted">Date <DateInput aria-label="Date of the new documents" value={date} min={fy.start} max={fy.end} onChange={setDate} /></span>
        {isDoc(target) && <span className="row gap-s small"><Toggle on={confirm} onChange={setConfirm} label="Confirm now" />Confirm now{target === 'dispatch' ? ' (goods leave the godown)' : ' (goods enter stock)'}</span>}
        <span className="grow" />
        <Button variant="primary" icon={Check} disabled={!chosen.length || busy} onClick={make}>Make {chosen.length || ''} {many(chosen.length)}</Button>
      </div>}
    </>
  )
}
