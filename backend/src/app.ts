// The Express app: security headers, allowed origins, routes and error replies.
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import type { Config, Db } from './types.ts'
import { ApiError, STATUS, fail } from './errors.ts'
import { authRoutes } from './routes/auth.ts'
import { clientRoutes } from './routes/clients.ts'
import { joiningRoutes } from './routes/joining.ts'
import { intakeRoutes } from './routes/intake.ts'
import { platformRoutes } from './routes/platform.ts'
import { userRoutes } from './routes/users.ts'
import { workspaceRoutes } from './routes/workspace.ts'
import { assistantRoutes } from './routes/assistant.ts'
import { callRoutes } from './routes/calls.ts'
import { createAssistant } from './rag/assistant.ts'
import { gemini } from './rag/gemini.ts'
import { qdrant } from './rag/vectors.ts'
import type { Llm } from './rag/gemini.ts'
import type { Store } from './rag/vectors.ts'
import { createSpaces } from './workspace/spaces.ts'
import { logRequests } from './log.ts'

// `ai` replaces Gemini and Qdrant in the tests.
export function createApp({ db, config, ai }: { db: Db; config: Config; ai?: { llm: Llm; store: Store } }) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.trustProxy)
  if (config.logRequests) app.use(logRequests)

  // The built app, when this server also answers for the website. It comes first, so the API's strict headers do not apply to it.
  if (config.webDir) app.use(express.static(config.webDir, {
    setHeaders: (res, file) => {
      res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'", 'Cache-Control': /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache' }) // file names in assets/ change with their content
      if (config.cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000')
    },
  }))

  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' })
    if (config.cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000')
    // Browsers always send Origin on cross-site writes, so refusing unknown origins blocks forged requests.
    const origin = req.get('origin')
    res.vary('Origin')
    if (!origin) return next()
    if (!config.corsOrigins.includes(origin)) fail('FORBIDDEN', 'This website is not allowed to use the API')
    res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' })
    if (req.method !== 'OPTIONS') return next()
    res.set({ 'Access-Control-Allow-Methods': 'GET, POST, PATCH', 'Access-Control-Allow-Headers': 'Content-Type, X-Join-Token', 'Access-Control-Max-Age': '600' }).sendStatus(204)
  })
  const spaces = app.locals.spaces = createSpaces({ db })
  const ctx = { db, config, spaces }
  const { key, models, embedModel, dims, qdrantUrl, qdrantKey } = config.ai
  const llm = ai?.llm || (key ? gemini({ key, models, embedModel, dims }) : null)
  const store = ai?.store || (key ? qdrant({ url: qdrantUrl, key: qdrantKey, collection: `caos_knowledge_${embedModel}_${dims}`.replace(/[^\w-]/g, '_'), dims }) : null)
  const assistant = createAssistant({ spaces, llm, store, model: embedModel })
  app.use('/api/v1', workspaceRoutes(ctx)) // these two come before the small body limit below
  app.use('/api/v1/joining', joiningRoutes(ctx))
  app.use('/api/v1/intake', intakeRoutes(ctx))
  app.use(express.json({ limit: '20kb' }))
  app.use((req, res, next) => {
    req.body ??= {}
    if (Array.isArray(req.body)) fail('VALIDATION', 'Send a JSON object')
    next()
  })

  app.get('/health', async (req, res) => { await db.$queryRaw`SELECT 1`; res.json({ ok: true }) })
  app.use('/api/v1/auth', authRoutes(ctx))
  app.use('/api/v1/platform', platformRoutes(ctx))
  app.use('/api/v1/clients', clientRoutes(ctx))
  app.use('/api/v1/assistant', assistantRoutes(ctx, assistant))
  app.use('/api/v1/calls', callRoutes(ctx))
  app.use('/api/v1', userRoutes(ctx))
  app.use(() => fail('NOT_FOUND', 'No such endpoint'))

  // Express recognises an error handler by its four parameters.
  app.use((err: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) {
      if (err.details?.retryAfter) res.set('Retry-After', String(err.details.retryAfter))
      return res.status(STATUS[err.code] || 400).json({ error: { code: err.code, message: err.message, details: err.details } })
    }
    if (err.status && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: { code: 'VALIDATION', message: 'The request could not be read' } })
    console.error(`[${req.method} ${req.path}]`, err)
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } })
  })
  return app
}
