// Simulated traffic: cars that follow each other, obey signals and take turns through junctions, and pedestrians who keep to
// their side and wait for them (ADR-0015, ADR-0022). Rules on the real road graph, deterministic for a seed and a sequence of
// steps. No renderer here. No traffic data is implied.
//
// A car's s is where its centre is along its link, and its length reaches half each way. Where roads meet it leaves its link at
// the box entry, follows a movement through the Junction Box (u along it), and joins the exit link at its box exit.
import { Junctions, pointAlong, vertexNormals } from './junction.js'

const GRID = 200                  // metres, for finding what's near a point
const MAX_STEP = 0.1              // seconds; a longer frame is split up, so a stall can't push a car through a queue
const MAX_FRAME = 1.0             // and a very long one is just dropped
const YELLOW = 3
const ALL_RED = 2

// Car following: the Intelligent Driver Model.
const ACCEL = 1.6
const BRAKE = 2.4
const MIN_GAP = 2.4
const HEADWAY = 1.15
const GIVE_UP = 90                // s held at one box before a car turns off out of sight (it can't in plain view)
const LOOK_ON = 80                // m a car looks along the road for the next one ahead, past short pieces of it
const FAR_EVERY = 6               // cars far from where anyone is looking are stepped in turn, a sixth of them a frame

// People
const PED_GAP = 0.9               // m kept to whoever walks ahead in the same direction
const SLOT = 0.7                  // m between people waiting at a zebra
const PERSONAL = 0.5              // m: closer than this, someone is in the way
const SIDE = 0.95                 // m either side of a sidewalk's centre line that people walk in
const QUEUE = 6                   // people who'll wait at one corner; the next turns back
const STUCK = 3                   // s someone stands hemmed in before they turn round
const LAND_WAIT = 60              // s at most someone waits at the end of a corner, in the road, for its way off to clear
const NUDGE = 0.8                 // m at most that someone off a sidewalk is drawn aside to make room (_separate)

export const SIGNAL = { RED: 0, YELLOW: 1, GREEN: 2 }

export function makeRandom (seed) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
}

// What a phase of a controller shows at time t.
export function signalState (sig, phase, t) {
  const [g0, g1] = sig.split
  const c = ((t + sig.offset) % sig.cycle + sig.cycle) % sig.cycle
  const span0 = g0 + YELLOW + ALL_RED
  if (c < span0) {
    if (phase === 1) return SIGNAL.RED
    return c < g0 ? SIGNAL.GREEN : c < g0 + YELLOW ? SIGNAL.YELLOW : SIGNAL.RED
  }
  if (phase === 0) return SIGNAL.RED
  const d = c - span0
  return d < g1 ? SIGNAL.GREEN : d < g1 + YELLOW ? SIGNAL.YELLOW : SIGNAL.RED
}

export const KIND_LENGTH = [4.5, 4.8, 11.5, 8.5]      // car, SUV, bus, truck
export const KIND_WIDTH = [1.8, 1.9, 2.5, 2.4]
// About half the vehicles stay around wherever the camera is looking. Spread evenly, a few thousand over the whole District would
// leave any street you actually look at empty.
const NEAR_SHARE = 0.3
// The least radius vehicles gather in round where someone is looking. Closer and more of them, and the roads round the view
// jam: at 550 m with 60%, under a tenth of the cars within 300 m were moving; at 800 m with 30%, up to two in five.
export const GATHER_MIN = 800

export class TrafficSim {
  constructor (net, points, { cars = 1200, pedestrians = 800, seed = 7 } = {}) {
    this.net = net
    this.P = points
    this.rnd = makeRandom(seed)
    this.t = 0
    this.links = net.links
    this.signals = net.signals
    this.obstacle = null
    this.blocked = new Map()         // link -> where it's blocked, in metres along
    this.carFocus = null
    this.focus = null
    this.stats = { admitted: 0, gaveUp: 0 }          // for scripts/mover-scan.mjs

    // Cumulative lengths let a position be turned into world coordinates quickly.
    this.cum = this.links.map(l => this._cum(l))
    this.nrm = this.links.map(l => vertexNormals(l, points))
    this.jn = new Junctions(net, points, this.cum, this.nrm)
    this.linkGrid = new Map()
    this.links.forEach((l, k) => {
      const mid = (l.a + (l.n >> 1)) * 3
      const key = `${Math.floor(this.P[mid] / GRID)},${Math.floor(this.P[mid + 2] / GRID)}`
      if (!this.linkGrid.has(key)) this.linkGrid.set(key, [])
      this.linkGrid.get(key).push(k)
    })
    this.walkCum = net.walks.map(w => this._cum(w))
    this.walkNrm = net.walks.map(w => vertexNormals(w, points))
    this._initCars(cars)
    this.pedCount = pedestrians
    this._initPeds(pedestrians)
  }

  _cum (l) {
    const c = new Float32Array(l.n)
    const P = this.P
    for (let i = 1; i < l.n; i++) {
      const a = (l.a + i - 1) * 3; const b = (l.a + i) * 3
      c[i] = c[i - 1] + Math.hypot(P[b] - P[a], P[b + 2] - P[a + 2])
    }
    return c
  }

  // ---- Cars

  _initCars (count) {
    const links = this.links
    let total = 0
    this.spawnWeights = links.map(l => {
      total += l.len * l.lanes * (l.cls <= 2 ? 2.6 : l.cls === 3 ? 1.9 : l.cls === 4 ? 1.3 : 0.5)
      return total
    })
    this.spawnTotal = total
    const n = Math.min(count, Math.floor(links.reduce((s, l) => s + l.len * l.lanes, 0) / 16))
    this.cars = new Array(n)
    this.laneCars = new Map()
    for (let i = 0; i < n; i++) {
      const r = this.rnd()
      const kind = r < 0.68 ? 0 : r < 0.9 ? 1 : r < 0.95 ? 2 : 3
      this.cars[i] = {
        id: i, kind, len: KIND_LENGTH[kind], wid: KIND_WIDTH[kind], drive: 0.86 + this.rnd() * 0.26,
        link: 0, lane: 0, s: 0, v: 0, a: 0, path: null, after: null, mv: null, granted: false, inBox: false, u: 0, hold: -1, holdUntil: 0,
        x: 0, y: 0, z: 0, h: 0, braking: 0, waited: 0, held: 0, placed: false, near: i < n * NEAR_SHARE,
      }
      this._respawn(this.cars[i])
    }
    // A warm-up so a fresh city already has queues at its lights rather than evenly scattered cars.
    for (let i = 0; i < 300; i++) this._stepCars(0.2)
    this.t = 0
    for (const c of this.cars) this._place(c, true)
  }

  _pickLink () {
    const r = this.rnd() * this.spawnTotal
    let lo = 0; let hi = this.spawnWeights.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.spawnWeights[mid] < r) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  _laneKey (link, lane) { return link * 16 + lane }

  _laneList (k, lane) {
    const key = this._laneKey(k, lane)
    let list = this.laneCars.get(key)
    if (!list) { list = []; this.laneCars.set(key, list) }
    return list
  }

