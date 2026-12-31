// Drawn protagonist against outdoor footprints. The circle can be outside a building while the
// mesh is not. Counts come from the loaded GLB, not from the walk radius.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { AnimationMixer, Texture, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { Protagonist } from '../src/layers/protagonist.js'
import { WalkController } from '../src/engine/walk.js'
import { Interiors } from '../src/roam/interiors.js'
import { haveGround, loadGround } from './ground-data.mjs'
import { refOf } from '../src/roam/building-refs.js'

const ground = haveGround ? loadGround() : null
const GLB = new URL('../../data/protagonist/protagonist-game-v1.glb', import.meta.url)
const ROADS = new URL('../../data/ground/roads.glb', import.meta.url)
const haveModel = fs.existsSync(GLB) && fs.existsSync(ROADS)

// The two pins from the CPU replay that stopped with 47 and 54 outdoor vertices. The buildings they stand at are named by
// OSM ref (roam/building-refs.js): a footprint id is a position in a list that moves when the District is re-cut (T12).
const PINS = [
  { id: 'field-ifc', x: 330, z: -980, ref: 'w184738716' },
  { id: 'guided-zhongwen', x: -2141, z: 1496.7, ref: 'w301319400' },
].map(p => ({ ...p, toward: refOf(p.ref) }))

function rig () {
  const v = () => ({ x: 0, y: 0, z: 0, set (a, b, c) { this.x = a; this.y = b; this.z = c } })
  const controls = { target: v() }
  return { _motion: { forward: 0, right: 0, fast: false }, camera: { position: v(), lookAt () {} }, controls, target: controls.target }
}

function parseBytes (url) {
  const buf = fs.readFileSync(url)
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}

function skipImagePixels () {
  return {
    name: 'EXT_texture_webp',
    loadTexture (index) {
      const texture = new Texture()
      texture.name = `pixels-not-decoded:${index}`
      texture.userData.pixelsDecoded = false
      return Promise.resolve(texture)
    },
  }
}

async function loadGlb (url) {
  const loader = new GLTFLoader()
  loader.register(skipImagePixels)
  return loader.parseAsync(parseBytes(url), '')
}

let roads = null
async function makePerson () {
  if (!roads) {
    const gltf = await loadGlb(ROADS)
    const mesh = gltf.scene.children[0]
    if (!mesh?.geometry?.attributes?.position) throw new Error('roads.glb scene.children[0] has no position')
    roads = mesh.geometry
  }
  const person = new Protagonist({ scene: { add () {} } }, roads)
  const gltf = await loadGlb(GLB)
  person.model = gltf.scene
  person.meshes = []
  person.model.traverse(o => {
    if (!o.isSkinnedMesh) return
    person.meshes.push(o)
    o.frustumCulled = false
  })
  if (!person.meshes.length) throw new Error('GLTFLoader produced no SkinnedMesh')
  person.mixer = new AnimationMixer(person.model)
  person.actions = Object.fromEntries(gltf.animations.map(c => [c.name, person.mixer.clipAction(c)]))
  person.profile = gltf.parser.json.asset.extras.citybrainPlayer
  const { walkStride, runStride } = person.profile.locomotion
  person.natural = { Walk: walkStride / person.actions.Walk.getClip().duration, Run: runStride / person.actions.Run.getClip().duration }
  person.chest = person.model.getObjectByName('Spine2')
  person.group.add(person.model)
  return person
}

function classify (interiors, x, y, z) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 'nonfinite'
  const id = ground.buildingAt(x, z)
  if (id == null) return 'clear'
  const b = ground.building(id)
  if (!b || y < b.ground + 0.05 || y > b.roof - 0.05) return 'slab'
  if (interiors.list.some(it => it.holds(x, z))) return 'allowed'
  // The car is inside the footprint while it rides. hall.holds only asks about the ground stop.
  for (const lift of interiors.lifts) {
    const [u, v] = lift.hall.toLocal(x, z)
    const level = lift.stops[lift.at]?.level
    if (level != null && y > lift.y - 0.5 && y < lift.y + 2.6 && lift.holds(u, v, level)) return 'allowed'
  }
  // The office floor fills the same footprint, above the hall. A street-height vertex stays outdoor.
  for (const floor of interiors.floors) {
    if (y < floor.floor - 0.05 || y > floor.floor + floor.height + 0.05) continue
    if (floor.holds(x, z)) return 'allowed'
  }
  return 'outdoor'
}

