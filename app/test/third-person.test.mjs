// Third-Person View (CONTEXT.md, ADR-0030) on the real Footprints and Interiors, driven frame by frame. No browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EYE, WalkController } from '../src/engine/walk.js'
import { haveGround, loadGround } from './ground-data.mjs'

const ground = haveGround ? loadGround() : null
const START = [-2141, 1459.2]            // the Guided Tour's walking start, on the Campus

// A rig just big enough for a walk controller.
function rig () {
  const v = () => ({ x: 0, y: 0, z: 0, set (x, y, z) { this.x = x; this.y = y; this.z = z; return this } })
  const camera = { position: v(), lookAt (x, y, z) { this.looking = [x, y, z] } }
  const controls = { target: v() }
  return { camera, controls, target: controls.target, _motion: null }
}

const DT = 1 / 30
const third = (opts = {}) => new WalkController(ground, { third: true, ...opts })
const between = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

test('the camera stands behind the person and looks past them, and the visitor is the person, not the camera', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], Math.PI / 2)
  const c = r.camera.position
  const v = w.visitor()
  assert.equal(v.x, w.x); assert.equal(v.z, w.z)
  assert.ok(Math.abs(v.y - (ground.heightAt(w.x, w.z) + EYE)) < 1e-6, 'the visitor stands at eye height')
  const back = between(c, w)
  assert.ok(back > 3 && back < 5, `camera ${back.toFixed(2)} m from the person`)
  assert.ok(c.z < w.z - 3, 'behind them: they face +z')
  assert.ok(Math.abs(c.x - w.x) < 0.01, 'straight behind')
  const [, , lz] = r.camera.looking
  assert.ok(lz > w.z, 'looking past them')
  assert.equal(w.body.gait, 'Idle')
})

test('first person stays as it was: the camera is the eye and no body is drawn', { skip: !ground }, () => {
  const r = rig(); const w = new WalkController(ground)
  w.place(r, START[0], START[1], Math.PI / 2)
  assert.equal(r.camera.position.x, w.x); assert.equal(r.camera.position.z, w.z)
  assert.equal(w.body, null)
})

test('coming back to the controller leaves the person where they stood', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], Math.PI / 2)
  const [x, z] = [w.x, w.z]
  r.camera.position.set(0, 300, 0)         // somewhere else entirely, as after a flight
  w.resume(r)
  assert.equal(w.x, x); assert.equal(w.z, z)
  assert.ok(between(r.camera.position, w) < 5, 'the camera is back behind them')
})

// Walks from the start along some heading until a wall stops them; returns whether it found one.
function toWall (w, r) {
  for (let a = 0; a < 12; a++) {
    w.place(r, START[0], START[1], a * Math.PI / 6)
    r._motion = { forward: 1, right: 0, fast: true }
    let still = 0
    for (let i = 0; i < 40 / DT && still < 12; i++) {
      const [x, z] = [w.x, w.z]
      w.update(DT, r)
      still = Math.hypot(w.x - x, w.z - z) < 1e-4 ? still + 1 : 0
    }
    r._motion = null
    // Stopped against a wall. The drawn body reaches 0.65 m, so a near stop is under 0.75 m.
    if (still >= 12 && ground.clearance(w.x, w.y, w.z, 2) < 0.75) return true
  }
  return false
}

test('with a wall behind the person the camera comes in, and stays out of the wall', { skip: !ground }, () => {
  const r = rig(); const w = third()
  assert.ok(toWall(w, r), 'found a wall to stand at')
  w.yaw += Math.PI                         // facing away from it now: the wall is behind them
  w.update(DT, r)
  const c = r.camera.position
  assert.equal(ground.buildingAt(c.x, c.z), null, 'the camera is not inside the building')
  assert.ok(ground.clearance(c.x, c.y, c.z, 1) >= 0.2, `camera ${ground.clearance(c.x, c.y, c.z, 1).toFixed(2)} m off the wall`)
  assert.ok(between(c, w) < 1.5, `camera ${between(c, w).toFixed(2)} m from the person`)
  assert.ok(Math.abs(c.y - ground.heightAt(w.x, w.z) - EYE) < 0.35, `camera at ${(c.y - ground.heightAt(w.x, w.z)).toFixed(2)} m, about eye height`)
})

