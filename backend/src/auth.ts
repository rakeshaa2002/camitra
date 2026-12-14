// Sign-in with JWT, in two HttpOnly cookies that page scripts cannot read:
// - access: a signed JWT that says who this is and which session it belongs to. It lasts 15 minutes.
// - refresh: a random code, used at /auth/refresh for the next access token. It is replaced each time, and only its hash is stored.
// A valid JWT is not enough on its own: the session and the person are read on every request, so deactivating someone,
// changing their role, signing them out or pausing their firm takes effect at once.
import jwt from 'jsonwebtoken'
import { POLICY } from './config.ts'
import { newToken, sha256 } from './crypto.ts'
import { fail } from './errors.ts'
import { requirePerm } from './rbac.ts'
import type { NextFunction, Request, Response } from 'express'
import type { Prisma } from '@prisma/client'
import type { Config, Ctx, FirmRoles, User } from './types.ts'

const ACCESS = 'caos_access', REFRESH = 'caos_refresh'
const RULES = { issuer: 'ca-firm-os', audience: 'ca-firm-app' }
const GRACE_MS = 60000 // two tabs may use the same refresh token at the same moment
const options = (config: Config, path: string) => ({ httpOnly: true, sameSite: 'strict' as const, secure: config.cookieSecure, path })
const cookie = (req: Request, name: string) => (req.headers.cookie || '').split(/;\s*/).find((p) => p.startsWith(`${name}=`))?.slice(name.length + 1)
export const clientOf = (req: Request) => ({ ip: req.ip, userAgent: (req.get('user-agent') || '').slice(0, 300) })
const ended = (): never => fail('UNAUTHENTICATED', 'Your session has ended. Sign in again.')

function setAccess(res: Response, config: Config, { id, user }: { id: string; user: User }) {
  const token = jwt.sign({ sid: id, role: user.role, firm: user.tenant_id }, config.jwtSecret, { ...RULES, algorithm: 'HS256', subject: user.id, expiresIn: POLICY.accessMin * 60 })
  res.cookie(ACCESS, token, { ...options(config, '/api'), maxAge: POLICY.accessMin * 60000 })
}
// `session` is what openSession() returned.
export function setSession(res: Response, config: Config, session: { id: string; user: User; token: string; maxAgeMs: number }) {
  setAccess(res, config, session)
  res.cookie(REFRESH, session.token, { ...options(config, '/api/v1/auth'), maxAge: session.maxAgeMs })
}
export function dropSession(res: Response, config: Config) {
  res.clearCookie(ACCESS, options(config, '/api'))
  res.clearCookie(REFRESH, options(config, '/api/v1/auth'))
}

// Using a session keeps it open for another 30 minutes, except for quiet requests that a page makes on its own.
const ago = (ms: number) => new Date(Date.now() - ms)
export const touch = (db: Prisma.TransactionClient, id: string) => db.session.updateMany({ where: { id, last_seen_at: { lt: ago(60000) } }, data: { last_seen_at: new Date() } })
const live = (where: Prisma.SessionWhereInput) => ({
  where: { ...where, expires_at: { gt: new Date() }, last_seen_at: { gt: ago(POLICY.idleMin * 60000) }, user: { active: true, OR: [{ tenant_id: null }, { tenant: { active: true } }] } },
  include: { user: { include: { tenant: true as const } } },
})

// Without stages, only a completed sign-in passes.
export const signedIn = ({ db, config, spaces }: Pick<Ctx, 'db' | 'config'> & Partial<Pick<Ctx, 'spaces'>>, stages = ['active'], { quiet = false } = {}) => async (req: Request, res: Response, next: NextFunction) => {
  const token = cookie(req, ACCESS)
  if (!token) fail('UNAUTHENTICATED', 'Sign in to continue')
  let claims: jwt.JwtPayload
  try { claims = jwt.verify(token, config.jwtSecret, { ...RULES, algorithms: ['HS256'] }) as jwt.JwtPayload } catch { return ended() }
  const s = await db.session.findFirst(live({ id: claims.sid, user_id: claims.sub })) || ended()
  if (!stages.includes(s.stage)) {
    if (s.stage === 'active') fail('CONFLICT', 'You are already signed in')
    fail('MFA_REQUIRED', s.stage === 'mfa' ? 'Enter the 6-digit code from your authenticator app' : 'Set up an authenticator app to continue', { stage: s.stage })
  }
  if (!quiet && s.last_seen_at < ago(60000)) await touch(db, s.id)
  const { tenant, ...user } = s.user
  req.user = user
  req.firm = tenant
  // the firm's own roles, read only when a check needs them
  let roles: Promise<FirmRoles> | null = null
  req.roles = () => (roles ||= (user.tenant_id && spaces?.roles(user.tenant_id)) || null)
  req.session = { id: s.id, stage: s.stage }
  next()
}

// A new access token. It does not count as using the app, so an unattended screen still signs out.
export const refresh = ({ db, config, onStolen }: Pick<Ctx, 'db' | 'config'> & { onStolen: (req: Request, user: User) => Promise<unknown> }) => async (req: Request, res: Response) => {
  const given = cookie(req, REFRESH), hash = given && sha256(given)
  const s = hash && await db.session.findFirst(live({ OR: [{ token_hash: hash }, { prev_hash: hash }] }))
  if (!s) { dropSession(res, config); return fail('UNAUTHENTICATED', 'Sign in to continue') }
  if (s.token_hash === hash) {
    const token = newToken()
    const mine = await db.session.updateMany({ where: { id: s.id, token_hash: hash }, data: { token_hash: sha256(token), prev_hash: hash, rotated_at: new Date() } })
    if (mine.count) setSession(res, config, { id: s.id, user: s.user, token, maxAgeMs: s.expires_at.getTime() - Date.now() })
    else setAccess(res, config, s) // another tab was first, and its answer brings the new refresh token
  } else if (s.rotated_at && s.rotated_at > ago(GRACE_MS)) setAccess(res, config, s)
  else { // an old token again, long after it was replaced: someone has a copy, so neither may go on
    await db.session.deleteMany({ where: { id: s.id } })
    await onStolen(req, s.user)
    dropSession(res, config)
    ended()
  }
  res.json({ ok: true })
}

// The company of the signed-in person. The super admin has none.
export const firmOf = (req: Request): string => req.user.tenant_id || fail('FORBIDDEN', 'The super admin has no company data')
export const allow = (perm: string, what: string) => async (req: Request, res: Response, next: NextFunction) => { requirePerm(req.user, perm, what, await req.roles?.()); next() }
