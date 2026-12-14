// A demo company for showing the app: a separate firm filled with the app's sample data, and a sign-in for each sample
// person, all with one password. Real firms start empty; this is only made on purpose from the command line.
import { buildSeed } from '../../frontend/src/data/seed/index.ts'
import { todayIso } from '../../frontend/src/lib/dates.ts'
import { audit, clientCards, lockFirm, staffCards } from './accounts.ts'
import { hashPassword } from './crypto.ts'
import { ROLES } from './rbac.ts'
import { Space } from './workspace/space.ts'
import { writeRecords } from './workspace/spaces.ts'
import * as V from './validate.ts'
import type { Db } from './types.ts'

export const DEMO_NAME = 'Iyer & Menon Associates (Demo)'
export const DEMO_PASSWORD = 'IyerMenon@2026'
export const DEMO_NOTE = 'Demo company with sample data'

export type DemoLogin = { name: string; role: string; title: string; email: string; client?: string }

export async function createDemoFirm(db: Db, o: { name?: unknown; password?: unknown } = {}) {
  const name = V.text(o.name ?? DEMO_NAME, 'Name'), password = V.newPassword(o.password ?? DEMO_PASSWORD)
  const seed: any = buildSeed(todayIso())
  const staff = seed.users.filter((u: any) => ROLES[u.role] && !['client', 'superadmin', 'support'].includes(u.role))
  const clients = seed.users.filter((u: any) => u.role === 'client' && u.entityId)
  const emails = [...staff, ...clients].map((u: any) => u.email.toLowerCase())
  if (await db.tenant.findFirst({ where: { name } })) throw new Error(`There is already a company called "${name}"`)
  const taken = await db.user.findMany({ where: { email: { in: emails } }, select: { email: true } })
  if (taken.length) throw new Error(`These emails already have accounts: ${taken.map((u) => u.email).join(', ')}`)
  const hash = await hashPassword(password)

  return db.$transaction(async (c) => {
    const t = await c.tenant.create({ data: { name, state_code: seed.firm.stateCode, note: DEMO_NOTE } })
    const ids: Record<string, string> = {} // the sample's person id → the account id
    for (const u of staff) {
      const made = await c.user.create({ data: { tenant_id: t.id, email: u.email.toLowerCase(), name: u.name, role: u.role, title: u.title || '', phone: u.phone || '', team: u.team || '', password_hash: hash } })
      ids[u.id] = made.id
    }
    for (const u of staff) if (ids[u.managerId]) await c.user.update({ where: { id: ids[u.id] }, data: { manager_id: ids[u.managerId] } })
    const links: Record<string, string> = {} // client account id → the client's id in the app
    for (const u of clients) {
      const e = seed.entities.find((x: any) => x.id === u.entityId)
      const cl = await c.client.create({ data: { tenant_id: t.id, name: e.legalName, type: e.type || '', state_code: e.stateCode || '' } })
      await c.user.create({ data: { tenant_id: t.id, email: u.email.toLowerCase(), name: u.name, role: 'client', title: u.title || '', phone: u.phone || '', client_id: cl.id, password_hash: hash } })
      links[cl.id] = e.id
    }
    await c.workspace.create({ data: { tenant_id: t.id } })

    seed.firm.id = t.id; seed.meta.tenantId = t.id
    const space = new Space([], 0)
    space.attempt(() => space.fill(seed))
    const cards = JSON.parse(JSON.stringify(await staffCards(c, t.id))) // dates as text, as the app expects
    const portal = (await clientCards(c, t.id)).map((x) => ({ ...x, entityId: links[x.id] }))
    space.attempt((api) => { api.session.syncFirm({ name }); api.session.syncStaff(cards); api.session.syncClients(portal) })
    await writeRecords(c, t.id, space.take())
    await c.workspace.update({ where: { tenant_id: t.id }, data: { rev: 1, updated_at: new Date() } })
    await audit(c, { tenantId: t.id, actor: null, action: 'platform.demo_firm', targetId: null, summary: `Demo company "${name}" made from the command line with sample data` })

    const logins: DemoLogin[] = [
      ...staff.map((u: any) => ({ name: u.name, role: ROLES[u.role].label, title: u.title || '', email: u.email.toLowerCase() })),
      ...clients.map((u: any) => ({ name: u.name, role: 'Client', title: u.title || '', email: u.email.toLowerCase(), client: seed.entities.find((x: any) => x.id === u.entityId).legalName })),
    ]
    return { tenantId: t.id, name, password, logins }
  }, { timeout: 180000, maxWait: 20000 })
}

