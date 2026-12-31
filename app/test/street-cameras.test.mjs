// Street Cameras (ADR-0032, CONTEXT.md): where they stand, what their pictures can see, and the rules round them.
// Run with: node --test app/test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { haveGround, loadGround } from './ground-data.mjs'
import { STREET_CAMERAS, CameraWallSchedule, StreetCameras, captionsOf, lensOf, pictureLive, poleAt, poleGeometry, vantageOf } from '../src/layers/street-cameras.js'
import { nearestEye } from '../src/engine/eyes.js'
import { carNearNow } from '../src/layers/gltf-vehicle.js'
import { bakedNow } from '../src/layers/vat-person.js'

const data = p => new URL(`../../data/${p}`, import.meta.url)
const have = haveGround && ['traffic/net.json', 'traffic/net.bin', 'veg/trees.bin'].every(p => fs.existsSync(data(p)))

// The world a pole stands in, read straight from the data: buildings and land (the Ground), car lanes (the traffic graph's
// links, as wide as their lanes either side of the lanes' middle), and tree crowns (ellipsoids, as layers/trees.js draws them).
function world () {
  const ground = loadGround()
  const net = JSON.parse(fs.readFileSync(data('traffic/net.json')))
  const nb = fs.readFileSync(data('traffic/net.bin')); const P = new Float32Array(nb.buffer, nb.byteOffset, nb.length / 4)
  const tb = fs.readFileSync(data('veg/trees.bin')); const T = new Float32Array(tb.buffer, tb.byteOffset, tb.length / 4)
  const lanes = []
  for (const l of net.links) for (let i = 1; i < l.n; i++) {
    const a = (l.a + i - 1) * 3; const b = (l.a + i) * 3
    lanes.push({ ax: P[a], az: P[a + 2], bx: P[b], bz: P[b + 2], mid: l.off + (l.lanes - 1) * l.lw / 2, half: l.lanes * l.lw / 2 })
  }
  const crowns = []
  for (let i = 0; i < T.length; i += 6) crowns.push({ x: T[i], z: T[i + 2], cy: T[i + 1] + 0.66 * T[i + 3], ry: 0.34 * T[i + 3], r: T[i + 4] })
  // Lateral distance from a lane's middle, positive to the right of travel (sim/junction.js lateral()).
  const fromLane = (s, x, z) => {
    const ex = s.bx - s.ax; const ez = s.bz - s.az; const L = Math.hypot(ex, ez) || 1
    const t = ((x - s.ax) * ex + (z - s.az) * ez) / (L * L)
    if (t < 0 || t > 1) return Infinity
    return Math.abs(((x - s.ax) * -ez + (z - s.az) * ex) / L - s.mid)
  }
  const near = (list, x, z, r) => list.filter(o => Math.abs((o.x ?? (o.ax + o.bx) / 2) - x) < r && Math.abs((o.z ?? (o.az + o.bz) / 2) - z) < r)
  return {
    ground,
    laneClearance: (x, z) => Math.min(...near(lanes, x, z, 120).map(s => fromLane(s, x, z) - s.half)),
    inCrown: (x, y, z) => near(crowns, x, z, 20).some(c => ((x - c.x) ** 2 + (z - c.z) ** 2) / (c.r * c.r) + (y - c.cy) ** 2 / (c.ry * c.ry) < 1),
    inBuilding: (x, y, z) => { const id = ground.buildingAt(x, z); return id != null && y < ground.roof(id) },
  }
}

// 9 × 5 unit directions spread across a 16:9 picture looking from lens at aim.
function sightLines (lens, aim, vfov) {
  const f = aim.map((v, i) => v - lens[i]); const fl = Math.hypot(...f); f.forEach((v, i) => { f[i] = v / fl })
  const r = [-f[2], 0, f[0]]; const rl = Math.hypot(...r); r.forEach((v, i) => { r[i] = v / rl })
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
  const ty = Math.tan(vfov / 2 * Math.PI / 180); const tx = ty * 16 / 9
  const out = []
  for (let j = 0; j < 5; j++) for (let i = 0; i < 9; i++) {
    const sx = (i / 8 * 2 - 1) * tx * 0.95; const sy = (j / 4 * 2 - 1) * ty * 0.95
    const d = [0, 1, 2].map(k => f[k] + r[k] * sx + u[k] * sy); const dl = Math.hypot(...d)
    out.push(d.map(v => v / dl))
  }
  return out
}

