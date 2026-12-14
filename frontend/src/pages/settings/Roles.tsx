// Settings → Roles & permissions: the firm's roles on the left, and on the right one switch per module of the app.
// A switch turns a module's group of permissions on or off (domain/roleModules.ts); "Details" shows each permission.
// Saved for this firm only. With the backend only the managing partner changes roles (backend/src/workspace/guard.ts).
import { useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Pencil, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../../store/hooks.ts'
import { SERVER } from '../../lib/server.ts'
import { Button, Chip, Field, Modal, Toggle } from '../../components/ui.tsx'
import { can, ROLES, STAFF_ROLES, STAFF_BASE, ALL_PERMS, ROLE_SCOPES, PARTNER_LOCKED_PERMS, PARTNER_ONLY_PERMS } from '../../domain/rbac.ts'
import { MODULES, PERM_NAMES, isChanged, mayChange, moduleOn, resetPerms, samePerms, setAll, setModule } from '../../domain/roleModules.ts'
import '../../styles/roles.css'

const GROUPS: [string, string[]][] = [['Leadership', ['partner', 'ca']], ['Management', ['manager', 'senior']], ['Staff', ['article']], ['Support teams', ['hr', 'admin', 'billing']]]
const STAFF_PERMS = ALL_PERMS.filter((p) => !['portal.use', 'support.console'].includes(p))
const scopeName = (k) => ROLE_SCOPES.find(([s]) => s === k)?.[1] || k

export default function Roles() {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const [sel, setSel] = useState('article')
  const [draft, setDraft] = useState(null) // { role, perms } while there are unsaved changes
  const [open, setOpen] = useState(null) // the module whose details are shown
  const [modal, setModal] = useState(null)
  const role = ROLES[sel] ? sel : STAFF_ROLES[0]
  const saved = ROLES[role].perms
  const perms = draft?.role === role ? draft.perms : saved
  const dirty = draft?.role === role && !samePerms(draft.perms, saved)
  const isPartner = user.role === 'partner'
  // With the backend the server takes changes from the managing partner only.
  const editable = can(user, 'settings.users') && (!SERVER || isPartner) && (role !== 'partner' || isPartner)
  const ok = (p) => editable && mayChange(user, role, p)
  const set = (next) => setDraft({ role, perms: next })
  const groups = useMemo<[string, string[]][]>(() => {
    const known = GROUPS.flatMap(([, keys]) => keys)
    const added = STAFF_ROLES.filter((r) => !known.includes(r))
    return [...GROUPS.map(([g, keys]) => [g, keys.filter((k) => ROLES[k])] as [string, string[]]), ...(added.length ? [['Added roles', added]] : []) as [string, string[]][]]
  }, [db]) // eslint-disable-line react-hooks/exhaustive-deps
  const staffOn = (r) => db.users.filter((u) => u.role === r && u.active !== false).length

  const choose = (r) => {
    if (r === role) return
    if (dirty && !confirm(`Your changes to ${ROLES[role].label} are not saved. Leave them?`)) return
    setDraft(null); setOpen(null); setSel(r)
  }
  const save = () => {
    const res = run(() => api.admin.updateRole(role, { perms: draft.perms }), `${ROLES[role].label}: permissions saved`)
    if (res !== undefined) setDraft(null)
  }
  const onCount = MODULES.filter((m) => moduleOn(perms, m)).length
  const who = SERVER ? 'the managing partner' : 'a partner'

  return (
    <div className="roles">
      <aside className="tile roles-list" aria-label="Roles">
        {groups.map(([g, keys]) => keys.length > 0 && (
          <div key={g}>
            <div className="roles-group">{g}</div>
            {keys.map((r) => (
              <button key={r} type="button" className={`roles-item ${r === role ? 'on' : ''}`} aria-current={r === role} onClick={() => choose(r)} title={ROLES[r].label}>
                <span className="grow ellipsis">{ROLES[r].label}</span>
                {ROLES[r].custom ? <Chip tone="info">Added</Chip> : isChanged(r, ROLES[r].perms) && <Chip tone="risk">Custom</Chip>}
                <span className="tiny faint" title="Active staff with this role">{staffOn(r)}</span>
              </button>
            ))}
          </div>
        ))}
        {!SERVER && can(user, 'settings.users') && <Button size="sm" variant="ghost" className="roles-add" icon={Plus} onClick={() => setModal({})}>Add role</Button>}
      </aside>

      <section className="tile roles-main">
        <header className="roles-head">
          <div className="grow">
            <h3 className="row gap-s">{ROLES[role].label}{!SERVER && editable && <button type="button" className="icon-btn sm" title="Rename or change what it sees" onClick={() => setModal({ roleKey: role })}><Pencil size={13} /></button>}</h3>
            <div className="tiny muted">Sees: {scopeName(ROLES[role].scope)} · {staffOn(role)} active staff · {onCount} of {MODULES.length} modules on</div>
          </div>
          <div className="row gap-s wrap">
            <Button size="sm" disabled={!editable} onClick={() => set(setAll(perms, role, true, user))}>Select all</Button>
            <Button size="sm" disabled={!editable} onClick={() => set(setAll(perms, role, false, user))}>Deselect all</Button>
            <Button size="sm" icon={RotateCcw} disabled={!editable || ROLES[role].custom} title="Back to the built-in permissions" onClick={() => set(resetPerms(perms, role, user))}>Reset</Button>
            <Button size="sm" variant="primary" icon={Save} disabled={!dirty} onClick={save}>Save</Button>
          </div>
        </header>
        {!editable && <p className="roles-note tiny">{role === 'partner' && !isPartner ? 'Only the managing partner can change this role.' : `Only ${who} can change roles. You can see what each role may do.`}</p>}
        {dirty && <p className="roles-note tiny warn">Not saved yet. Press Save to apply this to everyone with this role.</p>}

        <div className="roles-grid">
          {MODULES.map((m) => {
            const on = moduleOn(perms, m); const has = m.perms.filter((p) => perms.includes(p)).length
            const locked = !m.perms.some(ok)
            const shown = open === m.key
            return (
              <div key={m.key} className={`roles-card ${on ? 'on' : ''} ${shown ? 'open' : ''}`}>
                <div className="row">
                  <div className="grow">
                    <div className="roles-name">{m.label}</div>
                    <div className="tiny faint">{m.note}</div>
                  </div>
                  <Toggle on={on} disabled={locked} label={`${m.label} for ${ROLES[role].label}`} onChange={(v) => set(setModule(perms, role, m, v, user))} />
                </div>
                {m.perms.length > 1 && (
                  <button type="button" className="roles-more tiny" aria-expanded={shown} onClick={() => setOpen(shown ? null : m.key)}>
                    {has} of {m.perms.length} allowed {shown ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                )}
                {shown && (
                  <div className="roles-perms">
                    {m.perms.map((p) => (
                      <label key={p} className={`row gap-s small ${ok(p) ? '' : 'faint'}`} title={ok(p) ? p : `${p}: ${role === 'partner' && PARTNER_LOCKED_PERMS.includes(p) ? 'a partner always keeps this' : `only ${who} can change this`}`}>
                        <input type="checkbox" checked={perms.includes(p)} disabled={!ok(p)} onChange={(e) => set(e.target.checked ? [...perms, p] : perms.filter((x) => x !== p))} />
                        {PERM_NAMES[p] || p}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <p className="roles-foot tiny faint">
          A switch turns on what this role usually has in that module; use “allowed” to choose each permission. Saved changes apply to everyone with the role,
          and people who are signed in see them within a few seconds. {SERVER ? 'They apply to your firm only. ' : ''}Every change is in the Audit log.
        </p>
      </section>
      {modal && <RoleModal roleKey={modal.roleKey || null} onClose={() => setModal(null)} onCreated={(k) => { setDraft(null); setSel(k) }} />}
    </div>
  )
}

/* ---------- Demo only: add a role, or rename one and change which clients it sees ---------- */
const GROUP_LABELS = Object.fromEntries(MODULES.flatMap((m) => m.perms.map((p) => [p, m.label])))
function RoleModal({ roleKey = null, onClose, onCreated }: { roleKey?: any; onClose: any; onCreated: any }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun()
  const existing = roleKey ? ROLES[roleKey] : null
  const isPartner = user.role === 'partner'
  const templateRoles = STAFF_ROLES.filter((r) => isPartner || r !== 'partner')
  const scopeOpts = ROLE_SCOPES.filter(([k]) => isPartner || k !== 'firm' || existing?.scope === 'firm')
  const [f, setF] = useState(() => ({ label: existing?.label || '', short: existing?.short || '', scope: existing?.scope || 'assigned', copyFrom: '', perms: existing ? [...existing.perms] : [...STAFF_BASE] }))
  const applyTemplate = (k) => {
    const tpl = ROLES[k]?.perms || STAFF_BASE
    setF((prev) => ({ ...prev, copyFrom: k, scope: (ROLES[k]?.scope === 'firm' && !isPartner) ? 'team' : (ROLES[k]?.scope || prev.scope), perms: isPartner ? [...tpl] : tpl.filter((p) => !PARTNER_ONLY_PERMS.includes(p)) }))
  }
  const save = () => {
    if (existing) {
      if (run(() => api.admin.updateRole(roleKey, { label: f.label, short: f.short, scope: f.scope }), `Updated ${f.label.trim()}`) !== undefined) onClose()
      return
    }
    const id = run(() => api.admin.createRole({ label: f.label, short: f.short, scope: f.scope, perms: f.perms, copyFrom: f.copyFrom }), `Role added: ${f.label.trim()}`)
    if (id) { onCreated(id); onClose() }
  }
  const assigned = roleKey ? db.users.filter((u) => u.role === roleKey).length : 0
  const remove = () => { if (run(() => api.admin.deleteRole(roleKey), `Deleted role ${existing?.label}`)) { onCreated('article'); onClose() } }
  const listed = STAFF_PERMS.filter((p) => f.perms.includes(p))
  return (
    <Modal
      title={existing ? `Edit role: ${existing.label}` : 'Add a role'}
      onClose={onClose}
      footer={<>
        {existing?.custom && <Button variant="danger" icon={Trash2} disabled={assigned > 0} title={assigned > 0 ? 'Move staff to another role first' : ''} onClick={remove}>Delete role</Button>}
        <span className="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!f.label.trim()} onClick={save}>{existing ? 'Save' : 'Add role'}</Button>
      </>}
    >
      <div className="form-grid">
        <Field label="Role name"><input className="input" placeholder="e.g. GST Compliance Lead" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
        <Field label="Short name"><input className="input" placeholder="e.g. GST Lead" maxLength={22} value={f.short} onChange={(e) => setF({ ...f, short: e.target.value })} /></Field>
        <Field label="Which clients it sees"><select className="select" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}>{scopeOpts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {!existing && (
          <Field label="Start with the permissions of">
            <select className="select" value={f.copyFrom} onChange={(e) => applyTemplate(e.target.value)}>
              <option value="">Basic staff (own day only)</option>
              {templateRoles.map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
            </select>
          </Field>
        )}
      </div>
      {!existing && <p className="tiny faint mt-s"><Check size={11} /> {listed.length} permissions to start with{listed.length ? ` in ${[...new Set(listed.map((p) => GROUP_LABELS[p]))].join(', ')}` : ''}. Change them with the switches after adding the role.</p>}
    </Modal>
  )
}
