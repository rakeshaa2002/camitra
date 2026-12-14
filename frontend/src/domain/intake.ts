// The client onboarding form: the firm emails a new client a link, the client fills in their business details and uploads
// the documents the firm asked for, the firm checks them, and approving the form creates the client (clients.create with
// formId), with the documents filed in its folder. Forms are kept in db.clientForms.
import { fail } from './errors.ts'
import { isCin, isLlpin, isEmail, isGstin, isMobile, isPan, isTan, normalizePhone, STATES } from '../lib/validate.ts'
import { checkJoinFile, JOIN_ACCEPT, JOIN_MB } from './joining.ts'

export const FORM_TYPES = ['Proprietorship', 'Individual', 'Partnership', 'LLP', 'Pvt Ltd', 'Public Ltd', 'Trust']
const COMPANY = ['Pvt Ltd', 'Public Ltd', 'LLP']

export type FormField = { label: string; type?: string; optional?: boolean; wide?: boolean; hint?: string; code?: boolean }
export const FORM_FIELDS: Record<string, FormField> = {
  legalName: { label: 'Legal name of the business', hint: 'as on the PAN card', wide: true },
  tradeName: { label: 'Trade or shop name', optional: true, hint: 'if it is different' },
  type: { label: 'Type of business', type: 'select' },
  pan: { label: 'PAN of the business', code: true, hint: 'for a proprietor, their own PAN' },
  gstin: { label: 'GSTIN', code: true, optional: true, hint: 'if registered for GST' },
  tan: { label: 'TAN', code: true, optional: true, hint: 'if you deduct TDS' },
  cin: { label: 'CIN or LLPIN', code: true, optional: true, hint: 'companies and LLPs' },
  incorporatedOn: { label: 'Started or incorporated on', type: 'date', optional: true },
  address: { label: 'Business address', wide: true, hint: 'building, street and PIN code' },
  city: { label: 'City' },
  stateCode: { label: 'State', type: 'select' },
  contactName: { label: 'Your name', hint: 'the person we will deal with' },
  phone: { label: 'Mobile number', type: 'tel' },
  notes: { label: 'Anything else we should know', optional: true, wide: true },
}

// What the firm can ask for. Each document is filed in the client's folder under `category`.
export const FORM_DOCS: Record<string, { label: string; category: string; hint?: string }> = {
  pan: { label: 'PAN card', category: 'PAN', hint: 'of the business, or the proprietor' },
  id: { label: 'ID and address proof of the owner', category: 'Identity proof', hint: 'Passport, voter ID, driving licence or masked Aadhaar' },
  photo: { label: 'Photo of the owner', category: 'Identity proof' },
  gst: { label: 'GST registration certificate', category: 'GST registration' },
  incorporation: { label: 'Certificate of incorporation or partnership deed', category: 'Incorporation / deed' },
  office: { label: 'Office address proof', category: 'Agreement', hint: 'rent agreement or electricity bill' },
  bank: { label: 'Cancelled cheque or bank statement', category: 'Bank statement' },
  itr: { label: 'Last income tax return', category: 'Tax papers', hint: 'acknowledgement or full return' },
}
export const OTHER_DOC = 'other' // always offered, never required
export const OTHER_LABEL = 'Any other document'
export const docLabel = (key: string) => FORM_DOCS[key]?.label || OTHER_LABEL
export const FORM_FOLDER = 'Client onboarding'
// What to ask for by default, by the type the firm expects.
export function defaultDocs(type = ''): string[] {
  if (COMPANY.includes(type)) return ['pan', 'incorporation', 'gst', 'office', 'bank']
  if (type === 'Partnership' || type === 'Trust') return ['pan', 'incorporation', 'gst', 'bank']
  return ['pan', 'id', 'bank']
}
export { JOIN_ACCEPT as FORM_ACCEPT, JOIN_MB as FORM_MB }
export const checkFormFile = checkJoinFile

