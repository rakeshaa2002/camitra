// Point of sale: counter bills (prices include GST, paid at once) and the day close that posts them as one sales voucher.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, Boxes, Plus, Receipt, ScrollText, Store, Trash2 } from 'lucide-react'
import { useApi, useRun, useSession } from '../../store/hooks.ts'
import { Button, Chip, Drawer, Empty, Field, IconButton, Seg, Tile, Toggle } from '../../components/ui.tsx'
import RowMenu from '../../components/RowMenu.tsx'
import * as R from '../../domain/retail.ts'
import { calcLine } from '../../domain/trade.ts'
import { locationsOf, mainPlace, placeName, qtyText } from '../../domain/stock.ts'
import { inrP, inrShort, maskPhone } from '../../lib/format.ts'
import { fmtShort, fmtTime, fmtDate } from '../../lib/dates.ts'
import { DataTable, DateInput, EntryButtons, Head, Money, Note, Num, Picker, Problems, Select, Stage, Stat, useCan, useDraft, useEnter, useItemOptions, enteredText } from './kit.tsx'
import { VoucherDrawer } from './DayBook.tsx'
import { useBooks } from './useBooks.ts'

const NoStock = () => <Empty icon={Boxes} title="This client does not keep stock in these books" />
const MODES = Object.entries(R.PAY_MODES)
const sum = (o) => Object.values<any>(o || {}).reduce((t, v) => t + (Number(v) || 0), 0)
const paidBy = (b) => Object.entries<any>(b.payments || {}).filter(([, v]) => v).map(([m, v]) => `${R.PAY_MODES[m]} ${inrP(v)}`).join(' · ')

