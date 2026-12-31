// Tests at the three seams of ADR-0012. They need no browser and no GPU. Run with: node --test app/test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assemble } from '../src/scene/assembly.js'
import { BelowView } from '../src/layers/below-view.js'

// ---- Scene assembly

const layer = (id, extra = {}) => ({ id, label: id, load: async () => ({ id }), ...extra })

test('layers load in list order and each sees the ones before it', async () => {
  const seen = []
  await assemble([
    layer('a', { load: async ({ layers }) => { seen.push(Object.keys(layers)); return {} } }),
    layer('b', { load: async ({ layers }) => { seen.push(Object.keys(layers)); return {} } }),
  ], {})
  assert.deepEqual(seen, [[], ['a']])
})

test('progress never goes backwards and finishes at 1', async () => {
  const values = []
  await assemble([
    layer('a', { weight: 3, load: async (_, report) => { report(0.5); report(1); return {} } }),
    layer('b', { weight: 1 }),
  ], {}, (_, p) => values.push(p))
  values.reduce((prev, v) => { assert.ok(v >= prev, `${v} after ${prev}`); return v }, 0)
  assert.equal(values.at(-1), 1)
})

test('a required layer that fails stops the boot and names itself', async () => {
  await assert.rejects(assemble([layer('管网', { load: async () => { throw new Error('404') } })], {}), /管网.*404/)
})

test('an optional layer that fails is skipped, reported, and never updated', async () => {
  let updates = 0
  const s = await assemble([
    layer('extra', { optional: true, load: async () => { throw new Error('404') }, update: () => { updates++ }, unreflected: () => ['x'] }),
    layer('core', { update: () => { updates += 10 }, unreflected: () => ['y'] }),
  ], {})
  s.update({})
  assert.equal(updates, 10)
  assert.deepEqual(s.unreflected(), ['y'])
  assert.deepEqual(s.skipped.map(x => x.id), ['extra'])
})

test('updates run in list order', async () => {
  const order = []
  const s = await assemble([layer('a', { update: () => order.push('a') }), layer('b', { update: () => order.push('b') })], {})
  s.update({})
  assert.deepEqual(order, ['a', 'b'])
})

// ---- What's open below ground

function fakeAdapter () {
  const log = { lens: null, pit: null, look: null, tweens: [] }
  return {
    log,
    lens: (x, z, r) => { log.lens = { x, z, r } },
    cut: s => { log.pit = s },
    fill: () => { log.pit = null },
    look: v => { log.look = v },
    tween: (dur, fn) => { log.tweens.push(fn) },
    run () { const t = log.tweens; log.tweens = []; for (const fn of t) fn(1) },     // every running tween reaches its end
  }
}
const CUT = { x: 10, z: 20, hx: 5, hz: 3, angle: 0, depth: 9, ground: 8 }

test('entering opens the lens, leaving closes it', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.enter(1, 2, 100); a.run()
  assert.equal(a.log.lens.r, 100)
  assert.ok(v.exposes(1, 2))
  v.leave(); a.run()
  assert.equal(a.log.lens.r, 0)
  assert.ok(!v.exposes(1, 2))
})

test('a cut closes an open lens, and filling it reopens the lens (ADR-0009)', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.enter(0, 0, 100); a.run()
  v.cut(CUT); a.run()
  assert.equal(a.log.lens.r, 0)
  assert.equal(a.log.pit, CUT)
  assert.equal(a.log.look, 'cut')
  v.fill(); a.run()
  assert.equal(a.log.pit, null)
  assert.equal(a.log.lens.r, 100)
  assert.equal(a.log.look, 'xray')
})

test('filling a cut outside the underground view opens nothing', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.cut(CUT); a.run()
  v.fill(); a.run()
  assert.equal(a.log.lens, null)
})

test('filling when nothing is cut does not reopen the lens', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.enter(0, 0, 100); a.run()
  a.log.lens = 'untouched'
  v.fill(); a.run()
  assert.equal(a.log.lens, 'untouched')
})

test('leaving with a cut open takes both away and reopens nothing', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.enter(0, 0, 100); a.run()
  v.cut(CUT); a.run()
  v.leave(); a.run()
  assert.equal(a.log.pit, null)
  assert.equal(a.log.lens.r, 0)
  assert.ok(!v.underground)
})

test('only the newest lens change runs', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.enter(0, 0, 100)                // still animating
  v.leave()                         // superseded before it reaches its end
  a.run()
  assert.equal(a.log.lens.r, 0)
})

test('exposes() follows the oriented box of a cut', () => {
  const a = fakeAdapter(); const v = new BelowView(a)
  v.cut({ ...CUT, x: 0, z: 0, hx: 10, hz: 1, angle: Math.PI / 2 })
  assert.ok(v.exposes(0, 9))        // the long side now lies along z
  assert.ok(!v.exposes(9, 0))
})

// ---- Walk Mode's X-ray window (iteration 2): a floor lens that follows, and keeps the cut rules

function floorAdapter () {
  const a = fakeAdapter()
  a.log.floor = false
  a.floor = on => { a.log.floor = on }
  return a
}

test('a floor lens hides nothing that stands on the ground, and follows the walker', () => {
  const a = floorAdapter(); const v = new BelowView(a)
  v.enter(0, 0, 40, 1, { floor: true }); a.run()
  assert.equal(a.log.floor, true)
  assert.ok(v.exposes(5, 5) && !v.hides(5, 5))
  v.follow(100, -10)
  assert.deepEqual([a.log.lens.x, a.log.lens.z, a.log.lens.r], [100, -10, 40])
  assert.ok(v.exposes(100, -10) && !v.exposes(0, 0))
})

test('a floor lens stays floor-only until it has closed', () => {
  const a = floorAdapter(); const v = new BelowView(a)
  v.enter(0, 0, 40, 1, { floor: true }); a.run()
  v.leave()
  assert.equal(a.log.floor, true, 'still floor-only while shrinking')
  a.run()
  assert.equal(a.log.floor, false)
  assert.equal(a.log.lens.r, 0)
})

test('entering over an open cut keeps the lens shut until the cut is filled (ADR-0009)', () => {
  const a = floorAdapter(); const v = new BelowView(a)
  v.cut(CUT); a.run()
  v.enter(0, 0, 40, 1, { floor: true }); a.run()
  assert.equal(a.log.look, 'cut')
  assert.ok(!a.log.lens || a.log.lens.r === 0)
  assert.equal(a.log.pit, CUT)
  v.fill(); a.run()
  assert.equal(a.log.lens.r, 40)
  assert.equal(a.log.look, 'xray')
})

test('a cut can\'t be stepped into, edge margin included', () => {
  const v = new BelowView(floorAdapter())
  v.cut(CUT)
  assert.ok(v.inCut(10, 20) && v.inCut(15.3, 20, 0.4) && !v.inCut(15.5, 20, 0.4))
})
