// Checks on request fields. Each returns the cleaned value or fails with VALIDATION.
import { fail } from './errors.ts'
import { POLICY } from './config.ts'
import { STAFF_ROLES } from './rbac.ts'

export function text(v: unknown, label: string, { max = 120, optional = false } = {}): string {
  if (v == null && optional) return ''
  if (typeof v !== 'string') return fail('VALIDATION', `${label} is required`)
  const s = v.trim()
  if (!s && !optional) fail('VALIDATION', `${label} is required`)
  if (s.length > max) fail('VALIDATION', `${label} is too long`)
  if (/\p{Cc}/u.test(s)) fail('VALIDATION', `${label} contains characters that are not allowed`)
  return s
}
// Several lines of text, such as a message: line breaks and tabs are allowed, other control characters are not.
export function lines(v: unknown, label: string, { max = 2000 } = {}): string {
  if (typeof v !== 'string' || !v.trim()) return fail('VALIDATION', `${label} is required`)
  const s = v.replace(/\r\n?/g, '\n').trim()
  if (s.length > max) fail('VALIDATION', `${label} is too long`)
  if (/[^\P{Cc}\n\t]/u.test(s)) fail('VALIDATION', `${label} contains characters that are not allowed`)
  return s
}
export function email(v: unknown): string {
  const s = text(v, 'Email', { max: 254 }).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail('VALIDATION', 'Enter a valid email')
  return s
}
// A password being checked: never trimmed, only bounded.
export function password(v: unknown): string {
  if (typeof v !== 'string' || !v || v.length > POLICY.passwordMax) return fail('VALIDATION', 'Enter your password')
  return v
}
export function newPassword(v: unknown): string {
  if (typeof v !== 'string' || v.length < POLICY.passwordMin) return fail('VALIDATION', `Use a password of at least ${POLICY.passwordMin} characters`)
  if (v.length > POLICY.passwordMax) fail('VALIDATION', `Use a password of at most ${POLICY.passwordMax} characters`)
  if (new Set(v).size < 5) fail('VALIDATION', 'Use a less repetitive password')
  return v
}
export function bool(v: unknown, label: string): boolean {
  if (typeof v !== 'boolean') return fail('VALIDATION', `${label} must be true or false`)
  return v
}
export function role(v: unknown): string {
  if (typeof v !== 'string' || !STAFF_ROLES.includes(v)) return fail('VALIDATION', 'Choose a role from the list')
  return v
}
export function stateCode(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9]{2}$/.test(v)) return fail('VALIDATION', 'Choose the state')
  return v
}
// A day as YYYY-MM-DD, or null when it may be left empty.
export function date(v: unknown, label: string): string
export function date(v: unknown, label: string, o: { optional: true }): string | null
export function date(v: unknown, label: string, { optional = false } = {}): string | null {
  if ((v == null || v === '') && optional) return null
  const real = typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)
  return real ? v as string : fail('VALIDATION', `${label}: enter a valid date`)
}
export function whole(v: unknown, label: string, o?: { min?: number; max?: number }): number
export function whole(v: unknown, label: string, o: { min?: number; max?: number; optional: true }): number | null
export function whole(v: unknown, label: string, { min = 0, max = 1e11, optional = false } = {}): number | null {
  if (v == null && optional) return null
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max ? v : fail('VALIDATION', `${label}: enter a number from ${min} to ${max}`)
}
export const oneOf = <T extends string>(v: unknown, label: string, list: readonly T[]): T => (list.includes(v as T) ? v as T : fail('VALIDATION', `Choose the ${label}`))
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
