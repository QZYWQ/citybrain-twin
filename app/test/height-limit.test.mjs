// Seam 1 of slice 4 (docs/specs/iter5-slice-4.md): the Height-Limit Analysis judgement, without DOM, three or network.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_ROWS, analyzeHeightLimit, bandOf, heightSourceZh, maeFor } from '../src/ui/height-limit.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const REAL = JSON.parse(fs.readFileSync(path.resolve(here, '../../data/features/height_calibration.json'), 'utf8'))
// Round numbers, so "strictly less" and "equal" can be told apart without floating-point accidents.
const CAL = { mae_m: 100, by_band: { '6-30m': { mae_m: 10 }, '30-60m': { mae_m: 20 }, '60-120m': { mae_m: 30 }, '120-700m': { mae_m: 40 } } }
const RANGE = [[0, 0], [100, 0], [100, 100], [0, 100]]
const b = (id, x, y, h, hSrc = 'model', g = 10, name = '') => ({ id, x, y, h, hSrc, g, name })
const run = (buildings, limit = 30, extra = {}) => analyzeHeightLimit({ buildings, polygon: RANGE, limit, calibration: CAL, ...extra })
const ids = r => r.over.rows.map(x => x.id)

test('only a height above the limit is over it, and the Overrun is the difference', () => {
  const r = run([b(1, 10, 10, 50), b(2, 20, 20, 30), b(3, 30, 30, 29.9)])
  assert.equal(r.over.count, 1)
  assert.equal(r.over.rows[0].overrun, 20)
  assert.equal(r.over.maxOverrun, 20)
  assert.equal(r.limit, 30)
})

test('a building outside the range is in no count; inside is judged by its centre', () => {
  const r = run([
    b(1, 10, 10, 50),                // in
    b(2, 99.5, 50, 50),              // centre in, near the edge
    b(3, 100.5, 50, 50),             // centre out
    b(4, -0.5, 50, 50),              // centre out
    b(5, 50, 50, 10),                // in, not over
  ])
  assert.deepEqual(ids(r).sort(), [1, 2])
  assert.equal(r.inRange, 3)
})

test('buildings switched off leaves no result', () => {
  const r = run([b(1, 10, 10, 50)], 30, { buildingsOn: false })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'buildings-off')
  assert.equal(r.over.count, 0)
  assert.deepEqual(r.over.rows, [])
  assert.equal(r.over.maxOverrun, null)
})

test('open and synthetic counts add up to every overrun', () => {
  const r = run([b(1, 10, 10, 50, 'tagged'), b(2, 20, 20, 60, 'levels'), b(3, 30, 30, 70, 'model'), b(4, 40, 40, 80, 'estimate'), b(5, 50, 50, 90, 'curated')])
  assert.equal(r.over.count, 5)
  assert.equal(r.over.open, 2)
  assert.equal(r.over.synthetic, 3)
  assert.equal(r.over.open + r.over.synthetic, r.over.count)
  assert.deepEqual(r.over.rows.map(x => x.prov).sort(), ['合成', '合成', '合成', '开放', '开放'])
})

test('a synthetic height within its band MAE is Uncertain; equal to the MAE is not; open never is', () => {
  const r = run([
    b(1, 10, 10, 40),                // overrun 10, band 20 -> uncertain
    b(2, 20, 20, 50),                // overrun 20, band 20 -> not uncertain
    b(3, 30, 30, 40, 'tagged'),      // open, overrun 10 -> never uncertain
  ], 30)
  const by = Object.fromEntries(r.over.rows.map(x => [x.id, x.uncertain]))
  assert.deepEqual(by, { 1: true, 2: false, 3: false })
})

