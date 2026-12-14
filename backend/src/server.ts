// Starts the API: settings, migrations, then requests.
// Due dates and "today" follow India's clock wherever the server runs.
process.env.TZ ||= 'Asia/Kolkata'
import { loadConfig } from './config.ts'
import { createDb, migrate } from './db.ts'
import { createApp } from './app.ts'

const config = loadConfig()
await migrate(config.databaseUrl)
const db = createDb(config.databaseUrl)
const app = createApp({ db, config })
const server = app.listen(config.port, (err) => {
  if (err) { console.error(err.message); process.exit(1) }
  console.log(`CA Firm API listening on http://localhost:${config.port} (health: http://localhost:${config.port}/health)`)
})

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
