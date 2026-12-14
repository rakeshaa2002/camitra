// What each person may have in their browser. Screens hide things too, but anything sent to a browser can be read there,
// so everything that is not allowed here never leaves the server. A part of the data that has no rule is not sent.
// A rule gets (row, x, id) and returns false to leave the row out, true to send it, or a copy with less in it.
import { can, teamIds, visibleEntityIds } from '../../../frontend/src/domain/rbac.ts'
import { canOpenChat, getRoom } from '../../../frontend/src/domain/chat.ts'
import { CHAT_CHANNELS } from '../../../frontend/src/domain/comms.ts'
import type { Space } from './space.ts'
import type { Part } from '../types.ts'

type Rows = any // the app's records, typed in frontend/src
type X = {
  db: Rows; user: Rows; may(...perms: string[]): boolean; mine(id: string): boolean; see(id: string | null | undefined): boolean
  room(id: string): boolean; team(u: Rows): boolean; employee(id: string): boolean; journal(id: string): boolean; otp(id: string): boolean
}
type Rule = (row: Rows, x: X, id?: any) => unknown

const pick = (o: Rows, keys: string[]): Rows => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]))
const isStaff = (u: Rows) => !['client', 'support'].includes(u.role)
// the people on the way to an answer: yourself, the people below you, and whoever has the permission
const people = (...perms: string[]): Rule => (r, x) => x.mine(r.userId) || x.may(...perms)
const client: Rule = (r, x) => x.see(r.entityId)
const books: Rule = (r, x) => x.may('accounting.view') && x.see(r.entityId)
const keyed = (id: string, x: X) => x.may('accounting.view') && x.see(id.split(/[|:]/)[0]) // rows known by "client|…" or "client:…"
// Payroll posts to the firm's own books, so whoever runs it needs that chart of accounts, but not its entries.
const chart = (eid: string, x: X) => books({ entityId: eid }, x) || (eid === x.db.firm.entityId && x.may('payroll.manage', 'people.manage'))
const own = (lines: object): Rule => (r, x) => x.may('payroll.view', 'payroll.manage', 'accounting.firm_books') || (r.lines?.some((l: Rows) => l.userId === x.user.id) && { ...r, lines: r.lines.filter((l: Rows) => l.userId === x.user.id), ...lines })
const pay = (id: string, x: X) => x.user.id === id || x.may('payroll.view', 'payroll.manage', 'people.manage', 'accounting.firm_books')
const yes = () => true

