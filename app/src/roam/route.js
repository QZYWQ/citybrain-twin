// A Route: a person's own path through the District, as Waypoints flown at a chosen speed. Pure maths and data, no renderer.
// A Waypoint is { p: [x, y, z], q: [x, y, z], dwell: seconds, name }: where the camera is, what it looks at, how long it stays.

const SAMPLES_PER_SPAN = 48
const MAX_WAYPOINTS = 60
const MAX_COORD = 200000

// Centripetal Catmull-Rom through four points, at u in 0..1 between p1 and p2. Uniform Catmull-Rom overshoots and doubles
// back when Waypoints are unevenly spaced, which is how people place them; this form can't.
const cr = (p0, p1, p2, p3, u) => {
  const gap = (a, b) => Math.max(Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), 1e-3)
  const t1 = gap(p0, p1); const t2 = t1 + gap(p1, p2); const t3 = t2 + gap(p2, p3)
  const t = t1 + (t2 - t1) * u
  const mix = (a, b, ta, tb) => a.map((v, c) => (v * (tb - t) + b[c] * (t - ta)) / (tb - ta))
  const a1 = mix(p0, p1, 0, t1); const a2 = mix(p1, p2, t1, t2); const a3 = mix(p2, p3, t2, t3)
  const b1 = mix(a1, a2, 0, t2); const b2 = mix(a2, a3, t1, t3)
  return mix(b1, b2, t1, t2)
}

// Sampling by distance flown, so a chosen speed means that speed everywhere, however unevenly the Waypoints are spaced.
export function buildRoute (waypoints, { loop = false } = {}) {
  const n = waypoints.length
  if (n < 2) throw new Error('A Route needs at least two Waypoints')
  const at = (i, key) => (loop ? waypoints[(i + n) % n][key] : waypoints[Math.max(0, Math.min(n - 1, i))][key])
  const spans = loop ? n : n - 1
  const point = (span, u, key) => cr(at(span - 1, key), at(span, key), at(span + 1, key), at(span + 2, key), u)

  // Cumulative length, measured on the curve.
  const table = new Float64Array(spans * SAMPLES_PER_SPAN + 1)
  let prev = point(0, 0, 'p')
  for (let i = 1; i < table.length; i++) {
    const t = i / SAMPLES_PER_SPAN
    const span = Math.min(Math.floor(t), spans - 1)
    const cur = point(span, t - span, 'p')
    table[i] = table[i - 1] + Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2])
    prev = cur
  }
  const length = table[table.length - 1]

  const paramAt = (s) => {
    let lo = 0; let hi = table.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (table[mid] <= s) lo = mid
      else hi = mid
    }
    const f = (s - table[lo]) / Math.max(table[hi] - table[lo], 1e-9)
    return (lo + f) / SAMPLES_PER_SPAN
  }

  // Where each Waypoint falls along the Route, in metres.
  const stops = Array.from({ length: spans + (loop ? 0 : 1) }, (_, i) => table[i * SAMPLES_PER_SPAN])

  return {
    length,
    loop,
    stops,
    dwellAt: i => waypoints[i % n].dwell || 0,
    sample (s) {
      const d = loop ? ((s % length) + length) % length : Math.max(0, Math.min(length, s))
      const t = paramAt(d)
      const span = Math.min(Math.floor(t), spans - 1)
      const u = t - span
      return { p: point(span, u, 'p'), q: point(span, u, 'q'), span }
    },
  }
}

// Flying a Route: speeds up, slows for stops, and never flies faster near the ground than the eye can follow.
// On-screen speed is ground speed over altitude, so the cap follows altitude.
export class RouteRunner {
  constructor (route, { speed = 60, rampS = 2.2 } = {}) {
    this.route = route
    this.speed = speed
    this.rampS = rampS
    this.s = 0
    this.v = 0
    this.wait = route.dwellAt(0)
    this.nextStop = 1
    this.done = false
  }

  get progress () { return this.route.length ? (this.route.loop ? (this.s % this.route.length) / this.route.length : this.s / this.route.length) : 1 }

  _nextStopS () {
    const { stops, loop, length } = this.route
    // Only Waypoints with a dwell, and the end of an open Route, are stops. Others are flown straight through.
    for (let i = this.nextStop; i < this.nextStop + stops.length; i++) {
      const k = i % stops.length
      const lap = Math.floor(i / stops.length)
      const at = stops[k] + lap * length
      if (at <= this.s) continue
      if (this.route.dwellAt(k) > 0 || (!loop && k === stops.length - 1)) return { at, k }
    }
    return null
  }

  // Moves on by dt and returns the pose.
  step (dt) {
    if (this.done) return this.route.sample(this.s)
    if (this.wait > 0) {
      this.wait -= dt
      return this.route.sample(this.s)
    }
    const accel = Math.max(this.speed, 1) / this.rampS
    const here = this.route.sample(this.s)
    const altitude = Math.max(here.p[1], 1)
    let want = Math.min(this.speed, Math.max(6, altitude * 1.3))
    const stop = this._nextStopS()
    if (stop) want = Math.min(want, Math.sqrt(2 * accel * Math.max(stop.at - this.s, 0)) + 0.5)
    this.v = this.v < want ? Math.min(want, this.v + accel * dt) : Math.max(want, this.v - accel * 1.6 * dt)
    let next = this.s + this.v * dt
    if (stop && next >= stop.at) {
      next = stop.at
      this.v = 0
      this.wait = this.route.dwellAt(stop.k)
      this.nextStop = Math.floor(stop.at / Math.max(this.route.length, 1)) * this.route.stops.length + stop.k + 1
      if (!this.route.loop && stop.k === this.route.stops.length - 1) this.done = true
    }
    this.s = next
    return this.route.sample(this.s)
  }
}

// Reading a Route or set of Bookmarks from a file somebody hands you: nothing in it is trusted.
const isVec = v => Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < MAX_COORD)

export function parseRouteFile (text) {
  let data
  try { data = JSON.parse(text) } catch { throw new Error('不是有效的 JSON 文件') }
  const list = Array.isArray(data) ? data : data?.waypoints
  if (!Array.isArray(list) || list.length < 2) throw new Error('路线至少要有两个航点')
  if (list.length > MAX_WAYPOINTS) throw new Error(`航点不能超过 ${MAX_WAYPOINTS} 个`)
  const waypoints = list.map((w, i) => {
    if (!isVec(w?.p) || !isVec(w?.q)) throw new Error(`第 ${i + 1} 个航点的坐标无效`)
    const dwell = typeof w.dwell === 'number' && w.dwell > 0 ? Math.min(w.dwell, 120) : 0
    return { p: [...w.p], q: [...w.q], dwell, name: typeof w.name === 'string' ? w.name.slice(0, 40) : '' }
  })
  const speed = typeof data?.speed === 'number' && data.speed > 0 ? Math.min(data.speed, 1000) : undefined
  return { waypoints, speed, loop: data?.loop === true }
}

export function routeFile ({ waypoints, speed, loop }) {
  return JSON.stringify({
    kind: 'citybrain-twin/route',
    speed,
    loop,
    waypoints: waypoints.map(({ p, q, dwell, name }) => ({ p: p.map(v => +v.toFixed(2)), q: q.map(v => +v.toFixed(2)), dwell: dwell || 0, name: name || '' })),
  }, null, 2)
}
