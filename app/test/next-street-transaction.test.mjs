import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { layoutLink, loadNextStreetPrototype, sampleLink } from '../src/layers/next-street-prototype.js'

const net = JSON.parse(await readFile(new URL('../../data/traffic/net.json', import.meta.url)))
const bin = await readFile(new URL('../../data/traffic/net.bin', import.meta.url))
const points = new Float32Array(bin.buffer, bin.byteOffset, bin.byteLength / 4)
const link = net.links[sampleLink(net)]
const route = Array.from({ length: link.n }, (_, i) => {
  const [x, y, z] = points.subarray((link.a + i) * 3, (link.a + i) * 3 + 3)
  return { x, y, z }
})
const { x, z } = layoutLink(route).find(row => row.lateral > 8 && row.lateral < 12 && row.station > 40)

function fixture(t) {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'data/traffic/net.json') return { ok: true, json: async () => net }
    assert.equal(url, 'data/traffic/net.bin')
    return { ok: true, arrayBuffer: async () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) }
  })
  const lines = new BufferGeometry()
  lines.setAttribute('position', new Float32BufferAttribute([x, 0, z, x + 0.01, 0, z, x, 0, z + 0.01], 3))
  lines.setIndex([0, 1, 2])
  const engine = { scene: new Group(), ground: { heightAt: () => 0, buildingAt: () => null } }
  return { engine, lines, layers: { street: { lines: { geometry: lines } } } }
}

test('a rejected street asset keeps the base scene intact and can be retried', async t => {
  const { engine, lines, layers } = fixture(t)
  const excluded = new Set()
  layers.water = { excludeFromReflection (group) {
    excluded.add(group)
    return () => excluded.delete(group)
  } }
  let requests = 0
  const scene = new Group()
  scene.add(new Mesh(new BoxGeometry(4, 0.1, 1), new MeshStandardMaterial()))
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => {
    if (++requests === 1) throw Error('controlled missing GLB')
    return { scene }
  })
  const originalIndex = lines.index
  await assert.rejects(loadNextStreetPrototype(engine, layers), /controlled missing GLB/)
  assert.equal(lines.index, originalIndex)
  assert.equal(engine.ground.sampleStreet, undefined)
  assert.equal(engine.scene.children.length, 0)

  const first = loadNextStreetPrototype(engine, layers)
  const second = loadNextStreetPrototype(engine, layers)
  const [street, shared] = await Promise.all([first, second])
  assert.equal(street, shared)
  assert.equal(street.enabled, true)
  assert.equal(street.designApproved, false)
  assert.equal(engine.scene.children.length, 1)
  assert.equal(lines.index.count, 0)
  assert.ok(engine.ground.sampleStreet)
  assert.deepEqual([...excluded], [street.group])
  street.dispose()
  assert.equal(excluded.size, 0)
  assert.equal(engine.scene.children.length, 0)
  assert.equal(engine.ground.sampleStreet, undefined)
  assert.equal(lines.index, originalIndex)
})


test('the walking band releases a step beyond either endpoint and can be entered again', async t => {
  const { engine, layers } = fixture(t)
  const street = await loadNextStreetPrototype(engine, layers)
  const band = engine.ground.sampleStreet
  for (const [station, direction] of [[0, -1], [street.polylineM, 1]]) {
    const end = band.pose(station)
    const before = band.pose(station - direction * 0.2)
    const outside = { x: end.x + end.tx * direction * 0.2, z: end.z + end.tz * direction * 0.2 }
    assert.equal(band.contains(before.x, before.z), true)
    assert.equal(band.contains(outside.x, outside.z), false)
    assert.equal(band.step(before.x, before.z, outside.x, outside.z), null)
    assert.equal(band.step(outside.x, outside.z, before.x, before.z), null)
    assert.ok(band.step(before.x, before.z, before.x, before.z))
  }
  street.dispose()
})

test('continuous frame-size steps reach the other side of the sample walking bend', async t => {
  const { engine, layers } = fixture(t)
  const street = await loadNextStreetPrototype(engine, layers)
  const band = engine.ground.sampleStreet
  const start = band.pose(63)
  let { x, z } = start
  for (let step = 0; step < 500; step++) {
    const next = band.step(x, z, x + start.tx * 0.012, z + start.tz * 0.012)
    assert.ok(next)
    x = next.x
    z = next.z
  }
  const end = band.project(x, z)
  assert.ok(end.station > 67, `the walker stopped at ${end.station.toFixed(2)} m`)
  assert.ok(end.lateral >= 10.29 && end.lateral <= 11.31)
  street.dispose()
})

test('the synthetic block preserves a 1.8 m walking band and its reversible handoffs', async t => {
  const { engine, layers } = fixture(t)
  Object.assign(engine.ground, { near: () => [], walkable: () => true })
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { search: '?visualSample=1' } })
  t.after(() => {
    if (previousLocation) Object.defineProperty(globalThis, 'location', previousLocation)
    else delete globalThis.location
  })
  const { setBuildingRefs } = await import('../src/roam/building-refs.js')
  setBuildingRefs(JSON.parse(await readFile(new URL('../../data/ground/refs.json', import.meta.url))).refs)
  const { COMMERCE } = await import('../src/layers/street-commerce.js')
  const scene = new Group()
  scene.add(new Mesh(new BoxGeometry(.36, .1, .2), new MeshStandardMaterial()))
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => ({ scene }))

  const street = await loadNextStreetPrototype(engine, layers)
  const band = engine.ground.sampleStreet
  assert.equal(street.commercial?.provenance, 'synthetic')
  assert.equal(street.commercial?.flowerFall, true)
  assert.equal(street.designApproved, false)
  const sets = [COMMERCE.clearInner + .03, COMMERCE.clearOuter - .03]
  for (const station of [105, 122, 141, 165, 185]) {
    const p = band.pose(station)
    for (const lateral of sets) {
      const x = p.x + p.lx * (lateral - p.lateral)
      const z = p.z + p.lz * (lateral - p.lateral)
      assert.equal(band.contains(x, z), true)
      const step = band.step(p.x, p.z, x + .025 * p.tx, z + .025 * p.tz)
      assert.ok(Math.abs(step.lateral - lateral) < .01)
    }
  }
  const taper = band.pose(COMMERCE.end + .2)
  const step = band.step(taper.x, taper.z, taper.x + taper.lx * 1.12, taper.z + taper.lz * 1.12)
  assert.ok(step.lateral < 11.32)
  street.dispose()
  assert.equal(engine.ground.sampleStreet, undefined)
  assert.equal(engine.scene.children.length, 0)
})
