import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ShieldCheck, Smartphone, ExternalLink, Lock, ChevronRight, Sparkles, X, Building2, Calculator, CalendarClock, UsersRound, PenLine, Rocket, type LucideIcon } from 'lucide-react'
import { useDb, useSession, api, useToast } from '../store/hooks.ts'
import { ROLES, STAFF_ROLES } from '../domain/rbac.ts'
import { Avatar, Button, Field } from '../components/ui.tsx'
import CaLogo from '../components/CaLogo.tsx'
import { SERVER } from '../lib/server.ts'
import StaffSignIn from './StaffSignIn.tsx'
import '../styles/login.css'

const SEEN = 'caos.launchSeen'
const HIGHLIGHTS: [icon: LucideIcon, title: string, text: string][] = [
  [Building2, 'Clients & compliance', 'GST, TDS, income tax and ROC in one calendar'],
  [Calculator, 'Books & billing', 'Vouchers, ledgers, invoices and receivables'],
  [UsersRound, 'HRMS & payroll', 'Attendance, leave, payroll and articleship'],
  [PenLine, 'E-signature', 'Send letters for signature, file the signed copy'],
]

const FEATURES: [icon: LucideIcon, title: string, text: string][] = [
  [Building2, 'Clients & agreements', 'Leads, records and engagement letters'],
  [CalendarClock, 'Tasks & compliance', 'GST, TDS, income tax and ROC due dates'],
  [Calculator, 'Books & billing', 'Vouchers, ledgers, P&L and receivables'],
  [UsersRound, 'HRMS & client portal', 'Attendance, payroll and client uploads'],
]

// The big "Launching soon" card shown over the sign-in page once per browser session.
function LaunchCard({ firm, onClose }: { firm: any; onClose: any }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return (
    <div className="launch-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="launch-card" role="dialog" aria-modal="true" aria-labelledby="launch-title">
        <span className="launch-glow" aria-hidden="true" />
        <button type="button" className="launch-close" aria-label="Close" onClick={onClose}><X size={18} /></button>
        <div className="launch-rocket" aria-hidden="true"><Rocket size={30} /></div>
        <div className="launch-soon big"><span className="launch-dot" aria-hidden="true" /><span className="launch-label">Launching soon</span></div>
        <h2 id="launch-title">The complete practice OS for Chartered Accountants</h2>
        <p className="launch-lead">{SERVER ? 'One workspace for your firm’s clients, compliance, books, people and signatures. You have early access.' : `${firm} is getting one workspace for clients, compliance, books, people and signatures. Take a look at the early preview.`}</p>
        <div className="launch-grid">
          {HIGHLIGHTS.map(([I, title, text]) => <div key={title} className="launch-item"><span className="launch-ic"><I size={18} /></span><span><b>{title}</b><span>{text}</span></span></div>)}
        </div>
        <button type="button" className="launch-go" autoFocus onClick={onClose}><Sparkles size={16} /> {SERVER ? 'Continue to sign in' : 'Explore the preview'}</button>
        <div className="launch-note">{SERVER ? 'Early access. Your firm’s work is saved on the server.' : 'Early preview with demo data. Nothing you do here is real.'}</div>
      </div>
    </div>
  )
}

