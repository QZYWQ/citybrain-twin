// The near sedan from an open-licence glTF (ADR-0026): turned into the street's vehicle geometry, and drawn only up close.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { NEAR_CAR, carNearNow, roofOf, vehicleFromGltf, withParts } from '../src/layers/gltf-vehicle.js'

const url = name => new URL(`../../data/vehicles/${name}/${name}.glb`, import.meta.url)
const file = url('sedan')
const have = fs.existsSync(file)
// Node can't decode images, so textures are taken out of the file's JSON before parsing; the shape is what's tested here.
// (In the browser a textured model takes its colours from the texture: checked by eye, docs/proof/iter4/slice-1.)
const untextured = b => {
  const len = b.readUInt32LE(12)
  const j = JSON.parse(b.subarray(20, 20 + len).toString())
  delete j.textures; delete j.images; delete j.samplers
  for (const m of j.materials ?? []) if (m.pbrMetallicRoughness) delete m.pbrMetallicRoughness.baseColorTexture
  let text = Buffer.from(JSON.stringify(j))
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)])
  const rest = b.subarray(20 + len)
  const head = Buffer.alloc(20)
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + text.length + rest.length, 8)
  head.writeUInt32LE(text.length, 12); head.write('JSON', 16)
  return Buffer.concat([head, text, rest])
}
const parse = async name => {
  const b = untextured(fs.readFileSync(url(name)))
  return new Promise((resolve, reject) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', resolve, reject))
}
const load = async () => vehicleFromGltf((await parse('sedan')).scene, { length: 4.5, width: 1.8 })
// Extent along x and z of everything but the shadow, and the mean x of a part's vertices.
const measure = g => {
  const P = g.attributes.position; const part = g.attributes.aPart
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity; let z1 = 0
  const xs = {}
  for (let i = 0; i < P.count; i++) {
    const p = part.getX(i)
    ;(xs[p] ||= []).push(P.getX(i))
    if (p === 5) continue
    x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i)); y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i)); z1 = Math.max(z1, Math.abs(P.getZ(i)))
  }
  const mean = p => xs[p] ? xs[p].reduce((s, v) => s + v, 0) / xs[p].length : null
  return { length: x1 - x0, width: z1 * 2, mid: (x0 + x1) / 2, low: y0, high: y1, mean, n: p => xs[p]?.length ?? 0 }
}

test('who gets the glTF sedan: 10 m does, 80 m does not, and the edge holds', () => {
  assert.equal(NEAR_CAR, 40)
  assert.equal(carNearNow(10, false), true)
  assert.equal(carNearNow(80, false), false)
  assert.equal(carNearNow(80, true), false)
  assert.equal(carNearNow(42, false), false)
  assert.equal(carNearNow(42, true), true)
})

test('the glTF sedan comes out facing +x, 4.5 m long, wheels on the road, like the street\'s own', { skip: !have }, async () => {
  const g = await load()
  for (const k of ['position', 'normal', 'color', 'aPart']) assert.ok(g.attributes[k], k)
  const P = g.attributes.position; const part = g.attributes.aPart
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let z1 = 0
  const xs = { 1: [], 2: [], 3: [], 5: [] }
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i); const y = P.getY(i); const z = P.getZ(i); const p = part.getX(i)
    if (p !== 5) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); z1 = Math.max(z1, Math.abs(z)) }
    if (xs[p]) xs[p].push(x)
  }
  assert.ok(Math.abs(x1 - x0 - 4.5) < 0.05, `${(x1 - x0).toFixed(2)} m long`)
  assert.ok(Math.abs(x0 + x1) < 0.1, 'centred along its length')
  assert.ok(Math.abs(y0) < 0.02, `lowest at ${y0.toFixed(3)} m`)
  assert.ok(z1 > 0.8 && z1 < 1.1, `${(z1 * 2).toFixed(2)} m wide`)
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length
  assert.ok(xs[2].length && mean(xs[2]) > 1.8, 'headlights at the front, +x')
  assert.ok(xs[3].length && mean(xs[3]) < -1.8, 'tail lights at the back')
  assert.ok(xs[1].length > 0, 'windows are glass')
  assert.ok(xs[5].length > 0, 'a shadow on the road under it')
})

// Buses and trucks: cut to the Far Vehicles' proportions (ADR-0031), then scaled evenly to fit inside the sim's footprint.
for (const [name, L, W] of [['bus', 11.5, 2.5], ['truck', 8.5, 2.4]]) {
  test(`the ${name} fits inside the sim's ${L} x ${W} m, evenly scaled, facing +x, wheels on the road`, { skip: !fs.existsSync(url(name)) }, async () => {
    const g = vehicleFromGltf((await parse(name)).scene, { length: L, width: W, fit: 'inside' })
    const m = measure(g)
    assert.ok(m.length <= L + 0.01 && m.width <= W + 0.01, `${m.length.toFixed(2)} x ${m.width.toFixed(2)} m`)
    assert.ok(Math.abs(m.width - W) < 0.02 || Math.abs(m.length - L) < 0.02, 'touches the footprint on one side')
    assert.ok(Math.abs(m.mid) < 0.05 && Math.abs(m.low) < 0.02, 'centred, on the road')
    assert.ok(m.n(5) > 0, 'a shadow under it')
    if (name === 'truck') assert.ok(m.mean(2) > m.length / 4 && m.mean(3) < 0, 'headlights at the front, brake lights behind')
    if (name === 'bus') assert.ok(m.mean(2) > m.length / 4 && m.mean(3) < -m.length / 4, 'its lamps (ADR-0031) say which way it faces')
  })
}

test('a taxi is the glTF sedan with its roof sign on top', { skip: !have }, async () => {
  const g = await load()
  const roof = roofOf(g)
  assert.ok(roof.top > 1.1 && roof.top < 1.4, `roof at ${roof.top.toFixed(2)} m`)
  assert.ok(Math.abs(roof.x) < 1, `roof's middle at x ${roof.x.toFixed(2)}`)
  const sign = vehicleFromGltf((await parse('sedan')).scene, { length: 4.5 })        // stand-in for a second geometry
  const both = withParts(g, sign)
  assert.equal(both.attributes.position.count, g.attributes.position.count + sign.attributes.position.count)
})