function outdoorCount (person, interiors) {
  person.group.updateMatrixWorld(true)
  const target = new Vector3()
  let outdoor = 0
  let nonfinite = 0
  for (const mesh of person.meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, target)
    target.applyMatrix4(mesh.matrixWorld)
    const kind = classify(interiors, target.x, target.y, target.z)
    if (kind === 'outdoor') outdoor++
    else if (kind === 'nonfinite') nonfinite++
  }
  return { outdoor, nonfinite, vertices: person.meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0) }
}

function aimAt (x, z) {
  let aim = null
  for (const id of ground.near(x, z, 40)) {
    const b = ground.building(id)
    if (!b) continue
    let best = null
    for (let i = 0; i < b.ring.length; i++) {
      const [x0, z0] = b.ring[i]
      const [x1, z1] = b.ring[(i + 1) % b.ring.length]
      const vx = x1 - x0
      const vz = z1 - z0
      const L2 = vx * vx + vz * vz || 1
      let t = ((x - x0) * vx + (z - z0) * vz) / L2
      t = Math.max(0, Math.min(1, t))
      const px = x0 + vx * t
      const pz = z0 + vz * t
      const d = Math.hypot(px - x, pz - z)
      if (!best || d < best.d) best = { d, x: px, z: pz, id }
    }
    if (best && (!aim || best.d < aim.d)) aim = best
  }
  return aim
}

// Walk from 1.2 m outside the nearest wall. Frame n is the state after n+1 updates.
// onFrame sees the walker after that update, before the next one.
function approach (person, interiors, site, move, onFrame = null) {
  const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
  const motion = rig()
  walk.place(motion, site.x, site.z, 0)
  const aim = aimAt(walk.x, walk.z)
  const ux = (aim.x - walk.x) / aim.d
  const uz = (aim.z - walk.z) / aim.d
  walk.place(motion, aim.x - ux * 1.2, aim.z - uz * 1.2, Math.atan2(uz, ux))
  motion._motion.forward = move.forward
  motion._motion.right = move.right
  motion._motion.fast = move.fast
  let maxOutdoor = 0
  let stoppedOutdoor = null
  let stoppedAt = null
  let queried = 0
  let queriedNull = 0
  let drawn = 0
  let onStreet = 0
  for (let n = 0; n < move.frames; n++) {
    walk.update(move.dt, motion)
    const body = walk.body
    person.update({ visitor: walk, dt: move.dt })
    if (!body) continue
    drawn++
    if (body.onStreet) {
      onStreet++
      if (person.surface) {
        queried++
        const height = person.surface.at(body.x, body.z, body.feet + 0.6)
        if (height == null) queriedNull++
      }
    }
    const counts = outdoorCount(person, interiors)
    if (counts.outdoor > maxOutdoor) maxOutdoor = counts.outdoor
    if (counts.nonfinite > 0) throw new Error(`${site.id} frame ${n} has a non-finite vertex`)
    if (onFrame) onFrame(walk, n)
    if (stoppedAt == null && n > 5 && walk.speed < 0.001) {
      stoppedAt = n
      stoppedOutdoor = counts.outdoor
    }
  }
  return {
    aim,
    walk,
    drawn,
    onStreet,
    queried,
    queriedNull,
    maxOutdoor,
    stoppedAt,
    stoppedOutdoor,
    endOutdoor: outdoorCount(person, interiors).outdoor,
    clearance: ground.clearance(walk.x, walk.y, walk.z, 4),
    inside: ground.buildingAt(walk.x, walk.z),
    motion,
  }
}

function nearestVertex (x, z) {
  let best = null
  for (const id of ground.near(x, z, 40)) {
    const b = ground.building(id)
    if (!b) continue
    for (const [vx, vz] of b.ring) {
      const d = Math.hypot(vx - x, vz - z)
      if (!best || d < best.d) best = { d, x: vx, z: vz, id }
    }
  }
  return best
}

