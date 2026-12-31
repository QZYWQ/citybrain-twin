// Boats on the Pearl River's main channel: cruise boats, water buses and barges keeping to their side of the river,
// both ways. Pure and seeded, like the traffic sim; positions are invented, nothing here is shipping data.
// line: [[x, z, half], ...] from data/ground/river.json, scene coordinates, west to east.
// bridges: river.json's bridges (pipeline/13_river_bridges.py): where along the line each spans, and the gaps between its
// piers, as lateral offsets in the same sense a boat's offset is measured here.

export const BOAT_TYPES = [
  { key: 'cruise', length: 42, beam: 9.7, height: 8.0, speed: [3.2, 4.5] },
  { key: 'bus', length: 26, beam: 7.1, height: 5.2, speed: [5, 6.5] },
  { key: 'barge', length: 52, beam: 10.5, height: 9.5, speed: [3, 4] },
]

const APPROACH = 160          // m before a bridge over which a boat lines up for its gap
const SPACING = 30            // m kept between one boat's stern and the bow of the next going the same way
const GAP_MARGIN = 2          // m clear of a pier on either side
const HEIGHT_MARGIN = 0.5
const STOP_MARGIN = 3

export class BoatSim {
  constructor (line, { count = 16, seed = 23, bridges = [] } = {}) {
    // The channel is sampled every 50 m and turns up to 40 degrees at a sample: rounded off, so a boat well off the centre line
    // doesn't swing round a corner of it. The ends stay where they are, and bridges keep their place along it.
    this.line = smooth(line)
    this.bridges = bridges
    // Arc length along the centreline.
    this.s = [0]
    const L = this.line
    for (let i = 1; i < L.length; i++) this.s.push(this.s[i - 1] + Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]))
    this.length = this.s[this.s.length - 1]
    let r = seed
    const rnd = () => (r = r * 16807 % 2147483647) / 2147483647
    this.boats = Array.from({ length: count }, (_, i) => {
      const type = i % 5 === 0 ? 2 : i % 3 === 0 ? 1 : 0
      const t = BOAT_TYPES[type]
      const dir = i % 2 ? 1 : -1
      const speed = t.speed[0] + rnd() * (t.speed[1] - t.speed[0])
      return {
        type,
        dir,
        at: rnd() * this.length,
        // Keep right, as on a road: a share of the half-width, never closer to the bank than a third of it.
        lane: 0.18 + rnd() * 0.32,
        speed,
        v: speed,
        off: null, bridgeHold: null,
        x: 0, z: 0, h: 0,
      }
    })
    // Spread out where the seed put two of the same way together.
    for (const b of this.boats) {
      for (let tries = 0; tries < 40 && this.boats.some(o => o !== b && o.dir === b.dir && Math.abs(o.at - b.at) < (BOAT_TYPES[o.type].length + BOAT_TYPES[b.type].length) / 2 + SPACING); tries++) {
        b.at = (b.at + 137) % this.length
      }
    }
    // A random seed can place the bow inside a span. Start outside any
    // passage the boat could not enter through normal simulation.
    for (const b of this.boats) {
      const hold = this._bridgeStop(b, b.at)
      if (hold) b.at = hold.limit
    }
    this.step(0)
  }

  step (dt) {
    // Same way, same water: slow behind the boat ahead rather than sail through it. Off one end of the District, back in at
    // the other, but only once there's room there.
    for (const b of this.boats) {
      const T = BOAT_TYPES[b.type]
      let v = b.speed
      const hx = Math.cos(b.h); const hz = Math.sin(b.h)
      for (const o of this.boats) {
        if (o === b || o.dir !== b.dir) continue
        // Ahead and beside as seen from the bridge, not along the centre line, which is shorter on the inside of a bend.
        const ahead = (o.x - b.x) * hx + (o.z - b.z) * hz
        const beside = Math.abs((o.x - b.x) * -hz + (o.z - b.z) * hx)
        const need = (T.length + BOAT_TYPES[o.type].length) / 2 + SPACING
        if (ahead > 0 && ahead < need + 40 && beside < (T.beam + BOAT_TYPES[o.type].beam) / 2 + 10) {
          v = Math.min(v, ahead < need ? Math.min(o.v, Math.max(0, (ahead - need * 0.8) / 10)) : o.v)
        }
      }
      b.v = v
      let at = b.at + b.dir * v * dt
      if (at > this.length || at < 0) {
        const entry = at > this.length ? at - this.length : at + this.length
        const busy = this.boats.some(o => o !== b && o.dir === b.dir && Math.abs(o.at - entry) < (T.length + BOAT_TYPES[o.type].length) / 2 + SPACING)
        at = busy ? b.at : entry
      }
      const hold = this._bridgeStop(b, at)
      b.bridgeHold = hold?.reason ?? null
      if (hold) {
        at = hold.limit
        b.v = 0
      }
      b.at = at
      this._place(b, dt)
    }
  }

  _gap (bridge, boat, half) {
    const type = BOAT_TYPES[boat.type]
    if (!Number.isFinite(bridge.under)) return { reason: 'unknown' }
    if (bridge.under < type.height + HEIGHT_MARGIN) return { reason: 'height' }
    const nominal = half * boat.lane * boat.dir
    const halfBeam = type.beam / 2
    let best = null
    for (const [left, right] of bridge.gaps) {
      const lo = Math.max(left + halfBeam + GAP_MARGIN, -half + halfBeam)
      const hi = Math.min(right - halfBeam - GAP_MARGIN, half - halfBeam)
      if (lo > hi) continue
      const at = Math.max(lo, Math.min(hi, nominal))
      const score = Math.abs(at - nominal) + (Math.sign(at) === boat.dir ? 0 : 1000)
      if (!best || score < best.score) best = { at, score }
    }
    return best ?? { reason: 'width' }
  }

  _halfAt (station) {
    let lo = 0; let hi = this.s.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (this.s[mid] <= station) lo = mid
      else hi = mid
    }
    const fraction = (station - this.s[lo]) / Math.max(this.s[hi] - this.s[lo], 1e-6)
    return this.line[lo][2] + (this.line[hi][2] - this.line[lo][2]) * fraction
  }

  _bridgeStop (boat, next) {
    const halfLength = BOAT_TYPES[boat.type].length / 2
    let first = null
    for (const bridge of this.bridges) {
      const approach = boat.dir > 0 ? bridge.s0 : bridge.s1
      const exit = boat.dir > 0 ? bridge.s1 : bridge.s0
      const limit = Math.max(0, Math.min(this.length, approach - boat.dir * (halfLength + STOP_MARGIN)))
      if ((next - limit) * boat.dir < 0 || (boat.at - exit) * boat.dir > halfLength) continue
      const half = Number.isFinite(bridge.half) ? bridge.half : Math.min(this._halfAt(approach), this._halfAt(exit))
      const { reason } = this._gap(bridge, boat, half)
      if (reason && (!first || (limit - first.limit) * boat.dir < 0)) first = { limit, reason }
    }
    return first
  }

  // Line up at the chosen passage before the bow reaches the span.
  _offset (b, s, half) {
    const T = BOAT_TYPES[b.type]
    const nominal = half * b.lane * b.dir
    let want = nominal
    let k = 0
    for (const br of this.bridges) {
      const before = b.dir > 0 ? br.s0 - (s + T.length / 2) : (s - T.length / 2) - br.s1
      const after = b.dir > 0 ? (s - T.length / 2) - br.s1 : br.s0 - (s + T.length / 2)
      if (before > APPROACH || after > 20) continue
      const passageHalf = Number.isFinite(br.half) ? br.half : Math.min(this._halfAt(br.s0), this._halfAt(br.s1))
      const best = this._gap(br, b, passageHalf)
      if (best.reason) continue
      const w = before <= 0 ? 1 : 1 - before / APPROACH
      const ease = w * w * (3 - 2 * w)
      if (ease > k) {
        k = ease
        want = nominal + (best.at - nominal) * ease
      }
    }
    return want
  }

  _place (b, dt = 0) {
    const { line, s } = this
    let lo = 0; let hi = s.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= b.at) lo = m; else hi = m }
    const f = (b.at - s[lo]) / Math.max(s[hi] - s[lo], 1e-6)
    const a = line[lo]; const c = line[hi]
    const tx = c[0] - a[0]; const tz = c[1] - a[1]; const L = Math.hypot(tx, tz) || 1
    const half = a[2] + (c[2] - a[2]) * f
    // Right of the line's direction (-tz, tx): a boat going west to east keeps to +, the other way to -.
    const off = this._offset(b, b.at, half)
    const prev = b.off ?? off
    b.off = off
    b.x = a[0] + tx * f + (-tz / L) * off
    b.z = a[1] + tz * f + (tx / L) * off
    // Heading along the river, turned by the rate it drifts sideways toward a gap against the rate it goes ahead.
    const drift = dt > 0 ? Math.atan2((off - prev) / dt, Math.max(b.v, 1)) * b.dir : (b.drift ?? 0)
    b.drift = Math.max(-0.2, Math.min(0.2, drift))
    b.h = Math.atan2(tz * b.dir, tx * b.dir) + b.drift
  }
}

function smooth (line) {
  let p = line.map(q => [...q])
  for (let it = 0; it < 3; it++) {
    const out = [p[0]]
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i]; const b = p[i + 1]
      out.push(a.map((v, k) => v * 0.75 + b[k] * 0.25), a.map((v, k) => v * 0.25 + b[k] * 0.75))
    }
    out.push(p[p.length - 1])
    p = out
  }
  return p
}
