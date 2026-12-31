import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { setBuildingRefs } from '../src/roam/building-refs.js'
import { GUIDED_TOUR } from '../src/roam/guided.js'

setBuildingRefs({ w301319400: 1 })

const uiFile = new URL('../src/ui/guided.js', import.meta.url)
const uiSource = readFileSync(uiFile, 'utf8')
const asModule = source => 'data:text/javascript,' + encodeURIComponent(source)
const street = GUIDED_TOUR.find(leg => leg.kind === 'street')
const campus = GUIDED_TOUR.find(leg => leg.kind === 'walk')

let fixtureId = 0
async function setup () {
  const holds = new Set()
  const walks = []
  const below = []
  let rigPaused = false
  let beacon = null
  let releaseStreet
  let frame
  const loading = new Promise(resolve => { releaseStreet = resolve })
  // Load the real UI module in isolation, substituting only its scene and resource boundaries.
  const noops = [
    'clearExcavation', 'showAllThemes', 'markVisualFacades',
    'stopRoute', 'aerialFlight', 'inspectBuilding', 'leaveInspect', 'leaveWalk', 'pauseAerial', 'walker',
  ]
  const fixture = asModule(`
    // Fixture ${++fixtureId}
    export const visualFacadeRefs = []
    export const store = {}
    export const twin = {}
    export const view = {}
    export const calls = {}
    ${noops.map(name => `export const ${name} = () => {}`).join('\n')}
    export const enterAerial = (...args) => calls.enterAerial(...args)
    export const enterWalk = (...args) => calls.enterWalk(...args)
    export const enterUnderground = (...args) => calls.enterUnderground(...args)
    export const leaveUnderground = () => { store.mode = 'city' }
    export const excavateAt = (...args) => calls.excavateAt(...args)
    export const leaveAll = () => calls.leaveAll()
    export const leaveAerial = leaveAll
    export const loadNextStreetPrototype = (...args) => calls.loadStreet(...args)
  `)
  const deps = await import(fixture)
  Object.assign(deps.twin, {
    ground: { heightAt: () => 0 },
    signs: { goal: value => { beacon = value } },
    rig: { hold: (key, on) => on ? holds.add(key) : holds.delete(key), setPaused: on => { rigPaused = on } },
    onFrame (next) { frame = next; return () => {} },
  })
  Object.assign(deps.calls, {
    loadStreet: () => loading,
    enterWalk: pose => { walks.push(pose); deps.view.mode = 'walk' },
    enterAerial: () => { deps.view.mode = 'aerial' },
    leaveAll: () => { deps.view.mode = 'map' },
    enterUnderground: () => { deps.store.mode = 'underground'; below.push('entered') },
    excavateAt: (x, y, { commitWhen }) => commitWhen(() => below.push('cut')),

  })
  const imports = new Map([
    ['vue', new URL('../node_modules/vue/index.mjs', import.meta.url).href],
    ...['../roam/guided.js', '../roam/building-refs.js'].map(name => [name, new URL(name, uiFile).href]),
    ...['./store.js', './roam.js', './views.js', '../materials/building.js', '../layers/next-street-prototype.js'].map(name => [name, fixture]),
  ])
  const source = uiSource.replace(/(['"])([^'"\n]+)\1/g, (match, quote, specifier) =>
    imports.has(specifier) ? JSON.stringify(imports.get(specifier)) : match)
  const ui = await import(asModule(source))
  ui.startGuided()
  ui.skipLeg()
  ui.pauseGuided()
  assert.equal(ui.guidedRunner().leg, street)
  assert.equal(ui.guided.paused, true)
  const step = frame
  return {
    ui, walks, below,
    calls: deps.calls,
    store: deps.store,
    beginBelow: () => {
      ui.skipLeg()
      ui.skipLeg()
      ui.skipLeg()
      assert.equal(ui.guidedRunner().leg.id, 'below')
    },
    snapshot: () => ({ paused: rigPaused, holds: [...holds], beacon: beacon?.x ?? null, view: deps.view.mode }),
    step,
    async resolveStreet (layer = { enabled: true }) {
      releaseStreet(layer)
      await setImmediate()
      assert.equal(deps.twin.nextStreet?.enabled, true)
    },
  }
}

test('a street loaded during pause keeps its entry and beacon deferred until resume', async () => {
  const { ui, walks, snapshot, step, resolveStreet } = await setup()
  const paused = snapshot()
  await resolveStreet()
  step(street.timeout + 1)
  assert.equal(ui.guidedRunner().leg, street)
  assert.equal(ui.guidedRunner().t, 0)
  assert.deepEqual(walks, [])
  assert.deepEqual(snapshot(), paused)

  ui.resumeGuided()
  await setImmediate()
  assert.equal(ui.guided.paused, false)
  assert.equal(walks.length, 1)
  assert.equal(walks[0].x, street.from.x)
  assert.deepEqual(snapshot(), { paused: false, holds: [], beacon: street.goal.x, view: 'walk' })
})

test('resuming before the street loads enters it once when it is ready', async () => {
  const { ui, walks, resolveStreet } = await setup()
  ui.resumeGuided()
  assert.deepEqual(walks, [])
  await resolveStreet()
  assert.deepEqual(walks.map(pose => pose.x), [street.from.x])
})

test('skipping a paused street clears camera holds and discards its late entry', async () => {
  const { ui, walks, snapshot, resolveStreet } = await setup()
  ui.skipLeg()
  assert.equal(ui.guidedRunner().leg, campus)
  assert.equal(ui.guided.paused, false)
  assert.deepEqual(snapshot(), { paused: false, holds: [], beacon: campus.goal.x, view: 'walk' })
  await resolveStreet()
  assert.deepEqual(walks.map(pose => pose.x), [campus.from.x])
  assert.equal(snapshot().beacon, campus.goal.x)
})

test('a street response after timeout leaves the next leg in control', async () => {
  const { ui, walks, snapshot, step, resolveStreet } = await setup()
  ui.resumeGuided()
  step(street.timeout + 1)
  assert.equal(ui.guidedRunner().leg, campus)
  await resolveStreet()
  assert.deepEqual(walks.map(pose => pose.x), [campus.from.x])
  assert.equal(snapshot().beacon, campus.goal.x)
})

test('ending a paused street before its response keeps the guide and camera closed', async () => {
  const { ui, walks, snapshot, resolveStreet } = await setup()
  ui.stopGuided()
  await resolveStreet()
  assert.deepEqual(walks, [])
  assert.equal(ui.guided.active, false)
  assert.equal(ui.guidedRunner(), null)
  assert.deepEqual(snapshot(), { paused: false, holds: [], beacon: null, view: 'map' })
})

test('a late street response cannot enter the same leg of a replacement tour twice', async () => {
  const { ui, walks, snapshot, resolveStreet } = await setup()
  ui.startGuided()
  ui.skipLeg()
  await resolveStreet()
  assert.equal(ui.guidedRunner().leg, street)
  assert.deepEqual(walks.map(pose => pose.x), [street.from.x])
  assert.equal(snapshot().beacon, street.goal.x)
})

test('skipping a pending underground landing discards the late entry', async () => {
  const { ui, below, calls, beginBelow } = await setup()
  const landing = Promise.withResolvers()
  calls.enterWalk = () => landing.promise
  beginBelow()
  ui.skipLeg()
  landing.resolve(true)
  await setImmediate()
  assert.equal(ui.guidedRunner().leg.id, 'rise')
  assert.deepEqual(below, [])
})

test('pausing underground defers the cut until resume', async () => {
  const { ui, below, calls, beginBelow } = await setup()
  const payload = Promise.withResolvers()
  calls.enterWalk = () => true
  calls.excavateAt = async (x, y, { commitWhen }) => {
    await payload.promise
    await commitWhen(() => below.push('cut'))
  }
  beginBelow()
  await setImmediate()
  ui.pauseGuided()
  payload.resolve()
  await setImmediate()
  assert.deepEqual(below, ['entered'])
  ui.resumeGuided()
  await setImmediate()
  assert.deepEqual(below, ['entered', 'cut'])
})

test('ending underground while a cut is pending leaves it closed', async () => {
  const { ui, below, calls, store, beginBelow } = await setup()
  const payload = Promise.withResolvers()
  calls.enterWalk = () => true
  calls.excavateAt = async (x, y, { commitWhen }) => {
    await payload.promise
    await commitWhen(() => below.push('cut'))
  }
  beginBelow()
  await setImmediate()
  ui.pauseGuided()
  payload.resolve()
  await setImmediate()
  ui.stopGuided()
  await setImmediate()
  assert.equal(store.mode, 'city')
  assert.deepEqual(below, ['entered'])
})

test('commercial street requests share the guided load and upgrade that layer once', async () => {
  const { ui, calls, store, resolveStreet } = await setup()
  const commercial = { enabled: true, commercial: { start: 100, end: 190 } }
  const upgrades = []
  await setImmediate()
  calls.loadStreet = (engine, deps, options) => {
    upgrades.push(options)
    return commercial
  }
  const first = ui.ensureStreet({ commercial: true })
  const second = ui.ensureStreet({ commercial: true })
  await resolveStreet()
  assert.deepEqual(await Promise.all([first, second]), [commercial, commercial])
  assert.deepEqual(upgrades, [{ commercial: true }])
  assert.equal(store.syntheticStreet, true)
  assert.equal(await ui.ensureStreet(), commercial)
  ui.stopGuided()
})
