// Types shared by the backend's files.
import type { Prisma, PrismaClient } from '@prisma/client'
import type { loadConfig } from './config.ts'
import type { createSpaces } from './workspace/spaces.ts'

export type { User, Tenant } from '@prisma/client'
export type Db = PrismaClient
// A transaction, or the client itself: both have the same tables.
export type Tx = Prisma.TransactionClient
export type Config = ReturnType<typeof loadConfig>
export type Spaces = ReturnType<typeof createSpaces>
export type Ctx = { db: Db; config: Config; spaces: Spaces }
// What a role may do in one firm: the defaults with the firm's changes (frontend/src/domain/rbac.ts mergeRoles()).
export type FirmRoles = Record<string, { perms: string[] }>
// A firm's data as the app keeps it (frontend/src). It is typed there; here it is passed through to the app's rules.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FirmData = any
// How a part of a firm's data is kept (frontend/src/store/parts.ts): one row per record, or one value.
export type Row = { text: string; pos: number }
export type Part = { kind: string | null; text?: string; rows?: Map<string, Row> }
// A change to one row: what it was and what it is now (undefined: not there).
export type Change = { part: string; id: string; before?: Row; after?: Row }
// Where a change came from, for the audit log.
export type From = { ip?: string; device?: string }
// A change sent by a browser (frontend/src/store/remote.ts), once guard.ts has read it.
export type Op = { group: string; method: string; seed: string; args: unknown[] }
// Someone acting, as far as the permission checks need.
export type Actor = { role: string; active: boolean }