// ───────────── counter sale ─────────────
export function CounterSale() {
  const { eid, books, st, fy, today } = useBooks(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const day = today > fy.end ? fy.end : today < fy.start ? fy.start : today
  const blank = () => ({ date: day, placeId: mainPlace(eid), lines: [], mode: 'cash', pay: { cash: 0, upi: 0, card: 0 }, more: false, customer: { name: '', phone: '', address: '' } })
  const { f, set, setF, reset } = useDraft(`caos.pos.${eid}.${user.id}`, blank)
  const [tried, setTried] = useState(false); const [last, setLast] = useState(null)
  const options = useItemOptions(f.date, f.placeId)
  const stores = locationsOf(books, eid).filter((l) => l.active !== false && l.type !== 'floor')
  const totals = useMemo(() => R.counterTotals(books, f.lines), [books, f.lines])
  const needName = totals.payable >= R.NAME_LIMIT
  const payments = f.mode === 'split' ? Object.fromEntries(Object.entries<any>(f.pay).filter(([, v]) => Number(v) > 0)) : { [f.mode]: totals.payable }
  const form = { date: f.date, placeId: f.placeId, lines: f.lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0, discPct: Number(l.discPct) || 0 })), payments, customer: f.more || needName ? f.customer : undefined }
  const errors = useMemo(() => R.counterProblems(books, eid, form), [books, eid, form]) // eslint-disable-line
  const warnings = f.lines.map((l) => { const o = options.find((x) => x.id === l.itemId); return o && Number(l.qty) > o.here + 1e-6 ? `${o.name}: only ${qtyText(o.here)} ${o.item.unit} at ${placeName(books, eid, f.placeId)}` : null }).filter(Boolean)
  if (!st.inventory) return <NoStock />
  if (!edit) return <Empty icon={Store} title="Counter sales are entered by the client’s staff">You can see the bills under Counter Bills And Day Close.</Empty>

  const add = (itemId) => {
    if (!itemId) return
    const o = options.find((x) => x.id === itemId); if (!o) return
    setF((x) => { const i = x.lines.findIndex((l) => l.itemId === itemId); const lines = [...x.lines]; if (i >= 0) lines[i] = { ...lines[i], qty: String((Number(lines[i].qty) || 0) + 1) }; else lines.push({ itemId, qty: '1', rate: R.counterPrice(o.item), discPct: '' }); return { ...x, lines } })
  }
  const setLine = (i, patch) => setF((x) => { const lines = [...x.lines]; lines[i] = { ...lines[i], ...patch }; return { ...x, lines } })
  const save = () => {
    setTried(true)
    const r = run(() => api.erp.counterBill(eid, form), (b: any) => `Bill ${b.number} saved — ${inrP(b.total)}`)
    if (r) { setLast(r); setTried(false); reset() }
  }
  const lineTotal = (l) => calcLine({ qty: Number(l.qty) || 0, rate: Math.round(Number(l.rate) || 0), discPct: Number(l.discPct) || 0, taxRate: books.items.find((i) => i.id === l.itemId)?.rate || 0 }, { inclusive: true }).total
  return (
    <>
      <Head title="Counter sale" help="Scan or search an item to add it. Prices include GST. The customer pays now; the day’s bills reach the ledger as one sales voucher when the day is closed.">
        <Button icon={ScrollText} onClick={() => nav(`/accounting/${eid}/pos-bills`)}>Counter bills</Button>
      </Head>
      {last && <div className="bk-msg info mb-s"><Receipt size={14} />Bill <b>{last.number}</b> saved for {inrP(last.total)}. <button type="button" className="bk-link" onClick={() => nav(`/accounting/${eid}/pos-bills`)}>Open the bills</button></div>}
      <div className="bk-two">
        <div className="col gap">
          <Tile><div className="bk-fields">
            <Field label="Date"><DateInput value={f.date} min={fy.start} max={day} onChange={(v) => set({ date: v })} /></Field>
            <Field label="Counter / location"><Select value={f.placeId} onChange={(v) => set({ placeId: v })} options={stores.map((l) => [l.id, l.name])} /></Field>
            <Field label="Scan barcode or search item" className="full"><Picker key={f.lines.length} options={options} value="" label="Add item" placeholder="Barcode, name or code… then Enter" autoFocus onChange={add} empty="No such item. Check the barcode or add the item first." /></Field>
          </div></Tile>
          <Tile pad={false}>
            {!f.lines.length ? <Empty icon={Store} title="No items on this bill yet">Scan a barcode or type an item name above.</Empty> : (
              <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 560 }}>
                <thead><tr><th style={{ width: 34 }}>#</th><th>Item</th><th className="amt" style={{ width: 90 }}>Qty</th><th className="amt" style={{ width: 120 }}>Price (incl. GST)</th><th className="amt" style={{ width: 80 }}>Disc %</th><th className="amt" style={{ width: 120 }}>Amount</th><th style={{ width: 36 }} /></tr></thead>
                <tbody>{f.lines.map((l, i) => { const it = books.items.find((x) => x.id === l.itemId); const o = options.find((x) => x.id === l.itemId); return (
                  <tr key={l.itemId}><td className="txt faint">{i + 1}</td>
                    <td className="txt"><b>{it?.name || '—'}</b><div className="tiny faint">{[it?.code, `GST ${it?.rate ?? 0}%`, o ? `${qtyText(o.here)} ${it?.unit} here` : ''].filter(Boolean).join(' · ')}</div></td>
                    <td><Num aria-label={`Quantity of ${it?.name}`} value={l.qty} onChange={(v) => setLine(i, { qty: v })} /></td>
                    <td><Money aria-label={`Price of ${it?.name}`} value={l.rate} onChange={(v) => setLine(i, { rate: v })} /></td>
                    <td><Num aria-label={`Discount on ${it?.name}`} value={l.discPct} placeholder="0" onChange={(v) => setLine(i, { discPct: v })} /></td>
                    <td className="amt">{inrP(lineTotal(l))}</td>
                    <td><IconButton icon={Trash2} className="sm" size={14} label={`Remove ${it?.name}`} onClick={() => setF((x) => ({ ...x, lines: x.lines.filter((_, n) => n !== i) }))} /></td></tr>
                ) })}</tbody></table></div>
            )}
          </Tile>
          <Tile title="Customer" tools={<span className="row gap-s small"><Toggle on={f.more || needName} disabled={needName} onChange={(v) => set({ more: v })} label="Add customer details" />{needName ? 'Needed on bills of ₹50,000 or more' : 'Optional'}</span>}>
            {(f.more || needName) ? <div className="bk-fields">
              <Field label="Name"><input className="input" value={f.customer.name} onChange={(e) => set({ customer: { ...f.customer, name: e.target.value } })} /></Field>
              <Field label="Mobile"><input className="input" inputMode="numeric" maxLength={10} value={f.customer.phone} onChange={(e) => set({ customer: { ...f.customer, phone: e.target.value.replace(/\D/g, '') } })} /></Field>
              <Field label="Address" className="full"><input className="input" value={f.customer.address} onChange={(e) => set({ customer: { ...f.customer, address: e.target.value } })} /></Field>
            </div> : <p className="small muted">Walk-in customer. Turn this on to record a name and mobile number.</p>}
          </Tile>
        </div>
        <div className="col gap">
          <Tile title="Bill">
            <div className="bk-kv">
              <span>Items</span><b>{totals.lines.length}</b>
              <span>Gross</span><b>{inrP(totals.gross)}</b>
              {totals.disc > 0 && <><span>Discount</span><b>− {inrP(totals.disc)}</b></>}
              <span>Taxable value</span><b>{inrP(totals.taxable)}</b>
              <span>GST included</span><b>{inrP(totals.tax)}</b>
              {totals.payable !== totals.total && <><span>Round off</span><b>{inrP(totals.payable - totals.total)}</b></>}
            </div>
            <div className="bk-sum mt-s"><span>To pay</span><b className="num">{inrP(totals.payable)}</b></div>
          </Tile>
          <Tile title="Payment">
            <Seg value={f.mode} onChange={(v) => set({ mode: v, pay: v === 'split' ? { cash: totals.payable, upi: 0, card: 0 } : f.pay })} options={[...MODES, ['split', 'Split']]} />
            {f.mode === 'split' && <div className="bk-fields mt-s">
              {MODES.map(([m, label]) => <Field key={m} label={label}><Money aria-label={`Paid by ${label}`} value={f.pay[m]} onChange={(v) => set({ pay: { ...f.pay, [m]: v } })} /></Field>)}
              <div className="full small">{sum(f.pay) === totals.payable ? <span className="muted">Paid in full</span> : <span style={{ color: 'var(--bad)' }}>{sum(f.pay) < totals.payable ? `${inrP(totals.payable - sum(f.pay))} short` : `${inrP(sum(f.pay) - totals.payable)} over`}</span>}</div>
            </div>}
            <div className="mt-s"><Note>Cash of ₹2,00,000 or more from one person in a day is not allowed (section 269ST). UPI and card money is booked to one ledger and matched when the bank credits it.</Note></div>
          </Tile>
          <Problems errors={errors} warnings={warnings} show={tried} />
          <div className="row gap-s">
            <Button icon={Trash2} onClick={() => { reset(); setTried(false) }} disabled={!f.lines.length}>Clear</Button>
            <span className="grow" />
            <Button variant="primary" icon={Receipt} disabled={!f.lines.length} onClick={save}>Save bill</Button>
          </div>
        </div>
      </div>
    </>
  )
}

