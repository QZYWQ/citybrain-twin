// The demo corridor (ADR-0021): the buildings a visitor on the Guided Tour comes close to, which get the detailed
// façade. Computed from the script itself, so moving a leg moves the detail with it. Pure: Ground in, ids out.
import { buildRoute } from './route.js'

export function corridorIds (ground, legs, routes, { reach = 150, step = 10, below = 120 } = {}) {
  const ids = new Set()
  const around = (x, z) => { for (const id of ground.near(x, z, reach)) ids.add(id) }
  for (const leg of legs) {
    if (leg.kind === 'walk' || leg.kind === 'street') {
      const { from, goal } = leg
      const L = Math.hypot(goal.x - from.x, goal.z - from.z)
      for (let d = 0; d <= L; d += step) around(from.x + (goal.x - from.x) * d / L, from.z + (goal.z - from.z) * d / L)
    } else if (leg.kind === 'inspect') {
      const b = ground.building(leg.building)
      if (b) around(b.cx, b.cz)
    } else if (leg.kind === 'below') {
      around(leg.stand.x, leg.stand.z)
    }
  }
  // From the air, only what rises to within `below` metres of the craft is seen close enough to need it.
  for (const r of routes) {
    const route = buildRoute(r.waypoints, { loop: r.loop })
    for (let s = 0; s <= route.length; s += step * 2) {
      const p = route.sample(s).p
      for (const id of ground.near(p[0], p[2], reach)) if (ground.roof(id) > p[1] - below) ids.add(id)
    }
  }
  ids.delete(-1)                 // the Hero Model has its own material
  return ids
}

// How many Pedestrians are about round (x, z), as a share of all of them (ADR-0024): the whole share within `full` metres of
// a corridor building, falling to `low` by `sparse`. Kept few on purpose, and fewest where the Guided Tour doesn't go.
export const LIFE_LOW = 0.35

export function corridorLife (ground, ids, { full = 200, sparse = 500, low = LIFE_LOW } = {}) {
  const at = []
  for (const id of ids) { const b = ground.building(id); if (b) at.push(b.cx, b.cz, b.radius) }
  return (x, z) => {
    let d = Infinity
    for (let i = 0; i < at.length; i += 3) d = Math.min(d, Math.hypot(x - at[i], z - at[i + 1]) - at[i + 2])
    if (d <= full) return 1
    if (d >= sparse) return low
    return low + (1 - low) * (sparse - d) / (sparse - full)
  }
}
