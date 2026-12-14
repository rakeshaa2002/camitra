import { useCallback, useEffect, useState } from 'react'
import { NavLink, Navigate, useParams } from 'react-router-dom'
import { Download, KeyRound, Plus, Search, Smartphone, UserCheck, UserX } from 'lucide-react'
import { useDb, useSession, useStaffChange, useToast } from '../../store/hooks.ts'
import { server, SERVER } from '../../lib/server.ts'
import RowMenu from '../../components/RowMenu.tsx'
import SignInLink from '../../components/SignInLink.tsx'
import { PageHeader, Tile, Chip, Button, Field, Toggle, Empty, Avatar, Updated, Modal } from '../../components/ui.tsx'
import { can, ROLES, STAFF_ROLES } from '../../domain/rbac.ts'
import Roles from './Roles.tsx'
import { userName } from '../../state/selectors.ts'
import { fmtDate, fmtTime, isoOfMs } from '../../lib/dates.ts'
import { toCsv, download } from '../../lib/csv.ts'

const defaultTeamFor = (role) => (['hr', 'admin', 'billing'].includes(role) ? 'Admin' : role === 'partner' ? 'Leadership' : role === 'ca' ? 'Audit' : 'Tax')
// The server lets HR and Admin manage everyone except partners.
const mayGrant = (user, role) => user.role === 'partner' || !(SERVER ? ['partner', 'ca'] : ['partner']).includes(role)
// A staff record as the server stores it.
// Juniors report to a senior, seniors to a manager. Finished work goes up the same line.
const bosses = (db) => ['partner', 'ca', 'manager', 'senior'].flatMap((r) => db.users.filter((u) => u.role === r && u.active !== false))
const forServer = (db, p) => ({ name: p.name, email: p.email, phone: p.phone || '', role: p.role, title: p.title || '', team: p.team || '', branchId: p.branchId || '', managerId: db.users.find((u) => u.id === p.managerId)?.serverId || null, mfaRequired: !!p.mfa })

/* ---------- Add staff modal ---------- */
function AddStaffModal({ onClose, onLink }: { onClose: any; onLink: any }) {
  const { db } = useDb(); const { user } = useSession(); const change = useStaffChange()
  const branches = db.firm.branches || []
  const roleOpts = STAFF_ROLES.filter((r) => mayGrant(user, r))
  const managers = bosses(db)
  const [f, setF] = useState({ name: '', email: '', phone: '', role: roleOpts.includes('article') ? 'article' : (roleOpts[0] || 'senior'), title: '', team: 'Tax', managerId: managers[0]?.id || '', branchId: branches[0]?.id || '', mfa: false })
  const mfaEnforced = !!db.settings.security?.mfaRoles?.includes(f.role)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const person = { ...f, title: f.title.trim() || ROLES[f.role].label, managerId: f.managerId || null, branchId: f.branchId || branches[0]?.id || '', mfa: mfaEnforced || f.mfa }
    setSaving(true)
    const done = await change((a) => a.admin.addUser(person), (s) => s.addUser(forServer(db, person)), `Staff added: ${f.name.trim()}`)
    setSaving(false)
    if (done?.reply) onLink({ name: f.name.trim(), email: f.email.trim(), token: done.reply.inviteToken })
    if (done?.reply || done?.result) onClose()
  }
  return (
    <Modal title="Add staff member" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={saving || !f.name.trim() || !f.email.trim()} onClick={save}>Add staff</Button></>}>
      <div className="form-grid">
        <Field label="Full name"><input className="input" placeholder="e.g. Rohan Deshmukh" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Work email"><input className="input" type="email" placeholder="rohan@yourfirm.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><input className="input" placeholder="98XXXXXXXX" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Role"><select className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, team: defaultTeamFor(e.target.value) })}>{roleOpts.map((r) => <option key={r} value={r}>{ROLES[r]?.label || r}</option>)}</select></Field>
        <Field label="Designation / title"><input className="input" placeholder={ROLES[f.role]?.label} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Team"><select className="select" value={f.team} onChange={(e) => setF({ ...f, team: e.target.value })}>{['Tax', 'Audit', 'Leadership', 'Admin'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Reports to"><select className="select" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}><option value="">—</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        <Field label="Branch"><select className="select" value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      </div>
      <label className="row small mt"><Toggle on={mfaEnforced || f.mfa} disabled={mfaEnforced} label="MFA" onChange={(v) => setF({ ...f, mfa: v })} /> Require MFA sign-in{mfaEnforced ? ' (mandatory for this role)' : ''}</label>
    </Modal>
  )
}

