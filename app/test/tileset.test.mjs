// No holes from the tiles (stop-line 1): a parent stays drawn until every child is ready, and eviction never takes
// a mesh that's on screen. Needs app/node_modules for three, so it's skipped where those aren't installed.
import assert from 'node:assert/strict'
import { test } from 'node:test'

let Tileset = null; let Vector3 = null
try { ({ Tileset } = await import('../src/engine/Tileset.js')); ({ Vector3 } = await import('three')) } catch { /* no three here */ }

// Two parents of four children each, laid out along x. Meshes are plain objects: update() only flips .visible.
function fake () {
  const ts = new Tileset({ url: 'x/tileset.json', material: null, maxResident: 1e9 })
  const node = (cx, half, error, kids = []) => ({
    center: new Vector3(cx, 0, 0), half: new Vector3(half, 50, half), error, children: kids, mesh: null, state: 'empty', tris: 100, lastUsed: 0,
    distance (p) { return Math.max(Math.abs(p.x - cx) - half, 0) + Math.max(Math.abs(p.z) - half, 0) },
  })
  const parents = [0, 2000].map(cx => node(cx, 500, 32, [-250, -250, 250, 250].map(dx => node(cx + dx, 250, 0))))
  ts.root = { children: parents }
  for (const p of parents) { p.mesh = { visible: false }; p.state = 'ready' }
  ts._pump = () => {}
  return ts
}

const camera = (x, y) => ({ position: new Vector3(x, y, 0), fov: 42 })

test('a parent stays drawn until all of its children are ready', { skip: !Tileset }, () => {
  const ts = fake()
  const [p] = ts.root.children
  // Close enough to want children; only three of four are ready.
  p.children.slice(0, 3).forEach(c => { c.mesh = { visible: false }; c.state = 'ready' })
  ts.update(camera(0, 100), 720)
  assert.equal(p.mesh.visible, true)
  assert.ok(p.children.every(c => !c.mesh || !c.mesh.visible))
  p.children[3].mesh = { visible: false }; p.children[3].state = 'ready'
  ts.update(camera(0, 100), 720)
  assert.equal(p.mesh.visible, false)
  assert.ok(p.children.every(c => c.mesh.visible))
})

test('eviction never takes a mesh that is drawn', { skip: !Tileset }, () => {
  const ts = fake()
  for (const p of ts.root.children) for (const c of p.children) { c.mesh = { visible: false, geometry: { dispose () {} } }; c.state = 'ready' }
  ts.group = { remove () {} }
  ts.residentTris = 1e12
  ts.maxResident = 100
  ts.update(camera(0, 100), 720)          // children of the first parent drawn, the second parent's not
  const drawn = ts.root.children[0].children
  assert.ok(drawn.every(c => c.mesh && c.mesh.visible))
  assert.ok(ts.root.children[1].children.every(c => c.mesh === null))
})
