// Runs the traffic simulation on the real road graph. No browser. Run with: node --test app/test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SIGNAL, signalState, TrafficSim } from '../src/sim/traffic-sim.js'
import { trafficOverlaps } from '../src/sim/overlap.js'

const dir = new URL('../../data/traffic/', import.meta.url)
const net = JSON.parse(fs.readFileSync(fileURLToPath(new URL('net.json', dir)), 'utf8'))
const buf = fs.readFileSync(fileURLToPath(new URL('net.bin', dir)))
const points = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4)
const make = (o = {}) => new TrafficSim(net, points, { cars: 1500, pedestrians: 500, seed: 11, ...o })
const FOCUS = [200, -700]        // Zhujiang New Town

test('each phase of a controller goes green, then yellow, then red, and two phases are never open together', () => {
  for (const sig of net.signals.slice(0, 40)) {
    let lastA = null
    let sawOrder = 0
    for (let t = 0; t < sig.cycle * 2; t += 0.25) {
      const a = signalState(sig, 0, t); const b = signalState(sig, 1, t)
      assert.ok(a === SIGNAL.RED || b === SIGNAL.RED, `both open at ${t}`)
      if (lastA === SIGNAL.GREEN && a === SIGNAL.YELLOW) sawOrder++
      if (lastA === SIGNAL.GREEN) assert.notEqual(a, SIGNAL.RED, 'green jumped straight to red')
      lastA = a
    }
    assert.ok(sawOrder >= 1)
  }
})

test('there are signals, on both sides of every controller', () => {
  assert.ok(net.signals.length > 40, `${net.signals.length} controllers`)
  assert.ok(net.signals.some(s => s.src === 'osm'))
  for (const [i] of net.signals.entries()) {
    const phases = new Set(net.links.filter(l => l.sig === i).map(l => l.phase))
    assert.equal(phases.size, 2, `controller ${i}`)
  }
})

test('no car crosses a stop line on red', () => {
  const sim = make()
  let held = 0
  const before = new Map()
  for (let step = 0; step < 900; step++) {
    for (const c of sim.cars) before.set(c, { link: c.link, s: c.s })
    sim.step(1 / 15)
    for (const c of sim.cars) {
      const b = before.get(c)
      if (b.link !== c.link) continue
      const l = sim.links[c.link]
      if (l.sig < 0) continue
      if (b.s < l.stop && signalState(sim.signals[l.sig], l.phase, sim.t) === SIGNAL.RED) {
        // Yellow can legitimately carry a car past the line in the instant it turns red; beyond that, nothing.
        if (c.s > l.stop) assert.ok(c.s - l.stop < c.v * 0.2 + 0.5, `over by ${(c.s - l.stop).toFixed(2)} m at ${c.v.toFixed(1)} m/s`)
        if (c.v < 0.05 && l.stop - c.s < 12) held++
      }
    }
  }
  assert.ok(held > 100, `cars seen waiting at red: ${held}`)
})

test('cars keep moving overall, and queues clear on green', () => {
  const sim = make()
  for (let step = 0; step < 600; step++) sim.step(1 / 10)
  const moving = sim.cars.filter(c => c.v > 1).length
  assert.ok(moving > sim.cars.length * 0.4, `${moving} of ${sim.cars.length} moving`)
  const mean = sim.cars.reduce((s, c) => s + c.v, 0) / sim.cars.length
  assert.ok(mean > 2 && mean < 20, `mean ${mean.toFixed(1)} m/s`)
})

// The busiest signalled junction: the most approaches (scripts/mover-scan.mjs measures the same place for longer).
function busiest () {
  const heads = new Map()
  for (const h of net.heads) heads.set(h.sig, (heads.get(h.sig) ?? 0) + 1)
  const sid = [...heads.entries()].sort((a, b) => b[1] - a[1] || net.signals[b[0]].split[0] - net.signals[a[0]].split[0])[0][0]
  return [net.signals[sid].x, -net.signals[sid].y]
}

