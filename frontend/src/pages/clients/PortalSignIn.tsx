// The client's own sign-in to the portal, when the app uses the backend: create it, send a new link or turn it off.
import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { useDb, useSession, useToast } from '../../store/hooks.ts'
import { server } from '../../lib/server.ts'
import { Button, Field, Modal } from '../../components/ui.tsx'
import SignInLink from '../../components/SignInLink.tsx'

export default function PortalSignIn({ entity: e }: { entity: any }) {
  const { db } = useDb(); const { refresh } = useSession(); const toast = useToast()
  const [f, setF] = useState(null); const [link, setLink] = useState(null); const [busy, setBusy] = useState(false)
  const account = e.serverId && db.users.find((u) => u.role === 'client' && u.entityId === e.id)
  const on = account && account.active !== false
  const open = () => { const p = account || e.contacts?.[0] || {}; setF({ contactName: p.name || '', email: p.email || '', phone: p.phone || '' }) }
  const send = async (fn) => {
    setBusy(true)
    try { const r = await fn(); await refresh(); setF(null); return r } catch (err) { toast(err.message, 'bad') } finally { setBusy(false) }
  }
  const save = async (ev) => {
    ev.preventDefault()
    const r = await send(() => (e.serverId ? server.clientSignIn(e.serverId, f) : server.addClient({ ...f, name: e.legalName, type: e.type, stateCode: e.stateCode, entityId: e.id })))
    if (r) {
      if (r.emailed) toast(`Sign-in link emailed to ${r.client.contact.email}`, 'ok')
      else setLink({ name: r.client.contact.name, email: r.client.contact.email, token: r.inviteToken, emailed: r.emailed, emailError: r.emailError })
    }
  }
  const off = async () => { if (await send(() => server.clientSignInOff(e.serverId))) toast('Portal sign-in turned off') }
  const field = (k, label, props) => <Field label={label}><input className="input" required value={f[k]} onChange={(ev) => setF({ ...f, [k]: ev.target.value })} {...props} /></Field>
  return <>
    <Button icon={KeyRound} onClick={open}>Portal sign-in</Button>
    {f && <Modal title={`Portal sign-in — ${e.tradeName}`} onClose={() => setF(null)}>
      <form onSubmit={save}>
        <div className="form-grid">{field('contactName', 'Contact person', { maxLength: 120, autoFocus: true })}{field('email', 'Email', { type: 'email' })}{field('phone', 'Phone (optional)', { type: 'tel', maxLength: 20, required: false })}</div>
        <p className="small muted mt">{on ? 'A new link signs the client out, and they choose a new password.' : 'The client signs in with this email and sees only their own documents, filings and bills.'}</p>
        <div className="row mt" style={{ justifyContent: 'flex-end' }}>{on && <Button variant="ghost" disabled={busy} onClick={off}>Turn sign-in off</Button>}<Button onClick={() => setF(null)}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>{on ? 'New sign-in link' : 'Create sign-in'}</Button></div>
      </form>
    </Modal>}
    {link && <SignInLink {...link} onClose={() => setLink(null)} />}
  </>
}