// How many of those sight lines meet a crown or a building within `reach` metres.
function blockedWithin (w, lens, aim, vfov, reach) {
  let blocked = 0
  for (const d of sightLines(lens, aim, vfov)) {
    for (let s = 0.5; s <= reach; s += 0.5) {
      const p = d.map((v, k) => lens[k] + v * s)
      if (p[1] < w.ground.heightAt(p[0], p[2])) break
      if (w.inCrown(...p) || w.inBuilding(...p)) { blocked++; break }
    }
  }
  return blocked
}

// Möller–Trumbore: whether a ray from o along d meets any triangle of an indexed geometry.
function rayHits (geo, o, d) {
  const p = geo.attributes.position.array; const ix = geo.index.array
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const v = i => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
  for (let t = 0; t < ix.length; t += 3) {
    const a = v(ix[t]); const e1 = sub(v(ix[t + 1]), a); const e2 = sub(v(ix[t + 2]), a)
    const h = cross(d, e2); const det = dot(e1, h)
    if (Math.abs(det) < 1e-9) continue
    const s = sub(o, a); const uu = dot(s, h) / det
    if (uu < 0 || uu > 1) continue
    const q = cross(s, e1); const vv = dot(d, q) / det
    if (vv < 0 || uu + vv > 1) continue
    if (dot(e2, q) / det > 1e-4) return true
  }
  return false
}

const flat = () => 4                          // a ground 4 m up everywhere, for the geometry alone

test('all four Street Cameras have a unique identity and distinct public locations', () => {
  assert.deepEqual(STREET_CAMERAS.map(c => c.id), ['SC-01', 'SC-02', 'SC-03', 'SC-04'])
  assert.equal(new Set(STREET_CAMERAS.map(c => c.place)).size, 4)
  assert.equal(new Set(STREET_CAMERAS.map(c => c.id)).size, STREET_CAMERAS.length)
})

test('each pole stands on open ground: off the road, clear of buildings, its lens out of the trees and its view open close in', { skip: !have }, () => {
  const w = world()
  for (const c of STREET_CAMERAS) {
    const [x, z] = c.pole
    const g = w.ground.heightAt(x, z)
    assert.ok(w.ground.walkable(x, z), `${c.id} on walkable land`)
    assert.equal(w.ground.near(x, z, 2).length, 0, `${c.id} 2 m from any building`)
    assert.ok(w.laneClearance(x, z) >= 1, `${c.id} ${w.laneClearance(x, z).toFixed(2)} m from the nearest car lane`)
    assert.ok(!w.inCrown(x, g + c.lensH, z), `${c.id} lens inside a tree crown`)
    const aim = [c.aim[0], w.ground.heightAt(c.aim[0], c.aim[2]) + c.aim[1], c.aim[2]]
    const blocked = blockedWithin(w, [x, g + c.lensH, z], aim, c.vfov, 20)
    // The top row of the picture may be leaves (9 of 45); more than that and the picture is a hedge.
    assert.ok(blocked <= 9, `${c.id}: ${blocked} of 45 sight lines blocked within 20 m`)
  }
})