test('at the busiest junction no vehicle touches another, and none runs a red into the box (ADR-0022)', () => {
  const [fx, fz] = busiest()
  const sim = make({ cars: 1500, pedestrians: 400 })
  sim.setFocus(fx, fz, 420)
  sim.setCarFocus(fx, fz, 650)
  let touching = 0; let entered = 0; let onRed = 0
  const was = new Map()
  for (let step = 0; step < 1800; step++) {
    for (const c of sim.cars) was.set(c, { inBox: c.inBox, amber: c.yellowGo || c.amberGo, link: c.link })     // let in on the amber, or too close to stop on it
    sim.step(0.1)
    for (const c of sim.cars) {
      const w = was.get(c)
      const l = sim.links[w.link]
      if (!c.inBox || w.inBox || l.sig < 0) continue
      entered++
      if (signalState(sim.signals[l.sig], l.phase, sim.t) === SIGNAL.RED && !w.amber) onRed++
    }
    if (step < 300) continue
    const near = sim.cars.filter(c => Math.hypot(c.x - fx, c.z - fz) < 60)
    touching += trafficOverlaps(near, []).carCar
  }
  assert.equal(touching, 0, `${touching} vehicle overlaps`)
  assert.ok(entered > 300, `${entered} entries from signalled approaches`)
  assert.equal(onRed, 0)
})

test('two cars on movements that cross are never both where those movements meet', () => {
  const sim = make({ cars: 1500, pedestrians: 300 })
  sim.setCarFocus(...FOCUS, 900)
  let together = 0
  // Where a car's body is along its movement, and whether it overlaps a stretch of it.
  const span = c => [c.u - c.len / 2, c.u + c.len / 2]
  const within = ([a, b], lo, hi) => b > lo - 0.5 && a < hi + 0.5
  for (let step = 0; step < 900; step++) {
    sim.step(0.1)
    for (const box of sim.jn.boxes) {
      const inside = box.occ.filter(o => o.car.inBox && o.car.mv === o.mv)
      for (const o of inside) {
        for (const b of box.near) {
          for (const q of b.occ) {
            if (q === o || !q.car.inBox || q.car.mv !== q.mv || q.mv === o.mv) continue
            const z = sim.jn.zone(o.mv, q.mv, o.car.len > 6 || q.car.len > 6)
            if (!z.hit) continue
            together++
            assert.ok(!(within(span(o.car), z.aIn, z.aOut) && within(span(q.car), z.bIn, z.bOut)), `box ${box.id}: ${o.mv.key} and ${q.mv.key} both in their conflict zone`)
          }
        }
      }
    }
  }
  assert.ok(together > 100, `${together} pairs of conflicting movements in a box at once, apart`)
})

test('the same seed and steps give the same city', () => {
  const run = () => {
    const sim = make({ cars: 400, pedestrians: 100 })
    sim.setFocus(...FOCUS)
    for (let i = 0; i < 200; i++) sim.step(1 / 24)
    return JSON.stringify([sim.cars.map(c => [c.link, +c.s.toFixed(3)]), sim.peds.map(p => [p.walk, +p.s.toFixed(3), p.state])])
  }
  assert.equal(run(), run())
})

test('a zero step changes nothing, and a stall can\'t tunnel a car through a queue', () => {
  const sim = make({ cars: 300, pedestrians: 0 })
  const before = JSON.stringify(sim.cars.map(c => c.s))
  sim.step(0)
  assert.equal(JSON.stringify(sim.cars.map(c => c.s)), before)
  const t0 = sim.t
  sim.step(30)
  assert.ok(sim.t - t0 <= 1.0 + 1e-6, `advanced ${sim.t - t0} s`)
})

test('pedestrians only step onto a zebra while its cars are held at red', () => {
  const sim = make({ cars: 200, pedestrians: 800 })
  sim.setFocus(...FOCUS, 900)
  let crossings = 0; let waits = 0
  const state = new Map()
  for (let step = 0; step < 2400; step++) {
    sim.step(1 / 10)
    for (const p of sim.peds) {
      const was = state.get(p)
      if (p.state === 'wait') waits++
      if (p.state === 'cross' && was !== 'cross') {
        crossings++
        const c = sim.crossings[p.crossing]
        assert.equal(signalState(sim.signals[c.sig], c.phase, sim.t), SIGNAL.RED, 'stepped out against the lights')
      }
      state.set(p, p.state)
    }
  }
  assert.ok(crossings > 20, `${crossings} crossings`)
  assert.ok(waits > 100, `${waits} waiting frames`)
})

