// /api/v1/assistant: the Practice Assistant's answers from the firm's knowledge base (src/rag/assistant.ts).
// Staff only. A client account or the super admin gets no answers, and nobody gets another firm's articles.
import { Router } from 'express'
import { allow, firmOf, signedIn } from '../auth.ts'
import { attempt } from '../throttle.ts'
import { fail } from '../errors.ts'
import * as V from '../validate.ts'
import type { Ctx } from '../types.ts'
import type { Assistant } from '../rag/assistant.ts'

const ASKS = 30 // questions per person in 15 minutes, which keeps a firm inside the free Gemini limits

export function assistantRoutes(ctx: Ctx, assistant: Assistant) {
  const r = Router()
  r.use(signedIn(ctx), (req, res, next) => {
    firmOf(req)
    if (req.user.role === 'client') fail('FORBIDDEN', 'The assistant is for the firm’s staff')
    next()
  }, allow('knowledge.view', 'use the Practice Assistant'))

  r.get('/status', async (req, res) => { res.json(await assistant.status()) })
  r.post('/ask', async (req, res) => {
    const question = V.lines(req.body.question, 'Question', { max: 1000 })
    const earlier: unknown = req.body.history ?? []
    if (!Array.isArray(earlier) || earlier.length > 3) fail('VALIDATION', 'The request could not be read')
    const history = earlier.map((h) => ({ q: V.lines(h?.q, 'Earlier question', { max: 1000 }), a: V.lines(h?.a, 'Earlier answer', { max: 3000 }) }))
    await attempt(ctx.db, `assistant:${req.user.id}`, ASKS) // counted before the work, so failures count too
    res.json(await assistant.ask({ ...req.user, tenant_id: firmOf(req) }, question, history))
  })
  return r
}
