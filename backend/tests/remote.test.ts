// The browser's link to the server (frontend/src/store/remote.ts), talking to the real one.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { bindActor, createApi } from '../../frontend/src/store/api/index.ts'
import { createStore } from '../../frontend/src/store/core.ts'
import { connect } from '../../frontend/src/store/remote.ts'
import { buildNewFirm } from '../../frontend/src/data/newFirm.ts'
import { start } from './helpers.ts'

let t, partner, other
before(async () => { t = await start(); const firm = await t.firm(); partner = await t.user(firm, 'partner'); other = await t.user(firm, 'partner') })
const tabs = []
after(() => { for (const x of tabs) x.link.close(); return t.stop() })

async function tab(user) {
  const client = await t.signIn(user)
  const store: any = createStore({ initial: buildNewFirm({ id: '', name: 'x', stateCode: '' }, 1) } as any); const api = createApi(store)
  const x: any = { store, api, refused: [], down: false, loseAnswer: false, db: () => store.get() }
  x.link = connect({
    store, api, later: { idle: 1e6, hidden: 1e6, offline: 1e6 }, onRefused: ((m) => x.refused.push(m)) as any,
    async post(body) {
      if (x.down) throw Object.assign(new Error('offline'), { code: 'OFFLINE' })
      const r = await client.post('/workspace/sync', body)
      if (x.loseAnswer) { x.loseAnswer = false; throw Object.assign(new Error('offline'), { code: 'OFFLINE' }) }
      if (!r.changes) throw Object.assign(new Error(r.error?.message), { code: r.code })
      return r
    },
  })
  x.as = bindActor(api, await x.link.open())
  tabs.push(x)
  return x
}
const lead = (name) => ({ name, phone: '9876543210', service: 'itr', consent: true })
const names = (x) => x.db().leads.map((l) => l.name).sort()

test('a change shows at once, is saved, and reaches other people with the same id', async () => {
  const a = await tab(partner); const b = await tab(other)
  const id = a.as.leads.create(lead('Asha'))
  assert.deepEqual(names(a), ['Asha'])
  assert.equal(a.link.status().pending, 1)
  await a.link.pull(); await b.link.pull()
  assert.equal(a.link.status().pending, 0)
  assert.equal(b.db().leads[0].id, id)
  assert.deepEqual(a.db().leads, b.db().leads)
})

test('when two people change the same thing, the second is refused and their screen is put right', async () => {
  const a = await tab(partner); const b = await tab(other)
  const id = a.as.leads.create(lead('Bala')); await a.link.pull(); await b.link.pull()
  a.as.leads.remove(id); b.as.leads.addNote(id, 'Call back')
  await a.link.pull(); await b.link.pull()
  assert.equal(b.refused.length, 1)
  assert.ok(!b.db().leads.some((l) => l.id === id))
})

test('without a connection changes wait, and one whose answer was lost is not saved twice', async () => {
  const a = await tab(partner); const b = await tab(other)
  a.down = true
  a.as.leads.create(lead('Chitra'))
  await assert.rejects(a.link.pull()); assert.deepEqual(a.link.status(), { pending: 1, offline: true })
  b.as.leads.create(lead('Dev')); await b.link.pull()
  a.down = false; a.loseAnswer = true
  await assert.rejects(a.link.pull())
  a.as.leads.create(lead('Esha'))
  await a.link.pull(); await b.link.pull()
  assert.deepEqual(a.link.status(), { pending: 0, offline: false })
  assert.deepEqual(names(a), ['Asha', 'Chitra', 'Dev', 'Esha']); assert.deepEqual(names(b), names(a))
})

test('changes made while an answer is on its way stay on screen', async () => {
  const a = await tab(partner)
  a.as.leads.create(lead('Farid'))
  const wait = a.link.pull()
  const id = a.as.leads.create(lead('Gita'))
  a.as.leads.addNote(id, 'Call after 5 pm')
  assert.ok(names(a).includes('Gita'))
  await wait; await a.link.pull()
  assert.ok(names(a).includes('Farid') && names(a).includes('Gita'))
  assert.match(JSON.stringify(a.db().leads.find((l) => l.id === id)), /Call after 5 pm/)
  assert.deepEqual(a.refused, [])
})

test('a method that only reads, or fails here, sends nothing', async () => {
  const a = await tab(partner); const was = JSON.stringify(a.db().leads)
  a.api.people.canManageAssets(a.db().users[0])
  assert.throws(() => a.as.leads.create({ name: '' }))
  assert.equal(a.link.status().pending, 0)
  assert.equal(JSON.stringify(a.db().leads), was)
})
