// A client's own employees: who they are and what they are paid, the days paid each month, and the salary sheet that
// posts one journal for the month. Statutory values are demo rules (PAYROLL_RULES).
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Pencil, Plus, Save, ScrollText, UsersRound } from 'lucide-react'
import { useApi, useRun } from '../../store/hooks.ts'
import { Button, Chip, Empty, Field, Modal, Tile, Toggle } from '../../components/ui.tsx'
import * as SAL from '../../domain/salary.ts'
import { PAYROLL_RULES } from '../../domain/hr.ts'
import { inrP, inrShort, maskAcc, maskPan } from '../../lib/format.ts'
import { addMonths, fmtDate, fmtMonth, monthEnd, monthKey, monthStart } from '../../lib/dates.ts'
import { DataTable, DateInput, EntryButtons, EntryPreview, Head, Money, Note, Num, Select, Stage, Stat, enteredText, useCan, useEnter } from './kit.tsx'
import { VoucherDrawer } from './DayBook.tsx'
import { useBooks } from './useBooks.ts'

// The months of the chosen financial year up to today.
function useMonths() {
  const { fy, asOf } = useBooks()
  const months = []
  for (let m = monthStart(fy.start); m <= asOf && m <= fy.end; m = addMonths(m, 1)) months.push(monthKey(m))
  const [month, setMonth] = useState(months.at(-1))
  useEffect(() => { setMonth(months.at(-1)) }, [fy.id]) // eslint-disable-line
  return { months, month: months.includes(month) ? month : months.at(-1), setMonth }
}
const dash = (v) => (v ? inrP(v) : <span className="faint">—</span>)

// ───────────── employee master ─────────────
function EmployeeForm({ employee, onClose }: { employee?: any; onClose: any }) {
  const { eid, today } = useBooks(); const api = useApi(); const run = useRun()
  const [f, setF] = useState(() => ({ id: employee?.id, code: employee?.code || '', name: employee?.name || '', designation: employee?.designation || '', doj: employee?.doj || today, pan: employee?.pan || '', uan: employee?.uan || '', esic: employee?.esic || '', bankAcc: employee?.bankAcc || '', ifsc: employee?.ifsc || '', basic: employee?.basic || 0, hra: employee?.hra || 0, other: employee?.other || 0, pf: employee ? !!employee.pf : true, esi: employee ? !!employee.esi : false, pt: employee ? !!employee.pt : true, active: employee?.active !== false }))
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const text = (label, key, p: Record<string, any> = {}) => <Field label={label} hint={p.hint} className={p.className}><input className={`input ${p.mono ? 'mono' : ''}`} value={f[key]} maxLength={p.maxLength} autoFocus={p.autoFocus} inputMode={p.inputMode} placeholder={p.placeholder} onChange={(e) => set({ [key]: p.upper ? e.target.value.toUpperCase() : e.target.value })} /></Field>
  const gross = SAL.monthlyPay(f)
  const flag = (key, label, hint) => <div className="bk-check"><Toggle on={f[key]} onChange={(v) => set({ [key]: v })} label={label} /><span>{label}<div className="tiny faint">{hint}</div></span></div>
  return (
    <Modal title={employee ? employee.name : 'New employee'} size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.name.trim() || !(Number(f.basic) > 0)} onClick={() => { if (run(() => api.erp.saveEmployee(eid, f), employee ? 'Saved' : 'Employee added')) onClose() }}>Save</Button></>}>
      <div className="bk-fields">
        {text('Name', 'name', { autoFocus: true, className: 'wide' })}{text('Employee code', 'code', { placeholder: 'Given if left blank', upper: true })}
        {text('Designation', 'designation')}<Field label="Date of joining"><DateInput value={f.doj} max={today} onChange={(v) => set({ doj: v })} /></Field>
        {text('PAN', 'pan', { mono: true, maxLength: 10, upper: true, hint: 'for TDS' })}{text('UAN', 'uan', { mono: true, maxLength: 12, inputMode: 'numeric', hint: 'PF number' })}{text('ESIC number', 'esic', { mono: true, maxLength: 17, inputMode: 'numeric' })}
        {text('Bank account', 'bankAcc', { mono: true, inputMode: 'numeric', maxLength: 18 })}{text('IFSC', 'ifsc', { mono: true, maxLength: 11, upper: true })}
      </div>
      <h4 className="small mt mb-s">Monthly pay</h4>
      <div className="bk-fields">
        <Field label="Basic"><Money value={f.basic} onChange={(v) => set({ basic: v })} /></Field>
        <Field label="HRA"><Money value={f.hra} onChange={(v) => set({ hra: v })} /></Field>
        <Field label="Other allowances"><Money value={f.other} onChange={(v) => set({ other: v })} /></Field>
        <Field label="Gross per month"><div className="input" style={{ background: 'var(--sunken)' }}><b>{inrP(gross)}</b></div></Field>
        {flag('pf', 'Provident fund', `${PAYROLL_RULES.pfRate * 100}% of basic up to ₹${PAYROLL_RULES.pfCeiling.toLocaleString('en-IN')}, both sides`)}
        {flag('esi', 'ESI', `when gross is up to ₹${PAYROLL_RULES.esiLimit.toLocaleString('en-IN')}: ${PAYROLL_RULES.esiEmp * 100}% employee, ${PAYROLL_RULES.esiEr * 100}% employer`)}
        {flag('pt', 'Professional tax', `₹${PAYROLL_RULES.pt} a month when gross is ₹${PAYROLL_RULES.ptThreshold.toLocaleString('en-IN')} or more`)}
        {employee && <div className="bk-check"><Toggle on={f.active} onChange={(v) => set({ active: v })} label="In service" />In service</div>}
      </div>
      <div className="mt"><Note>PF, ESI and professional tax rates are demo values: check the current rules for this business’s state. TDS on salary is entered on the attendance screen each month.</Note></div>
    </Modal>
  )
}

