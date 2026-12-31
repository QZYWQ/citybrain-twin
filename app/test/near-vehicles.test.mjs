// Iteration 5, slice 2: Near Vehicles the size of their Far Vehicles, cut and moved in Blender rather than stretched
// (ADR-0031, docs/stop-line-iter5.md), and the shared bike's round wheels and tubes. Everything is read from real geometry: the
// shipped .glb, the original it was made from, and the simple models the street draws further off.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { roofOf, vehicleFromGltf, withParts } from '../src/layers/gltf-vehicle.js'
import { Kit } from '../src/layers/kit.js'
import { busBoard, farBus, farTruck, NEAR_FIT } from '../src/layers/traffic.js'
import { bikeGeometry } from '../src/layers/street.js'

const SHIPPED = n => new URL(`../../data/vehicles/${n}/${n}.glb`, import.meta.url)
// Model-space reference vertices and cut parameters. See data/SOURCES.md for attribution.
const reference = name => JSON.parse(fs.readFileSync(new URL(`fixtures/${name}.json`, import.meta.url)))
const TOLERANCE = 0.15

// Node can't decode images. The textures come out of the file before parsing, and a textured material is marked afterwards,
// so vehicleFromGltf still sorts it as textured (a map with no image gives no colours, which is all it needs here).
async function parse (file) {
  const b = fs.readFileSync(file)
  const len = b.readUInt32LE(12)
  const j = JSON.parse(b.subarray(20, 20 + len).toString())
  const textured = new Set((j.materials ?? []).filter(m => m.pbrMetallicRoughness?.baseColorTexture).map(m => m.name))
  delete j.textures; delete j.images; delete j.samplers
  for (const m of j.materials ?? []) if (m.pbrMetallicRoughness) delete m.pbrMetallicRoughness.baseColorTexture
  let text = Buffer.from(JSON.stringify(j))
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)])
  const rest = b.subarray(20 + len)
  const head = Buffer.alloc(20)
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + text.length + rest.length, 8)
  head.writeUInt32LE(text.length, 12); head.write('JSON', 16)
  const all = Buffer.concat([head, text, rest])
  const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength), '', resolve, reject))
  gltf.scene.traverse(o => { if (o.isMesh && textured.has(o.material.name)) o.material.map = {} })
  return { scene: gltf.scene, json: j, textured }
}

const near = async name => {
  const { scene } = await parse(SHIPPED(name))
  return vehicleFromGltf(scene, NEAR_FIT[name])
}
const far = { bus: farBus, truck: farTruck }

// Length over everything but the shadow on the road, and height up from the road. Width over the triangles that reach the
// middle third of the length, where mirrors and lamps aren't: the body's width. The ones reaching the upper half alone give the
// wall's, where a low step or tank can't flatter it.
function measure (geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const P = g.attributes.position; const part = g.attributes.aPart
  let x0 = Infinity; let x1 = -Infinity; let y1 = -Infinity
  for (let i = 0; i < P.count; i++) {
    if (part.getX(i) === 5) continue
    x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i)); y1 = Math.max(y1, P.getY(i))
  }
  const L = x1 - x0; const mid = (x0 + x1) / 2
  let body = 0; let wall = 0
  for (let i = 0; i + 2 < P.count; i += 3) {
    if (part.getX(i) === 5) continue
    const xs = [P.getX(i), P.getX(i + 1), P.getX(i + 2)]
    if (Math.max(...xs) < mid - L / 6 || Math.min(...xs) > mid + L / 6) continue
    const z = Math.max(Math.abs(P.getZ(i)), Math.abs(P.getZ(i + 1)), Math.abs(P.getZ(i + 2)))
    body = Math.max(body, z)
    if (Math.max(P.getY(i), P.getY(i + 1), P.getY(i + 2)) > y1 / 2) wall = Math.max(wall, z)
  }
  return { length: L, height: y1, bodyWidth: body * 2, wallWidth: wall * 2 }
}

