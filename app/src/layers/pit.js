// The geometry of a cut: its walls and floor, the works around its rim, and for a Cross-Section the true ends of the Pipes.
// Plain arrays in, plain arrays out. underground.js turns them into meshes. See ADR-0014.

// A point of the cut, from its own axes (u along hx, v along hz) to scene x, z.
export function cutPoint ({ x, z, angle = 0 }, u, v) {
  const c = Math.cos(angle); const s = Math.sin(angle)
  return [x + u * c - v * s, z + u * s + v * c]
}

// Walls and floor. Normals face into the cut.
export function shellGeometry (spec) {
  const { hx, hz, depth, ground } = spec
  const P = [cutPoint(spec, -hx, -hz), cutPoint(spec, hx, -hz), cutPoint(spec, hx, hz), cutPoint(spec, -hx, hz)]
  const top = ground + 0.32
  const bot = ground - depth
  const pos = []; const nor = []; const idx = []
  for (let i = 0; i < 4; i++) {
    const a = P[i]; const b = P[(i + 1) % 4]
    const n0 = pos.length / 3
    const nx = -(b[1] - a[1]); const nz = b[0] - a[0]; const l = Math.hypot(nx, nz) || 1
    for (const [p, y] of [[a, bot], [b, bot], [b, top], [a, top]]) { pos.push(p[0], y, p[1]); nor.push(nx / l, 0, nz / l) }
    idx.push(n0, n0 + 1, n0 + 2, n0, n0 + 2, n0 + 3)
  }
  const nf = pos.length / 3
  for (const p of P) { pos.push(p[0], bot, p[1]); nor.push(0, 1, 0) }
  idx.push(nf, nf + 2, nf + 1, nf, nf + 3, nf + 2)
  return { pos, nor, idx }
}

// A small builder for solid parts with a colour on each vertex.
function parts () {
  const pos = []; const nor = []; const col = []; const idx = []
  const quad = (a, b, c, d, n, color) => {
    const k = pos.length / 3
    for (const p of [a, b, c, d]) { pos.push(...p); nor.push(...n); col.push(...color) }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3)
  }
  // A beam running from (ax, az) to (bx, bz), width w, between heights y0 and y1.
  const beam = (ax, az, bx, bz, w, y0, y1, color, caps = false) => {
    const dx = bx - ax; const dz = bz - az; const l = Math.hypot(dx, dz) || 1
    const ox = -dz / l * w / 2; const oz = dx / l * w / 2
    const A = [ax + ox, az + oz]; const B = [bx + ox, bz + oz]; const C = [bx - ox, bz - oz]; const D = [ax - ox, az - oz]
    const v = (p, y) => [p[0], y, p[1]]
    quad(v(A, y1), v(B, y1), v(C, y1), v(D, y1), [0, 1, 0], color)
    quad(v(B, y0), v(A, y0), v(A, y1), v(B, y1), [ox / (w / 2), 0, oz / (w / 2)], color)
    quad(v(D, y0), v(C, y0), v(C, y1), v(D, y1), [-ox / (w / 2), 0, -oz / (w / 2)], color)
    if (caps) {
      quad(v(C, y0), v(B, y0), v(B, y1), v(C, y1), [dx / l, 0, dz / l], color)
      quad(v(A, y0), v(D, y0), v(D, y1), v(A, y1), [-dx / l, 0, -dz / l], color)
    }
  }
  return { pos, nor, col, idx, quad, beam }
}

const CONCRETE = [0.42, 0.41, 0.39]
const HAZARD = [0.8, 0.55, 0.05]
const RAIL_A = [0.8, 0.26, 0.05]
const RAIL_B = [0.85, 0.85, 0.82]
const STAFF_A = [0.72, 0.08, 0.06]
const STAFF_B = [0.9, 0.9, 0.87]