test('walking off from the wall, the camera eases back out instead of jumping', { skip: !ground }, () => {
  const r = rig(); const w = third()
  assert.ok(toWall(w, r))
  w.yaw += Math.PI
  w.update(DT, r)
  r._motion = { forward: 1, right: 0 }
  let last = between(r.camera.position, w); let grew = 0
  for (let i = 0; i < 4 / DT; i++) {
    w.update(DT, r)
    const d = between(r.camera.position, w)
    grew = Math.max(grew, d - last); last = d
  }
  assert.ok(grew < 0.2, `grew ${grew.toFixed(3)} m in a frame`)
  assert.ok(last > 3, `ended ${last.toFixed(2)} m behind`)
})

test('across the Campus, walls met at every angle, the camera is never inside a building', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], Math.PI / 2)
  r._motion = { forward: 1, right: 0, fast: false }
  for (let leg = 0; leg < 10; leg++) {
    w.yaw = Math.PI / 2 + leg * 1.1
    r._motion.fast = leg % 3 === 2
    for (let i = 0; i < 50 / DT; i++) {
      w.update(DT, r)
      const c = r.camera.position
      assert.equal(ground.buildingAt(c.x, c.z), null, `camera inside a building on leg ${leg}`)
      assert.ok(c.y > ground.heightAt(c.x, c.z) + 0.2, 'camera above the ground')
    }
  }
})

// A grid of spots in an Interior's own frame where a person can stand, and four ways of facing.
function* spots (from, to, stepU, vmax, stepV, allows) {
  for (let u = from; u <= to; u += stepU) {
    for (let v = -vmax; v <= vmax; v += stepV) {
      if (!allows(u, v)) continue
      for (let a = 0; a < 4; a++) yield [u, v, a * Math.PI / 2]
    }
  }
}

test('inside a hall the camera stays in the room', { skip: !ground }, async () => {
  const { Interiors } = await import('../src/roam/interiors.js')
  const space = new Interiors(ground)
  for (const it of space.list) {
    const r = rig(); const w = third({ space })
    let tried = 0
    for (const [u, v, yaw] of spots(0.8, it.depth - 0.6, 2, it.width / 2 - 0.6, 2, (a, b) => it.allows(a, b, 0.35))) {
      const [x, z] = it.toWorld(u, v)
      w.place(r, x, z, yaw)
      const [cu, cv] = it.toLocal(r.camera.position.x, r.camera.position.z)
      assert.ok(cu <= it.depth - 0.15, `${it.def.key}: camera past the back wall at (${u}, ${v})`)
      assert.ok(cu >= 0.2, `${it.def.key}: camera out past the façade, which would stand between it and the person, at (${u}, ${v})`)
      assert.ok(Math.abs(cv) <= it.width / 2 - 0.15, `${it.def.key}: camera past a side wall at (${u}, ${v})`)
      assert.ok(r.camera.position.y < it.floor + 2.4, 'camera under the ceiling')
      tried++
    }
    assert.ok(tried > 20, `${it.def.key}: only ${tried} spots tried`)
  }
})

test('on the Office Floor the camera stays clear of its walls and furniture', { skip: !ground }, async () => {
  const { Interiors } = await import('../src/roam/interiors.js')
  const space = new Interiors(ground)
  const f = space.floors[0]
  const r = rig(); const w = third({ space })
  let tried = 0; let shortened = 0
  const us = f.ring.map(p => p[0]); const vs = f.ring.map(p => p[1])
  for (let u = Math.min(...us); u <= Math.max(...us); u += 2.5) {
    for (let v = Math.min(...vs); v <= Math.max(...vs); v += 2.5) {
      if (!f.allows(u, v, 0.35)) continue
      for (let a = 0; a < 4; a++) {
        const [x, z] = f.toWorld(u, v)
        w.place(r, x, z, a * Math.PI / 2, -0.05, f.level)
        const [cu, cv] = f.toLocal(r.camera.position.x, r.camera.position.z)
        assert.ok(f.allows(cu, cv, 0.15), `camera in a wall or desk from (${u}, ${v}) facing ${a}`)
        tried++
        if (between(r.camera.position, w) < 3) shortened++
      }
    }
  }
  assert.ok(tried > 40 && shortened > 5, `tried ${tried}, shortened ${shortened}`)
})

