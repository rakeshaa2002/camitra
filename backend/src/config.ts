// Settings from the environment. Anything missing or weak stops the server at startup, not at the first request.
import { fileURLToPath } from 'node:url'

type Env = Record<string, string | undefined>
const need = (env: Env, name: string): string => env[name] || (() => { throw new Error(`${name} is not set. Run "npm run setup" to add it to .env`) })()
// 32 random bytes: 64 hex characters (setup) or base64 (the values Render makes)
function key(env: Env, name: string): Buffer {
  const v = need(env, name)
  if (/^[0-9a-f]{64}$/i.test(v)) return Buffer.from(v, 'hex')
  if (/^[A-Za-z0-9+/]{43}=$/.test(v)) return Buffer.from(v, 'base64')
  throw new Error(`${name} must be 64 hex characters`)
}
// The public address: APP_URL, or the one Render gives the service.
export const appUrl = (env: Env = process.env) => env.APP_URL || env.RENDER_EXTERNAL_URL || 'http://localhost:5173'

export function databaseUrl(env: Env = process.env) {
  const part = (name: string, fallback: string) => encodeURIComponent(env[name] || fallback)
  // Render's database accepts only encrypted connections from outside Render.
  if (env.DATABASE_URL) return /\.render\.com[:/]/.test(env.DATABASE_URL) && !env.DATABASE_URL.includes('sslmode=') ? `${env.DATABASE_URL}${env.DATABASE_URL.includes('?') ? '&' : '?'}sslmode=require` : env.DATABASE_URL
  return `postgres://${part('DB_USER', 'ca_firm')}:${encodeURIComponent(need(env, 'DB_PASSWORD'))}@${env.DB_HOST || '127.0.0.1'}:${env.DB_PORT || 5432}/${part('DB_NAME', 'ca_firm')}`
}
export function loadConfig(env: Env = process.env) {
  return {
    port: Number(env.PORT || 4000),
    databaseUrl: databaseUrl(env),
    encryptionKey: key(env, 'APP_ENCRYPTION_KEY'),
    jwtSecret: key(env, 'JWT_SECRET'), // signs the access tokens; changing it makes every browser ask for a new one
    corsOrigins: (env.CORS_ORIGINS || appUrl(env)).split(',').map((s) => s.trim()).filter(Boolean),
    cookieSecure: env.COOKIE_SECURE !== 'false', // only local http may switch this off
    trustProxy: Number(env.TRUST_PROXY || 0), // number of reverse proxies in front of the API
    webDir: env.SERVE_APP === 'true' ? fileURLToPath(new URL('../../frontend/dist', import.meta.url)) : '', // the built app, when one server answers for both (Render)
    logRequests: env.LOG_REQUESTS !== 'false', // one line per request in the terminal
    // The Practice Assistant's knowledge answers (src/rag): off without a Gemini key. Chat models are tried in this order.
    ai: {
      key: env.GEMINI_API_KEY || '',
      models: (env.GEMINI_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-flash-lite-latest,gemini-3.5-flash').split(',').map((s) => s.trim()).filter(Boolean),
      embedModel: env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
      dims: 768,
      qdrantUrl: env.QDRANT_URL || 'http://127.0.0.1:6333',
      qdrantKey: env.QDRANT_API_KEY || '',
    },
  }
}

// Same values as the app's security settings (frontend/src/data/seed/admin.ts).
export const POLICY = {
  passwordMin: 12, passwordMax: 128,
  attempts: 5, ipAttempts: 60, windowMin: 15,
  accessMin: 15, idleMin: 30, sessionHours: 12, pendingMin: 10, inviteHours: 72,
  joinDays: 14, joinMails: 40, joinTries: 200, // joining forms: how long a link works, emails per sender and requests per address in windowMin
}
