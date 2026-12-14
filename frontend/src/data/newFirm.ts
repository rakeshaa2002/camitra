// The starting database of a real firm: its name, state and standard settings, and no clients, work or staff.
// Staff come from the server (session.syncStaff). tests/newfirm.test.ts checks that it has every part the demo has.
import { todayIso, fyOf, dateOf } from '../lib/dates.ts'
import { acc, commonAccounts, setupBooks } from './seed/books-common.ts'
import { INTEGRATIONS } from './seed/admin.ts'
import { SYSTEM_LEDGERS, ensureLedgers } from '../domain/ledger.ts'
import { FIRM_ENTITY } from '../domain/firmbooks.ts'
import { HR_DEFAULTS } from '../domain/hrlife.ts'

// A standard chart of accounts, so vouchers can be entered straight away.
export function openBooks(db, entity, { inventory = false, today = todayIso() } = {}) {
  const id = entity.id
  setupBooks(db, entity, { inventory, fys: [fyOf(today)] })
  db.books.accounts.push(...commonAccounts(id, 'Bank'), acc(id, 'cap', 'Capital', 'capital', ['profit_transfer']), acc(id, 'fa', 'Fixed assets', 'fixed_assets'),
    ...(id === FIRM_ENTITY ? [acc(id, 'fees', 'Professional fees', 'sales')] : [acc(id, 'sales', 'Sales', 'sales'), acc(id, 'pur', 'Purchases', 'purchases')]),
    ...(inventory ? [acc(id, 'stock', 'Stock-in-hand', 'stock_in_hand', ['stock'])] : []))
  ensureLedgers(db.books, id, Object.keys(SYSTEM_LEDGERS).filter((t) => inventory || !['grni', 'stock_issue'].includes(t)))
  entity.booksEnabled = true
}

export const initialsOf = (name) => name.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'CA'

export function buildNewFirm({ id, name, stateCode }, version, today = todayIso()) {
  const fy = fyOf(today), now = Date.now()
  const branch = { id: 'br_main', name: 'Main office', address: '', stateCode }
  const db: any = {
    meta: { version, seededOn: today, createdAt: now, updatedAt: now, tenantId: id, focusMonth: today.slice(0, 7) },
    firm: { id, name, shortName: name, initials: initialsOf(name), tagline: 'Chartered Accountants', city: '', stateCode, entityId: FIRM_ENTITY, accent: '#0f766e', logo: null, domains: [], website: '', branches: [branch], leadRouting: {}, routingCursor: {}, poweredBy: 'Arquette Digital' },
    firmEntity: { id: FIRM_ENTITY, legalName: name, tradeName: `${name} (firm)`, type: 'Partnership', industry: 'Chartered Accountants', pan: '', gstins: [], cin: '', llpin: '', tan: '', address: '', city: '', stateCode, branchId: branch.id, status: 'active', partnerId: null, since: Number(today.slice(0, 4)), turnoverCr: 0, flags: {}, contacts: [], vault: [], dscs: [], banks: [], directors: [], services: [], isFirm: true },
    holidays: [{ date: dateOf(fy.startYear, 8, 15), name: 'Independence Day' }, { date: dateOf(fy.startYear, 10, 2), name: 'Gandhi Jayanti' }, { date: dateOf(fy.startYear + 1, 1, 26), name: 'Republic Day' }],
    settings: {
      security: { mfaRoles: [], sessionTimeoutMin: 30, lockoutAttempts: 5, passwordMin: 12 },
      notifications: { digest: 'Daily at 8:30 am', instant: ['Statutory deadline at risk', 'Client upload', 'Review requested', 'Approval needed'], maskPreviews: true },
      integrations: INTEGRATIONS.map((x) => ({ ...x, status: 'not_connected', note: 'Not connected' })),
      maskPanInSearch: true, demoGuide: false,
      attendance: { qrRequired: false, qrSecret: crypto.randomUUID(), geofence: { enabled: false, lat: 0, lng: 0, radiusM: 150, label: 'Office' } },
    },
    books: { settings: {}, accounts: [], journals: [], items: [], employees: [], salarySheets: [], counters: {}, bank: {}, gst2b: {}, docs: [], stockDocs: [], docCounters: {}, assets: [], budgets: {}, costCentres: [], tdsCerts: [], einvoice: {}, locations: [], teams: [], priceLists: [], priceRules: [], agents: [], commissionRates: [], boms: [], channels: [], posBills: [], ecomOrders: [], pdcs: [], followUps: [], paymentRuns: [], milestones: [] },
    chat: { channels: [{ id: 'ch_general', name: 'general', kind: 'team', members: null }], messages: [] },
    site: { domain: '', pages: [] },
    licence: { plan: 'CA Firm OS', licensee: name, seats: 0, modules: [], validFrom: today, validTill: '', support: '', deployment: '', issuedOn: today },
    hrConfig: structuredClone(HR_DEFAULTS),
    esignConfig: { provider: 'sandbox', endpoint: '', expiryDays: 14, remindEveryDays: 3 },
  }
  for (const k of ['idempotency', 'rateLimits', 'salaries', 'trainingProgress', 'hrProfiles', 'stipends']) db[k] = {}
  for (const k of ['users', 'entities', 'engagements', 'obligations', 'tasks', 'docRequests', 'documents', 'docFolders', 'communications', 'notifications', 'leads', 'spamLeads', 'invoices', 'extraWork',
    'timesheets', 'attendance', 'attendanceCorrections', 'leaves', 'staffAssets', 'employees', 'employeeDocs', 'performance', 'portalLinks', 'audit', 'webhooks', 'supportGrants', 'backups', 'restoreDrills',
    'handovers', 'conflicts', 'overrides', 'metricsHistory', 'auditFiles', 'itrRecords', 'notices', 'meetings', 'payrollRuns', 'appraisals', 'courses', 'knowledge', 'clientNotes', 'queries', 'msgTemplates',
    'scheduledMsgs', 'engagementLetters', 'deletionRequests', 'workRequests', 'articles', 'advances', 'statutory', 'stipendRuns', 'salaryRevisions', 'claims', 'candidates', 'exits', 'hrRequests', 'agreements',
    'esignRequests', 'taxRecords', 'clientForms']) db[k] = []
  openBooks(db, db.firmEntity, { today })
  return db
}
