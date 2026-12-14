// The way work goes through a firm, as each person's browser sees it: manager → junior → senior → manager → partner, and
// a client's papers to the junior who looks after them.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.ts'
import { browser } from './browser.ts'

let t, p: Record<string, any>, firm, client
const open = async (user) => { const b = browser(await t.signIn(user)); await b.sync(); return b }
before(async () => {
  t = await start(); firm = await t.firm('Flow & Co')
  const add = async (role, boss?) => t.user(firm, role, boss?.id)
  const u: Record<string, any> = { owner: await add('partner') }
  u.file = await add('ca', u.owner); u.otherPartner = await add('ca', u.owner); u.manager = await add('manager', u.owner); u.senior = await add('senior', u.manager); u.otherSenior = await add('senior', u.manager)
  u.otherJunior = await add('article', u.otherSenior); u.junior = await add('article', u.senior)
  p = {}; for (const [k, v] of Object.entries(u)) p[k] = Object.assign(await open(v), { user: v })
})
after(() => t.stop())
const me = (b) => b.db.users.find((u) => u.serverId === b.user.id).id
const ok = async (b, group, method, ...args) => { const r = await b.run(group, method, args); assert.equal(r, null, `${method}: ${r?.message}`) }
const told = (b) => b.db.notifications[0]?.title || ''

test('a manager adds many tasks, and each goes up the junior’s own line to the partner of the file', async () => {
  await ok(p.owner, 'clients', 'create', { legalName: 'Kaveri Traders', type: 'Proprietorship', preparerId: me(p.junior), partnerId: me(p.file) }, { services: ['itr'] })
  await ok(p.owner, 'clients', 'create', { legalName: 'Other Stores', type: 'Proprietorship', preparerId: me(p.otherJunior), partnerId: me(p.otherPartner) }, { services: ['itr'] })
  await p.manager.sync(); assert.equal(p.manager.db.entities.length, 2, 'the manager sees every client')
  const [a, b] = ['Kaveri Traders', 'Other Stores'].map((n) => p.manager.db.entities.find((e) => e.legalName === n).id); client = a
  await ok(p.manager, 'work', 'createMany', [{ entityId: a, templateId: 'general', title: 'Bank confirmation', dueDate: '2027-01-10' }, { entityId: b, templateId: 'general', title: 'Stock count', dueDate: '2027-01-10' }])
  for (const b2 of Object.values(p)) await b2.sync()
  assert.deepEqual(['junior', 'senior', 'file', 'otherJunior', 'otherSenior', 'otherPartner'].map((k) => p[k].db.entities.map((e) => e.legalName).join()), ['Kaveri Traders', 'Kaveri Traders', 'Kaveri Traders', 'Other Stores', 'Other Stores', 'Other Stores'])
  assert.match(told(p.junior), /Bank confirmation/)
  const id = p.junior.db.tasks.find((x) => x.title === 'Bank confirmation').id
  await ok(p.junior, 'work', 'transition', id, 'start'); await ok(p.junior, 'work', 'transition', id, 'submit')
  for (const [k, label] of [['senior', 'Senior review'], ['manager', 'Manager review'], ['file', 'Partner approval']]) {
    await p[k].sync(); assert.equal(told(p[k]), `${label}: Bank confirmation`); await ok(p[k], 'work', 'transition', id, 'approve')
  }
  await p.junior.sync(); assert.equal(p.junior.db.tasks.find((x) => x.id === id).status, 'approved')
  assert.equal((await p.otherSenior.run('work', 'comment', [id, 'Hello'])).code, 'FORBIDDEN')
  assert.equal((await p.junior.run('work', 'createMany', [[{ entityId: a, templateId: 'general', title: 'X' }]])).code, 'FORBIDDEN')
})

test('a manager has no pay or settings of the firm', async () => {
  for (const part of ['payrollRuns', 'webhooks', 'backups']) assert.deepEqual(p.manager.db[part] || [], [], part)
  assert.deepEqual(Object.keys(p.manager.db.salaries).filter((id) => id !== me(p.manager)), [])
  assert.equal((await p.manager.client.post('/users', { name: 'X', email: 'x@y.test', role: 'article' })).code, 'FORBIDDEN')
})

test('a client’s document reaches the junior; the senior, manager and partner of the file see it too, others do not', async () => {
  const r = await p.owner.client.post('/clients', { name: 'Kaveri Traders', type: 'Proprietorship', stateCode: '29', entityId: client, contactName: 'Kaveri', email: 'kaveri@client.test' }); assert.ok(r.inviteToken, r.error?.message)
  const c = t.client(); assert.equal((await c.post('/auth/accept-invite', { token: r.inviteToken, password: 'a long enough password' })).status, 200); await c.login('kaveri@client.test', 'a long enough password')
  const b = browser(c); await b.sync()
  await ok(b, 'docs', 'upload', { entityId: client, file: { name: 'bills.pdf', size: 2000, type: 'application/pdf' } })
  const doc = b.db.documents.find((d) => d.title === 'bills.pdf'); await ok(b, 'docs', 'finishScan', doc.id, 1)
  for (const x of Object.values(p)) await x.sync()
  assert.match(told(p.junior), /Kaveri Traders uploaded bills.pdf/)
  const has = (k) => p[k].db.documents.some((d) => d.id === doc.id)
  assert.deepEqual(['junior', 'senior', 'manager', 'file', 'owner'].filter(has), ['junior', 'senior', 'manager', 'file', 'owner']); assert.deepEqual(['otherJunior', 'otherSenior', 'otherPartner'].filter(has), [])
  await ok(b, 'portal', 'message', 'Is this enough?'); await p.junior.sync(); await p.otherJunior.sync()
  assert.match(told(p.junior), /Message from/)
  assert.ok(!p.otherJunior.db.communications.some((m) => m.body === 'Is this enough?'))
})