function play (walk, person, interiors, motion, seconds, keys) {
  motion._motion = keys
  let worst = 0
  let street = 0
  let stopped = 0
  let stoppedAt = null
  const dt = 1 / 30
  for (let t = 0; t < seconds; t += dt) {
    walk.update(dt, motion)
    person.update({ visitor: walk, dt })
    if (!walk.body) continue
    const counts = outdoorCount(person, interiors)
    if (counts.outdoor > worst) worst = counts.outdoor
    const held = walk.level !== 0 || interiors.list.some(it => it.holds(walk.x, walk.z))
    if (!held && counts.outdoor > street) street = counts.outdoor
    if (walk.speed < 0.001 && counts.outdoor > stopped) {
      stopped = counts.outdoor
      const hall = interiors.get('zhongwen')
      const [u, v] = hall ? hall.toLocal(walk.x, walk.z) : [null, null]
      stoppedAt = { t, level: walk.level, u, v, outdoor: counts.outdoor }
    }
    if (counts.nonfinite > 0) throw new Error('non-finite vertex')
  }
  return { worst, street, stopped, stoppedAt }
}

test('the two wall pins stop with the drawn body outside the footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const tower = ground.building(ground.buildingAt(574.3, -1015.4))
  assert.equal(classify(interiors, 574.3, tower.ground + 1, -1015.4), 'outdoor')
  assert.equal(classify(interiors, 330, 5, -980), 'clear')
  for (const site of PINS) {
    const person = await makePerson()
    const run = approach(person, interiors, site, { forward: 1, right: 0, fast: false, dt: 1 / 60, frames: 180 })
    assert.equal(run.aim.id, site.toward, site.id)
    assert.equal(run.drawn, 180, `${site.id} body hidden`)
    assert.equal(run.onStreet, 180, `${site.id} left the street`)
    assert.equal(run.queried, 180, `${site.id} did not query the road`)
    assert.equal(run.queriedNull, 180, `${site.id} road query was not null`)
    assert.equal(run.inside, null, `${site.id} circle entered a building`)
    assert.ok(run.clearance > 0.6 && run.clearance < 0.75, `${site.id} clearance ${run.clearance}`)
    assert.ok(run.stoppedAt != null && run.walk.speed < 0.001, `${site.id} still moving`)
    assert.equal(run.stoppedOutdoor, 0, `${site.id} stopped with ${run.stoppedOutdoor} outdoor vertices`)
    assert.equal(run.endOutdoor, 0, `${site.id} ended with ${run.endOutdoor} outdoor vertices`)
    assert.equal(run.maxOutdoor, 0, `${site.id} peaked at ${run.maxOutdoor} outdoor vertices`)
  }
})

test('a diagonal approach keeps the drawn body outside the footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  for (const site of PINS) {
    const person = await makePerson()
    const run = approach(person, interiors, site, { forward: 1, right: 1, fast: false, dt: 1 / 60, frames: 180 })
    assert.equal(run.drawn, 180, `${site.id} body hidden`)
    assert.equal(run.inside, null, `${site.id} circle entered a building`)
    assert.equal(run.maxOutdoor, 0, `${site.id} peaked at ${run.maxOutdoor} outdoor vertices`)
    assert.equal(run.endOutdoor, 0, `${site.id} ended with ${run.endOutdoor} outdoor vertices`)
  }
})

test('a landing inside a footprint stands outside it with the drawn body clear', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const person = await makePerson()
  const motion = rig()
  const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
  const tower = ground.building(ground.buildingAt(574.3, -1015.4))
  walk.place(motion, tower.cx, tower.cz, 0.4)
  person.update({ visitor: walk, dt: 1 / 60 })
  const stood = outdoorCount(person, interiors)
  assert.equal(walk.body.gait, 'Idle')
  assert.equal(walk.speed, 0)
  assert.equal(ground.buildingAt(walk.x, walk.z), null)
  assert.equal(stood.outdoor, 0, `spawn left ${stood.outdoor} outdoor vertices`)
  motion.camera.position.set(tower.cx, tower.ground + 1.7, tower.cz)
  motion.target.set(tower.cx + 10, tower.ground + 1.7, tower.cz)
  const first = new WalkController(ground, { space: interiors })
  first.resume(motion)
  const eye = [first.x, first.z]
  first.setThird(true, motion)
  person.update({ visitor: first, dt: 1 / 60 })
  const landed = outdoorCount(person, interiors)
  assert.equal(ground.buildingAt(first.x, first.z), null)
  assert.equal(first.x, eye[0])
  assert.equal(first.z, eye[1])
  assert.ok(first.body, 'third person draws the body')
  assert.equal(landed.outdoor, 0, `landing left ${landed.outdoor} outdoor vertices`)
})

