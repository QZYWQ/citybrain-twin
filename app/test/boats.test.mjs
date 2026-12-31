// Boats keep to the water (stop-line 6): every boat, all the way round, stays on the river and off the land.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { BOAT_TYPES, BoatSim } from '../src/sim/boats.js'
import { DATA, haveGround, loadGround } from './ground-data.mjs'

const have = haveGround && fs.existsSync(new URL('river.json', DATA))

test('boats stay on the water, bow and stern, for an hour of simulated time', { skip: !have }, () => {
  const line = JSON.parse(fs.readFileSync(new URL('river.json', DATA))).line
  const ground = loadGround()
  const sim = new BoatSim(line)
  let checked = 0
  for (let t = 0; t < 3600; t += 2) {
    sim.step(2)
    for (const boat of sim.boats) {
      const half = BOAT_TYPES[boat.type].length / 2
      for (const k of [-half, 0, half]) {
        const x = boat.x + Math.cos(boat.h) * k; const z = boat.z + Math.sin(boat.h) * k
        // Inside the crop's rectangle the mask is land; a boat point there means a boat on land.
        if (Math.abs(x) < 3500) assert.equal(ground._land(x, z), false, `boat on land at ${x.toFixed(0)}, ${z.toFixed(0)}`)
        checked++
      }
    }
  }
  assert.ok(checked > 10000)
})

test('boats keep right, so the two directions pass apart', { skip: !have }, () => {
  const line = JSON.parse(fs.readFileSync(new URL('river.json', DATA))).line
  const sim = new BoatSim(line)
  for (const boat of sim.boats) assert.ok(boat.lane > 0.15 && boat.lane < 0.55)
})

test('bridge passages enforce vertical and lateral clearance in both directions', () => {
  const line = [[0, 0, 60], [500, 0, 60], [1000, 0, 60]]
  for (const dir of [1, -1]) {
    for (const [under, gaps, expected] of [
      [12, [[-40, 40]], null],
      [2, [[-40, 40]], 'height'],
      [null, [[-40, 40]], 'unknown'],
      [12, [[-2, 2]], 'width']
    ]) {
      const sim = new BoatSim(line, { count: 1, bridges: [{ s0: 460, s1: 540, under, gaps }] })
      const boat = sim.boats[0]
      Object.assign(boat, { at: dir > 0 ? 250 : 750, dir, speed: 10 })
      for (let i = 0; i < 55; i++) sim.step(1)
      assert.equal(boat.bridgeHold, expected)
      if (expected) {
        const bow = boat.at + dir * BOAT_TYPES[boat.type].length / 2
        assert.ok(dir > 0 ? bow < 460 : bow > 540)
        assert.equal(boat.v, 0)
      } else {
        assert.ok(dir > 0 ? boat.at > 540 : boat.at < 460)
      }
    }
  }
})
