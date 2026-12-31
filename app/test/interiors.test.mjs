// Interiors (ADR-0023): in through the door, stopped by walls and furniture, out again onto the street. No browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DOOR, Interiors, INTERIORS } from '../src/roam/interiors.js'
import { WalkController } from '../src/engine/walk.js'
import { haveGround, loadGround } from './ground-data.mjs'

const ground = haveGround ? loadGround() : null
const space = ground ? new Interiors(ground) : null

// A rig just big enough for a walk controller: a camera position and a target, and the keys held.
function rig () {
  const v = () => ({ x: 0, y: 0, z: 0, set (x, y, z) { this.x = x; this.y = y; this.z = z; return this } })
  const camera = { position: v(), lookAt () {} }
  const controls = { target: v() }
  return { camera, controls, target: controls.target, _motion: null }
}

function walkFor (w, r, seconds, motion = { forward: 1, right: 0 }) {
  r._motion = motion
  for (let t = 0; t < seconds; t += 1 / 30) w.update(1 / 30, r)
  r._motion = null
}

test('both interiors sit inside their buildings, with a door onto somewhere to stand', { skip: !space }, () => {
  assert.equal(space.list.length, INTERIORS.length)
  for (const it of space.list) {
    assert.ok(it.width >= 10 && it.depth >= 8, `${it.def.key} is ${it.width} by ${it.depth}`)
    const [x, z] = it.toWorld(-3, 0)
    assert.ok(ground.walkable(x, z), `${it.def.key}: nowhere to stand outside its door`)
    for (const [u, v] of [[0.5, it.width / 2 - 0.1], [it.depth - 0.1, -it.width / 2 + 0.1], [it.depth - 0.1, it.width / 2 - 0.1]]) {
      const [cx, cz] = it.toWorld(u, v)
      assert.equal(ground.buildingAt(cx, cz), it.def.building, `${it.def.key}: a corner of the room is outside the building`)
    }
  }
})

test('a walker goes in through the door, stays on the floor, and walks back out to the street', { skip: !space }, () => {
  for (const it of space.list) {
    const w = new WalkController(ground, { space })
    const r = rig()
    const [x, z] = it.toWorld(-6, 0)
    w.place(r, x, z, Math.atan2(it.uz, it.ux))
    walkFor(w, r, 8)
    const [u, v] = it.toLocal(w.x, w.z)
    assert.ok(u > 4, `${it.def.key}: only got to ${u.toFixed(1)} m in`)
    assert.ok(Math.abs(w.y - (it.floor + 1.7)) < 0.2, `${it.def.key}: eye at ${(w.y - it.floor).toFixed(2)} m above the floor`)
    assert.ok(Math.abs(v) < DOOR / 2)
    w.yaw += Math.PI
    walkFor(w, r, 12)
    const [u2] = it.toLocal(w.x, w.z)
    assert.ok(u2 < -3 && ground.walkable(w.x, w.z), `${it.def.key}: ended at ${u2.toFixed(1)} m, not out on the street`)
  }
})

test('walls, glass and furniture stop a walker; the façade beside the door does too', { skip: !space }, () => {
  for (const it of space.list) {
    const w = new WalkController(ground, { space })
    const r = rig()
    const e = it.entrance()
    // Every direction from the middle of the room, for long enough to reach any wall: never out of the room but by the door.
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      const [x, z] = it.toWorld(it.depth * 0.5, 0)
      w.place(r, x, z, a)
      walkFor(w, r, 20, { forward: 1, right: 0.3 })
      const [u, v] = it.toLocal(w.x, w.z)
      const inRoom = u > 0 && u < it.depth && Math.abs(v) < it.width / 2
      const throughDoor = u <= 0.5 && Math.abs(v) < DOOR / 2
      assert.ok(inRoom || throughDoor, `${it.def.key}: heading ${a.toFixed(2)} ended at u ${u.toFixed(1)}, v ${v.toFixed(1)}`)
      for (const c of it.layout.columns) assert.ok(Math.hypot(u - c.u, v - c.v) > c.r + 0.3, `${it.def.key}: inside a column`)
      for (const b of it.layout.boxes) assert.ok(!(Math.abs(u - b.u) < b.du / 2 && Math.abs(v - b.v) < b.dv / 2), `${it.def.key}: inside a ${b.what}`)
    }
    // From the street, straight at the façade 6 m to one side of the door: it stops at the wall.
    const [x, z] = it.toWorld(-4, Math.min(6, it.width / 2 - 1))
    w.place(r, x, z, Math.atan2(it.uz, it.ux))
    walkFor(w, r, 10)
    assert.ok(it.toLocal(w.x, w.z)[0] < 0, `${it.def.key}: walked through the façade`)
    assert.ok(e)
  }
})
