import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Ground } from '../src/engine/ground.js'
import { layoutVisualStreet, SAMPLE, sampleLink, pointAt } from '../src/layers/next-street-prototype.js'
import { COMMERCE, COMMERCE_ASSETS, SEDAN_BAY, streetNight } from '../src/layers/street-commerce.js'

const pts = [{ x: 0, y: 0, z: 0 }, { x: 240, y: 0, z: 0 }]
const clearGround = { buildingAt: () => null, walkable: () => true, near: () => [] }
const data = name => readFile(new URL(`../../data/${name}`, import.meta.url))
const arrayBuffer = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)

test('the visual sample fits its full synthetic terrace against the shipped footprints', async () => {
  const net = JSON.parse(await data('traffic/net.json'))
  const link = net.links[sampleLink(net)]
  const coords = new Float32Array(arrayBuffer(await data('traffic/net.bin')))
  const route = Array.from({ length: link.n }, (_, i) => {
    const [x, y, z] = coords.subarray((link.a + i) * 3, (link.a + i) * 3 + 3)
    return { x, y, z }
  })
  const ground = new Ground(JSON.parse(await data('ground/walk.json')), arrayBuffer(await data('ground/walk.bin')))
  const officeRefs = {
    'a602e745-0d58-4353-96c2-91a095b18f5f': 15566,
    'cba25bb9-95b4-4e91-acba-26da1d967067': 15567,
    'c87d9e73-2524-4d4e-94b6-082edc611c9b': 15580,
  }
  const rows = layoutVisualStreet(route, ground, ref => officeRefs[ref])
  const shops = rows.filter(row => row.structure === 'ground')
  assert.equal(shops.length, 16)
  assert.equal(shops.reduce((width, shop) => width + shop.pitch, 0), COMMERCE.end - COMMERCE.start)
  assert.equal(new Set(shops.map(row => row.file)).size, 7)
  assert.ok(shops.every(row => row.synthetic && row.buildingRef == null && row.depth == null))
  assert.ok(rows.some(row => row.entrance === 'office' && row.station < COMMERCE.start))
  assert.equal(rows.filter(row => row.structure === 'parapet').length, 17)
  assert.equal(new Set(rows.filter(row => row.structure === 'upper').map(row => row.file)).size, 3)
  assert.ok(rows.some(row => row.file === 'SM_Prop_StringLights_4m.glb'))
  assert.ok(rows.some(row => row.file === 'SM_Decal_Puddle_02.glb'))
  assert.ok(rows.every(row => !row.file.startsWith('SM_Character_Ped_')))
  assert.ok([...COMMERCE_ASSETS].every(file => !file.startsWith('SM_Character_Ped_')))
  assert.deepEqual(rows.filter(row => row.kapok).map(row => row.station), [103, 121, 168])
  assert.equal(COMMERCE.clearOuter - COMMERCE.clearInner >= 1.8, true)
  assert.equal(rows.find(row => row.extra === 'parkedCar').station, SEDAN_BAY.station)
  assert.ok(SEDAN_BAY.start > SAMPLE.endM && SEDAN_BAY.lateral - 1.05 > 6.8)

  for (const row of shops) {
    const p = pointAt(route, row.station)
    const { dir } = await inspectAsset(row.file)
    // Authored front axes point towards the road. Bounds include furniture,
    // awnings and blade signs, not just the building shell.
    for (const x of [dir.minX, 0, dir.maxX]) {
      for (const z of [dir.minZ, 0, dir.maxZ]) {
        const wx = row.x + p.tx * x - p.lx * z
        const wz = row.z + p.tz * x - p.lz * z
        assert.equal(ground.buildingAt(wx, wz), null, row.file)
      }
    }
    assert.ok(row.lateral - dir.maxZ > COMMERCE.clearOuter, row.file)
  }
})

const runtimeCars = new Set(['SM_Veh_Taxi.glb', 'SM_Veh_Sedan.glb'])

async function inspectAsset(file) {
  const bytes = runtimeCars.has(file)
    ? await readFile(new URL(`../public/assets/street/${file}`, import.meta.url))
    : await data(`sample-proof/street/${file}`)
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  // The shop generator writes a node at the common origin and the exported
  // scene generators also provide per-part metadata. Use GLTFLoader-independent
  // world bounds from the authored scene hierarchy.
  const { Box3, Matrix4, Quaternion, Vector3 } = await import('three')
  const bounds = new Box3()
  function visit(id, parent) {
    const node = doc.nodes[id]
    const world = parent.clone().multiply(node.matrix ? new Matrix4().fromArray(node.matrix) :
      new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])),
        new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1]))))
    for (const part of doc.meshes?.[node.mesh]?.primitives ?? []) {
      const position = doc.accessors[part.attributes.POSITION]
      bounds.union(new Box3(new Vector3(...position.min), new Vector3(...position.max)).applyMatrix4(world))
    }
    for (const child of node.children ?? []) visit(child, world)
  }
  for (const id of doc.scenes[doc.scene ?? 0].nodes) visit(id, new Matrix4())
  return { doc, dir: { minX: bounds.min.x, minZ: bounds.min.z, maxX: bounds.max.x, maxZ: bounds.max.z } }
}

