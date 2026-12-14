// Deterministic pseudo-random generator so demo data is identical on every reset.
export function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export function rng(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : hashStr(String(seed))
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (min, max) => Math.floor(next() * (max - min + 1)) + min,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    round: (min, max, step = 100) => Math.round((next() * (max - min) + min) / step) * step,
    shuffle: (arr) => { const b = [...arr]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] } return b },
  }
}
// 64-hex pseudo hash for seeded document versions (real uploads use SHA-256 via WebCrypto)
export function fakeSha256(str) {
  let out = ''; let h = hashStr(str)
  for (let i = 0; i < 8; i++) { h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0; h = (h + i * 0x9e3779b9) >>> 0; out += h.toString(16).padStart(8, '0') }
  return out
}
let counter = 0
let seeded = null
// Inside withSeed, new ids depend only on the seed. With the backend a change runs in the browser first and then on the
// server with the same seed, so both give a new record the same id. Counted per prefix: the two may create different
// numbers of notifications, for example, because a browser has only the data its user may see.
export function withSeed(seed, fn) {
  const before = seeded
  seeded = { seed, n: {} }
  try { return fn() } finally { seeded = before }
}
export function uid(prefix = 'id') {
  if (!seeded) return `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const n = seeded.n[prefix] || 0
  seeded.n[prefix] = n + 1
  return `${prefix}_${seeded.seed}${n.toString(36)}`
}