/* ---------- Staff accounts ---------- */
function Users() {
  const { db } = useDb(); const { user } = useSession()
  const [addOpen, setAddOpen] = useState(false)
  const staff = db.users.filter((u) => !['client', 'support'].includes(u.role))
  const managers = bosses(db)
  const roleChoices = (u) => STAFF_ROLES.filter((r) => mayGrant(user, r) || r === u.role)
  const isPartner = user.role === 'partner'

  // Sign-in accounts on the server, by server id
  const toast = useToast(); const { refresh } = useSession(); const staffChange = useStaffChange()
  const [accounts, setAccounts] = useState(null); const [link, setLink] = useState(null)
  const load = useCallback(async () => { if (SERVER) try { setAccounts(Object.fromEntries((await server.users()).users.map((a) => [a.id, a]))) } catch (e) { toast(e.message, 'bad') } }, [toast])
  useEffect(() => { load() }, [load])
  const onServer = (u, patch) => (s) => u.serverId && s.updateUser(u.serverId, patch)
  const save = async (u, local, patch, ok) => { await staffChange(local, onServer(u, patch), ok); load() }
  const ask = async (fn, ok?) => { try { const r = await fn(); if (ok) toast(ok); await refresh(); load(); return r } catch (e) { toast(e.message, 'bad'); return null } }
  const newLink = async (u, fn) => { const r = await ask(fn); if (r) setLink({ name: u.name, email: u.email, token: r.inviteToken }) }
  const locked = (u) => u.active === false || (SERVER && !mayGrant(user, u.role))
  const menu = (u) => {
    if (!SERVER || !accounts || u.id === user.id || !mayGrant(user, u.role)) return []
    const a = accounts[u.serverId]
    if (!a) return u.active === false ? [] : [{ label: 'Create sign-in', icon: UserCheck, onClick: () => newLink(u, () => server.addUser(forServer(db, u))) }]
    if (!a.active) return [{ label: 'Turn sign-in back on', icon: UserCheck, onClick: () => ask(() => server.updateUser(a.id, { active: true }), `${u.name} can sign in again`) }]
    const reset = (mfa) => () => { if (a.invited || confirm(`${u.name} will be signed out and must choose a new password${mfa ? ' and set up the authenticator again' : ''}. Continue?`)) newLink(u, () => server.resetAccess(a.id, mfa)) }
    return [{ label: 'New sign-in link', icon: KeyRound, onClick: reset(false) }, ...(a.mfaEnabled ? [{ label: 'Lost phone: reset authenticator', icon: Smartphone, onClick: reset(true) }] : []),
      { label: 'Turn sign-in off', icon: UserX, onClick: () => { if (confirm(`${u.name} will be signed out now and cannot sign in until you turn it back on. Their work and records stay.`)) ask(() => server.updateUser(a.id, { active: false }), `${u.name} can no longer sign in`) } }]
  }
  const status = (u) => {
    const a = accounts?.[u.serverId]
    if (u.active === false) return <Chip>{SERVER && !(db.exits || []).some((x) => x.userId === u.id && x.status === 'closed') ? 'Sign-in off' : 'Exited'}</Chip>
    if (accounts && !a) return <Chip tone="warn">No sign-in</Chip>
    return a?.invited ? <Chip tone="info">Invited</Chip> : <Chip tone="ok" dot>Active</Chip>
  }

  return (
    <div className="col gap-l">
      <Tile title={`Staff accounts (${staff.filter((u) => u.active !== false).length} active)`} action={<Button size="sm" variant="primary" icon={Plus} onClick={() => setAddOpen(true)}>Add staff</Button>} pad={false}>
        <div className="table-wrap"><table className="table dense"><thead><tr><th>Person</th><th>Role</th><th>Reports to</th><th>Branch</th><th>MFA</th><th>Status</th>{SERVER && <th />}</tr></thead>
          <tbody>{staff.map((u) => (
            <tr key={u.id} style={{ opacity: u.active === false ? 0.55 : 1 }}>
              <td className="small"><div className="row"><Avatar name={u.name} size={24} /><div><b>{u.name}</b><div className="tiny faint">{u.email}</div></div></div></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.role} disabled={locked(u) || u.id === user.id || (u.role === 'partner' && !isPartner)} onChange={(e) => save(u, (a) => a.admin.updateUser(u.id, { role: e.target.value }), { role: e.target.value }, `Role changed to ${ROLES[e.target.value]?.short || e.target.value} — audited`)}>{roleChoices(u).map((r) => <option key={r} value={r}>{ROLES[r]?.label || r}</option>)}</select></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.managerId || ''} disabled={locked(u)} onChange={(e) => save(u, (a) => a.admin.updateUser(u.id, { managerId: e.target.value || null }), { managerId: db.users.find((m) => m.id === e.target.value)?.serverId || null }, 'Reporting line updated')}><option value="">—</option>{managers.filter((m) => m.id !== u.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></td>
              <td><select className="select" style={{ width: 'auto' }} value={u.branchId || db.firm.branches[0].id} disabled={locked(u)} onChange={(e) => save(u, (a) => a.admin.setUserBranch(u.id, e.target.value), { branchId: e.target.value }, 'Branch updated')}>{db.firm.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></td>
              <td><Toggle on={!!u.mfa || db.settings.security.mfaRoles.includes(u.role)} disabled={db.settings.security.mfaRoles.includes(u.role) || locked(u) || (SERVER && u.id === user.id)} label="MFA" onChange={(v) => save(u, (a) => a.admin.updateUser(u.id, { mfa: v }), { mfaRequired: v }, v ? 'MFA required for this user' : 'MFA no longer required')} /></td>
              <td>{status(u)}</td>
              {SERVER && <td><RowMenu label={`Sign-in options for ${u.name}`} items={menu(u)} /></td>}
            </tr>))}</tbody></table></div>
        <p className="tiny faint" style={{ padding: '8px 14px' }}>You cannot change your own role. {SERVER ? 'Only the managing partner can manage partner accounts. Changing a role or MFA signs the person out.' : 'Only partners can grant or add the partner role.'} Roles with mandatory MFA show the toggle locked on. {SERVER ? 'When someone leaves, use HRMS → Team → Exits. To cut off access at once, use ⋮ → Turn sign-in off.' : 'Exits go through HRMS → Exit handover so work is transferred first.'}</p>
      </Tile>

      {addOpen && <AddStaffModal onClose={() => setAddOpen(false)} onLink={(l) => { setLink(l); load() }} />}
      {link && <SignInLink {...link} onClose={() => setLink(null)} />}
    </div>
  )
}

/* ---------- Audit log ---------- */
function Audit() {
  const { db } = useDb()
  const [q, setQ] = useState(''); const [actor, setActor] = useState(''); const [date, setDate] = useState('')
  const rows = db.audit.filter((a) => {
    if (actor && a.actorId !== actor) return false
    if (date && isoOfMs(a.at) !== date) return false
    if (!q) return true
    const who = userName(db, a.actorId)
    const client = a.entityId ? (db.entities.find((e) => e.id === a.entityId)?.tradeName || '') : ''
    return `${a.summary} ${who} ${client}`.toLowerCase().includes(q.toLowerCase())
  })
  const shown = rows.slice(0, 300)
  const exp = () => download(`audit-${isoOfMs(Date.now())}.csv`, toCsv([
    ['Date', 'Time', 'Who', 'Role', 'What they did', 'Client'],
    ...rows.map((a) => [
      fmtDate(isoOfMs(a.at)),
      fmtTime(a.at),
      userName(db, a.actorId),
      ROLES[a.actorRole]?.short || a.actorRole,
      a.summary,
      a.entityId ? db.entities.find((e) => e.id === a.entityId)?.tradeName || a.entityId : '',
    ]),
  ]))
  const actors = [...new Set(db.audit.map((a) => a.actorId))]
  return (
    <>
      <div className="row wrap mb">
        <div className="search-pill" style={{ maxWidth: 320 }}><Search size={15} /><input style={{ border: 0, outline: 0, background: 'transparent', flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search activity or staff..." /></div>
        <select className="select" style={{ width: 'auto' }} value={actor} onChange={(e) => setActor(e.target.value)}><option value="">Everyone</option>{actors.map((a) => <option key={a} value={a}>{userName(db, a)}</option>)}</select>
        <input type="date" className="select" style={{ width: 'auto' }} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Filter by date" />
        {date && <Button size="sm" ghost onClick={() => setDate('')}>Clear date</Button>}
        <span className="grow" />
        <Updated extra={`${rows.length} logs`} />
        <Button size="sm" icon={Download} onClick={exp}>CSV</Button>
      </div>
      <Tile pad={false}>
        <div className="table-wrap" style={{ maxHeight: '68vh', overflowY: 'auto' }}>
          <table className="table dense">
            <thead><tr><th>Date</th><th>Time</th><th>Who</th><th>What they did</th></tr></thead>
            <tbody>
              {!shown.length ? (
                <tr><td colSpan={4} className="center muted" style={{ padding: 24 }}>No matching activity logs</td></tr>
              ) : shown.map((a) => (
                <tr key={a.id}>
                  <td className="small nowrap">{fmtDate(isoOfMs(a.at))}</td>
                  <td className="small nowrap mono">{fmtTime(a.at)}</td>
                  <td className="small nowrap"><b>{userName(db, a.actorId)}</b><div className="tiny faint">{ROLES[a.actorRole]?.short || a.actorRole}</div></td>
                  <td className="small">{a.summary}{a.entityId && <div className="tiny faint">{db.entities.find((e) => e.id === a.entityId)?.tradeName}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Tile>
      <p className="tiny faint mt">Showing latest {shown.length} activity logs. Export CSV for the full record.</p>
    </>
  )
}

const TABS: [path: string, label: string, ok: (u: any) => boolean, ...rest: any[]][] = [
  ['', 'Staff', (u) => can(u, 'settings.users'), Users],
  ['roles', 'Roles & permissions', (u) => can(u, 'settings.users'), Roles],
  ['audit', 'Audit log', (u) => can(u, 'audit.view'), Audit],
]

export default function Settings() {
  const { user } = useSession()
  const raw = (useParams()['*'] || '').split('/')[0]
  if (['firm', 'branches', 'billing', 'alerts', 'comms', 'rules', 'security', 'portal', 'support', 'data', 'general'].includes(raw)) return <Navigate to="/settings" replace />
  const sub = raw === 'users' ? '' : raw
  const tabs = TABS.filter(([, , ok]) => ok(user))
  const cur = tabs.find(([k]) => k === sub) || (sub === '' ? tabs[0] : null)
  const View = cur?.[3]
  return (
    <>
      <PageHeader title="Settings" subtitle="Staff accounts, what each role may do, and who did what." />
      <div className="tabs mb">{tabs.map(([k, label]) => <NavLink key={k} to={k ? `/settings/${k}` : '/settings'} end className={() => (cur?.[0] === k ? 'active' : '')}>{label}</NavLink>)}</div>
      <div className="page-enter" key={sub}>{View ? <View /> : <Empty title="Not available for your role" />}</div>
    </>
  )
}
