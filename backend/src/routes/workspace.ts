// /api/v1/workspace/sync: the browser sends what its user changed and gets back what changed for them.
// /api/v1/files: the documents, receipts and chat files those records point to.
import { Router, json, raw } from 'express'
import { checkUpload } from '../../../frontend/src/domain/documents.ts'
import { can } from '../../../frontend/src/domain/rbac.ts'
import { clientOf, firmOf, signedIn, touch } from '../auth.ts'
import { sha256 } from '../crypto.ts'
import { ofFirm } from '../accounts.ts'
import { ApiError, fail } from '../errors.ts'
import * as V from '../validate.ts'
import type { NextFunction, Request, Response } from 'express'
import type { Ctx, FirmData, From, Part, User } from '../types.ts'

const OPS = 200
// "Chrome · Windows", for the audit log
type Names = [test: RegExp, name: string][]
const BROWSERS: Names = [[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari'], [/./, 'Browser']]
const SYSTEMS: Names = [[/Windows/, 'Windows'], [/Android/, 'Android'], [/iPhone|iPad/, 'iPhone or iPad'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux'], [/./, 'other']]
const deviceOf = (ua: string) => [BROWSERS, SYSTEMS].flatMap((list) => list.find(([re]) => re.test(ua))?.[1] ?? []).join(' · ')
export const fromOf = (req: Request): From => { const { ip, userAgent } = clientOf(req); return { ip, device: deviceOf(userAgent) } }
const inFirm = (req: Request, res: Response, next: NextFunction) => { firmOf(req); next() }
// The signed-in person, known to have a company.
const member = (req: Request): User & { tenant_id: string } => ({ ...req.user, tenant_id: firmOf(req) })

export function workspaceRoutes(ctx: Ctx) {
  const { db, spaces } = ctx
  const r = Router()
  r.post('/workspace/sync', signedIn(ctx, ['active'], { quiet: true }), inFirm, json({ limit: '5mb' }), async (req, res) => {
    const { tab, seq, ops = [] } = req.body || {}
    if (typeof tab !== 'string' || !/^[\w-]{8,40}$/.test(tab) || !Number.isInteger(seq) || seq < 0 || !Array.isArray(ops) || ops.length > OPS) fail('VALIDATION', 'The request could not be read')
    const results: ({ code: string; message: string } | null)[] = []
    if (ops.length) await touch(db, req.session.id) // asking for news does not keep a session alive, working does
    for (const op of ops) {
      try { await spaces.within(firmOf(req), (c, t) => t.run(req.user, op, fromOf(req))); results.push(null) } catch (e) {
        if (!(e instanceof ApiError)) console.error(`[workspace] ${op?.group}.${op?.method}`, e)
        // the database is down or the account changed: stop here, so the browser keeps its changes and tries again
        if ((e as ApiError).code === 'UNAUTHENTICATED' || (!(e instanceof ApiError) && !(e instanceof TypeError))) throw e
        results.push(e instanceof ApiError ? { code: e.code, message: e.message } : { code: 'INTERNAL', message: 'The server could not do this' })
      }
    }
    res.type('json').send(`{"results":${JSON.stringify(results)},"changes":${await spaces.changes(member(req), { tab, seq })}}`)
  })

  const files = Router()
  files.use(signedIn(ctx), inFirm)
  files.post('/', raw({ type: () => true, limit: '26mb' }), async (req, res) => {
    const data: Buffer<ArrayBuffer> = Buffer.isBuffer(req.body) ? req.body as Buffer<ArrayBuffer> : Buffer.alloc(0); const voice = req.query.voice === '1'
    const name = voice ? 'Voice message' : V.text(req.query.name, 'File name', { max: 200 })
    if (!data.length) fail('VALIDATION', 'The file is empty')
    const check: { ok: boolean; reason?: string } = voice ? { ok: true } : checkUpload({ name, size: data.length })
    if (!check.ok) fail('VALIDATION', check.reason || 'This file is not accepted')
    const type = voice ? voiceType(data) : typeOf(name, data)
    const f = await db.file.create({ data: { tenant_id: firmOf(req), user_id: req.user.id, name, type, size: data.length, sha256: sha256(data), data }, select: { id: true, name: true, type: true, size: true, sha256: true } })
    res.status(201).json({ file: f })
  })
  files.get('/:id', async (req, res) => {
    const { id } = req.params
    const ok = V.isUuid(id) && await spaces.seen(member(req), (view, user) => holds(view, user, id))
    const f = ok && await db.file.findFirst({ where: { id, ...ofFirm(req.user.tenant_id) } })
    if (!f) fail('NOT_FOUND', 'File not found')
    const open = /^(image|audio)\/|pdf$/.test(f.type) && req.query.save !== '1'
    res.set({ 'Content-Type': f.type, 'Content-Disposition': `${open ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; frame-ancestors 'none'", 'Cache-Control': 'private, max-age=3600' }).send(Buffer.from(f.data))
  })
  // The sender's own file, once nothing uses it any more: a deleted chat message, or an upload that was not saved.
  files.post('/:id/remove', async (req, res) => {
    const { id } = req.params
    if (V.isUuid(id) && !await spaces.used(firmOf(req), id)) await db.file.deleteMany({ where: { id, ...ofFirm(req.user.tenant_id), user_id: req.user.id } })
    res.json({ ok: true })
  })
  r.use('/files', files)
  return r
}

// A person may open a file when a record in their own view points to it.
function holds(view: Map<string, Part>, user: FirmData, id: string): boolean {
  const rows = (name: string) => [...view.get(name)?.rows?.values() || []].filter((r) => r.text.includes(id))
  const [doc] = rows('documents').map((r) => JSON.parse(r.text))
  if (doc) return doc.versions.find((v: FirmData) => v.fileId === id)?.scan === 'clean' && (doc.sensitivity !== 'restricted' || user.role === 'client' || can(user, 'clients.reveal')) // also when someone put its id in a message
  return ['chat.messages', 'communications', 'claims', 'books.journals', 'books.docs', 'candidates', 'employeeDocs', 'clientForms'].some((name) => rows(name).length)
}

// The type comes from the extension, and the content has to match it, so a web page or program renamed to .pdf is refused.
const starts = (data: Buffer, hex: string, at = 0) => data.subarray(at, at + hex.length / 2).toString('hex') === hex
const TYPES: Record<string, [type: string, real: (d: Buffer) => boolean]> = {
  pdf: ['application/pdf', (d) => d.subarray(0, 1024).includes('%PDF-')], png: ['image/png', (d) => starts(d, '89504e47')], jpg: ['image/jpeg', (d) => starts(d, 'ffd8ff')],
  webp: ['image/webp', (d) => starts(d, '52494646') && starts(d, '57454250', 8)], heic: ['image/heic', (d) => starts(d, '66747970', 4)],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', (d) => starts(d, '504b0304')], docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', (d) => starts(d, '504b0304')],
  xls: ['application/vnd.ms-excel', (d) => starts(d, 'd0cf11e0')], csv: ['text/csv; charset=utf-8', (d) => !d.includes(0)],
}
TYPES.jpeg = TYPES.jpg
export function typeOf(name: string, data: Buffer): string {
  const ext = (name.split('.').pop() || '').toLowerCase(); const [type, real] = TYPES[ext] || fail('VALIDATION', `.${ext} files are not accepted`)
  if (data.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) fail('VALIDATION', 'This file did not pass the security check')
  return real(data) ? type : fail('VALIDATION', `This is not a real .${ext} file. Save it again and try once more.`)
}
const voiceType = (d: Buffer): string => (starts(d, '1a45dfa3') ? 'audio/webm' : starts(d, '4f676753') ? 'audio/ogg' : starts(d, '66747970', 4) ? 'audio/mp4' : fail('VALIDATION', 'The voice message could not be read'))
