// The Practice Assistant's answers from a firm's knowledge base (src/rag), with a stand-in for Gemini and an
// in-memory vector store: the firm's own articles only, nothing another firm wrote, identifiers hidden, only
// changed articles embedded again, and no AI call when nothing in the knowledge base is about the question.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD, start } from './helpers.ts'
import { browser } from './browser.ts'
import { memoryStore } from '../src/rag/vectors.ts'
import { NOT_COVERED, createAssistant, pieces } from '../src/rag/assistant.ts'
import { redact } from '../src/rag/redact.ts'

// Embeddings that count a few topic words, so similarity is predictable; answers that cite the first extract.
const TOPICS = ['widget', 'gadget', 'leave', 'payroll', 'invoice', 'audit']
const sent: string[] = []; const asked: { system: string; text: string }[] = []
const llm = {
  async embed(texts: string[]) { sent.push(...texts); return texts.map((t) => TOPICS.map((w) => (t.toLowerCase().match(new RegExp(w, 'g')) || []).length)) },
  async answer({ system, turns }) {
    const text = turns.map((t) => t.text).join('\n'); asked.push({ system, text }); sent.push(text)
    return { text: `• ${text.match(/\[1\] ([^\n]+)/)![1]} [1]`, model: 'stand-in' }
  },
}

let t, firm, other, partner, senior, otherPartner
before(async () => {
  t = await start({ ai: { llm, store: memoryStore() } })
  firm = await t.firm('First & Co'); other = await t.firm('Second & Co')
  partner = await t.user(firm, 'partner'); senior = await t.user(firm, 'senior'); otherPartner = await t.user(other, 'partner')
})
after(() => t.stop())
beforeEach(() => t.resetLimits())
const open = async (user) => { const b = browser(await t.signIn(user)); await b.sync(); return b }
const write = (b, article) => b.run('practice', 'saveArticle', [{ category: 'SOP', tags: [], ...article }])

test('staff get answers from their own firm’s articles, with the article as the source', async () => {
  const a = await open(partner); const b = await open(otherPartner)
  assert.equal(await write(a, { title: 'Widget return SOP', body: 'Widget returns are filed by the 11th of the next month.' }), null)
  assert.equal(await write(a, { title: 'Payroll cut-off', body: 'Payroll inputs close on the 25th.' }), null)
  assert.equal(await write(b, { title: 'Second firm widget secrets', body: 'Our widget fee is confidential.' }), null)
  await a.sync()
  const id = a.db.knowledge.find((x) => x.title === 'Widget return SOP').id

  const s = await t.signIn(senior)
  assert.deepEqual(await s.get('/assistant/status').then((r) => [r.status, r.on]), [200, true])
  const r = await s.post('/assistant/ask', { question: 'When are widget returns filed?' })
  assert.equal(r.status, 200)
  assert.match(r.answer, /Widget return SOP.*\[1\]/)
  assert.deepEqual(r.sources, [{ n: 1, title: 'Widget return SOP', link: `/knowledge?a=${id}` }])
  assert.match(asked.at(-1).text, /filed by the 11th/)
  assert.doesNotMatch(sent.join('\n'), /Second firm|confidential/, 'the other firm’s article is not sent for this firm')
  assert.match(asked.at(-1).system, /ONLY from the numbered extracts/)

  // a follow-up is searched together with the question before it
  const f = await s.post('/assistant/ask', { question: 'And when?', history: [{ q: 'When are widget returns filed?', a: r.answer }] })
  assert.equal(f.sources[0].title, 'Widget return SOP')
})

test('the other firm never gets this firm’s articles, even on the same topic', async () => {
  const b = await t.signIn(otherPartner)
  const r = await b.post('/assistant/ask', { question: 'Tell me about widget filing' })
  assert.deepEqual(r.sources.map((s) => s.title), ['Second firm widget secrets'])
  assert.doesNotMatch(asked.at(-1).text, /Widget return SOP|11th/)
})

test('identifiers never reach the AI service', async () => {
  const a = await open(partner)
  await write(a, { title: 'Gadget client KYC', body: 'Gadget client PAN ABCDE1234F, GSTIN 29ABCDE1234F1Z5, account 123456789012, IFSC HDFC0001234, mobile 9876543210, mail ravi@gadget.test, Aadhaar 2345 6789 0123.' })
  sent.length = 0
  const r = await (await t.signIn(senior)).post('/assistant/ask', { question: 'My PAN is ABCDE1234F. What gadget KYC do we keep?' })
  assert.equal(r.status, 200)
  const all = sent.join('\n')
  for (const x of ['ABCDE1234F', '29ABCDE1234F1Z5', '123456789012', 'HDFC0001234', '9876543210', 'ravi@gadget.test', '2345 6789 0123']) assert.ok(!all.includes(x), x)
  for (const x of ['[PAN]', '[GSTIN]', '[number]', '[IFSC]', '[mobile]', '[email]', '[Aadhaar]']) assert.ok(all.includes(x), x)
})

