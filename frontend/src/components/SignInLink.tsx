// A person's sign-in details: their email and either the password chosen for them or the one-time link where they choose one.
// Shown once. `emailed`: the server has already emailed the link to them.
import { useState } from 'react'
import { Copy } from 'lucide-react'
import { Button, Field, Modal } from './ui.tsx'

export default function SignInLink({ name, email, token, password, emailed, sentTo = email, emailError, onClose }: { name?: any; email?: string; token?: any; password?: any; emailed?: any; sentTo?: string; emailError?: any; onClose: any }) {
  const [copied, setCopied] = useState(false)
  const link = `${location.origin}${location.pathname}#/login?invite=${token}`
  const page = `${location.origin}${location.pathname}`
  const text = password ? `CA Firm OS sign-in for ${name}\nLogin page: ${page}\nEmail: ${email}\nPassword: ${password}` : `CA Firm OS sign-in for ${name}\nEmail: ${email}\nChoose your password (works once, within 72 hours): ${link}\nAfter that, sign in at: ${page}`
  const field = (label, value) => <Field label={label}><input className="input mono" readOnly value={value} onFocus={(e) => e.target.select()} /></Field>
  return (
    <Modal title={`Credentials for ${name}`} onClose={onClose} footer={<><Button onClick={onClose}>Done</Button><Button variant="primary" icon={Copy} onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy all'}</Button></>}>
      {emailed && <div className="callout small mb"><b>Email sent to {sentTo}.</b> They open the link in it to choose a password. You can also send it yourself.</div>}
      {emailError && <div className="callout small mb" style={{ borderColor: "var(--warn)" }}>{emailError}</div>}
      <p className="small muted mb">{emailed ? 'If they did not get it, send these privately.' : 'Send these privately.'} {password ? 'Copy the password now: you will not see it again.' : 'The link works once, within 72 hours, and you will not see it again.'}{/^(localhost|127\.)/.test(location.hostname) && ' This address opens only on this computer until the app is online.'}</p>
      <div className="col">{password ? <>{field('Login page', page)}{field('Email', email)}{field('Password', password)}</> : <>{field('Sign-in email', email)}{field('Link to choose a password', link)}</>}</div>
    </Modal>
  )
}
