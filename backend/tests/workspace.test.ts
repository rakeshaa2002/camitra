// Each firm's work on the server: saved, shared, kept apart, and only what a person may see sent to their browser.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSeed } from '../../frontend/src/data/seed/index.ts'
import { ROLES } from '../../frontend/src/domain/rbac.ts'
import { getPart, partNames } from '../../frontend/src/store/parts.ts'
import { withSeed } from '../../frontend/src/lib/rng.ts'
import { Space } from '../src/workspace/space.ts'
import { RULES, dataOf, viewFor } from '../src/workspace/view.ts'
import { PASSWORD, start } from './helpers.ts'
import { browser, seedOf } from './browser.ts'
import { catchMail } from '../src/mail.ts'

let t, firm, partner, ca, senior
before(async () => {
  t = await start()
  firm = await t.firm('First & Co')
  partner = await t.user(firm, 'partner'); ca = await t.user(firm, 'ca'); senior = await t.user(firm, 'senior', ca.id)
})
after(() => t.stop())
const open = async (user) => { const b = browser(await t.signIn(user)); await b.sync(); return b }
const pdf = Buffer.from('%PDF-1.4 test')
const upload = (b, name, body, query = '') => fetch(`${t.root}/api/v1/files?name=${encodeURIComponent(name)}${query}`, { method: 'POST', headers: { cookie: b.client.cookie }, body }).then(async (r) => ({ status: r.status, ...await r.json() as any }))
const download = (b, id) => fetch(`${t.root}/api/v1/files/${id}`, { headers: { cookie: b.client.cookie } })

test('a new firm starts empty and its work is shared between people and kept', async () => {
  const a = await open(partner); const b = await open(partner)
  assert.equal(a.db.firm.name, 'First & Co')
  assert.deepEqual([a.db.entities, a.db.tasks, a.db.leads], [[], [], []])
  assert.equal(a.db.users.length, 3)
  const seed = seedOf()
  assert.equal(await a.run('clients', 'create', [{ legalName: 'Kaveri Traders', type: 'Proprietorship', stateCode: '29', gstin: '', employees: true }, { services: ['gst_monthly', 'tds'] }], seed), null)
  const id = a.db.entities[0].id
  assert.ok(id.startsWith(`e_${seed}`), 'the id the browser already shows')
  await b.sync()
  assert.equal(b.db.entities[0].legalName, 'Kaveri Traders')
  assert.equal(b.db.engagements.length, 2)
  assert.match(b.db.audit[0].ip, /127\.0\.0\.1/)
  // what memory has is what the database has: another server, starting fresh, sends the same
  const { createSpaces } = await import('../src/workspace/spaces.ts')
  const other = JSON.parse(await createSpaces({ db: t.prisma }).changes(partner, { tab: 'another-server', seq: 0 }))
  const again: any = {}
  for (const [name, p] of Object.entries<any>(other.parts)) again[name] = p.kind === 'value' ? p.v : p.set.map((r) => r[2])
  assert.deepEqual(again.tasks, b.db.tasks); assert.deepEqual(again.audit, b.db.audit); assert.deepEqual(again['books.accounts'], b.db.books.accounts)
})

test('a change is sent once even when its answer was lost, and refused changes leave nothing behind', async () => {
  const a = await open(partner)
  const op = { group: 'clients', method: 'create', seed: seedOf(), args: [{ legalName: 'Once Only', type: 'LLP' }] }
  assert.deepEqual(await a.send([op]), [null])
  assert.deepEqual(await a.send([op]), [null])
  assert.equal(a.db.entities.filter((e) => e.legalName === 'Once Only').length, 1)
  const before = JSON.stringify(a.db)
  const s = await open(senior)
  assert.equal((await s.run('clients', 'create', [{ legalName: 'Not mine', type: 'LLP' }])).code, 'FORBIDDEN')
  assert.equal((await a.run('clients', 'create', [{ legalName: '' }])).code, 'VALIDATION')
  assert.equal((await a.run('clients', 'create', [null])).code, 'INTERNAL')
  await a.sync()
  assert.ok(JSON.stringify(a.db) === before)
})

