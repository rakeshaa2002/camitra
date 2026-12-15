// /api/v1/calls: passes the setup messages of a call (offers, answers, network candidates) between the people in it, so
// two computers can connect. The sound and video then go directly between the browsers (frontend/src/lib/callRoom.ts),
// never through this server. Messages are kept in memory for two minutes; one server instance is assumed.
import { Router } from 'express'
import { firmOf, signedIn } from '../auth.ts'
import { fail } from '../errors.ts'
import type { Request } from 'express'
import type { Ctx } from '../types.ts'

const KEEP_MS = 120000, WAIT_MS = 25000, MAX_KEPT = 400, MAX_DATA = 16000
const TYPES = ['join', 'hello', 'state', 'leave', 'offer', 'answer', 'ice']
type Msg = { seq: number; at: number; callId: string; from: string; tab: string; to: string | null; type: string; data: unknown }
type Room = { msgs: Msg[]; seq: number; waiters: Set<() => void>; at: number }

// Free public STUN servers tell each browser its public address. A TURN server relays the call when two networks cannot
// connect directly (some offices and mobile networks): set TURN_URLS (comma separated), TURN_USERNAME and TURN_CREDENTIAL.
export function iceServers(env: Record<string, string | undefined> = process.env) {
  const list: { urls: string[]; username?: string; credential?: string }[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]
  const turn = (env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (turn.length) list.push({ urls: turn, username: env.TURN_USERNAME || '', credential: env.TURN_CREDENTIAL || '' })
  return list
}

export function callRoutes(ctx: Ctx) {
  const r = Router()
  const rooms = new Map<string, Room>() // firm + call id → its recent messages
  const tidy = () => { const now = Date.now(); for (const [k, room] of rooms) { room.msgs = room.msgs.filter((m) => now - m.at < KEEP_MS); if (!room.msgs.length && !room.waiters.size && now - room.at > KEEP_MS) rooms.delete(k) } }
  const timer = setInterval(tidy, 30000); timer.unref()

  // The person must be able to see the call: the same rule that decides whether their browser receives it.
  const member = async (req: Request) => {
    const callId = String(req.params.id || '')
    if (!/^[\w-]{1,80}$/.test(callId)) fail('VALIDATION', 'Unknown call')
    const tenant_id = firmOf(req)
    const me = await ctx.spaces.peek({ ...req.user, tenant_id }, (view, actor, state) => {
      const call = (state.calls || []).find((c: { id: string }) => c.id === callId)
      return call && !call.endedAt && view.get('calls')?.rows?.has(callId) ? String(actor.id) : null
    })
    if (!me) fail('NOT_FOUND', 'This call has ended or you are not in it')
    const key = `${tenant_id}|${callId}`
    let room = rooms.get(key)
    if (!room) { room = { msgs: [], seq: 0, waiters: new Set(), at: Date.now() }; rooms.set(key, room) }
    room.at = Date.now()
    return { me, room, callId }
  }
  const forMe = (room: Room, me: string, tab: string, after: number) => room.msgs.filter((m) => m.seq > after && (!m.to || m.to === me) && !(m.from === me && m.tab === tab))

  r.use(signedIn(ctx))
  r.get('/ice', (req, res) => { firmOf(req); res.json({ iceServers: iceServers() }) })

  r.post('/:id/send', async (req, res) => {
    const { me, room, callId } = await member(req)
    const { tab, to = null, type, data = null } = req.body || {}
    if (typeof tab !== 'string' || !/^[\w-]{4,40}$/.test(tab) || !TYPES.includes(type) || (to !== null && (typeof to !== 'string' || to.length > 80)) || JSON.stringify(data ?? null).length > MAX_DATA) fail('VALIDATION', 'The request could not be read')
    room.msgs.push({ seq: ++room.seq, at: Date.now(), callId, from: me, tab, to, type, data })
    if (room.msgs.length > MAX_KEPT) room.msgs.splice(0, room.msgs.length - MAX_KEPT)
    for (const wake of room.waiters) wake()
    res.json({ seq: room.seq })
  })

  // Waits up to 25 seconds for messages after `after`. Without `after`, only says where the call is now.
  r.get('/:id/wait', async (req, res) => {
    const { me, room } = await member(req)
    const tab = String(req.query.tab || ''), after = Number(req.query.after)
    if (req.query.after === undefined) { res.json({ seq: room.seq, messages: [] }); return }
    if (!Number.isInteger(after) || after < 0) fail('VALIDATION', 'The request could not be read')
    let list = forMe(room, me, tab, after)
    if (!list.length) {
      await new Promise<void>((done) => {
        const wake = () => { clearTimeout(t); room.waiters.delete(wake); done() }
        const t = setTimeout(wake, Number(process.env.CALL_WAIT_MS) || WAIT_MS)
        room.waiters.add(wake); res.on('close', wake) // the browser went away
      })
      list = forMe(room, me, tab, after)
    }
    if (!res.headersSent && !res.writableEnded && !req.socket.destroyed) res.json({ seq: Math.max(after, ...list.map((m) => m.seq)), messages: list.map(({ seq, at, ...m }) => m) })
  })
  return r
}