// Each wheel as it is drawn: vehicleFromGltf writes meshes in traversal order, so a wheel's triangles can be found again by
// counting. Back wheels share a mesh, so those are split left from right.
async function drawnWheels (name) {
  const { scene } = await parse(SHIPPED(name))
  const g = vehicleFromGltf(scene, NEAR_FIT[name])
  const P = g.attributes.position
  const wheels = []
  let at = 0
  scene.traverse(o => {
    if (!o.isMesh) return
    const n = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count)
    if (/wheel/i.test(o.name)) {
      for (const side of [-1, 1]) {
        const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, n: 0 }
        for (let i = at; i < at + n; i++) {
          if (Math.sign(P.getZ(i)) !== side) continue
          b.x0 = Math.min(b.x0, P.getX(i)); b.x1 = Math.max(b.x1, P.getX(i)); b.y0 = Math.min(b.y0, P.getY(i)); b.y1 = Math.max(b.y1, P.getY(i)); b.n++
        }
        if (b.n) wheels.push({ name: o.name, length: b.x1 - b.x0, height: b.y1 - b.y0 })
      }
    }
    at += n
  })
  return wheels
}

// Every vertex of a mesh in world space, as "where it is" strings at a resolution well under the model's smallest feature.
function verticesOf (scene, keep = () => true) {
  scene.updateMatrixWorld(true)
  const out = []
  scene.traverse(o => {
    if (!o.isMesh || !keep(o)) return
    const P = o.geometry.attributes.position; const e = o.matrixWorld.elements
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i); const y = P.getY(i); const z = P.getZ(i)
      out.push([e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]])
    }
  })
  return out
}

// Every vertex of the original has to exist in the shipped file at one of the places the cuts allow it. Nothing is scaled, so
// wheels, arches and windows keep their shape whatever the cuts did around them. Returns the ones that don't, and the count.
function onlyMoved (original, shipped, placesFor, tolerance) {
  const have = new Set()
  for (const v of shipped) {
    // A coordinate may round either way, so a value on a cell boundary is registered on both sides.
    const k = v.map(c => c / tolerance)
    for (const a of [Math.floor(k[0]), Math.ceil(k[0])]) for (const b of [Math.floor(k[1]), Math.ceil(k[1])]) for (const c of [Math.floor(k[2]), Math.ceil(k[2])]) have.add(`${a},${b},${c}`)
  }
  const found = p => have.has(p.map(c => Math.round(c / tolerance)).join())
  const missing = original.filter(v => !placesFor(v).some(found))
  return { checked: original.length, missing }
}

