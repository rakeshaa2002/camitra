// Sign-in pieces shared by the login page and the account menu: inputs, authenticator set-up and recovery codes.
import { useEffect, useRef, useState } from 'react'
import { encode } from 'uqr'
import { ArrowRight, Copy, Download, Eye, EyeOff, LoaderCircle, Lock } from 'lucide-react'
import { cleanPassword, server } from '../lib/server.ts'
import { download } from '../lib/csv.ts'

// Runs one request at a time and keeps its error for the form.
export function useRequest() {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const running = useRef(false)
  const send = async (fn) => {
    if (running.current) return
    running.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { running.current = false; setBusy(false) }
  }
  return { busy, error, setError, send }
}

export const Problem = ({ children }: { children: React.ReactNode }) => (children ? <div className="si-error" role="alert">{children}</div> : null)
export const Submit = ({ busy, children, ...p }: { busy: any; children: React.ReactNode; [prop: string]: any }) => <button type="submit" className="si-go" disabled={busy || p.disabled}>{busy ? <LoaderCircle size={18} className="si-spin" aria-label="Please wait" /> : <>{children}<ArrowRight size={17} /></>}</button>

export function TextInput({ label, icon: I, ...p }: { label: any; icon: any; [prop: string]: any }) {
  return <label className="si-field"><span>{label}</span><span className="si-input"><I size={17} /><input {...p} /></span></label>
}
export function PasswordInput({ label, ...p }: { label: any; [prop: string]: any }) {
  const [show, setShow] = useState(false)
  return (
    <label className="si-field"><span>{label}</span>
      <span className="si-input"><Lock size={17} /><input type={show ? 'text' : 'password'} maxLength={128} {...p} />
        <button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
      </span>
    </label>
  )
}
// Sends itself once all six digits are in.
export function CodeInput({ value, onChange, onFull }: { value: string; onChange: any; onFull: any }) {
  return (
    <label className="si-field"><span>6-digit code</span>
      <input className="si-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000" autoFocus value={value}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); onChange(v); if (v.length === 6 && v !== value) onFull(v) }} />
    </label>
  )
}

// The new password and its repeat. `onSave` gets the password once both match.
export function NewPassword({ busy, button, onSave, onError, children }: { busy: boolean; button: any; onSave: any; onError: any; children?: React.ReactNode }) {
  const [a, setA] = useState(''); const [b, setB] = useState('')
  const save = (e) => {
    e.preventDefault()
    if (cleanPassword(a).length < 12) return onError('Use a password of at least 12 characters')
    if (cleanPassword(a) !== cleanPassword(b)) return onError('The two passwords are not the same')
    onSave(a)
  }
  return (
    <form className="si-form" onSubmit={save}>
      {children}
      <PasswordInput label="New password" autoComplete="new-password" placeholder="At least 12 characters" autoFocus={!children} value={a} onChange={(e) => setA(e.target.value)} />
      <div className="si-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, (a.length / 12) * 100)}%` }} className={a.length >= 12 ? 'ok' : ''} /></div>
      <PasswordInput label="Type it again" autoComplete="new-password" placeholder="Same password" value={b} onChange={(e) => setB(e.target.value)} />
      <Submit busy={busy}>{button}</Submit>
    </form>
  )
}

function Qr({ text }: { text: any }) {
  const { data, size } = encode(text, { border: 2 })
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')
  return <svg className="si-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges"><path d={path} /></svg>
}

// Shows the QR code and checks the first code. Someone already signed in confirms their password first.
export function AuthenticatorSetup({ password, onDone }: { password?: string; onDone: any }) {
  const [info, setInfo] = useState(null); const [code, setCode] = useState('')
  const { busy, error, send } = useRequest()
  const started = useRef(false)
  useEffect(() => { if (!started.current) { started.current = true; send(async () => setInfo(await server.mfaSetup(password))) } }) // once: every call makes a new QR code
  const check = (v) => send(async () => { try { onDone(await server.mfaEnable(v)) } catch (e) { setCode(''); throw e } })
  return (
    <form className="si-form" onSubmit={(e) => { e.preventDefault(); check(code) }}>
      <div className="si-scan">
        {info ? <Qr text={info.otpauthUrl} /> : <div className="si-qr" />}
        <ol>
          <li>Open Google or Microsoft Authenticator on your phone.</li>
          <li>Add an account and scan this code.</li>
          <li>Type the 6 digits it shows.</li>
        </ol>
      </div>
      {info && <details className="si-manual"><summary>Can’t scan? Type this key instead</summary><code>{info.secret.match(/.{1,4}/g).join(' ')}</code></details>}
      <CodeInput value={code} onChange={setCode} onFull={check} />
      <Problem>{error}</Problem>
      <Submit busy={busy} disabled={!info || code.length !== 6}>Turn on</Submit>
    </form>
  )
}

export function RecoveryCodes({ codes, button, onDone }: { codes: any; button: any; onDone: any }) {
  const [copied, setCopied] = useState(false)
  const text = codes.join('\n')
  return (
    <div className="si-form">
      <div className="si-codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
      <div className="si-two">
        <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}><Copy size={15} />{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="btn" onClick={() => download('ca-firm-recovery-codes.txt', text, 'text/plain')}><Download size={15} />Download</button>
      </div>
      <button type="button" className="si-go" onClick={onDone}>{button}<ArrowRight size={17} /></button>
    </div>
  )
}
