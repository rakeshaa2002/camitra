// The one super admin, created by setup or the command line.
import { addPerson, audit, issueInvite } from './accounts.ts'
import { appUrl } from './mail.ts'
import * as V from './validate.ts'
import type { Db } from './types.ts'

export const signInLink = ({ inviteToken }: { inviteToken: string }) => `${appUrl()}/#/login?invite=${inviteToken}`

export function createAdmin(db: Db, o: { name?: unknown; email?: unknown }) {
  const name = V.text(o.name, 'Name'), email = V.email(o.email)
  return db.$transaction(async (c) => {
    const u = await addPerson(c, { email, name, role: 'superadmin', title: 'Super Admin' })
    if (!u) throw new Error('There is already a super admin, or this email has an account. Use reset-access for a new link.')
    await audit(c, { tenantId: null, actor: null, action: 'admin.create', targetId: u.id, summary: 'Super admin created' })
    return issueInvite(c, u.id)
  })
}
