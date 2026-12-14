// Sign-in for staff, clients and the super admin through the backend: email and password, then the authenticator code when the role needs one.
import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, KeyRound, Mail, ServerOff, ShieldCheck } from 'lucide-react'
import { useSession } from '../store/hooks.ts'
import { server } from '../lib/server.ts'
import { AuthenticatorSetup, CodeInput, NewPassword, PasswordInput, Problem, RecoveryCodes, Submit, TextInput, useRequest } from './signin.tsx'

const Head = ({ icon: I, title, children }: { icon?: any; title: any; children: React.ReactNode }) => <div className="si-head">{I && <span className="si-ic"><I size={22} /></span>}<h2>{title}</h2><p>{children}</p></div>

export default function StaffSignIn() {
  const session = useSession()
  const loc = useLocation(); const nav = useNavigate()
  const invite = new URLSearchParams(loc.search).get('invite')
  const forEmail = new URLSearchParams(loc.search).get('email') || '' // from the sign-in email
  const [step, setStep] = useState(null) // null until the person does something here; a reload continues at the server's step
  const [email, setEmail] = useState(forEmail); const [password, setPassword] = useState(''); const [code, setCode] = useState('')
  const [codes, setCodes] = useState(null)
  const [note, setNote] = useState('')
  const { busy, error, setError, send } = useRequest()
  const at = invite ? 'invite' : codes ? 'codes' : step || session.stage || 'password'
  const go = (next) => { setStep(next); setCode(''); setError('') }

  const enter = async () => { if (!await session.signedIn()) throw new Error('You are signed in, but the app could not load. Try again.') }
  const login = (e) => {
    e.preventDefault()
    send(async () => {
      setNote('')
      if (session.account) await session.signOut()
      try {
        const { stage } = await server.login(email, password)
        setPassword('')
        if (stage === 'active') await enter(); else go(stage)
        if (forEmail) nav('/login', { replace: true })
      } catch (err) {
        if (session.offline && err.code !== 'OFFLINE') session.refresh()
        throw err
      }
    })
  }
  const verify = (value) => send(async () => {
    try { await server.mfaVerify(at === 'recovery' ? { recoveryCode: value } : { code: value }) } catch (e) { setCode(''); throw e }
    await enter()
  })
  const restart = () => send(async () => { await session.signOut(); go('password') })
  const choosePassword = (value) => send(async () => {
    const done = await server.acceptInvite(invite, value)
    if (session.account) await session.signOut()
    setEmail(done.email)
    // Straight on with the new password: typed again on the sign-in form, the browser may fill in an old saved one instead.
    let next = 'password'
    try {
      const { stage } = await server.login(done.email, value)
      if (stage === 'active') await enter(); else next = stage
    } catch { setNote('Password saved. Sign in with it to continue.') }
    go(next)
    nav('/login', { replace: true })
  })

  if (!session.ready) return <div className="si-card"><div className="empty">Loading…</div></div>
  const other = forEmail && session.account && session.account.email.toLowerCase() !== forEmail.toLowerCase() // someone else is signed in on this browser
  if (session.account && !invite && !codes && !other) return <Navigate to={loc.state?.from && loc.state.from !== '/login' ? loc.state.from : '/'} replace />

  const back = <button type="button" className="si-link" onClick={restart}><ArrowLeft size={14} /> Back to sign in</button>
  return (
    <div className="si-card" key={at}>
      {at === 'password' && <>
        <Head title="Welcome back">Sign in to your workspace</Head>
        {session.offline && <div className="si-error row"><ServerOff size={18} style={{ flex: 'none' }} /><span className="grow">Cannot reach the server.</span><button type="button" className="si-link" onClick={session.refresh}>Try again</button></div>}
        {other && <div className="si-note" role="status">{session.account.name} is signed in on this browser. Signing in here signs them out.</div>}
        {note && <div className="si-note" role="status">{note}</div>}
        <form className="si-form" onSubmit={login}>
          <TextInput label="Email" icon={Mail} type="email" name="email" autoComplete="username" placeholder="you@yourfirm.com" required autoFocus={!email} value={email} onChange={(e) => setEmail(e.target.value)} />
          <PasswordInput label="Password" name="password" autoComplete="current-password" placeholder="Your password" required autoFocus={!!email} value={password} onChange={(e) => setPassword(e.target.value)} />
          <Problem>{error}</Problem>
          <Submit busy={busy}>Sign in</Submit>
        </form>
        <details className="si-manual center"><summary>Forgot your password?</summary><p>Ask HR or your managing partner for a new sign-in link. Clients: ask your CA. Managing partners: contact Arquette Digital.</p></details>
      </>}

      {at === 'mfa' && <>
        <Head icon={ShieldCheck} title="Enter your code">Open your authenticator app and type the code for CA Firm OS.</Head>
        <form className="si-form" onSubmit={(e) => { e.preventDefault(); verify(code) }}>
          <CodeInput value={code} onChange={setCode} onFull={verify} />
          <Problem>{error}</Problem>
          <Submit busy={busy} disabled={code.length !== 6}>Verify</Submit>
        </form>
        <div className="si-foot">{back}<button type="button" className="si-link" onClick={() => go('recovery')}>Use a recovery code</button></div>
      </>}

      {at === 'recovery' && <>
        <Head icon={KeyRound} title="Use a recovery code">Type one of the codes you saved when you set up your authenticator. Each works once.</Head>
        <form className="si-form" onSubmit={(e) => { e.preventDefault(); verify(code) }}>
          <TextInput label="Recovery code" icon={KeyRound} autoFocus autoComplete="off" maxLength={40} placeholder="XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} />
          <Problem>{error}</Problem>
          <Submit busy={busy} disabled={!code.trim()}>Verify</Submit>
        </form>
        <div className="si-foot"><button type="button" className="si-link" onClick={() => go('mfa')}><ArrowLeft size={14} /> Use the app code</button></div>
      </>}

      {at === 'mfa_setup' && <>
        <Head title="Protect your account">Your role needs an authenticator app. You set it up once.</Head>
        <AuthenticatorSetup onDone={(r) => setCodes(r.recoveryCodes)} />
        <Problem>{error}</Problem>
        <div className="si-foot">{back}</div>
      </>}

      {at === 'codes' && <>
        <Head title="Save your recovery codes">If you lose your phone, each code lets you sign in once. They are not shown again.</Head>
        <RecoveryCodes codes={codes} button="I have saved them" onDone={() => send(async () => { await enter(); setCodes(null) })} />
        <Problem>{error}</Problem>
      </>}

      {at === 'invite' && <>
        <Head icon={KeyRound} title="Choose your password">Your firm has given you access. Pick a password only you know.</Head>
        <NewPassword busy={busy} button="Save password" onSave={choosePassword} onError={setError} />
        <Problem>{error}</Problem>
      </>}
    </div>
  )
}
