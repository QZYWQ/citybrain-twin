// Junction Boxes (ADR-0022). Where roads meet, a car drives a smooth path through the box, and it is let in only when that path
// conflicts with nobody already in the box, nobody on foot is crossing it, and there's room to leave on the far side.
// Pure geometry and bookkeeping on the road graph: no renderer, no time. The traffic sim owns the cars and asks this.

const CLEAR = 2.75        // m between two paths' centre lines: two buses side by side, with a hand's width to spare
const CLEAR_LONG = 4.4    // the same where a path bends and a bus or truck is on either: a long body cuts inside its path
const FOOT_CLEAR = 2.6    // m from a path's centre line to a line people walk: half a bus, and a step
const SAMPLE = 1.0        // m between the points of a path
const ZONE_MARGIN = 1.0   // m an occupant's tail must be past the conflict zone before it stops counting
const LOOP_APART = 14    // m along a path past which two cars on it can't both be following: a bus and a bus, and a gap
const NO_ZONE = Object.freeze({ hit: false })
const TURN_RIGHT = 6.5    // m of road each side of the corner that a turn's arc takes up
const TURN_LEFT = 13

export class Junctions {
  // P: the point runs; cum[k], nrm[k]: cumulative length and vertex normals along link k.
  constructor (net, P, cum, nrm) {
    this.links = net.links
    this.P = P
    this.cum = cum
    this.nrm = nrm
    this.boxes = (net.boxes ?? []).map((b, i) => ({ ...b, id: i, occ: [], feet: [], near: [] }))
    this.mvs = new Map()
    this._neighbours()
  }

  // Boxes whose ground overlaps: a long path through one can pass beside another, so each checks its neighbours too.
  _neighbours () {
    const ext = this.boxes.map(() => [Infinity, Infinity, -Infinity, -Infinity])
    const grow = (j, p) => { const e = ext[j]; e[0] = Math.min(e[0], p[0]); e[1] = Math.min(e[1], p[2]); e[2] = Math.max(e[2], p[0]); e[3] = Math.max(e[3], p[2]) }
    this.links.forEach((l, k) => {
      if (l.j0 >= 0 && l.j0 === l.j1) { for (let s = 0; s <= l.len; s += 6) grow(l.j0, this.at(k, s)); grow(l.j0, this.at(k, l.len)); return }
      if (l.j1 >= 0) for (let s = l.in; s <= l.len; s += 6) grow(l.j1, this.at(k, s))
      if (l.j0 >= 0) for (let s = 0; s <= l.out; s += 6) grow(l.j0, this.at(k, s))
    })
    const pad = CLEAR_LONG + 4
    const cells = new Map()
    ext.forEach((e, j) => {
      if (!isFinite(e[0])) return
      for (let x = Math.floor((e[0] - pad) / 100); x <= Math.floor((e[2] + pad) / 100); x++) {
        for (let z = Math.floor((e[1] - pad) / 100); z <= Math.floor((e[3] + pad) / 100); z++) {
          const key = `${x},${z}`
          if (!cells.has(key)) cells.set(key, new Set())
          cells.get(key).add(j)
        }
      }
    })
    const near = this.boxes.map(() => new Set())
    for (const set of cells.values()) {
      for (const a of set) {
        for (const b of set) {
          if (a === b) continue
          const A = ext[a]; const B = ext[b]
          if (A[0] - pad <= B[2] && B[0] - pad <= A[2] && A[1] - pad <= B[3] && B[1] - pad <= A[3]) near[a].add(b)
        }
      }
    }
    this.boxes.forEach((b, j) => { b.near = [b, ...[...near[j]].map(i => this.boxes[i])] })
  }

  // A point along link k at s, moved sideways by lateral (to the right of travel). Returns [x, y, z].
  at (k, s, lateral = 0) {
    const o = pointAlong(this.links[k], this.cum[k], this.nrm[k], this.P, s, lateral, {})
    return [o.x, o.y, o.z]
  }

  lateral (k, lane) { const l = this.links[k]; return l.off + lane * l.lw }

