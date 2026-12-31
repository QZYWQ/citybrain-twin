import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bindTwin, clearSelection, enterUnderground, leaveUnderground, selectBuildings,
  selectBox, selectPipes, setLayer, setSceneItem, showBuilding, store,
} from '../src/ui/store.js'

const stats = { count: 1, lengthKm: 3, provClass: 'open' }
const result = id => ({ ids: [id], stats })
const polygon = [[0, 0], [10, 0], [0, 10]]
const box = { buildings: result(15), pipes: result(16), queryMs: 2 }

function cockpit (t) {
  const requests = []
  const applied = []
  const alarms = []
  t.mock.method(globalThis, 'fetch', url => new Promise(resolve => {
    requests.push({ url, reply: data => resolve({ ok: true, json: async () => data }) })
  }))
  bindTwin({
    applySelection: selection => applied.push(selection),
    show () {},
    onFrame: () => () => {},
    rig: { flyTo () {}, hold () {} },
    under: {
      alarm: (...args) => alarms.push(args),
      setLayerVisible () {},
      view: { enter () {}, leave () {} },
    },
  })
  store.mode = 'city'
  store.scene.buildings = true
  for (const layer of store.layers) layer.on = true
  clearSelection()
  return { requests, applied, alarms }
}

test('a cleared chart request cannot restore Building Selection', async t => {
  const { requests, applied } = cockpit(t)
  const pending = selectBuildings({}, 'old', 'old')
  clearSelection()
  requests[0].reply(result(11))
  await pending
  assert.equal(store.selection, null)
  assert.deepEqual(applied.at(-1), {})
})

test('a late Building chart response cannot replace the newer Feature Card or its highlight', async t => {
  const { requests, applied } = cockpit(t)
  const pending = selectBuildings({}, 'old', 'old')
  const clicked = showBuilding(7)
  requests[1].reply({ id: 7, name: '新楼', heightSrc: 'tagged' })
  await clicked
  requests[0].reply(result(11))
  await pending
  assert.equal(store.card.id, 7)
  assert.deepEqual(store.selection.ids, [7])
  assert.deepEqual(applied.at(-1), { buildings: [7] })
})

test('pipe chart results retain the latest Selection and its Provenance', async t => {
  const { requests, applied } = cockpit(t)
  const old = selectPipes({}, 'old', 'old')
  const recent = selectPipes({}, 'new', 'new')
  requests[1].reply(result(2))
  await recent
  requests[0].reply(result(1))
  await old
  assert.equal(store.selection.match, 'new')
  assert.equal(store.selection.stats.provClass, 'open')
  assert.deepEqual(applied.at(-1), { pipes: [2] })
})

test('a hidden utility layer invalidates an in-flight chart Selection', async t => {
  const { requests, applied } = cockpit(t)
  const pending = selectPipes({}, 'old', 'old')
  await setLayer(0, false)
  requests[1].reply(result(3))
  requests[0].reply(result(1))
  await pending
  assert.equal(store.selection, null)
  assert.deepEqual(applied.at(-1), {})
})

test('a box requested in City mode cannot commit after a mode change', async t => {
  const { requests, applied } = cockpit(t)
  const pending = selectBox(polygon)
  enterUnderground({ fly: false })
  requests[0].reply(box)
  await pending
  assert.equal(store.selection, null)
  assert.deepEqual(applied.at(-1), {})
  leaveUnderground()
})

test('hide and re-show Buildings still invalidates an earlier City box', async t => {
  const { requests, applied, alarms } = cockpit(t)
  const pending = selectBox(polygon)
  await setSceneItem('buildings', false)
  await setSceneItem('buildings', true)
  const committed = alarms.length
  requests[0].reply(box)
  await pending
  assert.equal(store.selection, null)
  assert.deepEqual(applied.at(-1), {})
  assert.equal(alarms.length, committed)
})