  // Whether a car of length len fits on link k, lane, centred at s, between the boxes at either end and clear of everyone.
  _fits (k, lane, s, len) {
    const l = this.links[k]
    if (l.j0 >= 0 && l.j0 === l.j1) return false           // inside a box: nobody is placed there
    if (!l.next.length) return false                       // nor on the way into a dead end
    if (s - len / 2 < l.out + 1 || s + len / 2 > l.in - 1) return false
    const b = this.blocked.get(k)
    if (b != null && s + len / 2 > b - 2) return false
    return !(this.laneCars.get(this._laneKey(k, lane)) ?? []).some(o => Math.abs(o.s - s) < (o.len + len) / 2 + 5)
  }

  _put (c, k, lane, s, v) {
    this._leave(c)
    c.link = k; c.lane = lane; c.s = s; c.v = v
    c.inBox = false; c.u = 0; c.granted = false; c.mv = null; c.hold = -1
    c.waited = 0; c.held = 0; c.placed = false
    c.path = this._choosePath(k)
    c.after = null
    this._plan(c)
    // Counted straight away, so the next car placed this step sees it.
    const list = this._laneList(k, lane)
    if (!list.length) (this._lanesUsed ?? (this._lanesUsed = [])).push(list)
    list.push(c)
  }

  // Lets go of any box this car was in or waiting for.
  _leave (c) {
    if (c.mv && (c.granted || c.inBox)) this.jn.release(c, c.mv.j)
    if (c.hold >= 0) this.jn.release(c, c.hold)
    c.hold = -1
    c.granted = false
  }

  // Somewhere with room, and not in front of whoever is watching: a car shouldn't appear out of nothing in plain view.
  _respawn (c) {
    for (let tries = 0; tries < 40; tries++) {
      const k = this._pickLink()
      if (this.blocked.has(k)) continue
      const l = this.links[k]
      const lane = Math.floor(this.rnd() * l.lanes)
      const s = this.rnd() * l.len
      if (!this._fits(k, lane, s, c.len)) continue
      if (tries < 25 && this.focus && this.focus.r > 0) {
        const a = (l.a + (l.n >> 1)) * 3
        if (Math.hypot(this.P[a] - this.focus.x, this.P[a + 2] - this.focus.z) < 350) continue
      }
      this._put(c, k, lane, s, 0)
      return true
    }
    return false
  }

  // Vehicles gather within r of here. The wider the view, the further they spread.
  setCarFocus (x, z, r) {
    this.carFocus = { x, z, r }
  }

  // Into a road near the focus, out past the middle of the view where it's less likely to be noticed arriving.
  _bringNear (c, { x, z, r } = this.carFocus) {
    for (let tries = 0; tries < 16; tries++) {
      const a = this.rnd() * Math.PI * 2
      const d = r * (0.25 + 0.75 * Math.sqrt(this.rnd()))
      const list = this.linkGrid.get(`${Math.floor((x + Math.cos(a) * d) / GRID)},${Math.floor((z + Math.sin(a) * d) / GRID)}`)
      if (!list?.length) continue
      const k = list[Math.floor(this.rnd() * list.length)]
      const l = this.links[k]
      if (this.blocked.has(k) || (l.cls >= 5 && this.rnd() < 0.7)) continue
      const lane = Math.floor(this.rnd() * l.lanes)
      const s = this.rnd() * l.len
      if (!this._fits(k, lane, s, c.len)) continue
      this._put(c, k, lane, s, l.v * 0.5)
      return true
    }
    return false
  }

  _gatherNear () {
    const f = this.carFocus
    if (!f) return
    const far = Math.max(350, Math.min(700, f.r * 0.55))
    const probes = this.monitorFocus
    const watches = c => probes?.some(p => Math.hypot(c.x - p.x, c.z - p.z) < 320)
    for (const c of this.cars) c.far = c.placed && Math.hypot(c.x - f.x, c.z - f.z) > far && !watches(c)
    let moved = 0
    for (const c of this.cars) {
      if (!c.near || moved >= 60 || c.inBox || c.granted || c.hold >= 0) continue
      // A small share of the existing fleet serves the additional lenses while someone is watching.
      const portion = c.id % 14
      const probe = portion < (probes?.length ?? 0) ? probes[portion] : null
      const focus = probe ? { x: probe.x, z: probe.z, r: 185 } : f
      const l = this.links[c.link]
      const a = (l.a + (l.n >> 1)) * 3
      if (Math.hypot(this.P[a] - focus.x, this.P[a + 2] - focus.z) > focus.r * 1.2 && this._bringNear(c, focus)) moved++
    }
  }

  // The links a car takes from the end of link k: through its box to an exit link, or straight onto the next where the road
  // simply carries on. Traffic prefers to stay on roads at least as big as the one it's on.
  _choosePath (k) {
    const links = this.links
    const j = links[k].j1
    const path = []
    let cur = k
    for (let hop = 0; hop < 6; hop++) {
      const options = links[cur].next.filter(o => !path.includes(o) && o !== k)
      if (!options.length) break
      // Nobody turns into a dead end they'd have to give up at, or into road works, if there's another way.
      const open = options.filter(o => !this.blocked.has(o) && links[o].next.length)
      const usable = open.length ? open : options.filter(o => !this.blocked.has(o))
      const from = usable.length ? usable : options
      let total = 0
      const cls = links[k].cls
      const weights = from.map(o => { total += links[o].cls <= cls ? 3 : 1; return total })
      const r = this.rnd() * total
      const nxt = from[weights.findIndex(w => w >= r)]
      path.push(nxt)
      const n = links[nxt]
      // Still inside the box: carry on choosing until the path leaves it.
      if (j >= 0 && n.j0 === j && n.j1 === j) { cur = nxt; continue }
      return path
    }
    return null
  }

  // The movement through the box at the end of the car's link, ending in the lane that suits the turn after it.
  _plan (c) {
    c.mv = null
    const l = this.links[c.link]
    if (!c.path || l.j1 < 0 || (l.j0 === l.j1)) return
    const exit = c.path[c.path.length - 1]
    c.after = this._choosePath(exit)
    const el = this.links[exit]
    const turnAfter = c.after && el.j1 >= 0 ? this.jn.turn(exit, c.after[0]) : 0
    const toLane = this.jn.laneFor(exit, turnAfter, Math.min(c.lane, el.lanes - 1))
    c.mv = this.jn.movement(c.link, c.lane, c.path, toLane)
  }

  // How much room is left on the exit lane past the box, for a car about to enter it behind those already going that way.
  _exitRoom (mv, c) {
    const el = this.links[mv.to]
    const list = this.laneCars.get(this._laneKey(mv.to, mv.toLane)) ?? []
    let tail = el.len
    for (const o of list) tail = Math.min(tail, o.s - o.len / 2)
    const b = this.blocked.get(mv.to)
    if (b != null) tail = Math.min(tail, b)
    let need = c.len + MIN_GAP
    for (const o of this.jn.boxes[mv.j].occ) if (o.car !== c && o.mv.to === mv.to && o.mv.toLane === mv.toLane && (o.car.inBox || o.car.granted)) need += o.car.len + MIN_GAP
    // Room now, not room hoped for: a car let in behind a queue would stop in the box and block everyone crossing it.
    return tail - el.out >= need
  }

