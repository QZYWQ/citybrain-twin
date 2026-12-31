// The rig's controller slot (ADR-0017): a controller enters only when it has the camera, a flight that isn't its own
// ends it, and a release always reaches it. Needs app/node_modules for three; skipped where those aren't installed.
import assert from 'node:assert/strict'
import { test } from 'node:test'

let three = null; let CameraRig = null
const win = {}
try {
  // The rig listens on the window for moves and releases; in node, record those listeners instead.
  globalThis.addEventListener = (t, f) => { win[t] = f }
  three = await import('three')
  ;({ CameraRig } = await import('../src/engine/rig.js'))
} catch { /* no three here */ }

const listeners = {}
const dom = { style: {}, addEventListener: (t, f) => { listeners[t] = f }, removeEventListener () {}, getRootNode () { return this }, ownerDocument: { addEventListener () {}, removeEventListener () {} }, setPointerCapture () {}, releasePointerCapture () {}, hasPointerCapture: () => false }
const make = () => {
  const cam = new three.PerspectiveCamera(42, 16 / 9, 1, 10000)
  const dropped = []
  const rig = new CameraRig(cam, dom, { onDrop: c => dropped.push(c.name) })
  rig.setView([0, 500, 500], [0, 0, 0])
  return { rig, cam, dropped }
}
const fakeCtl = (name = 'walk') => {
  const log = []
  return { name, log, enter: r => log.push(['enter', r.camera.position.y]), resume: r => log.push(['resume', r.camera.position.y]), leave: () => log.push(['leave']), update () {}, pointer: (t) => log.push(['pointer', t]) }
}
const fly = (rig, s) => { for (let t = 0; t < s; t += 0.1) rig.update(0.1) }

test('a controller set during a flight enters where the flight ends, not before', { skip: !CameraRig }, () => {
  const { rig } = make()
  const ctl = fakeCtl()
  rig.flyTo([0, 2, 0], [0, 2, 10], 1, { own: true })
  rig.setController(ctl)
  assert.equal(ctl.log.length, 0, 'not entered mid-flight')
  fly(rig, 1.2)
  assert.deepEqual(ctl.log, [['enter', 2]])
})

test('set with nothing flying, it enters at once; later flights of its own resume it', { skip: !CameraRig }, () => {
  const { rig } = make()
  const ctl = fakeCtl()
  rig.setController(ctl)
  assert.deepEqual(ctl.log, [['enter', 500]])
  rig.flyTo([0, 50, 0], [0, 0, 10], 1, { own: true })
  fly(rig, 1.2)
  assert.deepEqual(ctl.log.at(-1), ['resume', 50])
  assert.equal(rig.controller, 'walk')
})

test('a flight that isn\'t the controller\'s own, or a drive, ends it and says so', { skip: !CameraRig }, () => {
  const { rig, dropped } = make()
  const ctl = fakeCtl()
  rig.setController(ctl)
  rig.flyTo([0, 300, 300], [0, 0, 0], 1)
  assert.equal(rig.controller, 'map')
  assert.deepEqual(dropped, ['walk'])
  fly(rig, 1.2)
  assert.ok(!ctl.log.some(e => e[0] === 'resume'), 'not resumed after a flight that ended it')
  const c2 = fakeCtl('chase')
  rig.setController(c2)
  const release = rig.drive(() => ({ p: [0, 100, 0], q: [0, 0, 1] }))
  assert.deepEqual(dropped, ['walk', 'chase'])
  release()
})

test('a release reaches the controller even when the person doesn\'t have the camera', { skip: !CameraRig }, () => {
  const { rig } = make()
  const ctl = fakeCtl()
  rig.setController(ctl)
  rig.flyTo([0, 50, 0], [0, 0, 10], 1, { own: true })
  listeners.pointerdown?.({ button: 0, clientX: 0, clientY: 0 })
  assert.ok(!ctl.log.some(e => e[1] === 'down'), 'a press during a flight isn\'t the person\'s')
  win.pointermove({ buttons: 1, clientX: 5, clientY: 0 })
  assert.ok(!ctl.log.some(e => e[1] === 'move'), 'nor a move')
  win.pointerup({ button: 0, clientX: 5, clientY: 0 })
  assert.deepEqual(ctl.log.at(-1), ['pointer', 'up'])
})
