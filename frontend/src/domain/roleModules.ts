// The switches on Settings → Roles & permissions. Each module of the app is a group of permissions, and every staff
// permission is in exactly one module (tests/roles.test.ts). A module is on when the role has any of its permissions.
// Switching it on gives what that role has by default, or else the module's basic permissions, never the whole module.
import { BASE_ROLES, PARTNER_LOCKED_PERMS, PARTNER_ONLY_PERMS } from './rbac.ts'

export const MODULES = [
  { key: 'dashboard', label: 'Firm dashboard', note: 'Firm-wide figures on the home page', perms: ['firm.dashboard'] },
  { key: 'leads', label: 'Leads CRM', note: 'Enquiries and new business', perms: ['leads.view', 'leads.manage', 'leads.convert'], basic: ['leads.view'] },
  { key: 'clients', label: 'Clients', note: 'Client list, profiles and their details', perms: ['clients.view', 'clients.manage', 'clients.reveal', 'vault.view'], basic: ['clients.view'] },
  { key: 'tasks', label: 'Tasks', note: 'Work, reviews and filing', perms: ['tasks.view_own', 'tasks.view_team', 'tasks.view_all', 'tasks.assign', 'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive'], basic: ['tasks.view_own', 'tasks.file'] },
  { key: 'compliance', label: 'Compliance & tax', note: 'Due dates, filings and income tax', perms: ['compliance.view', 'compliance.override', 'itr.edit'], basic: ['compliance.view'] },
  { key: 'accounting', label: 'Accounting', note: 'Client books and vouchers', perms: ['accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.post_direct', 'accounting.reverse', 'accounting.lock', 'accounting.reopen', 'accounting.close', 'accounting.masters', 'accounting.firm_books'], basic: ['accounting.view', 'accounting.create'] },
  { key: 'documents', label: 'Documents', note: 'Client papers and document requests', perms: ['documents.view', 'documents.request', 'documents.review'], basic: ['documents.view'] },
  { key: 'billing', label: 'Billing', note: 'Invoices and payments', perms: ['billing.view', 'billing.manage'], basic: ['billing.view'] },
  { key: 'extrawork', label: 'Extra work', note: 'Work beyond the agreed fee', perms: ['extrawork.view', 'extrawork.log', 'extrawork.approve'], basic: ['extrawork.log'] },
  { key: 'hrms', label: 'HRMS & team', note: 'Staff records, leave and timesheets', perms: ['people.view', 'people.manage', 'leave.approve', 'timesheet.approve', 'handover.manage', 'appraisal.manage'], basic: ['people.view'] },
  { key: 'payroll', label: 'Payroll', note: 'Salaries and payroll runs', perms: ['payroll.view', 'payroll.manage'], basic: ['payroll.view'] },
  { key: 'messages', label: 'Client messages', note: 'Client chat and queries', perms: ['comms.view'] },
  { key: 'chat', label: 'Team chat', note: 'Chat and calls between staff', perms: ['chat.use'] },
  { key: 'esign', label: 'E-signature', note: 'Send documents for signing', perms: ['esign.use', 'esign.manage'], basic: ['esign.use'] },
  { key: 'knowledge', label: 'Knowledge base', note: 'Firm guides and training', perms: ['knowledge.view', 'knowledge.manage'], basic: ['knowledge.view'] },
  { key: 'reports', label: 'Reports', note: 'Practice and financial reports', perms: ['reports.view', 'reports.financial'], basic: ['reports.view'] },
  { key: 'self', label: 'My day', note: 'Own attendance, timesheet and payslips', perms: ['attendance.self', 'timesheet.self', 'notifications.self', 'payslip.self', 'appraisal.self'] },
  { key: 'staff', label: 'Staff & roles', note: 'Staff accounts and this page', perms: ['settings.users'] },
  { key: 'audit', label: 'Audit log', note: 'Who did what, and when', perms: ['audit.view'] },
  { key: 'admin', label: 'Firm admin', note: 'Firm settings, licence, support access, data deletion', perms: ['settings.manage', 'support.grant', 'licence.manage', 'data.delete'], basic: ['settings.manage'] },
]

