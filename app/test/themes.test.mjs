// The four Themes and what switching their items does to the Selection (stop-line-iter4 slice 2, cut 1; CONTEXT.md, Theme
// and "filter" vs "selection"): whatever a switch hides leaves the Selection, whichever way the Selection was made.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { THEMES, keepAfterRequery, pruneAction, themeState, themeTarget } from '../src/ui/themes.js'

const items = (...on) => on.map((v, i) => ({ key: `k${i}`, on: v }))
const shown = ({ buildings = true, hidden = [] } = {}) => ({ buildings, layer: k => !hidden.includes(k), sensor: k => !hidden.includes(k) })

test('the four Themes, in the order the stop-line names them', () => {
  assert.deepEqual(THEMES.map(t => t.zh), ['场景底板', '管网专业', '交通', '模拟传感'])
  assert.deepEqual(THEMES.map(t => t.key), ['scene', 'utilities', 'traffic', 'sensors'])
})

test('a Theme is on when all its items are, off when none are, part-on otherwise', () => {
  assert.equal(themeState(items(true, true, true)), 'on')
  assert.equal(themeState(items(false, false)), 'off')
  assert.equal(themeState(items(true, false, true)), 'part')
})

test('switching a Theme: anything on goes off, all off comes back on', () => {
  assert.equal(themeTarget(items(true, true)), false)
  assert.equal(themeTarget(items(true, false)), false)
  assert.equal(themeTarget(items(false, false)), true)
})

test('no Selection: nothing to do', () => {
  assert.equal(pruneAction(null, shown()), 'keep')
})

test('buildings leave the Selection when they are hidden, however they were chosen', () => {
  for (const source of ['click', 'chart', 'box']) {
    const sel = { kind: 'buildings', source, ids: [1, 2] }
    assert.equal(pruneAction(sel, shown()), 'keep')
    assert.equal(pruneAction(sel, shown({ buildings: false })), 'clear')
  }
})

test('a box or a chart pick of Pipes asks again with only the visible layers', () => {
  // The chart pick is the case that used to keep hidden Pipes: only a box was asked again.
  for (const source of ['box', 'chart']) {
    assert.equal(pruneAction({ kind: 'pipes', source, ids: [1] }, shown({ hidden: ['gas'] })), 'requery')
  }
})

test('one picked Pipe, or a burst\'s outage, goes when its layer is hidden', () => {
  for (const source of ['click', 'analysis']) {
    const sel = { kind: 'pipes', source, layer: 'water', ids: [7] }
    assert.equal(pruneAction(sel, shown({ hidden: ['gas'] })), 'keep')
    assert.equal(pruneAction(sel, shown({ hidden: ['water'] })), 'clear')
  }
})

test('a picked sensor goes when its kind is hidden; a picked junction stays, as the roads are always drawn', () => {
  const sensor = { kind: 'sensors', source: 'click', sensorKind: 'gasPressure', ids: ['S4-01'] }
  assert.equal(pruneAction(sensor, shown({ hidden: ['waterPressure'] })), 'keep')
  assert.equal(pruneAction(sensor, shown({ hidden: ['gasPressure'] })), 'clear')
  assert.equal(pruneAction({ kind: 'junctions', source: 'click', ids: [3] }, shown({ buildings: false, hidden: ['water'] })), 'keep')
})

test('a picked Street Camera goes when the Street Cameras are hidden, and stays for any other switch', () => {
  const cam = { kind: 'streetCameras', source: 'click', ids: ['SC-01'] }
  assert.equal(pruneAction(cam, { ...shown({ buildings: false, hidden: ['water', 'gasPressure'] }), streetCameras: true }), 'keep')
  assert.equal(pruneAction(cam, { ...shown(), streetCameras: false }), 'clear')
})

test('after asking again: a box keeps its place even when empty, a chart pick with nothing left goes', () => {
  assert.equal(keepAfterRequery({ source: 'box' }, 0), true)
  assert.equal(keepAfterRequery({ source: 'chart' }, 0), false)
  assert.equal(keepAfterRequery({ source: 'chart' }, 12), true)
})
