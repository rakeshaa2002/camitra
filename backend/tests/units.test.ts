import test from 'node:test'
import assert from 'node:assert/strict'
import { BASE_ROLES } from '../../frontend/src/domain/rbac.ts'
import { ROLES, STAFF_ROLES, can } from '../src/rbac.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { databaseUrl, loadConfig } from '../src/config.ts'
import * as X from '../src/crypto.ts'

test('roles match the React app', () => {
  assert.deepEqual([...STAFF_ROLES].sort(), Object.keys(BASE_ROLES).filter((k) => !['client', 'support'].includes(k)).sort())
  for (const key of [...STAFF_ROLES, 'client']) {
    const r = ROLES[key]
    assert.equal(r.label, BASE_ROLES[key].label)
    assert.equal(r.scope, BASE_ROLES[key].scope)
    assert.deepEqual([...r.perms].sort(), [...BASE_ROLES[key].perms].sort())
  }
})
test('inactive people and unknown roles can do nothing', () => {
  assert.equal(can({ role: 'partner', active: true }, 'settings.users'), true)
  assert.equal(can({ role: 'partner', active: false }, 'settings.users'), false)
  assert.equal(can({ role: 'constructor', active: true }, 'settings.users'), false)
  assert.equal(can(null, 'settings.users'), false)
})
test('authenticator codes match RFC 6238', () => {
  const secret = X.base32(Buffer.from('12345678901234567890'))
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as [number, string][]) assert.equal(X.totp(secret, X.stepAt(seconds * 1000)), code)
  assert.equal(X.matchTotp(secret, X.totp(secret, 99), 0, 100), 99)
  assert.equal(X.matchTotp(secret, X.totp(secret, 98), 0, 100), null)
  assert.equal(X.matchTotp(secret, X.totp(secret, 100), 100, 100), null)
})
test('passwords and encryption', async () => {
  const h = await X.hashPassword('a long password')
  assert.equal(await X.verifyPassword('a long password', h), true)
  assert.equal(await X.verifyPassword('a long passwore', h), false)
  assert.equal(await X.verifyPassword('a long password', null), false)
  const key = Buffer.alloc(32, 1), sealed = X.encrypt('secret', key)
  assert.equal(X.decrypt(sealed, key), 'secret')
  assert.throws(() => X.decrypt(sealed, Buffer.alloc(32, 2)))
})
test('weak settings stop the server', () => {
  assert.throws(() => loadConfig({ DB_PASSWORD: 'x' }), /APP_ENCRYPTION_KEY/)
  assert.throws(() => loadConfig({ DB_PASSWORD: 'x', APP_ENCRYPTION_KEY: 'abcd' }), /64 hex/)
  assert.equal(loadConfig({ DB_PASSWORD: 'x', APP_ENCRYPTION_KEY: 'a'.repeat(64), JWT_SECRET: 'b'.repeat(64) }).cookieSecure, true)
  assert.throws(() => loadConfig({ DB_PASSWORD: 'x', APP_ENCRYPTION_KEY: 'a'.repeat(64) }), /JWT_SECRET/)
})
test('settings on Render: its own keys, address and database', () => {
  const secret = Buffer.alloc(32, 7).toString('base64')
  const on = { APP_ENCRYPTION_KEY: secret, JWT_SECRET: secret, DATABASE_URL: 'postgresql://u:p@dpg-a/ca_firm', RENDER_EXTERNAL_URL: 'https://x.onrender.com', SERVE_APP: 'true' }
  const c = loadConfig(on)
  assert.deepEqual(c.encryptionKey, Buffer.alloc(32, 7))
  assert.deepEqual(c.corsOrigins, ['https://x.onrender.com'])
  assert.match(c.webDir, /frontend[\\/]dist$/)
  assert.equal(c.databaseUrl, on.DATABASE_URL) // inside Render, as given
  const outside = 'postgresql://u:p@dpg-a.singapore-postgres.render.com/ca_firm'
  assert.equal(databaseUrl({ DATABASE_URL: outside }), `${outside}?sslmode=require`)
  assert.equal(databaseUrl({ DATABASE_URL: `${outside}?sslmode=verify-full` }), `${outside}?sslmode=verify-full`)
  assert.equal(loadConfig({ DB_PASSWORD: 'x', APP_ENCRYPTION_KEY: secret, JWT_SECRET: secret }).webDir, '') // off everywhere else
})
test('one server can answer for the website and the API', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'web-')); mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<title>app</title>'); writeFileSync(join(dir, 'assets', 'a-1.js'), '1')
  const config = { ...loadConfig({ DB_PASSWORD: 'x', APP_ENCRYPTION_KEY: 'a'.repeat(64), JWT_SECRET: 'b'.repeat(64) }), webDir: dir, logRequests: false }
  const server = createApp({ db: {} as any, config }).listen(0, '127.0.0.1')
  await new Promise((ok) => server.once('listening', ok))
  const get = (path: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
  try {
    const page = await get('/'), file = await get('/assets/a-1.js'), api = await get('/api/v1/none'), up = await get('/..%2f..%2fpackage.json')
    assert.match(await page.text(), /app/)
    assert.equal(page.headers.get('cache-control'), 'no-cache')
    assert.match(page.headers.get('content-security-policy')!, /frame-ancestors 'none'/)
    assert.match(file.headers.get('cache-control')!, /immutable/)
    assert.equal(api.status, 404)
    assert.match(api.headers.get('content-security-policy')!, /default-src 'none'/)
    assert.ok(up.status >= 400)
  } finally { server.close(); rmSync(dir, { recursive: true }) }
})