test('only real methods of the app can be called, as yourself', async () => {
  const a = await open(partner)
  for (const [g, m] of [['session', 'login'], ['session', 'syncStaff'], ['ctx', 'tx'], ['accounting', '_step'], ['portal', 'message'], ['admin', 'updateRole'], ['admin', 'addUser'], ['constructor', 'assign'], ['leads', 'constructor'], ['leads', 'createPublic'], ['practice', 'runScheduled']]) {
    assert.ok(['FORBIDDEN', 'VALIDATION'].includes((await a.run(g, m, [{}])).code), `${g}.${m}`)
  }
  const bad = (args) => a.send([{ group: 'admin', method: 'updateSetting', seed: seedOf(), args }])
  assert.equal((await bad(['__proto__', 1]))[0].code, 'VALIDATION')
  assert.equal((await bad(['__proto__.polluted', 1]))[0].code, 'VALIDATION')
  assert.equal((await bad(['x', JSON.parse('{"__proto__":{"a":1}}')]))[0].code, 'VALIDATION')
  assert.equal(({} as any).polluted, undefined)
  assert.equal((await a.send([{ group: 'leads', method: 'create', seed: 'short', args: [] }]))[0].code, 'VALIDATION')
  assert.equal((await t.client().post('/workspace/sync', { tab: 'nobody-here', seq: 0 })).status, 401)
})

test('firms never see each other’s work or files', async () => {
  const other = await t.firm('Second & Co'); const boss = await t.user(other, 'partner')
  const a = await open(partner); const b = await open(boss)
  assert.equal(b.db.entities.length, 0)
  assert.equal(b.db.users.length, 1)
  const { file } = await upload(a, 'a.pdf', pdf)
  const e = a.db.entities[0]
  assert.equal(await a.run('docs', 'upload', [{ entityId: e.id, file: { name: 'a.pdf', size: file.size, sha256: file.sha256, id: file.id }, title: 'Return copy' }]), null)
  assert.equal((await b.run('clients', 'update', [e.id, { tradeName: 'Taken' }])).code, 'NOT_FOUND')
  assert.equal((await download(b, file.id)).status, 404)
})

test('files: checked by content, opened only by people who can see the record', async () => {
  const a = await open(partner); const s = await open(await t.user(firm, 'hr'))
  assert.equal((await upload(a, 'page.pdf', '<html><script>')).error.code, 'VALIDATION')
  assert.equal((await upload(a, 'tool.exe', 'MZ')).error.code, 'VALIDATION')
  assert.equal((await upload(a, 'x.pdf', '%PDF- X5O EICAR-STANDARD-ANTIVIRUS-TEST-FILE')).error.code, 'VALIDATION')
  const doc = a.db.documents.find((d) => d.title === 'Return copy'); const id = doc.versions[0].fileId
  assert.ok(id)
  assert.equal((await download(a, id)).status, 404, 'not before the check is done')
  assert.equal(await a.run('docs', 'finishScan', [doc.id, 1]), null)
  const res = await download(a, id)
  assert.equal(res.headers.get('content-type'), 'application/pdf')
  assert.equal(await res.text(), String(pdf))
  assert.equal((await download(s, id)).status, 404, 'not their client')
  assert.equal((await s.run('docs', 'finishScan', [doc.id, 1])).code, 'FORBIDDEN')
  await a.client.post(`/files/${id}/remove`)
  assert.equal((await download(a, id)).status, 200, 'a file in use stays')
  // a bill attached to a voucher: for people who can see those books
  const bill = (await upload(a, 'bill.pdf', pdf)).file; const eid = a.db.firmEntity.id; const [x, y] = a.db.books.accounts.filter((k) => k.entityId === eid)
  assert.equal((await download(a, bill.id)).status, 404, 'not used yet')
  assert.equal(await a.run('accounting', 'createVoucher', [eid, 'journal', { date: new Date().toLocaleDateString('en-CA'), narration: 'Bill', attachments: [{ id: bill.id, name: bill.name }], lines: [{ accountId: x.id, dr: 100 }, { accountId: y.id, cr: 100 }] }, { action: 'draft' }]), null)
  assert.equal((await download(a, bill.id)).status, 200)
  assert.equal((await download(s, bill.id)).status, 404)
  const loose = (await upload(a, 'loose.pdf', pdf)).file.id
  await a.client.post(`/files/${loose}/remove`)
  assert.equal((await t.db.query('SELECT 1 FROM files WHERE id = $1', [loose])).rowCount, 0)
})

test('adding a person makes the account and the staff record together, or neither', async () => {
  const a = await open(partner)
  const person = { name: 'New Person', email: 'new.person@test.demo', role: 'article' }
  const op = (extra = {}) => ({ group: 'admin', method: 'addUser', seed: seedOf(), args: [{ ...person, ...extra }] })
  assert.equal((await a.client.post('/users', { ...person, ops: [op({ branchId: 'nowhere' })] })).code, 'VALIDATION')
  assert.equal((await t.db.query('SELECT 1 FROM users WHERE email = $1', [person.email])).rowCount, 0)
  const made = await a.client.post('/users', { ...person, ops: [op()] })
  assert.equal(made.status, 201)
  await a.sync()
  const u = a.db.users.filter((x) => x.email === person.email)
  assert.equal(u.length, 1); assert.equal(u[0].serverId, made.user.id)
  await a.client.patch(`/users/${made.user.id}`, { role: 'senior' })
  await a.sync()
  assert.equal(a.db.users.find((x) => x.email === person.email).role, 'senior')
})

