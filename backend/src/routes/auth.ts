// /api/v1/auth: password, authenticator code, invites and sessions.
// A sign-in moves through stages: password → `mfa` (enter code) or `mfa_setup` (partners and the super admin, first time) → `active`.
import { Router } from 'express'
import { POLICY } from '../config.ts'
import { fail } from '../errors.ts'
import { ROLES, permsOf } from '../rbac.ts'
import * as X from '../crypto.ts'
import * as V from '../validate.ts'
import { attempt, clearAttempts } from '../throttle.ts'
import { audit, closeSessions, lockUser, openSession, stageFor } from '../accounts.ts'
import { clientOf, dropSession, refresh, setSession, signedIn } from '../auth.ts'
import { dayText, today } from '../db.ts'
import type { NextFunction, Request, Response } from 'express'
import type { Ctx, Tx, User } from '../types.ts'

const profile = (u: User) => ({
  id: u.id, name: u.name, email: u.email, title: u.title, role: u.role, roleLabel: ROLES[u.role].label,
  scope: ROLES[u.role].scope, permissions: ROLES[u.role].perms, mfaEnabled: u.mfa_enabled,
})
function readCode(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/\s/g, '') : ''
  return /^[0-9]{6}$/.test(s) ? s : fail('VALIDATION', 'Enter the 6-digit code')
}

