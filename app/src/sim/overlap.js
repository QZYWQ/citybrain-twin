// Do two movers touch? Footprints in plan, at one height band: vehicles and boats as oriented rectangles, people as circles.
// Pure, for the tests and scripts/mover-scan.mjs, which count the frames where anything overlaps (stop-line 4 of iteration 3).

export const PERSON_R = 0.22      // m: shoulders seen from above
const BAND = 2.5                  // m: a road over another (a bridge, a flyover) isn't a collision

// A rectangle: centre x, z, heading h (radians, along +x when 0), half length a, half width b.
export function rect (x, z, h, a, b) { return { x, z, c: Math.cos(h), s: Math.sin(h), a, b } }

// Separating axes: the four edge normals. Overlap must be deeper than tol to count, so a touch at the paint isn't a crash.
export function rectsOverlap (p, q, tol = 0.05) {
  const dx = q.x - p.x; const dz = q.z - p.z
  for (const [ux, uz] of [[p.c, p.s], [-p.s, p.c], [q.c, q.s], [-q.s, q.c]]) {
    const rp = Math.abs(p.a * (p.c * ux + p.s * uz)) + Math.abs(p.b * (-p.s * ux + p.c * uz))
    const rq = Math.abs(q.a * (q.c * ux + q.s * uz)) + Math.abs(q.b * (-q.s * ux + q.c * uz))
    if (Math.abs(dx * ux + dz * uz) > rp + rq - tol) return false
  }
  return true
}

export function circleRect (x, z, r, q) {
  const dx = x - q.x; const dz = z - q.z
  const lx = dx * q.c + dz * q.s; const lz = -dx * q.s + dz * q.c
  const cx = Math.max(-q.a, Math.min(q.a, lx)); const cz = Math.max(-q.b, Math.min(q.b, lz))
  return Math.hypot(lx - cx, lz - cz) < r - 0.02
}

// Every overlap among the sim's cars and people this instant, by kind, with a few examples for the log.
// cars: { x, y, z, h, len, wid }, peds: { x, y, z, active }
export function trafficOverlaps (cars, peds = [], { cell = 12, examples = 8 } = {}) {
  const out = { carCar: 0, carPed: 0, pedPed: 0, examples: [] }
  const grid = new Map()
  const key = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`
  const rects = cars.map(c => rect(c.x, c.z, c.h, c.len / 2, c.wid / 2))
  cars.forEach((c, i) => {
    const k = key(c.x, c.z)
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(i)
  })
  const near = (x, z) => {
    const cx = Math.floor(x / cell); const cz = Math.floor(z / cell)
    const list = []
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) list.push(...(grid.get(`${cx + a},${cz + b}`) ?? []))
    return list
  }
  cars.forEach((c, i) => {
    for (const j of near(c.x, c.z)) {
      if (j <= i || Math.abs(cars[j].y - c.y) > BAND) continue
      if (rectsOverlap(rects[i], rects[j])) {
        out.carCar++
        if (out.examples.length < examples) out.examples.push({ kind: 'car-car', a: i, b: j, x: +c.x.toFixed(1), z: +c.z.toFixed(1) })
      }
    }
  })
  const live = peds.filter(p => p.active)
  for (const p of live) {
    for (const j of near(p.x, p.z)) {
      if (Math.abs(cars[j].y - p.y) > BAND) continue
      if (circleRect(p.x, p.z, PERSON_R, rects[j])) {
        out.carPed++
        if (out.examples.length < examples) out.examples.push({ kind: 'car-ped', car: j, x: +p.x.toFixed(1), z: +p.z.toFixed(1) })
      }
    }
  }
  const pg = new Map()
  live.forEach((p, i) => {
    const k = key(p.x, p.z)
    if (!pg.has(k)) pg.set(k, [])
    pg.get(k).push(i)
  })
  live.forEach((p, i) => {
    const cx = Math.floor(p.x / cell); const cz = Math.floor(p.z / cell)
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (const j of pg.get(`${cx + a},${cz + b}`) ?? []) {
          if (j <= i) continue
          const q = live[j]
          if (Math.abs(q.y - p.y) < BAND && Math.hypot(q.x - p.x, q.z - p.z) < PERSON_R * 2) {
            out.pedPed++
            if (out.examples.length < examples) out.examples.push({ kind: 'ped-ped', x: +p.x.toFixed(1), z: +p.z.toFixed(1), states: [p.state, q.state] })
          }
        }
      }
    }
  })
  return out
}