// The rim beam, guard rail and a survey staff, so the cut reads as a real work site with a real scale.
export function worksGeometry (spec) {
  const { hx, hz, depth, ground } = spec
  const g = parts()
  const top = ground + 0.32
  const P = [cutPoint(spec, -hx, -hz), cutPoint(spec, hx, -hz), cutPoint(spec, hx, hz), cutPoint(spec, -hx, hz)]
  let nearSide = -1
  if (spec.section) {
    const s = Math.sin(spec.angle ?? 0); const c = Math.cos(spec.angle ?? 0)
    nearSide = spec.section.nx * -s + spec.section.nz * c > 0 ? 2 : 0
  }
  for (let i = 0; i < 4; i++) {
    const a = P[i]; const b = P[(i + 1) % 4]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const dx = (b[0] - a[0]) / l; const dz = (b[1] - a[1]) / l
    const ox = -dz; const oz = dx                // into the cut
    // Capping beam, sitting on the edge.
    g.beam(a[0] - ox * 0.3 - dx * 0.6, a[1] - oz * 0.3 - dz * 0.6, b[0] - ox * 0.3 + dx * 0.6, b[1] - oz * 0.3 + dz * 0.6, 0.6, ground - 0.1, top + 0.12, CONCRETE)
    // A hazard stripe along it, facing up.
    g.beam(a[0] - ox * 0.08 - dx * 0.3, a[1] - oz * 0.08 - dz * 0.3, b[0] - ox * 0.08 + dx * 0.3, b[1] - oz * 0.08 + dz * 0.3, 0.1, top + 0.12, top + 0.13, HAZARD)
    // A Cross-Section is looked into from one side, and a rail there would stand in the way.
    if (nearSide === i) continue
    // Guard rail, set back from the edge. Posts every 2.5 m, two rails.
    const rx = -ox * 0.5; const rz = -oz * 0.5
    const n = Math.max(1, Math.round(l / 2.5))
    for (let k = 0; k <= n; k++) {
      const f = k / n
      const px = a[0] + (b[0] - a[0]) * f + rx; const pz = a[1] + (b[1] - a[1]) * f + rz
      g.beam(px - 0.03, pz, px + 0.03, pz, 0.06, top, top + 1.15, k % 2 ? RAIL_A : RAIL_B, true)
    }
    g.beam(a[0] + rx, a[1] + rz, b[0] + rx, b[1] + rz, 0.05, top + 1.05, top + 1.15, RAIL_A)
    g.beam(a[0] + rx, a[1] + rz, b[0] + rx, b[1] + rz, 0.05, top + 0.55, top + 0.63, RAIL_B)
  }
  // Survey staff at the far corner: alternate colours every half metre, from the floor to the surface.
  const [sx, sz] = staffPoint(spec)
  for (let i = 0; i * 0.5 < depth + 0.4; i++) {
    const y1 = ground + 0.4 - i * 0.5
    g.beam(sx - 0.06, sz, sx + 0.06, sz, 0.12, Math.max(y1 - 0.5, ground - depth), y1, i % 2 ? STAFF_A : STAFF_B, true)
  }
  return g
}

// The staff stands in the corner furthest from the viewer, where nothing hides it. spec.far = [u sign, v sign].
export function staffPoint (spec) {
  const [a, b] = spec.far ?? [-1, -1]
  return cutPoint(spec, a * (spec.hx - 0.25), b * (spec.hz - 0.25))
}

