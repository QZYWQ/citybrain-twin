// The Guided Tour runner (ADR-0017, ADR-0019) on stepped time with a fake world.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GUIDED_TOUR, GuidedRunner } from '../src/roam/guided.js'

// A world where each kind finishes after a set time; confirm legs need the visitor.
function fakeWorld (finishAfter = { aerial: 90, street: 40, walk: 50, rise: 4 }) {
  const log = []
  return {
    log,
    begin: leg => log.push(['begin', leg.id]),
    done: (leg, t) => t >= (finishAfter[leg.kind] ?? Infinity),
    end: (leg, how) => log.push(['end', leg.id, how]),
  }
}

const run = (r, seconds, dt = 1 / 30, each = () => {}) => {
  for (let t = 0; t < seconds && r.state === 'running'; t += dt) { r.step(dt); each(r, t) }
}

test('a visitor who follows every prompt goes through every leg in order, inside four minutes', () => {
  const w = fakeWorld()
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  let total = 0
  run(r, 600, 1 / 30, (r) => {
    total += 1 / 30
    if (r.leg?.confirm && r.t > 12) r.confirm()     // looks for 12 s, then 继续
  })
  assert.equal(r.state, 'finished')
  assert.deepEqual(w.log.filter(e => e[0] === 'begin').map(e => e[1]), GUIDED_TOUR.map(l => l.id))
  assert.ok(w.log.filter(e => e[0] === 'end').every(e => e[2] === 'done'))
  assert.ok(total < 240, `took ${total.toFixed(0)} s`)
})

test('an unattended exhibit never stalls: confirm legs and a walk nobody does time out', () => {
  const w = fakeWorld({ aerial: 90, rise: 4 })                // nobody walks
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  run(r, 2000)
  assert.equal(r.state, 'finished')
})

test('skip ends the leg as skipped and starts the next; stop ends everything', () => {
  const w = fakeWorld()
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  r.skip()
  assert.equal(r.leg.id, 'street')
  assert.deepEqual(w.log.slice(0, 3), [['begin', 'aerial'], ['end', 'aerial', 'skip'], ['begin', 'street']])
  r.stop()
  assert.equal(r.state, 'stopped')
  assert.deepEqual(w.log.at(-1), ['end', 'street', 'stop'])
  r.step(1)
  assert.equal(w.log.length, 4)
})

test('confirm only counts on a leg that asks for it', () => {
  const w = fakeWorld()
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  r.confirm()                     // the aerial leg doesn't wait for 继续
  r.step(1 / 30)
  assert.equal(r.leg.id, 'aerial')
})

// ---- pause / resume (T04 batch-20261121-pause, contract U07 and matrix 4.3) -------------------------

test('pausing stops the clock, so a timeout cannot push the leg on while the visitor is stopped', () => {
  const w = fakeWorld({ aerial: 2, rise: 4 })     // would time out at 2 s if it kept running
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  r.step(0.5)
  assert.equal(r.pause(), true)
  assert.equal(r.state, 'paused')
  for (let i = 0; i < 300; i++) r.step(1 / 30)    // ten seconds of frames while stopped
  assert.equal(r.leg.id, 'aerial')
  assert.equal(r.t, 0.5)
  assert.deepEqual(w.log.filter(e => e[0] === 'end'), [])
  r.resume()
  assert.equal(r.state, 'running')
  r.step(1.6)                                     // 0.5 + 1.6 is past the 2 s timeout
  assert.equal(r.leg.id, 'street')
})

test('skip and stop still work while paused', () => {
  const w = fakeWorld()
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  r.pause()
  r.skip()
  assert.equal(r.leg.id, 'street')
  assert.deepEqual(w.log.slice(0, 3), [['begin', 'aerial'], ['end', 'aerial', 'skip'], ['begin', 'street']])
  r.stop()
  assert.equal(r.state, 'stopped')
  assert.deepEqual(w.log.at(-1), ['end', 'street', 'stop'])
})

test('pause and resume tell the panel, and neither works from the wrong state', () => {
  const seen = []
  const w = fakeWorld()
  const r = new GuidedRunner(GUIDED_TOUR, w, { onChange: x => seen.push(x.state) })
  assert.equal(r.pause(), false)                  // idle
  r.start()
  assert.equal(r.resume(), false)                 // already running
  r.pause()
  r.resume()
  assert.deepEqual(seen, ['running', 'paused', 'running'])
  r.stop()
  assert.equal(r.pause(), false)                  // stopped
})

test('a confirm leg still waits for the visitor after a pause, and does not take the pause as the answer', () => {
  const w = fakeWorld()
  const r = new GuidedRunner(GUIDED_TOUR, w)
  r.start()
  r.skip()                                        // to 步行 · 猎德西浦大街, then on to the inspect leg
  r.skip()
  r.skip()
  assert.equal(r.leg.id, 'inspect')
  assert.equal(r.leg.confirm, true)
  r.pause()
  r.confirm()                                     // while paused: not an answer
  r.resume()
  r.step(1 / 30)
  assert.equal(r.leg.id, 'inspect')
  r.confirm()
  r.step(1 / 30)
  assert.equal(r.leg.id, 'below')
})
