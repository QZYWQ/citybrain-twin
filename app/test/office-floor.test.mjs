// The Office Floor above 中文堂's hall and the lift up to it (ADR-0027): set out from the Footprint, reached on foot from the
// street with the keys alone, its walls and furniture stopping a walker just as they're drawn. No browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Interiors } from '../src/roam/interiors.js'
import { EYE, WalkController } from '../src/engine/walk.js'
import { haveGround, loadGround } from './ground-data.mjs'
import { refOf } from '../src/roam/building-refs.js'

const ground = haveGround ? loadGround() : null
const skip = !ground

// A rig just big enough for a walk controller: a camera position and a target, and the keys held.
function rig () {
  const v = () => ({ x: 0, y: 0, z: 0, set (x, y, z) { this.x = x; this.y = y; this.z = z; return this } })
  const camera = { position: v(), lookAt () {} }
  const controls = { target: v() }
  return { camera, controls, target: controls.target, _motion: null }
}

// Holding keys for a while, then letting go: what a person at the keyboard does.
function hold (w, r, seconds, motion = { forward: 1, right: 0 }) {
  r._motion = motion
  for (let t = 0; t < seconds; t += 1 / 30) w.update(1 / 30, r)
  r._motion = null
}
const wait = (w, r, seconds) => hold(w, r, seconds, null)

function setUp () {
  const space = new Interiors(ground)
  const hall = space.get('zhongwen')
  return { space, hall, office: space.floors[0], lift: space.lifts[0], inward: Math.atan2(hall.uz, hall.ux) }
}

// Does a walker of radius r at (u, v) overlap a box or a column of a layout, by more than a hair?
function inFurniture (layout, u, v, r = 0.35) {
  for (const c of layout.columns) if (Math.hypot(u - c.u, v - c.v) < c.r + r - 0.01) return 'column'
  for (const b of layout.boxes) if (Math.abs(u - b.u) < b.du / 2 + r - 0.01 && Math.abs(v - b.v) < b.dv / 2 + r - 0.01) return b.what
  return null
}

test('中文堂 has one Office Floor, two storeys above its hall, and one lift between them', { skip }, () => {
  const { space, hall, office, lift } = setUp()
  assert.equal(space.list.length, 2, 'the two ground-floor Interiors are still the list')
  assert.equal(space.floors.length, 1)
  assert.equal(space.lifts.length, 1)
  assert.equal(office.level, 3)
  assert.equal(office.def.building, refOf('w301319400'))
  const b = ground.building(refOf('w301319400'))
  const storey = (b.roof - b.ground) / 8
  assert.ok(Math.abs(office.floor - (b.ground + 2 * storey)) < 1e-6, `floor at ${(office.floor - b.ground).toFixed(2)} m`)
  assert.ok(office.floor >= hall.floor + hall.height + 0.4, 'clears the hall ceiling')
  assert.ok(office.floor + office.storey <= b.roof + 1e-6, 'under the roof')
  assert.deepEqual(lift.stops.map(s => s.level), [0, 3])
  assert.equal(lift.stops[0].floor, hall.floor)
  assert.equal(lift.stops[1].floor, office.floor)
})

test('the Office Floor fills the Footprint, and everything on it stands inside the glass without overlapping', { skip }, () => {
  const { office } = setUp()
  const L = office.layout
  // A whole floor, not a room: most of the Footprint is floor someone could stand on.
  let floor = 0; let inside = 0
  const us = office.ring.map(p => p[0]); const vs = office.ring.map(p => p[1])
  for (let u = Math.min(...us); u < Math.max(...us); u += 0.5) {
    for (let v = Math.min(...vs); v < Math.max(...vs); v += 0.5) {
      const [x, z] = office.toWorld(u, v)
      if (ground.buildingAt(x, z) !== refOf('w301319400')) continue
      inside++
      if (office.holds(x, z)) floor++
    }
  }
  assert.ok(floor / inside > 0.85, `only ${(100 * floor / inside).toFixed(0)}% of the Footprint is floor`)
  const pods = L.boxes.filter(b => b.what === 'desk')
  assert.ok(pods.length >= 12, `${pods.length} desk pods`)
  assert.ok(L.rooms.some(r => r.kind === 'meeting'), 'a meeting room')
  assert.ok(L.rooms.filter(r => r.kind === 'office').length >= 4, 'a row of offices')
  assert.ok(L.boxes.some(b => b.what === 'monitor'), 'a wall for the Floor Monitor facing the lift')
  for (const b of L.boxes) {
    for (const [su, sv] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const [x, z] = office.toWorld(b.u + su * (b.du / 2 - 0.01), b.v + sv * (b.dv / 2 - 0.01))
      assert.ok(office.holds(x, z), `a ${b.what} at ${b.u.toFixed(1)}, ${b.v.toFixed(1)} reaches past the glass`)
    }
  }
  // Desks stand clear of every column and everything else.
  for (const d of pods) {
    for (const c of L.columns) assert.ok(Math.abs(d.u - c.u) > d.du / 2 + c.r || Math.abs(d.v - c.v) > d.dv / 2 + c.r, 'a desk on a column')
    for (const b of L.boxes) {
      if (b === d) continue
      assert.ok(Math.abs(d.u - b.u) >= (d.du + b.du) / 2 || Math.abs(d.v - b.v) >= (d.dv + b.dv) / 2, `a desk overlaps a ${b.what}`)
    }
  }
})

