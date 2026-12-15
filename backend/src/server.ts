// Starts the API: settings, migrations, then requests.
// Due dates and "today" follow India's clock wherever the server runs.
process.env.TZ ||= 'Asia/Kolkata'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { loadConfig } from './config.ts'
import { createDb, migrate } from './db.ts'
import { createApp } from './app.ts'
import { firstStart } from './firststart.ts'

const config = loadConfig()
const db = createDb(config.databaseUrl)
const app = createApp({ db, config })

// The port opens first, because a host such as Render gives up on a server that is slow to open it. Requests wait until
// the database is up to date.
const { promise: ready, resolve: open } = Promise.withResolvers<void>()
const server = createServer((req, res) => { ready.then(() => app(req, res)) })
server.once('error', (err) => { console.error(err.message); process.exit(1) })
server.listen(config.port)
await once(server, 'listening')
await migrate(config.databaseUrl)
await firstStart(db)
open()
console.log(`CA Firm API listening on http://localhost:${config.port} (health: http://localhost:${config.port}/health)`)

// Once an hour, drop expired sessions and attempt counters.
const timer = setInterval(async () => {
  try {
    const now = new Date()
    await db.session.deleteMany({ where: { expires_at: { lt: now } } })
    await db.authThrottle.deleteMany({ where: { reset_at: { lt: now } } })
    await db.workspaceOp.deleteMany({ where: { at: { lt: new Date(now.getTime() - 7 * 864e5) } } })
  } catch (e) { console.error('[cleanup]', (e as Error).message) }
}, 60 * 60000)

// Every minute: reminders, scheduled messages and document checks of the firms.
const minute = setInterval(() => app.locals.spaces.tick().catch((e: Error) => console.error('[jobs]', e.message)), 60000)

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { clearInterval(timer); clearInterval(minute); server.close(async () => { await db.$disconnect(); process.exit(0) }) })
}
