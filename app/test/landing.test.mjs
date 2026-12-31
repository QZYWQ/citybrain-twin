// Where Walk Mode lands someone who asked to walk where nobody can stand (stop-line-iter4 slice 1, U1), and what it tells
// them. Run on the real Ground and river: mid-river and the middle of a bridge are both over 120 m from the nearest ground,
// which is where landing used to give up without a word.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { DATA, haveGround as have, loadGround } from './ground-data.mjs'
import { FAR, NEAR, inRiver, landing, landingNotice } from '../src/roam/landing.js'

const ground = loadGround()
const river = have ? JSON.parse(fs.readFileSync(new URL('river.json', DATA))) : null
const START = { x: -2141.0, z: 1459.2 }        // the Guided Tour's Walk leg starts here (roam/guided.js)
const MID = { x: 296.9, z: -69.9 }             // mid-river, 150 m from either bank
const DECK = { x: 1384.3, z: -133.9 }          // on a road bridge's deck over the channel (bridges.glb, 19.2 m up), 242 m from land
const LAND = { x: 350, z: -700 }               // where the boot view looks: a street
const OUTSIDE = { x: 50000, z: 50000 }         // far outside the crop

const standable = p => ground.walkable(p.x, p.z) && ground.standNear(p.x, p.z, 0.35, 0.5) != null
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
// In the browser, Twin.onBridge asks the bridges' mesh; here, a deck 10 m round DECK.
const onBridge = (x, z) => dist({ x, z }, DECK) < 10

test('ground where they asked: lands there and says nothing', { skip: !have }, () => {
  const l = landing(ground, LAND.x, LAND.z, { river, onBridge, fallback: START })
  assert.equal(l.why, 'here')
  assert.ok(dist(l, LAND) < 1)
  assert.equal(landingNotice(l), null)
})

test('mid-river: lands on the nearest bank and says the river can\'t be walked', { skip: !have }, () => {
  const l = landing(ground, MID.x, MID.z, { river, onBridge, fallback: START })
  assert.equal(l.why, 'shore')
  assert.equal(l.over, 'water')
  assert.ok(standable(l), 'the landing is ground a person can stand on')
  assert.ok(l.d > NEAR && l.d < 200, `${l.d.toFixed(0)} m away`)
  // Nearest: nothing to stand on noticeably closer.
  assert.equal(ground.standNear(MID.x, MID.z, 0.35, l.d - 4), null)
  assert.match(landingNotice(l), /江面.*岸边/)
})

test('over a bridge: lands on the nearest bank and says the deck can\'t be walked yet', { skip: !have }, () => {
  const l = landing(ground, DECK.x, DECK.z, { river, onBridge, fallback: START })
  assert.equal(l.why, 'shore')
  assert.equal(l.over, 'bridge')
  assert.ok(standable(l))
  assert.ok(l.d > NEAR && l.d < 300, `${l.d.toFixed(0)} m away`)
  assert.match(landingNotice(l), /桥面暂不可步行.*岸边/)
})

test('landing where they asked never asks about bridges (it costs a raycast), and says nothing', { skip: !have }, () => {
  let asked = 0
  const l = landing(ground, LAND.x, LAND.z, { river, onBridge: () => { asked++; return true }, fallback: START })
  assert.equal(l.why, 'here')
  assert.equal(l.over, null)
  assert.equal(asked, 0)
  assert.equal(landingNotice(l), null)
})

test('nothing to stand on within reach: goes to the Guided Tour\'s walking start, and says so', { skip: !have }, () => {
  const l = landing(ground, OUTSIDE.x, OUTSIDE.z, { river, onBridge, fallback: START })
  assert.equal(l.why, 'start')
  assert.ok(standable(l))
  assert.ok(dist(l, START) < 2)
  assert.match(landingNotice(l), /导览步行起点/)
})

test('nothing to stand on and nowhere to fall back to: no landing', { skip: !have }, () => {
  assert.equal(landing(ground, OUTSIDE.x, OUTSIDE.z, { river }), null)
  assert.match(landingNotice(null), /找不到/)
})

test('without river data, a far landing still says why', { skip: !have }, () => {
  const l = landing(ground, MID.x, MID.z, { fallback: START })
  assert.equal(l.why, 'shore')
  assert.equal(l.over, null)
  assert.match(landingNotice(l), /不可步行/)
})

test('inRiver: mid-river and under a bridge are on the river; a street is not', { skip: !have }, () => {
  assert.equal(inRiver(river, MID.x, MID.z), true)
  assert.equal(inRiver(river, DECK.x, DECK.z), true)
  assert.equal(inRiver(river, LAND.x, LAND.z), false)
})

test('the far search stays cheap', { skip: !have }, () => {
  const t0 = performance.now()
  for (let i = 0; i < 10; i++) landing(ground, OUTSIDE.x, OUTSIDE.z, { river, onBridge, fallback: START })
  const ms = (performance.now() - t0) / 10
  assert.ok(ms < 20, `${ms.toFixed(1)} ms for a search out to ${FAR} m`)
})