test('stopped against a hall wall, the drawn body stays out of the outdoor footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const hall = interiors.get('zhongwen')
  const person = await makePerson()
  const motion = rig()
  const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
  const [x, z] = hall.toWorld(hall.depth * 0.5, 0)
  walk.place(motion, x, z, Math.atan2(hall.uz, hall.ux))
  motion._motion = { forward: 1, right: 0, fast: false }
  let stopped = null
  let worst = 0
  for (let n = 0; n < 600 && stopped == null; n++) {
    walk.update(1 / 60, motion)
    person.update({ visitor: walk, dt: 1 / 60 })
    const counts = outdoorCount(person, interiors)
    if (counts.outdoor > worst) worst = counts.outdoor
    if (n > 5 && walk.speed < 0.001) stopped = n
  }
  const counts = outdoorCount(person, interiors)
  const [u, v] = hall.toLocal(walk.x, walk.z)
  const edge = Math.min(u, hall.depth - u, hall.width / 2 - Math.abs(v))
  assert.ok(walk.body, 'the body is drawn')
  assert.ok(stopped != null && walk.speed < 0.001, 'still moving')
  assert.ok(hall.holds(walk.x, walk.z), `left the hall at u ${u} v ${v}`)
  assert.ok(edge < 0.75, `stopped ${edge.toFixed(2)} m from the shell`)
  assert.equal(worst, 0, `hall approach peaked at ${worst} outdoor vertices`)
  assert.equal(counts.outdoor, 0, `hall wall left ${counts.outdoor} outdoor vertices`)
})

test('turning and a building corner keep the drawn body outside the footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const person = await makePerson()
  const run = approach(person, interiors, PINS[0], { forward: 1, right: 0, fast: false, dt: 1 / 60, frames: 180 })
  assert.equal(run.maxOutdoor, 0)
  run.motion._motion = { forward: 1, right: 0, fast: false }
  for (let k = 0; k < 8; k++) {
    run.walk.yaw += Math.PI / 4
    for (let i = 0; i < 40; i++) {
      run.walk.update(1 / 60, run.motion)
      person.update({ visitor: run.walk, dt: 1 / 60 })
      const counts = outdoorCount(person, interiors)
      assert.equal(counts.outdoor, 0, `turn ${k} left ${counts.outdoor} outdoor vertices`)
    }
  }
  assert.equal(ground.buildingAt(run.walk.x, run.walk.z), null)
  const cornerPerson = await makePerson()
  const site = PINS[1]
  const motion = rig()
  const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
  walk.place(motion, site.x, site.z, 0)
  const vertex = nearestVertex(walk.x, walk.z)
  const ux = (vertex.x - walk.x) / vertex.d
  const uz = (vertex.z - walk.z) / vertex.d
  walk.place(motion, vertex.x - ux * 1.2, vertex.z - uz * 1.2, Math.atan2(uz, ux))
  motion._motion = { forward: 1, right: 1, fast: false }
  let worst = 0
  for (let n = 0; n < 180; n++) {
    walk.update(1 / 60, motion)
    cornerPerson.update({ visitor: walk, dt: 1 / 60 })
    const counts = outdoorCount(cornerPerson, interiors)
    if (counts.outdoor > worst) worst = counts.outdoor
  }
  assert.ok(walk.body, 'corner body hidden')
  assert.equal(ground.buildingAt(walk.x, walk.z), null)
  assert.equal(worst, 0, `corner peaked at ${worst} outdoor vertices`)
})

test('switching to first person hides the body, and switching back leaves it outside the footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const person = await makePerson()
  const run = approach(person, interiors, PINS[0], { forward: 1, right: 0, fast: false, dt: 1 / 60, frames: 180 })
  const [x, z] = [run.walk.x, run.walk.z]
  run.walk.setThird(false, run.motion)
  person.update({ visitor: run.walk, dt: 1 / 60 })
  assert.equal(run.walk.body, null)
  assert.equal(person.group.visible, false)
  run.walk.setThird(true, run.motion)
  person.update({ visitor: run.walk, dt: 1 / 60 })
  assert.equal(run.walk.x, x)
  assert.equal(run.walk.z, z)
  assert.ok(run.walk.body)
  assert.equal(outdoorCount(person, interiors).outdoor, 0)
})

