// The Floor Monitor's simulated values and the Occupants they put on the Office Floor (ADR-0027). No browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PEAK, floorState, occupancy, placeOccupants, walkerAt } from '../src/sim/floor-monitor.js'
import { Interiors } from '../src/roam/interiors.js'
import { haveGround, loadGround } from './ground-data.mjs'

const ground = haveGround ? loadGround() : null

test('a working day: few in early and at night, most mid-morning and mid-afternoon, a dip at lunch', () => {
  assert.ok(occupancy(3) < 0.1 && occupancy(22.5) < 0.1)
  assert.ok(occupancy(10.5) > 0.7 && occupancy(15.5) > 0.7)
  assert.ok(occupancy(12.5) < occupancy(10.5) - 0.2)
  for (let h = 0; h < 24; h += 0.25) assert.ok(occupancy(h) >= 0 && occupancy(h) <= 1)
})

test('the same demo time gives the same Floor Monitor; the count and its zones agree, and stay few', () => {
  for (let h = 0; h < 24; h += 0.25) {
    const a = floorState(h, 0); const b = floorState(h, 0)
    assert.deepEqual(a, b)
    const z = a.zones
    assert.equal(z.open + z.meeting + z.offices + z.walking, a.people, `${h}: zones don't add up`)
    assert.ok(a.people >= 0 && a.people <= PEAK && PEAK <= 14, 'a few Occupants, not a crowd')
  }
  const s = floorState(16.33, 0)
  assert.ok(s.people >= 6, `at 16:20 the floor is busy: ${s.people}`)
  assert.equal(s.day.length, 15)
})

test('the environment follows the people and the time, inside plausible indoor ranges, with a little life between frames', () => {
  const busy = floorState(10.5, 0); const empty = floorState(3, 0)
  assert.ok(busy.env.co2 > empty.env.co2 + 150, 'more people, more CO2')
  for (let h = 0; h < 24; h += 0.5) {
    const e = floorState(h, h * 37).env
    assert.ok(e.temp > 20 && e.temp < 29, `temp ${e.temp}`)
    assert.ok(e.humidity > 35 && e.humidity < 75, `humidity ${e.humidity}`)
    assert.ok(e.co2 > 380 && e.co2 < 1200, `co2 ${e.co2}`)
    assert.ok(e.lux >= 0 && e.lux < 900, `lux ${e.lux}`)
  }
  assert.notDeepEqual(floorState(16.33, 0).env, floorState(16.33, 9).env, 'the readings move a little as the demo runs')
})

test('as many Occupants are placed as the Floor Monitor counts, each where its zone says, the standing ones clear of the furniture', { skip: !ground }, () => {
  const office = new Interiors(ground).floors[0]
  const L = office.layout
  for (let h = 0; h < 24; h += 0.5) {
    const s = floorState(h, 0)
    const list = placeOccupants(L, s.zones)
    assert.equal(list.length, s.people, `${h}: ${list.length} placed, ${s.people} counted`)
    assert.equal(list.filter(o => o.walk).length, s.zones.walking)
    for (const o of list.filter(o => !o.walk)) assert.ok(office.allows(o.u, o.v, 0.25), 'standing in the furniture')
    const keys = new Set(list.filter(o => !o.walk).map(o => `${o.u.toFixed(2)},${o.v.toFixed(2)}`))
    assert.equal(keys.size, list.filter(o => !o.walk).length, 'two Occupants on one spot')
  }
  // Nobody is put down standing on the visitor: a spot within a metre of them goes to the next in line, the count kept.
  const s = floorState(16.33, 0)
  const first = placeOccupants(L, s.zones).find(o => !o.walk)
  const moved = placeOccupants(L, s.zones, [first.u, first.v])
  assert.equal(moved.length, s.people)
  for (const o of moved.filter(o => !o.walk)) assert.ok(Math.hypot(o.u - first.u, o.v - first.v) >= 1, 'an Occupant on the visitor')
  // A walker goes back and forth along its path, facing the way it goes.
  const p = L.paths[0]
  const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])
  const a = walkerAt(p, 0, 0); const b = walkerAt(p, 1, 0); const back = walkerAt(p, len / 1.1 + 1, 0)
  assert.ok(Math.hypot(a.u - p.a[0], a.v - p.a[1]) < 1e-6)
  assert.ok(Math.hypot(b.u - a.u, b.v - a.v) > 1 && Math.hypot(b.u - a.u, b.v - a.v) < 1.2)
  assert.ok(back.face[0] * (p.b[0] - p.a[0]) + back.face[1] * (p.b[1] - p.a[1]) < 0, 'turned round at the end')
})