  // Which way a car turns going from link a into link b: -1 left, 0 straight on, 1 right, 2 back the way it came.
  turn (a, b) {
    const la = this.links[a]
    const p0 = this.at(a, la.len - 8); const p1 = this.at(a, la.len)
    const q0 = this.at(b, 0); const q1 = this.at(b, 8)
    const ix = p1[0] - p0[0]; const iz = p1[2] - p0[2]; const ox = q1[0] - q0[0]; const oz = q1[2] - q0[2]
    const n = Math.hypot(ix, iz) * Math.hypot(ox, oz) || 1
    const cross = (ix * oz - iz * ox) / n; const dot = (ix * ox + iz * oz) / n
    if (dot < -0.7) return 2
    if (Math.abs(cross) < 0.5) return 0
    // Scene z points south, so a turn that is counter-clockwise on the map is clockwise here: left when cross < 0.
    return cross < 0 ? -1 : 1
  }

  // The lane to be in on link k for a turn: left from the inside lane, right from the kerb lane, straight on keeps its lane.
  laneFor (k, turn, lane) {
    const n = this.links[k].lanes
    if (turn === -1 || turn === 2) return 0
    if (turn === 1) return n - 1
    return Math.min(lane, n - 1)
  }

  // The path from link k's box entry, in lane, through any links inside the box (path[0..-2]) to the exit link path[-1] in toLane.
  movement (k, lane, path, toLane) {
    const key = `${k}.${lane}>${path.join('.')}.${toLane}`
    let mv = this.mvs.get(key)
    if (!mv) {
      mv = this._build(k, lane, path, toLane)
      mv.key = key
      this.mvs.set(key, mv)
    }
    return mv
  }

  _build (k, lane, path, toLane) {
    const links = this.links
    const lk = links[k]
    const e = path[path.length - 1]
    const le = links[e]
    // Each piece as a straight run of offset points, then the corners between pieces found where their lines meet.
    const pieces = []
    const run = (id, s0, s1, lat) => {
      const l = links[id]; const cum = this.cum[id]
      const pts = [this.at(id, s0, lat)]
      for (let i = 1; i < l.n - 1; i++) if (cum[i] > s0 + 0.5 && cum[i] < s1 - 0.5) pts.push(this.at(id, cum[i], lat))
      pts.push(this.at(id, s1, lat))
      return pts
    }
    pieces.push(run(k, lk.in, lk.len, this.lateral(k, lane)))
    for (let i = 0; i < path.length - 1; i++) {
      const id = path[i]
      const l = links[id]
      pieces.push(run(id, 0, l.len, this.lateral(id, Math.min(lane, l.lanes - 1))))
    }
    pieces.push(run(e, 0, le.out, this.lateral(e, toLane)))
    let pts = pieces[0]
    for (let i = 1; i < pieces.length; i++) pts = joinCorner(pts, pieces[i])
    for (let it = 0; it < 3; it++) pts = chaikin(pts)
    const res = resample(pts, SAMPLE)
    let x0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let z1 = -Infinity
    for (let i = 0; i < res.pts.length; i += 3) {
      x0 = Math.min(x0, res.pts[i]); x1 = Math.max(x1, res.pts[i]); z0 = Math.min(z0, res.pts[i + 2]); z1 = Math.max(z1, res.pts[i + 2])
    }
    return {
      j: lk.j1, from: k, lane, path, to: e, toLane, pts: res.pts, cum: res.cum, len: res.len,
      bb: [x0, z0, x1, z1], conflicts: new Map(), wide: new Map(), feet: new Map(), turn: this.turn(path.length > 1 ? path[path.length - 2] : k, e),
      bends: bends(res.pts),
      ...loops(res.pts, res.cum),
    }
  }