const have = name => fs.existsSync(SHIPPED(name))
for (const name of ['bus', 'truck']) {
  test(`the near ${name} and the far ${name} are the same size, within ${TOLERANCE} m`, { skip: !have(name) }, async () => {
    const n = measure(await near(name)); const f = measure(far[name]())
    const detail = `near ${n.length.toFixed(2)} x ${n.bodyWidth.toFixed(2)} x ${n.height.toFixed(2)}, far ${f.length.toFixed(2)} x ${f.bodyWidth.toFixed(2)} x ${f.height.toFixed(2)}`
    assert.ok(Math.abs(n.length - f.length) <= TOLERANCE, `length: ${detail}`)
    assert.ok(Math.abs(n.bodyWidth - f.bodyWidth) <= TOLERANCE, `body width: ${detail}`)
    assert.ok(Math.abs(n.wallWidth - f.wallWidth) <= TOLERANCE, `wall width: near ${n.wallWidth.toFixed(2)}, far ${f.wallWidth.toFixed(2)}`)
    assert.ok(Math.abs(n.height - f.height) <= TOLERANCE, `height: ${detail}`)
  })

  test(`every wheel of the near ${name} is round, length to height 1 +/- 0.02`, { skip: !have(name) }, async () => {
    const wheels = await drawnWheels(name)
    assert.equal(wheels.length, 4, wheels.map(w => w.name).join())
    for (const w of wheels) assert.ok(Math.abs(w.length / w.height - 1) <= 0.02, `${w.name}: ${w.length.toFixed(3)} x ${w.height.toFixed(3)}`)
  })

  test(`the near ${name}'s body is its own untextured material, so each vehicle's paint reaches it`, { skip: !have(name) }, async () => {
    const { json } = await parse(SHIPPED(name))
    const raw = fs.readFileSync(SHIPPED(name)); const j = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)).toString())
    const body = j.materials.find(m => m.name === 'Body')
    assert.ok(body, `materials: ${json.materials.map(m => m.name).join()}`)
    assert.equal(body.pbrMetallicRoughness?.baseColorTexture, undefined, 'the body has no texture')
    const g = await near(name)
    // Most of what is seen of a vehicle is painted: count area, not vertices.
    const P = g.attributes.position; const part = g.attributes.aPart
    const area = { 0: 0, all: 0 }
    for (let i = 0; i + 2 < P.count; i += 3) {
      if (part.getX(i) === 5) continue
      const ax = P.getX(i + 1) - P.getX(i); const ay = P.getY(i + 1) - P.getY(i); const az = P.getZ(i + 1) - P.getZ(i)
      const bx = P.getX(i + 2) - P.getX(i); const by = P.getY(i + 2) - P.getY(i); const bz = P.getZ(i + 2) - P.getZ(i)
      const a = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2
      area.all += a
      if (part.getX(i) === 0) area[0] += a
    }
    assert.ok(area[0] / area.all > 0.5, `body is ${(area[0] / area.all * 100).toFixed(0)}% of the surface`)
  })

  test(`the near ${name} has headlights at the front and tail lights at the back, and glass`, { skip: !have(name) }, async () => {
    const g = await near(name)
    const P = g.attributes.position; const part = g.attributes.aPart
    const xs = { 1: [], 2: [], 3: [] }
    for (let i = 0; i < P.count; i++) if (xs[part.getX(i)]) xs[part.getX(i)].push(P.getX(i))
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length
    assert.ok(xs[1].length > 0, 'glass')
    assert.ok(xs[2].length > 0 && mean(xs[2]) > 2, `headlights at x ${mean(xs[2])}`)
    assert.ok(xs[3].length > 0 && mean(xs[3]) < -2, `tail lights at x ${mean(xs[3])}`)
  })
}

// Where the cuts put a vertex of the original, in its own coordinates (nose at +z). The numbers are the script's, from cuts.json.
const CUT = {
  bus: (v, c) => [v[0], v[1] > c.cutY ? v[1] + c.raised : v[1], v[2] < c.slab[0] ? v[2] - c.added : v[2]],
  truck: (v, c) => [v[0], v[1] > c.cutY ? v[1] + c.raised : v[1], v[2] < c.cutZ ? v[2] - c.added : v[2]],
}

for (const name of ['bus', 'truck']) {
  test(`every vertex of the original ${name} is only moved, never scaled`, async () => {
    const { cuts: c, vertices: original } = reference(name)
    const shipped = verticesOf((await parse(SHIPPED(name))).scene)
    // Mirrors (bus), and fuel tanks with their straps (truck), were moved in whole. Inside those boxes a vertex may be either.
    const inBox = (v, b) => { const s = v[0] * b.side; return s >= b.from[0] && s <= b.to[0] && v[1] >= b.from[1] && v[1] <= b.to[1] && v[2] >= b.from[2] && v[2] <= b.to[2] }
    const placesFor = v => {
      const clamp = p => (c.clampX && Math.abs(p[0]) > c.clampX ? [Math.sign(p[0]) * c.clampX, p[1], p[2]] : p)
      const out = [CUT[name](clamp(v), c)]
      for (const b of c.movedAcross) if (inBox(v, b)) out.push(CUT[name]([v[0] - b.side * b.by, v[1], v[2]], c))
      return out
    }
    const r = onlyMoved(original, shipped, placesFor, name === 'bus' ? 0.02 : 0.002)
    assert.ok(r.checked > 500, `${r.checked} vertices checked`)
    assert.equal(r.missing.length, 0, `${r.missing.length} of ${r.checked} not found, e.g. ${JSON.stringify(r.missing.slice(0, 3))}`)
  })
}

