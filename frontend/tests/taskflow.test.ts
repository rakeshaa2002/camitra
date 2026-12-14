// Many tasks at once, the review path (junior → their senior → manager → partner of the file), and who gets a client's papers.
import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { buildSeed } from '../src/data/seed/index.ts'
import { createStore } from '../src/store/core.ts'
import { bindActor, createApi } from '../src/store/api/index.ts'
import { approverOf, bossesOf, canSeeEntity, visibleEntityIds } from '../src/domain/rbac.ts'
import { handlerOf, reviewPath } from '../src/domain/route.ts'
import { visibleTasks } from '../src/state/selectors.ts'
import { problemsOf, readDate, readTasks, readText, templateFor } from '../src/domain/taskimport.ts'
import { readXlsx } from '../src/lib/xlsx.ts'

const seed = buildSeed()
let api, db
const as = (id) => bindActor(api, id)
const user = (id) => db().users.find((u) => u.id === id)
const task = (id) => db().tasks.find((t) => t.id === id)
const told = (id) => db().notifications.filter((n) => n.userId === id)
beforeEach(() => {
  const store = createStore({ initial: structuredClone(seed) }); api = createApi(store); db = () => store.get()
  // Meera (article) → Sandeep (senior) → Arun (manager) → Rajiv (managing partner)
  user('u_meera').managerId = 'u_sandeep'
})

describe('Review path', () => {
  test('work goes to the person’s own senior, then the manager, then the partner of the file, and only they get it', () => {
    const id = as('u_arun').work.create({ entityId: 'e_sharma', templateId: 'general', title: 'Bank confirmation', assigneeId: 'u_meera' })
    assert.deepEqual(task(id).chain, ['senior', 'manager', 'ca'])
    const partner = task(id).reviewers.ca
    assert.deepEqual(task(id).reviewers, { senior: 'u_sandeep', manager: 'u_arun', ca: partner }); assert.equal(partner, 'u_sunita')
    as('u_meera').work.transition(id, 'start'); as('u_meera').work.transition(id, 'submit')
    assert.match(told('u_sandeep')[0].title, /Senior review: Bank confirmation/)
    user('u_prakash').managerId = 'u_arun'
    assert.throws(() => as('u_prakash').work.transition(id, 'approve'), /another person’s review|access/)
    as('u_sandeep').work.transition(id, 'approve'); assert.match(told('u_arun')[0].title, /Manager review/)
    assert.throws(() => as('u_deepa').work.transition(id, 'approve'), /another person’s review/, 'another manager')
    as('u_arun').work.transition(id, 'approve'); assert.match(told(partner)[0].title, /Partner approval/)
    as(partner).work.transition(id, 'approve'); assert.equal(task(id).status, 'approved')
    as('u_meera').work.transition(id, 'complete'); assert.equal(task(id).status, 'completed')
  })
  test('changes asked for go back to the junior, and the review starts again', () => {
    const id = as('u_arun').work.create({ entityId: 'e_sharma', templateId: 'general', title: 'X', assigneeId: 'u_meera' })
    as('u_meera').work.transition(id, 'start'); as('u_meera').work.transition(id, 'submit'); as('u_sandeep').work.transition(id, 'approve')
    as('u_arun').work.transition(id, 'request_changes', { comment: 'Add the March statement' })
    assert.match(told('u_meera')[0].title, /Changes requested/)
    as('u_meera').work.transition(id, 'resume'); as('u_meera').work.transition(id, 'submit')
    assert.equal(task(id).chain[task(id).level], 'senior')
  })
  test('someone above can step in, and a new reporting line counts until the work is sent for review', () => {
    const id = as('u_arun').work.create({ entityId: 'e_sharma', templateId: 'general', title: 'X', assigneeId: 'u_meera' })
    user('u_meera').managerId = 'u_prakash'
    as('u_meera').work.transition(id, 'start'); as('u_meera').work.transition(id, 'submit'); assert.equal(task(id).reviewers.senior, 'u_prakash')
    user('u_meera').managerId = 'u_sandeep'
    as('u_arun').work.transition(id, 'approve'); assert.equal(task(id).reviewers.senior, 'u_prakash'); assert.equal(task(id).level, 1)
  })
  test('a step at or below the person is left out, and nobody reviews their own work', () => {
    const path = (id) => reviewPath(db(), { assigneeId: id, entityId: 'e_sharma', team: { approver: 'u_sunita' } })
    assert.deepEqual(path('u_sandeep'), { chain: ['manager', 'ca'], reviewers: { manager: 'u_arun', ca: 'u_sunita' } })
    assert.deepEqual(path('u_arun').chain, ['ca'])
    assert.deepEqual(path('u_sunita').reviewers, { ca: 'u_rajiv' })
    for (const u of db().users) if (u.role !== 'partner') u.active = false
    assert.deepEqual(path('u_rajiv').chain, [], 'one person alone')
  })
  test('a reporting line that goes in a circle does no harm', () => {
    user('u_arun').managerId = 'u_meera'
    assert.deepEqual(bossesOf(db(), 'u_meera').map((u) => u.id), ['u_sandeep', 'u_arun'])
    assert.ok(visibleEntityIds(db(), user('u_sandeep')).size)
  })
})

