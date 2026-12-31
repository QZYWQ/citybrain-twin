// Regression tests for the traffic debt closed in iteration 4, slice 5 (docs/proof/iter4/slice-5/README.md). Each pins one
// root cause found with scripts/mover-scan.mjs, at the place in the sim where it went wrong. Real road graph, no browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SIGNAL, signalState, TrafficSim } from '../src/sim/traffic-sim.js'
import { PERSON_R, rect, rectsOverlap } from '../src/sim/overlap.js'

const dir = new URL('../../data/traffic/', import.meta.url)
const net = JSON.parse(fs.readFileSync(fileURLToPath(new URL('net.json', dir)), 'utf8'))
const buf = fs.readFileSync(fileURLToPath(new URL('net.bin', dir)))
const points = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4)
const make = (o = {}) => new TrafficSim(net, points, { cars: 2, pedestrians: 2, seed: 11, ...o })

// The tests below name a link, a sidewalk and a zebra by what each is, not by where it sits in the list: growing the
// District renumbers the graph (T12 shifted every index). A link is its OSM way between two nodes; a sidewalk is a way and
// a side; a zebra joins two sidewalks.
const linkOf = (way, n0, n1) => net.links.findIndex(l => l.way === way && l.n0 === n0 && l.n1 === n1)
const walkOf = (way, side, n0, n1) => net.walks.findIndex(w => w.way === way && w.side === side &&
  ((w.n0 === n0 && w.n1 === n1) || (w.n0 === n1 && w.n1 === n0)))
const crossingOf = (wayA, sideA, wayB, sideB) => net.crossings.findIndex(c =>
  net.walks[c.wa].way === wayA && net.walks[c.wa].side === sideA &&
  net.walks[c.wb].way === wayB && net.walks[c.wb].side === sideB)

// A person standing on walk w at s, going dir, ready for _walk: not yet drawn, so nothing near them is looked at.
function walker (sim, p, w, s, dir) {
  Object.assign(p, { active: true, state: 'walk', walk: w, s, dir, lat: dir * p.keep, placed: false, hop: null, crossing: -1, j: -1 })
  return p
}

test('where a zebra crosses at the end of a sidewalk, nobody cuts round the corner beside it', () => {
  const sim = make()
  sim._fillGrid(2)
  sim.rnd = () => 0.1                      // would take the corner, and not the zebra, if it were offered
  // This sidewalk's corner lands across the road the zebra crosses, a metre from it; the other side's is its own corner.
  const ACROSS = walkOf(526242005, -1, 5117881024, 3663701895)
  const OWN = walkOf(526242005, 1, 5117881024, 3663701895)
  const across = walker(sim, sim.peds[0], ACROSS, 48.81, 1)
  sim._walk(across, 0.1)
  assert.equal(across.state, 'walk', 'turned round at the end of the sidewalk')
  assert.equal(across.dir, -1)
  const own = walker(sim, sim.peds[1], OWN, 48.81, 1)
  sim._walk(own, 0.1)
  assert.equal(own.state, 'hopwait', 'the corner on this side of the road is still taken')
})

test('two corners that come out at one place are two lines, each with its own queue and its own way past the cars', () => {
  const sim = make()
  sim._fillGrid(2)
  sim.rnd = () => 0.1
  // One sidewalk's end and another's start both turn the corner onto a third, from different sides.
  const A = walkOf(481045541, 1, 320574345, 2098843817)
  const B = walkOf(589390785, -1, 2098843817, 9123592555)
  const a = walker(sim, sim.peds[0], A, 92.0, 1)
  const b = walker(sim, sim.peds[1], B, 8.23, -1)
  sim._walk(a, 0.1); sim._walk(b, 0.1)
  assert.equal(a.state, 'hopwait'); assert.equal(b.state, 'hopwait')
  assert.notEqual(a.hop.key, b.hop.key)
  assert.deepEqual(sim._cornerQ.get(a.hop.key), [a])
  assert.deepEqual(sim._cornerQ.get(b.hop.key), [b])
  // The harm: whether a car's path crosses a corner is remembered by the corner's key, so one key answered for both lines.
  // Both corners are in one box, and a car in it, out along two other links, crosses one corner and not the other.
  assert.ok(a.j >= 0, 'the corners are in a box')
  assert.equal(a.j, b.j, 'the same box')
  const mv = sim.jn.movement(linkOf(481045541, 320574345, 2098843817), 0,
    [linkOf(199898409, 2098843817, 4457679260), linkOf(448790074, 4457679260, 12728510964)], 0)
  sim.jn.crossesFoot(mv, a.hop.key, sim._hopSeg(a))          // asked about a's corner first
  sim.jn.step(b.j, b.hop.key, sim._hopSeg(b), b)              // then someone is on b's
  assert.equal(sim.jn.blockedBy(mv, sim.cars[0])?.p, b, 'the car is held for the one on the corner it crosses')
})