export const PERM_NAMES = {
  'firm.dashboard': 'See firm-wide figures',
  'leads.view': 'See leads', 'leads.manage': 'Add and update leads', 'leads.convert': 'Turn leads into clients',
  'clients.view': 'See clients', 'clients.manage': 'Add and edit clients and their portal sign-in', 'clients.reveal': 'Reveal PAN, GSTIN and bank numbers', 'vault.view': 'Open client passwords',
  'tasks.view_own': 'See own tasks', 'tasks.view_team': 'See the team’s tasks', 'tasks.view_all': 'See every task', 'tasks.assign': 'Create and assign tasks',
  'tasks.review': 'Review work', 'tasks.approve': 'Approve work', 'tasks.file': 'Work on and file tasks', 'tasks.archive': 'Archive tasks',
  'compliance.view': 'See due dates and filings', 'compliance.override': 'Change due dates, mark not applicable', 'itr.edit': 'Prepare income-tax computations',
  'accounting.view': 'See client books', 'accounting.create': 'Enter vouchers', 'accounting.approve': 'Approve vouchers', 'accounting.post': 'Post vouchers',
  'accounting.post_direct': 'Post without a second check', 'accounting.reverse': 'Reverse posted vouchers', 'accounting.lock': 'Lock periods', 'accounting.reopen': 'Reopen locked periods',
  'accounting.close': 'Close the year', 'accounting.masters': 'Edit ledgers and masters', 'accounting.firm_books': 'The firm’s own books',
  'documents.view': 'See documents', 'documents.request': 'Ask clients for documents', 'documents.review': 'Accept or reject documents',
  'billing.view': 'See invoices', 'billing.manage': 'Raise invoices and record payments', 'extrawork.view': 'See extra work', 'extrawork.log': 'Log extra work', 'extrawork.approve': 'Approve extra work',
  'people.view': 'See the team', 'people.manage': 'Manage staff records', 'leave.approve': 'Approve leave', 'timesheet.approve': 'Approve timesheets',
  'handover.manage': 'Run exits and handovers', 'appraisal.manage': 'Run appraisals',
  'payroll.view': 'See payroll', 'payroll.manage': 'Run payroll',
  'comms.view': 'Client messages and queries', 'chat.use': 'Team chat and calls',
  'esign.use': 'Send documents for signing', 'esign.manage': 'Set up the e-sign provider',
  'knowledge.view': 'Read the knowledge base', 'knowledge.manage': 'Edit the knowledge base',
  'reports.view': 'See reports', 'reports.financial': 'See financial reports',
  'attendance.self': 'Check in and out', 'timesheet.self': 'Fill own timesheet', 'notifications.self': 'Own notifications', 'payslip.self': 'Own payslips', 'appraisal.self': 'Own appraisal',
  'settings.users': 'Manage staff and roles', 'audit.view': 'See the audit log',
  'settings.manage': 'Change firm settings and branches', 'support.grant': 'Let Arquette support in', 'licence.manage': 'Change the licence', 'data.delete': 'Delete client data',
}

// Whether `actor` may switch this permission for this role. The partner role keeps its locked permissions, and only a
// partner gives or takes away the administrative ones.
export function mayChange(actor, roleKey, perm) {
  if (!actor) return false
  if (roleKey === 'partner' && (actor.role !== 'partner' || PARTNER_LOCKED_PERMS.includes(perm))) return false
  return actor.role === 'partner' || !PARTNER_ONLY_PERMS.includes(perm)
}
export const moduleOn = (perms, mod) => mod.perms.some((p) => perms.includes(p))
// The role's permissions with one module switched on or off, leaving alone what the actor may not change.
export function setModule(perms, roleKey, mod, on, actor) {
  const ok = (p) => mayChange(actor, roleKey, p)
  if (!on) return perms.filter((p) => !mod.perms.includes(p) || !ok(p))
  if (moduleOn(perms, mod)) return perms
  const usual = (BASE_ROLES[roleKey]?.perms || []).filter((p) => mod.perms.includes(p))
  const add = (usual.length ? usual : mod.basic || mod.perms).filter(ok)
  return [...perms, ...add.filter((p) => !perms.includes(p))]
}
export const setAll = (perms, roleKey, on, actor) => MODULES.reduce((acc, m) => setModule(acc, roleKey, m, on, actor), perms)
// The built-in permissions again, except what the actor may not change.
export function resetPerms(perms, roleKey, actor) {
  const base = BASE_ROLES[roleKey]?.perms || []
  const ok = (p) => mayChange(actor, roleKey, p)
  return [...perms.filter((p) => !ok(p)), ...base.filter(ok)]
}
export const samePerms = (a, b) => a.length === b.length && a.every((p) => b.includes(p))
// A built-in role this firm has changed.
export const isChanged = (roleKey, perms) => !!BASE_ROLES[roleKey] && !samePerms([...new Set<any>(perms)], BASE_ROLES[roleKey].perms)