// ───────────── counter bills and day close ─────────────
function BillDrawer({ bill, onClose }: { bill: any; onClose: any }) {
  const { eid, books, db } = useBooks(); const api = useApi(); const run = useRun()
  const edit = useCan('accounting.create')
  const [voucher, setVoucher] = useState(null); const [why, setWhy] = useState(''); const [asking, setAsking] = useState(false)
  const stage = R.billStage(books, bill)
  const item = (id) => books.items.find((i) => i.id === id)
  return (
    <Drawer title={`Counter bill ${bill.number}`} subtitle={`${fmtDate(bill.date)} at ${fmtTime(bill.at)} · ${placeName(books, eid, bill.placeId || mainPlace(eid))}`} onClose={onClose}
      footer={<>{bill.journalId && <Button icon={ScrollText} onClick={() => setVoucher(bill.journalId)}>Day’s voucher</Button>}<span className="grow" />{edit && stage.key === 'open' && !asking && <Button variant="danger" icon={Ban} onClick={() => setAsking(true)}>Cancel bill</Button>}</>}>
      <div className="row gap-s mb"><Stage stage={stage} />{bill.cancelled && <span className="small muted">{bill.cancelled.reason}</span>}</div>
      <div className="table-wrap"><table className="table dense"><thead><tr><th>Item</th><th className="amt">Qty</th><th className="amt">Price</th><th className="amt">Disc</th><th className="amt">Amount</th></tr></thead>
        <tbody>{bill.lines.map((l, i) => <tr key={i}><td className="small">{item(l.itemId)?.name || '—'}<div className="tiny faint">GST {l.taxRate}%</div></td><td className="amt">{qtyText(l.qty)}</td><td className="amt">{inrP(l.rate)}</td><td className="amt">{l.discPct ? `${l.discPct}%` : '—'}</td><td className="amt">{inrP(calcLine(l, { inclusive: true }).total)}</td></tr>)}
          <tr className="total"><td className="small">Total</td><td colSpan={3} /><td className="amt">{inrP(bill.total)}</td></tr></tbody></table></div>
      <div className="bk-kv mt">
        <span>Paid by</span><b>{paidBy(bill) || '—'}</b>
        {bill.customer && <><span>Customer</span><b>{bill.customer.name || '—'}{bill.customer.phone && <span className="muted"> · {maskPhone(bill.customer.phone)}</span>}{bill.customer.address && <div className="tiny faint">{bill.customer.address}</div>}</b></>}
        <span>Billed by</span><b>{db.users.find((u) => u.id === bill.by)?.name || 'Counter staff'}</b>
      </div>
      {asking && <Tile className="mt"><Field label="Why is this bill cancelled?"><textarea className="textarea" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
        <div className="row gap-s mt-s"><Button onClick={() => setAsking(false)}>Keep it</Button><span className="grow" /><Button variant="danger" disabled={!why.trim()} onClick={() => { if (run(() => api.erp.cancelCounterBill(eid, bill.id, why), 'Bill cancelled')) onClose() }}>Cancel the bill</Button></div></Tile>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
    </Drawer>
  )
}

export function CounterBills() {
  const { eid, books, st, today, db } = useBooks(); const api = useApi(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const { enter, dialog } = useEnter()
  const [open, setOpen] = useState(null); const [voucher, setVoucher] = useState(null)
  const bills = useMemo(() => (books.posBills || []).filter((b) => b.entityId === eid).map((b) => ({ ...b, stage: R.billStage(books, b), who: db.users.find((u) => u.id === b.by)?.name || '' })).sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at), [books, eid, db])
  const openDays = [...new Set(bills.filter((b) => b.stage.key === 'open').map((b) => b.date))].sort()
  const [day, setDay] = useState('')
  const closing = openDays.includes(day) ? day : openDays[0] || ''
  if (!st.inventory) return <NoStock />
  const todays = bills.filter((b) => b.date === today && !b.cancelled)
  const item = (id) => books.items.find((i) => i.id === id)?.name || '—'
  const close = (action) => enter(() => api.erp.closeCounterDay(eid, closing, { action }), enteredText(`Counter sales for ${fmtShort(closing)}`))
  return (
    <>
      <Head title="Counter bills and day close" help="Every counter bill, and the day close that books the day’s sales, GST and money as one voucher. A closed day can still be reversed by a partner.">
        {edit && <Button variant="primary" icon={Plus} onClick={() => nav(`/accounting/${eid}/pos`)}>New counter bill</Button>}
      </Head>
      <div className="bk-stats">
        <Stat label="Today’s bills" value={todays.length} />
        <Stat label="Today’s takings" value={inrShort(todays.reduce((t, b) => t + b.total, 0) / 100)} hint={['cash', 'upi', 'card'].map((m) => `${R.PAY_MODES[m]} ${inrP(todays.reduce((t, b) => t + (b.payments[m] || 0), 0))}`).join(' · ')} />
        <Stat label="Days not closed" value={openDays.length} tone={openDays.some((d) => d < today) ? 'warn' : undefined} hint={openDays.length ? openDays.map(fmtShort).join(', ') : bills.some((b) => b.stage.key === 'entry') ? 'some entries are waiting for approval' : 'all days are in the books'} />
      </div>
      {edit && closing && (
        <Tile className="mb"><div className="row wrap gap">
          <Field label="Close the day"><Select value={closing} onChange={setDay} options={openDays.map((d) => [d, `${fmtDate(d)} · ${bills.filter((b) => b.date === d && b.stage.key === 'open').length} bills · ${inrP(bills.filter((b) => b.date === d && b.stage.key === 'open').reduce((t, b) => t + b.total, 0))}`])} /></Field>
          <span className="grow" />
          <div className="row gap-s" style={{ alignSelf: 'end' }}><EntryButtons draft={false} onSave={close} /></div>
        </div><div className="mt-s"><Note>Closing a day makes one sales voucher: cash, UPI and card debited; sales and GST credited by rate. Stock already moved when each bill was saved.</Note></div></Tile>
      )}
      <DataTable rows={bills} onRow={(r) => setOpen(r)} file="counter-bills" placeholder="Bill number, item or customer" empty="No counter bills yet" emptyHelp="Bills made at the counter appear here." rowKey={(r) => r.id}
        search={(r) => `${r.number} ${r.customer?.name || ''} ${r.customer?.phone || ''} ${r.lines.map((l) => item(l.itemId)).join(' ')}`}
        tabs={[['open', 'Day not closed', (r) => r.stage.key === 'open'], ['entry', 'Waiting for approval', (r) => r.stage.key === 'entry'], ['done', 'In the books', (r) => r.stage.key === 'done'], ['cancelled', 'Cancelled', (r) => r.stage.key === 'cancelled'], ['all', 'All', () => true]]}
        cols={[
          { h: 'Date', c: (r) => <>{fmtShort(r.date)}<div className="tiny faint">{fmtTime(r.at)}</div></>, csv: (r) => r.date },
          { h: 'Bill', c: (r) => <><b>{r.number}</b>{r.placeId && <div className="tiny faint">{placeName(books, eid, r.placeId)}</div>}</>, csv: (r) => r.number },
          { h: 'Items', c: (r) => <>{r.lines.slice(0, 2).map((l, i) => <div key={i} className="tiny">{item(l.itemId)} × {qtyText(l.qty)}</div>)}{r.lines.length > 2 && <div className="tiny faint">and {r.lines.length - 2} more</div>}</>, csv: (r) => r.lines.map((l) => `${item(l.itemId)} x ${l.qty}`).join('; ') },
          { h: 'Customer', c: (r) => (r.customer?.name ? <>{r.customer.name}{r.customer.phone && <div className="tiny faint">{maskPhone(r.customer.phone)}</div>}</> : <span className="faint">Walk-in</span>), csv: (r) => r.customer?.name || '' },
          { h: 'Paid by', c: (r) => <span className="tiny">{paidBy(r)}</span>, csv: (r) => paidBy(r) },
          { h: 'Total', amt: true, c: (r) => <b>{inrP(r.total)}</b>, csv: (r) => (r.total / 100).toFixed(2) },
          { h: 'Status', c: (r) => <Stage stage={r.stage} /> },
          { h: '', c: (r) => <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><RowMenu label={`Actions for ${r.number}`} items={[
            { label: 'Open', icon: Receipt, onClick: () => setOpen(r) },
            ...(r.journalId ? [{ label: 'Day’s voucher', icon: ScrollText, onClick: () => setVoucher(r.journalId) }] : []),
          ]} /></span> },
        ]}
        foot={(list) => <tr className="total"><td className="small" colSpan={5}>Total of {list.length} shown</td><td className="amt">{inrP(list.filter((b) => !b.cancelled).reduce((t, b) => t + b.total, 0))}</td><td colSpan={2} /></tr>} />
      {open && <BillDrawer bill={bills.find((b) => b.id === open.id) || open} onClose={() => setOpen(null)} />}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </>
  )
}