  // Box entries: who asks, who may go. Higher priority goes first: the bigger road, then whoever has waited longest.
  _admit () {
    const asks = []
    for (const c of this.cars) {
      if (c.inBox || !c.mv || !c.active) continue
      const l = this.links[c.link]
      const toLine = l.in - (c.s + c.len / 2)
      if (c.granted) {
        // A car that hasn't reached the line stops for a light that changed against it, if it still can.
        if (l.sig >= 0 && toLine > 0) {
          const st = signalState(this.signals[l.sig], l.phase, this.t)
          if (st === SIGNAL.RED || (st === SIGNAL.YELLOW && c.v * c.v / (2 * BRAKE) < toLine - 0.5 && !c.yellowGo)) {
            this.jn.release(c, c.mv.j)
            c.granted = false
          } else if (st === SIGNAL.YELLOW) {
            // Too close to stop: it goes on the amber. Its front is over the line before the red; a far car, stepped in turn,
            // may only have its middle there after, which mover-scan counts as going on the amber by this.
            c.amberGo = true
          }
        }
        continue
      }
      if (toLine > c.v * c.v / (2 * BRAKE) + 4 + c.v) continue
      if (l.sig >= 0) {
        const st = signalState(this.signals[l.sig], l.phase, this.t)
        if (st === SIGNAL.RED) continue
        if (st === SIGNAL.YELLOW && c.v * c.v / (2 * BRAKE) < toLine) continue
        c.yellowGo = st === SIGNAL.YELLOW
      } else c.yellowGo = false
      c.amberGo = false
      asks.push(c)
    }
    asks.sort((a, b) => (this.links[a.link].cls * 100 - a.held) - (this.links[b.link].cls * 100 - b.held) || a.id - b.id)
    const pending = new Map()      // box -> movements that asked first and couldn't go yet
    for (const c of asks) {
      const mv = c.mv
      const before = pending.get(mv.j)
      let ok = !this.jn.blockedBy(mv, c)
      if (ok && before) ok = !before.some(m => m !== mv && this.jn.conflict(mv, m))
      if (ok) ok = this._exitRoom(mv, c)
      if (ok) {
        this.jn.admit(c, mv)
        c.granted = true
        this.stats.admitted++
      } else {
        if (!pending.has(mv.j)) pending.set(mv.j, [])
        pending.get(mv.j).push(mv)
      }
    }
  }

  // The car ahead: sets this._gap (between bumpers) and this._lv (its speed).
  _lead (c, lanes) {
    const l = this.links[c.link]
    const half = c.len / 2
    if (c.inBox) {
      const mv = c.mv
      let best = null
      for (const o of this.jn.boxes[mv.j].occ) {
        const d = o.car
        if (d === c || o.mv !== mv || !d.inBox || d.u <= c.u) continue
        if (!best || d.u < best.u) best = d
      }
      if (best) return this._ret(best.u - best.len / 2 - (c.u + half), best.v)
      return this._exitLead(mv, mv.len - c.u, half)
    }
    const list = lanes.get(this._laneKey(c.link, c.lane))
    const i = c._i
    if (i < list.length - 1) {
      const d = list[i + 1]
      return this._ret(d.s - d.len / 2 - (c.s + half), d.v)
    }
    // Whoever entered the box from this lane may still have their tail behind the line.
    let entered = null
    if (l.j1 >= 0) {
      for (const o of this.jn.boxes[l.j1].occ) {
        const d = o.car
        if (d !== c && d.inBox && o.mv.from === c.link && o.mv.lane === c.lane && (!entered || d.u < entered.u)) entered = d
      }
    }
    const behind = entered ? l.in + entered.u - entered.len / 2 - (c.s + half) : Infinity
    if (c.mv) {
      if (!c.granted) {
        const wall = l.in - 0.3 - (c.s + half)
        return behind < wall ? this._ret(behind, entered.v) : this._ret(wall, 0)
      }
      const mv = c.mv
      let last = null
      for (const o of this.jn.boxes[mv.j].occ) {
        const d = o.car
        if (d !== c && o.mv === mv && d.inBox && (!last || d.u < last.u)) last = d
      }
      if (last) return this._ret(l.in - c.s + last.u - last.len / 2 - half, last.v)
      this._exitLead(mv, l.in - c.s + mv.len, half)
      return behind < this._gap ? this._ret(behind, entered.v) : undefined
    }
    if (l.j1 >= 0 && !(l.j0 === l.j1)) return this._ret(l.in - 0.3 - (c.s + half), 0)      // nowhere to go from here
    if (c.path?.length && !(l.j0 >= 0 && l.j0 === l.j1)) {
      // The road carries on: the first car along it. Where the map cut a road into short pieces, each with one way on, the
      // car looks on through them, or it drives into a queue that starts two pieces ahead.
      let k = c.path[0]; let lane = c.lane; let dist = l.len - c.s
      for (let hop = 0; hop < 6 && (hop === 0 || dist < LOOK_ON); hop++) {
        const n = this.links[k]
        lane = Math.min(lane, n.lanes - 1)
        const ahead = lanes.get(this._laneKey(k, lane))
        if (ahead?.length) return this._ret(dist + ahead[0].s - ahead[0].len / 2 - half, ahead[0].v)
        if (n.j1 >= 0 || n.next.length !== 1) break
        dist += n.len; k = n.next[0]
      }
    }
    return this._ret(Infinity, 0)
  }

  // The last car on a movement's exit lane, seen from dist before the box exit.
  _exitLead (mv, dist, half) {
    const el = this.links[mv.to]
    const list = this.laneCars.get(this._laneKey(mv.to, mv.toLane))
    if (list?.length) {
      const d = list[0]
      return this._ret(dist + d.s - el.out - d.len / 2 - half, d.v)
    }
    return this._ret(Infinity, 0)
  }

  _ret (gap, v) { this._gap = gap; this._lv = v }

  // Cars near the focus step dt. Those far from it take turns, one group a frame, each by the time since its last step: the
  // cost spreads evenly over frames instead of landing on one. last: this is the frame's last sub-step, where turns are taken.
  _stepCars (dtNear, last = true) {
    const frame = this._frame ?? 0
    for (const c of this.cars) {
      c.active = !c.far || (last && (c.id + frame) % FAR_EVERY === 0)
      c.dt = c.far ? Math.min(0.5, this.t - (c.lastT ?? this.t - dtNear)) : dtNear
      if (c.active) c.lastT = this.t
    }
    const lanes = this.laneCars
    const used = this._lanesUsed ?? (this._lanesUsed = [])
    for (const list of used) list.length = 0
    used.length = 0
    for (const c of this.cars) {
      if (c.inBox) continue
      const list = this._laneList(c.link, c.lane)
      if (!list.length) used.push(list)
      list.push(c)
    }
    for (const list of used) {
      if (list.length > 1) list.sort((a, b) => a.s - b.s)
      for (let i = 0; i < list.length; i++) list[i]._i = i
    }
    this._admit()

    for (const c of this.cars) {
      if (!c.active) continue
      const dt = c.dt
      c.stepped = true
      const l = this.links[c.link]
      this._lead(c, lanes)
      let gap = this._gap; let leadV = this._lv
      // A cut in the road is a stationary obstacle.
      const block = c.inBox ? null : this.blocked.get(c.link)
      if (block != null && c.s < block && block - (c.s + c.len / 2) < gap) { gap = block - (c.s + c.len / 2); leadV = 0 }

      const v0 = (c.inBox ? Math.min(l.v, 9) : l.v) * c.drive
      const free = 1 - (c.v / Math.max(v0, 0.1)) ** 4
      let a = ACCEL * free
      if (gap < 1e8) {
        const want = MIN_GAP + Math.max(0, c.v * HEADWAY + c.v * (c.v - leadV) / (2 * Math.sqrt(ACCEL * BRAKE)))
        a -= ACCEL * (want / Math.max(gap - 0.1, 0.05)) ** 2
      }
      a = Math.max(-7, Math.min(a, ACCEL))
      c.a = a
      c.v = Math.max(0, c.v + a * dt)
      // However it's computed, nobody drives through what's in front of them.
      const room = Math.max(gap - 0.2, 0)
      c.step = Math.min(c.v * dt, room)
      if (c.v * dt > room) c.v = Math.min(c.v, leadV)
      c.braking = a < -0.5 || c.v < 0.05 ? 1 : 0
      c.waited = c.v < 0.05 && block != null ? c.waited + dt : 0
      c.held = c.v < 0.05 && !c.inBox ? c.held + dt : 0
    }
    for (const c of this.cars) if (c.active) this._advance(c)
  }

