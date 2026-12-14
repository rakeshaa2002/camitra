// Launches the backend API (port 4000) and frontend Vite server (port 5173) together from the repo root,
// after starting the Practice Assistant's vector database (Qdrant, docker-compose.yml) if Docker is running.
import { spawn, spawnSync } from 'node:child_process'

const docker = spawnSync('docker', ['compose', 'up', '-d', 'qdrant'], { stdio: 'inherit', timeout: 120000 })
if (docker.status !== 0) console.warn('\n[dev] Could not start the vector database with Docker. Start Docker Desktop and run "docker compose up -d"; until then the assistant answers only from live data.\n')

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
