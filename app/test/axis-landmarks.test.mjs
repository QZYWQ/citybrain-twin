import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Group, MeshPhysicalMaterial } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoadSurface } from '../src/engine/surface.js'
import { removeHaixinRemnants } from '../src/layers/haixin-deck.js'
import { axisLandmarks } from '../src/layers/axis-landmarks.js'
import { eastRail, westRail, walk, outerWalk } from '../src/layers/axis-sites.js'
import { streetGlass } from '../src/layers/next-street-prototype.js'

test('the default layer manifest leaves the street loader dormant', async () => {
  const { LAYERS } = await import('../src/scene/manifest.js')
  assert.ok(LAYERS.some(layer => layer.id === 'city'))
  assert.ok(!LAYERS.some(layer => layer.id === 'nextStreet'))
})

test('refractive street glass becomes a separate alpha surface without altering the template', () => {
  const original = new MeshPhysicalMaterial({ transmission: .9 })
  const glass = streetGlass(original)
  assert.equal(original.transmission, .9)
  assert.equal(glass.transmission, 0)
  assert.ok(glass.transparent && !glass.depthWrite && glass.opacity > 0 && glass.opacity < .5)
  assert.equal(streetGlass(glass), glass)
})

test('rail vertices coincide with the shipped bridge decks within a centimetre', async () => {
  const bytes = await readFile(new URL('../../data/ground/bridges.glb', import.meta.url))
  const jsonSize = bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + jsonSize))
  const pos = doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION]
  const offset = 28 + jsonSize + (doc.bufferViews[pos.bufferView].byteOffset || 0)
  const coordinates = new Float32Array(bytes.buffer, bytes.byteOffset + offset, pos.count * 3)
  const vertices = new Set()
  for (let i = 0; i < coordinates.length; i += 3) {
    vertices.add(Array.from(coordinates.subarray(i, i + 3), x => +x.toFixed(2)).join())
  }
  for (const p of [...eastRail, ...westRail, ...walk, ...outerWalk]) assert.ok(vertices.has(p.join()))
})

test('landmarks fit the draw budget, preserve bridge clearance and release their buffers', () => {
  const sites = axisLandmarks()
  new Group().add(sites)
  let disposed = 0, tris = 0
  for (const mesh of sites.children) {
    const g = mesh.geometry
    g.computeBoundingBox()
    assert.ok(g.attributes.position.array.every(Number.isFinite))
    // The feet are embedded in the 1.48 m deck. The soffit at both
    // foundations (bridge vertices 27035 and 27119) is at 17.652 m.
    if (mesh.name === 'liede') assert.ok(g.boundingBox.min.y > 17.652)
    if (mesh.name === 'haixin') {
      const p = g.attributes.position
      for (let i = 0; i < p.count; i++) {
        // Only the two shore landings may descend below the original main span.
        if (p.getY(i) >= 8.3) continue
        assert.ok((p.getZ(i) < -155 && p.getX(i) > -27 && p.getX(i) < -21) ||
          (p.getX(i) > 57 && p.getZ(i) > 116))
      }
    }
    tris += g.index.count / 3
    g.addEventListener('dispose', () => disposed++)
  }
  assert.ok(tris < 30000 && sites.children.length * 2 <= 40)
  const count = sites.children.length
  sites.children[0].material.addEventListener('dispose', () => disposed++)
  sites.dispose()
  assert.equal(disposed, count + 1)
  assert.equal(sites.parent, null)
  assert.equal(sites.children.length, 0)
})

test('only disconnected Haixin strips are removed and the approaches meet dry land', async () => {
  const load = async name => {
    const file = await readFile(new URL('../../data/ground/' + name + '.glb', import.meta.url))
    return (await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '')).scene.children[0].geometry
  }
  for (const [layer, count, ranges] of [
    ['bridges', 206, [[31980,32000], [32592,32696], [82716,82908]]],
    ['roads', 58, [[82536,82546], [86340,86392]]],
  ]) {
    const g = await load(layer)
    const original = g.index.array
    const before = new RoadSurface(g)
    assert.ok(before.at(-153,-18) > 17.65)
    assert.equal(removeHaixinRemnants(g, layer), count)
    assert.deepEqual(g.index.array, original.filter(i => !ranges.some(([lo,hi]) => i >= lo && i < hi)))
    const after = new RoadSurface(g)
    assert.equal(after.at(-153,-18), null)
    assert.equal(after.at(-164,-70), null)
    for (const [x,z] of [[-147,-13],[1389,-100],[-510,-50]]) {
      assert.ok(after.at(x,z) > 0)
      assert.equal(after.at(x,z), before.at(x,z))
    }
  }
  const land = new RoadSurface(await load('land'))
  const sites = axisLandmarks()
  const deck = new RoadSurface(sites.getObjectByName('haixin').geometry)
  for (const [x,z] of [[-23,-160],[89.8,139.6]]) {
    assert.ok(land.at(x,z) > 2.9)
    assert.ok(Math.abs(deck.at(x,z) - land.at(x,z)) < .2)
  }
  sites.dispose()
})