test('in a lift car the camera stays in the car, whichever way the person faces, and is never inside the body', { skip: !ground }, async () => {
  const { Interiors } = await import('../src/roam/interiors.js')
  const space = new Interiors(ground)
  const l = space.lifts[0]
  const r = rig(); const w = third({ space })
  const [x, z] = l.hall.toWorld((l.u0 + l.u1) / 2, l.v)
  let hidden = 0
  for (let a = 0; a < 16; a++) {
    w.place(r, x, z, a * Math.PI / 8)
    const [cu, cv] = l.hall.toLocal(r.camera.position.x, r.camera.position.z)
    assert.ok(l.inside(cu, cv), `camera out of the car facing ${a}: (${cu.toFixed(2)}, ${cv.toFixed(2)})`)
    if (w.body) assert.ok(between(r.camera.position, w) > 0.75, 'the body is drawn only with the camera clear of it')
    else hidden++
  }
  assert.ok(hidden > 0, 'in a car this small it is too close at least some of the time')
})

test('the gait follows what the person actually does: stand, walk, run, and stand again', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], Math.PI / 2)
  assert.equal(w.body.gait, 'Idle')
  r._motion = { forward: 1, right: 0, fast: false }
  for (let i = 0; i < 20; i++) w.update(DT, r)
  assert.equal(w.body.gait, 'Walk')
  assert.ok(Math.abs(w.body.speed - 1.4) < 0.05, `walking at ${w.body.speed}`)
  r._motion.fast = true
  for (let i = 0; i < 20; i++) w.update(DT, r)
  assert.equal(w.body.gait, 'Run')
  assert.ok(Math.abs(w.body.speed - 4) < 0.05, `running at ${w.body.speed}`)
  r._motion = null
  w.update(DT, r)
  assert.equal(w.body.gait, 'Idle')
})

test('pushing straight at a wall, the person stands: no walking on the spot', { skip: !ground }, () => {
  const r = rig(); const w = third()
  assert.ok(toWall(w, r))
  r._motion = { forward: 1, right: 0, fast: false }
  for (let i = 0; i < 10; i++) w.update(DT, r)
  assert.equal(w.body.gait, 'Idle', `speed ${w.body.speed}`)
})

test('a still frame (dt 0, for a capture) changes nothing about the gait', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], Math.PI / 2)
  r._motion = { forward: 1, right: 0, fast: false }
  for (let i = 0; i < 20; i++) w.update(DT, r)
  w.update(0, r)
  assert.equal(w.body.gait, 'Walk')
  assert.ok(Number.isFinite(w.body.speed))
})

test('the body turns toward where it is going, over several frames, and the camera does not turn with it', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], 0)
  r._motion = { forward: 0, right: 1, fast: false }  // to the right of the view: +90 degrees here
  w.update(DT, r)
  assert.ok(w.heading > 0 && w.heading < Math.PI / 2, `after a frame ${w.heading}`)
  for (let i = 0; i < 30; i++) w.update(DT, r)
  assert.ok(Math.abs(w.heading - Math.PI / 2) < 0.01, `settled at ${w.heading}`)
  assert.equal(w.yaw, 0)
})

test('how fast a clip walks is read from its planted foot', async () => {
  const { plantedSpeed } = await import('../src/layers/protagonist.js')
  // 30 samples a cycle at 30 per second: on the ground going back at 1.2 m/s for 18 of them, then lifted and swung forward.
  const foot = []
  for (let i = 0; i < 30; i++) foot.push(i < 18 ? { y: 0.08, z: 0.4 - i * 1.2 / 30 } : { y: 0.2, z: -0.32 + (i - 18) * 0.06 })
  assert.ok(Math.abs(plantedSpeed(foot, 1 / 30) - 1.2) < 1e-6)
})

// Triangles as a plain geometry: [[x, y, z], ...] three to a triangle.
function geometry (pts) {
  const get = i => pts[i]
  return { attributes: { position: { count: pts.length, getX: i => get(i)[0], getY: i => get(i)[1], getZ: i => get(i)[2] } }, index: null }
}

test('the drawn surface under a point is the top one, and there is none off the mesh', async () => {
  const { RoadSurface } = await import('../src/engine/surface.js')
  const s = new RoadSurface(geometry([
    [0, 5, 0], [40, 5, 0], [0, 5, 40],                  // a low one, spanning several cells
    [0, 5.3, 0], [10, 5.3, 0], [0, 5.3, 10],            // a higher one on top of its corner
    [50, 1, 50], [60, 3, 50], [50, 1, 60],              // on a slope
  ]))
  assert.equal(s.at(5, 5 - 3), 5.3)
  assert.equal(s.at(30, 2), 5)
  assert.ok(Math.abs(s.at(55, 52) - 2) < 1e-9, 'interpolated on the slope')
  assert.equal(s.at(35, 35), null, 'past the triangle\'s long edge')
  assert.equal(s.at(500, 500), null)
})

