// E-commerce: orders from a marketplace become one sales invoice each (GST by the buyer's state), and a settlement
// books the marketplace's fees, TCS and TDS against the money received. TCS and TDS rates are demo values.
import { useMemo, useState } from 'react'
import { Ban, Boxes, Pencil, Plus, ScrollText, Store, Trash2 } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.ts'
import { Button, Chip, Confirm, Empty, Field, IconButton, Modal, Tile } from '../../components/ui.tsx'
import RowMenu from '../../components/RowMenu.tsx'
import * as L from '../../domain/ledger.ts'
import * as R from '../../domain/retail.ts'
import { tradeItems } from '../../domain/erp.ts'
import { STATES } from '../../lib/validate.ts'
import { inrP, inrShort, maskGstin } from '../../lib/format.ts'
import { fmtShort, fmtDate } from '../../lib/dates.ts'
import { DataTable, DateInput, EntryButtons, Head, LedgerPicker, Money, Note, Num, Picker, Select, Stage, Stat, enteredText, useCan, useEnter } from './kit.tsx'
import { VoucherDrawer } from './DayBook.tsx'
import { useBooks } from './useBooks.ts'

const NoStock = () => <Empty icon={Boxes} title="This client does not keep stock in these books" />
const stateName = (code) => STATES[code]?.name || code || '—'
const orderValue = (o) => o.lines.reduce((t, l) => t + Math.round(l.rate * l.qty), 0)
const STATE_OPTIONS = Object.entries<any>(STATES).map(([code, s]) => [code, `${s.name} (${code})`]).sort((a, b) => a[1].localeCompare(b[1]))

function ChannelForm({ channel, onClose, onSaved }: { channel?: any; onClose: any; onSaved?: any }) {
  const { eid, books } = useBooks(); const api = useApi(); const run = useRun()
  const acc = channel && books.accounts.find((a) => a.id === channel.partyId)
  const [f, setF] = useState(() => ({ id: channel?.id, name: channel?.name || '', gstin: acc?.gstin || '', feePct: channel?.feePct ?? '' }))
  return (
    <Modal title={channel ? channel.name : 'New marketplace'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || f.gstin.length !== 15} onClick={() => { const id = run(() => api.erp.saveChannel(eid, f), 'Saved'); if (id) { onSaved?.(id); onClose() } }}>Save</Button></>}>
      <div className="bk-fields">
        <Field label="Marketplace" className="full"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. ShopNest" /></Field>
        <Field label="Its GSTIN" hint="on its fee invoice"><input className="input mono" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>
        <Field label="Fees" hint="% of the taxable value"><Num value={f.feePct} onChange={(v) => setF({ ...f, feePct: v })} /></Field>
      </div>
      <div className="mt"><Note>A customer ledger is opened in the marketplace’s name: it collects the money and pays you after its fees, TCS under section 52 and TDS under section 194-O.</Note></div>
    </Modal>
  )
}

function useChannels() {
  const { eid, books } = useBooks()
  const channels = (books.channels || []).filter((c) => c.entityId === eid)
  const [picked, setPicked] = useState('')
  const channel = channels.find((c) => c.id === picked) || channels[0] || null
  return { channels, channel, setPicked }
}

