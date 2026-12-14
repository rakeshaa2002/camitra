// JWT access tokens and refresh tokens.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import { start } from './helpers.ts'

let t, firm, user
before(async () => { t = await start(); firm = await t.firm(); user = await t.user(firm, 'manager') })
after(() => t.stop())
const part = (c, name) => c.cookie.split('; ').find((x) => x.startsWith(name + '='))?.slice(name.length + 1)
const me = (c) => c.get('/auth/me')
const only = (...pairs) => { const c = t.client(); c.cookie = pairs.map(([k, v]) => k + '=' + v).join('; '); return c }

test('the access token is a JWT that says who and which session, for 15 minutes', async () => {
  const c = await t.signIn(user); const claims = jwt.verify(part(c, 'caos_access'), t.config.jwtSecret) as jwt.JwtPayload
  assert.equal(claims.sub, user.id); assert.equal(claims.role, 'manager'); assert.equal(claims.firm, firm)
  assert.equal(claims.exp - claims.iat, 15 * 60)
  assert.equal((await me(c)).user.id, user.id)
})

test('forged, changed and expired tokens are refused', async () => {
  const c = await t.signIn(user); const real = part(c, 'caos_access'); const { sid, sub } = jwt.decode(real) as jwt.JwtPayload
  const rules = { issuer: 'ca-firm-os', audience: 'ca-firm-app', subject: sub }
  const other = await t.user(firm, 'partner')
  for (const [why, token] of Object.entries({
    'another secret': jwt.sign({ sid }, 'x'.repeat(40), rules), 'no signature': jwt.sign({ sid }, '', { ...rules, algorithm: 'none' }),
    'another kind of signature': jwt.sign({ sid }, t.config.jwtSecret, { ...rules, algorithm: 'HS512' }), 'another audience': jwt.sign({ sid }, t.config.jwtSecret, { ...rules, audience: 'x' }),
    expired: jwt.sign({ sid }, t.config.jwtSecret, { ...rules, expiresIn: -1 }), 'someone else’s session': jwt.sign({ sid }, t.config.jwtSecret, { ...rules, subject: other.id }),
    changed: real.slice(0, -3) + 'abc', rubbish: 'x.y.z',
  })) assert.equal((await me(only(['caos_access', token]))).code, 'UNAUTHENTICATED', why)
  assert.equal((await me(c)).status, 200)
})

test('a refresh token gives a new access token and is replaced', async () => {
  const c = await t.signIn(user); const first = part(c, 'caos_refresh')
  const d = only(['caos_refresh', first])
  assert.equal((await me(d)).code, 'UNAUTHENTICATED', 'a refresh token alone opens nothing')
  assert.equal((await d.post('/auth/refresh')).status, 200)
  assert.notEqual(part(d, 'caos_refresh'), first)
  assert.equal((await me(d)).user.id, user.id)
  // a second tab that asked at the same moment gets in too, without ending the session
  const tab = only(['caos_refresh', first])
  assert.equal((await tab.post('/auth/refresh')).status, 200); assert.equal((await me(tab)).status, 200)
  assert.equal((await only(['caos_refresh', 'made-up']).post('/auth/refresh')).code, 'UNAUTHENTICATED')
})

test('an old refresh token used again later ends the session for everyone', async () => {
  const c = await t.signIn(user); const stolen = part(c, 'caos_refresh')
  await c.post('/auth/refresh'); assert.equal((await me(c)).status, 200)
  await t.db.query("UPDATE sessions SET rotated_at = now() - interval '5 minutes'")
  assert.equal((await only(['caos_refresh', stolen]).post('/auth/refresh')).code, 'UNAUTHENTICATED')
  assert.equal((await me(c)).code, 'UNAUTHENTICATED'); assert.equal((await c.post('/auth/refresh')).code, 'UNAUTHENTICATED')
  assert.equal((await t.db.query("SELECT 1 FROM audit_events WHERE action = 'auth.token_reused'")).rowCount, 1)
})

test('signing out, idle time and switching someone off work at once, whatever the JWT says', async () => {
  const c = await t.signIn(user); const copy = t.client(); copy.cookie = c.cookie
  await c.post('/auth/logout')
  assert.equal(c.cookie, ''); assert.equal((await me(copy)).code, 'UNAUTHENTICATED'); assert.equal((await copy.post('/auth/refresh')).code, 'UNAUTHENTICATED')
  const idle = await t.signIn(user); await t.db.query("UPDATE sessions SET last_seen_at = now() - interval '31 minutes' WHERE user_id = $1", [user.id])
  assert.equal((await idle.post('/auth/refresh')).code, 'UNAUTHENTICATED', 'refreshing does not keep an unattended screen open')
  const off = await t.signIn(user); await t.db.query('UPDATE users SET active = false WHERE id = $1', [user.id])
  assert.equal((await me(off)).code, 'UNAUTHENTICATED')
})