test('setting off round a corner from its queue, nobody jumps', () => {
  const sim = make()
  sim._fillGrid(2)
  sim.rnd = () => 0.1
  // This sidewalk's end rounds a square corner onto another: the corner's line keeps right of its own way, not the
  // sidewalk's.
  const P = walkOf(526242005, 1, 5117881024, 3663701895)
  const p = walker(sim, sim.peds[0], P, 48.81, 1)
  sim._walk(p, 0.1)
  assert.equal(p.state, 'hopwait')
  p.j = -1                                 // no cars to wait for
  sim._placePed(p, 0)
  const before = [p.x, p.z]
  sim._hopWait(p, 0.1)
  assert.equal(p.state, 'hop')
  sim._placePed(p, 0)
  assert.ok(Math.hypot(p.x - before[0], p.z - before[1]) < 0.05, `moved ${Math.hypot(p.x - before[0], p.z - before[1]).toFixed(2)} m setting off`)
})

test('at the end of a corner they wait for whoever stands where it comes out and will go, a while for a queue head, never for someone rounding a corner', () => {
  const setup = state => {
    const sim = make()
    sim._fillGrid(2)
    sim.rnd = () => 0.1
    const p = walker(sim, sim.peds[0], 2231, 92.0, 1)
    sim._walk(p, 0.1)
    Object.assign(p, { state: 'hop', j: -1 })
    sim._leaveQueue(p)
    p.hop.d = p.hop.len - 1.0
    sim._placePed(p, 0)
    const q = Object.assign(sim.peds[1], { active: true, state, placed: true, x: p.hop.to[0], y: p.hop.to[1], z: p.hop.to[2], ox: 0, oz: 0, moving: 0 })
    if (state === 'hopwait') q.hop = { key: 'h1.0>2.0' }
    const steps = n => { for (let i = 0; i < n && p.state === 'hop'; i++) { sim._fillGrid(2); sim._lines = new Map(); sim._hopStep(p, 0.1); if (p.state === 'hop') sim._placePed(p, 0.1) } }
    return { sim, p, q, steps }
  }
  // Someone waiting at a zebra there: wait, and step off once they've gone.
  const a = setup('wait')
  a.steps(50)
  assert.equal(a.p.state, 'hop', 'waits while they stand there')
  a.q.active = false
  a.steps(20)
  assert.equal(a.p.state, 'walk', 'steps off once they have gone')
  // The head of a corner's queue there, who may be waiting for cars that wait for this one: a while, then step off anyway.
  const b = setup('hopwait')
  b.steps(20)
  assert.equal(b.p.state, 'hop', 'waits a while')
  b.steps(30)
  assert.equal(b.p.state, 'walk', 'then steps off, rather than wait on someone who may be waiting on them')
  // Someone rounding a corner that comes out at the same place: don't wait at all (each would wait for the other).
  const c = setup('hop')
  c.q.hop = { key: 'h1.0>2.0', d: 0, len: 5, to: [0, 0, 0] }
  c.steps(20)
  assert.equal(c.p.state, 'walk', 'no waiting on someone rounding a corner')
})

test('stepping off a zebra onto the sidewalk, nobody jumps', () => {
  const sim = make()
  sim._fillGrid(2)
  const CID = crossingOf(526242005, 1, 526242005, -1)
  const c = net.crossings[CID]
  const len = Math.hypot(c.b[0] - c.a[0], c.b[2] - c.a[2])
  const p = Object.assign(sim.peds[0], { active: true, state: 'cross', crossing: CID, csDir: 1, csLen: len, cs: len - 0.01, xlat: 1.0, j: -1, placed: false, lat: 0, ox: 0, oz: 0 })
  sim._placePed(p, 0)
  const before = [p.x, p.z]
  sim._cross(p, 0.1)
  assert.equal(p.state, 'walk')
  sim._placePed(p, 0)
  assert.ok(Math.hypot(p.x - before[0], p.z - before[1]) < 0.25, `moved ${Math.hypot(p.x - before[0], p.z - before[1]).toFixed(2)} m stepping off`)
})

