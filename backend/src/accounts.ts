// Account rules shared by the routes and the command line: audit, sessions and invites.
// Anything that changes sign-in details locks the user's row first, so a sign-in running at the same moment
// cannot slip through with the old details.
import { POLICY } from './config.ts'
import { newToken, sha256 } from './crypto.ts'
import { ROLES } from './rbac.ts'
import { fail } from './errors.ts'
import type { Prisma } from '@prisma/client'
import type { Tx, User } from './types.ts'

export const STAFF = { role: { not: 'client' } } // clients' sign-ins are in the same table
// To Prisma, tenant_id null means "rows without a firm" and undefined means "every firm". Neither may ever be asked for.
export const ofFirm = (tenantId: string | null | undefined) => ({ tenant_id: tenantId || '00000000-0000-0000-0000-000000000000' })
const later = (minutes: number) => new Date(Date.now() + minutes * 60000)

// `actor` is a user row, or null for the command line.
type Audit = { tenantId: string | null; actor: { id: string; role: string } | null; action: string; targetId?: string | null; summary: string; before?: object | null; after?: object | null; ip?: string | null }
export function audit(c: Tx, { tenantId, actor, action, targetId = null, summary, before, after, ip = null }: Audit) {
  return c.auditEvent.createMany({ data: { tenant_id: tenantId, actor_id: actor?.id ?? null, actor_role: actor?.role ?? 'system', action, target_id: targetId, summary, before: before ?? undefined, after: after ?? undefined, ip } })
}

// What colleagues may see of each other, and a firm's clients with their portal sign-in.
export const card = (u: User) => ({
  id: u.id, name: u.name, email: u.email, phone: u.phone, title: u.title, team: u.team, branchId: u.branch_id, role: u.role, managerId: u.manager_id,
  active: u.active, mfaRequired: u.mfa_required || ROLES[u.role].mfa, joinedAt: u.created_at,
})
export const staffCards = async (c: Tx, tenantId: string) => (await c.user.findMany({ where: { ...ofFirm(tenantId), ...STAFF }, orderBy: [{ created_at: 'asc' }, { name: 'asc' }, { id: 'asc' }] })).map(card)
export const clientCards = async (c: Tx, tenantId: string, id: string | undefined = undefined) => (await c.client.findMany({ where: { ...ofFirm(tenantId), id, user: { isNot: null } }, include: { user: true }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] })).flatMap(({ user: u, ...r }) => (u ? [{
  id: r.id, name: r.name, type: r.type, stateCode: r.state_code,
  contact: { id: u.id, name: u.name, email: u.email, phone: u.phone, active: u.active, invited: !u.password_hash },
}] : []))

// NO KEY UPDATE, because audit rows point at users and tenants: a full UPDATE lock would block those inserts and deadlock.
export const lockUser = async (c: Tx, id: string) => { await c.$queryRaw`SELECT 1 FROM users WHERE id = ${id}::uuid FOR NO KEY UPDATE`; return (await c.user.findUnique({ where: { id } })) ?? fail('NOT_FOUND', 'Person not found') }
export const lockFirm = async (c: Tx, id: string) => { await c.$queryRaw`SELECT 1 FROM tenants WHERE id = ${id}::uuid FOR NO KEY UPDATE`; return (await c.tenant.findUnique({ where: { id } })) ?? fail('NOT_FOUND', 'Company not found') }

export const stageFor = (u: User) => (u.mfa_enabled ? 'mfa' : ROLES[u.role].mfa || u.mfa_required ? 'mfa_setup' : 'active')

export async function openSession(c: Tx, user: User, stage: string, { ip, userAgent }: { ip?: string | null; userAgent?: string | null }) {
  const token = newToken()
  const minutes = stage === 'active' ? POLICY.sessionHours * 60 : POLICY.pendingMin
  const { id } = await c.session.create({ data: { token_hash: sha256(token), user_id: user.id, stage, expires_at: later(minutes), ip, user_agent: userAgent }, select: { id: true } })
  if (stage === 'active') await c.user.updateMany({ where: { id: user.id }, data: { last_login_at: new Date() } })
  return { id, user, token, maxAgeMs: minutes * 60000 }
}
export const closeSessions = (c: Tx, userId: string, exceptId: string | null = null) => c.session.deleteMany({ where: { user_id: userId, ...(exceptId ? { id: { not: exceptId } } : {}) } })

export async function issueInvite(c: Tx, userId: string) {
  const token = newToken(), invite = { token_hash: sha256(token), expires_at: later(POLICY.inviteHours * 60) }
  await c.invite.upsert({ where: { user_id: userId }, create: { user_id: userId, ...invite }, update: invite })
  return { inviteToken: token, expiresAt: invite.expires_at }
}

// Ends every session and the old password, then issues a fresh invite. Call with the user's row locked.
export async function resetAccess(c: Tx, userId: string, { mfa = false } = {}) {
  await c.user.update({ where: { id: userId }, data: { password_hash: null, ...(mfa ? { mfa_enabled: false, mfa_secret: null, mfa_last_step: 0 } : {}) } })
  if (mfa) await c.recoveryCode.deleteMany({ where: { user_id: userId } })
  await closeSessions(c, userId)
  return issueInvite(c, userId)
}

// Adds a person, or returns undefined when the email already has an account.
export const addPerson = async (c: Tx, data: Prisma.UserUncheckedCreateInput): Promise<User | undefined> => (await c.user.createManyAndReturn({ data, skipDuplicates: true }))[0]