test('the bus windows are copied whole: the original panes plus two more of the same width, none stretched', { skip: !have('bus') }, async () => {
  const { scene } = await parse(SHIPPED('bus'))
  scene.updateMatrixWorld(true)
  // Side glass on one side, behind the front door. A pane is two triangles over the same stretch of the bus; smaller ones are its
  // rounded corners.
  const spans = new Map()
  scene.traverse(o => {
    if (!o.isMesh || o.material.name !== 'Window') return
    const P = o.geometry.attributes.position; const I = o.geometry.index
    for (let t = 0; t < I.count; t += 3) {
      const zs = [I.getX(t), I.getX(t + 1), I.getX(t + 2)].map(i => P.getZ(i))
      const xs = [I.getX(t), I.getX(t + 1), I.getX(t + 2)].map(i => P.getX(i))
      const a = Math.min(...zs); const b = Math.max(...zs)
      if (Math.min(...xs) > 15 && b < 32.6 && b - a > 8) spans.set(a.toFixed(2), b - a)
    }
  })
  const widths = [...spans].sort((p, q) => p[0] - q[0]).map(e => e[1])
  // From the original file, tail to front: three panes, the one that was copied, and the last before the door.
  const expected = [22.23, 21.42, 12.22, 23.32, 23.32, 23.32, 23.38]
  assert.equal(widths.length, expected.length, widths.map(w => w.toFixed(2)).join())
  widths.forEach((w, i) => assert.ok(Math.abs(w - expected[i]) < 0.06, `pane ${i}: ${w.toFixed(2)} wide, the original's is ${expected[i]}`))
})

test('the two copied window bays are exact copies of the bay they came from', async () => {
  const { cuts: c } = reference('bus')
  const all = verticesOf((await parse(SHIPPED('bus'))).scene)
  const [z0, z1] = c.slab
  // Strictly inside each bay: its two end rings have different vertices, where the cuts met different outlines.
  const bay = all.filter(v => v[2] > z0 + 0.05 && v[2] < z1 - 0.05)
  assert.ok(bay.length > 50, `${bay.length} vertices in the bay`)
  for (const k of [1, 2]) {
    const copy = all.filter(v => v[2] > z0 + 0.05 - c.module * k && v[2] < z1 - 0.05 - c.module * k)
    assert.ok(copy.length >= bay.length * 0.9, `copy ${k}: ${copy.length} vertices against the bay's ${bay.length}`)
    const r = onlyMoved(copy, bay, v => [[v[0], v[1], v[2] + c.module * k]], 0.02)
    assert.equal(r.missing.length, 0, `copy ${k}: ${r.missing.length} of ${r.checked} not in the bay, e.g. ${JSON.stringify(r.missing.slice(0, 3))}`)
  }
})

// Where a ray coming in from the front, along -x, first meets the bus's own body or glass. Independent of the route board's code.
function surfaceX (geometry, y, z, parts = [0, 1]) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const P = g.attributes.position; const part = g.attributes.aPart
  let best = -Infinity
  for (let i = 0; i + 2 < P.count; i += 3) {
    if (!parts.includes(part.getX(i))) continue
    const [ay, az, by, bz, cy, cz] = [P.getY(i), P.getZ(i), P.getY(i + 1), P.getZ(i + 1), P.getY(i + 2), P.getZ(i + 2)]
    const d = (by - ay) * (cz - az) - (bz - az) * (cy - ay)
    if (Math.abs(d) < 1e-9) continue
    const u = ((y - ay) * (cz - az) - (z - az) * (cy - ay)) / d
    const v = ((by - ay) * (z - az) - (bz - az) * (y - ay)) / d
    if (u < 0 || v < 0 || u + v > 1) continue
    best = Math.max(best, P.getX(i) + u * (P.getX(i + 1) - P.getX(i)) + v * (P.getX(i + 2) - P.getX(i)))
  }
  return best
}