// Where a Pipe meets the plane a Cross-Section is cut on, and how the circle looks on that plane.
// A Pipe that crosses at an angle shows an ellipse, as a real saw cut would.
export function pipeEnd (hit, section) {
  const { px, pz, nx, nz, stub } = section
  // Pipe direction in scene x, z.
  const dx = hit.dir[0]; const dz = -hit.dir[1]
  const along = dx * nx + dz * nz              // how squarely it meets the plane
  if (Math.abs(along) < 0.2) return null       // nearly parallel: it doesn't show as a section
  const r = hit.dn / 2000
  const t = stub / along
  const x = hit.x + dx * t; const z = -hit.y + dz * t
  return {
    x, y: hit.z, z, r,
    stretch: 1 / Math.abs(along),               // how far the ellipse reaches along the plane, per unit of radius
    wall: Math.max(0.012, r * wallRatio(hit.material)),
    // Position along the wall itself, for cutting the hole it passes through.
    onWall: { a: (hit.x - px) * -nz + (-hit.y - pz) * nx, y: hit.z },
  }
}

function wallRatio (material) {
  if (material === '钢筋混凝土' || material === '混凝土管块') return 0.16
  if (material === 'HDPE' || material === 'PE' || material === 'PVC') return 0.09
  return 0.06
}

// Hollow ends: a ring on the cut plane, drawn to the Pipe's true outside diameter and wall thickness.
export function endRings (hits, section, colorOf) {
  const g = parts()
  const { nx, nz } = section
  const tx = -nz; const tz = nx                 // along the plane
  const N = 40
  for (const h of hits) {
    const e = pipeEnd(h, section)
    if (!e) continue
    const c = colorOf(h.layer)
    const ring = (r0, r1, shift, color) => {
      for (let i = 0; i < N; i++) {
        const a0 = i / N * Math.PI * 2; const a1 = (i + 1) / N * Math.PI * 2
        const at = (r, a) => [
          e.x + tx * Math.cos(a) * r * e.stretch + nx * shift,
          e.y + Math.sin(a) * r,
          e.z + tz * Math.cos(a) * r * e.stretch + nz * shift,
        ]
        g.quad(at(r0, a0), at(r1, a0), at(r1, a1), at(r0, a1), [nx, 0, nz], color)
      }
    }
    ring(Math.max(e.r - e.wall, 0.001), e.r, 0.002, c)
  }
  return g
}

// Dimension marks, the way a section drawing has them: an I-beam across each Pipe's diameter, and a plumb line from its
// crown up to the surface. Both are the true lengths the labels state.
export function dimensionGeometry (hits, section) {
  const g = parts()
  const { nx, nz, ground } = section
  const tx = -nz; const tz = nx
  const white = [1, 1, 1]
  for (const h of hits) {
    const e = pipeEnd(h, section)
    if (!e) continue
    const lift = 0.03
    const ax = e.x + tx * (e.r * e.stretch + 0.12) + nx * lift; const az = e.z + tz * (e.r * e.stretch + 0.12) + nz * lift
    const tick = 0.05
    const line = (x0, z0, x1, z1, y0, y1) => g.beam(x0, z0, x1, z1, 0.022, y0, y1, white, true)
    line(ax, az, ax + 0.001, az + 0.001, e.y - e.r, e.y + e.r)
    line(ax - tx * tick, az - tz * tick, ax + tx * tick, az + tz * tick, e.y + e.r - 0.011, e.y + e.r + 0.011)
    line(ax - tx * tick, az - tz * tick, ax + tx * tick, az + tz * tick, e.y - e.r - 0.011, e.y - e.r + 0.011)
    const crown = e.y + e.r
    const surface = h.ground ?? ground
    const bx = e.x + nx * lift; const bz = e.z + nz * lift
    // Dashed: it isn't an object, it's a measurement.
    for (let y = crown + 0.05; y < surface; y += 0.24) line(bx, bz, bx + 0.001, bz + 0.001, y, Math.min(y + 0.13, surface))
  }
  return g
}

// Holes in the section wall, one per Pipe that passes through it: [a along the wall, y, radius along, radius up].
export function wallHoles (hits, section, max = 24) {
  const out = []
  for (const h of hits) {
    const e = pipeEnd(h, section)
    if (e && out.length < max) out.push([e.onWall.a, e.onWall.y, e.r * e.stretch, e.r])
  }
  return out
}
