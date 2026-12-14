// The joining form: a new joiner gets it by email, fills in their details and sends their papers. HR verifies it, and only
// then is the staff sign-in created. Kept in candidate.form; on joining it moves to the staff record (hrlife.convertCandidate).
import { fail } from './errors.ts'
import { isIfsc, isMobile, isPan, normalizePhone } from '../lib/validate.ts'
import { addMonths } from '../lib/dates.ts'

export type JoinField = { label: string; type?: string; optional?: boolean; secret?: boolean; wide?: boolean; hint?: string; only?: string }
// Secret ones are masked for HR (each look is logged) and never sent back to the form.
export const JOIN_FIELDS: Record<string, JoinField> = {
  name: { label: 'Full name', hint: 'as on your PAN card' },
  dob: { label: 'Date of birth', type: 'date' },
  phone: { label: 'Mobile number', type: 'tel' },
  qualification: { label: 'Highest qualification', hint: 'for example B.Com or CA Inter' },
  icaiNo: { label: 'ICAI registration number', optional: true, only: 'article' },
  address: { label: 'Home address', wide: true },
  emergencyName: { label: 'Emergency contact', hint: 'name and relation' },
  emergencyPhone: { label: 'Their mobile number', type: 'tel' },
  pan: { label: 'PAN', secret: true },
  uan: { label: 'UAN', secret: true, optional: true, hint: 'if you have had PF before' },
  bankAccount: { label: 'Bank account number', secret: true },
  ifsc: { label: 'IFSC code' },
}
export const joinFields = (kind: string) => Object.entries(JOIN_FIELDS).filter(([, f]) => !f.only || f.only === kind)

// `type` is the kind of paper in the staff record (EMPLOYEE_DOC_TYPES).
export const JOIN_DOCS: Record<string, { label: string; type: string; optional?: boolean; hint?: string }> = {
  photo: { label: 'Passport-size photo', type: 'other' },
  id: { label: 'ID and address proof', type: 'aadhaar', hint: 'Passport, voter ID, driving licence or masked Aadhaar' },
  pan: { label: 'PAN card', type: 'pan' },
  bank: { label: 'Cancelled cheque or passbook', type: 'bank_kyc' },
  qualification: { label: 'Qualification certificate or marksheet', type: 'qualification' },
  experience: { label: 'Relieving or experience letter', type: 'other', optional: true, hint: 'If you worked before' },
}
export const JOIN_MB = 10
export const JOIN_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp'
export function checkJoinFile({ name = '', size = 0 }) {
  if (!/\.(pdf|jpe?g|png|webp)$/i.test(name)) return 'Use a PDF or a photo (JPG, PNG or WEBP)'
  if (size > JOIN_MB * 1024 * 1024) return `The file is larger than ${JOIN_MB} MB`
  return size ? '' : 'The file is empty'
}

export const JOIN_STATUS: Record<string, { label: string; tone: string }> = {
  none: { label: 'Form not sent', tone: 'neutral' }, sent: { label: 'Waiting for the joiner', tone: 'info' }, submitted: { label: 'To verify', tone: 'warn' },
  changes: { label: 'Sent back for changes', tone: 'info' }, verified: { label: 'Verified', tone: 'ok' },
}
export const formStatus = (c): string => c.form?.status || 'none'
export const formOpen = (c) => !['joined', 'rejected'].includes(c.stage) && ['sent', 'changes'].includes(formStatus(c))
// Checklist items that a verified form answers.
export const FORM_ITEMS = ['id_proof', 'pan_bank', 'emergency', 'qualification']

// The details to save. A secret left blank keeps what was sent before.
export function cleanJoinForm(input: Record<string, any>, before: Record<string, string>, kind: string, today: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, f] of joinFields(kind)) {
    const raw = input?.[k]
    const v = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
    out[k] = v || (f.secret ? before[k] || '' : '')
    if (!out[k] && !f.optional) fail('VALIDATION', `${f.label} is required`)
    if (out[k].length > (f.wide ? 400 : 120)) fail('VALIDATION', `${f.label} is too long`)
  }
  for (const k of ['pan', 'ifsc']) out[k] = out[k].toUpperCase().replace(/ /g, '')
  for (const k of ['bankAccount', 'uan']) out[k] = out[k].replace(/ /g, '')
  if (!/^\d{4}-\d\d-\d\d$/.test(out.dob) || out.dob < '1930-01-01' || addMonths(out.dob, 16 * 12) > today) fail('VALIDATION', 'Check your date of birth')
  for (const k of ['phone', 'emergencyPhone']) { if (!isMobile(out[k])) fail('VALIDATION', `${JOIN_FIELDS[k].label}: enter 10 digits`); out[k] = normalizePhone(out[k]) }
  if (out.phone === out.emergencyPhone) fail('VALIDATION', 'The emergency number must be someone else’s')
  if (!isPan(out.pan)) fail('VALIDATION', 'PAN looks wrong. It has 5 letters, 4 digits and 1 letter')
  if (out.uan && !/^\d{12}$/.test(out.uan)) fail('VALIDATION', 'UAN has 12 digits')
  if (!/^\d{9,18}$/.test(out.bankAccount)) fail('VALIDATION', 'Bank account number has 9 to 18 digits')
  if (!isIfsc(out.ifsc)) fail('VALIDATION', 'IFSC looks wrong. It looks like HDFC0001234')
  return out
}
