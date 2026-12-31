import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRoute, parseRouteFile, routeFile, RouteRunner } from '../src/roam/route.js'

const wp = (x, y, z, dwell = 0) => ({ p: [x, y, z], q: [x + 100, 0, z], dwell })
// High enough that altitude never limits the speed.
const LINE = [wp(0, 500, 0), wp(500, 500, 0), wp(1000, 500, 0)]
const fly = (runner, seconds, dt = 1 / 30) => { let pose; for (let t = 0; t < seconds; t += dt) pose = runner.step(dt); return pose }

test('a Route goes through every Waypoint', () => {
  const r = buildRoute([wp(0, 100, 0), wp(300, 150, 200), wp(900, 80, -100), wp(1200, 300, 400)])
  r.stops.forEach((s, i) => {
    const { p } = r.sample(s)
    const want = [[0, 100, 0], [300, 150, 200], [900, 80, -100], [1200, 300, 400]][i]
    p.forEach((v, c) => assert.ok(Math.abs(v - want[c]) < 1e-6, `waypoint ${i} axis ${c}: ${v}`))
  })
})

test('sampling is even by distance, however uneven the Waypoints', () => {
  const r = buildRoute([wp(0, 300, 0), wp(50, 300, 0), wp(1000, 300, 0), wp(1050, 300, 0)])
  const step = r.length / 200
  for (let i = 0; i < 200; i++) {
    const a = r.sample(i * step).p; const b = r.sample((i + 1) * step).p
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    assert.ok(Math.abs(d - step) < step * 0.06, `step ${i}: ${d} against ${step}`)
  }
})

test('a Route needs two Waypoints', () => {
  assert.throws(() => buildRoute([wp(0, 0, 0)]))
})

test('the runner holds the chosen speed, ramps up from rest and stops at the end', () => {
  const r = buildRoute(LINE)
  const run = new RouteRunner(r, { speed: 50 })
  fly(run, 6)
  assert.ok(Math.abs(run.v - 50) < 1e-6, `cruise ${run.v}`)
  fly(run, 40)
  assert.ok(run.done)
  assert.ok(Math.abs(run.s - r.length) < 1e-6, `${run.s} of ${r.length}`)
  assert.equal(run.v, 0)
})

test('a higher speed takes proportionally less time', () => {
  const time = speed => {
    const run = new RouteRunner(buildRoute(LINE), { speed })
    let t = 0
    while (!run.done && t < 500) { run.step(1 / 30); t += 1 / 30 }
    return t
  }
  const slow = time(25); const fast = time(100)
  assert.ok(slow > fast * 3, `${slow.toFixed(1)} s against ${fast.toFixed(1)} s`)
})

test('it only ever moves forward', () => {
  const run = new RouteRunner(buildRoute(LINE, { loop: true }), { speed: 80 })
  let last = -1
  for (let i = 0; i < 2000; i++) {
    run.step(1 / 30)
    assert.ok(run.s >= last)
    last = run.s
  }
})

test('near the ground it slows to what the eye can follow', () => {
  const low = buildRoute([wp(0, 12, 0), wp(600, 12, 0), wp(1200, 12, 0)])
  const run = new RouteRunner(low, { speed: 200 })
  fly(run, 8)
  assert.ok(run.v <= 12 * 1.3 + 1e-6, `${run.v} m/s at 12 m`)
})

test('a dwell stops the camera at its Waypoint for that long', () => {
  const r = buildRoute([wp(0, 500, 0), wp(500, 500, 0, 3), wp(1000, 500, 0)])
  const run = new RouteRunner(r, { speed: 80 })
  let t = 0
  while (run.wait <= 0 && t < 60) { run.step(1 / 30); t += 1 / 30 }
  assert.ok(Math.abs(run.s - r.stops[1]) < 1e-6, `stopped at ${run.s}, Waypoint at ${r.stops[1]}`)
  assert.equal(run.v, 0)
  const at = run.s
  fly(run, 2.5)
  assert.equal(run.s, at)
  fly(run, 1.5)
  assert.ok(run.s > at)
  fly(run, 30)
  assert.ok(run.done)
})

test('a dwell on the first Waypoint holds before it sets off', () => {
  const run = new RouteRunner(buildRoute([wp(0, 500, 0, 2), wp(500, 500, 0)]), { speed: 80 })
  fly(run, 1.5)
  assert.equal(run.s, 0)
  fly(run, 1.5)
  assert.ok(run.s > 0)
})

test('a loop never finishes and comes back round', () => {
  const r = buildRoute([wp(0, 500, 0), wp(500, 500, 500), wp(0, 500, 1000), wp(-500, 500, 500)], { loop: true })
  const run = new RouteRunner(r, { speed: 150 })
  fly(run, r.length / 150 * 2.5)
  assert.ok(!run.done)
  assert.ok(run.s > r.length * 2)
  const a = r.sample(0).p; const b = r.sample(r.length).p
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6)
})

test('a loop with a dwell keeps stopping there, lap after lap', () => {
  const r = buildRoute([wp(0, 500, 0, 1), wp(500, 500, 500), wp(0, 500, 1000)], { loop: true })
  const run = new RouteRunner(r, { speed: 200 })
  let stopsSeen = 0; let was = false
  for (let i = 0; i < 30 * 60; i++) {
    run.step(1 / 30)
    const waiting = run.wait > 0
    if (waiting && !was) stopsSeen++
    was = waiting
  }
  assert.ok(stopsSeen >= 3, `${stopsSeen} stops`)
})

test('a Route file survives the round trip', () => {
  const out = parseRouteFile(routeFile({ waypoints: [{ ...wp(1, 2, 3, 4), name: '甲' }, wp(5, 6, 7)], speed: 90, loop: true }))
  assert.equal(out.speed, 90)
  assert.equal(out.loop, true)
  assert.deepEqual(out.waypoints[0].p, [1, 2, 3])
  assert.equal(out.waypoints[0].dwell, 4)
  assert.equal(out.waypoints[0].name, '甲')
})

test('a bad Route file is refused, with a reason', () => {
  assert.throws(() => parseRouteFile('nonsense'), /JSON/)
  assert.throws(() => parseRouteFile('[]'), /两个航点/)
  assert.throws(() => parseRouteFile(JSON.stringify([wp(0, 0, 0)])), /两个航点/)
  assert.throws(() => parseRouteFile(JSON.stringify([wp(0, 0, 0), { p: [1, 2], q: [0, 0, 0] }])), /第 2 个/)
  assert.throws(() => parseRouteFile(JSON.stringify([wp(0, 0, 0), { p: [1, 2, 'x'], q: [0, 0, 0] }])), /第 2 个/)
  assert.throws(() => parseRouteFile('[{"p":[0,0,0],"q":[0,0,0]},{"p":[1e308,0,0],"q":[0,0,0]}]'), /第 2 个/)
  assert.throws(() => parseRouteFile(JSON.stringify(Array.from({ length: 61 }, () => wp(0, 0, 0)))), /不能超过/)
})

test('whatever a file claims, dwell and speed stay within reason', () => {
  const out = parseRouteFile(JSON.stringify({ speed: 1e9, waypoints: [{ ...wp(0, 0, 0), dwell: 1e9, name: 'x'.repeat(500) }, { ...wp(1, 1, 1), dwell: -5 }] }))
  assert.equal(out.speed, 1000)
  assert.equal(out.waypoints[0].dwell, 120)
  assert.equal(out.waypoints[0].name.length, 40)
  assert.equal(out.waypoints[1].dwell, 0)
})
