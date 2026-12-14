// The signed-in person's own account, when the app uses the backend: password, authenticator and sign-out.
import { useState } from 'react'
import { KeyRound, LogOut, ShieldCheck } from 'lucide-react'
import { useSession, useToast } from '../store/hooks.ts'
import { server } from '../lib/server.ts'
import { Avatar, Modal, Popover } from '../components/ui.tsx'
import { AuthenticatorSetup, NewPassword, PasswordInput, Problem, RecoveryCodes, Submit, useRequest } from './signin.tsx'
import '../styles/login.css'

function ChangePassword({ onClose }: { onClose: any }) {
  const toast = useToast(); const [old, setOld] = useState('')
  const { busy, error, setError, send } = useRequest()
  const save = (next) => send(async () => { await server.changePassword(old, next); toast('Password changed. Other devices are signed out.'); onClose() })
  return (
    <Modal title="Change password" onClose={onClose} size="sm">
      <NewPassword busy={busy} button="Change password" onSave={save} onError={setError}>
        <PasswordInput label="Current password" autoComplete="current-password" required autoFocus value={old} onChange={(e) => setOld(e.target.value)} />
      </NewPassword>
      <Problem>{error}</Problem>
    </Modal>
  )
}

function Authenticator({ onClose }: { onClose: any }) {
  const { refresh } = useSession()
  const [password, setPassword] = useState(''); const [ready, setReady] = useState(false); const [codes, setCodes] = useState(null)
  const { busy, error, send } = useRequest()
  const close = () => { if (codes) refresh(); onClose() }
  return (
    <Modal title={codes ? 'Save your recovery codes' : 'Set up authenticator app'} onClose={codes ? undefined : close} size="sm">
      {codes ? <RecoveryCodes codes={codes} button="I have saved them" onDone={close} />
        : ready ? <AuthenticatorSetup password={password} onDone={(r) => setCodes(r.recoveryCodes)} />
          : <form className="si-form" onSubmit={(e) => { e.preventDefault(); send(async () => setReady(true)) }}>
            <p className="muted small">After this, signing in needs a code from your phone as well.</p>
            <PasswordInput label="Confirm your password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            <Submit busy={busy}>Continue</Submit><Problem>{error}</Problem>
          </form>}
    </Modal>
  )
}

export default function AccountMenu({ open, onClose, onSignOut }: { open: boolean; onClose: any; onSignOut: any }) {
  const { account } = useSession()
  const [dialog, setDialog] = useState(null)
  const item = (I, text, onClick) => <button type="button" className="persona" style={{ marginBottom: 6 }} onClick={() => { onClose(); onClick() }}><I size={16} /><b className="small">{text}</b></button>
  return <>
    <Popover open={open} onClose={onClose} style={{ right: 0, top: 46, width: 300 }}>
      <div style={{ padding: 12 }}>
        <div className="row" style={{ padding: '2px 4px 12px' }}><Avatar name={account.name} size={38} /><div style={{ minWidth: 0 }}><b className="ellipsis" style={{ display: 'block' }}>{account.name}</b><div className="tiny muted ellipsis">{account.email}</div><div className="tiny muted">{account.roleLabel}</div></div></div>
        {item(KeyRound, 'Change password', () => setDialog('password'))}
        {!account.mfaEnabled && item(ShieldCheck, 'Set up authenticator app', () => setDialog('mfa'))}
        {item(LogOut, 'Sign out on all devices', () => onSignOut({ everywhere: true }))}
      </div>
    </Popover>
    {dialog === 'password' && <ChangePassword onClose={() => setDialog(null)} />}
    {dialog === 'mfa' && <Authenticator onClose={() => setDialog(null)} />}
  </>
}
