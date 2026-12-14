// Settings → Roles & permissions: module switches, and that what a firm saves is what its people may do.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSeed } from '../src/data/seed/index.ts'
import { createStore } from '../src/store/core.ts'
import { bindActor, createApi } from '../src/store/api/index.ts'
import { ALL_PERMS, BASE_ROLES, ROLES, can, mergeRoles, syncRoles } from '../src/domain/rbac.ts'
import { MODULES, PERM_NAMES, isChanged, moduleOn, resetPerms, setAll, setModule } from '../src/domain/roleModules.ts'

const seed = buildSeed()
const start = () => { const store = createStore({ initial: structuredClone(seed) }); const api = createApi(store); return { store, as: (id) => bindActor(api, id) } }
const first = (role) => seed.users.find((u) => u.role === role && u.active !== false)
const mod = (key) => MODULES.find((m) => m.key === key)

test('every staff permission is in exactly one module, with a plain name', () => {
  const staff = ALL_PERMS.filter((p) => !['portal.use', 'support.console'].includes(p))
  const all = MODULES.flatMap((m) => m.perms)
  assert.deepEqual([...all].sort(), [...staff].sort())
  assert.equal(new Set(all).size, all.length)
  for (const p of staff) assert.ok(PERM_NAMES[p], p)
})

test('a switch gives what the role usually has, not the whole module', () => {
  const partner = first('partner'); const junior = BASE_ROLES.article.perms
  const off = setModule(junior, 'article', mod('tasks'), false, partner)
  assert.ok(!moduleOn(off, mod('tasks')))
  assert.deepEqual(setModule(off, 'article', mod('tasks'), true, partner).filter((p) => p.startsWith('tasks.')).sort(), ['tasks.file', 'tasks.view_own'])
  assert.deepEqual(setModule(junior, 'article', mod('billing'), true, partner).filter((p) => p.startsWith('billing.')), ['billing.view'])
  const none = setAll(junior, 'article', false, partner)
  assert.equal(none.length, 0)
  assert.deepEqual([...resetPerms(none, 'article', partner)].sort(), [...junior].sort())
  assert.equal(isChanged('article', none), true)
  assert.equal(isChanged('article', [...junior].reverse()), false)
})

test('the partner keeps staff and audit, and only a partner touches admin permissions', () => {
  const partner = first('partner'); const hr = first('hr')
  const p = setAll(BASE_ROLES.partner.perms, 'partner', false, partner)
  assert.deepEqual([...p].sort(), ['audit.view', 'settings.users'])
  assert.ok(setAll(BASE_ROLES.admin.perms, 'admin', false, hr).includes('data.delete'), 'HR cannot take an admin permission away')
  assert.deepEqual(mergeRoles({ partner: { perms: [] } }).partner.perms.sort(), ['audit.view', 'settings.users'])
})

test('a saved change applies to everyone with the role, and Reset brings back the built-in one', () => {
  const { store, as } = start()
  const partner = first('partner'); const senior = first('senior')
  const off = setModule(ROLES.senior.perms, 'senior', mod('leads'), false, partner)
  assert.equal(as(partner.id).admin.updateRole('senior', { perms: off }), true)
  assert.equal(can(senior, 'leads.view'), false)
  assert.ok(store.get().audit[0].summary.includes('removed leads.view'))
  assert.equal(isChanged('senior', ROLES.senior.perms), true)
  assert.throws(() => as(first('hr').id).admin.updateRole('senior', { perms: [...off, 'data.delete'] }), /partner/)
  assert.equal(as(partner.id).admin.updateRole('senior', { perms: BASE_ROLES.senior.perms }), true)
  assert.equal(can(senior, 'leads.view'), true)
  assert.equal(isChanged('senior', ROLES.senior.perms), false)
  syncRoles()
})
