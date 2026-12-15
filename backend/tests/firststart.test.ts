// The first start on Render, where there is no command line: the admin and the demo company come from the settings, once.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.ts'
import { firstStart } from '../src/firststart.ts'

let t
const said: string[] = []
before(async () => { t = await start(); for (const k of ['log', 'error'] as const) mock.method(console, k, (m: string) => { said.push(m) }) })
after(() => { mock.restoreAll(); return t.stop() })
const count = async () => [await t.prisma.user.count({ where: { role: 'superadmin' } }), await t.prisma.tenant.count()]

test('nothing is made without the settings, and a wrong password is reported without stopping the server', async () => {
  await firstStart(t.prisma, {})
  await firstStart(t.prisma, { ADMIN_EMAIL: 'owner@test.demo', ADMIN_PASSWORD: '' })
  assert.deepEqual([await count(), said], [[0, 0], []])
  await firstStart(t.prisma, { ADMIN_EMAIL: 'owner@test.demo', ADMIN_PASSWORD: 'short', DEMO_PASSWORD: 'short' })
  assert.deepEqual(await count(), [0, 0])
  assert.equal(said.filter((m) => /not made.*at least 12 characters/.test(m)).length, 2)
})
test('the admin and the demo company can sign in at once, and later starts change nothing', async () => {
  const env = { ADMIN_EMAIL: 'Owner@test.demo', ADMIN_PASSWORD: ' Owner-pass-2026 ', DEMO_PASSWORD: 'Sample-pass-2026' }
  await firstStart(t.prisma, env)
  assert.deepEqual(await count(), [1, 1])
  await firstStart(t.prisma, { ...env, ADMIN_EMAIL: 'other@test.demo', ADMIN_PASSWORD: 'Another-pass-2026', DEMO_PASSWORD: 'Another-pass-2026' })
  assert.deepEqual(await count(), [1, 1])
  for (const [email, password] of [['owner@test.demo', 'Owner-pass-2026'], ['rajiv@iyermenon.demo', 'Sample-pass-2026'], ['vinod@sharmatraders.demo', 'Sample-pass-2026']]) assert.equal((await t.client().login(email, password)).stage, 'active', email)
  assert.equal((await t.client().login('other@test.demo', 'Another-pass-2026')).status, 401)
  assert.ok(!said.some((m) => /pass-2026|invite=/.test(m)), 'no password or link in the log')
})