test('the poles are one small mesh, each from the ground to above its lens, and no lens sees its own pole', () => {
  const geo = poleGeometry(STREET_CAMERAS, flat)
  const tris = geo.index.count / 3
  assert.ok(tris <= 200 * STREET_CAMERAS.length, `${tris} triangles`)
  const p = geo.attributes.position.array
  for (const c of STREET_CAMERAS) {
    const lens = lensOf(c, flat)
    let low = Infinity; let high = -Infinity
    for (let i = 0; i < p.length; i += 3) {
      if (Math.hypot(p[i] - c.pole[0], p[i + 2] - c.pole[1]) > 1.5) continue
      low = Math.min(low, p[i + 1]); high = Math.max(high, p[i + 1])
    }
    assert.ok(Math.abs(low - flat()) < 0.01, `${c.id} pole foot at ${low}`)
    assert.ok(high > lens.position[1] + 0.05, `${c.id} pole top ${high} over the lens ${lens.position[1]}`)
    assert.ok(Math.hypot(lens.position[0] - c.pole[0], lens.position[2] - c.pole[1]) < 1.5, `${c.id} lens on its arm`)
    const aim = [c.aim[0], flat() + c.aim[1], c.aim[2]]
    for (const d of sightLines(lens.position, aim, c.vfov)) assert.ok(!rayHits(geo, lens.position, d), `${c.id} sees its own pole`)
  }
})

// The traffic simulation keeps its people within 420 m of where the view looks, and only while the camera is below 900 m
// (layers/traffic.js); a picture of the street from further away would be an empty street.
test('a picture runs only while the view is near enough for the street to have its people', () => {
  const c = STREET_CAMERAS[0]
  const at = (dx, y = 60) => ({ focus: { x: c.pole[0] + dx, z: c.pole[1] }, camera: { y } })
  assert.equal(pictureLive(c, at(0)), true)
  assert.equal(pictureLive(c, at(250)), true)
  assert.equal(pictureLive(c, at(350)), false)
  assert.equal(pictureLive(c, at(0, 1000)), false)
})

test('going to a Street Camera puts the view just behind and above it, looking where it looks, with the picture running', () => {
  for (const c of STREET_CAMERAS) {
    const { position: p, target: q } = vantageOf(c, flat)
    const lens = lensOf(c, flat).position
    const toLens = [lens[0] - p[0], lens[2] - p[2]]; const look = [q[0] - p[0], q[2] - p[2]]
    assert.ok(toLens[0] * look[0] + toLens[1] * look[1] > 0, `${c.id}: the pole is in front`)
    assert.ok(Math.hypot(...toLens) < 30 && p[1] > lens[1], `${c.id}: close behind and above`)
    assert.equal(pictureLive(c, { focus: { x: q[0], z: q[2] }, camera: { y: p[1] } }), true)
  }
})

// Found in the first browser smoke: 14 m back and 6 m up put the view inside a tree crown at both poles, so the screen was leaves.
test('where 前往 puts the view is out of the trees, with nothing between it and the lens, the pole\'s foot or what the lens looks at', { skip: !have }, () => {
  const w = world()
  const hAt = (x, z) => w.ground.heightAt(x, z)
  const inTheWay = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    for (let s = 0.3; s < L - 0.5; s += 0.5) {
      const p = a.map((v, k) => v + (b[k] - v) * (s / L))
      if (p[1] < hAt(p[0], p[2]) || w.inCrown(...p) || w.inBuilding(...p)) return p.map(v => +v.toFixed(1))
    }
    return null
  }
  for (const c of STREET_CAMERAS) {
    const { position: p, target: q } = vantageOf(c, hAt)
    const lens = lensOf(c, hAt).position
    assert.ok(!w.inCrown(...p) && !w.inBuilding(...p), `${c.id}: the view stands inside a crown or a building`)
    assert.equal(inTheWay(p, lens), null, `${c.id}: something between the view and the lens`)
    assert.equal(inTheWay(p, [c.pole[0], hAt(c.pole[0], c.pole[1]) + 0.5, c.pole[1]]), null, `${c.id}: something between the view and the pole's foot`)
    assert.equal(inTheWay(p, q), null, `${c.id}: something between the view and what the lens looks at`)
  }
})