// ---- From the independent review (docs/proof/iter5/slice-1/review-slice1.md).

const hold = (w, r, seconds, motion = { forward: 1, right: 0 }, dt = DT) => {
  r._motion = motion
  for (let t = 0; t < seconds; t += dt) w.update(dt, r)
  r._motion = null
}

test('what the camera looks at is what gets saved as its target', { skip: !ground }, () => {
  const r = rig(); const w = third()
  w.place(r, START[0], START[1], Math.PI / 2, -0.04)
  const [x, y, z] = r.camera.looking
  assert.ok(Math.hypot(r.target.x - x, r.target.y - y, r.target.z - z) < 1e-9, 'a Bookmark or a way back to the walk restores what was on screen')
})

test('back from elsewhere mid-ride, the person is on the floor the lift has gone to', { skip: !ground }, async () => {
  const { Interiors } = await import('../src/roam/interiors.js')
  const space = new Interiors(ground)
  const hall = space.get('zhongwen'); const office = space.floors[0]; const lift = space.lifts[0]
  const inward = Math.atan2(hall.uz, hall.ux)
  const r = rig(); const w = third({ space })
  const [x, z] = hall.toWorld(hall.depth - 1.2, 0)
  w.place(r, x, z, inward)
  hold(w, r, 2, null); hold(w, r, 2); hold(w, r, 3, null)
  assert.equal(lift.phase, 'moving')
  w.resume(r)
  assert.equal(w.level, 3)
  hold(w, r, 1, null)
  assert.ok(Math.abs(w.y - office.floor - EYE) < 0.05, `eye ${(w.y - office.floor).toFixed(2)} m above the Office Floor`)
  hold(w, r, 3)
  assert.ok(office.toLocal(w.x, w.z)[0] > lift.u1 + 1, 'walks out onto the Office Floor')
})

test('landed in first person, then V: the person stays put, facing where they looked', { skip: !ground }, () => {
  const r = rig(); const w = new WalkController(ground)
  const y = ground.heightAt(START[0], START[1]) + EYE
  r.camera.position.set(START[0], y, START[1]); r.target.set(START[0], y, START[1] + 10)
  w.enter(r)
  const [x, z] = [w.x, w.z]
  w.setThird(true, r)
  assert.ok(Math.abs(w.heading - Math.PI / 2) < 1e-9, `heading ${w.heading}`)
  w.resume(r)
  assert.equal(w.x, x); assert.equal(w.z, z)
})

test('walking along a façade past a door, the camera stays out on the street', { skip: !ground }, async () => {
  const { Interiors } = await import('../src/roam/interiors.js')
  const space = new Interiors(ground)
  for (const it of space.list) {
    const r = rig(); const w = third({ space })
    const [x, z] = it.toWorld(-0.6, -6)
    const [ax, az] = it.toWorld(-0.6, 6)
    w.place(r, x, z, Math.atan2(az - z, ax - x))
    let least = Infinity
    r._motion = { forward: 1, right: 0 }
    for (let t = 0; t < 8; t += DT) { w.update(DT, r); if (t > 0.5) least = Math.min(least, between(r.camera.position, w)) }
    r._motion = null
    assert.ok(least > 3, `${it.def.key}: camera came in to ${least.toFixed(2)} m on the open street`)
  }
})

test('walking away from a wall the camera moves smoothly, not in steps', { skip: !ground }, () => {
  const r = rig(); const w = third(); const dt = 1 / 60
  assert.ok(toWall(w, r))
  w.yaw += Math.PI
  w.update(dt, r)
  const fx = Math.cos(w.yaw); const fz = Math.sin(w.yaw)
  r._motion = { forward: 1, right: 0 }
  let last = r.camera.position.x * fx + r.camera.position.z * fz
  let backward = 0
  for (let i = 0; i < 2 / dt; i++) {
    w.update(dt, r)
    const now = r.camera.position.x * fx + r.camera.position.z * fz
    backward = Math.max(backward, last - now); last = now
  }
  r._motion = null
  assert.ok(backward < 0.008, `the camera jerked back ${(backward * 1000).toFixed(0)} mm in a frame`)
})

