// Production masters: the teams that make things (each with its own floor) and bills of material (what one batch uses).
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Boxes, Factory, Pencil, Plus, Trash2 } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.ts'
import { Button, Chip, Drawer, Empty, Field, IconButton, Modal, Tile, Toggle } from '../../components/ui.tsx'
import * as S from '../../domain/stockdocs.ts'
import { tradeItems } from '../../domain/erp.ts'
import { placeName, qtyText, stockByPlace } from '../../domain/stock.ts'
import { inrP } from '../../lib/format.ts'
import { fmtShort } from '../../lib/dates.ts'
import { DataTable, Head, Money, Note, Num, Picker, Stat, useCan } from './kit.tsx'
import { useBooks } from './useBooks.ts'

const NoStock = () => <Empty icon={Boxes} title="This client does not keep stock in these books" />

// ───────────── production teams ─────────────
function TeamForm({ team, onClose }: { team?: any; onClose: any }) {
  const { eid } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => ({ id: team?.id, name: team?.name || '', lead: team?.lead || '', members: (team?.members || []).join('\n'), active: team?.active !== false }))
  return (
    <Modal title={team ? team.name : 'New production team'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || !f.lead.trim()} onClick={() => { if (run(() => api.stock.saveTeam(eid, { ...f, members: f.members.split(/[\n,]/).map((s) => s.trim()).filter(Boolean) }), 'Saved')) onClose() }}>Save</Button></>}>
      <div className="bk-fields">
        <Field label="Team name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Team leader"><input className="input" value={f.lead} onChange={(e) => setF({ ...f, lead: e.target.value })} /></Field>
        <Field label="Members" hint="one per line" className="full"><textarea className="textarea" rows={4} value={f.members} onChange={(e) => setF({ ...f, members: e.target.value })} /></Field>
        {team && <div className="bk-check"><Toggle on={f.active} onChange={(v) => setF({ ...f, active: v })} label="In use" />In use</div>}
      </div>
      {!team && <div className="mt"><Note>A production floor is opened for the team, so material issued to it stays in stock and can be seen under Stock By Location.</Note></div>}
    </Modal>
  )
}

