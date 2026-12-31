// Floor-area provenance for the city overview and a box's buildingStats (T03).
// The figure stays area × floors. Only a non-empty set whose every floor count is OSM levels is 开放.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Twin } from './network.mjs'

function statsOf (buildings, ids) {
  const host = { buildings, synthetic: false, report: {} }
  return ids
    ? Twin.prototype.buildingStats.call(host, ids)
    : Twin.prototype.overview.call(host).buildings
}

test('a levels-only set reports the area times floors total as 开放', () => {
  const buildings = [
    { id: 0, name: '甲', func: 'office', h: 13.2, hSrc: 'levels', area: 10, floors: 4 },
    { id: 1, name: '乙', func: 'residential', h: 6.6, hSrc: 'levels', area: 20, floors: 2 },
  ]
  const city = statsOf(buildings)
  assert.equal(city.floorAreaEstimate, 80)
  assert.equal(city.floorAreaProvenance, '开放')
  const box = statsOf(buildings, [1])
  assert.equal(box.floorAreaEstimate, 40)
  assert.equal(box.floorAreaProvenance, '开放')
})

test('tagged heights do not make the floor area open; the floors are estimated', () => {
  const buildings = [
    { id: 0, name: '甲', func: 'office', h: 12, hSrc: 'tagged', area: 10, floors: 3 },
    { id: 1, name: '乙', func: 'residential', h: 9, hSrc: 'tagged', area: 8, floors: 2 },
  ]
  const city = statsOf(buildings)
  assert.equal(city.floorAreaEstimate, 46)
  assert.equal(city.floorAreaProvenance, '合成')
  assert.notEqual(city.floorAreaProvenance, '开放')
})

test('a mixed set is synthetic, while a levels-only box inside it stays open', () => {
  const buildings = [
    { id: 0, name: '甲', func: 'office', h: 13.2, hSrc: 'levels', area: 10, floors: 4 },
    { id: 1, name: '乙', func: 'office', h: 30, hSrc: 'model', area: 12, floors: 9 },
    { id: 2, name: '丙', func: 'residential', h: 12, hSrc: 'tagged', area: 6, floors: 3 },
  ]
  const city = statsOf(buildings)
  assert.equal(city.floorAreaEstimate, 166)
  assert.equal(city.floorAreaProvenance, '合成')
  const levelsBox = statsOf(buildings, [0])
  assert.equal(levelsBox.floorAreaEstimate, 40)
  assert.equal(levelsBox.floorAreaProvenance, '开放')
  const modelBox = statsOf(buildings, [1])
  assert.equal(modelBox.floorAreaEstimate, 108)
  assert.equal(modelBox.floorAreaProvenance, '合成')
})

test('an empty set and an unknown floor source are not open and are not given a source', () => {
  const empty = statsOf([], [])
  assert.equal(empty.floorAreaEstimate, 0)
  assert.equal(empty.floorAreaProvenance, null)

  const unknown = statsOf([
    { id: 0, name: '甲', func: 'office', h: 10, hSrc: 'levels', area: 10, floors: 3 },
    { id: 1, name: '乙', func: 'office', h: 10, area: 5, floors: 2 },
  ])
  assert.equal(unknown.floorAreaProvenance, null)
  assert.notEqual(unknown.floorAreaProvenance, '开放')

  const mystery = statsOf([
    { id: 0, name: '甲', func: 'office', h: 10, hSrc: 'survey', area: 4, floors: 2 },
  ])
  assert.equal(mystery.floorAreaProvenance, null)
})

test('model, rule-estimated and curated floors are synthetic', () => {
  const cases = [
    ['model', 4, 5, 20],
    ['estimate', 7, 3, 21],
    ['curated', 9, 2, 18],
  ]
  for (const [hSrc, area, floors, total] of cases) {
    const got = statsOf([{ id: 0, name: '甲', func: 'office', h: 10, hSrc, area, floors }])
    assert.equal(got.floorAreaEstimate, total, hSrc)
    assert.equal(got.floorAreaProvenance, '合成', hSrc)
  }
})

test('the loaded city keeps its recorded floor area and is synthetic, while one levels building is open', () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/features/buildings.json')
  const buildings = JSON.parse(fs.readFileSync(file, 'utf8'))
  const city = statsOf(buildings)
  // The District was re-cut on 2026-11-21 (T12: the main river's islands are land, 36.14 -> 37.73 km2), so every
  // building list position and this total moved with the crop. 87,707,704 was the pre-T12 figure; server/server.test.mjs
  // moved with the data then, and this file did not (T03 batch-20261121-provenance).
  assert.equal(city.floorAreaEstimate, 88976065)
  assert.equal(city.floorAreaProvenance, '合成')
  const levelsId = buildings.findIndex(b => b.hSrc === 'levels')
  assert.ok(levelsId >= 0)
  const box = statsOf(buildings, [levelsId])
  assert.equal(box.floorAreaProvenance, '开放')
  assert.notEqual(box.floorAreaEstimate, city.floorAreaEstimate)
})