  _advance (c) {
    const l = this.links[c.link]
    if (c.inBox) {
      c.u += c.step
      if (c.u < c.mv.len) return
      // Out of the box, onto the exit link. The box is let go once the car's tail has cleared it.
      const mv = c.mv
      const over = c.u - mv.len
      c.link = mv.to; c.lane = mv.toLane; c.s = this.links[mv.to].out + over
      c.inBox = false; c.granted = false
      c.hold = mv.j; c.holdUntil = this.links[mv.to].out + c.len / 2 + 0.5
      c.path = c.after ?? this._choosePath(c.link)
      this._plan(c)
      return
    }
    c.s += c.step
    if (c.hold >= 0 && c.s >= c.holdUntil) { this.jn.release(c, c.hold); c.hold = -1 }
    if (c.waited > 6 || (c.held > GIVE_UP && !this._inView(c)) || (c.held > 4 && !l.next.length && l.j1 >= 0)) { this.stats.gaveUp++; this._respawn(c); return }
    if (c.mv) {
      if (c.granted && c.s >= l.in) { c.inBox = true; c.u = c.s - l.in }
      return
    }
    if (l.j1 >= 0 && c.s + c.len / 2 >= l.in - 0.6) { this._respawn(c); return }
    if (c.s < l.len) return
    if (!c.path?.length) { this._respawn(c); return }
    // The road carries on: the same lane on the next link.
    c.s -= l.len
    c.link = c.path[0]
    c.lane = Math.min(c.lane, this.links[c.link].lanes - 1)
    c.path = this._choosePath(c.link)
    this._plan(c)
  }

  _inView (c) {
    const f = this.carFocus ?? this.focus
    return f && Math.hypot(c.x - f.x, c.z - f.z) < 450
  }

  // Where a car is drawn: on its link, or on its path through a box. Heading eases a little where a road bends between points.
  _place (c, snap = false, dt = 0) {
    const o = this._tmp ?? (this._tmp = {})
    if (c.inBox) this.jn.pointOn(c.mv, c.u, o)
    else pointAlong(this.links[c.link], this.cum[c.link], this.nrm[c.link], this.P, c.s, this.jn.lateral(c.link, c.lane), o)
    c.x = o.x; c.y = o.y; c.z = o.z
    const target = Math.atan2(o.dz, o.dx)
    if (snap || !c.placed) { c.h = target; c.placed = true; return }
    let dh = target - c.h
    dh = Math.atan2(Math.sin(dh), Math.cos(dh))
    c.h += dh * (1 - Math.exp(-dt * 8))
  }

  // Where along walk i at s, moved sideways by lateral.
  _walkAt (i, s, out, lateral = 0) { return pointAlong(this.walks[i], this.walkCum[i], this.walkNrm[i], this.P, s, lateral, out) }

  // ---- Pedestrians

  _initPeds (count) {
    this.walks = this.net.walks
    this.crossings = this.net.crossings
    this.crossSeg = this.crossings.map(c => [c.a[0], c.a[2], c.b[0], c.b[2]])
    this.waiting = this.crossings.map(() => [[], []])         // which places are taken by people waiting at each end
    this._onWalk = new Map()
    this._cornerQ = new Map()                                  // who waits at each corner, first first
    this._lines = new Map()                                    // who is on each zebra or corner, each way
    this.peds = new Array(this.walks.length ? count : 0)
    // Walk ends whose corner lands across the road a zebra crosses right there: the corner would cut over beside the zebra,
    // against its light, through those using it. Where there's a zebra, people cross by it.
    this.overZebra = new Set()
    const at = {}
    this.walks.forEach((w, i) => {
      for (const end of [0, 1]) {
        const corner = end ? w.cornerEnd : w.cornerStart
        const cid = w.cross[end]
        if (cid < 0 || !Array.isArray(corner)) continue
        const c = this.crossings[cid]
        const near = i === c.wa ? c.a : c.b; const far = i === c.wa ? c.b : c.a
        const nw = this.walks[corner[0]]
        this._walkAt(corner[0], (nw.t ?? [0, nw.len])[corner[1]], at)
        if (Math.hypot(at.x - far[0], at.z - far[2]) < Math.hypot(at.x - near[0], at.z - near[2])) this.overZebra.add(i * 2 + end)
      }
    })
    // A grid of walks, so people can be placed around wherever the camera is.
    this.grid = new Map()
    this.walks.forEach((w, i) => {
      const mid = (w.a + (w.n >> 1)) * 3
      const key = `${Math.floor(this.P[mid] / 200)},${Math.floor(this.P[mid + 2] / 200)}`
      if (!this.grid.has(key)) this.grid.set(key, [])
      this.grid.get(key).push(i)
    })
    for (let i = 0; i < this.peds.length; i++) {
      this.peds[i] = {
        id: i, walk: 0, s: 0, dir: 1, speed: 1.05 + this.rnd() * 0.55, pace: 0, state: 'walk', crossing: -1, cs: 0, csLen: 1, csDir: 1, slot: 0,
        keep: 0.3 + this.rnd() * 0.4, lat: 0, xlat: 0.5, tx: 1, tz: 0, hop: null, j: -1, phase: this.rnd() * 6.28, look: this.rnd(), x: 0, y: 0, z: 0, h: 0, ox: 0, oz: 0, hold: 0, moving: 1, active: false,
      }
    }
    this.focus = { x: 0, z: 0, r: 450 }
  }

  // People are only simulated around where someone is looking.
  setFocus (x, z, r = 450) {
    this.focus.x = x; this.focus.z = z; this.focus.r = r
  }

  // life(x, z): the share of the people who may be about round the focus, 0 to 1 (ADR-0024). Unset, all of them.
  setLife (fn) { this.life = fn }