  // Position and heading at u metres along a movement. Writes out.x, y, z, dx, dz.
  pointOn (mv, u, out) {
    const { pts, cum } = mv
    const n = cum.length
    const d = Math.max(0, Math.min(u, mv.len))
    let lo = 0; let hi = n - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m }
    const f = (d - cum[lo]) / Math.max(cum[hi] - cum[lo], 1e-4)
    const a = lo * 3; const b = hi * 3
    out.x = pts[a] + (pts[b] - pts[a]) * f
    out.y = pts[a + 1] + (pts[b + 1] - pts[a + 1]) * f
    out.z = pts[a + 2] + (pts[b + 2] - pts[a + 2]) * f
    out.dx = pts[b] - pts[a]
    out.dz = pts[b + 2] - pts[a + 2]
    return out
  }

  // Two movements conflict when vehicles on them could touch: their paths come closer than two buses can pass. Where they
  // do is the conflict zone: from aIn to aOut along a, and bIn to bOut along b. Cars on the same movement follow instead.
  // long: a bus or truck is on one of them.
  zone (a, b, long = false) {
    if (a === b) return NO_ZONE
    const clear = long && (a.bends || b.bends) ? CLEAR_LONG : CLEAR
    const cache = clear === CLEAR ? a.conflicts : a.wide
    let z = cache.get(b)
    if (z === undefined) {
      z = a.bb[0] - clear > b.bb[2] || b.bb[0] - clear > a.bb[2] || a.bb[1] - clear > b.bb[3] || b.bb[1] - clear > a.bb[3]
        ? NO_ZONE
        : zoneOf(a, b, clear)
      cache.set(b, z)
      ;(clear === CLEAR ? b.conflicts : b.wide).set(a, z.hit ? { hit: true, aIn: z.bIn, aOut: z.bOut, bIn: z.aIn, bOut: z.aOut } : NO_ZONE)
    }
    return z
  }

  conflict (a, b, long = false) { return this.zone(a, b, long).hit }

  // How far along its movement an occupant's tail has got: past the end while it's still letting go of the box on the exit
  // link, and nowhere yet if it hasn't reached the line.
  tail (o) {
    const c = o.car
    if (c.inBox && c.mv === o.mv) return c.u - c.len / 2
    if (!c.inBox && c.link === o.mv.to) return o.mv.len + (c.s - this.links[o.mv.to].out) - c.len / 2
    return -Infinity
  }

  // Whether a movement passes a line people walk along: a zebra or a corner, given as [ax, az, bx, bz].
  crossesFoot (mv, key, seg) {
    let c = mv.feet.get(key)
    if (c === undefined) {
      c = segDistance(mv.pts, seg) < FOOT_CLEAR
      mv.feet.set(key, c)
    }
    return c
  }

  // ---- Who is in a box

  // Anyone in box j whose movement conflicts with mv and who hasn't yet cleared where the two meet. Once an occupant's
  // tail is past the conflict zone it can't be touched there, so the next car may go: a car turning right follows one going
  // straight on from the same lane once their paths part, and a crossing flow goes as soon as the crossing is clear.
  blockedBy (mv, car) {
    const box = this.boxes[mv.j]
    for (const b of box.near) {
      for (const o of b.occ) {
        if (o.car === car) continue
        // A path that comes back within reach of itself: a car following another on it would meet it there, so it waits until
        // the one ahead is past the last of that, as for two paths (the wider clearance where it bends and either is long).
        if (o.mv === mv) {
          const until = mv.bends && (car.len > 6 || o.car.len > 6) ? mv.loopsWide : mv.loops
          if (until && this.tail(o) <= until + ZONE_MARGIN) return o
          continue
        }
        const z = this.zone(mv, o.mv, car.len > 6 || o.car.len > 6)
        if (z.hit && this.tail(o) <= z.bOut + ZONE_MARGIN) return o
      }
      for (const f of b.feet) if (this.crossesFoot(mv, f.key, f.seg)) return f
    }
    return null
  }

  // Whether a line people walk across box j is clear of every car in it or about to be.
  footClear (j, key, seg) {
    const box = this.boxes[j]
    if (!box) return true
    for (const b of box.near) for (const o of b.occ) if (this.crossesFoot(o.mv, key, seg)) return false
    return true
  }

  admit (car, mv) { this.boxes[mv.j].occ.push({ car, mv }) }

  release (car, j) {
    const box = this.boxes[j]
    if (!box) return
    const i = box.occ.findIndex(o => o.car === car)
    if (i >= 0) box.occ.splice(i, 1)
  }

  step (j, key, seg, p) { this.boxes[j]?.feet.push({ key, seg, p }) }

  leave (j, p) {
    const box = this.boxes[j]
    if (!box) return
    const i = box.feet.findIndex(f => f.p === p)
    if (i >= 0) box.feet.splice(i, 1)
  }

  clear () { for (const b of this.boxes) { b.occ.length = 0; b.feet.length = 0 } }
}