test('only new or changed articles are embedded again', async () => {
  const a = await open(partner); const s = await t.signIn(senior)
  await s.post('/assistant/ask', { question: 'widget' })
  sent.length = 0
  await s.post('/assistant/ask', { question: 'widget' })
  assert.deepEqual(sent.filter((x) => !x.includes('Question:')), ['widget'], 'nothing changed: only the question is embedded')
  const id = a.db.knowledge.find((x) => x.title === 'Widget return SOP').id
  await write(a, { id, title: 'Widget return SOP', body: 'Widget returns are now filed by the 13th.' })
  sent.length = 0
  const r = await s.post('/assistant/ask', { question: 'widget' })
  assert.equal(sent.filter((x) => x.includes('13th') && !x.includes('Question:')).length, 1, 'the edited article, once')
  assert.doesNotMatch(asked.at(-1).text, /11th/)
  assert.equal(r.sources[0].link, `/knowledge?a=${id}`)
})

test('a question the knowledge base does not cover gets no AI call', async () => {
  const before = asked.length
  const r = await (await t.signIn(senior)).post('/assistant/ask', { question: 'What is the capital of France?' })
  assert.equal(r.status, 200)
  assert.ok(r.answer.startsWith(NOT_COVERED))
  assert.deepEqual([r.sources, r.model, asked.length], [[], null, before])
})

test('an empty knowledge base, clients, the super admin and bad requests', async () => {
  const empty = await t.firm('Empty & Co')
  const r = await (await t.signIn(await t.user(empty, 'partner'))).post('/assistant/ask', { question: 'widget' })
  assert.match(r.answer, /knowledge base is empty/)

  const asPartner = await t.signIn(partner)
  const made = await asPartner.post('/clients', { name: 'Acme Pvt Ltd', type: 'Pvt Ltd', stateCode: '29', contactName: 'Ravi', email: 'ravi@acme.test', phone: '9800000000' })
  await t.client().post('/auth/accept-invite', { token: made.inviteToken, password: PASSWORD })
  const client = await t.signIn({ email: 'ravi@acme.test' })
  assert.equal((await client.post('/assistant/ask', { question: 'widget' })).code, 'FORBIDDEN')
  const admin = await t.signIn(await t.user(null, 'superadmin'))
  assert.equal((await admin.post('/assistant/ask', { question: 'widget' })).code, 'FORBIDDEN')
  assert.equal((await t.client().post('/assistant/ask', { question: 'widget' })).code, 'UNAUTHENTICATED')

  for (const body of [{}, { question: '' }, { question: 'x'.repeat(1001) }, { question: 'widget', history: 'no' }, { question: 'widget', history: [{}, {}, {}, {}] }, { question: 'bad \u0007 bell' }]) {
    assert.equal((await asPartner.post('/assistant/ask', body)).code, 'VALIDATION', JSON.stringify(body).slice(0, 60))
  }
  assert.equal((await asPartner.post('/assistant/ask', { question: 'two\nlines', history: [{ q: 'a', a: 'line one\nline two' }] })).status, 200)
})

test('without a Gemini key the assistant says it is off', async () => {
  const off = createAssistant({ spaces: null as never, llm: null, store: null, model: 'x' })
  assert.deepEqual(await off.status(), { on: false, reason: 'GEMINI_API_KEY is not set in backend/.env' })
  await assert.rejects(off.ask({} as never, 'widget', []), { code: 'UNAVAILABLE' })
})

test('chunks and redaction', () => {
  assert.deepEqual(pieces('one\n\ntwo'), ['one\n\ntwo'])
  const long = pieces(`${'a'.repeat(1000)}\n\n${'b'.repeat(1000)}\n\n${'c'.repeat(3000)}`)
  assert.ok(long.length >= 4 && long.every((p) => p.length <= 1400))
  assert.equal(redact('GST 29ABCDE1234F1Z5 PAN abcde1234f ₹1,50,000 on 2026-12-14 invoice 12345'), 'GST [GSTIN] PAN [PAN] ₹1,50,000 on 2026-12-14 invoice 12345')
})