test('coming back from a moved camera leaves the person and the drawn body where they stopped', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const person = await makePerson()
  const run = approach(person, interiors, PINS[0], { forward: 1, right: 0, fast: false, dt: 1 / 60, frames: 180 })
  const [x, z] = [run.walk.x, run.walk.z]
  run.motion.camera.position.set(0, 300, 0)
  run.motion.target.set(10, 280, 0)
  run.walk.resume(run.motion)
  person.update({ visitor: run.walk, dt: 1 / 60 })
  assert.equal(run.walk.x, x)
  assert.equal(run.walk.z, z)
  assert.ok(run.walk.body)
  assert.equal(outdoorCount(person, interiors).outdoor, 0)
})

test('a normal door opens onto the hall and the drawn body stays out of the outdoor footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  for (const hall of interiors.list) {
    const person = await makePerson()
    const motion = rig()
    const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
    const [x, z] = hall.toWorld(-6, 0)
    walk.place(motion, x, z, Math.atan2(hall.uz, hall.ux))
    const inward = play(walk, person, interiors, motion, 8, { forward: 1, right: 0, fast: false }).worst
    const [u, v] = hall.toLocal(walk.x, walk.z)
    assert.ok(u > 4, `${hall.def.key} only reached u ${u.toFixed(1)}`)
    assert.ok(Math.abs(v) < 1.6, `${hall.def.key} left the doorway at v ${v.toFixed(1)}`)
    walk.yaw += Math.PI
    const outward = play(walk, person, interiors, motion, 12, { forward: 1, right: 0, fast: false }).worst
    const [u2] = hall.toLocal(walk.x, walk.z)
    assert.ok(u2 < -3, `${hall.def.key} did not return to the street, u ${u2.toFixed(1)}`)
    assert.equal(inward, 0, `${hall.def.key} entering left ${inward} outdoor vertices`)
    assert.equal(outward, 0, `${hall.def.key} leaving left ${outward} outdoor vertices`)
  }
})

test('the lift, the office floor and the return to the street keep the drawn body out of the outdoor footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const hall = interiors.get('zhongwen')
  const office = interiors.floors[0]
  const lift = interiors.lifts[0]
  const person = await makePerson()
  const motion = rig()
  const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
  const inward = Math.atan2(hall.uz, hall.ux)
  const [x, z] = hall.toWorld(-8, 0)
  walk.place(motion, x, z, inward)
  person.update({ visitor: walk, dt: 1 / 30 })
  assert.ok(walk.body, 'the body is not drawn on the street')
  const go = { forward: 1, right: 0, fast: false }
  const seen = { street: 0, stopped: 0, stoppedAt: null }
  const watch = (seconds, keys) => {
    const run = play(walk, person, interiors, motion, seconds, keys)
    if (run.street > seen.street) seen.street = run.street
    if (run.stopped > seen.stopped) { seen.stopped = run.stopped; seen.stoppedAt = run.stoppedAt }
  }
  watch(25, go)
  const atDoor = hall.toLocal(walk.x, walk.z)
  assert.ok(atDoor[0] > hall.depth - 1 && atDoor[0] < lift.u0, `stopped at u ${atDoor[0].toFixed(1)}, not at the lift door`)
  watch(2, null)
  assert.ok(lift.open > 0.99, 'the door did not open for someone standing at it')
  watch(3, go)
  assert.ok(lift.inside(...hall.toLocal(walk.x, walk.z)), 'did not enter the car')
  watch(7.5, null)
  assert.equal(walk.level, 3, `left on level ${walk.level}`)
  watch(6, go)
  assert.ok(office.toLocal(walk.x, walk.z)[0] > lift.u1 + 1, 'did not walk out onto the office floor')
  assert.ok(walk.body, 'the body is not drawn on the office floor')
  walk.yaw += Math.PI
  watch(6, go)
  watch(2, null)
  watch(3, go)
  assert.ok(lift.inside(...hall.toLocal(walk.x, walk.z)), 'did not re-enter the car')
  watch(8, null)
  assert.equal(walk.level, 0, `did not return to the hall, level ${walk.level}`)
  watch(25, go)
  const [u2] = hall.toLocal(walk.x, walk.z)
  assert.ok(u2 < -3, `did not reach the street, u ${u2.toFixed(1)}`)
  assert.ok(walk.body, 'the body is not drawn back on the street')
  assert.equal(seen.street, 0, `street portion peaked at ${seen.street} outdoor vertices`)
  assert.equal(seen.stopped, 0, `stopped with ${seen.stopped} outdoor vertices ${JSON.stringify(seen.stoppedAt)}`)
})