  _spawnPed (p) {
    const { x, z, r } = this.focus
    const cells = Math.ceil(r / 200)
    const cx = Math.floor(x / 200); const cz = Math.floor(z / 200)
    for (let tries = 0; tries < 12; tries++) {
      const list = this.grid.get(`${cx + Math.floor(this.rnd() * (2 * cells + 1)) - cells},${cz + Math.floor(this.rnd() * (2 * cells + 1)) - cells}`)
      if (!list?.length) continue
      const wi = list[Math.floor(this.rnd() * list.length)]
      const w = this.walks[wi]
      const [t0, t1] = w.t ?? [0, w.len]
      const s = t0 + 1 + this.rnd() * Math.max(t1 - t0 - 2, 0)
      const o = this._walkAt(wi, s, this._tmp ?? (this._tmp = {}))
      if (Math.hypot(o.x - x, o.z - z) > r) continue
      if (this.obstacle && this.obstacle(o.x, o.z)) continue
      if (this._crowded(p, o.x, o.z, 1)) continue          // not into a crowd, nor on top of anyone
      const dir = this.rnd() < 0.5 ? 1 : -1
      if ((this._onWalk.get(wi) ?? []).some(q => Math.abs(q.s - s) < 2 && q.dir === dir)) continue
      this._unhook(p)
      p.walk = wi; p.s = s; p.dir = dir; p.lat = dir * p.keep
      p.state = 'walk'; p.active = true; p.crossing = -1; p.hop = null; p.ox = 0; p.oz = 0
      p.placed = false
      // Where they'll be drawn, at once, so whoever is placed after them this step keeps clear of them too.
      const g = this._walkAt(wi, s, this._tmp, p.lat); p.x = g.x; p.y = g.y; p.z = g.z
      this._gridAdd(p)
      return
    }
    this._unhook(p)
    p.active = false
  }

  // Lets go of a zebra or a corner this person was standing at or crossing.
  _unhook (p) {
    if (p.state === 'wait' && p.crossing >= 0) this.waiting[p.crossing][p.slotEnd][p.slot] = false
    if (p.state === 'hopwait' && p.hop) this._leaveQueue(p)
    if ((p.state === 'cross' || p.state === 'hop') && p.j >= 0) this.jn.leave(p.j, p)
    p.j = -1
  }

  _stepPeds (dt) {
    const f = this.focus
    // Who walks each walk, for keeping a step behind whoever is ahead.
    const on = this._onWalk
    for (const list of on.values()) list.length = 0
    for (const list of this._lines.values()) list.length = 0
    this._fillGrid(2)
    for (const p of this.peds) {
      if (!p.active) continue
      const key = p.state === 'walk' ? p.walk : p.state === 'cross' ? `c${p.crossing}.${p.csDir}` : p.state === 'hop' ? this._hopKey(p) : null
      if (key == null) continue
      const map = p.state === 'walk' ? on : this._lines
      let list = map.get(key)
      if (!list) { list = []; map.set(key, list) }
      list.push(p)
    }
    // Only the first `cap` people are placed again. Those past it walk on until they leave the range or finish, so a lower
    // share thins the street without anyone vanishing in view.
    const cap = this.life ? Math.round(this.peds.length * this.life(f.x, f.z)) : this.peds.length
    for (const p of this.peds) {
      if (!p.active) { if (p.id >= cap) continue; this._spawnPed(p); if (!p.active) continue }
      if (Math.hypot(p.x - f.x, p.z - f.z) > f.r + 80 && p.state === 'walk') {
        if (p.id >= cap) { this._unhook(p); p.active = false; continue }
        this._spawnPed(p); if (!p.active) continue
      }
      if (p.state === 'walk') this._walk(p, dt)
      else if (p.state === 'wait') this._wait(p)
      else if (p.state === 'cross') this._cross(p, dt)
      else if (p.state === 'hopwait') this._hopWait(p, dt)
      else this._hopStep(p, dt)
    }
  }

  // A grid of everyone active, by where they were last drawn: cells of size m, lists reused from frame to frame.
  _fillGrid (size) {
    const grid = this._pgrid ?? (this._pgrid = new Map())
    const used = this._pgridUsed ?? (this._pgridUsed = [])
    for (const list of used) list.length = 0
    used.length = 0
    this._cell = size
    for (const p of this.peds) if (p.active && p.placed) this._gridAdd(p)
  }

  _gridAdd (p) {
    const k = Math.floor(p.x / this._cell) * 65536 + Math.floor(p.z / this._cell)
    let list = this._pgrid.get(k)
    if (!list) { list = []; this._pgrid.set(k, list) }
    if (!list.length) this._pgridUsed.push(list)
    list.push(p)
  }