test('visual assets are self contained', async () => {
  for (const file of new Set([...COMMERCE_ASSETS, ...runtimeCars])) {
    const { doc } = await inspectAsset(file)
    if (runtimeCars.has(file)) {
      const triangles = doc.meshes.flatMap(mesh => mesh.primitives)
        .reduce((sum, part) => sum + doc.accessors[part.indices].count / 3, 0)
      assert.ok(triangles > 0 && triangles <= 30000, file)
      assert.ok(doc.buffers.every(buffer => !buffer.uri), file)
    }
    assert.ok((doc.images ?? []).every(image => image.bufferView != null))
    assert.equal(doc.extensionsRequired?.length ?? 0, 0)
  }
})

test('a plot with blocked ground does not install an intersecting storefront', () => {
  const rows = layoutVisualStreet(pts, {
    ...clearGround,
    buildingAt: (x, z) => x >= 111 && x <= 118 && z <= -17 ? 1 : null,
  }, () => null)
  assert.equal(rows.filter(row => row.structure === 'ground').length, 15)
  assert.equal(rows.filter(row => row.structure === 'ground' && row.station < 118 && row.station > 110).length, 0)
})

test('an office entrance uses the first commissioned Footprint edge and leaves the walk band clear', () => {
  const office = {
    ...clearGround,
    buildingAt: (x, z) => x >= 54 && x <= 62 && z <= -14.5 ? 15566 : null,
    building: id => id === 15566 && { ground: 3, ring: [[54, -14.5], [62, -14.5], [62, -22], [54, -22]] },
    walkable: (x, z) => z > -14.5,
  }
  const resolve = ref => ref === 'a602e745-0d58-4353-96c2-91a095b18f5f' ? 15566 : null
  const entries = layoutVisualStreet(pts, office, resolve).filter(row => row.entrance)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].entrance, 'office')
  assert.equal(entries[0].visualDoor, true)
  assert.equal(entries[0].wall.z, -14.5)
  assert.ok(entries[0].lateral > 13.4)
  assert.ok(entries[0].width <= 4)
  assert.equal(layoutVisualStreet(pts, { ...office, walkable: () => false }, resolve).filter(row => row.entrance).length, 0)
})

test('street tree pits keep shrubs, trunks and their frame off the entire tactile strip', () => {
  const rows = layoutVisualStreet(pts, clearGround, () => null)
  const trees = rows.filter(row => row.pit)
  assert.ok(trees.length >= 16)
  assert.equal(new Set(trees.filter(row => !row.kapok).map(row => row.file)).size, 2)
  assert.ok(trees.filter(row => row.shrub).length / trees.length > .7)
  for (const tree of trees) {
    const outer = tree.lateral - tree.pit.offset + tree.pit.width / 2
    const inner = tree.lateral - tree.pit.offset - tree.pit.width / 2
    assert.ok(inner > SAMPLE.curbM && outer < 10)
    assert.ok(tree.lateral + tree.trunkRadius <= outer)
    assert.ok(tree.lateral - tree.trunkRadius >= inner)
    assert.ok(tree.height >= 7 && tree.height <= 12 && tree.clearHeight >= 2.8)
    assert.ok(Math.abs(tree.station - 75.25) > tree.pit.length / 2 + 3.5)
  }
})

test('a blocked pit corner or trunk rejects only the affected row', () => {
  const baseline = layoutVisualStreet(pts, clearGround, () => null)
  const [first, second] = baseline.filter(row => row.pit)
  const ground = {
    ...clearGround,
    walkable: (x, z) => Math.abs(x - first.station - first.pit.length / 2) > 0.01 || z > -9.4,
    near: x => Math.abs(x - second.station) < 0.01 ? [1] : [],
  }
  assert.deepEqual(layoutVisualStreet(pts, ground, () => null).filter(row => row.pit).map(row => row.station),
    baseline.filter(row => row.pit).slice(2).map(row => row.station))
})

test('street emissive ramp starts dark and brightens monotonically across twilight', () => {
  assert.equal(streetNight(0), 0)
  assert.equal(streetNight(1), 1)
  const levels = [0, .05, .11, .24, .5, .7, .82, 1].map(streetNight)
  assert.ok(levels.slice(1).every((level, i) => level > levels[i]))
})