test('running into the wall, including a large step, stops outside the footprint', { skip: !ground || !haveModel }, async () => {
  const interiors = new Interiors(ground)
  const moves = [
    { forward: 1, right: 0, fast: true, dt: 1 / 60, frames: 60 },
    { forward: 1, right: 0, fast: true, dt: 0.1, frames: 15 },
  ]
  for (const site of PINS) {
    for (const move of moves) {
      const person = await makePerson()
      const run = approach(person, interiors, site, move)
      const label = `${site.id} dt ${move.dt}`
      assert.equal(run.drawn, move.frames, `${label} body hidden`)
      assert.equal(run.inside, null, `${label} circle entered a building`)
      assert.ok(run.clearance > 0.6 && run.clearance < 0.75, `${label} clearance ${run.clearance}`)
      assert.ok(run.stoppedAt != null && run.walk.speed < 0.001, `${label} still moving`)
      assert.equal(run.stoppedOutdoor, 0, `${label} stopped with ${run.stoppedOutdoor} outdoor vertices`)
      assert.equal(run.maxOutdoor, 0, `${label} peaked at ${run.maxOutdoor} outdoor vertices`)
    }
  }
})

// Vertices more than 5 cm above the feet. The circle is about the body origin, so a
// foot on the ground does not set it. Same cut the outdoor-footprint hypothesis uses.
function horizontalReach (person) {
  person.group.updateMatrixWorld(true)
  const origin = new Vector3()
  person.group.getWorldPosition(origin)
  const target = new Vector3()
  let max = 0
  let above = 0
  for (const mesh of person.meshes) for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, target)
    target.applyMatrix4(mesh.matrixWorld)
    if (target.y - origin.y < 0.05) continue
    above++
    const reach = Math.hypot(target.x - origin.x, target.z - origin.z)
    if (reach > max) max = reach
  }
  if (above === 0) throw new Error('no posed vertex above the feet')
  return max
}

function poseReach (person, name) {
  const action = person.actions[name]
  for (const other of Object.values(person.actions)) other.stop()
  action.reset().setEffectiveWeight(1).play()
  const step = action.getClip().duration / 48
  let max = 0
  for (let i = 0; i < 48; i++) {
    person.mixer.setTime((i + 0.5) * step)
    person.model.updateMatrixWorld(true)
    max = Math.max(max, horizontalReach(person))
  }
  action.stop()
  return max
}

// The hall-side band before this margin, from the product diff. A center with a
// larger gap is outside that band and cannot use the opening.
const OLD_HALL_BAND = 0.6

test('the standing circle is not named for the Interior', () => {
  const src = fs.readFileSync(new URL('../src/engine/walk.js', import.meta.url), 'utf8')
  assert.equal(/\bROOM\b/.test(src), false)
  assert.match(src, /const STAND = 0\.35\b/)
})

