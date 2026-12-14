// Service facade mirroring the blueprint's REST contract (§15). In production each method becomes an
// HTTP endpoint; the business rules stay in src/domain and are enforced server-side.
import { makeCtx } from '../ctx.ts'
import { syncRoles } from '../../domain/rbac.ts'
import { leadsApi } from './leads.ts'
import { workApi } from './work.ts'
import { docsApi } from './docs.ts'
import { clientsApi } from './clients.ts'
import { accountingApi } from './accounting.ts'
import { billingApi } from './billing.ts'
import { peopleApi } from './people.ts'
import { adminApi } from './admin.ts'
import { auditApi } from './audit.ts'
import { taxApi } from './tax.ts'
import { hrApi } from './hr.ts'
import { hrLifeApi } from './hrlife.ts'
import { practiceApi } from './practice.ts'
import { esignApi } from './esign.ts'
import { erpApi } from './erp.ts'
import { stockApi } from './stock.ts'
import { financeApi } from './finance.ts'
import type { Api, BoundApi, Store } from '../../types.ts'

export function createApi(store: Store, opts: Parameters<typeof makeCtx>[1] = {}) {
  const ctx = makeCtx(store, opts)
  syncRoles(store.get()?.roles)
  store.subscribe(() => syncRoles(store.get()?.roles))
  const admin = adminApi(ctx)
  return {
    ctx,
    leads: leadsApi(ctx), work: workApi(ctx), docs: docsApi(ctx), clients: clientsApi(ctx),
    accounting: accountingApi(ctx), erp: erpApi(ctx), stock: stockApi(ctx), finance: financeApi(ctx), billing: billingApi(ctx), people: peopleApi(ctx), audit: auditApi(ctx), tax: taxApi(ctx), hr: hrApi(ctx), hrlife: hrLifeApi(ctx), practice: practiceApi(ctx), esign: esignApi(ctx),
    admin, session: admin.session, notifications: admin.notifications, portal: admin.portal,
  }
}

// Returns the same API with the acting user pre-filled for actor-first methods.
const NO_ACTOR = ['createPublic', 'finishScan', 'runNudges', 'openLink', 'sendOtp', 'verifyOtp', 'needsMfa', 'login', 'switchTo', 'canManage', 'canReveal', 'canApproveLeave', 'canManageAssets', 'lastSeen', 'runScheduled', 'syncFirm', 'syncStaff', 'syncClients', 'joinForm', 'saveJoinDoc', 'submitJoinForm', 'intakeForm', 'saveIntakeDoc', 'submitIntake'] as const
export type NoActor = typeof NO_ACTOR[number]
const noActor = new Set<string>(NO_ACTOR)
export const takesActor = (method: string) => !noActor.has(method) && !method.startsWith('_')
export function bindActor(api: Api, actorId: string): BoundApi {
  const out: any = {}
  for (const [k, group] of Object.entries<any>(api)) {
    if (k === 'ctx' || typeof group !== 'object') { out[k] = group; continue }
    out[k] = {}
    for (const [m, fn] of Object.entries<any>(group)) {
      if (typeof fn !== 'function') { out[k][m] = fn; continue }
      out[k][m] = takesActor(m) ? (...args) => group[m](actorId, ...args) : (...args) => group[m](...args)
    }
  }
  return out
}