test('every desk, office and the meeting room can be reached on foot from the lift', { skip }, () => {
  const { office, lift } = setUp()
  lift.at = 1                                         // as it is when someone has just come up
  const step = 0.25
  const us = office.ring.map(p => p[0]); const vs = office.ring.map(p => p[1])
  const u0 = Math.min(...us); const v0 = Math.min(...vs)
  const nu = Math.ceil((Math.max(...us) - u0) / step); const nv = Math.ceil((Math.max(...vs) - v0) / step)
  const seen = new Uint8Array(nu * nv)
  const cell = (u, v) => Math.round((u - u0) / step) * nv + Math.round((v - v0) / step)
  const start = [lift.u1 + 1.5, 0]
  assert.ok(office.allows(...start, 0.35), 'nowhere to stand in front of the lift')
  const queue = [start]; seen[cell(...start)] = 1
  while (queue.length) {
    const [u, v] = queue.pop()
    for (const [du, dv] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const p = [u + du, v + dv]; const k = cell(...p)
      if (k < 0 || k >= seen.length || seen[k] || !office.allows(...p, 0.35)) continue
      seen[k] = 1; queue.push(p)
    }
  }
  const reached = (u, v, within) => {
    for (let a = -within; a <= within; a += step) {
      for (let b = -within; b <= within; b += step) {
        const k = cell(u + a, v + b)
        if (k >= 0 && k < seen.length && seen[k]) return true
      }
    }
    return false
  }
  for (const d of office.layout.boxes.filter(b => b.what === 'desk')) {
    assert.ok(reached(d.u, d.v, d.du / 2 + 0.6), `the desks at ${d.u.toFixed(1)}, ${d.v.toFixed(1)} can't be reached`)
  }
  for (const r of office.layout.rooms) assert.ok(reached(r.door.u, r.door.v, 0.3), `the ${r.kind} at ${r.u.toFixed(1)}, ${r.v.toFixed(1)}: its door can't be reached`)
})

test('from the street, through the hall, up in the lift to the Office Floor and out; then back down and out to the street', { skip }, () => {
  const { space, hall, office, lift, inward } = setUp()
  const w = new WalkController(ground, { space })
  const r = rig()
  const [x, z] = hall.toWorld(-8, 0)
  w.place(r, x, z, inward)
  hold(w, r, 25)                                       // across the hall to the lift's door, which stays shut
  const atDoor = hall.toLocal(w.x, w.z)
  assert.ok(atDoor[0] > hall.depth - 1 && atDoor[0] < lift.u0, `stopped at u ${atDoor[0].toFixed(1)}, not at the lift's door`)
  wait(w, r, 2)                                        // standing at the door: it opens
  assert.ok(lift.open > 0.99, 'the door opened for someone standing at it')
  hold(w, r, 3)
  assert.ok(lift.inside(...hall.toLocal(w.x, w.z)), 'walked into the car')
  wait(w, r, 1.5)
  assert.equal(lift.phase === 'closing' || lift.phase === 'moving', true, `standing in the car: ${lift.phase}`)
  wait(w, r, 6)
  assert.equal(w.level, 3)
  assert.ok(Math.abs(w.y - (office.floor + EYE)) < 0.05, `eye ${(w.y - office.floor).toFixed(2)} m above the Office Floor`)
  hold(w, r, 6)
  const up = office.toLocal(w.x, w.z)
  assert.ok(up[0] > lift.u1 + 1, `only got to u ${up[0].toFixed(1)} on the Office Floor`)
  assert.ok(office.holds(w.x, w.z) && w.level === 3)

  w.yaw += Math.PI
  hold(w, r, 6)                                        // back to the lift
  wait(w, r, 2)
  hold(w, r, 3)
  assert.ok(lift.inside(...hall.toLocal(w.x, w.z)), 'walked back into the car')
  wait(w, r, 8)
  assert.equal(w.level, 0)
  assert.ok(Math.abs(w.y - (hall.floor + EYE)) < 0.05)
  hold(w, r, 25)                                       // out through the hall and its door
  const out = hall.toLocal(w.x, w.z)
  assert.ok(out[0] < -3 && ground.walkable(w.x, w.z), `ended at u ${out[0].toFixed(1)}, not out on the street`)
})

