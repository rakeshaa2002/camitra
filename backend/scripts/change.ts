// After editing prisma/schema.prisma: npm run db:change -- what_changed
// Compares it with the database and writes the SQL as the next migration, to read before it runs. It changes no data itself.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)); const name = process.argv[2] || ''
if (!/^[a-z0-9_]{3,40}$/.test(name)) { console.error('Give it a name: npm run db:change -- what_changed'); process.exit(1) }
const cli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const sql = execFileSync(process.execPath, [cli, 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'], { cwd: root, encoding: 'utf8' })
if (!sql.trim() || /^-- This is an empty migration/.test(sql.trim())) { console.log('The database already matches prisma/schema.prisma'); process.exit() }
const next = Math.max(...readdirSync(`${root}prisma/migrations`).map((f) => parseInt(f, 10) || 0)) + 1
const folder = `prisma/migrations/${String(next).padStart(3, '0')}_${name}`
mkdirSync(root + folder); writeFileSync(`${root}${folder}/migration.sql`, sql)
console.log(`Wrote ${folder}/migration.sql. Read it, run "npx prisma generate", then start the backend to apply it.`)
   