const STAFF: Record<string, Rule> = {
  meta: yes, firm: yes, firmEntity: yes, roles: yes, holidays: yes, settings: yes, hrConfig: yes, esignConfig: yes, licence: yes, site: yes, conflicts: yes,
  docFolders: yes, courses: yes, knowledge: yes, msgTemplates: yes, overrides: yes,
  users: (u, x) => (isStaff(u) ? x.mine(u.id) || x.may('people.view', 'firm.dashboard', 'reports.view') || { ...u, costRate: 0, leaveBalance: {} } : u.role === 'client' && x.see(u.entityId)),
  entities: (e, x) => x.see(e.id) && (x.may('vault.view') || !e.vault?.length || { ...e, vault: e.vault.map((v: Rows) => ({ ...v, secret: '' })) }),
  engagements: client, obligations: client, docRequests: client, auditFiles: client, itrRecords: client, notices: client, meetings: client, clientNotes: client,
  queries: client, engagementLetters: client, agreements: client, esignRequests: client, taxRecords: client, portalLinks: client, extraWork: client,
  // HR hands over the work of people who leave and sees how busy everyone is, without the clients
  tasks: (t, x) => x.see(t.entityId) || x.mine(t.assigneeId) || (x.may('handover.manage', 'people.view') && { ...t, title: 'Client work', entityId: '', engagementId: null, obligationId: null, ackRef: '', period: '', gstin: null, blockedReason: '', comments: [], events: [], approvals: [], checklist: [], docRequestIds: [] }),
  documents: (d, x) => x.may('documents.view', 'esign.use') && x.see(d.entityId),
  communications: (m, x) => (m.entityId ? x.see(m.entityId) : m.leadId ? x.may('leads.view') : x.may('comms.view')),
  scheduledMsgs: (m, x) => x.may('comms.view') && (m.entityIds || []).every((id: string) => x.see(id)),
  invoices: (v, x) => x.see(v.entityId) && x.may('billing.view', 'firm.dashboard', 'reports.view'),
  notifications: (n, x) => n.userId === x.user.id,
  clientForms: (r, x) => x.may('clients.manage'),
  leads: (r, x) => x.may('leads.view'), spamLeads: (r, x) => x.may('leads.manage'),
  // the whole log needs audit.view; everyone has the history of their own clients, which the client page shows
  audit: (a, x) => (a.entityId ? x.see(a.entityId) : a.actorId === x.user.id || x.may('audit.view')),
  metricsHistory: (r, x) => x.may('reports.view', 'firm.dashboard') || [],
  webhooks: (r, x) => x.may('settings.manage'), supportGrants: (r, x) => x.may('support.grant'), backups: (r, x) => x.may('settings.manage'), restoreDrills: (r, x) => x.may('settings.manage'), deletionRequests: (r, x) => x.may('data.delete'),
  // whether a colleague is in, on leave or busy is needed to share out work; the reason is not
  leaves: (r, x) => people('people.view', 'leave.approve')(r, x) || { ...r, reason: '', type: 'leave' },
  attendance: people('people.view', 'leave.approve'), attendanceCorrections: people('people.view', 'leave.approve'), workRequests: people('people.view', 'leave.approve'),
  timesheets: (r, x) => people('people.view', 'timesheet.approve', 'reports.view')(r, x) || (x.may('tasks.review') && x.see(r.entityId)),
  staffAssets: (r, x) => x.mine(r.assignedTo) || x.may('people.view'), employees: people('people.view', 'settings.users'), handovers: people('people.view', 'handover.manage'), articles: people('people.view', 'payroll.view'),
  employeeDocs: (r, x) => x.may('people.manage') || x.employee(r.employeeId), performance: (r, x) => x.may('people.manage', 'appraisal.manage') || x.employee(r.employeeId),
  appraisals: (r, x) => people('appraisal.manage')(r, x) || r.managerId === x.user.id,
  trainingProgress: (r, x, id) => x.mine(id) || x.may('people.view'),
  exits: people('people.view', 'handover.manage', 'payroll.manage', 'accounting.firm_books'), candidates: (r, x) => x.may('people.manage') || (x.may('settings.users') && { ...r, form: undefined }), hrRequests: people('people.manage'),
  claims: people('people.manage', 'payroll.view', 'accounting.firm_books', 'settings.manage'),
  hrProfiles: (r, x, id) => pay(id, x), salaries: (r, x, id) => pay(id, x), stipends: (r, x, id) => pay(id, x),
  advances: (r, x) => pay(r.userId, x), salaryRevisions: (r, x) => pay(r.userId, x), statutory: (r, x) => x.may('payroll.view', 'payroll.manage', 'accounting.firm_books'),
  payrollRuns: own({ totals: {} }), stipendRuns: own({ total: 0 }),
  chatReads: (r, x, id) => x.room(id), calls: (c, x) => x.room(c.channelId) || c.in?.includes(x.user.id), 'chat.channels': (c, x) => x.room(c.id), 'chat.messages': (m, x) => x.room(m.channelId),
  'books.settings': (r, x, id) => chart(id, x), 'books.accounts': (a, x) => chart(a.entityId, x),
  'books.counters': (r, x, id) => chart(id.split(/[|:]/)[0], x), 'books.docCounters': (r, x, id) => keyed(id, x), 'books.bank': (r, x, id) => keyed(id, x), 'books.gst2b': (r, x, id) => keyed(id, x), 'books.budgets': (r, x, id) => keyed(id, x),
  'books.einvoice': (r, x, id) => x.may('accounting.view') && x.journal(id),
}
for (const k of ['journals', 'items', 'docs', 'stockDocs', 'assets', 'costCentres', 'tdsCerts', 'locations', 'teams', 'priceLists', 'priceRules', 'agents', 'commissionRates', 'boms', 'channels', 'posBills', 'ecomOrders', 'pdcs', 'followUps', 'paymentRuns', 'milestones', 'allocs', 'commissionRuns', 'stockAdj', 'employees', 'salarySheets']) STAFF[`books.${k}`] = books

