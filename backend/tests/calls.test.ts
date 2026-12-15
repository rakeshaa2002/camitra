// Calls between computers: the server passes each call's setup messages only between the people in it.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.ts'
import { browser } from './browser.ts'
import { createDemoFirm } from '../src/demo.ts'
import { iceServers } from '../src/routes/calls.ts'

let t
const PW = 'Sample-pass-2026'
before(async () => { process.env.CALL_WAIT_MS = '1500'; t = await start(); await createDemoFirm(t.prisma, { password: PW }) })
after(() => t.stop())
const open = async (email) => { const c = t.client(); assert.equal((await c.login(email, PW)).stage, 'active'); const b = browser(c); await b.sync(); return b }
const me = (b, email) => b.db.users.find((u) => u.email === email).id

test('two people in a direct message call reach each other, and nobody else can listen', async () => {
  const rajiv = await open('rajiv@iyermenon.demo'), arun = await open('arun@iyermenon.demo'), anitha = await open('anitha@iyermenon.demo')
  const [r, a] = [me(rajiv, 'rajiv@iyermenon.demo'), me(arun, 'arun@iyermenon.demo')]
  assert.equal(await rajiv.run('practice', 'openDm', [a]), null)
  const dm = rajiv.db.chat.channels.find((c) => c.kind === 'dm' && c.members.includes(a)).id
  assert.equal(await rajiv.run('practice', 'startCall', [dm, 'video']), null)
  const call = rajiv.db.calls.find((c) => c.channelId === dm && !c.endedAt).id
  await arun.sync(); assert.equal(await arun.run('practice', 'joinCall', [call]), null)

  const start = await arun.client.get(`/calls/${call}/wait?tab=arun-tab`)
  assert.equal(start.messages.length, 0)
  const send = (b, body) => b.client.post(`/calls/${call}/send`, { tab: 'rajiv-tab', ...body })
  assert.ok((await send(rajiv, { type: 'join', data: { mic: true, cam: true } })).seq > 0)
  assert.ok((await send(rajiv, { to: a, type: 'offer', data: { type: 'offer', sdp: 'v=0' } })).seq > 0)
  const got = await arun.client.get(`/calls/${call}/wait?tab=arun-tab&after=${start.seq}`)
  assert.deepEqual(got.messages.map((m) => [m.from, m.type, m.to]), [[r, 'join', null], [r, 'offer', a]])

  // a message for someone else, and the sender's own tab, are not delivered
  await rajiv.client.post(`/calls/${call}/send`, { tab: 'arun-tab', to: r, type: 'answer', data: { type: 'answer', sdp: 'v=0' } })
  const none = await arun.client.get(`/calls/${call}/wait?tab=arun-tab&after=${got.seq}`)
  assert.equal(none.messages.length, 0)
  // Rajiv's own message from his other tab reaches this tab (that is how a call moves between tabs)
  const own = await rajiv.client.get(`/calls/${call}/wait?tab=rajiv-tab&after=${got.seq}`)
  assert.deepEqual(own.messages.map((m) => [m.from, m.type, m.tab]), [[r, 'answer', 'arun-tab']])
  // the answer arrives while Rajiv is waiting
  const waiting = rajiv.client.get(`/calls/${call}/wait?tab=rajiv-tab&after=${own.seq}`)
  await new Promise((ok) => setTimeout(ok, 200))
  await arun.client.post(`/calls/${call}/send`, { tab: 'arun-tab', to: r, type: 'answer', data: { type: 'answer', sdp: 'v=0' } })
  assert.deepEqual((await waiting).messages.map((m) => [m.from, m.type]), [[a, 'answer']])

  // someone outside the call, a bad message and an ended call get nothing
  assert.equal((await anitha.client.get(`/calls/${call}/wait?tab=x-tab`)).status, 404)
  assert.equal((await anitha.client.post(`/calls/${call}/send`, { tab: 'x-tab', type: 'join' })).status, 404)
  assert.equal((await send(rajiv, { type: 'shout' })).status, 422)
  assert.equal((await send(rajiv, { type: 'ice', data: 'x'.repeat(20000) })).status, 422)
  assert.equal(await rajiv.run('practice', 'leaveCall', [call]), null)
  assert.equal(await arun.run('practice', 'leaveCall', [call]), null)
  assert.equal((await send(rajiv, { type: 'leave' })).status, 404)
  assert.equal((await t.client().get(`/calls/${call}/wait?tab=x-tab`)).status, 401)
})
test('the browser learns which servers help it connect', async () => {
  const rajiv = await open('rajiv@iyermenon.demo')
  assert.match(JSON.stringify((await rajiv.client.get('/calls/ice')).iceServers), /stun:/)
  assert.deepEqual(iceServers({ TURN_URLS: 'turn:a.example:3478, turns:a.example:5349', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'p' })[1], { urls: ['turn:a.example:3478', 'turns:a.example:5349'], username: 'u', credential: 'p' })
})
