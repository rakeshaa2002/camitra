// Launches the backend API (port 4000) and frontend Vite server (port 5173) together from the repo root,
// after starting the databases in Docker (backend/docker-compose.yml): PostgreSQL, unless .env uses one installed on this
// computer, and Qdrant for the Practice Assistant.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const env = existsSync('backend/.env') ? readFileSync('backend/.env', 'utf8') : ''
const ownData = /^DB_ADMIN_PASSWORD=\S/m.test(env) // the app's data is in Docker too
const docker = spawnSync('docker', ['compose', 'up', '-d', '--wait', ...(ownData ? ['db'] : []), 'qdrant'], { cwd: 'backend', stdio: 'inherit', timeout: 120000 })
if (docker.status !== 0) {
  console.warn(`\n[dev] Could not start the databases with Docker. Open Docker Desktop, wait until it is running, then run this again.${ownData ? '' : ' Until then the assistant answers only from live data.'}\n`)
  if (ownData) process.exit(1) // the backend cannot start without its database
}

const TARGETS = ['backend', 'frontend']
const npmCli = process.env.npm_execpath
const children = []
let shuttingDown = false

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  process.exitCode = code
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM')
  }
}

for (const dir of TARGETS) {
  const args = ['--prefix', dir, 'run', 'dev']
  const child = npmCli
    ? spawn(process.execPath, [npmCli, ...args], { stdio: 'inherit' })
    : spawn('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' })

  child.on('exit', (code, signal) => {
    if (shuttingDown) return
    shutdown(signal ? 0 : (code ?? 0))
  })
  children.push(child)
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => shutdown(0))
}
