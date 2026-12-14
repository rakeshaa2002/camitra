// Who may do what. Copied from BASE_ROLES in frontend/src/domain/rbac.ts; tests/units.test.ts fails if they differ.
import { fail } from './errors.ts'
import type { Actor, FirmRoles } from './types.ts'

const STAFF = ['attendance.self', 'timesheet.self', 'notifications.self', 'chat.use', 'knowledge.view', 'payslip.self', 'appraisal.self']

type Role = { label: string; scope: string; mfa: boolean; perms: string[] }
export const ROLES: Record<string, Role> = {
  partner: {
    label: 'Owner / Managing Partner', scope: 'firm', mfa: false,
    perms: ['firm.dashboard', 'leads.view', 'leads.manage', 'leads.convert', 'clients.view', 'clients.manage', 'clients.reveal', 'vault.view',
      'tasks.view_all', 'tasks.assign', 'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive', 'compliance.view', 'compliance.override',
      'accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.post_direct', 'accounting.reverse', 'accounting.lock',
      'accounting.reopen', 'accounting.close', 'accounting.masters', 'accounting.firm_books',
      'documents.view', 'documents.request', 'documents.review', 'billing.view', 'billing.manage', 'extrawork.log', 'extrawork.approve',
      'people.view', 'people.manage', 'timesheet.approve', 'leave.approve', 'reports.view', 'reports.financial', 'settings.manage', 'settings.users',
      'audit.view', 'handover.manage', 'support.grant', 'comms.view', 'knowledge.manage', 'payroll.view', 'payroll.manage', 'appraisal.manage',
      'itr.edit', 'licence.manage', 'data.delete', 'esign.use', 'esign.manage', ...STAFF],
  },
  ca: {
    label: 'Partner (CA reviewer)', scope: 'assigned', mfa: false,
    perms: ['firm.dashboard', 'leads.view', 'clients.view', 'clients.reveal', 'vault.view', 'tasks.view_team', 'tasks.review', 'tasks.approve', 'tasks.file',
      'compliance.view', 'accounting.view', 'accounting.create', 'accounting.approve', 'accounting.post', 'accounting.reverse', 'accounting.lock',
      'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'extrawork.approve', 'reports.view', 'audit.view', 'comms.view',
      'itr.edit', 'esign.use', ...STAFF],
  },
  manager: {
    label: 'Tax / Audit Manager', scope: 'firm', mfa: false,
    perms: ['firm.dashboard', 'leads.view', 'leads.manage', 'leads.convert', 'clients.view', 'clients.reveal', 'vault.view', 'tasks.view_all', 'tasks.assign',
      'tasks.review', 'tasks.approve', 'tasks.file', 'tasks.archive', 'compliance.view', 'accounting.view', 'accounting.create', 'accounting.approve',
      'accounting.post', 'accounting.reverse', 'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'extrawork.approve',
      'people.view', 'timesheet.approve', 'leave.approve', 'reports.view', 'handover.manage', 'comms.view', 'knowledge.manage', 'appraisal.manage',
      'itr.edit', 'esign.use', ...STAFF],
  },
  senior: {
    label: 'Accountant / Executive', scope: 'team', mfa: false,
    perms: ['leads.view', 'clients.view', 'vault.view', 'tasks.view_team', 'tasks.review', 'tasks.file', 'compliance.view', 'accounting.view', 'accounting.create',
      'accounting.approve', 'accounting.post', 'documents.view', 'documents.request', 'documents.review', 'extrawork.log', 'comms.view', 'itr.edit', 'esign.use', ...STAFF],
  },
  article: {
    label: 'Junior Staff / Article', scope: 'assigned', mfa: false,
    perms: ['clients.view', 'tasks.view_own', 'tasks.file', 'compliance.view', 'accounting.view', 'accounting.create', 'documents.view', 'documents.request',
      'extrawork.log', 'comms.view', 'itr.edit', ...STAFF],
  },
  hr: {
    label: 'HR Manager', scope: 'none', mfa: false,
    perms: ['people.view', 'people.manage', 'leave.approve', 'timesheet.approve', 'handover.manage', 'reports.view', 'settings.users', 'payroll.view',
      'payroll.manage', 'appraisal.manage', 'knowledge.manage', ...STAFF],
  },
  admin: {
    label: 'Admin Manager', scope: 'firm-basic', mfa: false,
    perms: ['clients.view', 'leads.view', 'documents.view', 'documents.request', 'people.view', 'reports.view', 'settings.users', 'audit.view', 'comms.view',
      'knowledge.manage', 'data.delete', 'esign.use', ...STAFF],
  },
  billing: {
    label: 'Accounts Manager', scope: 'firm-basic', mfa: false,
    perms: ['clients.view', 'billing.view', 'billing.manage', 'extrawork.view', 'accounting.view', 'accounting.create', 'accounting.firm_books', 'reports.view',
      'reports.financial', 'payroll.view', 'comms.view', ...STAFF],
  },
}
// HR and Admin manage staff accounts too, but not these: a new sign-in link for a partner would let them sign in as one.
export const PARTNER_ROLES = ['partner', 'ca']

// The roles a firm can give its staff. A client signs in to the portal only; the super admin belongs to no firm and runs the platform only.
export const STAFF_ROLES = Object.keys(ROLES)
ROLES.client = { label: 'Client user', scope: 'own', mfa: false, perms: ['portal.use'] }
ROLES.superadmin = { label: 'Super Admin', scope: 'platform', mfa: false, perms: ['platform.manage'] }

export const isRole = (role: string) => Object.hasOwn(ROLES, role)
// What a role may do in one firm: a firm can change the permissions of its staff roles (Settings → Roles & permissions).
// `firm` is that firm's roles, from spaces.roles(); without it, the defaults above.
export const permsOf = (role: string, firm: FirmRoles | null = null): string[] => (STAFF_ROLES.includes(role) && firm?.[role]?.perms) || ROLES[role]?.perms || []
export const can = (user: Actor | null | undefined, perm: string, firm: FirmRoles | null = null) => !!user?.active && isRole(user.role) && permsOf(user.role, firm).includes(perm)
export function requirePerm(user: Actor | null | undefined, perm: string, what: string, firm: FirmRoles | null = null) {
  if (!can(user, perm, firm)) fail('FORBIDDEN', `${ROLES[user?.role ?? '']?.label || 'This role'} cannot ${what}`)
}
