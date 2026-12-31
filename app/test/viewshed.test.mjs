// Seam 1 of slice 5 (docs/specs/iter5-slice-5.md): the 2.5D ray, without DOM, three or network.
// Observer in scene coordinates (x east, y up, z = -north), yaw 0 = north, positive toward east.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_VFOV, HFOV_MAX, HFOV_MIN, viewshedPoint } from '../src/analysis/viewshed.js'

const flat = () => 0
const obs = (extra = {}) => ({ x: 0, y: 10, z: 0, yaw: Math.PI / 2, hfov: 80, vfov: DEFAULT_VFOV, distance: 500, ...extra })
const at = (x, y, z) => ({ x, y, z })
const wall = (id = 1, x0 = 10, x1 = 12, roof = 30, ground = 0) => ({
  id,
  ground,
  roof,
  ring: [[x0, -50], [x1, -50], [x1, 50], [x0, 50]],
})
const run = (o, t, footprints = [], groundAt = flat, extra = {}) => viewshedPoint({ observer: o, target: t, footprints, groundAt, ...extra })

test('with nothing in the way the target is visible', () => {
  const r = run(obs(), at(100, 0, 0))
  assert.equal(r.inRange, true)
  assert.equal(r.visible, true)
  assert.equal(r.blockedBy, null)
})

test('a wall taller than the sight line blocks; one below it does not', () => {
  const blocked = run(obs({ y: 2 }), at(20, 0, 0), [wall(7, 10, 12, 30)])
  assert.equal(blocked.visible, false)
  assert.equal(blocked.blockedBy, 7)

  const low = run(obs({ y: 2 }), at(20, 0, 0), [wall(7, 10, 12, 0.5)])
  assert.equal(low.visible, true)
  assert.equal(low.blockedBy, null)
})

test('a target on a building does not get blocked by that same building', () => {
  const r = run(obs({ y: 26 }), at(11, 30, 0), [wall(7, 10, 12, 30)])
  assert.equal(r.visible, true)
  assert.equal(r.blockedBy, null)
})

test('ground that rises above the sight line blocks it', () => {
  const groundAt = x => (x >= 5 ? 5 : 0)
  const r = run(obs({ y: 2 }), at(20, 5, 0), [], groundAt)
  assert.equal(r.visible, false)
  assert.equal(r.blockedBy, 'ground')
})

test('a target outside the distance or the view is no result at all', () => {
  const far = run(obs({ distance: 50 }), at(60, 0, 0))
  assert.equal(far.inRange, false)
  assert.equal(far.visible, null)

  const behind = run(obs(), at(-100, 0, 0))
  assert.equal(behind.inRange, false)

  const above = run(obs({ y: 0, vfov: 50 }), at(100, 100, 0))
  assert.equal(above.inRange, false)
})

test('the horizontal view is what hfov says, either side of the heading', () => {
  const wide = run(obs({ yaw: 0, hfov: 60 }), at(100 * Math.sin(Math.PI / 6), 10, -100 * Math.cos(Math.PI / 6)))
  assert.equal(wide.inRange, true, '30 degrees off a 60 degree view is the edge')
  const past = run(obs({ yaw: 0, hfov: 60 }), at(100 * Math.sin(0.53), 10, -100 * Math.cos(0.53)))
  assert.equal(past.inRange, false, '30.4 degrees is past it')
})

test('the boundary distance tells a point just outside the occlusion from one well outside it', () => {
  const fps = [wall(7, 10, 12, 30)]
  const near = run(obs({ y: 2 }), at(13, 0, 0), fps, flat, { boundaryCap: 4, followGround: true })
  assert.equal(near.visible, false)
  assert.ok(Math.abs(near.boundaryDistance - 3) < 0.2, `near boundary ${near.boundaryDistance}`)

  const deep = run(obs({ y: 2 }), at(30, 0, 0), fps, flat, { boundaryCap: 4, followGround: true })
  assert.equal(deep.visible, false)
  assert.equal(deep.boundaryDistance, 4)
})

test('a visible point has a boundary distance too, and the two sides agree', () => {
  const fps = [wall(7, 10, 12, 30)]
  const visible = run(obs({ y: 2 }), at(9, 0, 0), fps, flat, { boundaryCap: 4, followGround: true })
  assert.equal(visible.visible, true)
  assert.ok(Math.abs(visible.boundaryDistance - 1) < 0.2, `visible boundary ${visible.boundaryDistance}`)
})

test('hfov limits are the panel\'s and the vertical view is fixed', () => {
  assert.ok(HFOV_MIN >= 40 && HFOV_MAX <= 120 && HFOV_MIN < HFOV_MAX)
  assert.equal(DEFAULT_VFOV, 50)
})

test('a sight line that grazes a roof is on the boundary even when it is far sideways', () => {
  // The eye is 3 m up, the wall's roof 0.5 m; the line to a point 20 m out passes 1.5 m over the roof.
  const r = run(obs({ y: 3 }), at(20, 0, 0), [wall(7, 10, 12, 0.5)], flat, { boundaryCap: 3 })
  assert.equal(r.visible, true)
  assert.ok(r.boundaryDistance <= 1.05, 'grazing clearance ' + r.boundaryDistance)
})