test('the route board lies on the near bus\'s brow: as tall as the far one\'s, on the surface, nowhere buried or floating', { skip: !have('bus') }, async () => {
  const g = await near('bus')
  const board = busBoard(g)
  const both = withParts(g, board)
  assert.equal(both.attributes.position.count, g.attributes.position.count + board.toNonIndexed().attributes.position.count)
  const P = board.attributes.position; const part = board.attributes.aPart
  const points = []
  for (let i = 0; i < P.count; i++) { assert.equal(part.getX(i), 2, 'lit like a headlight'); points.push([P.getX(i), P.getY(i), P.getZ(i)]) }
  const low = points.reduce((a, b) => (b[1] < a[1] ? b : a)); const high = points.reduce((a, b) => (b[1] > a[1] ? b : a))
  assert.ok(Math.abs(high[1] - low[1] - 0.3) < 0.01, `${(high[1] - low[1]).toFixed(3)} m tall, the far board's is 0.3`)
  for (let t = 0.02; t < 1; t += 0.06) {
    const y = low[1] + (high[1] - low[1]) * t
    for (const z of [-0.7, 0, 0.7]) {
      const x = surfaceX(board, y, z, [2])
      const surface = surfaceX(g, y, z)
      assert.ok(surface > 0, `a surface at y ${y.toFixed(2)}, z ${z}`)
      assert.ok(x >= surface - 0.004, `buried at y ${y.toFixed(2)}, z ${z}: board ${x.toFixed(3)}, bus ${surface.toFixed(3)}`)
      assert.ok(x <= surface + 0.06, `floating at y ${y.toFixed(2)}, z ${z}: board ${x.toFixed(3)}, bus ${surface.toFixed(3)}`)
    }
  }
  const m = measure(g)
  assert.ok(high[1] <= m.height, `top of the board ${high[1].toFixed(2)}, the bus ${m.height.toFixed(2)}`)
  assert.ok(roofOf(g).top > 2.8, 'the roof is up where the Far Vehicle has it')
})

test('Kit.ring is a true circle across its width and height, open in the middle', () => {
  const k = new Kit()
  k.ring(1, 2, 0.31, 0.25, 0.02, 16, [0, 0, 0])
  const g = k.build(); const P = g.attributes.position
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity; let nearest = Infinity
  for (let i = 0; i < P.count; i++) {
    x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i)); y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i))
    nearest = Math.min(nearest, Math.hypot(P.getX(i) - 1, P.getY(i) - 2))
  }
  assert.ok(Math.abs((x1 - x0) / (y1 - y0) - 1) < 1e-6, `${x1 - x0} by ${y1 - y0}`)
  assert.ok(Math.abs(x1 - x0 - 0.62) < 1e-6)
  assert.ok(Math.abs(nearest - 0.25) < 1e-6, `open to ${nearest}`)
})

test('Kit.tube runs from one point to the other, round, and faces outwards', () => {
  const k = new Kit()
  k.tube([0, 0, 0], [1, 0, 0], 0.02, 8, [1, 1, 1])
  const g = k.build(); const P = g.attributes.position; const N = g.attributes.normal
  let x0 = Infinity; let x1 = -Infinity
  for (let i = 0; i < P.count; i++) {
    x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i))
    const r = Math.hypot(P.getY(i), P.getZ(i))
    if (r < 1e-6) continue                                  // an end's centre
    assert.ok(Math.abs(r - 0.02) < 1e-6, `radius ${r}`)
    const out = (P.getY(i) * N.getY(i) + P.getZ(i) * N.getZ(i)) / r
    assert.ok(out > 0.99 || Math.abs(N.getX(i)) > 0.99, 'normals point out of the tube or along it at the ends')
  }
  assert.ok(Math.abs(x0) < 1e-6 && Math.abs(x1 - 1) < 1e-6, `${x0} to ${x1}`)
})