test('a lift door stays shut to someone walking at it; standing there calls the car from the other floor', { skip }, () => {
  const { space, hall, office, lift, inward } = setUp()
  const w = new WalkController(ground, { space })
  const r = rig()
  // Up first, then back in the hall as if Walk Mode had been left and entered again.
  let [x, z] = hall.toWorld(hall.depth - 1.2, 0)
  w.place(r, x, z, inward)
  wait(w, r, 2); hold(w, r, 2); wait(w, r, 8)
  assert.equal(w.level, 3)
  hold(w, r, 4)
  wait(w, r, 6)                                        // nobody at the door: it shuts
  assert.equal(lift.phase, 'shut')
  ;[x, z] = hall.toWorld(hall.depth - 3, 0)
  w.place(r, x, z, inward)
  assert.equal(w.level, 0)
  hold(w, r, 5)
  assert.ok(hall.toLocal(w.x, w.z)[0] < hall.depth, 'walked through a shut lift door')
  assert.equal(lift.stops[lift.at].level, 3, 'the car came down for someone who never stopped')
  wait(w, r, 7)
  assert.equal(lift.stops[lift.at].level, 0, 'standing at the door called the car')
  assert.ok(lift.open > 0.99)
  hold(w, r, 3)
  assert.ok(lift.inside(...hall.toLocal(w.x, w.z)))
  assert.ok(office.floor > hall.floor)
})

test('on the Office Floor walls, glass and furniture stop a walker, and nobody falls through to the street', { skip }, () => {
  const { space, office, lift } = setUp()
  lift.at = 1
  const w = new WalkController(ground, { space })
  const r = rig()
  const starts = []
  for (let u = lift.u1 + 3; u < 40; u += 4.5) for (let v = -20; v < 21; v += 4.5) if (office.allows(u, v, 0.35)) starts.push([u, v])
  assert.ok(starts.length > 15)
  for (const [i, [u, v]] of starts.entries()) {
    const [x, z] = office.toWorld(u, v)
    w.place(r, x, z, i * 2.4, -0.05, 3)
    assert.equal(w.level, 3)
    hold(w, r, 12, { forward: 1, right: 0.3 })
    const [u1, v1] = office.toLocal(w.x, w.z)
    assert.equal(w.level, 3)
    assert.ok(office.holds(w.x, w.z), `left the floor from ${u.toFixed(1)}, ${v.toFixed(1)}`)
    assert.ok(Math.abs(w.y - (office.floor + EYE)) < 0.05, 'off the floor')
    const hit = inFurniture(office.layout, u1, v1)
    assert.equal(hit, null, `inside a ${hit} at ${u1.toFixed(1)}, ${v1.toFixed(1)}`)
  }
})

test('at the lift door: walking says to let go of the key, an open door says to step in, nothing elsewhere', { skip }, () => {
  const { space, hall, office, lift, inward } = setUp()
  const w = new WalkController(ground, { space })
  const r = rig()
  let [x, z] = hall.toWorld(hall.depth - 6, 0)
  w.place(r, x, z, inward)
  hold(w, r, 1)
  assert.equal(space.liftHint(w), null, 'six metres off, nothing to say')
  hold(w, r, 4)
  assert.equal(space.liftHint(w), 'release', 'walking at the shut door')
  wait(w, r, 0.3)
  assert.equal(space.liftHint(w), null, 'standing, the door is opening: nothing to say yet')
  wait(w, r, 1)
  assert.equal(space.liftHint(w), 'enter', 'the door is open')
  hold(w, r, 0.2)
  assert.equal(space.liftHint(w), 'enter', 'still open while walking up to it')
  hold(w, r, 3)
  assert.ok(lift.inside(...hall.toLocal(w.x, w.z)))
  assert.equal(space.liftHint(w), null, 'nothing to say inside the car')
  wait(w, r, 7)
  assert.equal(w.level, 3)
  assert.equal(lift.open > 0.99, true)
  hold(w, r, 1)
  assert.ok(!lift.inside(...hall.toLocal(w.x, w.z)))
  assert.equal(space.liftHint(w), null, 'just out of the lift: not told to get back in')
  hold(w, r, 3)
  wait(w, r, 5)
  // On the Office Floor, walking back at the shut door, and with the car called away to the hall.
  ;[x, z] = office.toWorld(lift.u1 + 2, 0)
  w.place(r, x, z, inward + Math.PI, -0.05, 3)
  hold(w, r, 2)
  assert.equal(lift.phase, 'shut')
  assert.equal(space.liftHint(w), 'release')
  ;[x, z] = hall.toWorld(hall.depth - 1, 0)
  w.place(r, x, z, inward)
  wait(w, r, 8)                                        // called down to the hall
  ;[x, z] = office.toWorld(lift.u1 + 1.5, 0)
  w.place(r, x, z, inward + Math.PI, -0.05, 3)
  hold(w, r, 0.5)
  assert.equal(lift.stops[lift.at].level, 0)
  assert.equal(space.liftHint(w), 'release', 'the car is on the other floor: let go to call it')
})