// Demo build only: pick a person, no backend.
function DemoSignIn() {
  const { db } = useDb()
  const { signIn } = useSession()
  const loc = useLocation(); const toast = useToast()
  const [sel, setSel] = useState(null)
  const [otp, setOtp] = useState('')
  const staff = db.users.filter((u) => !['client'].includes(u.role) && u.active !== false)
  const order = [...STAFF_ROLES, 'support']
  const anyMfa = staff.some((u) => api.session.needsMfa(u.id))
  const mfa = sel && api.session.needsMfa(sel.id)
  const go = () => {
    try {
      api.session.login(sel.id, { otp })
      signIn(sel.id)
      window.location.hash = `#${loc.state?.from && loc.state.from !== '/login' ? loc.state.from : '/'}`
      window.location.reload()
    } catch (e) { toast(e.message, 'bad') }
  }
  return (
    <div className="auth-box">
      <div>
        <h2 style={{ fontSize: 22, fontWeight: 650 }}>Sign in</h2>
        <p className="muted small" style={{ marginTop: 4 }}>{anyMfa ? 'Choose a workspace role. Partners and CA reviewers verify with a 6-digit code.' : 'Choose a workspace role.'}</p>
      </div>
      {!sel && (
        <div className="col gap-s">
          {order.map((r) => staff.filter((u) => u.role === r).map((u) => (
            <button key={u.id} className="persona" onClick={() => { setSel(u); setOtp('') }}>
              <Avatar name={u.name} size={34} />
              <span className="grow" style={{ minWidth: 0 }}>
                <b className="ellipsis" style={{ display: 'block', fontSize: 13.5 }}>{u.name}</b>
                <span className="tiny muted ellipsis" style={{ display: 'block' }}>{u.title || ROLES[u.role]?.label || u.role}</span>
              </span>
              {api.session.needsMfa(u.id) && <span className="chip t-neutral"><ShieldCheck size={12} />MFA</span>}
              <ChevronRight size={15} className="faint" />
            </button>
          )))}
        </div>
      )}
      {sel && (
        <div className="tile"><div className="tile-b col gap-l">
          <div className="row">
            <Avatar name={sel.name} size={40} />
            <div className="grow">
              <b>{sel.name}</b>
              <div className="small muted">{sel.title || ROLES[sel.role]?.label || sel.role}</div>
            </div>
          </div>
          {mfa ? (
            <Field label="Authenticator code" hint={`code ${api.session.mfaHint}`}>
              <input className="input mono" inputMode="numeric" maxLength={6} autoFocus value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="6-digit code" />
            </Field>
          ) : <p className="small muted"><Lock size={13} style={{ verticalAlign: -2 }} /> Session expires after {db.settings.security?.sessionTimeoutMin || 30} minutes of inactivity.</p>}
          <div className="row"><Button onClick={() => setSel(null)}>Back</Button><div className="grow" /><Button variant="primary" onClick={go} disabled={mfa && otp.length !== 6}>Sign in</Button></div>
        </div></div>
      )}
      <div className="col gap-s">
        <span className="tiny faint">Client portal</span>
        <a className="persona" href="#/portal/m/demo-sharma" target="_blank" rel="noreferrer">
          <Smartphone size={18} className="faint" />
          <span className="grow">
            <b className="small">Sharma Traders — Client Portal</b>
            <span className="tiny muted" style={{ display: 'block' }}>Magic link + OTP workspace</span>
          </span>
          <ExternalLink size={14} className="faint" />
        </a>
      </div>
    </div>
  )
}

export default function Login() {
  const { db } = useDb()
  const invited = /[?&](invite|email)=/.test(useLocation().search)
  const [launch, setLaunch] = useState(() => { try { return !invited && !sessionStorage.getItem(SEEN) } catch { return true } })
  const closeLaunch = () => { try { sessionStorage.setItem(SEEN, '1') } catch { /* private mode */ } setLaunch(false) }
  return (
    <div className="login">
      <section className="login-hero si-hero">
        <div className="row">
          {SERVER ? <span className="si-mark">OS</span> : <span className="logo ca-badge">{db.firm.logo ? <img src={db.firm.logo} alt={db.firm.name} /> : <CaLogo />}</span>}
          <div><b>{db.firm.name}</b><div className="small" style={{ opacity: 0.85 }}>{SERVER ? 'For Chartered Accountants' : db.firm.tagline}</div></div>
        </div>
        <div className="si-pitch">
          <button type="button" className="launch-soon" onClick={() => setLaunch(true)} title="What is coming">
            <span className="launch-dot" aria-hidden="true" />
            <span className="launch-label">Launching soon</span>
            <span className="launch-sep" aria-hidden="true" />
            <span className="launch-sub"><Sparkles size={13} /> Early access preview</span>
          </button>
          <h1>Your whole CA practice, <em>in one workspace.</em></h1>
          <p>Every client, due date, voucher and sign-off, with a clear record of who did what.</p>
          <div className="si-features">{FEATURES.map(([I, title, text]) => <div key={title}><span><I size={18} /></span><div><b>{title}</b>{text}</div></div>)}</div>
        </div>
        <div className="small" style={{ opacity: 0.8 }}>{db.firm.name} · Powered by {db.firm.poweredBy || 'Arquette Digital'}</div>
      </section>
      <section className="login-auth si-side">{SERVER ? <StaffSignIn /> : <DemoSignIn />}</section>
      {launch && <LaunchCard firm={db.firm.name} onClose={closeLaunch} />}
    </div>
  )
}