describe('Who sees what', () => {
  test('a manager sees every client and task, but not payroll, settings or the firm’s own books', () => {
    const arun = user('u_arun')
    assert.equal(visibleEntityIds(db(), arun).size, db().entities.length); assert.equal(visibleTasks(db(), arun).length, db().tasks.length)
    assert.equal(canSeeEntity(db(), arun, db().firm.entityId), false)
    assert.throws(() => as('u_arun').admin.updateUser('u_meera', { role: 'senior' }), /cannot/)
  })
  test('a senior sees the clients and tasks of the people who report to them', () => {
    for (const u of db().users) if (u.managerId === 'u_sandeep') u.managerId = 'u_arun'
    const e = db().entities.find((x) => !visibleEntityIds(db(), user('u_sandeep')).has(x.id) && db().engagements.some((g) => g.entityId === x.id && g.status === 'active'))
    user('u_fatima').managerId = 'u_sandeep'
    as('u_arun').clients.setTeam(e.id, { preparerId: 'u_fatima', partnerId: 'u_sunita' })
    assert.ok(canSeeEntity(db(), user('u_sandeep'), e.id)); assert.ok(canSeeEntity(db(), user('u_sunita'), e.id))
  })
  test('leave goes past a senior to the first person who may decide it', () => {
    assert.equal(approverOf(db(), user('u_meera'), 'leave.approve'), 'u_arun')
  
  })
})

describe('Many tasks at once', () => {
  const rows = (n) => db().entities.slice(0, n).map((e) => ({ entityId: e.id, templateId: 'gst_3b', dueDate: '2026-12-20', assigneeId: 'u_meera' }))
  test('a manager adds them for juniors, who get one notification', () => {
    const before = told('u_meera').length
    const ids = as('u_arun').work.createMany(rows(4))
    assert.equal(ids.length, 4); assert.ok(ids.every((id) => task(id).assigneeId === 'u_meera' && task(id).reviewers.senior === 'u_sandeep'))
    assert.equal(told('u_meera').length, before + 1); assert.match(told('u_meera')[0].title, /4 new tasks from Arun/)
  })
  test('with one wrong row nothing is added; juniors cannot add', () => {
    const n = db().tasks.length
    for (const [bad, why] of [[{ dueDate: '2026-13-45' }, /Row 2: The due date/], [{ entityId: 'nope' }, /Row 2: Client not found/], [{ assigneeId: 'u_anitha' }, /Row 2: Choose an active staff/], [{ templateId: 'constructor' }, /Row 2: Pick/]]) {
      const list = rows(3); Object.assign(list[1], bad); assert.throws(() => as('u_arun').work.createMany(list), why)
    }
    assert.throws(() => as('u_meera').work.createMany(rows(1)), /cannot create tasks/)
    assert.throws(() => as('u_arun').work.createMany([]), /no tasks/)
    assert.equal(db().tasks.length, n)
  })
  test('a sheet is matched to clients, people and task types, and says what it could not read', () => {
    const lists = { clients: db().entities, staff: db().users.filter((u) => u.role === 'article') }
    const { rows: r } = readTasks(readText('Client Name\tTask\tDue Date\tAssigned to\tPriority\nsharma traders\tGSTR-3B November\t20/12/2026\tMeera\thigh\nNobody Ltd\tVisit bank\tsoon\tZed\t\n\t\t\t\t'), lists)
    assert.equal(r.length, 2)
    assert.deepEqual([r[0].entityId, r[0].templateId, r[0].dueDate, r[0].assigneeId, r[0].priority, problemsOf(r[0])], ['e_sharma', 'gst_3b', '2026-12-20', 'u_meera', 'high', []])
    assert.equal(r[1].templateId, 'general'); assert.deepEqual(problemsOf(r[1]), ['client', 'due', 'who'])
    assert.deepEqual(readTasks([['Client', 'When']], lists).missing, ['Task'])
    assert.equal(readTasks(readText('"Sharma Traders",Other work,2026-12-01'), lists).rows[0].entityId, 'e_sharma', 'no headings')
  })
  test('dates as people write them, day first', () => {
    for (const s of ['2026-12-05', '5/12/2026', '05-12-26', '5 Dec 2026', '5-December-2026', '46361']) assert.equal(readDate(s), '2026-12-05', s)
    for (const s of ['', '31/02/2026', '12/25/2026', 'tomorrow', '5 Foo 2026']) assert.equal(readDate(s), '', s)
    for (const [s, id] of [['GSTR-9C for FY 25-26', 'gst_9c'], ['GSTR-9 Company', 'gst_9'], ['gstr 3b', 'gst_3b'], ['GSTR-10', 'general'], ['TDS return Q3', 'tds_return'], ['Call the bank', 'general'], ['', 'general']]) assert.equal(templateFor(s), id, s)
  })
  test('an Excel file is read', async () => {
    const files = {
      'xl/workbook.xml': '<workbook><sheets><sheet name="Work" sheetId="1" r:id="rId3"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Target="worksheets/sheet2.xml" Id="rId3"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>Client</t></si><si><r><t>A &amp; </t></r><r><t xml:space="preserve">B Co</t></r></si></sst>',
      'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Due</t></is></c></row><row r="2"><c r="A2" s="1" t="s"><v>1</v></c><c r="B2" s="2"/><c r="C2" s="4"><v>46361</v></c></row><row r="3"/></sheetData></worksheet>',
    }
    const local = [], central = []; let at = 0
    for (const [name, text] of Object.entries(files)) {
      const n = Buffer.from(name), data = deflateRawSync(text), l = Buffer.alloc(30), c = Buffer.alloc(46)
      l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42)
      local.push(l, n, data); central.push(c, n); at += 30 + n.length + data.length
    }
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(4, 10); end.writeUInt32LE(at, 16)
    const zip = new Uint8Array(Buffer.concat([...local, ...central, end])).buffer
    assert.deepEqual(await readXlsx(zip), [['Client', '', 'Due'], ['A & B Co', '', '46361']])
    await assert.rejects(readXlsx(new Uint8Array(40).buffer), /not an Excel/)
  })
})

