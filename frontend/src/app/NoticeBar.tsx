// Messages from the super admin, and the managing partner's plan reminder, at the top of the app.
// Each can be closed; the plan reminder is back the next day.
import { useEffect, useState } from 'react'
import { CloudOff, Megaphone, RefreshCw, X } from 'lucide-react'
import { useRefusals, useSaving, useSession, useToday } from '../store/hooks.ts'
import { planWarning } from '../domain/platform.ts'
import { Button, IconButton } from '../components/ui.tsx'

const KEY = 'caos.closedNotices'
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] } }

// The server cannot be reached: what people do meanwhile waits in this tab.
export function SavingBar() {
  useRefusals()
  const { pending, offline } = useSaving()
  if (!offline) return null
  return <div className="notice-bar" role="status"><CloudOff size={15} /><span className="grow">Cannot reach the server. {pending ? `${pending} change${pending > 1 ? 's are' : ' is'} not saved yet. Keep this tab open; it keeps trying.` : 'Trying again…'}</span></div>
}

// A new version of the app was put online while this tab was open. The tab keeps running the old one until it reloads,
// and old and new versions may not work together (calls, for one), so offer the reload.
const appFile = (html) => html?.match(/assets\/index-[\w-]+\.js/)?.[0] || null
export function UpdateBar() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const mine = appFile(document.querySelector('script[type="module"][src*="assets/index-"]')?.getAttribute('src'))
    if (!mine) return // the development server
    let stop = false
    const check = async () => {
      if (document.hidden) return
      try { const live = appFile(await (await fetch('./', { cache: 'no-store' })).text()); if (!stop && live && live !== mine) setReady(true) } catch { /* offline: try later */ }
    }
    const timer = setInterval(check, 2 * 60 * 1000)
    document.addEventListener('visibilitychange', check)
    return () => { stop = true; clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [])
  if (!ready) return null
  return <div className="notice-bar" role="status"><RefreshCw size={15} /><span className="grow">A new version of the app is ready. Reload to use it; your saved work stays.</span><Button size="sm" onClick={() => location.reload()}>Reload</Button></div>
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