test('the band is the building\'s own, left-closed and right-open, and under 6 m uses the overall MAE', () => {
  assert.equal(bandOf(5.9), null)
  assert.equal(bandOf(6), '6-30m')
  assert.equal(bandOf(29.99), '6-30m')
  assert.equal(bandOf(30), '30-60m')
  assert.equal(bandOf(59.99), '30-60m')
  assert.equal(bandOf(60), '60-120m')
  assert.equal(bandOf(119.99), '60-120m')
  assert.equal(bandOf(120), '120-700m')
  assert.equal(bandOf(699.99), '120-700m')
  assert.equal(bandOf(700), null)
  assert.equal(maeFor(5.9, REAL), 18.1)
  assert.equal(maeFor(6, REAL), 8.4)
  assert.equal(maeFor(30, REAL), 17.6)
  assert.equal(maeFor(60, REAL), 27.7)
  assert.equal(maeFor(120, REAL), 66.8)
  // A height at the boundary goes with the band on its right: 12 m of overrun is within 30-60 m's 17.6, not 6-30 m's 8.4.
  const at30 = analyzeHeightLimit({ buildings: [b(1, 10, 10, 30)], polygon: RANGE, limit: 18, calibration: REAL })
  assert.equal(at30.over.rows[0].uncertain, true)
})

test('a synthetic building not over the limit but within the MAE is counted apart, never as a row', () => {
  const r = run([
    b(1, 10, 10, 39),                // 1 below the limit, band 20 -> uncertain below
    b(2, 20, 20, 40),                // equal to the limit, not over, distance 0 -> uncertain below
    b(3, 30, 30, 10),                // far below -> neither
    b(4, 40, 40, 39, 'levels'),      // open, even though close -> not uncertain
    b(5, 50, 50, 50),                // over -> a row, not counted below
  ], 40)
  assert.deepEqual(ids(r), [5])
  assert.equal(r.uncertainBelow, 2)
})

test('an invalid Height Limit is no result at all', () => {
  for (const limit of [null, undefined, 0, -1, NaN, Infinity, '40']) {
    const r = analyzeHeightLimit({ buildings: [b(1, 10, 10, 50)], polygon: RANGE, limit, calibration: CAL })
    assert.equal(r.ok, false, String(limit))
    assert.equal(r.reason, 'invalid-limit', String(limit))
    assert.equal(r.over.count, 0)
    assert.equal(r.over.maxOverrun, null)
  }
})

test('rows are sorted by Overrun, largest first, and the max is the first row', () => {
  const r = run([b(1, 10, 10, 35), b(2, 20, 20, 90), b(3, 30, 30, 60), b(4, 40, 40, 60)])
  assert.deepEqual(ids(r), [2, 3, 4, 1])               // ties by id
  assert.equal(r.over.maxOverrun, r.over.rows[0].overrun)
  assert.equal(r.over.maxOverrun, 60)
})

test('the list can be long: every overrun is counted, and MAX_ROWS is the drawing cap', () => {
  const many = Array.from({ length: 250 }, (_, i) => b(i, 10 + (i % 50), 10 + Math.floor(i / 50), 40 + i))
  const r = run(many, 30)
  assert.equal(r.over.count, 250)
  assert.equal(r.over.rows.length, 250)
  assert.equal(MAX_ROWS, 200)
})

test('the Canton Tower in the range is reported, though it is not a row', () => {
  const inside = run([b(1, 10, 10, 50)], 30, { hero: { x: 50, y: 50 } })
  assert.equal(inside.heroInRange, true)
  assert.ok(inside.over.rows.every(x => x.id >= 0))
  assert.equal(run([b(1, 10, 10, 50)], 30, { hero: { x: 500, y: 500 } }).heroInRange, false)
  assert.equal(run([b(1, 10, 10, 50)], 30).heroInRange, false)
})

test('every row carries its Height Source text, from the same names the Feature Card uses', () => {
  assert.equal(heightSourceZh('tagged'), 'OSM 标注高度')
  assert.equal(heightSourceZh('levels'), 'OSM 层数 × 3.3 m')
  assert.equal(heightSourceZh('curated'), '人工校订（约值）')
  assert.equal(heightSourceZh('model'), '模型估算')
  assert.equal(heightSourceZh('estimate'), '规则估算')
  const r = run([b(1, 10, 10, 50, 'model', 12, '测试楼')])
  assert.equal(r.over.rows[0].heightSource, '模型估算')
  assert.equal(r.over.rows[0].name, '测试楼')
  assert.equal(r.over.rows[0].g, 12)
})

test('no range is no result', () => {
  for (const polygon of [null, [], [[0, 0], [1, 1]]]) {
    const r = analyzeHeightLimit({ buildings: [b(1, 10, 10, 50)], polygon, limit: 30, calibration: CAL })
    assert.equal(r.ok, false)
    assert.equal(r.reason, 'no-range')
  }
})