test('a body stopped on the hall wall is outside the old door band and still enters', { skip: !ground || !haveModel }, async (t) => {
  const { HALL_SIDE_REACH, SHAFT_WALL, CAR } = await import('../src/roam/interiors.js')
  assert.equal(typeof HALL_SIDE_REACH, 'number', 'the hall-side reach is not a named margin')
  const interiors = new Interiors(ground)
  const hall = interiors.get('zhongwen')
  const lift = interiors.lifts[0]
  const person = await makePerson()
  const motion = rig()
  const walk = new WalkController(ground, { space: interiors, third: true, groundedGait: true })
  const [x, z] = hall.toWorld(hall.depth * 0.5, 0)
  walk.place(motion, x, z, Math.atan2(hall.uz, hall.ux))
  motion._motion = { forward: 1, right: 0, fast: false }
  let stopped = null
  for (let n = 0; n < 600 && stopped == null; n++) {
    walk.update(1 / 60, motion)
    person.update({ visitor: walk, dt: 1 / 60 })
    if (n > 5 && walk.speed < 0.001) stopped = n
  }
  const [u, v] = hall.toLocal(walk.x, walk.z)
  const face = lift.u0 - SHAFT_WALL
  const gap = face - u
  const stoppedOutdoor = outdoorCount(person, interiors).outdoor
  t.diagnostic(`hall stop gap ${gap} m, outdoor vertices ${stoppedOutdoor}`)
  assert.ok(stopped != null && walk.speed < 0.001, 'still moving against the shut door')
  assert.ok(Math.abs(v) < CAR.door / 2 - 0.35, `stopped beside the opening at v ${v}`)
  assert.equal(Math.min(u, gap, hall.width / 2 - Math.abs(v)), gap, 'stopped on a side wall, not the lift wall')
  assert.ok(gap > OLD_HALL_BAND, `gap ${gap} is still inside the old ${OLD_HALL_BAND} m band`)
  assert.ok(u < face - OLD_HALL_BAND, `u ${u} is inside the old band`)
  assert.ok(gap <= HALL_SIDE_REACH, `gap ${gap} is outside the hall-side reach ${HALL_SIDE_REACH}`)
  assert.ok(HALL_SIDE_REACH - gap < 0.1, `reach ${HALL_SIDE_REACH} exceeds the measured stop ${gap} by more than a step`)
  assert.ok(u >= face - HALL_SIDE_REACH, `u ${u} is outside the hall-side opening`)
  assert.equal(stoppedOutdoor, 0, `the stop left ${stoppedOutdoor} outdoor vertices`)
  motion._motion = { forward: 0, right: 0, fast: false }
  for (let n = 0; n < 120; n++) walk.update(1 / 60, motion)
  assert.ok(lift.open > 0.99, 'the door did not open for the stopped body')
  motion._motion = { forward: 1, right: 0, fast: false }
  for (let n = 0; n < 180; n++) walk.update(1 / 60, motion)
  assert.ok(lift.inside(...hall.toLocal(walk.x, walk.z)), 'the opened hall-side door did not let the stopped body in')
})

const UNMEASURED_SURFACES = [
  'office-glass',
  'furniture',
  'hall-front-inner',
  'car-side-walls',
  'door-jamb',
  'other-buildings',
  'bridge',
  'bank',
]

test('the outdoor radius is this run mesh on two pins, not a full-scene pass', { skip: !ground || !haveModel }, async (t) => {
  const { RADIUS, OUTDOOR_RADIUS_SCOPE: scope } = await import('../src/engine/walk.js')
  assert.ok(scope, 'the outdoor radius does not say which surfaces it leaves out')
  assert.equal(scope.fullScene, false)
  assert.deepEqual([...scope.countedPins], ['w184738716', 'w301319400'])
  assert.deepEqual([...scope.unmeasured], UNMEASURED_SURFACES)
  const person = await makePerson()
  const clips = {}
  for (const name of ['Idle', 'Walk', 'Run']) clips[name] = poseReach(person, name)
  const interiors = new Interiors(ground)
  let runningReach = 0
  const held = approach(person, interiors, PINS[0], { forward: 1, right: 0, fast: true, dt: 1 / 60, frames: 90 }, (walk) => {
    if (walk.body?.gait === 'Run') runningReach = Math.max(runningReach, horizontalReach(person))
  })
  const mesh = Math.max(...Object.values(clips), runningReach)
  t.diagnostic(`clips ${JSON.stringify(clips)} running ${runningReach} m, radius ${RADIUS} m`)
  assert.ok(clips.Idle <= .35 && clips.Run > clips.Idle)
  assert.ok(mesh <= RADIUS, `mesh ${mesh} sticks past the outdoor radius ${RADIUS}`)
  assert.equal(RADIUS, person.profile.exteriorRadius)
  assert.equal(person.profile.standingRadius, .35)
  assert.equal(held.inside, null)
  assert.equal(scope.fullScene, false)
})
