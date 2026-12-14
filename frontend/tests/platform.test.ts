import test from 'node:test'
import assert from 'node:assert/strict'
import { FIRM_FILTERS, firmState, nextEnd, planWarning, received } from '../src/domain/platform.ts'

const today = '2026-12-07'
const firm = (o) => ({ active: true, plan: 'monthly', validUntil: null, partners: [{ invited: false }], ...o })

test('a company’s status shows the most urgent thing first', () => {
  const label = (o) => firmState(firm(o), today).label
  assert.equal(label({}), 'Active')
  assert.equal(label({ plan: 'trial' }), 'On trial')
  assert.equal(label({ partners: [{ invited: true }] }), 'Invited')
  assert.equal(label({ validUntil: '2026-12-15' }), 'Active')
  assert.equal(label({ validUntil: '2026-12-14' }), 'Ends soon')
  assert.equal(label({ validUntil: today }), 'Ends soon', 'the end date is the last valid day')
  assert.equal(label({ validUntil: '2026-12-06' }), 'Plan ended')
  assert.equal(label({ validUntil: '2026-12-06', active: false }), 'Paused')
})
test('the renewal box holds ended and ending plans, but not paused companies', () => {
  const list = [firm({}), firm({ validUntil: today }), firm({ validUntil: '2026-01-01' }), firm({ validUntil: '2026-01-01', active: false })]
  assert.equal(list.filter((f) => FIRM_FILTERS.renew(f, today)).length, 2)
})
test('a payment extends a running plan, and restarts an ended one from today', () => {
  assert.equal(nextEnd('2026-12-31', 'monthly', today), '2027-01-31')
  assert.equal(nextEnd('2026-12-31', 'yearly', today), '2027-12-31')
  assert.equal(nextEnd('2026-10-01', 'monthly', today), '2027-01-06')
  assert.equal(nextEnd(null, 'yearly', today), '2027-12-06')
})
test('cancelled payments do not count as received', () => {
  const p = (paidOn, amountPaise, cancelledAt = null) => ({ paidOn, amountPaise, cancelledAt })
  assert.equal(received([p('2026-12-01', 100), p('2026-12-07', 50), p('2026-12-02', 999, 'x'), p('2026-11-30', 7)], '2026-12-01', today), 150)
})
test('the managing partner is warned a week before the plan ends', () => {
  assert.equal(planWarning({ plan: 'monthly', validUntil: '2026-12-20' }, today), null)
  assert.equal(planWarning({ plan: 'trial', validUntil: null }, today), null)
  assert.equal(planWarning(null, today), null)
  assert.match(planWarning({ plan: 'trial', validUntil: '2026-12-10' }, today), /trial ends on 10 Dec 2026/)
  assert.match(planWarning({ plan: 'yearly', validUntil: '2026-12-01' }, today), /plan ended on 1 Dec 2026/)
})
