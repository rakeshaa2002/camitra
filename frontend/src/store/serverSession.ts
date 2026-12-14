// The signed-in person when the app uses the backend. The server decides who that is and which firm they belong to;
// this opens that firm's data and signs people out after 30 minutes without activity (the server's own limit).
import { useCallback, useEffect, useRef, useState } from 'react'
import { closeFirm, onServer, openFirm, remote } from './index.ts'
import { server } from '../lib/server.ts'

const IDLE = 30 * 60000
const CHECK = 4 * 60000 // how often an active person's session is confirmed
const WHO = 'caos.account' // changes on every sign-in and sign-out, which tells the other tabs
const ACTIVE = 'caos.active' // last activity in any tab
const read = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
const SIGNED_OUT: Record<string, any> = { ready: true, userId: null, account: null, stage: null, offline: false }

export function useServerSession() {
  const [s, setS] = useState<Record<string, any>>({ ...SIGNED_OUT, ready: false })
  const turn = useRef(0) // an answer that arrives after a newer sign-in or sign-out is ignored
  const signedInId = s.account?.id

  // Finds out who is signed in. `account` is the server's record; `userId` is their id in the firm's data (the super
  // admin has none). Returns the account, or null.
  const refresh = useCallback(async () => {
    const mine = ++turn.current
    try {
      const { user, firm, announcements, plan } = await server.me()
      if (mine !== turn.current) return null
      if (!firm) closeFirm()
      const userId = firm ? await openFirm(firm, user.id) : null
      if (mine !== turn.current) return null
      setS({ ...SIGNED_OUT, userId, account: user, announcements, plan })
      return user
    } catch (e) {
      if (mine !== turn.current) return null
      // only the server's own "no" signs someone out; a dropped connection does not
      if (['UNAUTHENTICATED', 'MFA_REQUIRED'].includes(e.code)) { closeFirm(); setS({ ...SIGNED_OUT, stage: e.details?.stage || null }) }
      else setS((x) => ({ ...x, ready: true, offline: true }))
      return null
    }
  }, [])
  useEffect(() => { onServer.signedOut = () => refresh(); refresh() }, [refresh])
  useEffect(() => {
    const h = (e) => { if (e.key === WHO) refresh() }
    window.addEventListener('storage', h); return () => window.removeEventListener('storage', h)
  }, [refresh])

  // After the last sign-in step.
  const signedIn = useCallback(async () => {
    write(ACTIVE, String(Date.now()))
    const user = await refresh()
    if (user) write(WHO, `${user.id} ${Date.now()}`)
    return user
  }, [refresh])

  const forget = useCallback(() => { turn.current++; write(WHO, `- ${Date.now()}`); closeFirm(); setS(SIGNED_OUT) }, [])
  // Throws when the server cannot be reached: the cookie is still valid then, so nobody should walk away.
  const signOut = useCallback(async ({ everywhere = false } = {}) => {
    if (remote.status().pending) await remote.pull() // save the last changes first
    try { await (everywhere ? server.logoutAll() : server.logout()) } catch (e) { if (e.code !== 'UNAUTHENTICATED') throw e }
    forget()
  }, [forget])

  useEffect(() => {
    if (!signedInId) return
    let checked = Date.now()
    const last = () => Number(read(ACTIVE)) || 0
    write(ACTIVE, String(Date.now())) // opening the app counts as activity
    const idle = () => last() && Date.now() - last() > IDLE
    const leave = () => { server.logout().catch(() => {}); forget() }
    const active = () => { if (idle()) leave(); else if (Date.now() - last() > 15000) write(ACTIVE, String(Date.now())) }
    const tick = () => {
      if (idle()) leave()
      else if (last() > checked && Date.now() - checked > CHECK) { checked = Date.now(); refresh() }
    }
    const timer = setInterval(tick, 30000)
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel']
    for (const e of events) window.addEventListener(e, active, { passive: true, capture: true })
    return () => { clearInterval(timer); for (const e of events) window.removeEventListener(e, active, { capture: true }) }
  }, [signedInId, refresh, forget])

  return { ...s, refresh, signedIn, signOut }
}
