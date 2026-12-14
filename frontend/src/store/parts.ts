// How a firm's data is cut into rows, for the backend's database and for sending only what changed to a browser.
// A part is a top-level piece of the data ("tasks"), or one piece of books or chat ("books.journals"). It is a
//   list:  an array of records with unique ids, one row each
//   map:   an object with one row per key
//   value: anything else, kept as a single row
export const GROUPS = ['books', 'chat']
const MAPS = new Set(['idempotency', 'rateLimits', 'otps', 'chatReads', 'salaries', 'trainingProgress', 'hrProfiles', 'stipends',
  'books.settings', 'books.counters', 'books.bank', 'books.gst2b', 'books.docCounters', 'books.budgets', 'books.einvoice'])
const VALUES = new Set(['holidays', 'conflicts', 'metricsHistory']) // arrays whose rows have no id
const KEYS = { portalLinks: 'token' } // rows known by something other than `id`

export const kindOf = (name, value) => (MAPS.has(name) ? 'map' : Array.isArray(value) && !VALUES.has(name) ? 'list' : 'value')
export const keyOf = (name, row) => row?.[KEYS[name] || 'id']

export function getPart(state, name) {
  const [group, part] = name.split('.')
  return part ? state[group]?.[part] : state[group]
}
export function setPart(state, name, value) {
  const [group, part] = name.split('.')
  const home = part ? (state[group] ||= {}) : state
  if (value === undefined) delete home[part || group]; else home[part || group] = value
}
export function partNames(state) {
  return Object.keys(state).flatMap((k) => (GROUPS.includes(k) ? Object.keys(state[k] || {}).map((p) => `${k}.${p}`) : [k]))
}

// Applies what the server sent: { reset, parts: { name: { kind, v } or { kind, set: [[id, pos, data]], del: [id] } }, drop: [name] }.
// `order` remembers each row's position (name → id → pos). Changed lists become new arrays, because some rules and
// screens cache by array. Returns the state, which is a new object after a reset.
export function applyChanges(state, order, { reset = false, parts = {}, drop = [] }) {
  if (reset) { state = Object.fromEntries(GROUPS.map((g) => [g, {}])); order.clear() }
  for (const name of drop) { setPart(state, name, undefined); order.delete(name) }
  for (const [name, c] of Object.entries<any>(parts)) {
    if (c.kind === 'value') { setPart(state, name, c.v); continue }
    const at = order.get(name) || new Map()
    order.set(name, at)
    const old = getPart(state, name)
    const rows = new Map<any, any>(c.kind === 'map' ? Object.entries<any>(old || {}) : (old || []).map((r) => [keyOf(name, r), r]))
    for (const id of c.del || []) { rows.delete(id); at.delete(id) }
    for (const [id, pos, data] of c.set || []) { rows.set(id, data); at.set(id, pos) }
    const sorted = [...rows].sort((a, b) => at.get(a[0]) - at.get(b[0]))
    setPart(state, name, c.kind === 'map' ? Object.fromEntries(sorted) : sorted.map(([, r]) => r))
  }
  return state
}