test('people stay near where someone is looking', () => {
  const sim = make({ cars: 100, pedestrians: 300 })
  sim.setFocus(...FOCUS, 400)
  for (let i = 0; i < 100; i++) sim.step(1 / 5)
  const active = sim.peds.filter(p => p.active)
  assert.ok(active.length > 200, `${active.length} active`)
  const far = active.filter(p => Math.hypot(p.x - FOCUS[0], p.z - FOCUS[1]) > 560)
  assert.ok(far.length < active.length * 0.05, `${far.length} far away`)
  // Looking somewhere else moves them.
  sim.setFocus(-2200, 1400, 400)
  for (let i = 0; i < 100; i++) sim.step(1 / 5)
  const moved = sim.peds.filter(p => p.active && Math.hypot(p.x + 2200, p.z - 1400) < 560)
  assert.ok(moved.length > 150, `${moved.length} moved`)
})

test('a cut in the road stops the traffic, and nobody ends up inside it', () => {
  const sim = make({ cars: 2000, pedestrians: 400 })
  // Find a busy road, and cut across it.
  const l = net.links.findIndex(x => x.cls <= 3 && x.len > 120 && x.sig < 0)
  const link = net.links[l]
  const mid = (link.a + (link.n >> 1)) * 3
  const x = points[mid]; const z = points[mid + 2]
  const inside = (a, b) => Math.abs(a - x) < 14 && Math.abs(b - z) < 14
  sim.setFocus(x, z, 300)
  sim.setObstacle(inside)
  assert.ok(sim.blocked.has(l))
  for (let i = 0; i < 300; i++) {
    sim.step(1 / 10)
    for (const c of sim.cars) {
      const b = sim.blocked.get(c.link)
      if (b != null) assert.ok(c.s <= b + 0.5, `car at ${c.s} past a block at ${b}`)
    }
    if (i > 5) {
      const inPit = sim.peds.filter(p => p.active && inside(p.x, p.z)).length
      assert.ok(inPit <= 1, `${inPit} people inside the cut`)
    }
  }
  sim.setObstacle(null)
  assert.equal(sim.blocked.size, 0)
})

test('vehicles gather where someone is looking, and follow when the view moves', () => {
  const sim = make({ cars: 1000, pedestrians: 0 })
  const count = (x, z, r) => sim.cars.filter(c => Math.hypot(c.x - x, c.z - z) < r).length
  sim.setCarFocus(...FOCUS, 700)
  for (let i = 0; i < 300; i++) sim.step(1 / 10)
  const here = count(...FOCUS, 800)
  assert.ok(here > 300, `${here} near the focus`)
  sim.setCarFocus(-2200, 1400, 700)
  for (let i = 0; i < 300; i++) sim.step(1 / 10)
  const there = count(-2200, 1400, 800)
  assert.ok(there > 250, `${there} after the view moved`)
  // And some stay spread over the District, for views from high up.
  const elsewhere = sim.cars.length - there
  assert.ok(elsewhere > 300, `${elsewhere} elsewhere`)
})

// ADR-0024: away from the Demo Corridor only a share of the people are about. Those over the share aren't taken off the
// street in view: they stop being placed again once they've walked out of range.
test('only the share of people that life allows are about, and the rest drain away rather than vanish', () => {
  const sim = make({ cars: 100, pedestrians: 300 })
  let share = 1
  sim.setLife(() => share)
  sim.setFocus(...FOCUS, 400)
  for (let i = 0; i < 100; i++) sim.step(1 / 5)
  const full = sim.peds.filter(p => p.active).length
  assert.ok(full > 200, `${full} about with the whole share`)
  // Down to a third: nobody vanishes on the spot...
  share = 1 / 3
  sim.step(1 / 5)
  const next = sim.peds.filter(p => p.active).length
  assert.ok(next > full - 10, `${next} the frame after, from ${full}`)
  // ...but once the view moves, no more than the share come back.
  sim.setFocus(-2200, 1400, 400)
  for (let i = 0; i < 100; i++) sim.step(1 / 5)
  const after = sim.peds.filter(p => p.active).length
  assert.ok(after <= Math.round(300 / 3), `${after} about with a third`)
  assert.ok(after > 60, `${after}: the share is still filled`)
})
