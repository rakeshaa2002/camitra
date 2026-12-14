// Google's Gemini API (free tier): embeddings for the knowledge base and the written answer.
// Chat models are tried in order, so a busy or retired model falls back to the next one instead of failing.
import { ApiError } from '../errors.ts'

export type Turn = { role: 'user' | 'model'; text: string }
export type Llm = {
  embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]>
  answer(input: { system: string; turns: Turn[] }): Promise<{ text: string; model: string }>
}
type Options = { key: string; models: string[]; embedModel: string; dims: number; fetch?: typeof fetch }

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/'
const BATCH = 100 // the most texts one embedding request takes
const NEXT = [0, 404, 429, 500, 502, 503, 504] // worth trying the next model: no reply, retired, busy or over the free limit

export function gemini({ key, models, embedModel, dims, fetch: send = fetch }: Options): Llm {
  async function post(path: string, body: object, ms: number): Promise<{ status: number; json: any }> {
    let res: Response
    try {
      res = await send(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })
    } catch { return { status: 0, json: null } } // no network, or no answer in time
    let json: any = null
    try { json = await res.json() } catch { /* not JSON */ }
    return { status: res.status, json }
  }
  const problem = (status: number, what: string): ApiError => {
    console.error(`[assistant] Gemini ${what} failed with HTTP ${status}`) // never the key or the text
    if (status === 429) return new ApiError('RATE_LIMITED', 'The free AI limit is used up for the moment. Try again in a minute.', { retryAfter: 60 })
    if ([400, 401, 403].includes(status)) return new ApiError('UNAVAILABLE', 'Google refused the AI request. Check GEMINI_API_KEY in backend/.env.')
    return new ApiError('UNAVAILABLE', 'The AI service is not answering right now. Try again shortly.')
  }

  return {
    async embed(texts, kind) {
      const out: number[][] = []
      for (let i = 0; i < texts.length; i += BATCH) {
        const requests = texts.slice(i, i + BATCH).map((text) => ({ model: `models/${embedModel}`, content: { parts: [{ text }] }, taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT', outputDimensionality: dims }))
        const { status, json } = await post(`${embedModel}:batchEmbedContents`, { requests }, 30000)
        if (status !== 200 || !Array.isArray(json?.embeddings)) throw problem(status, 'embedding')
        out.push(...json.embeddings.map((e: { values: number[] }) => e.values))
      }
      return out
    },
    async answer({ system, turns }) {
      let last = 0
      for (const model of models) {
        const { status, json } = await post(`${model}:generateContent`, {
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
          generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
        }, 25000)
        const parts = json?.candidates?.[0]?.content?.parts || []
        const text = parts.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || '').join('').trim()
        if (status === 200 && text) return { text, model }
        last = status === 200 ? 0 : status // an empty answer (blocked or cut off): try the next model
        if (!NEXT.includes(status) && status !== 200) break
      }
      throw problem(last, 'answer')
    },
  }
}
