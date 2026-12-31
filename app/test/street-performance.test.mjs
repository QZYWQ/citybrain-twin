import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Group, Matrix4, Vector3 } from 'three'
import { Engine } from '../src/engine/Engine.js'
import { STREET_PLANTING, appendTreePit, createTreePitMaterials, installTreePits } from '../src/layers/street-planting.js'

test('small sun changes accumulate against the rendered map and time jumps bypass the interval', () => {
  const engine = {
    date: new Date(0), shadowInterval: .2, _shadowAge: 0, shadowDirty: false,
    _shadowSun: new Vector3(1, 0, 0), sunWorld: new Vector3(), updateSky () {},
  }
  function set (degrees, minutes) {
    const angle = degrees * Math.PI / 180
    engine.sunWorld.set(Math.cos(angle), Math.sin(angle), 0)
    Engine.prototype.setDate.call(engine, new Date(minutes * 60000))
  }
  set(.6, 2)
  assert.equal(engine.shadowDirty, false)
  set(1.2, 4)
  assert.equal(engine.shadowDirty, true)
  engine.shadowDirty = false
  set(.1, 20)
  assert.equal(engine.shadowDirty, true)
  assert.equal(engine._shadowAge, engine.shadowInterval)
})

test('twenty tree pits share three receiving batches with no shadow casters', () => {
  const batches = new Map()
  const materials = createTreePitMaterials()
  const group = new Group()
  for (let i = 0; i < 20; i++) {
    appendTreePit(batches, { pit: STREET_PLANTING.pit, shrub: i % 2 }, materials, new Matrix4().makeTranslation(i * 10, 0, 0))
  }
  installTreePits(group, batches)
  assert.equal(group.children.length, 3)
  assert.ok(group.children.every(mesh => mesh.isInstancedMesh && !mesh.castShadow && mesh.receiveShadow))
  assert.equal(group.children.find(mesh => mesh.material === materials.granite).count, 80)
  const last = new Matrix4()
  group.children.find(mesh => mesh.material === materials.soil).getMatrixAt(19, last)
  assert.equal(last.elements[12], 190)
})

for (const model of ['Taxi', 'Sedan']) {
  test(model + ' street copy retains four wheel pivots within the triangle budget', async () => {
    const bytes = await readFile(new URL('../public/assets/street/SM_Veh_' + model + '.glb', import.meta.url))
    const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
    for (const suffix of ['FL', 'FR', 'RL', 'RR']) {
      assert.ok(doc.nodes.find(node => node.name === 'wheel_' + suffix)?.children.length)
    }
    // A shared mesh is submitted once per referencing node.
    const total = doc.nodes.flatMap(node => doc.meshes[node.mesh]?.primitives ?? [])
      .reduce((sum, p) => sum + doc.accessors[p.indices].count / 3, 0)
    assert.ok(total >= 15000 && total <= 30000, String(total))
  })
}