test('the Office Floor has its Simulated Cameras, standing spots and aisle paths, all clear of the furniture', { skip }, () => {
  const { office } = setUp()
  const L = office.layout
  assert.ok(L.cameras.length >= 2)
  for (const c of L.cameras) {
    assert.ok(office.within(c.u, c.v, 0) && c.y > 2 && c.y < office.height, `camera ${c.id} is up on the floor's ceiling`)
    assert.ok(c.id && c.name)
  }
  for (const zone of ['open', 'meeting', 'office']) assert.ok(L.spots[zone].length >= 2, `${zone}: ${L.spots[zone].length} spots`)
  for (const s of Object.values(L.spots).flat()) assert.ok(office.allows(s.u, s.v, 0.25), `a spot at ${s.u.toFixed(1)}, ${s.v.toFixed(1)} is in the furniture`)
  assert.ok(L.paths.length >= 2)
  for (const p of L.paths) {
    const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])
    assert.ok(len > 8, 'an aisle path worth walking')
    for (let s = 0; s <= len; s += 0.25) {
      const u = p.a[0] + (p.b[0] - p.a[0]) * s / len; const v = p.a[1] + (p.b[1] - p.a[1]) * s / len
      assert.ok(office.allows(u, v, 0.3), `the path from ${p.a.map(n => n.toFixed(1))} runs into something at ${u.toFixed(1)}, ${v.toFixed(1)}`)
    }
  }
})

test('an Occupant standing still stops a walker, as the furniture does', { skip }, () => {
  const { space, office, lift, inward } = setUp()
  lift.at = 1
  const w = new WalkController(ground, { space })
  const r = rig()
  const p = office.layout.paths[0]
  const ahead = [p.a[0] + (p.b[0] - p.a[0]) * 0.5, p.a[1] + (p.b[1] - p.a[1]) * 0.5]
  const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])
  const d = [(p.b[0] - p.a[0]) / len, (p.b[1] - p.a[1]) / len]
  const from = [ahead[0] - d[0] * 4, ahead[1] - d[1] * 4]
  const [x, z] = office.toWorld(...from); const [x1, z1] = office.toWorld(...ahead)
  const yaw = Math.atan2(z1 - z, x1 - x)
  office.setPeople([{ u: ahead[0], v: ahead[1], r: 0.3 }])
  w.place(r, x, z, yaw, -0.05, 3)
  hold(w, r, 6)
  const [u, v] = office.toLocal(w.x, w.z)
  assert.ok(Math.hypot(u - ahead[0], v - ahead[1]) >= 0.3 + 0.35 - 0.01, `walked into an Occupant: ${Math.hypot(u - ahead[0], v - ahead[1]).toFixed(2)} m off`)
  office.setPeople([])
  hold(w, r, 4)
  const [u2, v2] = office.toLocal(w.x, w.z)
  assert.ok((u2 - ahead[0]) * d[0] + (v2 - ahead[1]) * d[1] > 1, 'with nobody there the way is clear')
})

test('an Occupant who appears where the walker stands doesn\'t trap them: they can step away, not further in', { skip }, () => {
  const { space, office, lift } = setUp()
  lift.at = 1
  const w = new WalkController(ground, { space })
  const r = rig()
  const p = office.layout.paths[0]
  const mid = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2]
  const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]); const d = [(p.b[0] - p.a[0]) / len, (p.b[1] - p.a[1]) / len]
  const [x, z] = office.toWorld(...mid); const [x1, z1] = office.toWorld(mid[0] + d[0], mid[1] + d[1])
  w.place(r, x, z, Math.atan2(z1 - z, x1 - x), -0.05, 3)
  office.setPeople([{ u: mid[0] + d[0] * 0.2, v: mid[1] + d[1] * 0.2, r: 0.3 }])   // just ahead, overlapping
  const at = () => { const [u, v] = office.toLocal(w.x, w.z); return Math.hypot(u - mid[0] - d[0] * 0.2, v - mid[1] - d[1] * 0.2) }
  const before = at()
  hold(w, r, 1)
  assert.ok(at() <= before + 1e-6, 'walked further into the Occupant')
  w.yaw += Math.PI
  hold(w, r, 2)
  assert.ok(at() > 0.65 + 1, `stuck on the Occupant: ${at().toFixed(2)} m off`)
})