// A client's browser: their own papers, filings, bills and messages, without the firm's working notes.
const mine: Rule = (r, x) => r.entityId === x.user.entityId
const CLIENT: Record<string, Rule> = {
  meta: yes, firm: (f) => pick(f, ['id', 'name', 'shortName', 'initials', 'tagline', 'city', 'stateCode', 'entityId', 'accent', 'logo', 'website', 'poweredBy']),
  settings: () => ({ security: { mfaRoles: [] }, notifications: {}, integrations: [] }),
  users: (u, x) => u.id === x.user.id || (isStaff(u) && x.team(u) && pick(u, ['id', 'name', 'role', 'title', 'active', 'managerId'])),
  entities: (e, x) => e.id === x.user.entityId && { ...e, vault: [], dscs: [], banks: [], flags: {}, sourceLeadId: null },
  engagements: (g, x) => mine(g, x) && { ...g, docChecklist: undefined },
  obligations: mine, docRequests: (r, x) => mine(r, x) && { ...r, nudges: [], escalatedTo: null, escalatedAt: null },
  tasks: (t, x) => mine(t, x) && { ...t, comments: [], events: [], approvals: [], checklist: [], blockedReason: '', priority: 'normal', estHours: 0 },
  documents: (d, x) => mine(d, x) && { ...d, ocrText: '', tags: [], versions: d.versions.map((v: Rows) => ({ ...v, note: '' })) },
  communications: (m, x) => mine(m, x) && CHAT_CHANNELS.includes(m.channel),
  invoices: (v, x) => mine(v, x) && v.status === 'sent', extraWork: (w, x) => mine(w, x) && w.status === 'client_approval' && { ...w, history: [], reviewNote: '' },
  engagementLetters: (l, x) => mine(l, x) && l.status !== 'draft',
  queries: (q, x) => mine(q, x) && { ...q, replies: q.replies.filter((r: Rows) => !r.internal) },
  notifications: (n, x) => n.userId === x.user.id, portalLinks: (l, x) => l.userId === x.user.id, otps: (o, x, id) => x.otp(id),
  chatReads: (r, x, id) => x.room(id), calls: (c, x) => x.room(c.channelId),
  // the tax summary they approve is worked out from their posted sales and purchases
  'books.settings': (r, x, id) => id === x.user.entityId, 'books.accounts': (a, x) => mine(a, x) && pick(a, ['id', 'entityId', 'code', 'name', 'group', 'tags', 'stateCode', 'gstin', 'partyType']),
  'books.journals': (j, x) => mine(j, x) && j.status === 'posted' && { ...pick(j, ['id', 'entityId', 'type', 'number', 'date', 'lines', 'status', 'partyId', 'meta', 'ref']), narration: '' },
}
export const RULES = { staff: STAFF, client: CLIENT }
const EMPTY: Record<string, () => Rows> = { list: () => [], map: () => ({}) }

// Returns name → { kind, text } or { kind, rows: Map(id → { text, pos }) }.
export function viewFor(space: Space, user: Rows): Map<string, Part> {
  const db = space.state
  space.useRoles()
  const isClient = user.role === 'client'
  const rules = isClient ? CLIENT : STAFF
  const visible = visibleEntityIds(db, user)
  const team = teamIds(db, user.id)
  const rooms = new Map<string, boolean>(); const sees = new Map<string, boolean>(); const links = new Set<string>(db.portalLinks.filter((l: Rows) => l.userId === user.id).map((l: Rows) => l.token))
  let employees: Map<string, string> | null = null; let journals: Map<string, string> | null = null
  const memo = (map: Map<string, boolean>, id: string, fn: () => boolean): boolean => { if (!map.has(id)) map.set(id, fn()); return !!map.get(id) }
  const x: X = {
    db, user,
    may: (...perms) => perms.some((p) => can(user, p)),
    mine: (id) => id === user.id || team.has(id),
    see: (id) => id == null || id === '' || visible.has(id) || (id === db.firm.entityId && can(user, 'accounting.firm_books')),
    room: (id) => memo(rooms, id, () => canOpenChat(db, user, getRoom(db, id))),
    team: (u) => memo(sees, u.id, () => u.role === 'partner' || visibleEntityIds(db, u).has(user.entityId)),
    employee: (id) => (employees ||= new Map((db.employees || []).map((e: Rows) => [e.id, e.userId]))).get(id) === user.id,
    journal: (id) => { const eid = (journals ||= new Map(db.books.journals.map((j: Rows) => [j.id, j.entityId]))).get(id); return !!eid && x.see(eid) },
    otp: (id) => links.has(id.split(':')[0]),
  }
  const out = new Map<string, Part>()
  for (const [name, part] of space.parts) {
    const rule = rules[name]
    const [group, sub] = name.split('.'); const value = sub ? db[group][sub] : db[group]
    if (part.kind === 'value') {
      const r = rule?.(value, x)
      out.set(name, r === true ? part : { kind: 'value', text: JSON.stringify(r || (Array.isArray(value) ? [] : {})) })
      continue
    }
    const rows = new Map()
    if (rule) {
      const data = part.kind === 'map' ? value : value[Symbol.iterator]()
      for (const [id, saved] of part.rows || []) {
        const r = rule(part.kind === 'map' ? data[id] : data.next().value, x, id)
        if (r) rows.set(id, r === true ? saved : { text: JSON.stringify(r), pos: saved.pos })
      }
    }
    out.set(name, { kind: part.kind, rows })
  }
  return out
}

// The view as plain data, for tests.
export function dataOf(view: Map<string, Part>): Rows {
  const state: Rows = {}
  for (const [name, p] of view) {
    const value = p.kind === 'value' ? JSON.parse(p.text || 'null') : p.kind === 'map' ? EMPTY.map() : EMPTY.list()
    for (const [id, r] of p.rows || []) if (p.kind === 'map') value[id] = JSON.parse(r.text); else value.push(JSON.parse(r.text))
    const [group, sub] = name.split('.')
    if (sub) (state[group] ||= {})[sub] = value; else state[group] = value
  }
  return state
}
