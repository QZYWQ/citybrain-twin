import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Vector3 } from 'three'
import { planTreesOnWalk } from '../src/layers/next-street-prototype.js'
import { STREET_PLANTING } from '../src/layers/street-planting.js'
import { TREE_FORMS, treeDimensions, treeFormGeometry, treeFormIndex } from '../src/layers/tree-forms.js'
import { Trees } from '../src/layers/trees.js'

test('city records deterministically select six distinct silhouettes and lower detail at each LOD', () => {
  assert.deepEqual([
    treeFormIndex(12, 5, 0.6), treeFormIndex(16, 4, 0.7),
    treeFormIndex(12, 3, 0.04), treeFormIndex(9, 3, 0.2),
  ], [0, 1, 2, 3])
  assert.deepEqual(treeDimensions(0, 12, 5), [12, 5])
  assert.ok(treeDimensions(3, 9, 3)[0] < 4)
  for (let lod = 0; lod < 3; lod++) {
    const forms = TREE_FORMS.map((_, i) => treeFormGeometry(i, lod))
    assert.equal(new Set(forms.map(g => JSON.stringify(g.attributes.position.array))).size, 6)
    for (const [i, geometry] of forms.entries()) {
      assert.ok(geometry.index.count / 3 <= [170, 85, 32][lod])
      assert.ok(geometry.attributes.normal.array.every(Number.isFinite))
      if (i === 3) {
        geometry.computeBoundingBox()
        assert.ok(geometry.boundingBox.min.y < 0, 'understory stems reach the ground at each LOD')
      }
      if (lod) assert.ok(geometry.index.count < treeFormGeometry(i, lod - 1).index.count)
    }
  }

  const trees = new Trees({ scene: new Group() })
  const cell = { center: new Vector3(0, 0, 0), meshes: [{}, {}, {}] }
  trees.cells.push(cell)
  for (const [eyes, expected] of [
    [[{ x: 90, y: 0, z: 0 }], 0], [[{ x: 400, y: 0, z: 0 }], 1], [[{ x: 0, y: 1000, z: 0 }], 2],
    [[{ x: 4000, y: 0, z: 0 }, { x: 90, y: 0, z: 0 }], 0],
  ]) {
    trees.update(eyes)
    assert.deepEqual(cell.meshes.map(mesh => mesh.visible), [0, 1, 2].map(lod => lod === expected))
  }
})

test('hiding a conflicting city tree updates every shared LOD and restores the original dimensions on dispose', () => {
  const pos = new InstancedBufferAttribute(new Float32Array([60, 0, -9.8, 12, 60, 0, 40, 11]), 4)
  const misc = new InstancedBufferAttribute(new Float32Array([4, 0.6, 3, 0.5]), 2)
  const meshes = Array.from({ length: 3 }, () => {
    const geometry = new InstancedBufferGeometry()
    geometry.setAttribute('iPos', pos)
    geometry.setAttribute('iMisc', misc)
    return { geometry }
  })
  const patches = []
  const pts = [{ x: 0, y: 0, z: 0 }, { x: 240, y: 0, z: 0 }]
  assert.equal(planTreesOnWalk({ cells: [{ meshes }] }, pts, { heightAt: () => 0 }, patches), 1)
  assert.equal(pos.getW(0), 12)
  patches[0].apply()
  for (const { geometry } of meshes) {
    assert.equal(geometry.attributes.iPos.getW(0), 0)
    assert.equal(geometry.attributes.iMisc.getX(0), 0)
    assert.equal(geometry.attributes.iPos.getW(1), 11)
  }
  patches[0].undo()
  assert.equal(pos.getW(0), 12)
  assert.equal(misc.getX(0), 4)
})

test('shipped street tree geometry is ground-rooted, human-clear and directly loadable as standard glTF', async () => {
  for (const tree of STREET_PLANTING.trees) {
    const file = await readFile(new URL(`../../data/sample-proof/vegetation/${tree.file}`, import.meta.url))
    const jsonLength = file.readUInt32LE(12)
    const gltf = JSON.parse(file.toString('utf8', 20, 20 + jsonLength))
    assert.equal(file.toString('ascii', 0, 4), 'glTF')
    assert.equal(gltf.asset.version, '2.0')
    assert.equal(gltf.extensionsRequired?.length ?? 0, 0)
    assert.ok(gltf.images.every(image => image.bufferView != null))
    const [trunk, ...crown] = gltf.meshes[0].primitives.map(p => gltf.accessors[p.attributes.POSITION])
    assert.equal(trunk.min[1], 0)
    assert.ok(crown.every(a => a.min[1] - STREET_PLANTING.rootDepth >= STREET_PLANTING.clearHeight))
    assert.ok(Math.abs(Math.max(...crown.map(a => a.max[1])) - tree.height) < 0.001)
    const view = gltf.bufferViews[trunk.bufferView]
    for (let i = 0; i < trunk.count; i++) {
      const offset = 28 + jsonLength + view.byteOffset + i * 12
      const [x, y, z] = [0, 4, 8].map(d => file.readFloatLE(offset + d))
      if (y <= 2.8) assert.ok(Math.hypot(x, z) <= tree.trunkRadius + 0.004)
    }
  }
})

test('near tree bark UVs use a physical vertical repeat, and the planted masses fit the bed', async () => {
  for (const tree of STREET_PLANTING.trees) {
    const { doc, floats } = await asset(tree.file)
    const bark = doc.meshes[0].primitives[0]
    const pos = floats(bark.attributes.POSITION, 3), uv = floats(bark.attributes.TEXCOORD_0, 2)
    assert.ok(doc.images.some(image => image.name.startsWith('bark_brown_02_diff')))
    const density = []
    for (let i = 0; i < pos.length / 3; i++) {
      const y = pos[i * 3 + 1]
      if (y > .18 && y < 2.82) density.push(uv[i * 2 + 1] / y)
    }
    assert.ok(density.length > 60)
    const center = density.sort((a, b) => a - b)[Math.floor(density.length / 2)]
    assert.ok(center > 2 && center < 11)
    assert.ok(density.filter(value => Math.abs(value - center) < .025).length / density.length > .90)
  }
  const { doc } = await asset(STREET_PLANTING.shrub)
  const shrub = doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION]
  assert.equal(shrub.min[1], 0)
  assert.ok(shrub.max[1] >= .45 && shrub.max[1] <= .65)
  assert.ok(shrub.max[0] - shrub.min[0] >= .38)
  assert.ok(shrub.max[2] - shrub.min[2] <= STREET_PLANTING.pit.width - 2 * STREET_PLANTING.pit.rim)
})

async function asset(name) {
  const file = await readFile(new URL(`../../data/sample-proof/vegetation/${name}`, import.meta.url))
  const jsonLength = file.readUInt32LE(12)
  const doc = JSON.parse(file.toString('utf8', 20, 20 + jsonLength))
  return { doc, floats(index, width) {
    const accessor = doc.accessors[index], view = doc.bufferViews[accessor.bufferView]
    const offset = 28 + jsonLength + view.byteOffset + (accessor.byteOffset ?? 0)
    return Array.from({ length: accessor.count * width }, (_, i) => file.readFloatLE(offset + i * 4))
  } }
}