test('a client signs in to their own client record and can do only a client’s things', async () => {
  const a = await open(partner)
  const e = a.db.entities.find((x) => x.legalName === 'Kaveri Traders')
  const made = await a.client.post('/clients', { name: e.legalName, stateCode: '29', contactName: 'Kaveri R', email: 'kaveri@test.demo', entityId: e.id })
  const c = t.client(); await c.post('/auth/accept-invite', { token: made.inviteToken, password: PASSWORD }); await c.login('kaveri@test.demo')
  const k = browser(c); await k.sync()
  assert.deepEqual(k.db.entities.map((x) => x.id), [e.id])
  assert.deepEqual(k.db.audit, []); assert.deepEqual(k.db.leads, [])
  assert.equal(await k.run('portal', 'message', ['Hello from the client']), null)
  assert.equal(await k.run('practice', 'raiseQuery', [e.id, { subject: 'When is GST due?', category: 'GST' }]), null)
  for (const [g, m, args] of [['clients', 'create', [{ legalName: 'x' }]], ['billing', 'recordPayment', ['x', { amount: 1 }]], ['practice', 'postChat', ['ch_general', 'hi']], ['docs', 'runNudges', []], ['tax', 'addNotice', [{}]]]) assert.equal((await k.run(g, m, args)).code, 'FORBIDDEN', `${g}.${m}`)
  await a.sync()
  assert.ok(a.db.communications.some((m) => m.body === 'Hello from the client'))
})

test('a new client and its portal sign-in are saved together, and the client is emailed the link', async () => {
  const a = await open(partner); const mails = []; catchMail(mails)
  try {
    const seed = seedOf(); const f = { legalName: 'Godavari Foods', type: 'Proprietorship', stateCode: '29', contactName: 'Ravi G', email: 'ravi@test.demo' }
    const op = { group: 'clients', method: 'create', seed, args: [f, { services: ['itr'] }] }
    const local = withSeed(seed, () => demo().api.clients.create('u_rajiv', f, { services: ['itr'] })) // only for its id: the same seed gives the same one
    assert.equal((await a.client.post('/clients', { name: f.legalName, stateCode: '29', contactName: 'Ravi G', email: 'kaveri@test.demo', ops: [op] })).code, 'DUPLICATE')
    await a.sync(); assert.ok(!a.db.entities.some((e) => e.legalName === f.legalName), 'refused: no client either')
    assert.equal((await a.client.post('/clients', { name: f.legalName, stateCode: '29', contactName: 'Ravi G', email: f.email, ops: [{ ...op, method: 'remove' }] })).code, 'VALIDATION')
    const made = await a.client.post('/clients', { name: f.legalName, stateCode: '29', contactName: 'Ravi G', email: f.email, entityId: local.entityId, ops: [op] })
    assert.equal(made.emailed, true)
    await a.sync()
    const e = a.db.entities.filter((x) => x.legalName === f.legalName)
    assert.equal(e.length, 1); assert.equal(e[0].id, local.entityId); assert.equal(e[0].serverId, made.client.id)
    assert.equal(mails.length, 1); assert.equal(mails[0].to, f.email); assert.ok(mails[0].text.includes(made.inviteToken) && mails[0].text.includes('First & Co'))
  } finally { catchMail(null) }
})

test('people who leave or change role lose what they could see', async () => {
  const x = await t.user(firm, 'ca'); const b = await open(x)
  assert.ok(Array.isArray(b.db.leads))
  await t.db.query("UPDATE users SET role = 'article' WHERE id = $1", [x.id])
  await b.sync()
  assert.equal(b.db.users.find((u) => u.serverId === x.id).role, 'article')
  assert.equal((await b.run('leads', 'create', [{ name: 'A' }])).code, 'FORBIDDEN')
  await t.db.query('UPDATE users SET active = false WHERE id = $1', [x.id])
  assert.equal((await b.client.post('/workspace/sync', { tab: 'tab-after-exit', seq: 0 })).status, 401)
})

// ── with the demo firm's data, in memory only ──
const demo = () => { const s = new Space([]); s.attempt(() => s.fill(buildSeed())); s.take(); return s }