export function EmployeeMaster() {
  const { eid, books, asOf } = useBooks(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const [form, setForm] = useState(null)
  const rows = useMemo(() => SAL.employeesOf(books, eid).map((e) => ({ ...e, pay: SAL.monthlyPay(e), line: SAL.payLine(e, monthKey(asOf)) })).sort((a, b) => a.code.localeCompare(b.code)), [books, eid, asOf])
  const live = rows.filter((r) => r.active !== false)
  const cost = live.reduce((t, r) => t + r.line.gross + r.line.erPf + r.line.erEsi, 0)
  return (
    <>
      <Head title="Employee master" help="The business’s own staff and their pay structure. Each month, enter the days paid under Attendance and post the Salary Sheet.">
        {edit && <><Button icon={CalendarDays} onClick={() => nav(`/accounting/${eid}/attendance`)}>Attendance</Button><Button variant="primary" icon={Plus} onClick={() => setForm({})}>New employee</Button></>}
      </Head>
      <div className="bk-stats">
        <Stat label="In service" value={live.length} />
        <Stat label="Monthly gross" value={inrShort(live.reduce((t, r) => t + r.pay, 0) / 100)} />
        <Stat label="Cost to company" value={inrShort(cost / 100)} hint="with employer’s PF and ESI" />
        <Stat label="On PF" value={live.filter((r) => r.pf).length} /><Stat label="On ESI" value={live.filter((r) => r.esi && r.pay <= PAYROLL_RULES.esiLimit * 100).length} />
      </div>
      <DataTable rows={rows} onRow={edit ? (r) => setForm({ employee: r }) : undefined} file="employees" placeholder="Name, code or designation" empty="No employees yet" emptyHelp="Add the business’s employees to run their monthly salary through these books." search={(r) => `${r.name} ${r.code} ${r.designation || ''}`}
        tabs={[['on', 'In service', (r) => r.active !== false], ['off', 'Left', (r) => r.active === false], ['all', 'All', () => true]]}
        cols={[
          { h: 'Employee', c: (r) => <><b>{r.name}</b><div className="tiny faint">{[r.code, r.designation].filter(Boolean).join(' · ')}</div></>, csv: (r) => r.name },
          { h: 'Joined', c: (r) => fmtDate(r.doj), csv: (r) => r.doj || '' },
          { h: 'PAN', c: (r) => <span className="mono tiny">{maskPan(r.pan)}</span>, csv: (r) => (r.pan ? 'given' : '') },
          { h: 'Bank', c: (r) => (r.bankAcc ? <span className="mono tiny">{maskAcc(r.bankAcc)} · {r.ifsc}</span> : <span className="faint">—</span>) },
          { h: 'Basic', amt: true, c: (r) => inrP(r.basic), csv: (r) => (r.basic / 100).toFixed(2) },
          { h: 'HRA', amt: true, c: (r) => dash(r.hra), csv: (r) => (r.hra / 100).toFixed(2) },
          { h: 'Other', amt: true, c: (r) => dash(r.other), csv: (r) => (r.other / 100).toFixed(2) },
          { h: 'Gross', amt: true, c: (r) => <b>{inrP(r.pay)}</b>, csv: (r) => (r.pay / 100).toFixed(2) },
          { h: 'Deductions', c: (r) => <span className="row wrap gap-s">{r.pf && <Chip>PF</Chip>}{r.esi && <Chip tone={r.pay <= PAYROLL_RULES.esiLimit * 100 ? 'neutral' : 'warn'} title={r.pay > PAYROLL_RULES.esiLimit * 100 ? 'Gross is above the ESI limit, so nothing is deducted' : ''}>ESI</Chip>}{r.pt && <Chip>PT</Chip>}{r.active === false && <Chip tone="neutral">Left</Chip>}</span> },
          { h: '', c: (r) => edit && <Button size="xs" icon={Pencil} onClick={(e) => { e.stopPropagation(); setForm({ employee: r }) }}>Edit</Button> },
        ]}
        foot={(list) => <tr className="total"><td className="small" colSpan={4}>Total of {list.length} shown</td><td className="amt">{inrP(list.reduce((t, r) => t + r.basic, 0))}</td><td className="amt">{inrP(list.reduce((t, r) => t + r.hra, 0))}</td><td className="amt">{inrP(list.reduce((t, r) => t + r.other, 0))}</td><td className="amt">{inrP(list.reduce((t, r) => t + r.pay, 0))}</td><td colSpan={2} /></tr>} />
      {form && <EmployeeForm {...form} onClose={() => setForm(null)} />}
    </>
  )
}

// ───────────── attendance: days paid in a month ─────────────
export function Attendance() {
  const { eid, books } = useBooks(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const { months, month, setMonth } = useMonths()
  const sheet = SAL.sheetFor(books, eid, month)
  const stage = SAL.sheetStage(books, sheet)
  const total = SAL.daysInMonth(month)
  const staff = useMemo(() => SAL.employeesOf(books, eid).filter((e) => e.active !== false && (!e.doj || e.doj <= monthEnd(`${month}-01`))).sort((a, b) => a.code.localeCompare(b.code)), [books, eid, month])
  const saved = JSON.stringify(sheet?.input || {})
  const [f, setF] = useState<Record<string, any>>({})
  useEffect(() => { setF(JSON.parse(saved)) }, [saved, month])
  const row = (id) => f[id] || {}
  const set = (id, patch) => setF((x) => ({ ...x, [id]: { ...(x[id] || {}), ...patch } }))
  const locked = stage.key !== 'open' || !edit
  const changed = JSON.stringify(f) !== saved
  const lines = staff.map((e) => ({ e, line: SAL.payLine(e, month, row(e.id)) }))
  return (
    <>
      <Head title="Attendance" help={`Days paid out of the ${total} days in the month, and the TDS or advance to recover from each person. Everyone is paid in full unless you change it here.`}>
        <Select aria-label="Month" value={month} onChange={setMonth} options={months.map((m) => [m, fmtMonth(m)])} />
      </Head>
      <div className="bk-stats">
        <Stat label="Employees" value={staff.length} />
        <Stat label="Days in the month" value={total} />
        <Stat label="Loss of pay" value={lines.reduce((t, { line }) => t + line.lop, 0)} hint="days across everyone" />
        <Stat label="Net pay for the month" value={inrShort(lines.reduce((t, { line }) => t + line.net, 0) / 100)} onClick={() => nav(`/accounting/${eid}/salary`)} />
      </div>
      {!staff.length ? <Tile><Empty icon={UsersRound} title="No employees yet">Add them on the Employee Master first.{edit && <div className="mt-s"><Button size="sm" variant="primary" onClick={() => nav(`/accounting/${eid}/employees`)}>Employee master</Button></div>}</Empty></Tile> : (
        <Tile pad={false}>
          <div className="bk-tools"><Stage stage={stage} />{stage.key !== 'open' && <span className="small muted">The salary for this month is in the books, so attendance cannot change.</span>}</div>
          <div className="table-wrap"><table className="bk-grid" style={{ minWidth: 760 }}>
            <thead><tr><th>Employee</th><th className="amt" style={{ width: 110 }}>Days paid</th><th className="amt" style={{ width: 90 }}>Loss of pay</th><th className="amt" style={{ width: 130 }}>TDS this month</th><th className="amt" style={{ width: 150 }}>Advance recovered</th><th className="amt" style={{ width: 130 }}>Gross</th><th className="amt" style={{ width: 130 }}>Net pay</th></tr></thead>
            <tbody>{lines.map(({ e, line }) => <tr key={e.id}>
              <td className="txt"><b>{e.name}</b><div className="tiny faint">{[e.code, e.designation].filter(Boolean).join(' · ')}</div></td>
              <td>{locked ? <div className="amt txt">{line.paidDays}</div> : <Num aria-label={`Days paid for ${e.name}`} value={row(e.id).paidDays ?? ''} placeholder={String(total)} onChange={(v) => set(e.id, { paidDays: v })} />}</td>
              <td className="amt">{line.lop ? <span style={{ color: 'var(--warn)' }}>{line.lop}</span> : <span className="faint">0</span>}</td>
              <td>{locked ? <div className="amt txt">{dash(line.tds)}</div> : <Money aria-label={`TDS for ${e.name}`} value={row(e.id).tds || 0} onChange={(v) => set(e.id, { tds: v })} />}</td>
              <td>{locked ? <div className="amt txt">{dash(line.advance)}</div> : <Money aria-label={`Advance recovered from ${e.name}`} value={row(e.id).advance || 0} onChange={(v) => set(e.id, { advance: v })} />}</td>
              <td className="amt">{inrP(line.gross)}</td><td className="amt"><b>{inrP(line.net)}</b></td></tr>)}
              <tr className="total"><td className="txt">Total</td><td className="amt">{lines.reduce((t, { line }) => t + line.paidDays, 0)}</td><td className="amt">{lines.reduce((t, { line }) => t + line.lop, 0)}</td><td className="amt">{inrP(lines.reduce((t, { line }) => t + line.tds, 0))}</td><td className="amt">{inrP(lines.reduce((t, { line }) => t + line.advance, 0))}</td><td className="amt">{inrP(lines.reduce((t, { line }) => t + line.gross, 0))}</td><td className="amt">{inrP(lines.reduce((t, { line }) => t + line.net, 0))}</td></tr>
            </tbody></table></div>
        </Tile>
      )}
      {!locked && staff.length > 0 && <div className="bk-bar"><span className="small muted">{changed ? 'Not saved yet' : sheet?.updatedAt ? `Saved ${fmtDate(new Date(sheet.updatedAt).toISOString().slice(0, 10))}` : 'Nothing entered: everyone is paid in full'}</span><span className="grow" /><Button onClick={() => nav(`/accounting/${eid}/salary`)}>Salary sheet</Button><Button variant="primary" icon={Save} disabled={!changed} onClick={() => run(() => api.erp.saveAttendance(eid, month, f), 'Attendance saved')}>Save</Button></div>}
      <Tile className="mt"><Note>Pay is in proportion to the days paid. PF is on the basic paid, ESI on gross when it is within the limit, and professional tax by the month’s gross. TDS under section 192 is what the employer has worked out for the year, spread over the months.</Note></Tile>
    </>
  )
}

// ───────────── salary sheet and posting ─────────────
export function SalarySheet() {
  const { eid, books, today, fy } = useBooks(); const api = useApi(); const nav = useNavigate()
  const edit = useCan('accounting.create')
  const { enter, dialog } = useEnter()
  const { months, month, setMonth } = useMonths()
  const [voucher, setVoucher] = useState(null)
  const sheet = SAL.sheetFor(books, eid, month)
  const stage = SAL.sheetStage(books, sheet)
  const built = useMemo(() => (stage.key === 'open' ? SAL.buildSheet(books, eid, month, sheet?.input || {}) : { month, lines: sheet.lines, totals: sheet.totals }), [books, eid, month, sheet, stage.key])
  const end = monthEnd(`${month}-01`)
  const [date, setDate] = useState(end > today ? today : end)
  useEffect(() => { setDate(end > today ? today : end) }, [end, today])
  const name = (id) => SAL.employeesOf(books, eid).find((e) => e.id === id)
  const T = built.totals
  const post = (action) => enter(() => api.erp.postSalary(eid, month, { date, action }), enteredText(`Salaries for ${fmtMonth(month)}`))
  const rows = built.lines.map((l) => ({ ...l, id: l.employeeId, e: name(l.employeeId) }))
  return (
    <>
      <Head title="Salary sheet" help="Everyone’s pay for the month with PF, ESI, professional tax and TDS, and the one journal that puts it in the books. Pay the net amount with a payment voucher against Salaries payable.">
        <Select aria-label="Month" value={month} onChange={setMonth} options={months.map((m) => [m, fmtMonth(m)])} />
      </Head>
      <div className="bk-stats">
        <Stat label="Gross pay" value={inrShort(T.gross / 100)} hint={`${built.lines.length} employee${built.lines.length === 1 ? '' : 's'}`} />
        <Stat label="Deductions" value={inrShort((T.pf + T.esi + T.pt + T.tds + T.advance) / 100)} hint="PF, ESI, PT, TDS, advances" />
        <Stat label="Net pay" value={inrShort(T.net / 100)} />
        <Stat label="Employer’s PF and ESI" value={inrShort((T.erPf + T.erEsi) / 100)} />
        <Stat label="Cost to company" value={inrShort((T.gross + T.erPf + T.erEsi) / 100)} />
      </div>
      <DataTable rows={rows} file={`salary-${month}`} empty="No employees in service this month" emptyHelp="Add them on the Employee Master." tools={<><Stage stage={stage} />{sheet?.journalId && <Button size="sm" icon={ScrollText} onClick={() => setVoucher(sheet.journalId)}>Voucher</Button>}{edit && stage.key === 'open' && <Button size="sm" icon={CalendarDays} onClick={() => nav(`/accounting/${eid}/attendance`)}>Attendance</Button>}</>}
        cols={[
          { h: 'Employee', c: (r) => <><b>{r.e?.name || '—'}</b><div className="tiny faint">{[r.e?.code, r.e?.designation].filter(Boolean).join(' · ')}</div></>, csv: (r) => r.e?.name || '' },
          { h: 'Days', amt: true, c: (r) => <>{r.paidDays}{r.lop ? <div className="tiny" style={{ color: 'var(--warn)' }}>{r.lop} LOP</div> : null}</>, csv: (r) => r.paidDays },
          { h: 'Basic', amt: true, c: (r) => inrP(r.basic), csv: (r) => (r.basic / 100).toFixed(2) }, { h: 'HRA', amt: true, c: (r) => dash(r.hra), csv: (r) => (r.hra / 100).toFixed(2) }, { h: 'Other', amt: true, c: (r) => dash(r.other), csv: (r) => (r.other / 100).toFixed(2) },
          { h: 'Gross', amt: true, c: (r) => <b>{inrP(r.gross)}</b>, csv: (r) => (r.gross / 100).toFixed(2) },
          { h: 'PF', amt: true, c: (r) => dash(r.pf), csv: (r) => (r.pf / 100).toFixed(2) }, { h: 'ESI', amt: true, c: (r) => dash(r.esi), csv: (r) => (r.esi / 100).toFixed(2) }, { h: 'PT', amt: true, c: (r) => dash(r.pt), csv: (r) => (r.pt / 100).toFixed(2) },
          { h: 'TDS', amt: true, c: (r) => dash(r.tds), csv: (r) => (r.tds / 100).toFixed(2) }, { h: 'Advance', amt: true, c: (r) => dash(r.advance), csv: (r) => (r.advance / 100).toFixed(2) },
          { h: 'Net pay', amt: true, c: (r) => <b>{inrP(r.net)}</b>, csv: (r) => (r.net / 100).toFixed(2) },
          { h: 'Employer PF + ESI', amt: true, c: (r) => dash(r.erPf + r.erEsi), csv: (r) => ((r.erPf + r.erEsi) / 100).toFixed(2) },
        ]}
        foot={(list) => <tr className="total"><td className="small">Total</td><td className="amt">{list.reduce((t, r) => t + r.paidDays, 0)}</td>{['basic', 'hra', 'other', 'gross', 'pf', 'esi', 'pt', 'tds', 'advance', 'net'].map((k) => <td key={k} className="amt">{inrP(list.reduce((t, r) => t + r[k], 0))}</td>)}<td className="amt">{inrP(list.reduce((t, r) => t + r.erPf + r.erEsi, 0))}</td></tr>} />
      {built.lines.length > 0 && stage.key === 'open' && (
        <div className="bk-two mt">
          <Tile title="Journal this makes"><EntryPreview build={() => { const b = { ...books, accounts: [...books.accounts] }; SAL.ensureSalaryLedgers(b, eid); return SAL.buildSalaryJournal(b, eid, built, date) }} /></Tile>
          <div className="col gap">
            {edit && <Tile title="Put it in the books">
              <Field label="Date of entry" hint="usually the last day of the month"><DateInput value={date} min={`${month}-01`} max={today > fy.end ? fy.end : today} onChange={setDate} /></Field>
              <div className="row gap-s mt"><span className="grow" /><EntryButtons draft={false} onSave={post} /></div>
            </Tile>}
            <Tile><Note>Salaries and the employer’s contributions are expenses; PF, ESI, professional tax and TDS become dues to pay by their due dates; net pay sits in Salaries payable until the bank payment. Reverse the voucher to change a posted month.</Note></Tile>
          </div>
        </div>
      )}
      {sheet?.journalId && stage.key !== 'open' && <Tile className="mt"><div className="row gap"><span className="small">{stage.key === 'done' ? 'In the books from' : 'Waiting for a second person to approve it, dated'} {fmtDate(sheet.date)}: <button type="button" className="bk-link" onClick={() => setVoucher(sheet.journalId)}>{books.journals.find((j) => j.id === sheet.journalId)?.number || 'open the voucher'}</button></span><span className="grow" />{edit && stage.key === 'done' && <Button size="sm" onClick={() => nav(`/accounting/${eid}/voucher?type=payment`)}>Pay salaries</Button>}</div></Tile>}
      {voucher && <VoucherDrawer id={voucher} onClose={() => setVoucher(null)} />}
      {dialog}
    </>
  )
}
