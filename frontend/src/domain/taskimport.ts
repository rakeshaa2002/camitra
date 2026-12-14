// Turns a sheet (Excel, CSV, or cells pasted from Excel) into tasks to add. Pure rules; the screen shows what could not be matched.
import { TEMPLATES } from '../data/templates.ts'
import { parseCsv } from '../lib/csv.ts'
import { isOpen } from './tasks.ts'

export const HEADINGS = ['Client', 'Task', 'Due date', 'Assign to', 'Priority']
const FIELDS = { client: ['client', 'client name', 'party', 'company', 'name of client'], task: ['task', 'task name', 'work', 'title', 'particulars', 'description'], due: ['due date', 'due', 'target date', 'deadline', 'date'], who: ['assign to', 'assigned to', 'assignee', 'junior', 'article', 'staff', 'person'], priority: ['priority'] }
const key = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// 2026-12-20, 20/12/2026, 20-12-26, 20 Dec 2026 or an Excel day number. Day comes first, as in India. '' if it is not a date.
export function readDate(v) {
  const s = String(v ?? '').trim()
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date((Math.floor(Number(s)) - 25569) * 864e5).toISOString().slice(0, 10)
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); let [y, mo, d] = m ? m.slice(1).map(Number) : []
  if (!m && (m = s.match(/^(\d{1,2})[\s/.-]+(\d{1,2}|[a-z]{3,9})[\s/.,-]+(\d{4}|\d{2})$/i))) { d = Number(m[1]); mo = Number(m[2]) || MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1; y = Number(m[3]); if (y < 100) y += 2000 }
  if (!m) return ''
  const t = new Date(Date.UTC(y, mo - 1, d))
  return y >= 2000 && y < 2100 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : ''
}
// Cells copied from Excel are separated by tabs.
export const readText = (text) => (text.includes('\t') ? text.split(/\r?\n/).map((l) => l.split('\t')).filter((r) => r.some((x) => x.trim())) : parseCsv(text))
// The task type whose name or form number the text starts with, so "GSTR-3B November" and "gstr 3b" both get the GSTR-3B
// checklist. Otherwise "Other work".
const starts = (text, name) => new RegExp(`^${[...key(name)].join('[^a-z0-9]*')}(?![a-z0-9])`, 'i').test(text.trim())
export const templateFor = (text) => Object.entries(TEMPLATES)
  .flatMap(([id, t]) => [t.name, t.name.split(' ')[0]].filter((n, i) => !i || /[0-9]/.test(n)).map((name) => ({ id, name })))
  .filter((x) => starts(text, x.name)).sort((a, b) => b.name.length - a.name.length)[0]?.id || 'general'
// The one match, by full name or else by the start of it. Two possible matches are no match.
function match(list, text, names) {
  const k = key(text)
  if (!k) return null
  for (const test of [(n) => n === k, (n) => n.startsWith(k)]) { const found = list.filter((x) => names(x).map(key).some((n) => n && test(n))); if (found.length) return found.length === 1 ? found[0] : null }
  return null
}

// { rows: [{ client, title, templateId, entityId, dueDate, assigneeId, who, priority }], missing: [headings] }
export function readTasks(cells, { clients, staff }) {
  const head = (cells[0] || []).map((c) => String(c ?? '').toLowerCase().replace(/[^a-z ]/g, '').trim())
  const at = Object.fromEntries(Object.entries(FIELDS).map(([f, names]) => [f, head.findIndex((h) => names.includes(h))]))
  const titled = at.client >= 0 || at.task >= 0
  if (!titled) Object.keys(FIELDS).forEach((f, i) => { at[f] = i }) // no headings: the usual order
  const missing = ['client', 'task'].filter((f) => at[f] < 0).map((f) => HEADINGS[f === 'client' ? 0 : 1])
  if (missing.length) return { rows: [], missing }
  const rows = cells.slice(titled ? 1 : 0).map((r) => {
    const cell = (f) => String(r[at[f]] ?? '').trim()
    const title = cell('task').slice(0, 160); const who = cell('who')
    return {
      client: cell('client'), title, templateId: templateFor(title), entityId: match(clients, cell('client'), (e) => [e.tradeName, e.legalName])?.id || '', due: cell('due'), dueDate: readDate(cell('due')),
      who, assigneeId: match(staff, who, (u) => [u.name, u.name.replace(/^CA\s+/i, ''), u.email || ''])?.id || '', priority: { h: 'high', l: 'low' }[cell('priority')[0]?.toLowerCase()] || 'medium',
    }
  }).filter((r) => r.client || r.title)
  return { rows, missing: [] }
}
// What still has to be fixed in a row. An empty "Assign to" goes to the client's junior.
export const problemsOf = (r) => [!r.entityId && 'client', !r.title.trim() && 'task', !r.dueDate && 'due', r.who && !r.assigneeId && 'who'].filter(Boolean)
// The same client already has this task open.
export const isDuplicate = (db, r) => db.tasks.some((t) => t.entityId === r.entityId && isOpen(t) && key(t.title) === key(r.title) && t.dueDate === r.dueDate)
