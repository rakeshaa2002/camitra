// Passwords, random tokens, encryption at rest and authenticator (TOTP) codes, all from Node's own crypto.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptOnce = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>
// A computer that is briefly out of memory fails here; a moment later it works.
async function scryptAsync(...args: Parameters<typeof scryptOnce>): Promise<Buffer> {
  for (let i = 0; ; i++) {
    try { return await scryptOnce(...args) } catch (e) { if (i === 4 || !/Deriving bits/.test((e as Error).message)) throw e }
    await new Promise((ok) => setTimeout(ok, 400))
  }
}
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 } // OWASP-recommended strength, 32 MB per check

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scryptAsync(password.normalize('NFKC'), salt, 32, COST)
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`
}
let dummy: Promise<string> | null = null
// Takes as long for an unknown person as for a wrong password, so timing does not reveal who has an account.
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [, N, r, p, salt, key] = (stored || await (dummy ||= hashPassword(randomBytes(16).toString('hex')).catch((e) => { dummy = null; throw e }))).split('$')
  const want = Buffer.from(key, 'base64')
  const got = await scryptAsync(password.normalize('NFKC'), Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +p, maxmem: COST.maxmem })
  return timingSafeEqual(got, want) && !!stored
}

// A simple first password that can go in an email; the person can change it later. Like suggestPassword() in the app, but longer.
export const firstPassword = () => `camitra${String(randomInt(1e8)).padStart(8, '0')}`
export const newToken = () => randomBytes(32).toString('base64url')
export const sha256 = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex')

export function encrypt(text: string, key: Buffer): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.')
}
export function decrypt(value: string, key: Buffer): string {
  const [iv, tag, body] = value.split('.').map((s) => Buffer.from(s, 'base64'))
  const d = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  d.setAuthTag(tag)
  return Buffer.concat([d.update(body), d.final()]).toString('utf8')
}

// ── authenticator codes: RFC 6238, SHA-1, 6 digits, 30 seconds (what Google and Microsoft Authenticator expect) ──
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = ''
  for (const b of buf) {
    value = ((value << 8) | b) & 0xffff; bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  return bits ? out + B32[(value << (5 - bits)) & 31] : out
}
function unbase32(s: string): Buffer {
  let bits = 0, value = 0
  const out: number[] = []
  for (const ch of s) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff; bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}
export const newTotpSecret = () => base32(randomBytes(20))
export const stepAt = (ms = Date.now()) => Math.floor(ms / 30000)
export function totp(secret: string, step: number = stepAt()): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', unbase32(secret)).update(msg).digest()
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0')
}
// The step a code belongs to (one step of clock drift allowed), or null. Steps already used are refused.
export function matchTotp(secret: string, code: string, lastStep = 0, now = stepAt()): number | null {
  for (const step of [now - 1, now, now + 1]) if (step > lastStep && timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code))) return step
  return null
}

// Ten one-time codes for a lost phone, e.g. K7QF-2M9X-ABCD-EFGH (80 bits each).
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => (base32(randomBytes(10)).match(/.{4}/g) || []).join('-'))
export const recoveryHash = (code: string): string => sha256(code.toUpperCase().replace(/[^A-Z2-7]/g, ''))