// Near and far (CONTEXT.md, Near Vehicle) are decided from the nearest eye drawing the scene: the visitor's camera, and a Street
// Camera's lens while its picture runs. A car 30 m from the lens and 200 m from the visitor is near in the picture.
test('a car or a person close to a running Street Camera is drawn close up, however far the visitor is', () => {
  const visitor = { x: 0, y: 50, z: 0 }; const lens = { x: 200, y: 5, z: 0 }
  const car = { x: 230, y: 1, z: 0 }; const person = { x: 212, y: 1, z: 0 }
  assert.equal(carNearNow(nearestEye(car.x, car.y, car.z, [visitor]), false), false)
  assert.equal(carNearNow(nearestEye(car.x, car.y, car.z, [visitor, lens]), false), true)
  assert.equal(bakedNow(nearestEye(person.x, person.y, person.z, [visitor, lens]), false), true)
  assert.equal(nearestEye(3, 4, 0, [{ x: 0, y: 0, z: 0 }]), 5)
})

test('a pointer on a pole, or on its arm, picks that Street Camera; beside it or behind the view, nothing', () => {
  // Looking north from 30 m south of SC-01's pole, 10 px a metre, the pole's foot 400 px down the screen.
  const c = STREET_CAMERAS[0]; const [px, pz] = c.pole
  const eye = { x: px, y: 2, z: pz + 30 }
  const project = (x, y, z) => (z > eye.z ? null : { x: 640 + (x - px) * 10, y: 400 - (y - flat()) * 10 })
  const hit = poleAt(640 + 1, 400 - 25, [c], project, eye, flat)
  assert.equal(hit?.camera.id, 'SC-01')
  assert.ok(Math.abs(hit.distance - 30) < 3, `${hit.distance}`)
  const lens = lensOf(c, flat).position
  assert.equal(poleAt(640 + (lens[0] - px) * 10, 400 - (lens[1] + 0.3 - flat()) * 10, [c], project, eye, flat)?.camera.id, 'SC-01')
  assert.equal(poleAt(640 + 25, 400 - 25, [c], project, eye, flat), null)
  assert.equal(poleAt(640, 400 - 25, [c], () => null, eye, flat), null)
})

// Burned into the picture's own pixels, so a screenshot of it carries them (stop-line slice 3).
test('every picture says 模拟 and that it is not real footage, with its camera and the demo time; a paused one says so', () => {
  const c = STREET_CAMERAS[0]
  const live = captionsOf(c, 16.33, true)
  assert.equal(live.tag, '模拟')
  assert.match(live.note, /非实拍/)
  assert.equal(live.title, 'SC-01 路口监控')
  assert.equal(live.time, '演示 16:20')
  assert.equal(live.paused, null)
  assert.match(captionsOf(c, 21, false).paused, /暂停/)
  assert.equal(captionsOf(c, 21, false).tag, '模拟')
})


test('the wall primes four distinct images, then refreshes one channel at a time', () => {
  const schedule = new CameraWallSchedule(4)
  assert.equal(schedule.next(0, false), null)
  assert.deepEqual([0, .016, .032, .048].map(time => schedule.next(time, true)), [0, 1, 2, 3])
  assert.ok(schedule.ready)
  assert.equal(schedule.next(.1, true), null)
  assert.equal(schedule.next(.26, true), 0)
  assert.equal(schedule.next(.47, true), 1)
  assert.equal(schedule.next(.7, false), null)
  schedule.reset()
  assert.equal(schedule.ready, false)
  assert.equal(schedule.next(.71, true), 0)
})

test('dialog and office share feeds and release render targets once the last consumer leaves', () => {
  const cameras = new StreetCameras({})
  let disposed = 0
  cameras.feeds = cameras.list.map(() => ({ hdr: { dispose () { disposed++ } } }))
  cameras.setWall('office', true)
  const epoch = cameras.wallEpoch
  cameras.setWall('dialog', true)
  assert.equal(cameras.wallEpoch, epoch)
  assert.equal(cameras.wallReady, false)
  for (const feed of cameras.feeds) feed.epoch = epoch
  assert.equal(cameras.wallReady, true)
  cameras.setWall('dialog', false)
  assert.equal(cameras.wallActive, true)
  assert.equal(disposed, 0)
  cameras.setWall('office', false)
  assert.equal(cameras.wallActive, false)
  assert.equal(cameras.wallReady, false)
  assert.equal(disposed, 4)
})
