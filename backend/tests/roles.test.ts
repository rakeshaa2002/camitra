// Each firm sets what its roles may do (Settings → Roles & permissions). One firm's choice never reaches another firm.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { BASE_ROLES } from '../../frontend/src/domain/rbac.ts'
import { start } from './helpers.ts'
import { browser } from './browser.ts'

let t; const a: any = {}; const b: any = {}
const open = async (user) => { const x = browser(await t.signIn(user)); await x.sync(); return Object.assign(x, { user }) }
before(async () => {
  t = await start()
  for (const [f, name] of [[a, 'Alpha & Co'], [b, 'Beta & Co']]) {
    const id = await t.firm(name)
    const owner = await t.user(id, 'partner')
    Object.assign(f, { id, owner: await open(owner), senior: await open(await t.user(id, 'senior', owner.id)), hr: await open(await t.user(id, 'hr', owner.id)) })
  }
})
after(() => t.stop())
const without = (role, ...gone) => BASE_ROLES[role].perms.filter((p) => !gone.includes(p))

test('a firm turns Leads off for its seniors; the other firm’s seniors keep it', async () => {
  for (const f of [a, b]) assert.equal(await f.owner.run('leads', 'create', [{ name: 'Asha', phone: '9876543210', service: 'itr', consent: true }]), null)
  assert.equal(await a.owner.run('admin', 'updateRole', ['senior', { perms: without('senior', 'leads.view') }]), null)
  for (const x of [a.senior, b.senior, a.owner]) await x.sync()
  assert.equal(a.senior.db.leads.length, 0, 'not sent to a senior of Alpha')
  assert.equal(b.senior.db.leads.length, 1, 'Beta is not changed')
  assert.ok(!a.senior.db.roles.senior.perms.includes('leads.view'))
  assert.equal(b.senior.db.roles, undefined)
  assert.ok(a.owner.db.audit.some((e) => e.summary.includes('removed leads.view')))
})

test('only the managing partner changes roles, and only their permissions', async () => {
  assert.equal((await a.hr.run('admin', 'updateRole', ['article', { perms: [] }])).code, 'FORBIDDEN')
  assert.equal((await a.owner.run('admin', 'updateRole', ['article', { label: 'Trainee' }])).code, 'FORBIDDEN')
  assert.equal((await a.owner.run('admin', 'createRole', [{ label: 'GST lead' }])).code, 'FORBIDDEN')
  assert.equal(await a.owner.run('admin', 'updateRole', ['partner', { perms: [] }]), null)
  await a.owner.sync()
  assert.deepEqual([...a.owner.db.roles.partner.perms].sort(), ['audit.view', 'settings.users'], 'a partner always keeps staff and audit')
  assert.equal((await a.owner.client.get('/users')).status, 403, 'the account routes follow the firm too')
  assert.equal(await a.owner.run('admin', 'updateRole', ['partner', { perms: BASE_ROLES.partner.perms }]), null)
  assert.equal((await a.owner.client.get('/users')).status, 200)
})

test('the account routes follow each firm’s roles', async () => {
  assert.equal(await a.owner.run('admin', 'updateRole', ['hr', { perms: without('hr', 'settings.users') }]), null)
  const add = (f, n) => f.hr.client.post('/users', { name: `New ${n}`, email: `new${n}@roles.test`, role: 'article' })
  assert.equal((await add(a, 1)).status, 403)
  assert.equal((await add(b, 2)).status, 201)
  const roles = async (f) => (await f.owner.client.get('/roles')).roles.find((r) => r.key === 'hr').permissions
  assert.ok(!(await roles(a)).includes('settings.users'))
  assert.ok((await roles(b)).includes('settings.users'))
  assert.ok(!(await a.hr.client.get('/auth/me')).user.permissions.includes('settings.users'))
})
