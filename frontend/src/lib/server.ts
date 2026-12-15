// Calls to the backend (../backend). SERVER is off in the demo build, where the app has no backend.
// Sign-in is a JWT in an HttpOnly cookie, so there is no token here to store or leak. It lasts 15 minutes; renew() gets the next one.
import { ApiError } from '../domain/errors.ts'

const BASE = import.meta.env?.VITE_API_URL || ''
export const SERVER = !!BASE
// Shown where people send something to a client, until there is a message provider.
export const ONLY_PORTAL = 'WhatsApp, SMS and email are not connected yet. The client sees this in their portal.'

// Here 401 means a wrong password or code, not an ended JWT. Asking again would count as another try.
const SIGN_IN = ['/auth/login', '/auth/mfa/verify', '/auth/accept-invite', '/auth/refresh']
let renewing = null // requests that find the JWT ended at the same moment share one renewal
const renew = () => (renewing ||= ask('POST', '/auth/refresh').finally(() => { renewing = null }))
async function call(method, path, body?) {
  try { return await ask(method, path, body) } catch (e) {
    if (e.code !== 'UNAUTHENTICATED' || SIGN_IN.includes(path)) throw e
    try { await renew() } catch (r) { throw r.code === 'OFFLINE' ? r : e }
    return ask(method, path, body)
  }
}
async function ask(method, path, body?, extra = {}) {
  let json = null
  try {
    const res = await fetch(BASE + path, { method, credentials: 'include', headers: { ...(body ? { 'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json' } : {}), ...extra }, body: body instanceof Blob ? body : body && JSON.stringify(body) })
    json = await res.json()
    if (res.ok) return json
  } catch { json = null }
  // no reply, or one that is not from the API (for example the dev server saying it cannot reach it)
  if (!json?.error) throw new ApiError('OFFLINE', 'Cannot reach the server. Check that the backend is running, then try again.')
  throw new ApiError(json.error.code, json.error.message, json.error.details)
}
// Changes to the firm's data that the server makes together with the account change `ask` sends.
let changes = null
export const withChanges = (ops, ask) => { changes = ops; try { return ask() } finally { changes = null } }
const post = (path, body = {}) => call('POST', path, changes ? { ...body, ops: changes } : body)
const patch = (path, body) => call('PATCH', path, changes ? { ...body, ops: changes } : body)
// Copying a password from a chat or email often brings a space along, so spaces around it never count, when it is set or typed.
export const cleanPassword = (v = '') => v.replace(/^[\s\p{Cf}]+|[\s\p{Cf}]+$/gu, '')
// A simple password to hand over; the person can change it later.
export const suggestPassword = () => `camitra${String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0')}`
const user = (id) => `/users/${encodeURIComponent(id)}`

// The joining form is opened with its link, not a sign-in.
const joining = async (token, method, path = '', body?) => (await ask(method, `/joining/form${path}`, body, { 'X-Join-Token': token })).form
// So is a new client's onboarding form.
const intake = async (token, method, path = '', body?) => (await ask(method, `/intake/form${path}`, body, { 'X-Form-Token': token })).form

export const server = {
  me: () => call('GET', '/auth/me'),
  // the Practice Assistant's answers from the firm's knowledge base (backend/src/rag)
  assistantStatus: () => call('GET', '/assistant/status'),
  ask: (question, history) => post('/assistant/ask', { question, history }),
  sync: (body) => call('POST', '/workspace/sync', body),
  // a call's setup messages, passed on by the server (lib/callRoom.ts)
  callIce: () => call('GET', '/calls/ice'),
  callSend: (callId, msg) => call('POST', `/calls/${encodeURIComponent(callId)}/send`, msg),
  callWait: (callId, tab, after?) => call('GET', `/calls/${encodeURIComponent(callId)}/wait?${new URLSearchParams({ tab, ...(after == null ? {} : { after: String(after) }) })}`),
  upload: (blob, name) => call('POST', `/files?${new URLSearchParams(name ? { name } : { voice: '1' })}`, blob),
  removeFile: (id) => post(`/files/${encodeURIComponent(id)}/remove`),
  fileUrl: (id, save = false) => `${BASE}/files/${encodeURIComponent(id)}${save ? '?save=1' : ''}`,
  login: (email, password) => post('/auth/login', { email, password: cleanPassword(password) }),
  mfaSetup: (password) => post('/auth/mfa/setup', password ? { password: cleanPassword(password) } : {}),
  mfaEnable: (code) => post('/auth/mfa/enable', { code }),
  mfaVerify: (body) => post('/auth/mfa/verify', body),
  acceptInvite: (token, password) => post('/auth/accept-invite', { token, password: cleanPassword(password) }),
  changePassword: (password, newPassword) => post('/auth/change-password', { password: cleanPassword(password), newPassword: cleanPassword(newPassword) }),
  logout: () => post('/auth/logout'),
  logoutAll: () => post('/auth/logout-all'),
  users: () => call('GET', '/users'),
  addUser: (person) => post('/users', person),
  updateUser: (id, next) => patch(user(id), next),
  deactivate: (id) => post(`${user(id)}/deactivate`),
  sendJoiningForm: (candidateId) => post('/joining/send', { candidateId }),
  joinForm: (token) => joining(token, 'GET'),
  joinUpload: (token, key, file) => joining(token, 'POST', `/files/${key}?${new URLSearchParams({ name: file.name })}`, file),
  joinSubmit: (token, details) => joining(token, 'POST', '', details),
  sendClientForm: () => post('/intake/send'),
  clientForm: (token) => intake(token, 'GET'),
  clientFormUpload: (token, key, file) => intake(token, 'POST', `/files/${key}?${new URLSearchParams({ name: file.name })}`, file),
  clientFormSubmit: (token, details) => intake(token, 'POST', '', details),
  addClient: (client) => post('/clients', client),
  clientSignIn: (id, contact) => post(`/clients/${encodeURIComponent(id)}/sign-in`, contact),
  clientSignInOff: (id) => post(`/clients/${encodeURIComponent(id)}/sign-in/off`),
  firms: () => call('GET', '/platform/firms'),
  addFirm: (firm) => post('/platform/firms', { ...firm, password: cleanPassword(firm.password) }),
  updateFirm: (id, patch) => call('PATCH', `/platform/firms/${encodeURIComponent(id)}`, patch),
  firmStaff: (id) => call('GET', `/platform/firms/${encodeURIComponent(id)}/staff`),
  signOutFirm: (id) => post(`/platform/firms/${encodeURIComponent(id)}/sign-out`),
  payments: () => call('GET', '/platform/payments'),
  addPayment: (id, payment) => post(`/platform/firms/${encodeURIComponent(id)}/payments`, payment),
  cancelPayment: (id) => post(`/platform/payments/${encodeURIComponent(id)}/cancel`),
  announcements: () => call('GET', '/platform/announcements'),
  announce: (message) => post('/platform/announcements', message),
  endAnnouncement: (id) => post(`/platform/announcements/${encodeURIComponent(id)}/end`),
  activity: (firm = '', before = '') => call('GET', `/platform/activity?${new URLSearchParams({ firm, before })}`),
  resetPartner: (id, userId, { resetMfa, password }) => post(`/platform/firms/${encodeURIComponent(id)}/partners/${encodeURIComponent(userId)}/reset-access`, { resetMfa, password: cleanPassword(password) }),
  resetAccess: (id, resetMfa = false) => post(`${user(id)}/reset-access`, { resetMfa }),
}