export const FORM_STATUS: Record<string, { label: string; tone: string }> = {
  sent: { label: 'Waiting for the client', tone: 'info' }, changes: { label: 'Sent back for changes', tone: 'info' }, submitted: { label: 'To check', tone: 'warn' },
  approved: { label: 'Client created', tone: 'ok' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
}
export const formIsOpen = (f) => ['sent', 'changes'].includes(f?.status)
export const formsToCheck = (db) => (db.clientForms || []).filter((f) => f.status === 'submitted')

// What the firm enters to onboard a client: only who to send the form to. The client fills in everything else.
export function cleanRequest({ name, email, phone = '', business = '', type = '', docs = [] }: { name?: any; email?: any; phone?: any; business?: any; type?: any; docs?: any }) {
  const out = { name: String(name || '').replace(/\s+/g, ' ').trim(), email: String(email || '').trim().toLowerCase(), phone: normalizePhone(phone), business: String(business || '').replace(/\s+/g, ' ').trim(), type: FORM_TYPES.includes(type) ? type : '' }
  if (!out.name) fail('VALIDATION', 'Enter the client’s name')
  if (out.name.length > 120 || out.business.length > 200) fail('VALIDATION', 'The name is too long')
  if (!isMobile(out.phone)) fail('VALIDATION', 'Mobile number: enter 10 digits')
  if (!isEmail(out.email)) fail('VALIDATION', 'Enter a valid email')
  const asked = [...new Set((Array.isArray(docs) ? docs : []).filter((k) => Object.hasOwn(FORM_DOCS, k)))]
  if (!asked.length) fail('VALIDATION', 'Choose at least one document to ask for')
  return { ...out, docs: asked }
}

// The client's answers, checked.
export function cleanAnswers(input: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, f] of Object.entries(FORM_FIELDS)) {
    const raw = input?.[k]
    let v = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
    if (f.code) v = v.toUpperCase().replace(/ /g, '')
    out[k] = v
    if (!v && !f.optional) fail('VALIDATION', `${f.label} is required`)
    if (v.length > (f.wide ? 400 : 120)) fail('VALIDATION', `${f.label} is too long`)
  }
  if (!FORM_TYPES.includes(out.type)) fail('VALIDATION', 'Choose the type of business')
  if (!STATES[out.stateCode]) fail('VALIDATION', 'Choose the state')
  if (!isPan(out.pan)) fail('VALIDATION', 'PAN looks wrong. It has 5 letters, 4 digits and 1 letter')
  if (out.gstin && !isGstin(out.gstin)) fail('VALIDATION', 'GSTIN looks wrong. It has 15 characters, like 29ABCDE1234F1ZW')
  if (out.gstin && out.gstin.slice(2, 12) !== out.pan) fail('VALIDATION', 'The GSTIN does not contain the PAN you entered')
  if (out.tan && !isTan(out.tan)) fail('VALIDATION', 'TAN looks wrong. It looks like BLRA12345B')
  if (out.cin && !isCin(out.cin) && !isLlpin(out.cin)) fail('VALIDATION', 'CIN or LLPIN looks wrong')
  if (out.incorporatedOn && (!/^\d{4}-\d\d-\d\d$/.test(out.incorporatedOn) || out.incorporatedOn < '1900-01-01')) fail('VALIDATION', 'Check the date the business started')
  if (!isMobile(out.phone)) fail('VALIDATION', 'Mobile number: enter 10 digits')
  out.phone = normalizePhone(out.phone)
  return out
}

// The client's details for clients.create, from an approved form.
export function clientFromForm(f) {
  const a = f.details || {}
  const llpin = isLlpin(a.cin) ? a.cin : ''
  return {
    legalName: a.legalName, tradeName: a.tradeName || '', type: a.type, pan: a.pan, gstin: a.gstin || '', tan: a.tan || '', cin: llpin ? '' : a.cin || '', llpin,
    incorporatedOn: a.incorporatedOn || '', address: a.address, city: a.city, stateCode: a.stateCode,
    contactName: a.contactName, phone: a.phone, email: f.email, whatsappConsent: false,
  }
}
