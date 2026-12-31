// The rig's controllers (ADR-0017) on the real Footprints, driven frame by frame through a stand-in rig.
// Needs app/node_modules for three, so it's skipped where those aren't installed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AerialFlight } from '../src/roam/aerial.js'
import { haveGround, loadGround } from './ground-data.mjs'

let three = null; let Walk = null; let Inspect = null; let Chase = null
try {
  three = await import('three')
  ;({ WalkController: Walk } = await import('../src/engine/walk.js'))
  ;({ InspectController: Inspect } = await import('../src/engine/inspect.js'))
  ;({ ChaseController: Chase } = await import('../src/engine/chase.js'))
} catch { /* no three here */ }

const have = !!three && haveGround
const ground = have ? loadGround() : null

function fakeRig (p, q) {
  const camera = new three.PerspectiveCamera(42, 16 / 9, 0.1, 20000)
  camera.position.set(...p)
  const controls = { target: new three.Vector3(...q) }
  camera.lookAt(controls.target)
  return { camera, controls, get target () { return controls.target }, _motion: { forward: 0, right: 0, up: 0, fast: false } }
}
const DT = 1 / 30

test('walking: never inside a building, eye kept 1.7 m over the ground, across the Campus', { skip: !have }, () => {
  const rig = fakeRig([-2141, 40, 1440], [-2141, 18, 1470])
  const w = new Walk(ground)
  w.enter(rig)
  rig._motion.forward = 1
  let worst = 0; let walked = 0
  let last = [w.x, w.z]
  // Ten turns of 50 s each: about 700 m at walking pace, walls met head-on and at angles.
  for (let leg = 0; leg < 10; leg++) {
    w.yaw = Math.PI / 2 + leg * 1.1
    rig._motion.fast = leg % 3 === 2
    for (let i = 0; i < 50 / DT; i++) {
      w.update(DT, rig)
      assert.equal(ground.buildingAt(w.x, w.z), null, `inside a building at leg ${leg}`)
      if (i > 30) worst = Math.max(worst, Math.abs(rig.camera.position.y - ground.heightAt(w.x, w.z) - 1.7))
      walked += Math.hypot(w.x - last[0], w.z - last[1]); last = [w.x, w.z]
    }
  }
  assert.ok(walked > 500, `walked ${walked.toFixed(0)} m`)
  assert.ok(worst <= 0.3, `eye height off by ${worst.toFixed(2)} m`)
})

test('Building Inspect: wheel all the way in, orbit all the way round, never closer than the gap', { skip: !have }, () => {
  const id = ground.buildingAt(574.3, -1015.4)            // Chow Tai Fook
  const b = ground.building(id)
  const ins = new Inspect(ground, b)
  const start = ins.opening(new three.Vector3(1500, 300, -500))
  const rig = fakeRig(start.toArray(), ins.focus.toArray())
  ins.enter(rig)
  let nearest = Infinity
  for (let i = 0; i < 600; i++) {
    if (i < 200) ins.pointer('wheel', { deltaY: -400 })
    else ins.az += 2 * Math.PI / 400
    if (i > 400) rig._motion.up = 1
    ins.update(DT, rig)
    const c = rig.camera.position
    nearest = Math.min(nearest, ground.clearance(c.x, c.y, c.z, 50))
    // The building stays where the camera looks.
    assert.ok(rig.controls.target.distanceTo(new three.Vector3(b.cx, rig.controls.target.y, b.cz)) < 1e-6)
  }
  assert.ok(nearest >= 6.5, `came within ${nearest.toFixed(1)} m of a wall`)
  assert.ok(ins.focus.y <= b.roof + 1e-6)
})

test('the chase camera behind the Tour Craft stays clear of buildings for a whole loop', { skip: !have }, () => {
  const f = new AerialFlight('river')
  const rig = fakeRig([2600, 200, 0], [2600, 150, -10])
  const chase = new Chase(ground, () => f.pose)
  chase.enter(rig)
  let nearest = Infinity
  const L = f.route.length
  while (f.runner.s < L) {
    f.step(DT)
    chase.update(DT, rig)
    const c = rig.camera.position
    nearest = Math.min(nearest, ground.clearance(c.x, c.y, c.z, 50))
  }
  assert.ok(nearest >= 10, `came within ${nearest.toFixed(1)} m of a building`)
})

test('every Aerial Route keeps 30 m from every building, and banks no more than 25 degrees', { skip: !have }, () => {
  for (const key of ['river', 'guided']) {
    const f = new AerialFlight(key)
    const L = f.route.length
    for (let s = 0; s < L; s += 4) {
      const p = f.route.sample(s).p
      assert.ok(ground.clearance(p[0], p[1], p[2], 40) >= 30, `${key} at ${p.map(Math.round)}`)
    }
    let t = 0
    while (!f.done && f.runner.s < L && t < 600) { f.step(DT); t += DT; assert.ok(Math.abs(f.bank) <= 25 * Math.PI / 180 + 1e-9) }
  }
})
