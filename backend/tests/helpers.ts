// Runs the real app against its own database (ca_firm_test, made by setup), emptied for each test file.
// The normal database is never touched.
import pg from 'pg'
import type { AddressInfo } from 'node:net'
import { createDb, migrate } from '../src/db.ts'
import { loadConfig } from '../src/config.ts'
import { createApp } from '../src/app.ts'
import { hashPassword, totp, stepAt } from '../src/crypto.ts'

// Tests use made-up people, so they must never send real email, even when .env has a mail server. See catchMail() to look at emails.
delete process.env.SMTP_HOST
// Nor call Google's AI service: tests that need the assistant pass a stand-in (start({ ai })).
delete process.env.GEMINI_API_KEY

export const PASSWORD = 'correct horse battery'
export const ORIGIN = 'http://localhost:5173'

export async function start({ ai }: { ai?: Parameters<typeof createApp>[0]['ai'] } = {}) {
  const base = loadConfig()
  const url = new URL(base.databaseUrl)
  url.pathname += '_test'
  const config = { ...base, databaseUrl: url.href, corsOrigins: [ORIGIN], cookieSecure: true, trustProxy: 0, logRequests: false }
  const db = new pg.Pool({ connectionString: config.databaseUrl, max: 3 }) // for the tests' own looks at the tables
  await db.query('DROP SCHEMA IF EXISTS public CASCADE')
  await db.query('CREATE SCHEMA public')
  await migrate(config.databaseUrl)
  const prisma = createDb(config.databaseUrl)
  const server = createApp({ db: prisma, config, ai }).listen(0, '127.0.0.1')
  await new Promise((ok) => server.once('listening', ok))
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hash = await hashPassword(PASSWORD)
  let n = 0

  const t = {
    db, prisma, config, root,
    async firm(name = `Test firm ${++n}`) { return (await db.query('INSERT INTO tenants (name) VALUES ($1) RETURNING id', [name])).rows[0].id },
    async user(tenantId, role, managerId = null, mfaRequired = false) {
      const email = `${role}${++n}@test.demo`
      return (await db.query('INSERT INTO users (tenant_id, email, name, role, manager_id, password_hash, mfa_required) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *', [tenantId, email, `${role} ${n}`, role, managerId, hash, mfaRequired])).rows[0]
    },
    // A browser: keeps its cookies between calls.
    client() {
      const c = {
        cookie: '', setCookie: [] as string[], secret: '', recoveryCodes: [] as string[],
        async call(method: string, path: string, body?: unknown, headers = {}) {
          const res = await fetch(root + path, { method, headers: { 'content-type': 'application/json', cookie: c.cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
          const set = res.headers.getSetCookie()
          if (set.length) {
            c.setCookie = set
            const jar = new Map(c.cookie.split('; ').filter(Boolean).map((x) => [x.split('=')[0], x]))
            for (const x of set.map((s) => s.split(';')[0])) { if (x.endsWith('=')) jar.delete(x.split('=')[0]); else jar.set(x.split('=')[0], x) }
            c.cookie = [...jar.values()].join('; ')
          }
          const raw = await res.text()
          const json = raw.startsWith('{') ? JSON.parse(raw) : {}
          return { status: res.status, headers: res.headers, code: json.error?.code, ...json }
        },
        get: (path) => c.call('GET', `/api/v1${path}`),
        post: (path: string, body: unknown = {}) => c.call('POST', `/api/v1${path}`, body),
        patch: (path, body) => c.call('PATCH', `/api/v1${path}`, body),
        login: (email, password = PASSWORD) => c.post('/auth/login', { email, password }),
      }
      return c
    },
    // Signs someone in fully, setting up the authenticator when the role needs one.
    async signIn(user) {
      const c = t.client()
      const r = await c.login(user.email)
      if (r.stage === 'mfa_setup') {
        c.secret = (await c.post('/auth/mfa/setup')).secret
        c.recoveryCodes = (await c.post('/auth/mfa/enable', { code: totp(c.secret) })).recoveryCodes
      }
      return c
    },
    resetLimits: () => db.query('DELETE FROM auth_throttle'),
    async stop() { await new Promise((ok) => { server.close(ok); server.closeAllConnections() }); await prisma.$disconnect(); await db.end() },
  }
  return t
}
// The next unused code: the server allows one step of clock drift.
export const nextCode = (secret) => totp(secret, stepAt() + 1)