export function Teams() {
  const { eid, books, st, asOf } = useBooks(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const [form, setForm] = useState(null)
  const teams = (books.teams || []).filter((t) => t.entityId === eid)
  const stock = useMemo(() => (st.inventory ? stockByPlace(books, eid, asOf) : []), [books, eid, asOf, st.inventory])
  if (!st.inventory) return <NoStock />
  const at = (placeId) => stock.filter((r) => (r.places.get(placeId) || 0) > 1e-6)
  const value = (placeId) => at(placeId).reduce((t, r) => t + Math.round((r.qty ? r.value / r.qty : 0) * r.places.get(placeId)), 0)
  const made = (teamId) => (books.stockDocs || []).filter((d) => d.entityId === eid && d.kind === 'assemble' && d.teamId === teamId && d.status === 'posted').length
  return (
    <>
      <Head title="Production teams" help="Who makes things, and the floor each team works on. Material issued to a team sits on its floor until it is used or returned.">
        {edit && <><Button onClick={() => nav(`/accounting/${eid}/floor-issues?new=1`)}>Issue material</Button><Button onClick={() => nav(`/accounting/${eid}/assembling?new=1`)}>Record production</Button><Button variant="primary" icon={Plus} onClick={() => setForm({})}>New team</Button></>}
      </Head>
      <DataTable rows={teams} onRow={edit ? (r) => setForm({ team: r }) : undefined} empty="No production teams yet" emptyHelp="Add a team to issue material to its floor and record what it makes."
        cols={[
          { h: 'Team', c: (r) => <><b>{r.name}</b>{r.active === false && <> <Chip>Not in use</Chip></>}<div className="tiny faint">{(r.members || []).join(', ') || 'No members listed'}</div></> },
          { h: 'Leader', c: (r) => r.lead },
          { h: 'Floor', c: (r) => (r.placeId ? placeName(books, eid, r.placeId) : '—') },
          { h: 'Material on the floor', amt: true, c: (r) => (r.placeId ? <>{at(r.placeId).length} items<div className="tiny faint">{inrP(value(r.placeId))}</div></> : '—') },
          { h: 'Batches made', amt: true, c: (r) => made(r.id) },
          { h: '', c: (r) => <Button size="xs" onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/stock-report?v=place&at=${encodeURIComponent(r.placeId)}`) }}>See floor stock</Button> },
        ]} />
    </>
  )
}

// ───────────── bills of material ─────────────
const row = () => ({ itemId: '', qty: '', wastage: '', rate: '' })
const has = (l) => l.itemId || Number(l.qty)
function Rows({ lines, onChange, options, label, extra }: { lines: any; onChange: any; options: any; label: string; extra: 'wastage' | 'rate' }) {
  const list = [...lines, ...(lines.length && !has(lines.at(-1)) ? [] : [row()])]
  const set = (i, patch) => { const n = [...lines]; while (n.length <= i) n.push(row()); n[i] = { ...n[i], ...patch }; onChange(n) }
  return (
    <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 520 }}>
      <thead><tr><th style={{ width: 34 }}>#</th><th>{label}</th><th className="amt" style={{ width: 110 }}>Quantity</th><th className="amt" style={{ width: 120 }}>{extra === 'wastage' ? 'Normal wastage %' : 'Value each'}</th><th style={{ width: 36 }} /></tr></thead>
      <tbody>{list.map((l, i) => { const o = options.find((x) => x.id === l.itemId); return (
        <tr key={i}><td className="txt faint">{i + 1}</td>
          <td><Picker options={options} value={l.itemId} label={`${label} ${i + 1}`} onChange={(v) => set(i, { itemId: v })} /></td>
          <td><Num aria-label={`${label} quantity ${i + 1}`} value={l.qty} onChange={(v) => set(i, { qty: v })} />{o && <div className="under right">{o.item.unit}</div>}</td>
          <td>{extra === 'wastage' ? <Num aria-label={`Wastage ${i + 1}`} value={l.wastage} placeholder="0" onChange={(v) => set(i, { wastage: v })} /> : <Money aria-label={`Value ${i + 1}`} value={l.rate} onChange={(v) => set(i, { rate: v })} />}</td>
          <td>{i < lines.length && <IconButton icon={Trash2} className="sm" size={14} label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => onChange(lines.filter((_, n) => n !== i))} />}</td></tr>
      ) })}</tbody></table></div>
  )
}

function BomForm({ bom, onClose }: { bom?: any; onClose: any }) {
  const { eid, books, asOf } = useBooks(); const api = useApi(); const run = useRun()
  const items = useMemo(() => tradeItems(books, eid).sort((a, b) => a.name.localeCompare(b.name)).map((i) => ({ id: i.id, name: i.name, sub: [i.code, i.type, i.unit].filter(Boolean).join(' · '), item: i })), [books, eid])
  const [f, setF] = useState(() => ({ id: bom?.id, itemId: bom?.itemId || '', qty: bom ? String(bom.qty) : '1', charges: bom?.charges || 0, notes: bom?.notes || '', active: bom?.active !== false, lines: (bom?.lines || []).map((l) => ({ itemId: l.itemId, qty: String(l.qty), wastage: l.wastage ? String(l.wastage) : '', rate: '' })), byProducts: (bom?.byProducts || []).map((l) => ({ itemId: l.itemId, qty: String(l.qty), wastage: '', rate: l.rate || 0 })) }))
  const item = items.find((x) => x.id === f.itemId)?.item
  const form = { ...f, qty: Number(f.qty) || 0, lines: f.lines.filter(has).map((l) => ({ itemId: l.itemId, qty: Number(l.qty) || 0, wastage: Number(l.wastage) || 0 })), byProducts: f.byProducts.filter(has).map((l) => ({ itemId: l.itemId, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0 })) }
  const cost = useMemo(() => (form.lines.length && form.qty > 0 ? S.productionCost(books, eid, asOf, { uses: form.lines.map((l) => ({ itemId: l.itemId, qty: l.qty * (1 + l.wastage / 100) })), charges: Number(f.charges) || 0, byProducts: form.byProducts, qty: form.qty }) : null), [books, eid, asOf, form.lines, form.byProducts, form.qty, f.charges]) // eslint-disable-line
  return (
    <Drawer wide title={bom ? `Bill of material: ${books.items.find((i) => i.id === bom.itemId)?.name}` : 'New bill of material'} subtitle={bom ? `Version ${bom.version} · changed ${fmtShort(bom.updatedAt ? new Date(bom.updatedAt).toISOString().slice(0, 10) : '')}` : undefined} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><span className="grow" /><Button variant="primary" disabled={!f.itemId || !(Number(f.qty) > 0) || !form.lines.length} onClick={() => { if (run(() => api.stock.saveBom(eid, form), bom ? 'Saved as a new version' : 'Bill of material added')) onClose() }}>Save</Button></>}>
      <div className="bk-fields">
        <Field label="Item made" className="wide"><Picker options={items} value={f.itemId} disabled={!!bom} label="Item made" placeholder="Finished or semi-finished item…" onChange={(v) => setF({ ...f, itemId: v })} /></Field>
        <Field label="Made in one batch" hint={item?.unit}><Num value={f.qty} onChange={(v) => setF({ ...f, qty: v })} /></Field>
        <Field label="Conversion cost per batch" hint="labour, power, packing"><Money value={f.charges} onChange={(v) => setF({ ...f, charges: v })} /></Field>
      </div>
      <h4 className="small mt mb-s">Materials used</h4>
      <Rows lines={f.lines} onChange={(lines) => setF({ ...f, lines })} options={items.filter((x) => x.id !== f.itemId)} label="Material" extra="wastage" />
      <h4 className="small mt mb-s">By-products (optional)</h4>
      <Rows lines={f.byProducts} onChange={(byProducts) => setF({ ...f, byProducts })} options={items.filter((x) => x.id !== f.itemId)} label="By-product" extra="rate" />
      <div className="bk-fields mt">
        <Field label="Notes" className="full"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {bom && <div className="bk-check"><Toggle on={f.active} onChange={(v) => setF({ ...f, active: v })} label="In use" />In use</div>}
      </div>
      {cost && <Tile className="mt"><div className="bk-kv">
        <span>Materials at today’s average cost</span><b>{inrP(cost.materials)}</b>
        <span>Conversion cost</span><b>{inrP(cost.charges)}</b>
        {cost.recovered > 0 && <><span>Less by-products</span><b>− {inrP(cost.recovered)}</b></>}
        <span>Cost of one batch</span><b>{inrP(cost.total)}</b>
        <span><b>Cost per {item?.unit || 'unit'}</b></span><b className="num">{inrP(cost.perUnit)}</b>
      </div></Tile>}
      <div className="mt"><Note>Editing saves a new version; production already recorded keeps the version it used. Normal wastage is added to the quantity issued. The exact cost is worked out when each production entry is posted.</Note></div>
    </Drawer>
  )
}

export function BillsOfMaterial() {
  const { eid, books, st, asOf } = useBooks(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const [form, setForm] = useState(null)
  const rows = useMemo(() => (books.boms || []).filter((b) => b.entityId === eid).map((b) => {
    const item = books.items.find((i) => i.id === b.itemId)
    const need = S.bomNeeds(b, b.qty)
    const cost = S.productionCost(books, eid, asOf, { ...need, qty: b.qty })
    return { ...b, item, cost, made: (books.stockDocs || []).filter((d) => d.entityId === eid && d.kind === 'assemble' && d.bomId === b.id && d.status === 'posted').reduce((t, d) => t + d.qty, 0) }
  }).sort((a, b) => (a.item?.name || '').localeCompare(b.item?.name || '')), [books, eid, asOf])
  if (!st.inventory) return <NoStock />
  const name = (id) => books.items.find((i) => i.id === id)?.name || '—'
  return (
    <>
      <Head title="Bills of material" help="What one batch of a finished item uses, with normal wastage, conversion cost and by-products. Production entries start from the bill and cost the goods made.">
        {edit && <Button variant="primary" icon={Plus} onClick={() => setForm({})}>New bill of material</Button>}
      </Head>
      <div className="bk-stats">
        <Stat label="Bills of material" value={rows.filter((r) => r.active !== false).length} />
        <Stat label="Items made here" value={new Set(rows.filter((r) => r.active !== false).map((r) => r.itemId)).size} />
        <Stat label="Made so far" value={rows.reduce((t, r) => t + r.made, 0)} hint="units from these bills" />
      </div>
      <DataTable rows={rows} onRow={edit ? (r) => setForm({ bom: r }) : undefined} file="bills-of-material" placeholder="Item or material" empty="No bills of material yet" emptyHelp="Add one for each item this business makes, then record production under Production Assembling."
        search={(r) => `${r.item?.name || ''} ${r.lines.map((l) => name(l.itemId)).join(' ')}`}
        tabs={[['on', 'In use', (r) => r.active !== false], ['off', 'Not in use', (r) => r.active === false], ['all', 'All', () => true]]}
        cols={[
          { h: 'Item made', c: (r) => <><b>{r.item?.name || '—'}</b><div className="tiny faint">Version {r.version}{r.notes ? ` · ${r.notes}` : ''}</div></>, csv: (r) => r.item?.name || '' },
          { h: 'Batch', amt: true, c: (r) => `${qtyText(r.qty)} ${r.item?.unit || ''}`, csv: (r) => r.qty },
          { h: 'Materials', c: (r) => r.lines.map((l, i) => <div key={i} className="tiny">{name(l.itemId)} × {qtyText(l.qty)}{l.wastage ? <span className="faint"> (+{l.wastage}%)</span> : null}</div>), csv: (r) => r.lines.map((l) => `${name(l.itemId)} x ${l.qty}`).join('; ') },
          { h: 'By-products', c: (r) => (r.byProducts?.length ? r.byProducts.map((l, i) => <div key={i} className="tiny">{name(l.itemId)} × {qtyText(l.qty)}</div>) : <span className="faint">—</span>), csv: (r) => (r.byProducts || []).map((l) => `${name(l.itemId)} x ${l.qty}`).join('; ') },
          { h: 'Conversion cost', amt: true, c: (r) => inrP(r.charges || 0), csv: (r) => ((r.charges || 0) / 100).toFixed(2) },
          { h: 'Cost per unit', amt: true, c: (r) => <><b>{inrP(r.cost.perUnit)}</b><div className="tiny faint">at today’s average cost</div></>, csv: (r) => (r.cost.perUnit / 100).toFixed(2) },
          { h: 'Made', amt: true, c: (r) => qtyText(r.made), csv: (r) => r.made },
          { h: '', c: (r) => <span className="row gap-s">{r.active === false ? <Chip>Not in use</Chip> : edit && <Button size="xs" icon={Factory} onClick={(e) => { e.stopPropagation(); nav(`/accounting/${eid}/assembling?new=1&item=${encodeURIComponent(r.itemId)}`) }}>Make</Button>}{edit && <Button size="xs" icon={Pencil} onClick={(e) => { e.stopPropagation(); setForm({ bom: r }) }}>Edit</Button>}</span> },
        ]} />
      {form && <BomForm {...form} onClose={() => setForm(null)} />}
    </>
  )
}