// Fills the demo company again with today's sample data. Its accounts, emails and passwords stay the same (a new
// --password changes them all), so the logins handed out keep working; everything the company did is replaced.
export async function refreshDemoFirm(db: Db, o: { name?: unknown; password?: unknown } = {}) {
  const name = V.text(o.name ?? DEMO_NAME, 'Name')
  const t = await db.tenant.findFirst({ where: { name } })
  if (!t) throw new Error(`There is no company called "${name}". Run demo-firm without --refresh to make it`)
  if (t.note !== DEMO_NOTE) throw new Error(`"${name}" was not made by this command, so it is left alone`)
  const seed: any = buildSeed(todayIso())
  const staff = seed.users.filter((u: any) => ROLES[u.role] && !['client', 'superadmin', 'support'].includes(u.role))
  const clients = seed.users.filter((u: any) => u.role === 'client' && u.entityId)
  const changed = o.password != null ? await hashPassword(V.newPassword(o.password)) : null
  const fresh = changed ?? (await hashPassword(DEMO_PASSWORD)) // for sample people who have no account yet
  const emails = [...staff, ...clients].map((u: any) => u.email.toLowerCase())
  const elsewhere = await db.user.findMany({ where: { email: { in: emails }, NOT: { tenant_id: t.id } }, select: { email: true } })
  if (elsewhere.length) throw new Error(`These emails belong to another company: ${elsewhere.map((u) => u.email).join(', ')}`)

  return db.$transaction(async (c) => {
    await lockFirm(c, t.id)
    const have = new Map((await c.user.findMany({ where: { tenant_id: t.id } })).map((u) => [u.email.toLowerCase(), u]))
    const ids: Record<string, string> = {}
    for (const u of staff) {
      const email = u.email.toLowerCase(), old = have.get(email)
      const data = { name: u.name, role: u.role, title: u.title || '', phone: u.phone || '', team: u.team || '', active: true, ...(changed ? { password_hash: changed } : {}) }
      if (old) { await c.user.update({ where: { id: old.id }, data }); ids[u.id] = old.id } else ids[u.id] = (await c.user.create({ data: { tenant_id: t.id, email, ...data, password_hash: fresh } })).id
    }
    for (const u of staff) await c.user.update({ where: { id: ids[u.id] }, data: { manager_id: ids[u.managerId] || null } })
    const links: Record<string, string> = {}
    for (const u of clients) {
      const e = seed.entities.find((x: any) => x.id === u.entityId)
      const email = u.email.toLowerCase(), old = have.get(email)
      const row = { name: e.legalName, type: e.type || '', state_code: e.stateCode || '' }
      let clientId = old?.client_id
      if (old && clientId) {
        await c.client.updateMany({ where: { tenant_id: t.id, id: clientId }, data: row })
        await c.user.update({ where: { id: old.id }, data: { name: u.name, title: u.title || '', phone: u.phone || '', active: true, ...(changed ? { password_hash: changed } : {}) } })
      } else {
        clientId = (await c.client.create({ data: { tenant_id: t.id, ...row } })).id
        await c.user.create({ data: { tenant_id: t.id, email, name: u.name, role: 'client', title: u.title || '', phone: u.phone || '', client_id: clientId, password_hash: fresh } })
      }
      links[clientId] = e.id
    }
    // everything the company did goes; the audit log is append-only and stays
    await c.workspaceOp.deleteMany({ where: { tenant_id: t.id } })
    await c.record.deleteMany({ where: { tenant_id: t.id } })
    await c.file.deleteMany({ where: { tenant_id: t.id } })
    await c.joiningForm.deleteMany({ where: { tenant_id: t.id } })
    await c.clientForm.deleteMany({ where: { tenant_id: t.id } })
    const w = await c.workspace.upsert({ where: { tenant_id: t.id }, create: { tenant_id: t.id }, update: {} })

    seed.firm.id = t.id; seed.meta.tenantId = t.id
    const space = new Space([], 0)
    space.attempt(() => space.fill(seed))
    const cards = JSON.parse(JSON.stringify(await staffCards(c, t.id)))
    const portal = (await clientCards(c, t.id)).map((x) => ({ ...x, entityId: links[x.id] }))
    space.attempt((api) => { api.session.syncFirm({ name }); api.session.syncStaff(cards); api.session.syncClients(portal) })
    await writeRecords(c, t.id, space.take())
    await c.workspace.update({ where: { tenant_id: t.id }, data: { rev: w.rev + 1, updated_at: new Date() } })
    await audit(c, { tenantId: t.id, actor: null, action: 'platform.demo_firm', targetId: null, summary: `Demo company "${name}" filled again with today's sample data from the command line` })

    const logins: DemoLogin[] = [
      ...staff.map((u: any) => ({ name: u.name, role: ROLES[u.role].label, title: u.title || '', email: u.email.toLowerCase() })),
      ...clients.map((u: any) => ({ name: u.name, role: 'Client', title: u.title || '', email: u.email.toLowerCase(), client: seed.entities.find((x: any) => x.id === u.entityId).legalName })),
    ]
    return { tenantId: t.id, name, password: changed ? V.newPassword(o.password) : null, logins }
  }, { timeout: 180000, maxWait: 20000 })
}
