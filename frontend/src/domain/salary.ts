// Salaries of a client's own employees, kept in that client's books: a monthly sheet with PF, ESI, professional tax
// and TDS, posted as one journal. The firm's own payroll is in hr.ts; this is for the businesses whose books the firm
// keeps. Statutory values come from PAYROLL_RULES and are DEMO VALUES: check current law. Amounts in paise.
import { PAYROLL_RULES } from './hr.ts'
import { findTagged } from './ledger.ts'
import { fail } from './errors.ts'
import { monthEnd, fmtMonth } from '../lib/dates.ts'

export const SALARY_LEDGERS = {
  salary: ['Salaries and wages', 'indirect_expenses'], employer_pf: ['Employer’s PF contribution', 'indirect_expenses'], employer_esi: ['Employer’s ESI contribution', 'indirect_expenses'],
  pf_payable: ['PF payable', 'current_liabilities'], esi_payable: ['ESI payable', 'current_liabilities'], pt_payable: ['Professional tax payable', 'current_liabilities'],
  tds_salary: ['TDS payable on salaries', 'current_liabilities'], salary_payable: ['Salaries payable', 'current_liabilities'], staff_advance: ['Advances to staff', 'loans_advances'],
}
export function ensureSalaryLedgers(books, entityId) {
  for (const [tag, [name, group]] of Object.entries(SALARY_LEDGERS)) {
    if (findTagged(books, entityId, tag)) continue
    books.accounts.push({ id: `${entityId}:sys_${tag}`, entityId, code: `sys_${tag}`, name, group, tags: [tag] })
  }
}
export const employeesOf = (books, entityId) => (books.employees || []).filter((e) => e.entityId === entityId)
export const sheetFor = (books, entityId, month) => (books.salarySheets || []).find((s) => s.entityId === entityId && s.month === month)
export const daysInMonth = (month) => Number(monthEnd(`${month}-01`).slice(8))
export const monthlyPay = (e) => (e.basic || 0) + (e.hra || 0) + (e.other || 0)
const num = (v) => Math.max(0, Math.round(Number(v) || 0))

// One employee's pay for a month, in proportion to the days paid. tds and advance are what the employer decides.
export function payLine(e, month, { paidDays, tds = 0, advance = 0 }: { paidDays?: any; tds?: any; advance?: any } = {}) {
  const R = PAYROLL_RULES
  const total = daysInMonth(month)
  const paid = paidDays == null || paidDays === '' ? total : Math.max(0, Math.min(total, Number(paidDays) || 0))
  const f = paid / total
  const basic = Math.round((e.basic || 0) * f), hra = Math.round((e.hra || 0) * f), other = Math.round((e.other || 0) * f)
  const gross = basic + hra + other
  const pf = e.pf ? Math.round(Math.min(basic, R.pfCeiling * 100) * R.pfRate) : 0
  const covered = e.esi && gross <= R.esiLimit * 100
  const esi = covered ? Math.ceil(gross * R.esiEmp) : 0, erEsi = covered ? Math.ceil(gross * R.esiEr) : 0
  const pt = e.pt && gross >= R.ptThreshold * 100 ? (month.endsWith('-02') ? R.ptFeb : R.pt) * 100 : 0
  const t = num(tds), a = Math.min(num(advance), Math.max(0, gross - pf - esi - pt - t))
  return { employeeId: e.id, paidDays: paid, lop: total - paid, basic, hra, other, gross, pf, esi, pt, tds: t, advance: a, net: gross - pf - esi - pt - t - a, erPf: pf, erEsi }
}
const KEYS = ['basic', 'hra', 'other', 'gross', 'pf', 'esi', 'pt', 'tds', 'advance', 'net', 'erPf', 'erEsi']
export const sheetTotals = (lines) => Object.fromEntries(KEYS.map((k) => [k, lines.reduce((t, l) => t + (l[k] || 0), 0)]))
// The sheet for a month from the employees in service and what was entered for each (input: employeeId → { paidDays, tds, advance }).
export function buildSheet(books, entityId, month, input: Record<string, any> = {}) {
  const lines = employeesOf(books, entityId).filter((e) => e.active !== false && (!e.doj || e.doj <= monthEnd(`${month}-01`))).map((e) => payLine(e, month, input[e.id] || {}))
  return { month, lines, totals: sheetTotals(lines) }
}
export function sheetStage(books, s) {
  const j = s?.journalId && books.journals.find((x) => x.id === s.journalId)
  if (!j || j.reversedById) return { key: 'open', label: s?.input && Object.keys(s.input).length ? 'Attendance entered' : 'Not entered', tone: 'warn' }
  return j.status === 'posted' ? { key: 'done', label: 'In the books', tone: 'ok' } : { key: 'entry', label: 'Waiting for approval', tone: 'violet' }
}
// Dr salaries and the employer's contributions; Cr each amount owed to the government, advances recovered and net pay.
export function buildSalaryJournal(books, entityId, sheet, date) {
  const tag = (t) => findTagged(books, entityId, t) || fail('VALIDATION', `The ledger “${SALARY_LEDGERS[t][0]}” is missing`)
  const T = sheet.totals
  if (!sheet.lines.length) fail('VALIDATION', 'Add the employees first')
  if (!(T.gross > 0)) fail('VALIDATION', 'Nothing is payable for this month')
  const line = (t, dr, cr, memo?) => ({ accountId: tag(t).id, dr, cr, ...(memo ? { memo } : {}) })
  const lines = [
    line('salary', T.gross, 0, `${sheet.lines.length} employee${sheet.lines.length === 1 ? '' : 's'}`),
    ...(T.erPf ? [line('employer_pf', T.erPf, 0)] : []), ...(T.erEsi ? [line('employer_esi', T.erEsi, 0)] : []),
    ...(T.pf + T.erPf ? [line('pf_payable', 0, T.pf + T.erPf, 'employee and employer shares')] : []),
    ...(T.esi + T.erEsi ? [line('esi_payable', 0, T.esi + T.erEsi, 'employee and employer shares')] : []),
    ...(T.pt ? [line('pt_payable', 0, T.pt)] : []), ...(T.tds ? [line('tds_salary', 0, T.tds, 'section 192')] : []),
    ...(T.advance ? [line('staff_advance', 0, T.advance, 'recovered from pay')] : []),
    line('salary_payable', 0, T.net, 'net pay'),
  ]
  return { entityId, type: 'journal', date, partyId: null, ref: `SAL-${sheet.month}`, narration: `Salaries for ${fmtMonth(sheet.month)}`, lines, source: 'payroll', meta: { salary: { month: sheet.month } } }
}
