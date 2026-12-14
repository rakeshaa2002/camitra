// Who looks after a client: choose the junior and the partner. The senior and manager are the ones the junior reports to.
import { useState } from 'react'
import { useApi, useDb, useRun } from '../store/hooks.ts'
import { handlerOf, reviewPath, workers } from '../domain/route.ts'
import { withPreparer } from '../store/api/helpers.ts'
import { isOpen } from '../domain/tasks.ts'
import { ROLES } from '../domain/rbac.ts'
import ReviewPath from './ReviewPath.tsx'
import { Button, Field, Modal } from './ui.tsx'

export const partnersOf = (db) => db.users.filter((u) => ['partner', 'ca'].includes(u.role) && u.active !== false)
// Today's path for new work on this client.
export function clientPath(db, entityId, { preparerId = handlerOf(db, entityId), partnerId = null } = {}) {
  const team = db.engagements.find((g) => g.entityId === entityId && g.status === 'active')?.team || {}
  return { assigneeId: preparerId, ...reviewPath(db, { assigneeId: preparerId, entityId, team: { ...withPreparer(db, team, preparerId), ...(partnerId ? { approver: partnerId } : {}) } }) }
}

export function TeamFields({ value, onChange, anyJunior = false }: { value: any; onChange: any; anyJunior?: boolean }) {
  const { db } = useDb()
  return (
    <div className="form-grid">
      <Field label="Junior / article"><select className="select" value={value.preparerId} onChange={(e) => onChange({ ...value, preparerId: e.target.value })}>{anyJunior && <option value="">Choose for me</option>}{workers(db).map((u) => <option key={u.id} value={u.id}>{u.name} · {ROLES[u.role]?.short}</option>)}</select></Field>
      <Field label="Partner for this file"><select className="select" value={value.partnerId} onChange={(e) => onChange({ ...value, partnerId: e.target.value })}>{anyJunior && <option value="">Choose for me</option>}{partnersOf(db).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
    </div>
  )
}

export function ClientTeamModal({ entity, onClose }: { entity: any; onClose: any }) {
  const { db } = useDb(); const api = useApi(); const run = useRun()
  const now = clientPath(db, entity.id)
  const [f, setF] = useState({ preparerId: now.assigneeId, partnerId: now.reviewers.ca || entity.partnerId })
  const [move, setMove] = useState(true)
  const open = db.tasks.filter((t) => t.entityId === entity.id && isOpen(t) && !['ready_for_review', 'approved'].includes(t.status)).length
  const save = () => { if (run(() => api.clients.setTeam(entity.id, { ...f, moveTasks: move }), (r) => (r.moved ? `Saved. ${r.moved} open task${r.moved === 1 ? '' : 's'} moved` : 'Saved')) !== undefined) onClose() }
  return (
    <Modal title={`Who looks after ${entity.tradeName}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <TeamFields value={f} onChange={setF} />
      <p className="small muted mt">The client’s documents and messages go to the junior. Finished work goes this way:</p>
      <ReviewPath {...clientPath(db, entity.id, f)} chat={false} />
      <p className="tiny faint mt-s">The senior and manager come from “Reports to” in Settings, under staff.</p>
      {open > 0 && <label className="row small mt"><input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />Also move the open tasks of the present junior</label>}
    </Modal>
  )
}
