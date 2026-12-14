// Messages from the super admin, and the managing partner's plan reminder, at the top of the app.
// Each can be closed; the plan reminder is back the next day.
import { useState } from 'react'
import { CloudOff, Megaphone, X } from 'lucide-react'
import { useRefusals, useSaving, useSession, useToday } from '../store/hooks.ts'
import { planWarning } from '../domain/platform.ts'
import { IconButton } from '../components/ui.tsx'

const KEY = 'caos.closedNotices'
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] } }

// The server cannot be reached: what people do meanwhile waits in this tab.
export function SavingBar() {
  useRefusals()
  const { pending, offline } = useSaving()
  if (!offline) return null
  return <div className="notice-bar" role="status"><CloudOff size={15} /><span className="grow">Cannot reach the server. {pending ? `${pending} change${pending > 1 ? 's are' : ' is'} not saved yet. Keep this tab open; it keeps trying.` : 'Trying again…'}</span></div>
}

export default function NoticeBar() {
  const { announcements = [], plan } = useSession(); const today = useToday()
  const [closed, setClosed] = useState(read)
  const warning = planWarning(plan, today)
  const list = [...(warning ? [{ id: `plan ${today}`, message: warning }] : []), ...announcements].filter((n) => !closed.includes(n.id))
  const close = (id) => {
    const next = [...read(), id].slice(-30); setClosed(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode */ }
  }
  return list.map((n) => <div key={n.id} className="notice-bar" role="status"><Megaphone size={15} /><span className="grow">{n.message}</span><IconButton icon={X} label="Close message" className="sm" onClick={() => close(n.id)} /></div>)
}
