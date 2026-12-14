// Who a task goes to when it is finished, and who looks after a client day to day. Pure rules.
// The path: the senior the person reports to, then the manager, then the partner of that client's file.
import { LEVELS, bossesOf, can, personFor } from './rbac.ts'
import { isOpen } from './tasks.ts'

const STEPS = ['senior', 'manager', 'ca']
const BEFORE_REVIEW = ['not_started', 'in_progress', 'waiting_client', 'blocked', 'changes_requested']

// People who do client work, juniors first, for "assign to" lists.
const ORDER = ['article', 'senior', 'manager', 'ca', 'partner']
const rank = (u) => (ORDER.indexOf(u.role) + 1) || 9
export const workers = (db) => db.users.filter((u) => u.active !== false && can(u, 'tasks.file')).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))

// { chain, reviewers } for work done by this person. Steps at or below their own role are left out, and so is a step
// nobody can take. Someone alone in the firm has no one to check their work, so their chain is empty.
export function reviewPath(db, { assigneeId, entityId, team = {}, givenBy = null, last = {} }: { assigneeId: string; entityId: string; team?: Record<string, any>; givenBy?: string | null; last?: Record<string, any> }) {
  const find = (id) => id && db.users.find((u) => u.id === id)
  const who = find(assigneeId)
  const bosses = bossesOf(db, assigneeId)
  const used = new Set([assigneeId]); const chain = []; const reviewers: Record<string, string> = {}
  const take = (step, roles, people) => {
    const u = people.find((p) => p && p.active !== false && !used.has(p.id) && roles.includes(p.role))
    if (u) { used.add(u.id); chain.push(step); reviewers[step] = u.id }
    return u
  }
  const start = ['ca', 'partner'].includes(who?.role) ? 2 : STEPS.indexOf(who?.role) + 1 // a partner's own work goes to another partner
  const all = (role) => db.users.filter((u) => u.role === role)
  let senior = null
  if (!start) senior = take('senior', ['senior'], [...bosses, find(team.senior), find(last.senior), ...(bosses.length ? [] : all('senior'))])
  if (start < 2) take('manager', ['manager'], [...bosses, ...(senior ? bossesOf(db, senior.id) : []), find(givenBy), find(team.manager), find(last.manager), ...all('manager')])
  take('ca', LEVELS.ca.roles, [find(team.approver), find(db.entities.find((e) => e.id === entityId)?.partnerId), find(last.ca), find(personFor(db, 'ca')), ...all('partner'), ...all('ca')])
  return { chain, reviewers }
}

// The path of an existing task. Until it goes to review it follows today's reporting lines; after that it stays.
export function pathOf(db, t) {
  if (!BEFORE_REVIEW.includes(t.status) || !t.chain?.length) return { chain: t.chain, reviewers: t.reviewers }
  const g = db.engagements.find((x) => x.id === t.engagementId) || db.engagements.find((x) => x.entityId === t.entityId && x.status === 'active')
  return reviewPath(db, { assigneeId: t.assigneeId, entityId: t.entityId, team: g?.team, givenBy: t.events?.findLast((e) => ['assign', 'created'].includes(e.type))?.by, last: t.reviewers })
}

// Accepting or rejecting what a client sent: reviewers, and the junior it was sent to.
export const canAccept = (db, user, rq) => can(user, 'documents.review') || (can(user, 'documents.view') && (db.tasks.find((t) => t.id === rq.taskId)?.assigneeId || handlerOf(db, rq.entityId)) === user.id)

// The person a client's papers and messages go to: the client's junior, or whoever has the next open task if that junior has none.
export function handlerOf(db, entityId) {
  const ok = (id) => db.users.some((u) => u.id === id && u.active !== false)
  const preparer = db.engagements.filter((g) => g.entityId === entityId && g.status === 'active').map((g) => g.team?.preparer).find(ok)
  const open = db.tasks.filter((t) => t.entityId === entityId && isOpen(t) && ok(t.assigneeId))
  if (preparer && (!open.length || open.some((t) => t.assigneeId === preparer))) return preparer
  return open.sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))[0]?.assigneeId || db.entities.find((e) => e.id === entityId)?.partnerId || personFor(db, 'partner')
}
