// The super admin's view of CA firms: plan, status and renewals. Dates are YYYY-MM-DD; a plan's end date is its last valid day.
import { addDays, addMonths, diffDays, fmtDate } from '../lib/dates.ts'

export const PLANS = { trial: 'Trial', monthly: 'Monthly', yearly: 'Yearly' }
export const METHODS = { upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', cash: 'Cash', card: 'Card', other: 'Other' }
export const WARN_DAYS = 7

const ended = (f, today) => !!f.validUntil && f.validUntil < today
const endsSoon = (f, today) => !!f.validUntil && !ended(f, today) && diffDays(f.validUntil, today) <= WARN_DAYS

// One status per firm, the most urgent first. A plan that has ended does not lock the firm out: the super admin decides when to pause it.
export function firmState(f, today) {
  if (!f.active) return { label: 'Paused', tone: 'warn' }
  if (ended(f, today)) return { label: 'Plan ended', tone: 'bad' }
  if (endsSoon(f, today)) return { label: 'Ends soon', tone: 'warn' }
  if (f.partners.every((p) => p.invited)) return { label: 'Invited', tone: 'info' }
  return f.plan === 'trial' ? { label: 'On trial', tone: 'info' } : { label: 'Active', tone: 'ok' }
}
// The count boxes. Each number is the length of the list it opens.
export const FIRM_FILTERS = {
  all: () => true,
  trial: (f) => f.active && f.plan === 'trial',
  paid: (f) => f.active && f.plan !== 'trial',
  renew: (f, today) => f.active && (ended(f, today) || endsSoon(f, today)),
  paused: (f) => !f.active,
}
// The end date a new payment gives: on from the current end date, or from today when that has passed.
export function nextEnd(validUntil, plan, today) {
  const months = plan === 'yearly' ? 12 : 1
  return validUntil && validUntil >= today ? addMonths(validUntil, months) : addDays(addMonths(today, months), -1)
}
export const received = (payments, from, to) => payments.filter((p) => !p.cancelledAt && p.paidOn >= from && p.paidOn <= to).reduce((n, p) => n + p.amountPaise, 0)

// What the managing partner is told at the top of the app, or null.
export function planWarning(plan, today) {
  if (!plan || !(ended(plan, today) || endsSoon(plan, today))) return null
  const what = plan.plan === 'trial' ? 'trial' : 'plan'
  return `Your ${what} ${ended(plan, today) ? 'ended' : 'ends'} on ${fmtDate(plan.validUntil)}. Contact Arquette Digital to ${what === 'trial' ? 'continue' : 'renew'}.`
}
