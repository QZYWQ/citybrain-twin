// The Demo Corridor (ADR-0021) follows the Guided Tour: what the script passes close to is in, the rest of the city isn't.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIFE_LOW, corridorIds, corridorLife } from '../src/roam/corridor.js'
import { GUIDED_TOUR } from '../src/roam/guided.js'
import { AERIAL_ROUTES } from '../src/roam/aerial.js'
import { haveGround as have, loadGround } from './ground-data.mjs'
import { refOf } from '../src/roam/building-refs.js'

test('the corridor holds what the Guided Tour passes, and moves with it', { skip: !have }, () => {
  const g = loadGround()
  const ids = corridorIds(g, GUIDED_TOUR, [AERIAL_ROUTES.river, AERIAL_ROUTES.guided])
  const ctf = g.buildingAt(574.3, -1015.4)
  assert.ok(ids.has(refOf('w301319400')), '中文堂, the building Inspected')
  assert.ok(ids.has(ctf), 'Chow Tai Fook, passed between on the axis')
  assert.ok(!ids.has(-1), 'not the Hero Model')
  assert.ok(ids.size > 40 && ids.size < 1000, `${ids.size} buildings`)
  // Far from every leg: a building in the far east of Tianhe.
  const far = g.near(3000, -2500, 400)[0]
  assert.ok(far != null && !ids.has(far))
  // Moving the walk leg moves the corridor.
  const fb = g.building(far)
  const x = fb.cx + fb.radius + 20
  const moved = GUIDED_TOUR.map(l => l.kind === 'walk' ? { ...l, from: { x, z: fb.cz, yaw: 0 }, goal: { x: x + 20, z: fb.cz, r: 5 } } : l)
  assert.ok(corridorIds(g, moved, []).has(far))
})

// ADR-0024: Pedestrians are fewest away from the corridor. corridorLife gives the share of them about round a point.
test('corridorLife: the whole share along the corridor, a low share far from it, and never more on the way out', { skip: !have }, () => {
  const g = loadGround()
  const ids = corridorIds(g, GUIDED_TOUR, [AERIAL_ROUTES.river, AERIAL_ROUTES.guided])
  const life = corridorLife(g, ids)
  const zw = g.building(refOf('w301319400'))
  assert.equal(life(zw.cx, zw.cz), 1, 'at 中文堂')
  assert.equal(life(574.3, -1015.4), 1, 'at Chow Tai Fook')
  assert.equal(life(3000, -2500), LIFE_LOW, 'the far east of Tianhe')
  // Walking straight away from 中文堂, the share only ever falls.
  let last = 1
  for (let d = 0; d <= 1500; d += 50) {
    const v = life(zw.cx + d, zw.cz + d)
    assert.ok(v <= last + 1e-9 && v >= LIFE_LOW, `${v} at ${d} m`)
    last = v
  }
})
