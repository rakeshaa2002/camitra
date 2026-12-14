import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, start } from './helpers.ts'

let t, firm, boss, ca, mgr, report, asBoss, asCa, asMgr
before(async () => {
  t = await start()
  firm = await t.firm()
  boss = await t.user(firm, 'partner')
  ca = await t.user(firm, 'ca')
  mgr = await t.user(firm, 'manager', boss.id)
  report = await t.user(firm, 'manager', mgr.id);
  [asBoss, asCa, asMgr] = [await t.signIn(boss), await t.signIn(ca), await t.signIn(mgr)]
})
after(() => t?.stop())
beforeEach(() => t.resetLimits())

test('nothing opens without signing in', async () => {
  for (const path of ['/users', `/users/${boss.id}`, '/staff', '/roles', '/audit', '/auth/me']) assert.equal((await t.client().get(path)).status, 401, path)
})
test('partner sees the firm, manager sees their team, CA partner sees no staff list', async () => {
  assert.equal((await asBoss.get('/users')).users.length, 4)
  assert.deepEqual((await asMgr.get('/users')).users.map((u) => u.id).sort(), [mgr.id, report.id].sort())
  assert.equal((await asMgr.get(`/users/${report.id}`)).status, 200)
  assert.equal((await asMgr.get(`/users/${boss.id}`)).status, 404)
  assert.equal((await asCa.get('/users')).status, 403)
  assert.ok(!/scrypt|mfa_secret|password_hash/.test(JSON.stringify(await asBoss.get('/users'))))
})
test('every role signs in and sees the staff directory, without account details', async () => {
  for (const role of ['senior', 'article', 'hr', 'admin', 'billing']) {
    const c = await t.signIn(await t.user(firm, role))
    const { staff } = await c.get('/staff')
    assert.ok(staff.some((u) => u.id === boss.id), role)
    assert.ok(!/lastLoginAt|mfaEnabled|invited|password|secret/.test(JSON.stringify(staff)))
  }
})
test('HR and Admin manage staff but never a partner account', async () => {
  for (const role of ['hr', 'admin']) {
    const me = await t.user(firm, role), c = await t.signIn(me)
    const made = await c.post('/users', { name: 'New Article', email: `${role}-made@test.demo`, role: 'article', managerId: mgr.id, phone: '9800000000', team: 'Tax', branchId: 'br_blr' })
    assert.equal(made.status, 201)
    assert.equal(made.user.team, 'Tax')
    assert.ok((await c.get('/users')).users.some((u) => u.id === boss.id))
    assert.equal((await c.patch(`/users/${made.user.id}`, { role: 'senior', phone: '9811111111' })).user.phone, '9811111111')
    for (const r of ['partner', 'ca']) {
      assert.equal((await c.post('/users', { name: 'X', email: 'x@test.demo', role: r })).code, 'FORBIDDEN')
      assert.equal((await c.patch(`/users/${made.user.id}`, { role: r })).code, 'FORBIDDEN')
    }
    for (const p of [boss, ca]) {
      assert.equal((await c.patch(`/users/${p.id}`, { active: false })).code, 'FORBIDDEN')
      assert.equal((await c.post(`/users/${p.id}/reset-access`, { resetMfa: true })).code, 'FORBIDDEN')
    }
    assert.equal((await c.patch(`/users/${me.id}`, { role: 'manager' })).code, 'MAKER_CHECKER')
  }
})
test('a manager can remove access only for their own team', async () => {
  const own = await t.user(firm, 'article', mgr.id), other = await t.user(firm, 'article', boss.id), c = await t.signIn(own)
  assert.equal((await asMgr.post(`/users/${other.id}/deactivate`)).code, 'FORBIDDEN')
  assert.equal((await asMgr.post(`/users/${ca.id}/deactivate`)).code, 'FORBIDDEN')
  assert.equal((await asMgr.post(`/users/${mgr.id}/deactivate`)).code, 'MAKER_CHECKER')
  assert.equal((await c.post(`/users/${other.id}/deactivate`)).code, 'FORBIDDEN')
  for (let i = 0; i < 2; i++) assert.equal((await asMgr.post(`/users/${own.id}/deactivate`)).user.active, false)
  assert.equal((await c.get('/auth/me')).status, 401)
  assert.equal((await t.client().login(own.email)).status, 401)
})
test('an authenticator can be required for one person', async () => {
  const u = await t.user(firm, 'senior'), c = await t.signIn(u)
  assert.equal((await asBoss.patch(`/users/${u.id}`, { mfaRequired: true })).user.mfaRequired, true)
  assert.equal((await c.get('/auth/me')).status, 401)
  assert.equal((await c.login(u.email)).stage, 'mfa_setup')
})
test('CA partners and managers cannot manage accounts; both partners read the audit log', async () => {
  for (const c of [asCa, asMgr]) {
    assert.equal((await c.post('/users', { name: 'X', email: 'x@test.demo', role: 'partner' })).status, 403)
    assert.equal((await c.patch(`/users/${mgr.id}`, { role: 'partner' })).status, 403)
    assert.equal((await c.post(`/users/${report.id}/reset-access`)).status, 403)
    assert.equal((await c.get('/roles')).status, 403)
  }
  assert.equal((await asBoss.get('/roles')).roles.length, 8)
  assert.equal((await asBoss.get('/audit')).status, 200)
  assert.equal((await asCa.get('/audit')).status, 200)
  assert.equal((await asMgr.get('/audit')).status, 403)
  assert.equal((await asBoss.get('/audit?before=1;drop')).code, 'VALIDATION')
})
test('an invite sets the password once and signs in directly by default', async () => {
  const made = await asBoss.post('/users', { name: 'New Partner', email: 'New@Test.demo', role: 'ca', title: 'Partner' })
  assert.equal(made.status, 201)
  assert.equal(made.user.invited, true)
  assert.equal((await asBoss.post('/users', { name: 'Again', email: 'new@test.demo', role: 'manager' })).code, 'DUPLICATE')
  assert.equal((await asBoss.post('/users', { name: 'Bad', email: 'bad@test.demo', role: 'superadmin' })).code, 'VALIDATION')
  const c = t.client(), body = { token: made.inviteToken, password: PASSWORD }
  assert.equal((await c.login('new@test.demo')).status, 401)
  assert.equal((await c.post('/auth/accept-invite', { ...body, password: 'short' })).code, 'VALIDATION')
  const both = await Promise.all([c.post('/auth/accept-invite', body), t.client().post('/auth/accept-invite', body)])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 410])
  assert.equal((await c.login('new@test.demo')).stage, 'active')
  const late = await asBoss.post('/users', { name: 'Late', email: 'late@test.demo', role: 'manager' })
  await t.db.query("UPDATE invites SET expires_at = now() - interval '1 second'")
  assert.equal((await c.post('/auth/accept-invite', { token: late.inviteToken, password: PASSWORD })).code, 'EXPIRED')
  const { events } = await asBoss.get('/audit')
  assert.ok(events.some((e) => e.action === 'users.create'))
  for (const secret of [made.inviteToken, PASSWORD]) assert.ok(!JSON.stringify(events).includes(secret))
})
test('role changes and deactivation take effect at once', async () => {
  const u = await t.user(firm, 'manager'), c = await t.signIn(u)
  assert.equal((await asBoss.patch(`/users/${u.id}`, { title: 'Senior' })).status, 200)
  assert.equal((await c.get('/auth/me')).status, 200, 'a title change does not sign anyone out')
  await asBoss.patch(`/users/${u.id}`, { role: 'ca' })
  assert.equal((await c.get('/auth/me')).status, 401)
  assert.equal((await c.login(u.email)).stage, 'active')
  await asBoss.patch(`/users/${u.id}`, { active: false })
  assert.equal((await c.login(u.email)).status, 401)
  assert.equal((await asBoss.post(`/users/${u.id}/reset-access`)).code, 'CONFLICT')
  assert.equal((await asBoss.patch(`/users/${mgr.id}`, { managerId: u.id })).code, 'VALIDATION')
  assert.equal((await asBoss.patch(`/users/${mgr.id}`, { managerId: mgr.id })).code, 'VALIDATION')
})
test('nobody changes their own role or access', async () => {
  for (const body of [{ role: 'manager' }, { active: false }]) assert.equal((await asBoss.patch(`/users/${boss.id}`, body)).code, 'MAKER_CHECKER')
  assert.equal((await asBoss.post(`/users/${boss.id}/reset-access`)).code, 'MAKER_CHECKER')
  assert.equal((await asBoss.patch(`/users/${boss.id}`, { title: 'Founder' })).user.title, 'Founder')
})
test('reset access ends the old password; the authenticator goes only when asked', async () => {
  const u = await t.user(firm, 'ca', null, true), c = await t.signIn(u)
  for (const [resetMfa, stage] of [[false, 'mfa'], [true, 'mfa_setup']]) {
    const { inviteToken } = await asBoss.post(`/users/${u.id}/reset-access`, { resetMfa })
    assert.equal((await c.get('/auth/me')).status, 401)
    assert.equal((await t.client().login(u.email)).status, 401)
    await t.client().post('/auth/accept-invite', { token: inviteToken, password: PASSWORD })
    assert.equal((await t.client().login(u.email)).stage, stage)
  }
})
test('two partners removing each other leaves one', async () => {
  for (let i = 0; i < 5; i++) {
    const f = await t.firm(), a = await t.user(f, 'partner'), b = await t.user(f, 'partner')
    const [ca1, cb] = [await t.signIn(a), await t.signIn(b)]
    const out = await Promise.all([ca1.patch(`/users/${b.id}`, { active: false }), cb.patch(`/users/${a.id}`, { active: false })])
    assert.equal(out.filter((r) => r.status === 200).length, 1)
    assert.equal((await t.db.query('SELECT 1 FROM users WHERE tenant_id = $1 AND active', [f])).rowCount, 1)
  }
})
test('sign-ins and account changes at the same moment do not deadlock', async () => {
  const people = await Promise.all(Array.from({ length: 4 }, () => t.user(firm, 'manager')))
  const out = await Promise.all(people.flatMap((u) => [t.client().login(u.email), asBoss.patch(`/users/${u.id}`, { title: 'Busy' }), asBoss.patch(`/users/${u.id}`, { role: 'ca' })]))
  assert.deepEqual(out.filter((r) => r.status >= 500), [])
})
test('one firm cannot see or touch another', async () => {
  const f = await t.firm('Other'), other = await t.user(f, 'partner'), c = await t.signIn(other)
  assert.deepEqual((await c.get('/users')).users.map((u) => u.id), [other.id])
  assert.equal((await c.get(`/users/${mgr.id}`)).status, 404)
  assert.equal((await c.patch(`/users/${mgr.id}`, { name: 'Hacked' })).status, 404)
  assert.equal((await c.post(`/users/${mgr.id}/reset-access`)).status, 404)
  assert.equal((await c.post('/users', { name: 'X', email: 'y@test.demo', role: 'manager', managerId: mgr.id })).code, 'VALIDATION')
  assert.ok((await c.get('/audit')).events.every((e) => e.actorId === other.id))
  assert.equal((await c.get('/users/not-an-id')).status, 404)
})
test('the audit log cannot be rewritten', async () => {
  for (const sql of ["UPDATE audit_events SET summary = 'x'", 'DELETE FROM audit_events', 'TRUNCATE audit_events']) await assert.rejects(t.db.query(sql), /append-only/)
})
