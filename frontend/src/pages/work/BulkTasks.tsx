// Add many tasks at once: one task for several clients, or a whole list from Excel, CSV or pasted cells.
import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Download, FileSpreadsheet, X } from 'lucide-react'
import { useApi, useDb, useRun, useSession, useToday } from '../../store/hooks.ts'
import { Button, Chip, Empty, Field, IconButton, Modal, Seg } from '../../components/ui.tsx'
import { visibleEntityIds } from '../../domain/rbac.ts'
import { handlerOf, workers } from '../../domain/route.ts'
import { HEADINGS, isDuplicate, problemsOf, readTasks, readText } from '../../domain/taskimport.ts'
import { MANY } from '../../store/api/work.ts'
import { TEMPLATES } from '../../data/templates.ts'
import { download, toCsv } from '../../lib/csv.ts'
import { readXlsx } from '../../lib/xlsx.ts'
import { addDays } from '../../lib/dates.ts'
import { userName } from '../../state/selectors.ts'

const PRIORITIES = [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]
const options = (list, name) => list.map((x) => <option key={x.id} value={x.id}>{name(x)}</option>)
const plural = (n) => `${n} task${n === 1 ? '' : 's'}`

export default function BulkTasks({ onClose }: { onClose: any }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const today = useToday()
  const seen = useMemo(() => visibleEntityIds(db, user), [db, user])
  const clients = useMemo(() => db.entities.filter((e) => seen.has(e.id) && e.status !== 'former').sort((a, b) => a.tradeName.localeCompare(b.tradeName)), [db, seen])
  const staff = workers(db)
  const [mode, setMode] = useState('clients')
  const [f, setF] = useState({ templateId: 'gst_3b', title: '', dueDate: addDays(today, 7), assigneeId: '', priority: 'medium' })
  const [picked, setPicked] = useState([]); const [q, setQ] = useState('')
  const [text, setText] = useState(''); const [rows, setRows] = useState(null); const [note, setNote] = useState('')
  const file = useRef(null)
  const set = (patch) => setF({ ...f, ...patch })
  const shown = clients.filter((e) => `${e.tradeName} ${e.legalName}`.toLowerCase().includes(q.trim().toLowerCase()))
  const allShown = shown.length > 0 && shown.every((e) => picked.includes(e.id))

  const read = (cells) => {
    const r = readTasks(cells, { clients, staff })
    setNote(r.missing.length ? `The first row needs the heading ${r.missing.join(' and ')}.` : !r.rows.length ? 'No tasks were found.' : r.rows.length > MANY ? `Only the first ${MANY} tasks are shown. Add these, then upload the rest.` : '')
    setRows(r.rows.length ? r.rows.slice(0, MANY) : null)
  }
  const choose = async (x) => {
    if (!x) return
    try {
      if (x.size > 5e6) throw new Error('This file is too large')
      if (/\.xls$/i.test(x.name)) throw new Error('This is an old Excel file. Save it as .xlsx or CSV and try again.')
      read(/\.xlsx$/i.test(x.name) ? await readXlsx(await x.arrayBuffer()) : readText(await x.text()))
    } catch (e) { setRows(null); setNote(e.message || 'The file could not be read') }
    file.current.value = ''
  }
  const sample = () => download('tasks-sample.csv', `\uFEFF${toCsv([HEADINGS, [clients[0]?.tradeName || 'Client name', 'GSTR-3B', addDays(today, 7), staff[0]?.name || '', 'High'], [clients[1]?.tradeName || clients[0]?.tradeName || 'Client name', 'Bank reconciliation', addDays(today, 10), '', 'Medium']])}`)
  const fix = (i, patch) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const wrong = (rows || []).filter((r) => problemsOf(r).length).length
  const list = mode === 'clients' ? picked.map((entityId) => ({ ...f, entityId })) : (rows || []).map(({ entityId, templateId, title, dueDate, assigneeId, priority }) => ({ entityId, templateId, title, dueDate, assigneeId, priority }))
  const ready = list.length > 0 && list.length <= MANY && (mode === 'clients' ? f.dueDate && (f.templateId !== 'general' || f.title.trim()) : !wrong)
  const save = () => { if (run(() => api.work.createMany(list.map((r) => ({ ...r, allocatedOn: today }))), (ids) => `${plural(ids.length)} added`) !== undefined) onClose() }

  return (
    <Modal size="xwide" title="Add many tasks" onClose={onClose} footer={<>{mode === 'sheet' && rows && <Button onClick={() => { setRows(null); setNote('') }}>Start again</Button>}<div className="grow" />{wrong > 0 && mode === 'sheet' && <span className="small" style={{ color: 'var(--bad)' }}>Fix {wrong} row{wrong === 1 ? '' : 's'} first</span>}<Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ready} onClick={save}>{list.length ? `Add ${plural(list.length)}` : 'Add tasks'}</Button></>}>
      <div className="mb"><Seg value={mode} onChange={setMode} options={[['clients', 'Same task, many clients'], ['sheet', 'Upload a list']]} /></div>
      {mode === 'clients' && (
        <div className="bulk-two">
          <div className="col gap-s">
            <Field label="Task"><select className="select" value={f.templateId} onChange={(e) => set({ templateId: e.target.value })}>{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.name}</option>)}</select></Field>
            <Field label={f.templateId === 'general' ? 'Task name' : 'Task name (optional)'}><input className="input" maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder={f.templateId === 'general' ? 'What has to be done' : TEMPLATES[f.templateId].name} /></Field>
            <Field label="Assign to"><select className="select" value={f.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })}><option value="">Each client’s junior</option>{options(staff, (u) => u.name)}</select></Field>
            <div className="form-grid">
              <Field label="Due date"><input type="date" className="input" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /></Field>
              <Field label="Priority"><select className="select" value={f.priority} onChange={(e) => set({ priority: e.target.value })}>{PRIORITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            </div>
          </div>
          <div>
            <div className="row mb-s"><input className="input grow" placeholder="Search clients…" aria-label="Search clients" value={q} onChange={(e) => setQ(e.target.value)} /><label className="row small nowrap"><input type="checkbox" checked={allShown} onChange={() => setPicked(allShown ? picked.filter((id) => !shown.some((e) => e.id === id)) : [...new Set([...picked, ...shown.map((e) => e.id)])])} />Select all</label></div>
            <div className="bulk-list">
              {!shown.length && <Empty title={clients.length ? 'No client found' : 'No clients yet'} />}
              {shown.map((e) => <label key={e.id} className="row small"><input type="checkbox" checked={picked.includes(e.id)} onChange={() => setPicked(picked.includes(e.id) ? picked.filter((x) => x !== e.id) : [...picked, e.id])} /><span className="grow ellipsis">{e.tradeName}</span>{!f.assigneeId && <span className="tiny faint">{userName(db, handlerOf(db, e.id))}</span>}</label>)}
            </div>
          </div>
        </div>
      )}
      {mode === 'sheet' && !rows && (
        <div className="col">
          <p className="small muted" style={{ margin: 0 }}>Use these columns: <b>{HEADINGS.join(', ')}</b>. If “Assign to” is empty, the task goes to the client’s junior.</p>
          <div className="row wrap"><input ref={file} type="file" hidden accept=".xlsx,.xls,.csv,.txt" onChange={(e) => choose(e.target.files?.[0])} /><Button variant="primary" icon={FileSpreadsheet} onClick={() => file.current.click()}>Choose Excel or CSV file</Button><Button icon={Download} onClick={sample}>Download sample</Button></div>
          <Field label="Or copy the cells in Excel and paste them here"><textarea className="textarea mono" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={HEADINGS.join('    ')} /></Field>
          <div><Button disabled={!text.trim()} onClick={() => read(readText(text))}>Check the list</Button></div>
        </div>
      )}
      {note && mode === 'sheet' && <div className="row small mt" style={{ color: 'var(--warn)' }}><AlertTriangle size={14} />{note}</div>}
      {mode === 'sheet' && rows && (
        <div className="table-wrap mt-s"><table className="table dense">
          <thead><tr><th>#</th><th>Client</th><th>Task</th><th>Due date</th><th>Assign to</th><th>Priority</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => { const bad = problemsOf(r); return (
            <tr key={i}>
              <td className="small faint">{i + 1}</td>
              <td className="small">{bad.includes('client') ? <select className="select err" aria-label={`Client for row ${i + 1}`} value="" onChange={(e) => fix(i, { entityId: e.target.value })}><option value="">{r.client ? `“${r.client}” not found` : 'Choose a client'}</option>{options(clients, (e) => e.tradeName)}</select> : clients.find((e) => e.id === r.entityId)?.tradeName}</td>
              <td className="small">{bad.includes('task') ? <Chip tone="bad">No task name</Chip> : <b>{r.title}</b>}<div className="tiny faint">{TEMPLATES[r.templateId].name}{isDuplicate(db, r) && <span style={{ color: 'var(--warn)' }}> · already in the task list</span>}</div></td>
              <td className="small nowrap"><input type="date" className={`input ${bad.includes('due') ? 'err' : ''}`} aria-label={`Due date for row ${i + 1}`} title={bad.includes('due') && r.due ? `“${r.due}” is not a date` : undefined} value={r.dueDate} onChange={(e) => fix(i, { dueDate: e.target.value })} /></td>
              <td className="small"><select className={`select ${bad.includes('who') ? 'err' : ''}`} aria-label={`Assign row ${i + 1} to`} value={r.assigneeId} onChange={(e) => fix(i, { assigneeId: e.target.value, who: '' })}><option value="">{bad.includes('who') ? `“${r.who}” not found` : r.entityId ? userName(db, handlerOf(db, r.entityId)) : 'Client’s junior'}</option>{options(staff, (u) => u.name)}</select>{bad.includes('who') && <button type="button" className="btn xs mt-s" onClick={() => fix(i, { who: '' })}>Use the client’s junior</button>}</td>
              <td className="small">{PRIORITIES.find(([k]) => k === r.priority)[1]}</td>
              <td><IconButton icon={X} label={`Remove row ${i + 1}`} onClick={() => setRows(rows.length > 1 ? rows.filter((_, k) => k !== i) : null)} /></td>
            </tr>) })}</tbody>
        </table></div>
      )}
    </Modal>
  )
}
