// The super admin's app: companies, payments, announcements and activity. It never opens a company's workspace.
import { useCallback, useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { useSession, useToast } from '../store/hooks.ts'
import { server } from '../lib/server.ts'
import { Avatar, Button, IconButton } from '../components/ui.tsx'
import Companies from '../pages/platform/Companies.tsx'
import { Activity, Announcements, Payments } from '../pages/platform/More.tsx'
import AccountMenu from './Account.tsx'

const PAGES: Record<string, [label: string, Page: React.ComponentType<any>]> = { '/': ['Companies', Companies], '/payments': ['Payments', Payments], '/announcements': ['Announcements', Announcements], '/activity': ['Activity', Activity] }

export default function Platform() {
  const { account, signOut } = useSession(); const toast = useToast(); const loc = useLocation()
  const [data, setData] = useState(null); const [failed, setFailed] = useState(false); const [menu, setMenu] = useState(false)
  const load = useCallback(async () => {
    try {
      const [{ firms }, { payments }] = await Promise.all([server.firms(), server.payments()])
      setData({ firms, payments }); setFailed(false)
    } catch (e) { toast(e.message, 'bad'); setFailed(true) }
  }, [toast])
  useEffect(() => { load() }, [load, loc.pathname])
  const leave = async (opts?) => { try { await signOut(opts) } catch { toast('Cannot reach the server, so you are still signed in. Try again.', 'bad') } }
  const Page = (PAGES[loc.pathname] || PAGES['/'])[1]
  return (
    <div className="pf">
      <header className="top pf-top">
        <span className="pf-mark">OS</span><div><b>CA Firm OS</b><div className="tiny muted">Super admin</div></div>
        <nav className="tabs pf-nav grow" aria-label="Main">{Object.entries(PAGES).map(([to, [label]]) => <NavLink key={to} to={to} end>{label}</NavLink>)}</nav>
        <div style={{ position: 'relative' }}>
          <button className="btn sm ghost" onClick={() => setMenu(!menu)} title="Your account"><Avatar name={account.name} size={26} /><span className="desktop-only">{account.name}</span></button>
          <AccountMenu open={menu} onClose={() => setMenu(false)} onSignOut={leave} />
        </div>
        <IconButton icon={LogOut} label="Sign out" onClick={() => leave()} />
      </header>
      <main className="pf-main">{data ? <Page {...data} load={load} /> : failed ? <div className="empty">Could not load. <Button size="sm" onClick={load}>Try again</Button></div> : <div className="empty">Loading…</div>}</main>
    </div>
  )
}
