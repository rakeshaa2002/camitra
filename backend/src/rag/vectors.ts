// The vector database: Qdrant in Docker (docker-compose.yml), over its REST API.
// One collection holds every firm's chunks; every search and listing is filtered by the firm, so firms never mix.
import { ApiError } from '../errors.ts'

export type Payload = { tenant_id: string; record: string; title: string; link: string; text: string; hash: string }
export type Point = { id: string; vector: number[]; payload: Payload }
export type Hit = { id: string; score: number; payload: Payload }
export type Store = {
  ready(): Promise<boolean>
  hashes(tenantId: string): Promise<Map<string, string>> // point id → hash of what it was made from
  upsert(points: Point[]): Promise<void>
  remove(ids: string[]): Promise<void>
  search(vector: number[], filter: { tenantId: string; records: string[] }, limit: number): Promise<Hit[]>
}

export function qdrant({ url, key, collection, dims, fetch: send = fetch }: { url: string; key: string; collection: string; dims: number; fetch?: typeof fetch }): Store {
  const base = `${url.replace(/\/$/, '')}/collections/${collection}`
  async function call(method: string, path: string, body?: object): Promise<any> {
    let res: Response
    try {
      res = await send(base + path, { method, headers: { 'content-type': 'application/json', ...(key ? { 'api-key': key } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) })
    } catch { throw new ApiError('UNAVAILABLE', 'The knowledge database is not running. Start it with "docker compose up -d" in the backend folder.') }
    const json: any = await res.json().catch(() => null)
    if (res.status === 404 && method === 'GET' && !path) return null
    if (!res.ok) { console.error(`[assistant] Qdrant ${method} ${path || '/'} failed with HTTP ${res.status}: ${json?.status?.error || ''}`); throw new ApiError('UNAVAILABLE', 'The knowledge database refused the request.') }
    return json?.result
  }
  let made: Promise<void> | null = null
  const ensure = () => (made ||= (async () => {
    if (!await call('GET', '')) {
      await call('PUT', '', { vectors: { size: dims, distance: 'Cosine' } })
      await call('PUT', '/index?wait=true', { field_name: 'tenant_id', field_schema: { type: 'keyword', is_tenant: true } })
      await call('PUT', '/index?wait=true', { field_name: 'record', field_schema: 'keyword' })
    }
  })().catch((e) => { made = null; throw e }))
  const firm = (tenantId: string) => ({ key: 'tenant_id', match: { value: tenantId } })

  return {
    async ready() { try { await ensure(); return true } catch { return false } },
    async hashes(tenantId) {
      await ensure()
      const out = new Map<string, string>(); let offset: unknown = null
      do {
        const r = await call('POST', '/points/scroll', { filter: { must: [firm(tenantId)] }, limit: 256, with_payload: ['hash'], with_vector: false, ...(offset ? { offset } : {}) })
        for (const p of r.points) out.set(String(p.id), p.payload.hash)
        offset = r.next_page_offset
      } while (offset)
      return out
    },
    async upsert(points) { if (points.length) { await ensure(); await call('PUT', '/points?wait=true', { points }) } },
    async remove(ids) { if (ids.length) { await ensure(); await call('POST', '/points/delete?wait=true', { points: ids }) } },
    async search(vector, { tenantId, records }, limit) {
      if (!records.length) return []
      await ensure()
      const r = await call('POST', '/points/query', { query: vector, filter: { must: [firm(tenantId), { key: 'record', match: { any: records } }] }, limit, with_payload: true })
      return r.points.map((p: Hit) => ({ id: String(p.id), score: p.score, payload: p.payload }))
    },
  }
}

// The same in memory, for the tests.
export function memoryStore(): Store {
  const points = new Map<string, Point>()
  const cos = (a: number[], b: number[]) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2 } return x && y ? d / Math.sqrt(x * y) : 0 }
  return {
    async ready() { return true },
    async hashes(tenantId) { return new Map([...points.values()].filter((p) => p.payload.tenant_id === tenantId).map((p) => [p.id, p.payload.hash])) },
    async upsert(list) { for (const p of list) points.set(p.id, structuredClone(p)) },
    async remove(ids) { for (const id of ids) points.delete(id) },
    async search(vector, { tenantId, records }, limit) {
      return [...points.values()].filter((p) => p.payload.tenant_id === tenantId && records.includes(p.payload.record))
        .map((p) => ({ id: p.id, score: cos(vector, p.vector), payload: p.payload })).sort((a, b) => b.score - a.score).slice(0, limit)
    },
  }
}
