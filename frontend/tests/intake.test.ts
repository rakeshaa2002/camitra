// The client onboarding form: sent by email, filled in by the client without an account, checked, and turned into a client
// with its documents filed.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/store/core.ts'
import { createApi, bindActor } from '../src/store/api/index.ts'
import { buildSeed } from '../src/data/seed/index.ts'
import { docStatus } from '../src/domain/documents.ts'
import * as I from '../src/domain/intake.ts'
import { todayIso } from '../src/lib/dates.ts'

const seed = buildSeed(todayIso())
let store, api, as
beforeEach(() => { store = createStore({ initial: structuredClone(seed) }); api = createApi(store); as = (id) => bindActor(api, id) })
const db = () => store.get()
const form = (id) => db().clientForms.find((f) => f.id === id)
const answers = { legalName: 'Meghna Textiles', type: 'Proprietorship', pan: 'BXRPM4521K', address: '7 Lal Bagh Road, Bengaluru 560027', city: 'Bengaluru', stateCode: '29', contactName: 'Meghna Rao', phone: '98450 12121', agree: true }
const file = (name) => ({ name, size: 120000 })

test('a new client fills in the form, the firm asks for a change, and approving it creates the client with its documents', () => {
  assert.throws(() => as('u_rajiv').clients.sendIntake({ name: 'Meghna Rao', email: 'meghna@example.in', docs: ['pan'] }), /Mobile number/)
  const id = as('u_rajiv').clients.sendIntake({ name: 'Meghna Rao', phone: '+91 98450 12121', email: 'Meghna@Example.in', type: 'Proprietorship', docs: ['pan', 'bank'] })
  assert.deepEqual([form(id).status, form(id).email, form(id).phone, form(id).docs], ['sent', 'meghna@example.in', '9845012121', ['pan', 'bank']])
  assert.throws(() => as('u_rajiv').clients.sendIntake({ name: 'Again', phone: '9845012121', email: 'meghna@example.in', docs: ['pan'] }), /already waiting/)
  assert.throws(() => as('u_meera').clients.sendIntake({ name: 'X', phone: '9845012121', email: 'x@y.in', docs: ['pan'] }), /permission|not allowed|cannot/i)

  const view = api.clients.intakeForm(id)
  assert.deepEqual([view.open, view.asked, view.details.contactName, view.details.phone], [true, ['pan', 'bank'], 'Meghna Rao', '9845012121'], 'the name and mobile the firm entered are filled in for the client')
  assert.throws(() => api.clients.saveIntakeDoc(id, 'gst', file('gst.pdf')), /Unknown document/)
  assert.throws(() => api.clients.saveIntakeDoc(id, 'pan', file('pan.exe')), /PDF or a photo/)
  api.clients.saveIntakeDoc(id, 'pan', file('pan.pdf'))
  assert.throws(() => api.clients.submitIntake(id, answers), /Still to upload: Cancelled cheque/)
  api.clients.saveIntakeDoc(id, 'bank', file('cheque.jpg')); api.clients.saveIntakeDoc(id, I.OTHER_DOC, file('rent.pdf'))
  assert.throws(() => api.clients.submitIntake(id, { ...answers, pan: 'BXRPM4521' }), /PAN looks wrong/)
  assert.throws(() => api.clients.submitIntake(id, { ...answers, gstin: '29AAAAA0000A1Z5' }), /GSTIN/)
  assert.throws(() => api.clients.submitIntake(id, { ...answers, agree: false }), /Tick the box/)
  api.clients.submitIntake(id, answers)
  assert.equal(form(id).status, 'submitted'); assert.equal(form(id).details.phone, '9845012121')
  assert.ok(db().notifications.some((n) => n.userId === 'u_rajiv' && /Meghna Textiles/.test(n.title)))
  assert.throws(() => api.clients.submitIntake(id, answers), /already been sent/)
  assert.equal(api.clients.intakeForm(id).open, false)

  assert.throws(() => as('u_rajiv').clients.sendIntake({ id }), /what the client needs to change/)
  as('u_rajiv').clients.sendIntake({ id, note: 'The cheque photo is blurred' })
  assert.deepEqual([form(id).status, api.clients.intakeForm(id).note, api.clients.intakeForm(id).details.pan], ['changes', 'The cheque photo is blurred', 'BXRPM4521K'])
  api.clients.saveIntakeDoc(id, 'bank', file('cheque-clear.jpg')); api.clients.submitIntake(id, answers)

  const f = I.clientFromForm(form(id))
  const before = db().entities.length
  const made = as('u_rajiv').clients.create(f, { services: ['itr'], formId: id })
  assert.equal(db().entities.length, before + 1)
  const e = db().entities.find((x) => x.id === made.entityId)
  assert.deepEqual([e.legalName, e.pan, e.contacts[0].email], ['Meghna Textiles', 'BXRPM4521K', 'meghna@example.in'])
  const docs = db().documents.filter((d) => d.entityId === e.id)
  assert.deepEqual(docs.map((d) => [d.folder, d.title, d.versions[0].fileName]).sort(), [['Client onboarding', 'Any other document', 'rent.pdf'], ['Client onboarding', 'Cancelled cheque or bank statement', 'cheque-clear.jpg'], ['Client onboarding', 'PAN card', 'pan.pdf']])
  assert.ok(docs.every((d) => docStatus(d, null) === 'verified'), 'documents the firm checked are verified')
  assert.equal(docs.find((d) => d.category === 'PAN').sensitivity, 'restricted')
  assert.deepEqual([form(id).status, form(id).entityId], ['approved', e.id])
  assert.throws(() => as('u_rajiv').clients.create({ ...f, pan: 'BXRPM4521L' }, { formId: id }), /not waiting/)
  assert.throws(() => as('u_rajiv').clients.sendIntake({ id }), /closed/)
})

test('a form waiting for the client can be cancelled, and then its link shows it is closed', () => {
  const id = as('u_rajiv').clients.sendIntake({ name: 'Ravi', phone: '9900112233', email: 'ravi@example.in', docs: ['pan'] })
  as('u_rajiv').clients.cancelIntake(id)
  assert.equal(api.clients.intakeForm(id).open, false)
  assert.throws(() => api.clients.saveIntakeDoc(id, 'pan', file('pan.pdf')), /already been sent/)
  assert.throws(() => as('u_rajiv').clients.cancelIntake(id), /already closed/)
})

test('the usual documents follow the type of business, and the demo has a form to check', () => {
  assert.deepEqual(I.defaultDocs('Pvt Ltd'), ['pan', 'incorporation', 'gst', 'office', 'bank'])
  assert.deepEqual(I.defaultDocs('Individual'), ['pan', 'id', 'bank'])
  assert.equal(I.formsToCheck(db()).length, 1)
  assert.throws(() => as('u_rajiv').clients.sendIntake({ name: 'X', phone: '9900112233', email: 'x@y.in', docs: [] }), /at least one document/)
})