test('the file that goes in the scene is skinned, within the triangle budget, and stands, walks and runs', async () => {
  const { existsSync, readFileSync } = await import('node:fs')
  const file = new URL('../../data/protagonist/protagonist-game-v1.glb', import.meta.url)
  assert.ok(existsSync(file), 'data/protagonist/protagonist-game-v1.glb')
  const b = readFileSync(file); const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'))
  const tris = j.meshes.flatMap(m => m.primitives).reduce((n, p) => n + (p.indices != null ? j.accessors[p.indices].count : j.accessors[p.attributes.POSITION].count) / 3, 0)
  assert.ok(tris >= 15000 && tris <= 25000, `${tris} triangles`)
  assert.equal(j.skins.length, 1)
  assert.deepEqual(j.animations.map(a => a.name).sort(), ['Idle', 'Run', 'Walk'])
  assert.ok(b.length <= 6e6)
  for (const material of j.materials.filter(m => m.alphaMode !== 'MASK')) {
    assert.ok(material.normalTexture && material.pbrMetallicRoughness.metallicRoughnessTexture)
  }
})

// A Protagonist with stand-in clips: the bone's x says which clip is playing (Idle 0, Walk 10, Run 100).
async function figure () {
  const T = await import('three')
  const { Protagonist } = await import('../src/layers/protagonist.js')
  const p = new Protagonist({ scene: new T.Group() })
  const bone = new T.Object3D(); bone.name = 'b'
  p.model = new T.Group(); p.model.add(bone)
  p.mixer = new T.AnimationMixer(p.model)
  const clip = (name, v) => new T.AnimationClip(name, 1, [new T.NumberKeyframeTrack('b.position[x]', [0, 1], [v, v])])
  p.actions = { Idle: p.mixer.clipAction(clip('Idle', 0)), Walk: p.mixer.clipAction(clip('Walk', 10)), Run: p.mixer.clipAction(clip('Run', 100)) }
  p.natural = { Walk: 1.4, Run: 4 }
  return { p, bone }
}
const body = (gait, more = {}) => ({ x: 0, feet: 0, z: 0, heading: 0, speed: { Idle: 0, Walk: 1.4, Run: 4 }[gait], gait, onStreet: true, ...more })
const show = (p, b, n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) p.update({ dt, visitor: { body: b } }) }

test('hidden and shown again, only the gait of the moment is playing', async () => {
  const { p, bone } = await figure()
  show(p, body('Run'), 30)
  show(p, null)
  show(p, body('Idle'), 3)
  assert.ok(Math.abs(bone.position.x) < 1e-6, `bone at ${bone.position.x}`)
})

test('changing gait fades from where the weights are, without a jump when it reverses half way', async () => {
  const { p } = await figure()
  show(p, body('Idle'), 30)
  show(p, body('Walk'), 6)
  const before = p.actions.Walk.getEffectiveWeight()
  assert.ok(before > 0.3 && before < 0.7, `half way: ${before}`)
  show(p, body('Idle'), 1)
  assert.ok(Math.abs(p.actions.Walk.getEffectiveWeight() - before) < 0.1, `jumped to ${p.actions.Walk.getEffectiveWeight()}`)
  show(p, body('Idle'), 30)
  assert.equal(p.actions.Walk.getEffectiveWeight(), 0)
  assert.equal(p.actions.Idle.getEffectiveWeight(), 1)
})

test('the feet: on the road, ignoring a road overhead; indoors and after a long drop they are simply where they should be', async () => {
  const { RoadSurface } = await import('../src/engine/surface.js')
  const { p } = await figure()
  const tri = (y, x0 = 0) => [[x0, y, 0], [x0 + 40, y, 0], [x0, y, 40]]
  const pts = [...tri(5.2), ...tri(7.5)]
  p.surface = new RoadSurface({ attributes: { position: { count: pts.length, getX: i => pts[i][0], getY: i => pts[i][1], getZ: i => pts[i][2] } }, index: null })
  show(p, body('Idle', { x: 3, z: 3, feet: 5 }), 1)
  assert.ok(Math.abs(p.group.position.y - 5.2) < 1e-9, `under a flyover: ${p.group.position.y}`)
  show(p, body('Idle', { x: 3, z: 3, feet: 11, onStreet: false }), 1)
  assert.equal(p.group.position.y, 11, 'indoors the floor is exact, and a long way off it does not fall into place')
  show(p, body('Idle', { x: 3, z: 3, feet: 5 }), 1)
  assert.ok(Math.abs(p.group.position.y - 5.2) < 1e-9, 'back out at street level at once')
})
