import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Scene } from 'three'
import { FloorDrawer, FloorExplorer, floorSchedule } from '../src/layers/floor-explorer.js'
import { COMPARISONS, SwipeComparison, swipeRatio, withComparisonState } from '../src/layers/swipe-comparison.js'
import { shared } from '../src/materials/building.js'
import { Interiors } from '../src/roam/interiors.js'
import { haveGround, loadGround } from './ground-data.mjs'

test('the floor register uses the office footprint and distinguishes walkable floors', () => {
  const levels = floorSchedule({ hall: { floor: 18.6 }, storey: 3.4, level: 3, ring: [[0, 0], [20, 0], [20, 35], [0, 35]] })
  assert.deepEqual(levels.map(f => f.level), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(levels.filter(f => f.walk).map(f => f.level), [1, 3])
  assert.ok(levels.every(f => f.area === 700 && f.provenance === '合成'))
  assert.ok(Math.abs(levels[2].elevation - 25.4) < 1e-9)
})

test('a selected floor slides out, upper floors lift, and structural choices remain independent', () => {
  const drawers = new FloorDrawer()
  drawers.select(3)
  assert.ok(drawers.target(3).out > 0)
  assert.ok(drawers.target(8).up > drawers.target(4).up)
  assert.ok(drawers.target(8).opacity < .5)
  assert.equal(drawers.target(2).out, 0)
  drawers.setPart('columns', false)
  drawers.setPart('invalid', true)
  drawers.select(12)
  assert.equal(drawers.selected, 3)
  assert.deepEqual(drawers.parts, { slab: true, columns: false, walls: true, fixtures: true })
  drawers.restore()
  assert.equal(drawers.selected, null)
  for (let f = 1; f <= 8; f++) assert.deepEqual(drawers.target(f), { out: 0, up: 0, opacity: 1 })
})

test('the divider clamps and render overrides are restored even when a pass throws', () => {
  assert.deepEqual(Object.keys(COMPARISONS), ['street', 'river'])
  assert.equal(swipeRatio(-.2), .05)
  assert.equal(swipeRatio(.58), .58)
  assert.equal(swipeRatio(1.2), .95)
  const layer = { visible: false }
  const optics = { hour: 17 }
  assert.throws(() => withComparisonState([[layer, 'visible', true], [optics, 'hour', 20.5]], () => {
    assert.equal(layer.visible, true)
    assert.equal(optics.hour, 20.5)
    throw new Error('interrupted render')
  }), /interrupted render/)
  assert.deepEqual([layer.visible, optics.hour], [false, 17])
})

test('both comparison modes apply their own layer and lighting inputs and close back to the live world', () => {
  const scene = new Scene()
  scene.environment = { name: 'current' }
  const now = new Date('2026-10-20T07:12:00Z')
  const mirror = { value: .24 }
  const tower = { value: 8 }
  let disposed = 0
  const clear = []
  const engine = {
    date: now, scene, envRT: { texture: scene.environment }, simTime: 4, _envSun: {}, envDirty: false, sunWorld: {},
    updateSky () { this.sunWorld.y = this.date.getUTCHours() >= 12 ? -.2 : .38 },
    updateFill () {},
    updateEnvironment () { this.envRT = { texture: { day: this.sunWorld.y > 0 }, dispose () { disposed++ } }; scene.environment = this.envRT.texture },
    setSwipe (mode) { this.swipe = mode },
  }
  const world = {
    engine, ground: { heightAt: () => 5 }, city: { buildings: { group: { visible: false } } },
    weather: { cur: { fog: .7 }, apply: (_, weather) => clear.push(weather.fog) },
    hero: { material: { userData: { celebration: tower } } }, nightSky: { update () {} },
    water: { reflectionEnabled: false, update () {}, material: { uniforms: { uCelebration: mirror } } },
  }
  const street = {
    group: { visible: true },
    pose: (x, z) => ({ x, z }),
    withOriginal: draw => withComparisonState([[street.group, 'visible', false]], draw),
    withPreview: draw => withComparisonState([[street.group, 'visible', true]], draw),
  }
  world.nextStreet = street
  const swipe = new SwipeComparison(world)
  const oldNight = shared.uNight.value
  swipe.setMode('street', street)
  assert.ok(swipe.pose().p[0] > 150)
  swipe.apply(0, () => { assert.equal(street.group.visible, false); assert.equal(world.city.buildings.group.visible, true) })
  swipe.apply(1, () => { assert.equal(street.group.visible, true); assert.equal(engine.date.getUTCHours(), 8) })
  swipe.setMode('river')
  swipe.apply(0, () => { assert.equal(swipe.night.group.visible, false); assert.equal(engine.date.getUTCHours(), 8) })
  swipe.apply(1, () => {
    assert.equal(engine.date.getUTCHours(), 12)
    assert.equal(swipe.night.group.visible, true)
    assert.equal(mirror.value, 1)
    assert.equal(world.water.reflectionEnabled, true)
    assert.equal(scene.environment.day, false)
  })
  swipe.close()
  assert.equal(engine.date, now)
  assert.equal(shared.uNight.value, oldNight)
  assert.equal(scene.environment.name, 'current')
  assert.equal(clear.at(-1), .7)
  assert.equal(world.water.reflectionEnabled, false)
  assert.equal(world.city.buildings.group.visible, false)
  assert.equal(street.group.visible, true)
  assert.deepEqual([mirror.value, tower.value], [.24, 8])
  assert.equal(engine.swipe, null)
  assert.equal(disposed, 2)
})


test('the rendered drawer returns the open-data shell and resets component state on exit', { skip: !haveGround }, () => {
  const [office] = new Interiors(loadGround()).floors
  const explorer = new FloorExplorer({ scene: new Scene() }, office)
  const before = shared.uHiddenBuilding.value
  explorer.open()
  try {
    assert.equal(shared.uHiddenBuilding.value, office.hall.def.building)
    explorer.state.select(3)
    explorer.state.setPart('fixtures', false)
    explorer.update(.1)
    const f3 = explorer.drawers[2]
    assert.ok(f3.out > 0 && f3.out < explorer.state.target(3).out)
    assert.ok(Math.abs(f3.group.position.z + office.hall.uz * f3.out) < 1e-10)
    assert.equal(f3.meshes.fixtures.visible, false)
    const paused = [f3.out, f3.up, f3.material.opacity]
    explorer.update(0)
    assert.deepEqual([f3.out, f3.up, f3.material.opacity], paused)
    explorer.update(.1)
    assert.ok(f3.out > paused[0])
  } finally {
    explorer.close()
  }
  assert.equal(shared.uHiddenBuilding.value, before)
  assert.equal(explorer.active, false)
  explorer.open()
  try {
    assert.equal(explorer.drawers[2].out, 0)
    assert.equal(explorer.drawers[2].meshes.fixtures.visible, true)
  } finally {
    explorer.close()
  }
})
