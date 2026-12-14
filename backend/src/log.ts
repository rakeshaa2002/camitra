// One line per request in the terminal: time, method, path, status, how long it took and who asked (role only, no names,
// emails, bodies or tokens). A browser asks /workspace/sync every few seconds for news; only syncs that carry changes are
// shown, with the changes' names. Turn it off with LOG_REQUESTS=false in .env.
import type { NextFunction, Request, Response } from 'express'

const COLORS: Record<string, number> = { 2: 32, 3: 36, 4: 33, 5: 31 } // green, cyan, yellow, red
const ESC = String.fromCharCode(27)
const paint = process.stdout.isTTY && !process.env.NO_COLOR ? (code: number, text: unknown) => `${ESC}[${code}m${text}${ESC}[0m` : (_code: number, text: unknown) => String(text)
const time = () => new Date().toLocaleTimeString('en-IN', { hour12: false })

export function logRequests(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint()
  res.on('finish', () => {
    const path = req.originalUrl.split('?')[0]
    const ops: { group?: string; method?: string }[] | null = path.endsWith('/workspace/sync') && Array.isArray(req.body?.ops) ? req.body.ops : null
    if (ops && !ops.length && res.statusCode < 400) return // a browser asking for news
    const ms = Number(process.hrtime.bigint() - start) / 1e6
    const who = req.user ? `${req.user.role}${req.user.tenant_id ? '' : ' (platform)'}` : '-'
    const what = ops?.length ? `  ${ops.slice(0, 4).map((o) => `${o?.group}.${o?.method}`).join(', ')}${ops.length > 4 ? ` +${ops.length - 4}` : ''}` : ''
    console.log(`${paint(90, time())} ${req.method.padEnd(5)} ${path} ${paint(COLORS[String(res.statusCode)[0]] || 0, res.statusCode)} ${ms.toFixed(0)}ms ${paint(90, who)}${what}`)
  })
  next()
}
