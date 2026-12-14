// Browser singleton. The demo is one database in localStorage, synchronised across tabs (staff app ↔ client portal),
// with automated nudges on load and every minute. With the backend the data is on the server: this holds the signed-in
// person's share of it in memory, kept in step by remote.ts, and nothing of it is saved in the browser.
import { createStore, loadPersisted } from './core.ts'
import { connect } from './remote.ts'
import { bindActor, createApi } from './api/index.ts'
import { buildSeed, SEED_VERSION } from '../data/seed/index.ts'
import { buildNewFirm } from '../data/newFirm.ts'
import { clearFiles } from '../lib/chatFiles.ts'
import { SERVER, server } from '../lib/server.ts'

const KEY = 'caos.v1.db'
const storage = typeof localStorage !== 'undefined' ? safeStorage() : null
function safeStorage() { try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return localStorage } catch { return null } }

const nobody = () => buildNewFirm({ id: '', name: 'CA Firm OS', stateCode: '' }, SEED_VERSION) // shown while signed out
const saved = SERVER ? null : loadPersisted(storage, KEY, SEED_VERSION)
const initial = SERVER ? nobody() : saved || buildSeed()
export const store = createStore({ initial, storage: SERVER ? null : storage, key: SERVER ? null : KEY })
if (!SERVER && !saved) store.replace(initial)
export const api = createApi(store)

const told: { refused: (message: string) => void; signedOut: () => void } = { refused: () => {}, signedOut: () => {} }
export const onServer = told // the app sets these: what to do when the server refuses a change or ends the session
export const remote = SERVER ? connect({ store, api, post: server.sync, onRefused: (m) => told.refused(m), onSignedOut: () => told.signedOut() }) : null

// Opens the data of the signed-in person and returns their id in it. When it is open already, gets what is new.
let opened = null
export async function openFirm(firm, accountId) {
  const key = `${firm.id} ${accountId}`
  if (opened === key) return remote.pull()
  closeFirm()
  if (storage && storage.getItem('caos.tenant') !== firm.id) { // half-typed vouchers, timers and views of another firm
    for (const s of [localStorage, sessionStorage]) for (const k of Object.keys(s)) if (k.startsWith('caos.') && !/^caos\.(firm\.|v1\.db|theme|account|active|launchSeen)/.test(k)) s.removeItem(k)
    storage.setItem('caos.tenant', firm.id)
  }
  const id = await remote.open()
  opened = id && key
  return id
}
export function closeFirm() { if (!SERVER || !opened) return; opened = null; remote.close(); store.replace(nobody()) }

// Tries a change on a copy of the data: throws what the real one would, and saves nothing. Returns the result and the
// changes in the form the server takes, so that it can make them together with a change to someone's account.
export const rehearse = (actorId, fn) => remote.record(createApi(createStore({ initial: structuredClone(store.get()) })), (copy) => fn(bindActor(copy, actorId)))

if (typeof window !== 'undefined' && !SERVER) {
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key !== store.key() || !e.newValue) return
    try { const next = JSON.parse(e.newValue); if ((next.meta?.updatedAt || 0) >= (store.get().meta?.updatedAt || 0)) store.adoptExternal(next) } catch { /* ignore */ }
  })
  const nudge = () => { try { api.docs.runNudges() } catch (err) { console.warn('nudges', err) } try { if ((store.get().scheduledMsgs || []).some((s) => s.status === 'scheduled' && s.sendAt <= Date.now())) api.practice.runScheduled() } catch (err) { console.warn('scheduled', err) } }
  setTimeout(nudge, 1500)
  setInterval(nudge, 60000)
}

export function resetDemo() {
  store.replace(buildSeed())
  clearFiles().catch((e) => console.warn('chat files', e))
  try { sessionStorage.clear() } catch { /* ignore */ }
}