test('every part of the data has a rule about who may have it', () => {
  const hidden = ['idempotency', 'rateLimits', 'otps']
  for (const name of [...partNames(buildSeed()), 'calls', 'chatReads', 'books.allocs', 'books.commissionRuns']) assert.ok(RULES.staff[name] || hidden.includes(name), name)
})

test('each role gets its own clients, its own pay and nothing of other people’s', () => {
  const s = demo()
  for (const user of s.state.users.filter((u) => u.role !== 'support')) {
    const v = dataOf(viewFor(s, user)); const all = JSON.stringify(v)
    const can = (p) => ROLES[user.role].perms.includes(p); const who = `${user.role} ${user.id}`
    assert.ok(v.notifications.every((n) => n.userId === user.id), who)
    assert.deepEqual([v.idempotency, v.rateLimits], [{}, {}], who)
    if (!can('payroll.view') && !can('people.manage')) assert.ok(Object.keys(v.salaries).every((id) => id === user.id) && v.payrollRuns.every((r) => r.lines.every((l) => l.userId === user.id)), who)
    if (!can('accounting.view') && user.role !== 'client') assert.equal(v.books.journals.length, 0, who)
    if (!can('accounting.firm_books')) assert.ok(!v.books.journals.some((j) => j.entityId === s.state.firm.entityId), who)
    if (!can('vault.view')) for (const e of s.state.entities) for (const x of e.vault || []) assert.ok(!all.includes(x.secret), who)
    if (user.role !== 'client') continue
    assert.deepEqual(v.entities.map((e) => e.id), [user.entityId])
    for (const e of s.state.entities) if (e.id !== user.entityId) assert.ok(!all.includes(`"${e.id}"`), `${who} has something of ${e.id}`)
    for (const k of ['leads', 'audit', 'timesheets', 'attendance', 'hrProfiles', 'clientNotes', 'agreements', 'auditFiles', 'itrRecords', 'employees', 'msgTemplates']) assert.equal(Object.keys(v[k] || {}).length, 0, `${who} ${k}`)
    assert.ok(v.users.every((u) => u.id === user.id || !('email' in u || 'costRate' in u || 'phone' in u)), who)
    assert.ok(v.tasks.every((x) => !x.comments.length && !x.events.length) && v.queries.every((q) => q.replies.every((r) => !r.internal)), who)
  }
})

test('rows are saved one by one, in order, and a failed change is undone exactly', () => {
  const s = demo(); const text = () => partNames(s.state).sort().map((n) => `${n} ${JSON.stringify(getPart(s.state, n))}`).join(' | '); const was = text()
  const ids = () => s.state.tasks.map((x) => x.id)
  assert.throws(() => s.attempt(() => { s.store.transact((d) => { d.tasks.reverse(); d.tasks[0].title = 'x'; d.calls = [{ id: 'c1' }]; delete d.leads; d.chatReads = { a: 1 } }); throw new Error('no') }), /no/)
  assert.ok(text() === was)
  assert.equal(s.take().length, 0)
  s.attempt(() => s.store.transact((d) => { d.tasks.unshift({ id: 'first' }); d.tasks.splice(3, 0, { id: 'third' }); d.tasks.push({ id: 'last' }); d.tasks[2].title = 'changed' }))
  const rows = s.take()
  assert.deepEqual(rows.map((r) => r.id).sort(), ['first', 'last', 'third', ids()[2]].sort())
  for (let i = 0; i < 80; i++) s.attempt(() => s.store.transact((d) => d.tasks.splice(1, 0, { id: `mid${i}` }))) // no number left between two rows
  const pos = [...s.parts.get('tasks').rows.values()].map((r) => r.pos)
  assert.ok(pos.every((p, i) => !i || p > pos[i - 1]))
  const stored = [...s.parts].flatMap(([part, p]) => (p.kind === 'value' ? [{ part, id: '', pos: 0, text: `{"v":${p.text}}` }] : [{ part, id: '', pos: 0, text: '{}' }, ...[...p.rows].map(([id, r]) => ({ part, id, ...r }))]))
  const copy = new Space(stored)
  for (const name of partNames(s.state)) assert.ok(JSON.stringify(getPart(copy.state, name)) === JSON.stringify(getPart(s.state, name)), name)
  assert.throws(() => s.attempt(() => s.store.transact((d) => d.tasks.push({ id: 'first' }))), /same id/)
})

test('the same seed gives the same ids, whatever else is created', () => {
  const s = demo(); const b = demo()
  const make = (x, seed) => withSeed(seed, () => x.api.leads.create('u_rajiv', { name: 'Asha', phone: '9876543210', service: 'itr', consent: true }))
  assert.equal(make(s, 'a'.repeat(16)), make(b, 'a'.repeat(16)))
})
