import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group, Matrix4, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { SkyMaterial } from '@takram/three-atmosphere'
import { addDayClouds } from '../src/engine/day-clouds.js'
import { Ground } from '../src/engine/ground.js'
import { RoadSurface } from '../src/engine/surface.js'
import { BEDS, ParkFlora } from '../src/layers/park-flora.js'
import { districtTree, treeDimensions, treeFormIndex } from '../src/layers/tree-forms.js'

test('local species use existing park records and preserve SC-02 and the commercial street', () => {
  for (const [x,z] of [[-368,-87],[388,-909],[-530,-510],[-2136,1517]]) {
    assert.equal(districtTree(x,z,13,4,.84), 4)
    assert.equal(districtTree(x,z,13,4,.08), 5)
  }
  assert.ok(treeDimensions(5,13,4)[0] > treeDimensions(4,13,4)[0])
  for (const [x,z] of [[-2135,1547],[1194,-745],[-510,-100]]) {
    for (const seed of [.84,.08]) assert.equal(districtTree(x,z,13,4,seed), treeFormIndex(13,4,seed))
  }
})

test('crown and depth shaders use one world-phased gust and leaf flutter transform', () => {
  const source = readFileSync(new URL('../src/layers/trees.js', import.meta.url), 'utf8')
  assert.match(source, /for \(const material of \[mat, depth\]\)[\s\S]*VERT_XFORM/)
  assert.match(source, /phase = dot\(iPos\.xz/)
  assert.match(source, /gust \* .*sway.*flutter/)
  assert.match(source, /mesh.customDepthMaterial = depth/)
})

test('day clouds patch real sky rays, separate the two layers and fade below sunset', () => {
  const sky = new SkyMaterial()
  const sun = new Vector3()
  addDayClouds(sky, sun)
  assert.equal(sky.uniforms.cloudSun.value, sun)
  assert.equal(sky.uniforms.cloudCover.value, 0)
  assert.match(sky.vertexShader, /cloudRay = direction/)
  assert.match(sky.fragmentShader, /cumulus .* cirrus/)
  assert.match(sky.fragmentShader, /smoothstep\(-.065, .055, cloudSun.y\)/)
  assert.match(sky.fragmentShader, /opacity \* daylight/)
})

test('all six beds follow land triangles, avoid transport and buildings, cull and dispose', async () => {
  const read = name => readFileSync(new URL('../../data/ground/' + name, import.meta.url))
  const buffer = name => Uint8Array.from(read(name)).buffer
  const [land, roads, bridges] = await Promise.all(['land','roads','bridges'].map(async name =>
    (await new GLTFLoader().parseAsync(buffer(name + '.glb'), '')).scene.children[0]))
  const ground = new Ground(JSON.parse(read('walk.json')), buffer('walk.bin'))
  const roadSurface = new RoadSurface(roads.geometry)
  const surface = new RoadSurface(land.geometry)
  const deck = new RoadSurface(bridges.geometry)
  const scene = new Group()
  const hideInReflection = []
  const water = {
    hideInReflection,
    excludeFromReflection (obj) {
      if (!hideInReflection.includes(obj)) hideInReflection.push(obj)
      return () => {
        const i = hideInReflection.indexOf(obj)
        if (i >= 0) hideInReflection.splice(i, 1)
      }
    },
  }
  let treesVisible = true
  const flora = new ParkFlora(
    { ground, roadSurface, bridgeSurface: deck, scene },
    { land: surface, bridges: deck, water, isVisible: () => treesVisible },
  )
  assert.equal(water.hideInReflection.length, 1)
  assert.equal(water.hideInReflection[0], flora.group)
  assert.equal(flora.group.children.length, 2 * BEDS.length)
  assert.ok(flora.group.children.length <= 12)
  const matrix = new Matrix4()
  for (const mesh of flora.group.children) {
    assert.equal(mesh.material.alphaTest, .29)
    assert.equal(mesh.geometry.attributes.uv.count, mesh.geometry.attributes.position.count)
    assert.ok(mesh.isInstancedMesh && !mesh.castShadow)
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      const [x,y,z] = matrix.elements.slice(12,15)
      assert.ok(Math.abs(surface.at(x,z) - y) < .002)
      assert.ok(ground.walkable(x,z))
      assert.equal(roadSurface.at(x,z), null)
      assert.equal(deck.at(x,z), null)
    }
  }
  flora.update({ position: new Vector3(-368,5,-87) })
  assert.equal(flora.group.visible, true)
  assert.equal(flora.group.children.filter(m => m.visible).length, 6)
  treesVisible = false
  flora.update({ position: new Vector3(1194,19,-745) })
  assert.equal(flora.group.visible, false)
  assert.ok(flora.group.children.every(m => !m.visible))
  flora.dispose()
  flora.dispose()
  assert.equal(scene.children.length, 0)
  assert.equal(water.hideInReflection.length, 0)
})
