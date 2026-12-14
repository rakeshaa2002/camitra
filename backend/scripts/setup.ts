// First-time setup, safe to run again: .env with random secrets, PostgreSQL in Docker with the database, and the super admin.
// With an empty DB_ADMIN_PASSWORD in .env it uses a PostgreSQL installed on this computer instead, and asks for its admin
// password, which is used once to create the database and is not saved.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import pg from 'pg'
import { loadConfig } from '../src/config.ts'
import { createDb, migrate } from '../src/db.ts'
import { createAdmin, signInLink } from '../src/admin.ts'

const here = (f: string) => new URL(`../${f}`, import.meta.url)
let hidden = false
const rl = createInterface({ input: process.stdin, terminal: !!process.stdin.isTTY, output: new Writable({ write(chunk, enc, next) { if (!hidden) process.stdout.write(chunk, enc); next() } }) })
const piped = process.stdin.isTTY ? null : rl[Symbol.asyncIterator]() // answers from a file or another program
const line = async (question: string): Promise<string> => { if (!piped) return rl.question(question); process.stdout.write(question); return (await piped.next()).value ?? '' }
const ask = async (question: string) => (await line(question)).trim()
async function askHidden(question: string) {
  process.stdout.write(question); hidden = true
  try { return await line('') } finally { hidden = false; process.stdout.write('\n') }
}

async function createDatabase({ user, password, database }: { user: string; password: string; database: string }, url: URL) {
  const docker = process.env.DB_ADMIN_PASSWORD
  const as = docker ? 'postgres' : await ask('PostgreSQL admin user [postgres]: ') || 'postgres'
  const admin = new pg.Client({ host: url.hostname, port: Number(url.port), user: as, password: docker || await askHidden(`Password for "${as}" (typing is hidden): `), database: 'postgres' })
  await admin.connect()
  try {
    const role = (await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user])).rowCount
    // The app signs in as its own user, which can reach only its own databases.
    await admin.query(`${role ? 'ALTER' : 'CREATE'} ROLE ${admin.escapeIdentifier(user)} LOGIN PASSWORD ${admin.escapeLiteral(password)}`)
    for (const name of [database, `${database}_test`]) {
      if ((await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount) continue
      await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)} OWNER ${admin.escapeIdentifier(user)}`)
      await admin.query(`REVOKE ALL ON DATABASE ${admin.escapeIdentifier(name)} FROM PUBLIC`)
      console.log(`Created database ${name}`)
    }
  } finally { await admin.end() }
}

const codeOf = (e: unknown) => (e as { code?: string }).code || ''
let db: ReturnType<typeof createDb> | undefined
try {
  try {
    writeFileSync(here('.env'), readFileSync(here('.env.example'), 'utf8')
      .replace(/^DB_PASSWORD=$/m, `DB_PASSWORD=${randomBytes(24).toString('hex')}`)
      .replace(/^DB_ADMIN_PASSWORD=$/m, `DB_ADMIN_PASSWORD=${randomBytes(24).toString('hex')}`)
      .replace(/^APP_ENCRYPTION_KEY=$/m, `APP_ENCRYPTION_KEY=${randomBytes(32).toString('hex')}`)
      .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${randomBytes(32).toString('hex')}`), { flag: 'wx', mode: 0o600 })
    console.log('Created .env')
  } catch (e) { if (codeOf(e) !== 'EEXIST') throw e } // never replaced: a new key would make saved authenticator secrets unreadable
  // an .env from before sign-in used JWT
  const env = readFileSync(here('.env'), 'utf8')
  if (!/^JWT_SECRET=./m.test(env)) { writeFileSync(here('.env'), `${env.replace(/^JWT_SECRET=.*\r?\n?/m, '').trimEnd()}\n\nJWT_SECRET=${randomBytes(32).toString('hex')}\n`); console.log('Added JWT_SECRET to .env') }
  process.loadEnvFile(here('.env'))

  if (process.env.DB_ADMIN_PASSWORD && !process.env.DATABASE_URL) {
    console.log('Starting PostgreSQL in Docker (the first time downloads it)')
    if (spawnSync('docker', ['compose', 'up', '-d', '--wait', 'db'], { cwd: here('.'), stdio: 'inherit' }).status !== 0) throw new Error('Docker could not start the database. Open Docker Desktop, wait until it is running, then run this again')
  }

  const config = loadConfig(), url = new URL(config.databaseUrl)
  const target = { user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: url.pathname.slice(1) }
  const test = new pg.Client({ connectionString: config.databaseUrl })
  try { await test.connect(); await test.end() } catch (e) {
    if (!['28P01', '28000', '3D000'].includes(codeOf(e))) throw e // wrong password, unknown user or no such database
    await createDatabase(target, url)
  }
  await migrate(config.databaseUrl)
  db = createDb(config.databaseUrl)
  console.log(`Database "${target.database}" is ready on port ${url.port}`)

  if (await db.user.count({ where: { role: 'superadmin' } })) console.log('The super admin already exists')
  else {
    console.log('\nNow the super admin, who adds CA firms:')
    const invite = await createAdmin(db, { name: await ask('Your name: '), email: await ask('Your email: ') })
    console.log(`\nStart the backend (npm run dev) and the frontend, then open this link to choose your password:\n\n${signInLink(invite)}\n`)
  }
} catch (e) {
  console.error(`\nSetup stopped: ${codeOf(e) === 'ECONNREFUSED' ? 'PostgreSQL is not running, or DB_PORT in .env is wrong' : (e as Error).message}`)
  process.exitCode = 1
} finally { rl.close(); await db?.$disconnect() }
