// A browser tab for tests: keeps the data the server sent, like frontend/src/store/remote.js.
import { randomUUID } from 'node:crypto'
import { applyChanges } from '../../frontend/src/store/parts.ts'

export const seedOf = () => randomUUID().replace(/-/g, '').slice(0, 16)
export function browser(client): any {
  const tab = randomUUID(); const order = new Map()
  const b = {
    client, db: null, seq: 0,
    async send(ops = []) {
      const r = await client.post('/workspace/sync', { tab, seq: b.seq, ops })
      if (!r.changes) throw Object.assign(new Error(r.error?.message), { code: r.code })
      if (r.changes.parts) b.db = applyChanges(b.db, order, r.changes)
      b.seq = r.changes.seq
      return r.results
    },
    sync: () => b.send(),
    run: async (group, method, args, seed = seedOf()) => (await b.send([{ group, method, args, seed }]))[0],
  }
  return b
}
