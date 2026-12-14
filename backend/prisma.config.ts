// Settings for the prisma command. The database address comes from .env, put together in src/config.js.
import { existsSync } from 'node:fs'
import { defineConfig } from 'prisma/config'
import { databaseUrl } from './src/config.ts'

if (!process.env.DB_PASSWORD && !process.env.DATABASE_URL && existsSync('.env')) process.loadEnvFile('.env')
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // "prisma generate" runs right after npm install, before there is a .env
  datasource: { url: process.env.DB_PASSWORD || process.env.DATABASE_URL ? databaseUrl() : 'postgres://localhost/none' },
})
