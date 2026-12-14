// The last empty screens: people leaving, the firm's own document folders and a filing with an extended due date.
// ALL DATA IS FICTIONAL. Runs last and draws no random numbers, so earlier seed data does not change.
import { fakeSha256 } from '../../lib/rng.ts'
import { addDays, msOf } from '../../lib/dates.ts'

export function seedExtras(db, { today }) {
  const ago = (n, h = 11) => msOf(addDays(today, -n), h)
  const exit = (id, userId, kind, type, notice, left, reason, o = {}) => ({
    id, userId, kind, type, noticeDate: addDays(today, -notice), lastDay: addDays(today, left), reason,
    status: 'requested', requestedBy: userId, requestedAt: ago(notice), checklist: {}, settlement: null, ...o,
  })
  db.exits = [
    exit('ex_1', 'u_fatima', 'employee', 'resignation', 1, 29, 'Moving to Chennai with family'), // waiting for approval
    exit('ex_2', 'u_karthik', 'article', 'completion', 12, 15, 'Articleship period is complete', { status: 'notice', requestedBy: 'u_anitha', approvedBy: 'u_rajiv', checklist: { diary: true, interview: true } }), // work and laptop still to hand over
  ]

  db.docFolders = ['Bank loans', 'Property papers'].map((name, i) => ({ id: `df_${i + 1}`, name, by: 'u_kavitha', at: ago(40 - i) }))
  const paper = (id, entityId, folder, title, n) => db.documents.push({
    id, entityId, folder, category: 'Other', title, docType: null, period: '', sensitivity: 'confidential', retentionYears: 8, expiresOn: null, requestId: null, taskId: null, tags: [], ocrText: '',
    versions: [{ v: 1, fileName: `${title.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`, size: 310 * 1024, mime: 'application/pdf', sha256: fakeSha256(id), at: ago(n), by: 'u_kavitha', byType: 'staff', scan: 'clean', note: 'Initial upload' }],
    verified: { v: 1, by: 'u_arun', at: ago(n) + 3600000 },
  })
  paper('dy_1', 'e_sharma', 'Bank loans', 'Cash credit sanction letter', 38)
  paper('dy_2', 'e_sundaram', 'Bank loans', 'Term loan agreement', 31)
  paper('dy_3', 'e_sundaram', 'Property papers', 'Factory lease deed', 30)

  // a return nobody has started, with its due date moved by the department
  const ob = db.obligations.filter((o) => o.ruleCode === 'gstr1_m' && o.status === 'open' && !o.taskId && o.dueDate > addDays(today, 20)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))[0]
  if (ob) {
    const to = addDays(ob.dueDate, 2), reason = 'Department extended the due date by 2 days (sample notification)'
    ob.override = { dueDate: to, reason, by: 'u_rajiv', at: ago(2) }
    db.overrides = [{ id: 'ov_1', obligationId: ob.id, from: ob.dueDate, to, reason, by: 'u_rajiv', at: ago(2) }]
  }
}