test('someone walking makes enough room from whoever stands just ahead of them and a little to the side', () => {
  const sim = make()
  const p = walker(sim, sim.peds[0], 2511, 40, 1)
  sim._placePed(p, 0)
  // Mostly ahead, a little across: stepping aside by the overlap alone leaves them still standing in each other.
  const q = Object.assign(sim.peds[1], { active: true, state: 'wait', placed: true, ox: 0, oz: 0, moving: 0 })
  q.x = p.x + p.tx * 0.35 - p.tz * 0.1
  q.z = p.z + p.tz * 0.35 + p.tx * 0.1
  sim._fillGrid(2)
  sim._separate()
  assert.ok(Math.hypot(q.x - p.x, q.z - p.z) >= PERSON_R * 2, `still ${Math.hypot(q.x - p.x, q.z - p.z).toFixed(2)} m apart`)
})

test('a car sees a queue that starts past a short piece of road', () => {
  const sim = make({ pedestrians: 0 })
  const [ahead, car] = sim.cars
  // Two short links carry the road on into a third, each with one way on.
  const AHEAD = linkOf(1272406237, 7192149674, 4418968032)
  const SHORT = linkOf(1272406237, 11815477420, 12723370518)
  sim._put(ahead, AHEAD, 1, 6, 0)
  sim._put(car, SHORT, 1, 2, 10)
  sim._stepCars(1e-6)
  sim._lead(car, sim.laneCars)
  const gap = (9.5 - 2) + 4.8 + (6 - ahead.len / 2) - car.len / 2
  assert.ok(Math.abs(sim._gap - gap) < 0.6, `gap seen ${sim._gap}, about ${gap.toFixed(1)} m in fact`)
  // And driving on, it never touches the car standing there.
  ahead.drive = 0.0001
  for (let i = 0; i < 80; i++) {
    sim.step(0.1)
    assert.ok(!rectsOverlap(rect(ahead.x, ahead.z, ahead.h, ahead.len / 2, ahead.wid / 2), rect(car.x, car.z, car.h, car.len / 2, car.wid / 2)), `touching at ${sim.t.toFixed(1)} s`)
  }
})

test('a path that crosses itself takes the next car once the one ahead is past the crossing', () => {
  const sim = make({ pedestrians: 0 })
  // A box's link, lane 1, round onto another heads south, knots, and comes back across itself heading east, 23 m on.
  const FROM = linkOf(29140969, 3790036458, 320572782)
  const ONTO = linkOf(481045543, 320572782, 4418968029)
  const mv = sim.jn.movement(FROM, 1, [ONTO], 1)
  assert.ok(mv.loops > 20 && mv.loops < mv.len, `comes back within reach of itself until ${mv.loops} m of ${mv.len.toFixed(0)}`)
  const [a, b] = sim.cars
  a.mv = mv; a.inBox = true; a.u = 20
  sim.jn.admit(a, mv)
  assert.equal(sim.jn.blockedBy(mv, b)?.car, a, 'held while the one ahead may still be where it would meet it')
  a.u = mv.loops + a.len / 2 + 2
  assert.equal(sim.jn.blockedBy(mv, b), null, 'let in once it is past')
})

test('a car too close to stop when the light turns amber goes on the amber, and is counted so', () => {
  const sim = make({ pedestrians: 0 })
  const k = linkOf(509893100, 11103996296, 5351227982)      // into a signalled box, phase 0
  const l = net.links[k]
  const sig = net.signals[l.sig]
  let t = 0
  while (signalState(sig, l.phase, t) !== SIGNAL.GREEN) t += 0.1
  while (signalState(sig, l.phase, t) === SIGNAL.GREEN) t += 0.1
  sim.t = t + 0.2                          // just turned amber
  const c = sim.cars[0]
  sim._put(c, k, 0, l.in - 10 - c.len / 2, 14)     // its front 10 m from the line at 14 m/s: it needs 40 m to stop
  assert.ok(c.mv)
  sim.jn.admit(c, c.mv)
  Object.assign(c, { granted: true, yellowGo: false, active: true })
  sim._admit()
  assert.ok(c.granted, 'still let in')
  assert.ok(c.amberGo, 'going on the amber')
  assert.equal(c.yellowGo, false, 'how it drives on is as before')
})