test('the shared bike has round open wheels, round tubes, and stays within its triangle budget', () => {
  const g = bikeGeometry()
  const P = g.attributes.position; const extra = g.attributes.aExtra; const N = g.attributes.normal; const I = g.index
  assert.ok(I.count / 3 <= 650, `${I.count / 3} triangles`)
  for (const wheel of [1, 2]) {
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity; let n = 0
    for (let i = 0; i < P.count; i++) {
      if (extra.getX(i) !== wheel) continue
      n++; x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i)); y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i))
    }
    assert.ok(n > 0, `wheel ${wheel} is marked`)
    assert.ok(Math.abs((x1 - x0) / (y1 - y0) - 1) <= 0.02, `wheel ${wheel}: ${(x1 - x0).toFixed(3)} x ${(y1 - y0).toFixed(3)}`)
    assert.ok(y0 >= -0.001 && y0 < 0.03, `wheel ${wheel} stands on the ground, lowest at ${y0.toFixed(3)}`)
    // Open: look straight through the wheel at points halfway out, and most of them should meet nothing.
    const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2
    let covered = 0; const samples = 72
    for (let s = 0; s < samples; s++) {
      const a = s / samples * Math.PI * 2; const px = cx + Math.cos(a) * 0.15; const py = cy + Math.sin(a) * 0.15
      for (let t = 0; t < I.count; t += 3) {
        const [i0, i1, i2] = [I.getX(t), I.getX(t + 1), I.getX(t + 2)]
        if (extra.getX(i0) !== wheel) continue
        const d = (P.getX(i1) - P.getX(i0)) * (P.getY(i2) - P.getY(i0)) - (P.getY(i1) - P.getY(i0)) * (P.getX(i2) - P.getX(i0))
        if (Math.abs(d) < 1e-12) continue
        const u = ((px - P.getX(i0)) * (P.getY(i2) - P.getY(i0)) - (py - P.getY(i0)) * (P.getX(i2) - P.getX(i0))) / d
        const v = ((P.getX(i1) - P.getX(i0)) * (py - P.getY(i0)) - (P.getY(i1) - P.getY(i0)) * (px - P.getX(i0))) / d
        if (u >= 0 && v >= 0 && u + v <= 1) { covered++; break }
      }
    }
    assert.ok(covered / samples < 0.3, `wheel ${wheel}: ${covered} of ${samples} sight lines blocked`)
  }
  // Each frame member by where it is: a square bar's normals all lie along an axis, a round tube's mostly don't.
  // (Tubes only have vertices at their two ends, so each member is found by one of its free ends.)
  const members = {
    'top tube': (x, y, z) => Math.abs(x) > 0.47 && Math.abs(y - 0.58) < 0.03 && Math.abs(z) < 0.03,
    'seat post': (x, y, z) => Math.abs(x + 0.2) < 0.03 && y > 0.89 && y < 0.92 && Math.abs(z) < 0.03,
    stem: (x, y, z) => Math.abs(x - 0.42) < 0.03 && y > 1.0 && Math.abs(z) < 0.03,
    handlebar: (x, y, z) => Math.abs(x - 0.42) < 0.03 && Math.abs(y - 1.06) < 0.03 && Math.abs(z) > 0.2,
  }
  for (const [name, inside] of Object.entries(members)) {
    let n = 0; let oblique = 0
    for (let i = 0; i < P.count; i++) {
      if (!inside(P.getX(i), P.getY(i), P.getZ(i))) continue
      n++
      if ([N.getX(i), N.getY(i), N.getZ(i)].filter(c => Math.abs(c) > 0.1).length > 1) oblique++
    }
    assert.ok(n > 0, `${name} found`)
    assert.ok(oblique > 0, `${name}: ${oblique} of ${n} normals are oblique; a box has none`)
  }
})
