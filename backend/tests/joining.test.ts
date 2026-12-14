// A new joiner: HR emails the form, they answer without an account, HR verifies, and the staff sign-in is emailed.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, start } from './helpers.ts'
import { browser, seedOf } from './browser.ts'
import { catchMail } from '../src/mail.ts'

let t, firm, hr, admin, senior, mail
const open = async (user) => { const b = browser(await t.signIn(user)); await b.sync(); return b }
before(async () => {
  t = await start(); firm = await t.firm('Rao & Co'); const owner = await t.user(firm, 'partner')
  hr = await open(await t.user(firm, 'hr', owner.id)); admin = await open(await t.user(firm, 'admin', owner.id)); senior = await open(await t.user(firm, 'senior', owner.id))
})
after(() => { catchMail(null); return t.stop() })
beforeEach(() => { catchMail(mail = []); return t.resetLimits() })

const PDF = '%PDF-1.4 test'; const DOCS = ['photo', 'id', 'pan', 'bank', 'qualification']
const answers = (more = {}) => ({ name: 'Asha Rao', dob: '2001-05-04', phone: '98765 43210', qualification: 'B.Com', address: '12 MG Road, Bengaluru', emergencyName: 'Ravi (father)', emergencyPhone: '9876543211', pan: 'abcpr1234k', bankAccount: '123456789012', ifsc: 'hdfc0001234', agree: true, ...more })
const op = (method, ...args) => ({ group: 'hrlife', method, args, seed: seedOf() })
const join = async (token, method = 'GET', path = '', body?: any) => { const r = await fetch(`${t.root}/api/v1/joining/form${path}`, { method, headers: { 'x-join-token': token, ...(typeof body === 'object' ? { 'content-type': 'application/json' } : {}) }, body: typeof body === 'object' ? JSON.stringify(body) : body }); const j: any = await r.json(); return { ...j.form, state: j.form?.status, status: r.status, code: j.error?.code, message: j.error?.message } }
const put = (token, key, name = `${key}.pdf`, body = PDF) => join(token, 'POST', `/files/${key}?name=${name}`, body)
const send = (who, id, o = {}) => who.client.post('/joining/send', { candidateId: id, ops: [op('sendForm', id, o)] })
async function joiner(email) {
  assert.equal(await hr.run('hrlife', 'addCandidate', [{ name: 'Asha R', email, position: 'Audit Associate', joinDate: '2027-01-04' }]), null)
  const { id } = hr.db.candidates[0]; const r = await send(hr, id)
  assert.equal(r.status, 200, r.error?.message); return { id, token: r.joinToken }
}
const cand = async (who, id) => { await who.sync(); return who.db.candidates.find((c) => c.id === id) }

