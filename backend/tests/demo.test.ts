// The demo company: a separate firm with the sample data, where each sample person signs in and work goes through.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.ts'
import { browser } from './browser.ts'
import { createDemoFirm, refreshDemoFirm } from '../src/demo.ts'

let t, made
const PW = 'Sample-pass-2026'
before(async () => { t = await start(); made = await createDemoFirm(t.prisma, { password: PW }) })
after(() => t.stop())
const open = async (email) => { const c = t.client(); const r = await c.login(email, PW); assert.equal(r.stage, 'active', `${email}: ${r.error?.message}`); const b = browser(c); await b.sync(); return b }
const ok = async (b, group, method, ...args) => { const r = await b.run(group, method, args); assert.equal(r, null, `${method}: ${r?.message}`) }

test('every sample person signs in to the demo company and sees its sample work', async () => {
  assert.equal(made.logins.length, 16)
  const partner = await open('rajiv@iyermenon.demo')
  assert.equal(partner.db.firm.name, 'Iyer & Menon Associates (Demo)')
  assert.ok(partner.db.entities.length > 10 && partner.db.tasks.length > 10 && partner.db.vouchers?.length !== 0)
  assert.ok(partner.db.users.filter((u) => u.serverId).length >= 16, 'the sample people are linked to their accounts')
  const article = await open('meera@iyermenon.demo')
  assert.ok(article.db.entities.length < partner.db.entities.length, 'an article sees only their clients')
  const client = await open('vinod@sharmatraders.demo')
  assert.deepEqual(client.db.entities.map((e) => e.legalName), ['Sharma Traders'])
  assert.equal((await t.client().login('rajiv@iyermenon.demo', 'wrong-password-1')).status, 401)
  await assert.rejects(createDemoFirm(t.prisma, { password: PW }), /already/)
})

test('in the demo company a junior’s task goes up the review line to the partner', async () => {
  const people = {}
  for (const p of made.logins.filter((x) => x.role !== 'Client')) people[p.email] = await open(p.email)
  const me = (b) => b.db.users.find((u) => u.serverId && u.email === Object.keys(people).find((k) => people[k] === b)).id
  const junior = people['meera@iyermenon.demo'], mine = me(junior)
  const task = junior.db.tasks.find((x) => x.assigneeId === mine && ['not_started', 'in_progress'].includes(x.status))
  assert.ok(task, 'the junior has open work')
  if (task.status === 'not_started') await ok(junior, 'work', 'transition', task.id, 'start')
  for (const c of task.checklist.filter((c) => !c.done)) await ok(junior, 'work', 'toggleChecklist', task.id, c.id)
  await ok(junior, 'work', 'transition', task.id, 'submit')
  for (let i = 0; i < 5; i++) {
    await junior.sync()
    const now = junior.db.tasks.find((x) => x.id === task.id)
    if (now.status === 'approved') break
    assert.equal(now.status, 'ready_for_review')
    const reviewerId = now.reviewers[now.chain[now.level]]
    const who = Object.values(people).find((b) => me(b) === reviewerId)
    assert.ok(who, `a reviewer for ${now.chain[now.level]}`)
    await (who as any).sync(); await ok(who, 'work', 'transition', task.id, 'approve')
  }
  await junior.sync(); assert.equal(junior.db.tasks.find((x) => x.id === task.id).status, 'approved')
})

test('--refresh fills the demo company again with today’s sample data and keeps every sign-in', async () => {
  const users = await t.prisma.user.findMany({ where: { tenant_id: made.tenantId }, select: { id: true, email: true, password_hash: true }, orderBy: { email: 'asc' } })
  const rev = (await t.prisma.workspace.findUnique({ where: { tenant_id: made.tenantId } })).rev
  await t.prisma.record.create({ data: { tenant_id: made.tenantId, part: 'knowledge', id: 'k_marker', pos: 1e9, data: { id: 'k_marker', title: 'Old work' } } })
  await assert.rejects(refreshDemoFirm(t.prisma, { name: 'No such company' }), /no company/)
  const again = await refreshDemoFirm(t.prisma)
  assert.equal(again.tenantId, made.tenantId); assert.equal(again.password, null); assert.equal(again.logins.length, made.logins.length)
  assert.deepEqual(await t.prisma.user.findMany({ where: { tenant_id: made.tenantId }, select: { id: true, email: true, password_hash: true }, orderBy: { email: 'asc' } }), users, 'accounts, emails and passwords are unchanged')
  assert.equal(await t.prisma.record.count({ where: { tenant_id: made.tenantId, id: 'k_marker' } }), 0, 'the old work is gone')
  assert.ok((await t.prisma.workspace.findUnique({ where: { tenant_id: made.tenantId } })).rev > rev)
  const partner = await open('rajiv@iyermenon.demo')
  assert.ok(partner.db.tasks.length > 10 && partner.db.books.posBills.length > 0 && !partner.db.knowledge.some((k) => k.id === 'k_marker'))
  assert.ok(partner.db.users.filter((u) => u.serverId).length >= 16, 'the sample people are linked to their accounts again')
  const client = await open('vinod@sharmatraders.demo')
  assert.deepEqual(client.db.entities.map((e) => e.legalName), ['Sharma Traders'])
})
