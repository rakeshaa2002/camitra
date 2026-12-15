// The live sound and video of one call: a direct WebRTC connection to each other person in it.
// The setup messages (offers, answers, network candidates) go through the server when there is one, so any two
// computers can connect; in the demo they go over a BroadcastChannel, between tabs of the same browser only.
// Public STUN servers tell each browser its own address; a network that blocks direct connections needs a TURN server
// (TURN_URLS in the backend's settings).
import { SERVER, server } from './server.ts'

const BUS = 'caos.calls'

// The demo: tabs of this browser.
function tabsLink() {
  const bus = new BroadcastChannel(BUS)
  return { ice: Promise.resolve({ iceServers: [] }), send: (msg) => bus.postMessage(msg), listen: (fn) => { bus.onmessage = (e) => fn(e.data) }, close: () => bus.close() }
}
// With the backend: messages are posted to the server, and a request waits there for the next ones.
function serverLink(callId, tab) {
  let closed = false, out = Promise.resolve()
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms))
  const start = server.callWait(callId, tab).then((r) => r.seq) // only messages after this moment
  return {
    ice: server.callIce().catch(() => ({ iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] })),
    // one at a time and in order; the call may reach the server a while after its first message (a slow network or a
    // server waking up), so keep trying for half a minute
    send: (msg) => { out = out.then(async () => { await start.catch(() => {}); for (let i = 0; i < 30; i++) { try { return await server.callSend(callId, msg) } catch (e) { if (closed || (e.code !== 'NOT_FOUND' && e.code !== 'OFFLINE')) return; await pause(1000) } } }) },
    listen: (fn) => {
      (async () => {
        let after = await start.catch(() => 0)
        while (!closed) {
          try { const r = await server.callWait(callId, tab, after); after = r.seq; for (const m of r.messages) if (!closed) fn({ callId, ...m }) } catch { await pause(2000) }
        }
      })()
    },
    close: () => { closed = true }, // stops listening; a last message already queued, such as leaving, still goes once
  }
}

export function openRoom({ callId, me, stream, allowed, onPeers, onError, onMoved }) {
  const tab = Math.random().toString(36).slice(2)
  const link = SERVER ? serverLink(callId, tab) : tabsLink()
  const peers = new Map() // user id → { pc, stream, state, queue }
  const info = new Map() // user id → { mic, cam }
  const tabs = new Map() // user id → the tab they are in the call from
  let heard = false // a message from someone else has arrived
  let mine = { mic: true, cam: stream.getVideoTracks().length > 0 }
  let closed = false
  let chain = Promise.resolve()

  const send = (msg) => { if (!closed) link.send(SERVER ? { tab, ...msg } : { callId, from: me, tab, ...msg }) } // the server adds who sent it
  const emit = () => { if (!closed) onPeers([...peers].map(([id, p]) => ({ id, stream: p.stream, state: p.state, ...(info.get(id) || { mic: true, cam: false }) }))) }
  const drop = (id) => { const p = peers.get(id); if (!p) return; peers.delete(id); p.pc.close(); emit() }
  let ice = null
  function connect(id) {
    if (peers.has(id)) return peers.get(id)
    const pc = new RTCPeerConnection(ice)
    const p = { pc, stream: new MediaStream(), state: 'connecting', queue: [] }
    peers.set(id, p)
    for (const t of stream.getTracks()) pc.addTrack(t, stream)
    pc.ontrack = (e) => { if (e.streams[0]) p.stream = e.streams[0]; else p.stream.addTrack(e.track); emit() }
    pc.onicecandidate = (e) => { if (e.candidate) send({ to: id, type: 'ice', data: e.candidate.toJSON() }) }
    pc.onconnectionstatechange = () => { if (peers.get(id) === p) { p.state = pc.connectionState; emit() } }
    emit()
    return p
  }
  const describe = (pc) => ({ type: pc.localDescription.type, sdp: pc.localDescription.sdp })
  // candidates can arrive before the description they belong to
  const flush = async (p) => { for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c) }
  // of each pair, only the lower id makes the offer, so two people joining together never offer to each other at once
  async function offer(id) {
    if (me > id || peers.has(id)) return
    const { pc } = connect(id)
    await pc.setLocalDescription(await pc.createOffer())
    send({ to: id, type: 'offer', data: describe(pc) })
  }
  async function handle(m) {
    if (closed || m?.callId !== callId || (m.to && m.to !== me)) return
    if (m.from === me) { if (m.type === 'join' && m.tab !== tab) onMoved(); return } // the same person joined from another tab
    if (!allowed(m.from)) return
    heard = true
    const p = peers.get(m.from)
    // the same tab saying it joined again has not heard back yet: repeat the answer, without starting over
    if (m.type === 'join' && p && tabs.get(m.from) === m.tab) {
      send({ to: m.from, type: 'hello', data: mine })
      if (p.pc.signalingState === 'have-local-offer') send({ to: m.from, type: 'offer', data: describe(p.pc) })
      return
    }
    if (m.tab) tabs.set(m.from, m.tab)
    if (m.type === 'join') { drop(m.from); send({ to: m.from, type: 'hello', data: mine }); info.set(m.from, m.data); await offer(m.from); emit() }
    else if (m.type === 'hello') { info.set(m.from, m.data); await offer(m.from); emit() }
    else if (m.type === 'state') { info.set(m.from, m.data); emit() }
    else if (m.type === 'leave') { info.delete(m.from); drop(m.from) }
    else if (m.type === 'offer') {
      const q = connect(m.from)
      await q.pc.setRemoteDescription(m.data); await flush(q)
      await q.pc.setLocalDescription(await q.pc.createAnswer())
      send({ to: m.from, type: 'answer', data: describe(q.pc) })
    } else if (m.type === 'answer' && p?.pc.signalingState === 'have-local-offer') { await p.pc.setRemoteDescription(m.data); await flush(p) }
    else if (m.type === 'ice' && p) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.data); else p.queue.push(m.data) }
  }
  // the network helpers first, then the messages, one at a time and in order
  chain = link.ice.then((x) => { ice = x }).catch(() => { ice = { iceServers: [] } })
  link.listen((m) => { chain = chain.then(() => handle(m)).catch((err) => { if (!closed) onError(err) }) })
  send({ type: 'join', data: mine })
  // say it again until someone answers, in case the first one was lost (for a minute; after that the call is over anyway)
  let tries = 0
  const again = setInterval(() => { if (closed || heard || ++tries > 20) clearInterval(again); else send({ type: 'join', data: mine }) }, 3000)

  return {
    set(patch) {
      mine = { ...mine, ...patch }
      for (const t of stream.getAudioTracks()) t.enabled = mine.mic
      for (const t of stream.getVideoTracks()) t.enabled = mine.cam
      send({ type: 'state', data: mine })
    },
    close({ quiet = false } = {}) {
      if (closed) return
      if (!quiet) send({ type: 'leave' })
      closed = true
      clearInterval(again)
      for (const p of peers.values()) p.pc.close()
      peers.clear()
      link.close()
      for (const t of stream.getTracks()) t.stop()
    },
  }
}