export function authRoutes(ctx: Ctx) {
  const { db, config } = ctx
  const r = Router()
  const perIp = async (req: Request, res: Response, next: NextFunction) => { await attempt(db, `ip:${req.ip}`, POLICY.ipAttempts); next() }
  const log = (c: Tx, req: Request, u: User, action: string, summary: string) => audit(c, { tenantId: u.tenant_id, actor: u, action, targetId: u.id, summary, ip: req.ip })

  // The signed-in person's password, with its own limit so a borrowed session cannot be used to guess it.
  async function confirmPassword(req: Request) {
    const given = V.password(req.body.password)
    await attempt(db, `password:${req.user.id}`)
    if (!await X.verifyPassword(given, req.user.password_hash)) fail('VALIDATION', 'Your current password is not correct')
    await clearAttempts(db, `password:${req.user.id}`)
  }
  // The row again, locked, refusing to go on if the session or password changed since the request began.
  async function fresh(c: Tx, req: Request): Promise<User> {
    const u = await lockUser(c, req.user.id)
    const live = await c.session.count({ where: { id: req.session.id } })
    if (!live || !u.active || u.password_hash !== req.user.password_hash) fail('UNAUTHENTICATED', 'Your session has ended. Sign in again.')
    return u
  }
  // Replaces the half-finished session with a full one under a new token.
  async function finish(c: Tx, req: Request, u: User) {
    await c.session.deleteMany({ where: { id: req.session.id } })
    return openSession(c, u, 'active', clientOf(req))
  }

  r.post('/login', perIp, async (req, res) => {
    const email = V.email(req.body.email), given = V.password(req.body.password)
    const wrong = (): never => fail('UNAUTHENTICATED', 'Email or password is not correct')
    await attempt(db, `email:${email}`)
    const found = await db.user.findUnique({ where: { email } })
    const ok = await X.verifyPassword(given, found?.password_hash ?? null)
    if (!ok || !found?.active) {
      if (found) await log(db, req, found, 'auth.login_failed', 'Sign-in failed')
      return wrong()
    }
    const { u, stage, session } = await db.$transaction(async (c) => {
      const u = await lockUser(c, found.id)
      if (!u.active || u.password_hash !== found.password_hash) wrong()
      if (u.tenant_id && !await c.tenant.count({ where: { id: u.tenant_id, active: true } })) fail('FORBIDDEN', 'Your firm’s account is paused. Please contact Arquette Digital.')
      const stage = stageFor(u)
      const session = await openSession(c, u, stage, clientOf(req))
      if (stage === 'active') await log(c, req, u, 'auth.login', 'Signed in')
      return { u, stage, session }
    })
    await clearAttempts(db, `email:${email}`)
    setSession(res, config, session)
    res.json(stage === 'active' ? { stage, user: profile(u) } : { stage })
  })

  // Starts authenticator set-up: required for partners and the super admin, optional for others (who confirm their password first).
  r.post('/mfa/setup', signedIn(ctx, ['mfa_setup', 'active']), async (req, res) => {
    if (req.session.stage === 'active') await confirmPassword(req)
    const secret = X.newTotpSecret()
    await db.$transaction(async (c) => {
      const u = await fresh(c, req)
      if (u.mfa_enabled) fail('CONFLICT', 'An authenticator app is already set up. Ask a partner to reset it.')
      await c.user.update({ where: { id: u.id }, data: { mfa_secret: X.encrypt(secret, config.encryptionKey), mfa_last_step: 0 } })
    })
    const label = encodeURIComponent(`CA Firm OS:${req.user.email}`)
    res.json({ secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=CA%20Firm%20OS` })
  })

  r.post('/mfa/enable', signedIn(ctx, ['mfa_setup', 'active']), async (req, res) => {
    const code = readCode(req.body.code)
    await attempt(db, `mfa:${req.user.id}`)
    const codes = X.newRecoveryCodes()
    const { u, session } = await db.$transaction(async (c) => {
      const u = await fresh(c, req)
      if (u.mfa_enabled) fail('CONFLICT', 'An authenticator app is already set up')
      if (!u.mfa_secret) fail('CONFLICT', 'Start the set-up first')
      const step = X.matchTotp(X.decrypt(u.mfa_secret, config.encryptionKey), code)
      if (!step) fail('VALIDATION', 'That code is not correct. Check the time on your phone and try again.')
      await c.user.update({ where: { id: u.id }, data: { mfa_enabled: true, mfa_last_step: step } })
      await c.recoveryCode.deleteMany({ where: { user_id: u.id } })
      await c.recoveryCode.createMany({ data: codes.map((x) => ({ user_id: u.id, code_hash: X.recoveryHash(x) })) })
      await closeSessions(c, u.id, req.session.id) // sessions opened without a code end here
      await log(c, req, u, 'auth.mfa_enabled', 'Authenticator app set up')
      return { u: { ...u, mfa_enabled: true }, session: await finish(c, req, u) }
    })
    await clearAttempts(db, `mfa:${u.id}`)
    setSession(res, config, session)
    res.json({ stage: 'active', user: profile(u), recoveryCodes: codes })
  })

  // `code` from the app, or one of the recovery codes as `recoveryCode`.
  r.post('/mfa/verify', signedIn(ctx, ['mfa']), async (req, res) => {
    const recovery = req.body.recoveryCode == null ? null : V.text(req.body.recoveryCode, 'Recovery code', { max: 40 })
    const code = recovery ? '' : readCode(req.body.code)
    await attempt(db, `mfa:${req.user.id}`)
    const result = await db.$transaction(async (c) => {
      const u = await fresh(c, req)
      if (recovery) {
        if (!(await c.recoveryCode.deleteMany({ where: { user_id: u.id, code_hash: X.recoveryHash(recovery) } })).count) return null
      } else {
        const step = u.mfa_secret && X.matchTotp(X.decrypt(u.mfa_secret, config.encryptionKey), code, Number(u.mfa_last_step))
        if (!step) return null
        await c.user.update({ where: { id: u.id }, data: { mfa_last_step: step } })
      }
      await log(c, req, u, 'auth.login', recovery ? 'Signed in with a recovery code' : 'Signed in with an authenticator code')
      return { u, session: await finish(c, req, u) }
    })
    if (!result) {
      await log(db, req, req.user, 'auth.mfa_failed', 'Wrong authenticator or recovery code')
      fail('UNAUTHENTICATED', 'That code is not correct or was already used')
    }
    await clearAttempts(db, `mfa:${req.user.id}`)
    setSession(res, config, result.session)
    res.json({ stage: 'active', user: profile(result.u) })
  })

  // Sets the password from an invite. It does not sign in, so an authenticator code is still needed afterwards.
  r.post('/accept-invite', perIp, async (req, res) => {
    const token = V.text(req.body.token, 'Invite', { max: 100 }), next = V.newPassword(req.body.password)
    const find = (c: Tx) => c.invite.findFirst({ where: { token_hash: X.sha256(token), expires_at: { gt: new Date() }, user: { active: true } } })
    const gone = (): never => fail('EXPIRED', 'This invite has expired or was already used. Ask a partner for a new one.')
    const invite = await find(db) || gone()
    const hash = await X.hashPassword(next)
    const email = await db.$transaction(async (c) => {
      const u = await lockUser(c, invite.user_id)
      if (!await find(c)) gone()
      if (next.toLowerCase() === u.email) fail('VALIDATION', 'Your password cannot be your email')
      await c.invite.deleteMany({ where: { user_id: u.id } })
      await c.user.update({ where: { id: u.id }, data: { password_hash: hash } })
      await closeSessions(c, u.id)
      await log(c, req, u, 'auth.password_set', 'Password set from an invite')
      return u.email
    })
    res.json({ ok: true, email })
  })

  // Staff also get the super admin's announcements, and the managing partner their firm's plan.
  r.get('/me', signedIn(ctx), async (req, res) => {
    const u = req.user, f = req.firm
    const announcements = f && u.role !== 'client' ? await db.announcement.findMany({
      where: { ended_at: null, AND: [{ OR: [{ tenant_id: f.id }, { tenant_id: null }] }, { OR: [{ ends_on: null }, { ends_on: { gte: today() } }] }] }, select: { id: true, message: true }, orderBy: { created_at: 'desc' }, take: 3,
    }) : []
    res.json({
      user: { ...profile(u), permissions: permsOf(u.role, await req.roles()) }, firm: f && { id: f.id, name: f.name, stateCode: f.state_code }, announcements,
      plan: f && u.role === 'partner' ? { plan: f.plan, validUntil: dayText(f.valid_until) } : null,
    })
  })

  r.post('/change-password', signedIn(ctx), async (req, res) => {
    const next = V.newPassword(req.body.newPassword)
    await confirmPassword(req)
    if (next === req.body.password) fail('VALIDATION', 'Choose a password you are not using now')
    if (next.toLowerCase() === req.user.email) fail('VALIDATION', 'Your password cannot be your email')
    const hash = await X.hashPassword(next)
    await db.$transaction(async (c) => {
      const u = await fresh(c, req)
      await c.user.update({ where: { id: u.id }, data: { password_hash: hash } })
      await closeSessions(c, u.id, req.session.id)
      await log(c, req, u, 'auth.password_changed', 'Password changed; other devices signed out')
    })
    res.json({ ok: true })
  })

  // The next access token. A refresh token used again later means someone copied it: the session ends for both.
  r.post('/refresh', refresh({ db, config, onStolen: (req, u) => log(db, req, u, 'auth.token_reused', 'Signed out: an old sign-in token was used again') }))

  r.post('/logout', signedIn(ctx, ['mfa_setup', 'mfa', 'active']), async (req, res) => {
    await db.session.deleteMany({ where: { id: req.session.id } })
    dropSession(res, config)
    res.json({ ok: true })
  })
  r.post('/logout-all', signedIn(ctx), async (req, res) => {
    await db.$transaction(async (c) => {
      await lockUser(c, req.user.id)
      await closeSessions(c, req.user.id)
      await log(c, req, req.user, 'auth.logout_all', 'Signed out on all devices')
    })
    dropSession(res, config)
    res.json({ ok: true })
  })
  return r
}