// Vertex normals of a run of points: to the right of travel, averaged across each bend so lanes stay parallel round it.
export function vertexNormals (l, P) {
  const n = new Float32Array(l.n * 2)
  for (let i = 0; i < l.n; i++) {
    let nx = 0; let nz = 0
    for (const [a, b] of [[i - 1, i], [i, i + 1]]) {
      if (a < 0 || b >= l.n) continue
      const dx = P[(l.a + b) * 3] - P[(l.a + a) * 3]; const dz = P[(l.a + b) * 3 + 2] - P[(l.a + a) * 3 + 2]
      const L = Math.hypot(dx, dz) || 1
      nx += -dz / L; nz += dx / L
    }
    const L = Math.hypot(nx, nz) || 1
    n[i * 2] = nx / L; n[i * 2 + 1] = nz / L
  }
  return n
}

// Where along a run of points at s, moved sideways by lateral. Writes out.x, y, z and the direction of travel dx, dz.
export function pointAlong (l, cum, nrm, P, s, lateral, out) {
  let lo = 0; let hi = l.n - 1
  const d = Math.max(0, Math.min(s, cum[hi]))
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m }
  const a = (l.a + lo) * 3; const b = (l.a + hi) * 3
  const f = (d - cum[lo]) / Math.max(cum[hi] - cum[lo], 1e-4)
  let nx = nrm[lo * 2] + (nrm[hi * 2] - nrm[lo * 2]) * f; let nz = nrm[lo * 2 + 1] + (nrm[hi * 2 + 1] - nrm[lo * 2 + 1]) * f
  const L = Math.hypot(nx, nz) || 1
  nx /= L; nz /= L
  out.dx = nz; out.dz = -nx
  out.x = P[a] + (P[b] - P[a]) * f + nx * lateral
  out.y = P[a + 1] + (P[b + 1] - P[a + 1]) * f
  out.z = P[a + 2] + (P[b + 2] - P[a + 2]) * f + nz * lateral
  return out
}

// Where the last line of a and the first line of b meet, the corner replaces their ends; parallel or crossing behind, they join.
function joinCorner (a, b) {
  const a1 = a[a.length - 2] ?? a[0]; const a2 = a[a.length - 1]
  const b1 = b[0]; const b2 = b[1] ?? b[0]
  const ux = a2[0] - a1[0]; const uz = a2[2] - a1[2]
  const vx = b2[0] - b1[0]; const vz = b2[2] - b1[2]
  const den = ux * vz - uz * vx
  const lu = Math.hypot(ux, uz) || 1; const lv = Math.hypot(vx, vz) || 1
  if (Math.abs(den) / (lu * lv) > 0.17) {
    const t = ((b1[0] - a1[0]) * vz - (b1[2] - a1[2]) * vx) / den
    const s = ((b1[0] - a1[0]) * uz - (b1[2] - a1[2]) * ux) / den
    const x = a1[0] + ux * t; const z = a1[2] + uz * t
    // The corner must lie ahead of a's last point's start and before b's second point, and near the node.
    if (t > 0.05 && s < 0.95 && Math.hypot(x - a2[0], z - a2[2]) < 30 && Math.hypot(x - b1[0], z - b1[2]) < 30) {
      // The arc starts r before the corner and ends r after it: tight to the kerb turning right, wide across the junction
      // turning left (scene z points south, so den < 0 is a left turn).
      const r = den < 0 ? TURN_LEFT : TURN_RIGHT
      const y = (a2[1] + b1[1]) / 2
      const ra = Math.min(r, Math.hypot(x - a1[0], z - a1[2]) * 0.9)
      const rb = Math.min(r, Math.hypot(b2[0] - x, b2[2] - z) * 0.9)
      return [...a.slice(0, -1), [x - ux / lu * ra, y, z - uz / lu * ra], [x, y, z], [x + vx / lv * rb, y, z + vz / lv * rb], ...b.slice(1)]
    }
  }
  return [...a, ...b]
}