test('leaving Walk Mode in the middle of a ride and coming back elsewhere leaves the walker where they came back', { skip }, () => {
  for (const where of ['street', 'hall', 'lobby']) {
    const { space, hall, lift, inward } = setUp()
    const w = new WalkController(ground, { space })
    const r = rig()
    const [x, z] = hall.toWorld(hall.depth - 1.2, 0)
    w.place(r, x, z, inward)
    wait(w, r, 2); hold(w, r, 2); wait(w, r, 3)
    assert.equal(lift.phase, 'moving', 'under way')
    // Walk Mode left: nothing updates the walker or the lift until it's entered again, somewhere else.
    const ctf = space.get('ctf')
    const e = where === 'hall' ? hall.entrance() : where === 'lobby' ? ctf.entrance() : (() => { const [a, b] = hall.toWorld(-30, 0); return { x: a, z: b, yaw: inward + Math.PI } })()
    w.place(r, e.x, e.z, e.yaw)
    wait(w, r, 5)
    assert.equal(w.level, 0, `${where}: carried up to the Office Floor from somewhere else`)
    const floor = where === 'street' ? ground.heightAt(w.x, w.z) : where === 'hall' ? hall.floor : ctf.floor
    assert.ok(Math.abs(w.y - floor - EYE) < 0.1, `${where}: eye ${(w.y - floor).toFixed(2)} m up`)
    const p0 = [w.x, w.z]
    hold(w, r, 3)
    assert.ok(Math.hypot(w.x - p0[0], w.z - p0[1]) > 2, `${where}: can't walk`)
  }
})

test('back in Walk Mode inside the car after a pause mid-ride, the walker is on the floor the car has gone to', { skip }, () => {
  const { space, hall, office, lift, inward } = setUp()
  const w = new WalkController(ground, { space })
  const r = rig()
  const [x, z] = hall.toWorld(hall.depth - 1.2, 0)
  w.place(r, x, z, inward)
  wait(w, r, 2); hold(w, r, 2); wait(w, r, 3)
  assert.equal(lift.phase, 'moving')
  // Building Inspect and back: the camera comes back where it was, in the car part way up, and the walker takes over.
  r.camera.position.set(w.x, w.y, w.z); r.target.set(w.x + 10 * Math.cos(inward), w.y, w.z + 10 * Math.sin(inward))
  w.resume(r)
  assert.equal(w.level, 3)
  wait(w, r, 1)
  assert.ok(Math.abs(w.y - office.floor - EYE) < 0.05, `eye ${(w.y - office.floor).toFixed(2)} m above the Office Floor`)
  hold(w, r, 3)
  assert.ok(office.toLocal(w.x, w.z)[0] > lift.u1 + 1, 'walks out onto the Office Floor')
})

test('while the door is opening nothing is said, walking or not', { skip }, () => {
  const { space, hall, lift, inward } = setUp()
  const w = new WalkController(ground, { space })
  const r = rig()
  const [x, z] = hall.toWorld(hall.depth - 1.5, 0)
  w.place(r, x, z, inward)
  wait(w, r, 0.3)
  assert.equal(lift.phase, 'opening')
  hold(w, r, 0.1)
  assert.equal(lift.phase, 'opening')
  assert.equal(space.liftHint(w), null)
})

test('letting go of the key on the very step into the car still sends it', { skip }, () => {
  const { space, hall, lift, inward } = setUp()
  const w = new WalkController(ground, { space })
  const r = rig()
  const [x, z] = hall.toWorld(hall.depth - 1.2, 0)
  w.place(r, x, z, inward)
  wait(w, r, 2)
  assert.equal(lift.phase, 'open')
  r._motion = { forward: 1, right: 0 }
  for (let i = 0; i < 200 && !lift.inside(...hall.toLocal(w.x, w.z)); i++) w.update(1 / 30, r)
  r._motion = null
  assert.ok(lift.inside(...hall.toLocal(w.x, w.z)), 'got into the car')
  wait(w, r, 8)
  assert.equal(w.level, 3, `left standing in the car: ${lift.phase}, armed ${lift.armed}`)
})
