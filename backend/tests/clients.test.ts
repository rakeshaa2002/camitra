import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, start } from './helpers.ts'

let t, firm, partner, asPartner
before(async () => { t = await start(); firm = await t.firm(); partner = await t.user(firm, 'partner'); asPartner = await t.signIn(partner) })
after(() => t?.stop())
beforeEach(() => t.resetLimits())
const form = (email, more = {}) => ({ name: 'Acme Pvt Ltd', type: 'Pvt Ltd', stateCode: '29', contactName: 'Ravi', email, phone: '9800000000', ...more })
async function enter(made, email) {
  assert.equal((await t.client().post('/auth/accept-invite', { token: made.inviteToken, password: PASSWORD })).email, email)
  return t.signIn({ email })
}

test('a client signs in and sees only itself', async () => {
  const made = await asPartner.post('/clients', form('ravi@acme.test'))
  assert.equal(made.status, 201)
  assert.equal(made.client.contact.invited, true)
  await asPartner.post('/clients', form('other@beta.test', { name: 'Beta LLP' }))
  const ravi = await enter(made, 'ravi@acme.test')
  const me = await ravi.get('/auth/me')
  assert.deepEqual([me.user.role, me.user.permissions, me.firm.id], ['client', ['portal.use'], firm])
  assert.deepEqual((await ravi.get('/clients')).clients.map((c) => c.name), ['Acme Pvt Ltd'])
  for (const path of ['/staff', '/users', '/roles', '/audit', '/platform/firms']) assert.equal((await ravi.get(path)).status, 403, path)
  assert.equal((await ravi.post('/clients', form('x@x.test'))).status, 403)
  assert.equal((await ravi.post(`/clients/${made.client.id}/sign-in`, form('x@x.test'))).status, 403)
  assert.equal((await ravi.post(`/clients/${made.client.id}/sign-in/off`)).status, 403)
})
test('a client is never treated as staff', async () => {
  const made = await asPartner.post('/clients', form('staff@acme.test')), id = made.client.contact.id
  assert.ok(!(await asPartner.get('/staff')).staff.some((u) => u.id === id))
  assert.ok(!(await asPartner.get('/users')).users.some((u) => u.id === id))
  assert.equal((await asPartner.patch(`/users/${id}`, { role: 'partner' })).status, 404)
  assert.equal((await asPartner.post(`/users/${id}/reset-access`)).status, 404)
  assert.equal((await asPartner.post('/users', { name: 'X', email: 'x@firm.test', role: 'client' })).code, 'VALIDATION')
  assert.equal((await asPartner.post('/users', { name: 'X', email: 'x@firm.test', role: 'senior', managerId: id })).code, 'VALIDATION')
  await assert.rejects(t.user(firm, 'client'), /users_client_role/)
})
test('a new contact replaces the old one, and the sign-in can be turned off and on', async () => {
  const made = await asPartner.post('/clients', form('old@acme.test')), path = `/clients/${made.client.id}/sign-in`
  const old = await enter(made, 'old@acme.test')
  assert.equal((await asPartner.post(path, form(partner.email))).code, 'DUPLICATE')
  assert.equal((await old.get('/auth/me')).status, 200, 'a refused change leaves the sign-in alone')
  const next = await asPartner.post(path, form('new@acme.test', { contactName: 'Nina' }))
  assert.equal(next.client.contact.name, 'Nina')
  assert.equal((await old.get('/auth/me')).status, 401)
  assert.equal((await t.client().login('old@acme.test')).status, 401)
  const nina = await enter(next, 'new@acme.test')
  assert.equal((await asPartner.post(`${path}/off`)).client.contact.active, false)
  assert.equal((await nina.get('/auth/me')).status, 401)
  assert.equal((await t.client().login('new@acme.test')).status, 401)
  await enter(await asPartner.post(path, form('new@acme.test')), 'new@acme.test')
})
test('only the managing partner of the same firm manages client sign-ins', async () => {
  const made = await asPartner.post('/clients', form('safe@acme.test')), path = `/clients/${made.client.id}/sign-in`
  for (const role of ['ca', 'manager', 'senior', 'article', 'hr', 'admin', 'billing']) {
    const c = await t.signIn(await t.user(firm, role))
    assert.equal((await c.get('/clients')).status, 403, role)
    assert.equal((await c.post('/clients', form('y@y.test'))).status, 403, role)
    assert.equal((await c.post(path, form('y@y.test'))).status, 403, role)
  }
  const other = await t.signIn(await t.user(await t.firm(), 'partner'))
  assert.deepEqual((await other.get('/clients')).clients, [])
  assert.equal((await other.post(path, form('y@y.test'))).status, 404)
  assert.equal((await other.post(`${path}/off`)).status, 404)
})
