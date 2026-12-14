import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, nextCode, start } from './helpers.ts'
import { totp } from '../src/crypto.ts'

let t, firm
before(async () => { t = await start(); firm = await t.firm() })
after(() => t?.stop())
beforeEach(() => t.resetLimits())
const NEW = 'another long password'

test('manager signs in with a password and gets a safe cookie', async () => {
  const u = await t.user(firm, 'manager'), c = t.client()
  const r = await c.login(u.email.toUpperCase())
  assert.equal(r.status, 200)
  assert.equal(r.stage, 'active')
  assert.equal(c.setCookie.length, 2)
  for (const part of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/api']) assert.ok(c.setCookie.every((x) => x.includes(part)), part)
  const me = await c.get('/auth/me')
  assert.equal(me.user.role, 'manager')
  assert.ok(!JSON.stringify(me).includes('scrypt'))
  const old = c.cookie
  await c.post('/auth/logout')
  c.cookie = old
  assert.equal((await c.get('/auth/me')).code, 'UNAUTHENTICATED')
})
test('partners sign in directly by default, and users with MFA required must set up an authenticator first', async () => {
  for (const role of ['partner', 'ca']) {
    const direct = await t.user(firm, role)
    assert.equal((await t.client().login(direct.email)).stage, 'active')
    const u = await t.user(firm, role, null, true), c = t.client()
    assert.equal((await c.login(u.email)).stage, 'mfa_setup')
    for (const path of ['/auth/me', '/users', '/audit']) assert.equal((await c.get(path)).code, 'MFA_REQUIRED')
    assert.equal((await c.post('/auth/mfa/enable', { code: '123456' })).code, 'CONFLICT')
    const { secret, otpauthUrl } = await c.post('/auth/mfa/setup')
    assert.ok(otpauthUrl.includes(secret))
    const pending = c.cookie
    const done = await c.post('/auth/mfa/enable', { code: totp(secret) })
    assert.equal(done.stage, 'active')
    assert.equal(done.recoveryCodes.length, 10)
    assert.notEqual(c.cookie, pending, 'the token changes when sign-in completes')
    assert.equal((await c.get('/auth/me')).status, 200)
    c.cookie = pending
    assert.equal((await c.get('/auth/me')).code, 'UNAUTHENTICATED')
    const { rows: [row] } = await t.db.query('SELECT mfa_secret FROM users WHERE id = $1', [u.id])
    assert.ok(!row.mfa_secret.includes(secret))
  }
})
test('authenticator and recovery codes work once', async () => {
  const u = await t.user(firm, 'partner', null, true), first = await t.signIn(u)
  const a = t.client(), b = t.client()
  assert.equal((await a.login(u.email)).stage, 'mfa')
  assert.equal((await a.post('/auth/mfa/setup')).code, 'MFA_REQUIRED', 'a password alone cannot replace the authenticator')
  const code = nextCode(first.secret)
  assert.equal((await a.post('/auth/mfa/verify', { code })).stage, 'active')
  await b.login(u.email)
  assert.equal((await b.post('/auth/mfa/verify', { code })).code, 'UNAUTHENTICATED')
  const recoveryCode = first.recoveryCodes[0].toLowerCase()
  assert.equal((await b.post('/auth/mfa/verify', { recoveryCode })).stage, 'active')
  const d = t.client()
  await d.login(u.email)
  assert.equal((await d.post('/auth/mfa/verify', { recoveryCode })).code, 'UNAUTHENTICATED')
})
test('five wrong authenticator codes lock the step, even across new sign-ins', async () => {
  const u = await t.user(firm, 'partner', null, true), { secret } = await t.signIn(u)
  for (let i = 0; i < 5; i++) {
    const c = t.client()
    await c.login(u.email)
    assert.equal((await c.post('/auth/mfa/verify', { recoveryCode: 'AAAA-BBBB' })).code, 'UNAUTHENTICATED')
  }
  const c = t.client()
  await c.login(u.email)
  assert.equal((await c.post('/auth/mfa/verify', { code: nextCode(secret) })).code, 'RATE_LIMITED')
})
test('a manager can add an authenticator after confirming the password', async () => {
  const u = await t.user(firm, 'manager'), c = await t.signIn(u), other = await t.signIn(u)
  assert.equal((await c.post('/auth/mfa/setup', { password: 'wrong wrong wrong' })).code, 'VALIDATION')
  const { secret } = await c.post('/auth/mfa/setup', { password: PASSWORD })
  assert.equal((await c.post('/auth/mfa/enable', { code: totp(secret) })).status, 200)
  assert.equal((await other.get('/auth/me')).code, 'UNAUTHENTICATED')
  assert.equal((await t.client().login(u.email)).stage, 'mfa')
})
test('wrong password, unknown email and inactive account look the same', async () => {
  const u = await t.user(firm, 'manager'), off = await t.user(firm, 'manager')
  await t.db.query('UPDATE users SET active = false WHERE id = $1', [off.id])
  const replies = [await t.client().login(u.email, 'wrong wrong wrong'), await t.client().login('nobody@test.demo'), await t.client().login(off.email)]
  for (const r of replies) { assert.equal(r.status, 401); assert.deepEqual(r.error, replies[0].error) }
})
test('parallel guesses lock the email after five, known or not', async () => {
  const u = await t.user(firm, 'manager')
  for (const email of [u.email, 'ghost@test.demo']) {
    const codes = (await Promise.all(Array.from({ length: 8 }, () => t.client().login(email, 'wrong wrong wrong')))).map((r) => r.code)
    assert.equal(codes.filter((x) => x === 'UNAUTHENTICATED').length, 5)
    assert.equal(codes.filter((x) => x === 'RATE_LIMITED').length, 3)
  }
  const locked = await t.client().login(u.email)
  assert.equal(locked.status, 429)
  assert.ok(Number(locked.headers.get('retry-after')) > 0)
  await t.db.query("UPDATE auth_throttle SET reset_at = now() - interval '1 second'")
  assert.equal((await t.client().login(u.email)).status, 200)
})
test('sessions end when idle or too old', async () => {
  for (const sql of ["last_seen_at = now() - interval '31 minutes'", "expires_at = now() - interval '1 second'"]) {
    const u = await t.user(firm, 'manager'), c = await t.signIn(u)
    await t.db.query(`UPDATE sessions SET ${sql} WHERE user_id = $1`, [u.id])
    assert.equal((await c.get('/auth/me')).code, 'UNAUTHENTICATED')
  }
})
test('changing the password signs out other devices', async () => {
  const u = await t.user(firm, 'manager'), c = await t.signIn(u), other = await t.signIn(u)
  assert.equal((await c.post('/auth/change-password', { password: 'wrong wrong wrong', newPassword: NEW })).code, 'VALIDATION')
  for (const newPassword of ['short', 'aaaaaaaaaaaaaaaa', PASSWORD, 12345678901234]) assert.equal((await c.post('/auth/change-password', { password: PASSWORD, newPassword })).code, 'VALIDATION')
  assert.equal((await c.post('/auth/change-password', { password: PASSWORD, newPassword: NEW })).status, 200)
  assert.equal((await c.get('/auth/me')).status, 200)
  assert.equal((await other.get('/auth/me')).status, 401)
  assert.equal((await t.client().login(u.email)).status, 401)
  const again = t.client()
  assert.equal((await again.login(u.email, NEW)).status, 200)
  await again.post('/auth/logout-all')
  assert.equal((await c.get('/auth/me')).status, 401)
})
test('other websites and odd requests are refused', async () => {
  const u = await t.user(firm, 'manager'), c = await t.signIn(u)
  const bad = await c.call('GET', '/api/v1/auth/me', undefined, { origin: 'https://evil.example' })
  assert.equal(bad.status, 403)
  assert.equal(bad.headers.get('access-control-allow-origin'), null)
  const good = await c.call('OPTIONS', '/api/v1/auth/login', undefined, { origin: 'http://localhost:5173' })
  assert.equal(good.status, 204)
  assert.equal(good.headers.get('access-control-allow-credentials'), 'true')
  assert.equal((await c.post('/auth/login', [])).code, 'VALIDATION')
  assert.equal((await c.post('/auth/login', { email: { a: 1 }, password: ['x'] })).code, 'VALIDATION')
  assert.equal((await c.post('/auth/login', { email: 'x'.repeat(30000) })).status, 413)
  assert.equal((await c.get('/nothing')).status, 404)
  assert.equal((await fetch(`${t.root}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })).status, 400)
})