describe('A client’s team, papers and messages', () => {
  const send = (f = {}) => { const r = as('c_vinod').docs.upload({ entityId: 'e_sharma', file: { name: 'bank.pdf', size: 2000, type: 'application/pdf' }, ...f }); api.docs.finishScan(r.docId, r.version); return r }
  test('what a client sends goes to their junior, and follows a change of junior', () => {
    const open = db().tasks.filter((t) => t.entityId === 'e_sharma' && ['not_started', 'in_progress'].includes(t.status) && t.assigneeId === handlerOf(db(), 'e_sharma')).length
    const r = as('u_arun').clients.setTeam('e_sharma', { preparerId: 'u_karthik', partnerId: 'u_rajiv' })
    assert.ok(r.moved >= open); assert.equal(handlerOf(db(), 'e_sharma'), 'u_karthik'); assert.equal(db().entities.find((e) => e.id === 'e_sharma').partnerId, 'u_rajiv')
    const { docId } = send()
    assert.match(told('u_karthik')[0].title, /uploaded/); assert.equal(told('u_karthik')[0].link, `/documents?doc=${docId}`)
    as('c_vinod').portal.message('Please check'); assert.match(told('u_karthik')[0].title, /Message from Vinod/)
  })
  test('only a manager or partner changes it, and only to people who can do it', () => {
    assert.throws(() => as('u_meera').clients.setTeam('e_sharma', { preparerId: 'u_meera', partnerId: 'u_rajiv' }), /cannot change who/)
    assert.throws(() => as('u_arun').clients.setTeam('e_sharma', { preparerId: 'u_anitha', partnerId: 'u_rajiv' }), /client work/)
    assert.throws(() => as('u_arun').clients.setTeam('e_sharma', { preparerId: 'u_meera', partnerId: 'u_arun' }), /active partner/)
  })
  test('the junior accepts papers sent for their own task, and no one else’s', () => {
    const rq = (who) => { const id = as('u_arun').work.create({ entityId: 'e_sharma', templateId: 'general', title: 'X', assigneeId: who }); as('u_arun').docs.request({ entityId: 'e_sharma', taskId: id, docTypes: ['bank_statement'] }); const r = db().docRequests.find((x) => x.taskId === id); send({ requestId: r.id }); return r }
    const mine = rq('u_meera'), other = rq('u_karthik')
    as('u_meera').docs.review(mine.id, { accept: true }); assert.equal(db().docRequests.find((x) => x.id === mine.id).status, 'accepted')
    assert.throws(() => as('u_meera').docs.review(other.id, { accept: true }), /cannot review/)
  })
  test('a message on a task reaches the people on it', () => {
    const id = as('u_arun').work.create({ entityId: 'e_sharma', templateId: 'general', title: 'Chat', assigneeId: 'u_meera' })
    as('u_meera').work.comment(id, 'Which bank?'); assert.match(told('u_sandeep')[0].title, /on Chat/)
    as('u_sandeep').work.comment(id, 'HDFC'); assert.match(told('u_meera')[0].body, /HDFC/)
  })
})
