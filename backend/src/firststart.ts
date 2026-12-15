// The first start on a server without a command line (Render's free plan): makes the super admin and the demo company,
// once, from ADMIN_EMAIL, ADMIN_PASSWORD and DEMO_PASSWORD. Without these settings it does nothing, so a demo company
// still appears only when someone asks for it. A wrong value is reported in the log and tried again at the next start.
import { createAdmin } from './admin.ts'
import { createDemoFirm, DEMO_NOTE } from './demo.ts'
import type { Db } from './types.ts'

export async function firstStart(db: Db, env: Record<string, string | undefined> = process.env) {
  const step = async (what: string, fn: () => Promise<unknown>) => {
    try { await fn(); console.log(`[setup] ${what}: done`) } catch (e) { console.error(`[setup] ${what}: not made. ${(e as Error).message}`) }
  }
  const [email, password, demo] = ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'DEMO_PASSWORD'].map((k) => env[k]?.trim()) // the sign-in page ignores spaces around a password too
  if (email && password && !(await db.user.count({ where: { role: 'superadmin' } }))) await step('Super admin', () => createAdmin(db, { name: env.ADMIN_NAME || 'Super Admin', email, password }))
  if (demo && !(await db.tenant.count({ where: { note: DEMO_NOTE } }))) await step('Demo company', () => createDemoFirm(db, { password: demo }))
}