  // Everyone near a point. The array returned is reused: read it before asking again.
  _near (x, z) {
    const out = this._nearOut ?? (this._nearOut = [])
    out.length = 0
    const size = this._cell
    const cx = Math.floor(x / size); const cz = Math.floor(z / size)
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const list = this._pgrid.get((cx + a) * 65536 + cz + b)
        if (list) for (let i = 0; i < list.length; i++) out.push(list[i])
      }
    }
    return out
  }

  // Turning round, step over to the other side of the sidewalk at once (drifting across, they'd meet everyone following them
  // head-on), unless someone is there: then they stay put and drift across as there's room.
  _turn (p) {
    p.dir = -p.dir
    const lat = p.dir * p.keep
    if (p.placed) {
      const o = this._walkAt(p.walk, p.s, this._tmp ?? (this._tmp = {}), lat)
      if (this._crowded(p, o.x, o.z, PERSONAL)) return
    }
    p.lat = lat
  }

  // Whether anyone but p (and, given only, only those only(q) picks) stands within r of (x, z).
  _crowded (p, x, z, r, only) {
    for (const q of this._near(x, z)) if (q !== p && Math.hypot(q.x - x, q.z - z) < r && (!only || only(q))) return true
    return false
  }

  // Whether someone is in p's way going (tx, tz): within a step ahead, and closer to the line than PERSONAL; not anyone
  // skip(q) says to pass.
  _blocked (p, tx, tz, skip) {
    for (const q of this._near(p.x, p.z)) {
      if (q === p || (skip && skip(q))) continue
      const rx = q.x - p.x; const rz = q.z - p.z
      const ahead = rx * tx + rz * tz
      if (ahead > 0 && ahead < PED_GAP && Math.abs(rx * -tz + rz * tx) < PERSONAL) return true
    }
    return false
  }

  // Onto walk i from the point (x, z) near s0 on it, where they are drawn now (with any step aside, _separate): where along
  // it and how far to its right that is. Stepping from a zebra or a corner onto the sidewalk, nobody jumps.
  _land (p, i, s0, x, z) {
    const w = this.walks[i]
    const [t0, t1] = w.t ?? [0, w.len]
    const o = this._walkAt(i, s0, this._tmp ?? (this._tmp = {}))
    const L = Math.hypot(o.dx, o.dz) || 1
    const tx = o.dx / L; const tz = o.dz / L
    x += p.ox; z += p.oz
    const rx = x - o.x; const rz = z - o.z
    p.walk = i
    p.s = Math.max(t0, Math.min(t1, s0 + rx * tx + rz * tz))
    p.lat = Math.max(-SIDE, Math.min(SIDE, rx * -tz + rz * tx))
    // Past the end of the sidewalk or its side, what's left over is a step aside that eases away. More than a step is a zebra
    // the map ends off its sidewalk's walkable part: they jump the rest, as they did before.
    this._walkAt(i, p.s, o, p.lat)
    this._offset(p, x - o.x, z - o.z)
  }

  // Draws p off where the sim has them by (ox, oz), at most NUDGE: a step aside that eases away (_placePed).
  _offset (p, ox, oz) {
    const o = Math.hypot(ox, oz)
    if (o > NUDGE) { ox *= NUDGE / o; oz *= NUDGE / o }
    p.ox = ox; p.oz = oz
  }

  _walk (p, dt) {
    p.moving = 1
    const w = this.walks[p.walk]
    // Keep to the right; a step behind whoever is ahead going the same way; round anyone standing or coming the other way.
    let pace = p.speed
    let dodge = 0
    if (p.placed) {
      const tx = p.tx * p.dir; const tz = p.tz * p.dir
      for (const q of this._near(p.x, p.z)) {
        if (q === p) continue
        const rx = q.x - p.x; const rz = q.z - p.z
        const ahead = rx * tx + rz * tz
        const side = rx * -tz + rz * tx                     // > 0: q is on p's right
        if (ahead <= 0 || ahead > PED_GAP + 0.6 || Math.abs(side) > PERSONAL) continue
        if ((q.state === 'walk' || q.state === 'hopwait') && q.walk === p.walk && q.dir === p.dir) {
          pace = Math.min(pace, ahead < PED_GAP ? 0 : q.pace)
        } else {
          dodge = side > 0 ? -1 : 1
          pace = Math.min(pace, ahead < PERSONAL ? 0 : p.speed * 0.5)
        }
      }
    }
    // Lateral moves are in walk terms: + is to the right of the walk's own direction; p's right is p.dir * that.
    if (dodge) {
      const next = p.lat + p.dir * dodge * dt * 1.2
      if (Math.abs(next) <= SIDE) p.lat = next
      else pace = Math.min(pace, 0)
    } else {
      const want = p.dir * p.keep
      p.lat += Math.max(-dt * 0.5, Math.min(dt * 0.5, want - p.lat))
    }
    // Hemmed in for a while (a crowd at the end of a sidewalk, someone coming the other way at the wall): turn round.
    p.stuck = pace < 0.05 ? (p.stuck ?? 0) + dt : 0
    if (p.stuck > STUCK) { p.stuck = 0; this._turn(p); pace = 0 }
    p.pace = pace
    p.moving = pace > 0.05 ? 1 : 0
    // A cut across the sidewalk: turn back at the fence rather than step in.
    if (this.obstacle) {
      const o = this._tmp ?? (this._tmp = {})
      this._walkAt(p.walk, p.s + p.dir * (pace * dt + 0.4), o, p.lat)
      if (this.obstacle(o.x, o.z)) { this._turn(p); pace = 0 }
    }
    p.s += p.dir * pace * dt
    // Already in one (it opened under them, or a corner brought them to it): step back out along the sidewalk.
    if (this.obstacle && this.obstacle(p.x, p.z)) {
      p.dir = -p.dir
      p.lat = p.dir * p.keep
      const o = this._tmp ?? (this._tmp = {})
      let back = 0
      while (back < 30 && this.obstacle(this._walkAt(p.walk, p.s, o).x, o.z)) { p.s += p.dir * 0.5; back += 0.5 }
      if (back >= 30) { this._unhook(p); p.active = false; return }
    }
    const end = p.dir > 0 ? 1 : 0
    // Reaching a zebra: most people use it, some carry on round the corner.
    const cid = w.cross[end]
    if (cid >= 0) {
      const c = this.crossings[cid]
      const passed = p.dir > 0 ? p.s >= c.at : p.s <= c.at
      if (passed && Math.abs(p.s - c.at) < pace * dt * 1.5 + 0.01 && this.rnd() < 0.55) {
        // Queue at the kerb: the first at the line, others a step behind.
        const e = p.walk === c.wa ? 0 : 1
        p.slotEnd = e
        const taken = this.waiting[cid][e]
        let slot = 0
        while (taken[slot]) slot++
        // Three abreast at the kerb, then a row behind: on the right-hand half of the zebra, so those coming the other way pass.
        const len = Math.hypot(c.b[0] - c.a[0], c.b[2] - c.a[2])
        const cs = 0.45 - Math.floor(slot / 3) * SLOT; const xl = 0.3 + (slot % 3) * SLOT
        // Where that place is: if someone stands there, they don't queue this time (stepping over, they'd land on them), nor
        // if someone at the end of a corner is waiting to step off there (taking it, they'd keep them waiting in the road).
        const A = e === 0 ? c.a : c.b; const B = e === 0 ? c.b : c.a
        const dx = (B[0] - A[0]) / (len || 1); const dz = (B[2] - A[2]) / (len || 1)
        const sx = A[0] + dx * cs - dz * xl; const sz = A[2] + dz * cs + dx * xl
        if (p.placed && (this._crowded(p, sx, sz, PERSONAL) || this._crowded(p, sx, sz, PERSONAL + PED_GAP, q => q.state === 'hop'))) return
        p.slot = slot
        taken[p.slot] = true
        p.s = c.at
        p.crossing = cid
        p.csLen = len
        p.csDir = e === 0 ? 1 : -1
        p.cs = cs
        p.xlat = xl
        p.state = 'wait'
        return
      }
    }
    const [t0, t1] = w.t ?? [0, w.len]
    if (p.s > t1 || p.s < t0) {
      const corner = p.dir > 0 ? w.cornerEnd : w.cornerStart
      p.s = Math.max(t0, Math.min(t1, p.s))
      if (Array.isArray(corner) && this.rnd() < 0.85 && !this.overZebra.has(p.walk * 2 + end)) {
        // Walk round the corner, which may cross the mouth of a side road: wait there for the cars.
        const nw = this.walks[corner[0]]
        // Keep right of the corner's own line, so people rounding it both ways pass side by side.
        const a = this._walkAt(p.walk, p.s, {})
        const b = this._walkAt(corner[0], (nw.t ?? [0, nw.len])[corner[1]], {})
        const L = Math.hypot(b.x - a.x, b.z - a.z) || 1
        const rx = -(b.z - a.z) / L * p.keep; const rz = (b.x - a.x) / L * p.keep
        // Its key names both ends: several corners can come out at one place, each its own line, queue and way past the cars.
        p.hop = { walk: corner[0], end: corner[1], from: [a.x + rx, a.y, a.z + rz], to: [b.x + rx, b.y, b.z + rz], d: 0, len: L, key: `h${p.walk}.${end}>${corner[0]}.${corner[1]}` }
        p.j = w.j?.[end] ?? -1
        // Waiting for the cars at a corner, people queue back along the sidewalk; a long queue, and they turn back.
        const q = this._cornerQ.get(p.hop.key) ?? []
        if (q.length >= QUEUE) {
          p.hop = null; p.j = -1
          this._turn(p)
          return
        }
        q.push(p)
        this._cornerQ.set(p.hop.key, q)
        p.state = 'hopwait'
      } else {
        this._turn(p)
      }
    }
  }

  _hopKey (p) { return p.hop.key }

  _hopSeg (p) { return [p.hop.from[0], p.hop.from[2], p.hop.to[0], p.hop.to[2]] }

  _leaveQueue (p) {
    const q = this._cornerQ.get(p.hop.key)
    const i = q ? q.indexOf(p) : -1
    if (i >= 0) q.splice(i, 1)
  }

  _hopWait (p, dt) {
    p.moving = 0
    p.pace = 0
    // A cut across the corner: turn back, as at a zebra.
    const { from, to } = p.hop
    if (this.obstacle && [0.25, 0.5, 0.75, 1].some(f => this.obstacle(from[0] + (to[0] - from[0]) * f, from[2] + (to[2] - from[2]) * f))) {
      this._leaveQueue(p)
      p.state = 'walk'
      p.hop = null
      p.j = -1
      p.dir = -p.dir
      p.lat = p.dir * p.keep
      return
    }
    // In the queue: step up behind whoever is ahead. Only the first waits for the cars.
    const q = this._cornerQ.get(p.hop.key) ?? [p]
    const place = Math.max(0, q.indexOf(p))
    const w = this.walks[p.walk]
    const end = (w.t ?? [0, w.len])[p.dir > 0 ? 1 : 0]
    const want = end - p.dir * place * 0.8
    const gap = want - p.s
    // Stepping up, nobody walks into whoever stands there (someone waiting at a zebra by the corner, say). Not for those
    // rounding a corner or queueing for another: they may be waiting on this queue, and both would wait for good.
    const other = q => q.state === 'hop' || (q.state === 'hopwait' && q.hop.key !== p.hop.key)
    if (Math.abs(gap) > 0.01 && !(p.placed && this._blocked(p, p.tx * Math.sign(gap), p.tz * Math.sign(gap), other))) {
      const step = Math.sign(gap) * Math.min(Math.abs(gap), p.speed * dt); p.s += step; p.moving = 1; p.pace = Math.abs(step) / Math.max(dt, 1e-3)
    }
    if (place > 0) return
    const key = this._hopKey(p); const seg = this._hopSeg(p)
    // The corner starts at the end of the sidewalk: the first in the queue steps up to it, and goes once whoever went before
    // is a step on. Going at once, they'd be drawn at the corner's start, on top of them.
    if (Math.abs(want - p.s) > 0.01) return
    const [fx, , fz] = p.hop.from
    if ((this._lines.get(key) ?? []).some(q => Math.hypot(q.x - fx, q.z - fz) < PED_GAP)) return
    if (p.j >= 0 && !this.jn.footClear(p.j, key, seg)) return
    if (p.j >= 0) this.jn.step(p.j, key, seg, p)
    this._leaveQueue(p)
    p.state = 'hop'
    p.hold = 0
    // The corner's line keeps to its right of the sidewalk's end; they set off from where they're drawn and ease onto it.
    if (p.placed) this._offset(p, p.x - p.hop.from[0], p.z - p.hop.from[2])
  }

  _hopStep (p, dt) {
    const h = p.hop
    let step = Math.max(0, Math.min(p.speed * dt, this._ahead(p, this._hopKey(p))))
    // Off the corner only onto a clear spot: while someone stands where it comes out, they wait a step short of its end, in
    // the road, holding the cars. So only for whoever doesn't wait on them in turn and goes in the end: someone waiting at a
    // zebra (they go on its green, and nobody takes their place meanwhile, _walk), walking or crossing, and even then for
    // LAND_WAIT at most. Not for someone rounding a corner (two can come out at one place and wait on each other); for the
    // head of a corner's queue only STUCK seconds, as they may be waiting for cars that wait for this one.
    if (h.d + step > h.len - PED_GAP) {
      const queue = this._crowded(p, h.to[0], h.to[2], PERSONAL, q => q.state === 'hopwait')
      const standing = this._crowded(p, h.to[0], h.to[2], PERSONAL, q => q.state === 'wait' || q.state === 'walk' || q.state === 'cross')
      p.hold = queue || standing ? p.hold + dt : 0
      if ((queue && p.hold <= STUCK) || (standing && p.hold <= LAND_WAIT)) step = Math.max(0, Math.min(step, h.len - PED_GAP - h.d))
    }
    p.moving = step > 0 ? 1 : 0
    h.d += step
    if (this.obstacle && this.obstacle(p.x, p.z)) { this._unhook(p); p.active = false; return }
    if (h.d < h.len) return
    if (p.j >= 0) this.jn.leave(p.j, p)
    p.j = -1
    const nw = this.walks[h.walk]
    p.dir = h.end === 0 ? 1 : -1
    this._land(p, h.walk, (nw.t ?? [0, nw.len])[h.end], h.to[0], h.to[2])
    p.hop = null
    p.state = 'walk'
  }

  // Walk only while the cars this zebra crosses are held at red, there's time left to get over, and no car is on it.
  mayCross (c, cid = this.crossings.indexOf(c)) {
    const sig = this.signals[c.sig]
    if (!(signalState(sig, c.phase, this.t) === SIGNAL.RED && signalState(sig, c.phase, this.t + 3) === SIGNAL.RED)) return false
    return c.j == null || c.j < 0 || this.jn.footClear(c.j, `c${cid}`, this.crossSeg[cid])
  }

  _wait (p) {
    p.moving = 0
    const c = this.crossings[p.crossing]
    if (this.obstacle && (this.obstacle(c.a[0], c.a[2]) || this.obstacle(c.b[0], c.b[2]) || this.obstacle((c.a[0] + c.b[0]) / 2, (c.a[2] + c.b[2]) / 2))) {
      this.waiting[p.crossing][p.slotEnd][p.slot] = false
      p.state = 'walk'
      p.dir = -p.dir
      return
    }
    if (!this.mayCross(c, p.crossing)) return
    this.waiting[p.crossing][p.slotEnd][p.slot] = false
    p.state = 'cross'
    p.moving = 1
    p.j = c.j ?? -1
    if (p.j >= 0) this.jn.step(p.j, `c${p.crossing}`, this.crossSeg[p.crossing], p)
  }

  // How far someone may go along a zebra or round a corner this step without walking into whoever is ahead of them. On a
  // zebra, ahead is further across; round a corner, it's nearer where the corner lands, wherever they came from.
  _ahead (p, key) {
    // Someone who finished their crossing earlier this step has left the line.
    const left = q => q.state === 'cross' ? q.csLen - q.cs : q.state === 'hop' ? q.hop.len - q.hop.d : Infinity
    const mine = left(p)
    let room = Infinity
    for (const q of this._lines.get(key) ?? []) {
      if (q === p) continue
      const theirs = left(q)
      if (theirs < mine || (theirs === mine && q.id < p.id)) room = Math.min(room, mine - theirs - PED_GAP)
    }
    return room
  }

  _cross (p, dt) {
    p.moving = 1
    const step = Math.max(0, Math.min(p.speed * 1.2 * dt, this._ahead(p, `c${p.crossing}.${p.csDir}`)))
    p.cs += step
    if (p.cs >= p.csLen) {
      const c = this.crossings[p.crossing]
      if (p.j >= 0) this.jn.leave(p.j, p)
      p.j = -1
      // Onto the sidewalk where the zebra put them down, kept to its right.
      const A = p.csDir > 0 ? c.a : c.b; const B = p.csDir > 0 ? c.b : c.a
      const L = Math.max(p.csLen, 0.1)
      this._land(p, p.csDir > 0 ? c.wb : c.wa, c.at, B[0] - (B[2] - A[2]) / L * p.xlat, B[2] + (B[0] - A[0]) / L * p.xlat)
      p.crossing = -1
      p.state = 'walk'
      p.dir = this.rnd() < 0.5 ? 1 : -1
    }
  }

  _placePed (p, dt) {
    const tmp = this._tmp ?? (this._tmp = {})
    let x; let y; let z; let dx; let dz
    if (p.state === 'cross' || p.state === 'wait') {
      const c = this.crossings[p.crossing]
      const A = p.csDir > 0 ? c.a : c.b; const B = p.csDir > 0 ? c.b : c.a
      const L = Math.max(p.csLen, 0.1)
      const f = p.cs / L
      dx = B[0] - A[0]; dz = B[2] - A[2]
      // Keep right on the zebra, as on the sidewalk, so people crossing both ways pass each other.
      const r = p.xlat
      x = A[0] + dx * f - dz / L * r; y = A[1] + (B[1] - A[1]) * Math.max(0, Math.min(1, f)); z = A[2] + dz * f + dx / L * r
    } else if (p.state === 'hop') {
      const { from, to } = p.hop
      const f = Math.min(1, p.hop.d / Math.max(p.hop.len, 0.01))
      dx = to[0] - from[0]; dz = to[2] - from[2]
      x = from[0] + dx * f; y = from[1] + (to[1] - from[1]) * Math.max(0, f); z = from[2] + dz * f
    } else {
      const o = this._walkAt(p.walk, p.s, tmp, p.lat)
      x = o.x; y = o.y; z = o.z
      const L = Math.hypot(o.dx, o.dz) || 1
      p.tx = o.dx / L; p.tz = o.dz / L
      dx = o.dx * p.dir; dz = o.dz * p.dir
    }
    // A step aside off a zebra, a corner or a place in a queue (_separate), easing back once there's room.
    if (p.ox || p.oz) {
      const k = Math.exp(-dt * 1.5)
      p.ox *= k; p.oz *= k
      x += p.ox; z += p.oz
    }
    p.x = x; p.y = y; p.z = z
    const target = Math.atan2(dz, dx)
    if (!p.placed) { p.h = target; p.placed = true; return }
    let dh = target - p.h
    dh = Math.atan2(Math.sin(dh), Math.cos(dh))
    p.h += dh * Math.min(1, dt * 6 + 0.02)
  }

  // ---- Road works

  // A cut in the ground: cars queue behind it and go round; nobody walks into it. fn(x, z) says what's inside; null clears it.
  setObstacle (fn) {
    this.obstacle = fn
    this.blocked.clear()
    if (fn) {
      this.links.forEach((l, k) => {
        for (let i = 0; i < l.n; i++) {
          const a = (l.a + i) * 3
          if (fn(this.P[a], this.P[a + 2])) {
            this.blocked.set(k, Math.max(0, this.cum[k][i] - 9))
            return
          }
        }
      })
    }
    for (const c of this.cars) {
      if (c.inBox) continue
      const b = this.blocked.get(c.link)
      if (b != null && c.s + c.len / 2 >= b) { this._respawn(c); continue }
      if (c.path?.some(k => this.blocked.has(k)) && !c.granted) {
        this._leave(c)
        c.path = this._choosePath(c.link)
        this._plan(c)
      }
    }
    if (fn) for (const p of this.peds) if (p.active && fn(p.x, p.z)) { this._unhook(p); p.active = false }
  }

  // ---- Time

  step (dt) {
    let left = Math.min(dt, MAX_FRAME)
    if (left <= 0) return
    const whole = left
    while (left > 1e-6) {
      const h = Math.min(left, MAX_STEP)
      this.t += h
      if ((this._gathered ?? -1) + 0.5 <= this.t) { this._gathered = this.t; this._gatherNear() }
      this._stepCars(h, left - h <= 1e-6)
      if (this.focus.r > 0) this._stepPeds(h)
      left -= h
    }
    this._frame = (this._frame ?? 0) + 1
    for (const c of this.cars) {
      if (c.stepped) {
        c.stepped = false
        this._place(c, false, whole)
      } else if (c.v > 0.05) {
        // Between its steps, a far car carries on the way it was going: far enough off that nobody sees the difference.
        c.x += Math.cos(c.h) * c.v * whole
        c.z += Math.sin(c.h) * c.v * whole
      }
    }
    for (const p of this.peds) if (p.active) this._placePed(p, whole)
    // Twice: making room for one can put someone in another's way.
    if (this.focus.r > 0) { this._separate(); this._separate() }
  }

  // Last word on people: nobody is drawn standing in anyone else. Whoever walks along a sidewalk steps aside across it; anyone
  // else (waiting at a zebra or for a corner, crossing, rounding a corner) is nudged clear, the one standing for the one
  // moving, and eases back once there's room (_placePed).
  _separate () {
    const min = 0.46
    for (const p of this.peds) {
      if (!p.active) continue
      const walking = p.state === 'walk'
      for (const q of this._near(p.x, p.z)) {
        // Each pair once: a walker sees to anyone not walking; two walkers or two not, the later one.
        if (q === p || !q.active || ((q.state === 'walk') === walking && q.id > p.id) || (!walking && q.state === 'walk')) continue
        let rx = p.x - q.x; let rz = p.z - q.z
        let d = Math.hypot(rx, rz)
        if (d >= min) continue
        if (d < 1e-3) { rx = 1e-3; rz = 0; d = 1e-3 }    // on one spot: apart along x, one each way
        if (walking) {
          // Sideways across the sidewalk, away from q, as far as it takes with however far apart they are along it.
          const nx = -p.tz; const nz = p.tx                 // right of the walk's own direction
          const along = rx * p.tx + rz * p.tz; const across = rx * nx + rz * nz
          const apart = Math.sqrt(min * min - along * along) + 0.03
          let side = Math.sign(across) || (p.id % 2 ? 1 : -1)
          let lat = p.lat + side * (apart - Math.abs(across))
          if (Math.abs(lat) > SIDE) { side = -side; lat = p.lat + side * (apart + Math.abs(across)) }
          if (Math.abs(lat) <= SIDE) {
            const dl = lat - p.lat
            p.lat = lat
            p.x += nx * dl; p.z += nz * dl
            continue
          }
          // No room across the sidewalk: whoever isn't walking it makes room instead, or else this walker steps off its line.
          if (q.state !== 'walk') this._nudge(q, -rx, -rz, d, min - d + 0.03)
          else this._nudge(p, rx, rz, d, min - d + 0.03)
          continue
        }
        // Neither walking: the one standing makes room for the one moving; both moving or both standing, half each.
        const push = min - d + 0.03
        const share = p.moving === q.moving ? 0.5 : p.moving ? 0 : 1
        if (share > 0) this._nudge(p, rx, rz, d, push * share)
        if (share < 1) this._nudge(q, -rx, -rz, d, push * (1 - share))
      }
    }
  }

  // Moves p by m along (rx, rz) of length d, as a step aside drawn on top of where the sim has them (_offset).
  _nudge (p, rx, rz, d, m) {
    const ox = p.ox; const oz = p.oz
    this._offset(p, ox + rx / d * m, oz + rz / d * m)
    p.x += p.ox - ox; p.z += p.oz - oz
  }

  // What every approach is showing, for drawing the lights: sets out[i] for each head.
  headStates (out) {
    const { heads } = this.net
    for (let i = 0; i < heads.length; i++) out[i] = signalState(this.signals[heads[i].sig], heads[i].phase, this.t)
    return out
  }

  // What each zebra's walk signals show: green while its cars are held, red otherwise.
  crossStates (out) {
    for (let i = 0; i < this.crossings.length; i++) {
      const c = this.crossings[i]
      const sig = this.signals[c.sig]
      out[i] = signalState(sig, c.phase, this.t) === SIGNAL.RED && signalState(sig, c.phase, this.t + 3) === SIGNAL.RED ? SIGNAL.GREEN : SIGNAL.RED
    }
    return out
  }
}
