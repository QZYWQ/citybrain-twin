// The two Business Stories (stop-line-iter4 slice 2, cuts 3 and 4; CONTEXT.md, Business Story): their steps in the order the
// stop-line gives, each reachable from the panel or by clicking in the scene what the step before lit up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STORIES, approachSide, rankCongestion, stepAfterPick } from '../src/ui/story-steps.js'
import { junctionFacts } from '../src/sim/junctions.js'

test('the burst story: 告警 → 定位爆点 → 关阀 → 停水范围和受影响的楼 → 处置面板', () => {
  assert.deepEqual(STORIES.burst.steps.map(s => s.zh), ['告警', '定位爆点', '关阀', '停水范围和受影响的楼', '处置面板'])
})

test('the junction story: 交通图层 → 拥堵路口 → 路口箱和信号状态 → 卡片', () => {
  assert.deepEqual(STORIES.junction.steps.map(s => s.zh), ['交通图层', '拥堵路口', '路口箱和信号状态', '卡片'])
})

const burst = { pipe: 1252, valves: new Set([1391, 1388]), outage: new Set([1252, 1251, 1162]), affected: new Set([3025]) }

test('the burst story walked from the scene: the alarmed pipe, the burst tag, a valve, then the outage', () => {
  assert.deepEqual(stepAfterPick('burst', 0, { type: 'pipe', id: 1252 }, burst), { index: 1, focus: 1252 })
  assert.deepEqual(stepAfterPick('burst', 0, { type: 'alarm' }, burst), { index: 1, focus: 1252 })
  assert.deepEqual(stepAfterPick('burst', 1, { type: 'burst' }, burst), { index: 2, focus: null })
  assert.deepEqual(stepAfterPick('burst', 2, { type: 'valve', id: 1388 }, burst), { index: 3, focus: 1388 })
  assert.deepEqual(stepAfterPick('burst', 3, { type: 'pipe', id: 1162 }, burst), { index: 4, focus: { type: 'pipe', id: 1162 } })
  assert.deepEqual(stepAfterPick('burst', 3, { type: 'building', id: 3025 }, burst), { index: 4, focus: { type: 'building', id: 3025 } })
})

test('a valve clicked later picks that valve out without going back a step', () => {
  assert.deepEqual(stepAfterPick('burst', 4, { type: 'valve', id: 1391 }, burst), { index: 4, focus: 1391 })
})

test('in the burst story, a click on anything the current step did not light up does nothing', () => {
  assert.equal(stepAfterPick('burst', 0, { type: 'pipe', id: 999 }, burst), null)
  assert.equal(stepAfterPick('burst', 0, { type: 'valve', id: 1391 }, burst), null)        // valves aren't shown yet
  assert.equal(stepAfterPick('burst', 2, { type: 'building', id: 3025 }, burst), null)     // nor the outage
  assert.equal(stepAfterPick('burst', 3, { type: 'building', id: 1 }, burst), null)
  assert.equal(stepAfterPick('burst', 1, null, burst), null)
})

test('the junction story walked from the scene: a ringed junction, then that junction twice to the card', () => {
  const ctx = { top: new Set([320, 449]), junction: 449 }
  assert.deepEqual(stepAfterPick('junction', 0, { type: 'junction', id: 320 }, ctx), { index: 1, focus: 320 })
  assert.equal(stepAfterPick('junction', 0, { type: 'junction', id: 7 }, ctx), null)       // not one of the ringed
  assert.deepEqual(stepAfterPick('junction', 1, { type: 'junction', id: 449 }, ctx), { index: 2, focus: 449 })
  assert.deepEqual(stepAfterPick('junction', 2, { type: 'junction', id: 449 }, ctx), { index: 3, focus: 449 })
  assert.equal(stepAfterPick('junction', 3, { type: 'junction', id: 449 }, ctx), null)
  assert.equal(stepAfterPick('junction', 2, { type: 'junction', id: 8 }, ctx), null)        // another junction isn't lit
  assert.equal(stepAfterPick('junction', 1, { type: 'junction', id: 320 }, ctx), null)      // nor one only ringed at step 0
  assert.equal(stepAfterPick('junction', 1, { type: 'pipe', id: 3 }, ctx), null)
})

test('which side an approach comes in from, by the way its cars travel at the stop line', () => {
  assert.equal(approachSide(0, -1), '南')        // travelling north
  assert.equal(approachSide(1, 0), '西')         // travelling east
  assert.equal(approachSide(0, 1), '北')
  assert.equal(approachSide(-1, 0.2), '东')
})

// Three junctions: 0 has three cars stopped, 1 has three too but a shorter queue, 2 has nobody stopped.
const net = {
  boxes: [{}, {}, {}],
  links: [
    { j0: -1, j1: 0, in: 100, cls: 2, sig: -1, phase: 0 }, { j0: -1, j1: 1, in: 100, cls: 2, sig: -1, phase: 0 },
    { j0: -1, j1: 2, in: 100, cls: 2, sig: -1, phase: 1 },
  ],
  signals: [],
}
const car = (link, s, v = 0) => ({ link, s, v, len: 4, placed: true, inBox: false })

test('the most congested junctions: by cars queued, then the longest queue; nobody queued, not listed', () => {
  const sim = { t: 0, links: net.links, cars: [car(0, 95), car(0, 90), car(0, 70), car(1, 95), car(1, 92), car(1, 89), car(2, 50, 8)] }
  const ranked = rankCongestion(sim, [0, 1, 2].map(i => junctionFacts(net, i)))
  assert.deepEqual(ranked.map(r => [r.id, r.queued]), [[0, 3], [1, 3]])
  assert.equal(ranked[0].longest, 32)
  assert.deepEqual(ranked[0].ways.map(w => [w.link, w.queued]), [[0, 3]])
})