test('from the email to the staff sign-in', async () => {
  const { id, token } = await joiner('asha@home.test')
  assert.equal(mail.length, 1); assert.equal(mail[0].to, 'asha@home.test'); assert.ok(mail[0].text.includes(`#/join?t=${token}`)); assert.match(mail[0].text, /Audit Associate on 4 January 2027/)
  const f = await join(token); assert.deepEqual([f.firm, f.name, f.open, f.state], ['Rao & Co', 'Asha R', true, 'sent'])
  assert.match((await join(token, 'POST', '', answers())).message, /Still to upload/)
  for (const k of DOCS) assert.equal((await put(token, k)).status, 201)
  assert.match((await join(token, 'POST', '', answers({ pan: 'X' }))).message, /PAN/)
  const sent = await join(token, 'POST', '', answers()); assert.deepEqual([sent.status, sent.open, sent.state], [200, false, 'submitted']); assert.deepEqual([sent.details, sent.docs], [{}, {}])
  assert.equal((await put(token, 'id')).status >= 400, true, 'closed once sent')

  let c = await cand(hr, id)
  assert.deepEqual([c.name, c.form.details.pan, c.form.details.ifsc, Object.keys(c.form.docs).length], ['Asha Rao', 'ABCPR1234K', 'HDFC0001234', 5])
  assert.match(hr.db.notifications[0].title, /Joining form received/)
  const file = c.form.docs.id.fileId
  assert.equal((await hr.client.get(`/files/${file}`)).status, 200)
  assert.equal((await cand(admin, id)).form, undefined, 'someone who only manages accounts does not get the papers'); assert.equal((await admin.client.get(`/files/${file}`)).status, 404)
  assert.equal(await cand(senior, id), undefined); assert.equal((await senior.client.get(`/files/${file}`)).status, 404)

  // sent back: a new link, the old one ends, and what was secret is kept but not shown
  const account = { name: 'Asha Rao', email: 'asha@rao.test', role: 'senior', candidateId: id }; const convert = () => [op('convertCandidate', id, { email: 'asha@rao.test', role: 'senior', ctcAnnual: 400000 })]
  assert.match((await hr.client.post('/users', { ...account, ops: convert() })).error.message, /Verify the joining form/); assert.equal(mail.length, 1)
  assert.match((await send(hr, id)).error.message, /what they need to change/)
  const again = await send(hr, id, { note: 'The PAN photo is not clear' }); assert.match(mail[1].text, /PAN photo is not clear/)
  assert.equal((await join(token)).status, 404)
  const f2 = await join(again.joinToken); assert.deepEqual([f2.note, f2.details.pan, f2.kept.includes('pan'), f2.details.address], ['The PAN photo is not clear', undefined, true, '12 MG Road, Bengaluru'])
  const old = c.form.docs.pan.fileId
  assert.equal((await put(again.joinToken, 'pan', 'new.pdf')).status, 201); assert.equal((await t.db.query('SELECT 1 FROM files WHERE id = $1', [old])).rowCount, 0)
  assert.equal((await join(again.joinToken, 'POST', '', answers({ pan: '', bankAccount: '' }))).status, 200)
  await hr.sync(); assert.equal(await hr.run('hrlife', 'verifyForm', [id]), null)

  const made = await hr.client.post('/users', { ...account, ops: convert() })
  assert.deepEqual([made.status, made.emailed, made.sentTo], [201, true, 'asha@home.test'], made.error?.message)
  assert.equal(mail[2].to, 'asha@home.test'); assert.match(mail[2].text, /Email: asha@rao\.test/)
  const password = /Password: (\S+)/.exec(mail[2].text)![1]; assert.ok(!JSON.stringify(made).includes(password) && !made.inviteToken, 'only the joiner gets it'); assert.equal(made.user.invited, true)
  assert.ok(!JSON.stringify((await t.db.query('SELECT * FROM audit_events')).rows).includes(password))
  c = await cand(hr, id); assert.deepEqual([c.stage, c.form.details, c.form.docs], ['joined', {}, {}])
  assert.equal(hr.db.hrProfiles[c.userId].bankAccount, '123456789012'); assert.equal((await join(again.joinToken)).state, 'joined')
  const first = t.client(); assert.equal((await first.login('asha@rao.test', password)).stage, 'active')
  assert.equal((await first.post('/auth/change-password', { password, newPassword: PASSWORD })).status, 200)
  const asha = await open({ email: 'asha@rao.test' }); assert.equal(asha.db.employeeDocs.length, 5)
  assert.equal((await asha.client.get(`/files/${file}`)).status, 200, 'their own papers'); assert.equal((await senior.client.get(`/files/${file}`)).status, 404)
})

test('only HR sends forms, and only a form can be saved with them', async () => {
  const { id, token } = await joiner('b@home.test')
  for (const who of [senior, admin]) assert.equal((await send(who, id)).status, 403)
  assert.equal((await t.client().post('/joining/send', { candidateId: id })).status >= 400, true)
  assert.equal((await hr.client.post('/joining/send', { candidateId: id, ops: [{ group: 'admin', method: 'addUser', args: [id], seed: seedOf() }] })).status, 422)
  assert.equal((await hr.client.post('/joining/send', { candidateId: 'cd_other', ops: [op('sendForm', id)] })).status, 422)
  assert.equal((await hr.run('hrlife', 'sendForm', [id, {}])).code, 'FORBIDDEN', 'not without the email')
  for (const m of ['submitJoinForm', 'saveJoinDoc', 'joinForm']) assert.equal((await hr.run('hrlife', m, [id, {}])).code, 'FORBIDDEN', m)
  assert.equal((await join(token)).status, 200)
})

test('a wrong, ended or closed link opens nothing, and only real papers are taken', async () => {
  const { id, token } = await joiner('c@home.test')
  for (const bad of ['', 'x', token.slice(0, -2) + 'zz']) assert.equal((await join(bad)).status, 404)
  assert.match((await put(token, 'id', 'id.exe')).message, /PDF or a photo/); assert.match((await put(token, 'id', 'id.png')).message, /not a real/); assert.equal((await put(token, 'constructor')).code, 'VALIDATION')
  assert.equal((await t.db.query("SELECT 1 FROM files WHERE name IN ('id.exe', 'id.png', 'constructor.pdf')")).rowCount, 0)
  await hr.sync(); await hr.run('hrlife', 'moveCandidate', [id, 'rejected']); assert.equal((await join(token)).open, false); assert.equal((await put(token, 'id')).status >= 400, true)
  await t.db.query("UPDATE joining_forms SET expires_at = now() - interval '1 minute' WHERE candidate_id = $1", [id]); assert.equal((await join(token)).status, 404)
})
