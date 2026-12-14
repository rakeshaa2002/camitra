// A real firm starts with no clients, work or staff. It must still have every part the app reads, and work end to end.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSeed, SEED_VERSION } from '../src/data/seed/index.ts'
import { buildNewFirm } from '../src/data/newFirm.ts'
import { createStore } from '../src/store/core.ts'
import { bindActor, createApi } from '../src/store/api/index.ts'
import * as L from '../src/domain/ledger.ts'

const FIRM = { id: 'f1', name: 'Rao & Associates', stateCode: '36' }
const person = (id, role, managerId = null, extra = {}) => ({ id, name: `${role} one`, email: `${role}@rao.test`, role, title: '', phone: '', team: '', branchId: '', managerId, active: true, mfaRequired: false, joinedAt: '2026-04-01T00:00:00Z', ...extra })
const STAFF = [person('s1', 'partner'), person('s2', 'manager', 's1'), person('s3', 'article', 's2')]
const kind = (v) => (Array.isArray(v) ? 'array' : typeof v)
function start() {
  const store = createStore({ initial: buildNewFirm(FIRM, SEED_VERSION) })
  const api = createApi(store)
  assert.equal(api.session.syncStaff(STAFF, 's1'), 's1')
  return { store, api, as: (id) => bindActor(api, id) }
}

test('has every part of the demo database, and none of its records', () => {
  const demo = buildSeed(), db = buildNewFirm(FIRM, SEED_VERSION)
  for (const [k, v] of Object.entries(demo)) assert.equal(kind(db[k]), kind(v), k)
  for (const [k, v] of Object.entries(demo.books)) assert.equal(kind(db.books[k]), kind(v), `books.${k}`)
  for (const k of ['users', 'entities', 'tasks', 'invoices', 'leads', 'documents', 'audit', 'knowledge']) assert.equal(db[k].length, 0, k)
  assert.ok(!/iyer|rajiv|sharma|u_[a-z]{4}/i.test(JSON.stringify(db)))
})
test('the staff list follows the server', () => {
  const { store, api } = start()
  assert.deepEqual(store.get().users.map((u) => [u.id, u.role, u.managerId]), [['s1', 'partner', null], ['s2', 'manager', 's1'], ['s3', 'article', 's2']])
  const rev = store.rev()
  api.session.syncStaff(STAFF, 's1')
  assert.equal(store.rev(), rev, 'nothing is saved when nothing changed')
  api.session.syncStaff([STAFF[0], STAFF[1], { ...STAFF[2], role: 'senior', managerId: 's1', active: false }], 's1')
  const u = store.get().users[2]
  assert.deepEqual([u.role, u.managerId, u.active, u.status], ['senior', 's1', false, 'exited'])
})
test('someone added in this browser is linked to their server account', () => {
  const { store, api, as } = start()
  const id = as('s1').admin.addUser({ name: 'New Person', email: 'new@rao.test', role: 'senior' })
  api.session.syncStaff([...STAFF, person('s4', 'senior', null, { email: 'new@rao.test', name: 'New Person' })], 's1')
  assert.equal(store.get().users.filter((u) => u.email === 'new@rao.test').length, 1)
  assert.equal(store.get().users.find((u) => u.id === id).serverId, 's4')
})
test('a first client gets work for the firm’s own staff, and books that post', () => {
  const { store, as } = start()
  const { entityId } = as('s1').clients.create({ legalName: 'First Client', type: 'Proprietorship' }, { services: ['gst_monthly', 'bookkeeping'] })
  const db = store.get(), ids = new Set(db.users.map((u) => u.id))
  const g = db.engagements.find((x) => x.entityId === entityId)
  for (const who of [...Object.values<any>(g.team), g.partnerId]) assert.ok(ids.has(who), who)
  assert.equal(db.entities[0].stateCode, '36')
  assert.equal(db.entities[0].branchId, 'br_main')

  as('s1').accounting.openBooks(entityId, { inventory: true })
  assert.throws(() => as('s1').accounting.openBooks(entityId), /already has books/)
  const form = { date: db.meta.seededOn, lines: [{ accountId: `${entityId}:cash`, dr: 50000 }, { accountId: `${entityId}:cap`, cr: 50000 }], narration: 'Capital brought in' }
  const v = as('s2').accounting.createVoucher(entityId, 'journal', form, { action: 'submit' })
  as('s1').accounting.approveAndPost(v.id)
  assert.equal(L.journalsOf(store.get().books, entityId)[0].status, 'posted')
})
test('clients with a portal sign-in follow the server', () => {
  const { store, api, as } = start()
  const { entityId } = as('s1').clients.create({ legalName: 'First Client', type: 'Proprietorship' })
  const row = (id, name, extra = {}) => ({ id, name, type: 'LLP', stateCode: '36', contact: { id: `u-${id}`, name: 'Ravi', email: `${id}@x.test`, phone: '', active: true, invited: false, ...extra } })
  assert.equal(api.session.syncClients([row('c1', 'first client'), row('c2', 'Second LLP')]), null)
  const db = () => store.get()
  assert.deepEqual(db().entities.map((e) => [e.id, e.serverId]), [[entityId, 'c1'], ['c2', 'c2']], 'a client made in this browser is linked, not added twice')
  const rev = store.rev()
  assert.equal(api.session.syncClients([row('c1', 'first client'), row('c2', 'Second LLP')], 'u-c2'), 'u-c2')
  assert.equal(store.rev(), rev, 'nothing is saved when nothing changed')
  api.session.syncClients([row('c1', 'first client', { active: false })])
  assert.equal(db().users.find((u) => u.entityId === entityId).active, false)
  // an approval code from the portal works
  const link = db().portalLinks.find((l) => l.userId === 'u-c2')
  assert.equal(api.portal.verifyOtp(link.token, api.portal.sendOtp(link.token, 'x'), 'x'), 'u-c2')
})
