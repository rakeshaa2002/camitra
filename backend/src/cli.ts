// Command line for the super admin: the first account, and a way back in. Firms are added in the app.
import { parseArgs } from 'node:util'
import { databaseUrl } from './config.ts'
import { createDb, migrate } from './db.ts'
import { audit, lockUser, resetAccess } from './accounts.ts'
import { createAdmin, signInLink } from './admin.ts'
import { createDemoFirm, refreshDemoFirm } from './demo.ts'
import * as V from './validate.ts'
import type { Db } from './types.ts'

type Options = { name?: string; email?: string; mfa?: boolean; password?: string; refresh?: boolean }

const HELP = `Commands:
  create-admin --name "Full name" --email you@company.com   the one super admin, who adds CA firms
  reset-access --email you@company.com [--mfa]              new sign-in link for anyone (--mfa: also the authenticator)
  demo-firm [--name "Company"] [--password "..."]           a separate demo company with the sample data and a sign-in for each sample person
  demo-firm --refresh [--name "Company"] [--password "..."] fill that demo company again with today's sample data; its sign-ins stay the same`

const showInvite = (i: { inviteToken: string; expiresAt: Date }) => console.log(`Sign-in link (shown once, valid until ${i.expiresAt.toISOString()}):\n${signInLink(i)}`)

const COMMANDS: Record<string, (db: Db, o: Options) => Promise<void>> = {
  async 'create-admin'(db, o) { showInvite(await createAdmin(db, o)) },
  async 'demo-firm'(db, o) {
    const made = o.refresh ? await refreshDemoFirm(db, o) : await createDemoFirm(db, o)
    console.log(o.refresh ? `Filled "${made.name}" again with today's sample data. ${made.password ? `Every sign-in below now uses the password ${made.password}` : 'Passwords are unchanged'}` : `Made "${made.name}". Every sign-in below uses the password ${made.password}`)
    for (const p of made.logins) console.log(`  ${p.email.padEnd(28)} ${p.role.padEnd(18)} ${p.name}${p.client ? ` (${p.client})` : ''}`)
  },
  async 'reset-access'(db, o) {
    const email = V.email(o.email)
    showInvite(await db.$transaction(async (c) => {
      const found = await c.user.findFirst({ where: { email, active: true }, select: { id: true } })
      if (!found) throw new Error('No active account with that email')
      const u = await lockUser(c, found.id)
      await audit(c, { tenantId: u.tenant_id, actor: null, action: 'users.reset_access', targetId: u.id, summary: `Reset access for ${u.name} from the command line${o.mfa ? ', including the authenticator app' : ''}` })
      return resetAccess(c, u.id, { mfa: !!o.mfa })
    }))
  },
}

let db: Db | undefined
try {
  const { positionals: [command = ''], values } = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, email: { type: 'string' }, mfa: { type: 'boolean' }, password: { type: 'string' }, refresh: { type: 'boolean' } } })
  if (Object.hasOwn(COMMANDS, command)) {
    const url = databaseUrl()
    await migrate(url)
    db = createDb(url)
    await COMMANDS[command](db, values)
  } else {
    console.log(HELP)
    if (command) process.exitCode = 1
  }
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
} finally { await db?.$disconnect() }
