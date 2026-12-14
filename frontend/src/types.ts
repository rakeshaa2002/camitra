// Types shared by the rules, the service API and the screens.
import type { makeCtx } from './store/ctx.ts'
import type { createStore } from './store/core.ts'
import type { createApi, NoActor } from './store/api/index.ts'

export type Paise = number // money is always whole paise
export type IsoDate = string // YYYY-MM-DD

// A saved record. Only the fields that many files rely on are named; the rest are free.
export type Rec = { id: string; [field: string]: any }
export type User = Rec & { name: string; role: string; managerId?: string | null; entityId?: string; active?: boolean }
export type Entity = Rec & { legalName: string; tradeName?: string; status?: string; partnerId?: string | null }
export type Task = Rec & { title: string; entityId: string; status: string; dueDate?: IsoDate }
export type Line = { accountId: string; dr?: Paise; cr?: Paise; [field: string]: any } // an empty side is left out
export type Journal = Rec & { entityId: string; type: string; status: string; date: IsoDate; lines: Line[] }
export type Role = { label: string; scope: string; perms: string[]; [field: string]: any }

// Clients' accounting books.
export type Books = {
  settings: Record<string, any>; counters: Record<string, any>; bank: Record<string, any>; gst2b: Record<string, any>; docCounters: Record<string, any>; budgets: Record<string, any>; einvoice: Record<string, any>
  accounts: Rec[]; journals: Journal[]; items: Rec[]
} & Record<'docs' | 'stockDocs' | 'assets' | 'costCentres' | 'tdsCerts' | 'locations' | 'teams' | 'priceLists' | 'priceRules' | 'agents' | 'commissionRates' | 'boms' | 'channels' | 'posBills' | 'ecomOrders'
  | 'pdcs' | 'followUps' | 'paymentRuns' | 'milestones', any[]>
  & { [part in 'allocs' | 'commissionRuns' | 'employees' | 'salarySheets']?: any[] } // made when first used

// One firm's whole database (data/newFirm.ts builds an empty one). With the backend, a browser holds only its person's share.
export type Db = {
  meta: Record<string, any>; firm: Record<string, any>; firmEntity: Entity; settings: Record<string, any>; books: Books
  chat: { channels: Rec[]; messages: Rec[] }; site: Record<string, any>; licence: Record<string, any>; hrConfig: Record<string, any>; esignConfig: Record<string, any>
  users: User[]; entities: Entity[]; tasks: Task[]; roles?: Record<string, any>
} & Record<'idempotency' | 'rateLimits' | 'salaries' | 'trainingProgress' | 'hrProfiles' | 'stipends', Record<string, any>>
  & Record<'holidays' | 'engagements' | 'obligations' | 'docRequests' | 'documents' | 'docFolders' | 'communications' | 'notifications' | 'leads' | 'spamLeads' | 'invoices' | 'extraWork' | 'timesheets' | 'attendance'
  | 'attendanceCorrections' | 'leaves' | 'staffAssets' | 'employees' | 'employeeDocs' | 'performance' | 'portalLinks' | 'audit' | 'webhooks' | 'supportGrants' | 'backups' | 'restoreDrills' | 'handovers' | 'conflicts'
  | 'overrides' | 'metricsHistory' | 'auditFiles' | 'itrRecords' | 'notices' | 'meetings' | 'payrollRuns' | 'appraisals' | 'courses' | 'knowledge' | 'clientNotes' | 'queries' | 'msgTemplates' | 'scheduledMsgs'
  | 'engagementLetters' | 'deletionRequests' | 'workRequests' | 'articles' | 'advances' | 'statutory' | 'stipendRuns' | 'salaryRevisions' | 'claims' | 'candidates' | 'exits' | 'hrRequests' | 'agreements'
  | 'esignRequests' | 'taxRecords' | 'clientForms', any[]>
  & { [part in 'calls' | 'chatReads' | 'otps']?: any } // made when first used

export type Store = ReturnType<typeof createStore>
export type Ctx = ReturnType<typeof makeCtx>
export type Api = ReturnType<typeof createApi>

// The API with the acting person filled in: methods lose their first argument, except the ones nobody signs in for.
type Bound<M, F> = M extends NoActor | `_${string}` ? F : F extends (actorId: any, ...rest: infer A) => infer R ? (...args: A) => R : F
export type BoundApi = { [G in keyof Api]: G extends 'ctx' ? Api[G] : { [M in keyof Api[G]]: Bound<M, Api[G][M]> } }
