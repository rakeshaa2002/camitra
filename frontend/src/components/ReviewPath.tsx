// The people on a piece of work, in the order it goes through them, each with a button to message them.
import { useNavigate } from 'react-router-dom'
import { ChevronRight, CheckCircle2, MessagesSquare } from 'lucide-react'
import { useApi, useDb, useRun, useSession } from '../store/hooks.ts'
import { can } from '../domain/rbac.ts'
import { chatLink } from '../domain/chat.ts'
import { userName } from '../state/selectors.ts'
import { Avatar } from './ui.tsx'

export const STEP_NAME = { senior: 'Senior', manager: 'Manager', ca: 'Partner' }

// `level`: the step it is waiting at now (-1 = with the person doing it). `chat` off: names only, for forms.
export default function ReviewPath({ assigneeId, chain = [], reviewers = {}, approvals = [], level = null, chat = true }: { assigneeId?: any; chain?: any; reviewers?: any; approvals?: any; level?: any; chat?: boolean }) {
  const { db } = useDb(); const { user } = useSession(); const api = useApi(); const run = useRun(); const nav = useNavigate()
  const people = [{ id: assigneeId, step: 'Does the work' }, ...chain.map((l) => ({ id: approvals.find((a) => a.level === l)?.by || reviewers[l], step: STEP_NAME[l], done: approvals.some((a) => a.level === l) }))]
  const message = (id) => { const room = run(() => api.practice.openDm(id)); if (room) nav(chatLink(room)) }
  return (
    <div className="rv-path">
      {people.map((p, i) => (
        <span key={i} className="row gap-s">
          {i > 0 && <ChevronRight size={14} className="faint" />}
          <span className={`rv-who ${level === i - 1 ? 'on' : ''}`}>
            <Avatar name={p.id ? userName(db, p.id) : '?'} size={24} />
            <span><b className="small">{p.id ? userName(db, p.id) : 'Not chosen'}</b><span className="tiny muted">{p.step}{p.done && <CheckCircle2 size={11} style={{ color: 'var(--ok)', marginLeft: 3, verticalAlign: -1 }} />}</span></span>
            {chat && p.id && p.id !== user.id && can(user, 'chat.use') && db.users.some((u) => u.id === p.id && u.active !== false) && <button type="button" className="icon-btn" title={`Message ${userName(db, p.id)}`} aria-label={`Message ${userName(db, p.id)}`} onClick={() => message(p.id)}><MessagesSquare size={14} /></button>}
          </span>
        </span>
      ))}
    </div>
  )
}
