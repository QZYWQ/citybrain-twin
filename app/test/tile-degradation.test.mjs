import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Tileset } from '../src/engine/Tileset.js'

const volume = { box: [0, 0, 0, 20, 0, 0, 0, 20, 0, 0, 0, 20] }
const leaf = uri => ({ boundingVolume: volume, geometricError: 0, content: { uri } })
const parentSpec = { ...leaf('parent.glb'), geometricError: 30, children: [leaf('ok.glb'), leaf('second.glb')] }
const camera = { position: new Vector3(0, 20, 0), fov: 42 }

async function setup(t, loadSecond) {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ root: { boundingVolume: volume, geometricError: 100, children: [parentSpec] } }),
  }))
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async uri => {
    if (uri.endsWith('/second.glb')) await loadSecond()
    const scene = new Group()
    scene.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()))
    return { scene }
  })
  return new Tileset({ url: '/data/tiles/tileset.json', material: new MeshBasicMaterial() }).load()
}

test('a failed leaf retains its coarse parent and reports degraded analysis data', async t => {
  const tiles = await setup(t, async () => { throw new Error('controlled leaf 404') })
  tiles.update(camera, 720)
  await tiles.idle()
  tiles.update(camera, 720)
  const [parent] = tiles.root.children
  assert.equal(parent.children[1].state, 'failed')
  assert.equal(parent.mesh.visible, true)
  assert.equal(parent.children[0].mesh.visible, false)
  const prepared = tiles.prepare(0, 0, 1)
  assert.equal(prepared.status, 'degraded')
  assert.equal(prepared.ready, false)
  assert.equal(prepared.failed, 1)
})

test('idle observes analysis loads and the main view proceeds after all leaves succeed', async t => {
  const loading = Promise.withResolvers()
  const tiles = await setup(t, () => loading.promise)
  assert.equal(tiles.prepare(0, 0, 1).ready, false)
  assert.equal(tiles.busy, true)
  loading.resolve()
  await tiles.idle()
  assert.equal(tiles.prepare(0, 0, 1).ready, true)
  tiles.update(camera, 720)
  const [parent] = tiles.root.children
  assert.equal(parent.mesh.visible, false)
  assert.ok(parent.children.every(child => child.mesh.visible))
})
