// One firm's data in memory, with the app's own rules (frontend/src) running on it. Beside the data it keeps the saved
// text of every row (frontend/src/store/parts.ts), so after a change it knows exactly which rows to save or to undo.
import { createApi } from '../../../frontend/src/store/api/index.ts'
import { GROUPS, getPart, keyOf, kindOf, partNames, setPart } from '../../../frontend/src/store/parts.ts'
import { syncRoles } from '../../../frontend/src/domain/rbac.ts'
import { withSeed } from '../../../frontend/src/lib/rng.ts'
import { fail } from '../errors.ts'
import type { Change, FirmData, From, Part, Row } from '../types.ts'

const HEAD = '' // the row that says a part exists; it holds the content of a 'value' part

type Api = ReturnType<typeof createApi>
const NEW = null as unknown as number // a row without a position yet: place() gives it one

export class Space {
  rev: number
  state: FirmData
  parts: Map<string, Part>
  from: From
  changed: Map<string, Change>
  store: FirmData
  api: Api

  // `stored` is the rows from the database: { part, id, pos, text }.
  constructor(stored: (Row & { part: string; id: string })[], rev = 0) {
    this.rev = rev
    this.state = Object.fromEntries(GROUPS.map((g) => [g, {}]))
    this.parts = new Map() // name → { kind, text } or { kind, rows: Map(id → { text, pos }) }
    this.from = {} // where the current change came from, for the audit log
    this.changed = new Map() // rows touched since the last take(): "part\nid" → { part, id, before, after }
    for (const r of stored) if (r.id === HEAD) this.parts.set(r.part, r.text === '{}' ? { kind: null, rows: new Map() } : { kind: 'value', text: r.text.slice(5, -1) })
    for (const r of stored) if (r.id !== HEAD) this.parts.get(r.part)!.rows!.set(r.id, { text: r.text, pos: r.pos })
    for (const [name, p] of this.parts) { p.kind ??= kindOf(name, []); this.#rebuild(name) }
    const self = this
    this.store = {
      get: () => self.state, rev: () => self.rev, subscribe: () => () => {},
      transact(fn: (d: FirmData) => unknown) {
        const touched = new Set<string>()
        try {
          const res = fn(watch(self.state, touched))
          for (const name of touched) self.#compare(name)
          return res
        } catch (e) { for (const name of touched) self.#rebuild(name); throw e }
      },
    }
    this.api = createApi(this.store, { client: () => this.from })
  }

  // The app's rules read ROLES, one copy for every firm: this puts in this firm's own (Settings → Roles & permissions).
  // Call it right before such work, with no await in between.
  useRoles() { syncRoles(this.state.roles) }

  // Runs work on the data: either all of it stays, or none of it.
  attempt<T>(fn: (api: Api, state: FirmData) => T, from: From = {}): T {
    this.useRoles()
    this.from = from
    const before = this.changed
    this.changed = new Map()
    try {
      const res = fn(this.api, this.state)
      for (const [k, c] of this.changed) before.set(k, before.has(k) ? { ...before.get(k)!, after: c.after } : c)
      return res
    } catch (e) { this.#undo(this.changed); throw e } finally { this.changed = before; this.from = {} }
  }
  // One call from a browser. `seed` makes new records get the ids the browser already shows.
  call(group: string, method: string, args: unknown[], { seed, from, check = () => {} }: { seed: string; from?: From; check?: (rows: Change[]) => void }): unknown {
    return withSeed(seed, () => this.attempt((api: FirmData) => {
      const res = api[group][method](...args)
      check([...this.changed.values()])
      return res
    }, from))
  }
  // The rows to save now.
  take() {
    const rows = [...this.changed.values()].filter((c) => c.before?.text !== c.after?.text || c.before?.pos !== c.after?.pos)
    this.changed = new Map()
    return rows
  }
  // Takes on parts that a newer version of the app expects but an older database does not have.
  fill(fresh: FirmData) {
    for (const name of partNames(fresh)) if (!this.parts.has(name)) { setPart(this.state, name, getPart(fresh, name)); this.#compare(name) }
  }

  #note(part: string, id: string, before?: Row, after?: Row) {
    const k = `${part}\n${id}`
    this.changed.set(k, { part, id, before: this.changed.has(k) ? this.changed.get(k)!.before : before, after })
  }
  // Finds the rows of a part that differ from the saved ones, and replaces them by what was saved, so the data in
  // memory is always the same as after a restart.
  #compare(name: string): void {
    const value = getPart(this.state, name); const old = this.parts.get(name)
    if (value === undefined) {
      if (!old) return
      for (const [id, row] of old.rows || []) this.#note(name, id, row, undefined)
      this.#note(name, HEAD, head(old), undefined)
      this.parts.delete(name)
      return
    }
    const kind = kindOf(name, value)
    if (old && old.kind !== kind) fail('CONFLICT', `${name} cannot change from a ${old.kind} to a ${kind}`)
    if (kind === 'value') {
      const text = JSON.stringify(value) ?? 'null'
      if (old?.text === text) return
      const next = { kind, text }
      this.#note(name, HEAD, old && head(old), head(next))
      this.parts.set(name, next)
      return this.#rebuild(name)
    }
    const entries: [string, unknown][] = (kind === 'map' ? Object.entries(value).filter(([, v]) => v !== undefined) : value.map((r: FirmData) => [keyOf(name, r), r]))
    const rows = new Map<string, Row>(); let dirty = !old || entries.length !== old.rows!.size
    if (!old) this.#note(name, HEAD, undefined, { text: '{}', pos: 0 })
    const was = old?.rows || new Map<string, Row>()
    for (const [id, row] of entries) {
      if (typeof id !== 'string' || !id || rows.has(id)) fail('CONFLICT', `Two records in ${name} have the same id`)
      const text = JSON.stringify(row); const o = was.get(id)
      rows.set(id, o?.text === text ? o : { text, pos: o?.pos ?? NEW })
      if (o?.text !== text) dirty = true
    }
    place(rows)
    for (const [id, row] of rows) if (was.get(id) !== row) { this.#note(name, id, was.get(id), row); dirty = true }
    for (const [id, row] of was) if (!rows.has(id)) this.#note(name, id, row, undefined)
    this.parts.set(name, { kind, rows })
    if (dirty) this.#rebuild(name, { reuse: was })
  }
  // Makes the data of a part again from its saved text. Rows in `reuse` did not change, so their objects are kept.
  #rebuild(name: string, { reuse = null }: { reuse?: Map<string, Row> | null } = {}): void {
    const p = this.parts.get(name)
    if (!p) return setPart(this.state, name, undefined)
    if (p.kind === 'value') return setPart(this.state, name, JSON.parse(p.text!))
    const now = reuse && getPart(this.state, name); const kept = reuse && p.kind === 'list' ? new Map(now.map((r: FirmData) => [keyOf(name, r), r])) : now
    const row = (id: string, r: Row) => (reuse?.get(id) === r ? (p.kind === 'list' ? kept.get(id) : kept[id]) : JSON.parse(r.text))
    setPart(this.state, name, p.kind === 'list' ? [...p.rows!].map(([id, r]) => row(id, r)) : Object.fromEntries([...p.rows!].map(([id, r]) => [id, row(id, r)])))
  }
  #undo(changed: Map<string, Change>) {
    const names = new Set<string>()
    for (const { part, id, before } of changed.values()) {
      names.add(part)
      let p = this.parts.get(part)
      if (id === HEAD) {
        if (!before) this.parts.delete(part)
        else if (before.text !== '{}') this.parts.set(part, { kind: 'value', text: before.text.slice(5, -1) })
        else if (!p) this.parts.set(part, { kind: kindOf(part, []), rows: new Map() })
        continue
      }
      if (!p) { if (!before) continue; p = { kind: kindOf(part, []), rows: new Map() }; this.parts.set(part, p) }
      if (before) p.rows!.set(id, before); else p.rows?.delete(id)
    }
    for (const name of names) {
      const p = this.parts.get(name)
      if (p?.rows) p.rows = new Map([...p.rows].sort((a, b) => a[1].pos - b[1].pos))
      this.#rebuild(name)
    }
  }
}

const head = (p: Part): Row => ({ text: p.kind === 'value' ? `{"v":${p.text}}` : '{}', pos: 0 })

// Gives new rows a position, keeping the positions of the others where the order allows it.
function place(rows: Map<string, Row>): void {
  const list = [...rows.entries()]
  let last = -Infinity
  const keep = list.map(([, r]) => { const ok = r.pos != null && r.pos > last; if (ok) last = r.pos; return ok })
  for (let i = 0; i < list.length;) {
    if (keep[i]) { i++; continue }
    let j = i
    while (j < list.length && !keep[j]) j++
    const from = i ? rows.get(list[i - 1][0])!.pos : null; const to = j < list.length ? list[j][1].pos : null
    const start = from ?? (to == null ? 0 : to - (j - i) - 1); const step = from != null && to != null ? (to - from) / (j - i + 1) : 1
    for (let k = i; k < j; k++) {
      const pos = start + step * (k - i + 1)
      if (k > i || from != null ? pos <= rows.get(list[k - 1]?.[0])!.pos : false) return renumber(rows)
      rows.set(list[k][0], { text: list[k][1].text, pos })
    }
    if (to != null && rows.get(list[j - 1][0])!.pos >= to) return renumber(rows)
    i = j
  }
}
// After very many inserts at the same spot there is no number left between two neighbours.
function renumber(rows: Map<string, Row>) { let n = 0; for (const [id, r] of rows) rows.set(id, { text: r.text, pos: ++n }) }

// The data, noting which parts are used: only those can have changed.
function watch(state: FirmData, touched: Set<string>): FirmData {
  const note = (prefix: string) => ({
    get(t: FirmData, k: string | symbol) { if (typeof k === 'string') touched.add(prefix + k); return t[k] },
    set(t: FirmData, k: string | symbol, v: unknown) { touched.add(prefix + String(k)); t[k] = v; return true },
    deleteProperty(t: FirmData, k: string | symbol) { touched.add(prefix + String(k)); delete t[k]; return true },
  })
  const groups = Object.fromEntries(GROUPS.map((g) => [g, new Proxy(state[g], note(`${g}.`))]))
  const top = note('')
  return new Proxy(state, { ...top, get: (t, k) => (Object.hasOwn(groups, k) ? groups[String(k)] : top.get(t, k)), set: (t, k, v) => (Object.hasOwn(groups, k) ? fail('CONFLICT', `${String(k)} cannot be replaced`) : top.set(t, k, v)) })
}