const blankRow = (): Record<string, any> => ({ number: '', date: '', stateCode: '29', itemId: '', qty: '1', rate: '' })
function AddOrders({ channel, onClose }: { channel: any; onClose: any }) {
  const { eid, books, today, fy } = useBooks(); const api = useApi(); const run = useRun()
  const day = today > fy.end ? fy.end : today
  const items = useMemo(() => tradeItems(books, eid).sort((a, b) => a.name.localeCompare(b.name)).map((i) => ({ id: i.id, name: i.name, sub: [i.code, `GST ${i.rate}%`].filter(Boolean).join(' · '), right: inrP(R.counterPrice(i)), item: i })), [books, eid])
  const [rows, setRows] = useState<Record<string, any>[]>([{ ...blankRow(), date: day }])
  const list = [...rows, ...(rows.length && !(rows.at(-1).number || rows.at(-1).itemId) ? [] : [{ ...blankRow(), date: rows.at(-1)?.date || day }])]
  const set = (i, patch) => setRows((r) => { const n = [...r]; while (n.length <= i) n.push({ ...blankRow(), date: day }); n[i] = { ...n[i], ...patch }; if (patch.itemId && !n[i].rate) { const it = items.find((x) => x.id === patch.itemId)?.item; if (it) n[i].rate = R.counterPrice(it) } return n })
  const filled = rows.filter((r) => r.number.trim() || r.itemId)
  // one order can have several lines: rows with the same order number are joined
  const orders = () => { const by = new Map(); for (const r of filled) { const k = r.number.trim(); const o = by.get(k) || { number: k, date: r.date, stateCode: r.stateCode, lines: [] }; o.lines.push({ itemId: r.itemId, qty: Number(r.qty), rate: Number(r.rate) }); by.set(k, o) } return [...by.values()] }
  const save = () => { const r = run(() => api.erp.addOrders(eid, channel.id, orders()), (x: any) => `${x.added} order${x.added === 1 ? '' : 's'} added${x.skipped ? `, ${x.skipped} already there` : ''}`); if (r) onClose() }
  return (
    <Modal title={`Add ${channel.name} orders`} size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!filled.length} onClick={save}>Add {filled.length || ''} {filled.length === 1 ? 'order' : 'orders'}</Button></>}>
      <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 760 }}>
        <thead><tr><th style={{ width: 34 }}>#</th><th style={{ width: 140 }}>Order no.</th><th style={{ width: 150 }}>Date</th><th style={{ width: 170 }}>Buyer’s state</th><th>Item</th><th className="amt" style={{ width: 70 }}>Qty</th><th className="amt" style={{ width: 120 }}>Price incl. GST</th><th style={{ width: 36 }} /></tr></thead>
        <tbody>{list.map((r, i) => <tr key={i}><td className="txt faint">{i + 1}</td>
          <td><input className="input mono" aria-label={`Order number ${i + 1}`} value={r.number} onChange={(e) => set(i, { number: e.target.value })} /></td>
          <td><DateInput aria-label={`Order date ${i + 1}`} value={r.date} max={day} onChange={(v) => set(i, { date: v })} /></td>
          <td><Select aria-label={`Buyer state ${i + 1}`} value={r.stateCode} onChange={(v) => set(i, { stateCode: v })} options={STATE_OPTIONS} /></td>
          <td><Picker options={items} value={r.itemId} label={`Item ${i + 1}`} onChange={(v) => set(i, { itemId: v })} /></td>
          <td><Num aria-label={`Quantity ${i + 1}`} value={r.qty} onChange={(v) => set(i, { qty: v })} /></td>
          <td><Money aria-label={`Price ${i + 1}`} value={r.rate} onChange={(v) => set(i, { rate: v })} /></td>
          <td>{i < rows.length && <IconButton icon={Trash2} className="sm" size={14} label={`Remove row ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))} />}</td></tr>)}</tbody></table></div>
      <div className="mt"><Note>Type the same order number on two rows for an order with two items. Prices are what the buyer paid, including GST; the marketplace’s fees are booked at settlement.</Note></div>
    </Modal>
  )
}

export function Orders() {
  const { eid, books, st } = useBooks(); const api = useApi(); const run = useRun()
  const edit = useCan('accounting.create')
  const { enter, dialog } = useEnter()
  const { channels, channel, setPicked } = useChannels()
  const [form, setForm] = useState(null); const [adding, setAdding] = useState(false); const [voucher, setVoucher] = useState(null); const [pick, setPick] = useState({}); const [cancelling, setCancelling] = useState(null)
  const rows = useMemo(() => (channel ? (books.ecomOrders || []).filter((o) => o.entityId === eid && o.channelId === channel.id).map((o) => ({ ...o, stage: R.orderStage(books, o), value: orderValue(o) })).sort((a, b) => b.date.localeCompare(a.date) || b.addedAt - a.addedAt) : []), [books, eid, channel])
  if (!st.inventory) return <NoStock />
  const item = (id) => books.items.find((i) => i.id === id)?.name || '—'
  const fresh = rows.filter((r) => r.stage.key === 'new')
  const chosen = fresh.filter((r) => pick[r.id])
  const invoice = (action) => enter(() => api.erp.invoiceOrders(eid, chosen.map((r) => r.id), { action }), (n) => `${n} invoice${n === 1 ? '' : 's'} ${action === 'post' ? 'posted' : action === 'submit' ? 'sent for approval' : 'saved as drafts'}`, () => setPick({}))
  const tools = <>
    {channels.length > 1 && <Select aria-label="Marketplace" value={channel?.id || ''} onChange={setPicked} options={channels.map((c) => [c.id, c.name])} />}
    {edit && channel && <Button size="sm" icon={Pencil} onClick={() => setForm({ channel })}>Marketplace details</Button>}
    {edit && <Button size="sm" icon={Plus} onClick={() => setForm({})}>New marketplace</Button>}
  </>
  return (
    <>
      <Head title="Marketplace orders" help="Orders sold through an online marketplace. Each becomes a sales invoice to the buyer, with GST by the buyer’s state; the marketplace is the customer that pays.">
        {edit && channel && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add orders</Button>}
      </Head>
      {!channels.length ? <Tile><Empty icon={Store} title="No marketplace yet">Add the marketplace this business sells through, with the fee it charges.{edit && <div className="mt-s"><Button size="sm" variant="primary" icon={Plus} onClick={() => setForm({})}>New marketplace</Button></div>}</Empty></Tile> : <>
        <div className="bk-stats">
          <Stat label="New orders" value={fresh.length} hint={inrShort(fresh.reduce((t, r) => t + r.value, 0) / 100)} tone={fresh.length ? 'info' : undefined} />
          <Stat label="Invoiced, money due" value={rows.filter((r) => r.stage.key === 'invoiced').length} hint={inrShort(rows.filter((r) => r.stage.key === 'invoiced').reduce((t, r) => t + r.value, 0) / 100)} />
          <Stat label="Settled" value={rows.filter((r) => r.stage.key === 'settled').length} />
          <Stat label="Fee rate" value={`${channel.feePct}%`} hint={(() => { const a = books.accounts.find((x) => x.id === channel.partyId); return a?.gstin ? maskGstin(a.gstin) : channel.name })()} />
        </div>
        <DataTable rows={rows} file="marketplace-orders" placeholder="Order number, item or state" empty={`No ${channel.name} orders yet`} emptyHelp="Add the orders from the marketplace’s seller report." tools={tools}
          search={(r) => `${r.number} ${r.invoiceNo || ''} ${stateName(r.stateCode)} ${r.lines.map((l) => item(l.itemId)).join(' ')}`}
          tabs={[['new', 'New', (r) => r.stage.key === 'new'], ['entry', 'Waiting for approval', (r) => r.stage.key === 'entry'], ['invoiced', 'Invoiced', (r) => r.stage.key === 'invoiced'], ['settled', 'Settled', (r) => r.stage.key === 'settled'], ['cancelled', 'Cancelled', (r) => r.stage.key === 'cancelled'], ['all', 'All', () => true]]}
          cols={[
            ...(edit ? [{ h: <input type="checkbox" aria-label="Choose every new order" checked={fresh.length > 0 && chosen.length === fresh.length} onChange={() => setPick(chosen.length === fresh.length ? {} : Object.fromEntries(fresh.map((r) => [r.id, true])))} />, w: 34, c: (r) => (r.stage.key === 'new' ? <input type="checkbox" aria-label={`Choose ${r.number}`} checked={!!pick[r.id]} onChange={() => setPick({ ...pick, [r.id]: !pick[r.id] })} /> : null) }] : []),
            { h: 'Date', c: (r) => fmtShort(r.date), csv: (r) => r.date },
            { h: 'Order', c: (r) => <><b className="mono">{r.number}</b>{r.invoiceNo && <div className="tiny faint">Invoice {r.invoiceNo}</div>}</>, csv: (r) => r.number },
            { h: 'Buyer’s state', c: (r) => stateName(r.stateCode), csv: (r) => stateName(r.stateCode) },
            { h: 'Items', c: (r) => r.lines.map((l, i) => <div key={i} className="tiny">{item(l.itemId)} × {l.qty}</div>), csv: (r) => r.lines.map((l) => `${item(l.itemId)} x ${l.qty}`).join('; ') },
            { h: 'Value incl. GST', amt: true, c: (r) => <b>{inrP(r.value)}</b>, csv: (r) => (r.value / 100).toFixed(2) },
            { h: 'Status', c: (r) => <Stage stage={r.stage} /> },
            { h: '', c: (r) => <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><RowMenu label={`Actions for ${r.number}`} items={[
              ...(r.journalId ? [{ label: 'Open invoice', icon: ScrollText, onClick: () => setVoucher(r.journalId) }] : []),
              ...(edit && r.stage.key === 'new' ? [{ label: 'Cancel order', icon: Ban, onClick: () => setCancelling(r) }] : []),
            ]} /></span> },
          ]} />
        {edit && fresh.length > 0 && <div className="bk-bar"><span className="small muted">{chosen.length ? `${chosen.length} chosen · ${inrP(chosen.reduce((t, r) => t + r.value, 0))}` : 'Choose the new orders to invoice'}</span><span className="grow" />{chosen.length > 0 && <EntryButtons draft onSave={invoice} />}</div>}
      </>}
      {form && <ChannelForm {...form} onClose={() => setForm(null)} onSaved={setPicked} />}
      {adding && channel && <AddOrders channel={channel} onClose={() => setAdding(false)} />}
      {cancelling && <Confirm title={`Cancel order ${cancelling.number}?`} body="The order is kept in the list as cancelled. For a return after invoicing, make a sales return instead." tone="danger" confirmLabel="Cancel the order" input={{ label: 'Reason', required: true }} onClose={() => setCancelling(null)} onConfirm={(why) => { setCancelling(null); run(() => api.erp.cancelOrder(eid, cancelling.id, why), 'Order cancelled') }} />}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </>
  )
}

export function Settlements() {
  const { eid, books, st, fy, asOf } = useBooks(); const api = useApi()
  const edit = useCan('accounting.create')
  const { enter, dialog } = useEnter()
  const { channels, channel, setPicked } = useChannels()
  const [pick, setPick] = useState({}); const [voucher, setVoucher] = useState(null)
  const [f, setF] = useState({ date: asOf, bankId: '', invoiceNo: '', ref: '' })
  const due = useMemo(() => (channel ? (books.ecomOrders || []).filter((o) => o.entityId === eid && o.channelId === channel.id && R.orderStage(books, o).key === 'invoiced').map((o) => ({ ...o, total: books.journals.find((j) => j.id === o.journalId)?.meta?.gst?.total || orderValue(o) })).sort((a, b) => a.date.localeCompare(b.date)) : []), [books, eid, channel])
  const chosen = due.filter((o) => pick[o.id])
  const working: any = useMemo(() => { if (!channel || !chosen.length) return null; try { return R.settlementWorking(books, eid, channel.id, chosen.map((o) => o.id)) } catch (e) { return { error: e.message } } }, [books, eid, channel, chosen]) // eslint-disable-line
  const past = useMemo(() => books.journals.filter((j) => j.entityId === eid && j.meta?.ecomSettlement && !j.reversedById).map((j) => ({ ...j, net: j.lines.find((l) => L.isCashBank(books.accounts.find((a) => a.id === l.accountId)))?.dr || 0 })).sort((a, b) => b.date.localeCompare(a.date)), [books, eid])
  if (!st.inventory) return <NoStock />
  const item = (id) => books.items.find((i) => i.id === id)?.name || '—'
  const settle = (action) => enter(() => api.erp.settleOrders(eid, { channelId: channel.id, orderIds: chosen.map((o) => o.id), ...f }, { action }), enteredText('Settlement'), () => { setPick({}); setF({ ...f, invoiceNo: '', ref: '' }) })
  const all = due.length > 0 && chosen.length === due.length
  return (
    <>
      <Head title="Marketplace settlement" help="Money received from the marketplace for invoiced orders, after its fees (with GST and input credit), TCS under section 52 and TDS under section 194-O. Everything ties to the rupee.">
        {channels.length > 1 && <Select aria-label="Marketplace" value={channel?.id || ''} onChange={(v) => { setPicked(v); setPick({}) }} options={channels.map((c) => [c.id, c.name])} />}
      </Head>
      {!channel ? <Tile><Empty icon={Store} title="No marketplace yet">Add one under Marketplace Orders first.</Empty></Tile> : <>
        <div className="bk-two">
          <Tile pad={false} title={`${channel.name}: invoiced orders not yet settled`}>
            {!due.length ? <Empty title="Nothing to settle">Every invoiced order has been settled.</Empty> : <div className="table-wrap"><table className="table dense">
              <thead><tr>{edit && <th style={{ width: 34 }}><input type="checkbox" aria-label="Choose every order" checked={all} onChange={() => setPick(all ? {} : Object.fromEntries(due.map((o) => [o.id, true])))} /></th>}<th>Date</th><th>Order</th><th>Items</th><th className="amt">Invoice total</th></tr></thead>
              <tbody>{due.map((o) => <tr key={o.id} className="click" onClick={(e) => { if (!edit || (e.target as HTMLElement).closest('input')) return; setPick({ ...pick, [o.id]: !pick[o.id] }) }}>
                {edit && <td><input type="checkbox" aria-label={`Choose ${o.number}`} checked={!!pick[o.id]} onChange={() => setPick({ ...pick, [o.id]: !pick[o.id] })} /></td>}
                <td className="small">{fmtShort(o.date)}</td><td className="small"><b className="mono">{o.number}</b><div className="tiny faint">{o.invoiceNo}</div></td><td className="small">{o.lines.map((l, i) => <div key={i} className="tiny">{item(l.itemId)} × {l.qty}</div>)}</td><td className="amt">{inrP(o.total)}</td></tr>)}
                <tr className="total">{edit && <td />}<td className="small" colSpan={3}>{chosen.length ? `${chosen.length} chosen` : `${due.length} orders`}</td><td className="amt">{inrP((chosen.length ? chosen : due).reduce((t, o) => t + o.total, 0))}</td></tr></tbody></table></div>}
          </Tile>
          <div className="col gap">
            <Tile title="Working">
              {!working ? <p className="small muted">Choose the orders on the marketplace’s settlement statement to see the working.</p> : working.error ? <div className="bk-msg bad">{working.error}</div> : (
                <div className="bk-kv">
                  <span>Invoiced (incl. GST)</span><b>{inrP(working.gross)}</b>
                  <span>Taxable value</span><b>{inrP(working.taxable)}</b>
                  <span>Fees {channel.feePct}%</span><b>− {inrP(working.fees)}</b>
                  <span>GST on fees {R.MARKETPLACE.gstOnCharges}% <span className="tiny faint">(input credit)</span></span><b>− {inrP(working.feeTax.tax)}</b>
                  <span>TCS {R.MARKETPLACE.tcs}% (s.52)</span><b>− {inrP(working.tcs)}</b>
                  <span>TDS {R.MARKETPLACE.tds}% (s.194-O)</span><b>− {inrP(working.tds)}</b>
                  <span><b>Net received</b></span><b className="num">{inrP(working.net)}</b>
                </div>
              )}
            </Tile>
            {edit && <Tile title="Record the settlement">
              <div className="bk-fields">
                <Field label="Date"><DateInput value={f.date} min={fy.start} max={fy.end} onChange={(v) => setF({ ...f, date: v })} /></Field>
                <Field label="Received in" className="wide"><LedgerPicker groups={['bank_accounts', 'bank_od']} value={f.bankId} label="Bank account" placeholder="Choose bank…" onChange={(v) => setF({ ...f, bankId: v })} /></Field>
                <Field label="Fee invoice no." hint="the marketplace’s"><input className="input mono" value={f.invoiceNo} onChange={(e) => setF({ ...f, invoiceNo: e.target.value })} /></Field>
                <Field label="Settlement reference"><input className="input" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
              </div>
              <div className="row gap-s mt"><span className="grow" /><EntryButtons draft={false} onSave={(action) => { if (!chosen.length) return; settle(action) }} /></div>
              <div className="mt-s"><Note>Two entries are made: the fee bill (with input credit) and the receipt with TCS and TDS. TCS is claimed in the GST cash ledger; TDS shows in Form 26AS. Rates are demo values: check current law.</Note></div>
            </Tile>}
          </div>
        </div>
        <h3 className="small mb-s mt">Past settlements</h3>
        <DataTable rows={past} onRow={(r) => setVoucher(r.id)} file="marketplace-settlements" empty="No settlements yet"
          cols={[{ h: 'Date', c: (r) => fmtShort(r.date), csv: (r) => r.date }, { h: 'Voucher', c: (r) => <><b>{r.number || 'Draft'}</b><div className="tiny faint">{r.narration}</div></>, csv: (r) => r.number || '' }, { h: 'Reference', c: (r) => r.ref || '—', csv: (r) => r.ref || '' }, { h: 'Net received', amt: true, c: (r) => inrP(r.net), csv: (r) => (r.net / 100).toFixed(2) }, { h: 'Status', c: (r) => <Chip tone={L.JSTATUS[r.status]?.tone}>{L.JSTATUS[r.status]?.label || r.status}</Chip> }]} />
      </>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </>
  )
}