// Corner cutting, ends kept: three passes turn a corner into an arc a car can follow.
function chaikin (p) {
  if (p.length < 3) return p
  const out = [p[0]]
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i]; const b = p[i + 1]
    out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25, a[2] * 0.75 + b[2] * 0.25])
    out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75, a[2] * 0.25 + b[2] * 0.75])
  }
  out.push(p[p.length - 1])
  return out
}

function resample (p, step) {
  const cum = [0]
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]))
  const len = cum[cum.length - 1]
  const n = Math.max(2, Math.ceil(len / step) + 1)
  const pts = new Float32Array(n * 3); const c = new Float32Array(n)
  let j = 0
  for (let i = 0; i < n; i++) {
    const d = len * i / (n - 1)
    while (j < cum.length - 2 && cum[j + 1] < d) j++
    const f = (d - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-6)
    for (let k = 0; k < 3; k++) pts[i * 3 + k] = p[j][k] + (p[j + 1][k] - p[j][k]) * Math.min(1, Math.max(0, f))
    c[i] = d
  }
  return { pts, cum: c, len }
}

// Whether a path turns enough that a long body would sweep inside it.
function bends (p) {
  const n = p.length / 3
  if (n < 3) return false
  const h0 = Math.atan2(p[5] - p[2], p[3] - p[0]); const h1 = Math.atan2(p[n * 3 - 1] - p[n * 3 - 4], p[n * 3 - 3] - p[n * 3 - 6])
  return Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0))) > 0.35
}

// How far along a path it last comes back within clear of itself (loops), or within the wider clearance (loopsWide), further
// on than two cars following each other on it can be apart: a knot where corners were joined, a U-turn round a narrow middle.
// 0 if it never does.
function loops (pts, cum) {
  const near = CLEAR * CLEAR; const wide = CLEAR_LONG * CLEAR_LONG
  let until = 0; let untilWide = 0
  for (let i = 0; i < pts.length; i += 3) {
    for (let j = i + 3; j < pts.length; j += 3) {
      if (cum[j / 3] - cum[i / 3] <= LOOP_APART) continue
      const d2 = (pts[i] - pts[j]) ** 2 + (pts[i + 2] - pts[j + 2]) ** 2
      if (d2 < wide) untilWide = Math.max(untilWide, cum[j / 3])
      if (d2 < near) until = Math.max(until, cum[j / 3])
    }
  }
  return { loops: until, loopsWide: untilWide }
}

// Where two paths come within clear of each other, as distances along each.
function zoneOf (a, b, clear) {
  const c2 = clear * clear
  let aIn = Infinity; let aOut = -Infinity; let bIn = Infinity; let bOut = -Infinity
  const pa = a.pts; const pb = b.pts
  for (let i = 0; i < pa.length; i += 3) {
    for (let j = 0; j < pb.length; j += 3) {
      if ((pa[i] - pb[j]) ** 2 + (pa[i + 2] - pb[j + 2]) ** 2 >= c2) continue
      const ua = a.cum[i / 3]; const ub = b.cum[j / 3]
      if (ua < aIn) aIn = ua
      if (ua > aOut) aOut = ua
      if (ub < bIn) bIn = ub
      if (ub > bOut) bOut = ub
    }
  }
  return aOut < 0 ? NO_ZONE : { hit: true, aIn, aOut, bIn, bOut }
}


function segDistance (pts, [ax, az, bx, bz]) {
  const vx = bx - ax; const vz = bz - az; const L2 = vx * vx + vz * vz || 1
  let best = Infinity
  for (let i = 0; i < pts.length; i += 3) {
    const t = Math.max(0, Math.min(1, ((pts[i] - ax) * vx + (pts[i + 2] - az) * vz) / L2))
    const d = Math.hypot(pts[i] - ax - vx * t, pts[i + 2] - az - vz * t)
    if (d < best) best = d
  }
  return best
}
