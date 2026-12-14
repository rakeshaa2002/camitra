// The Prisma client, and bringing the database up to date.
// Plain SQL ($queryRaw) is used only where Prisma has no equivalent: row locks, the attempt counter and a firm's records in bulk.
import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { PrismaPg } from '@prisma/adapter-pg'
import prisma from '@prisma/client'
import pg from 'pg'

export function createDb(url: string) {
  const adapter = new PrismaPg({ connectionString: url, max: 10, connectionTimeoutMillis: 10000, options: '-c TimeZone=UTC' }, { onPoolError: (e) => console.error('[db]', e.message) }) // a dropped idle connection must not stop the server
  // Opening a large firm or saving a long import takes longer than Prisma's usual 5 seconds.
  return new prisma.PrismaClient({ adapter, transactionOptions: { maxWait: 15000, timeout: 60000 } })
}

// Days are stored as dates without a time.
export function day(text: string): Date
export function day(text: string | null): Date | null
export function day(text: string | null) { return text ? new Date(text) : null }
export const dayText = (date: Date | null | undefined): string | null => (date ? date.toISOString().slice(0, 10) : null)
// Today in the server's time zone, to compare with stored days.
export const today = () => day(new Date().toLocaleDateString('en-CA'))

const root = fileURLToPath(new URL('..', import.meta.url))
const cli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const run = (url: string, ...args: string[]) => promisify(execFile)(process.execPath, [cli, ...args], { cwd: root, env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' } })
  .catch((e: { stdout?: string; stderr?: string; message: string }) => { throw new Error(`The database could not be updated:\n${e.stdout || ''}${e.stderr || e.message}`) })

// Runs new migrations with "prisma migrate deploy". It asks the database first, so a normal start stays quick.
export async function migrate(url: string) {
  const folders = (await readdir(new URL('../prisma/migrations/', import.meta.url), { withFileTypes: true })).filter((f) => f.isDirectory()).map((f) => f.name)
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  let done: string[] = []; let before: string[] = []
  try {
    const has = async (table: string) => (await c.query('SELECT to_regclass($1) AS t', [`public.${table}`])).rows[0].t
    if (await has('_prisma_migrations')) done = (await c.query('SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')).rows.map((r) => r.name)
    // a database from before Prisma: tell it which migrations have already run
    if (await has('schema_migrations')) before = (await c.query('SELECT name FROM schema_migrations ORDER BY name')).rows.map((r) => r.name.replace(/\.sql$/, '')).filter((n) => !done.includes(n))
  } finally { await c.end() }
  const todo = folders.filter((f) => !done.includes(f) && !before.includes(f))
  if (!todo.length && !before.length) return
  for (const name of before) await run(url, 'migrate', 'resolve', '--applied', name)
  await run(url, 'migrate', 'deploy')
  console.log(`[db] migrated ${todo.join(', ')}`)
}
