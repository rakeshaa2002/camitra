// The client onboarding form on the server: emailed with a link, answered without an account, checked by staff, and
// turned into a client whose documents everyone on the file can open.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.ts'
import { browser, seedOf } from './browser.ts'
import { catchMail } from '../src/mail.ts'
import { clientFromForm } from '../../frontend/src/domain/intake.ts'

let t, firm, partner, article, mail
before(async () => { t = await start(); firm = await t.firm('Rao & Associates'); partner = await t.user(firm, 'partner'); article = await t.user(firm, 'article', partner.id) })
after(() => { catchMail(null); return t.stop() })
beforeEach(() => { catchMail(mail = []); return t.resetLimits() })
const open = async (user) => { const b = browser(await t.signIn(user)); await b.sync(); return b }
const send = (b, args) => b.client.post('/intake/send', { ops: [{ group: 'clients', method: 'sendIntake', args: [args], seed: seedOf() }] })
const as = (token, method = 'GET', path = '', body?, type = 'application/json') => fetch(`${t.root}/api/v1/intake/form${path}`, { method, headers: { 'x-form-token': token, 'content-type': type }, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body }).then(async (r) => ({ status: r.status, ...await r.json() as any }))
const pdf = Buffer.from('%PDF-1.4 onboarding test')
const answers = { legalName: 'Meghna Textiles', type: 'Proprietorship', pan: 'BXRPM4521K', address: '7 Lal Bagh Road, Bengaluru 560027', city: 'Bengaluru', stateCode: '29', contactName: 'Meghna Rao', phone: '9845012121', agree: true }

test('a client answers the emailed form, and the client made from it keeps the documents', async () => {
  const p = await open(partner)
  assert.equal((await send(await open(article), { name: 'X', phone: '9845012121', email: 'x@client.test', docs: ['pan'] })).status, 403, 'only people who add clients send forms')
  const sent = await send(p, { name: 'Meghna Rao', phone: '9845012121', email: 'meghna@client.test', type: 'Proprietorship', docs: ['pan'] })
  assert.equal(sent.status, 200, sent.error?.message)
  assert.equal(mail.length, 1); assert.equal(mail[0].to, 'meghna@client.test'); assert.match(mail[0].text, /• PAN card/)
  const token = /client-form\?t=([\w-]+)/.exec(mail[0].text)![1]
  assert.ok(sent.emailed && !JSON.stringify(sent).includes(token), 'the link is only in the email')

  assert.equal((await as('x'.repeat(30))).status, 404)
  const first = await as(token)
  assert.deepEqual([first.form.open, first.form.firm, first.form.asked], [true, 'Rao & Associates', ['pan']])
  assert.equal((await as(token, 'POST', '/files/pan?name=pan.exe', pdf, 'application/octet-stream')).status, 422)
  assert.equal((await as(token, 'POST', '/files/pan?name=pan.pdf', Buffer.from('not a pdf'), 'application/octet-stream')).status, 422)
  const up = await as(token, 'POST', '/files/pan?name=pan.pdf', pdf, 'application/octet-stream')
  assert.equal(up.status, 201, up.error?.message); assert.deepEqual(up.form.files, { pan: 'pan.pdf' })
  assert.equal((await as(token, 'POST', '', { ...answers, pan: 'WRONG' })).status, 422)
  const done = await as(token, 'POST', '', answers)
  assert.equal(done.status, 200, done.error?.message); assert.equal(done.form.status, 'submitted')

  await p.sync()
  const f = p.db.clientForms.find((x) => x.email === 'meghna@client.test')
  assert.equal(f.status, 'submitted')
  const fileId = f.files.pan.fileId
  assert.equal((await fetch(`${t.root}/api/v1/files/${fileId}`, { headers: { cookie: p.client.cookie } })).status, 200, 'staff can open what the client sent')
  const a = await open(article)
  assert.equal(a.db.clientForms.length, 0, 'forms are only for people who add clients')
  assert.notEqual((await fetch(`${t.root}/api/v1/files/${fileId}`, { headers: { cookie: a.client.cookie } })).status, 200)

  const r = await p.run('clients', 'create', [clientFromForm(f), { services: ['itr'], formId: f.id }])
  assert.equal(r, null, r?.message)
  await p.sync()
  const e = p.db.entities.find((x) => x.legalName === 'Meghna Textiles')
  const doc = p.db.documents.find((d) => d.entityId === e.id)
  assert.deepEqual([doc.folder, doc.versions[0].fileId, doc.versions[0].scan], ['Client onboarding', fileId, 'clean'])
  assert.equal(p.db.clientForms.find((x) => x.id === f.id).status, 'approved')
  const after = await as(token)
  assert.equal(after.form.open, false); assert.deepEqual(after.form.details, {})
  assert.equal((await as(token, 'POST', '/files/pan?name=pan.pdf', pdf, 'application/octet-stream')).status, 400)
})

test('asking for a change emails the client a new link, and the old one stops working', async () => {
  const p = await open(partner)
  await send(p, { name: 'Ravi', phone: '9845012121', email: 'ravi@client.test', docs: ['pan'] })
  const old = /client-form\?t=([\w-]+)/.exec(mail[0].text)![1]
  await as(old, 'POST', '/files/pan?name=pan.pdf', pdf, 'application/octet-stream'); await as(old, 'POST', '', { ...answers, legalName: 'Ravi Stores', pan: 'AAKPR1234Q' })
  await p.sync(); const id = p.db.clientForms.find((x) => x.email === 'ravi@client.test').id
  const back = await send(p, { id, note: 'Please upload a clearer PAN card' })
  assert.equal(back.status, 200, back.error?.message)
  assert.match(mail[1].text, /clearer PAN card/); assert.match(mail[1].subject, /Please update/)
  const token = /client-form\?t=([\w-]+)/.exec(mail[1].text)![1]
  assert.equal((await as(old)).status, 404)
  const now = await as(token)
  assert.deepEqual([now.form.open, now.form.note, now.form.details.legalName], [true, 'Please upload a clearer PAN card', 'Ravi Stores'])
  assert.equal((await p.run('clients', 'sendIntake', [{ name: 'Y', phone: '9845012121', email: 'y@client.test', docs: ['pan'] }]))?.code, 'FORBIDDEN', 'a form is sent only together with its email')
})
