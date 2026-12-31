// Interiors (ADR-0023, ADR-0027): the halls and lobbies a visitor can walk into from the street, and above 中文堂's hall its
// Office Floor, with the lift between them. Pure: where each sits in its building, what stands in it, and how a person moves
// through its doors and round its furniture. layers/interiors.js draws the same layout, so what you see and what stops you
// agree.
//
// Local frame of an interior: u runs inward from the door, the middle of the façade it's set in, v along that façade to
// the left of someone walking in; y up from the floor. An Office Floor and its lift share their hall's frame.
//
// Levels: 0 is the street and the ground-floor halls; an Office Floor has its own (3). Someone walking is on one level at a
// time, and only the lift moves them between levels.

import { refOf } from './building-refs.js'

// Each Interior names its building by OSM ref (roam/building-refs.js): the footprint id behind it is a list position and
// moves whenever the District is re-cut, which says nothing about which building is meant.
export const INTERIORS = [
  // 中文堂 is the Exhibit Building (ADR-0027): its Office Floor is the third of its 8 floors (features/buildings.json).
  { key: 'zhongwen', ref: 'w301319400', name: '中文堂', sub: '大厅', kind: 'hall', width: 22, depth: 16, height: 6, office: { level: 3, floors: 8 } },
  { key: 'ctf', ref: 'w511404889', name: '周大福金融中心', sub: '大堂', kind: 'lobby', width: 30, depth: 24, height: 10 },
]

export const DOOR = 3.2           // m wide, the opening in the glass
const DOOR_OUT = 1.2              // m in front of the façade that counts as the doorway
export const WALL_GAP = 0.6       // m kept between the room and the building's outer walls

export class Interior {
  constructor (def, ground) {
    this.def = def
    // The footprint id is looked up from the OSM ref, once, and kept: everything downstream still speaks ids.
    def.building = def.building ?? refOf(def.ref)
    const b = ground.building(def.building)
    if (!b) throw new Error(`no building ${def.building}`)
    this.floor = b.ground
    this.height = Math.min(def.height, Math.max(3.5, b.roof - b.ground - 1))
    const ring = b.ring
    this.ring = ring
    // The door: the longest stretch of façade with somewhere to stand in front of it.
    let area = 0
    for (let i = 0; i < ring.length; i++) { const [x0, z0] = ring[i]; const [x1, z1] = ring[(i + 1) % ring.length]; area += x0 * z1 - x1 * z0 }
    const sign = area > 0 ? 1 : -1
    let best = null
    for (let i = 0; i < ring.length; i++) {
      const [x0, z0] = ring[i]; const [x1, z1] = ring[(i + 1) % ring.length]
      const L = Math.hypot(x1 - x0, z1 - z0)
      if (L < 8) continue
      const ex = (x1 - x0) / L; const ez = (z1 - z0) / L
      // Inward: the side of the edge the ring's area lies on.
      const ix = -ez * sign; const iz = ex * sign
      const mx = (x0 + x1) / 2; const mz = (z0 + z1) / 2
      if (!ground.walkable(mx - ix * 3, mz - iz * 3)) continue
      if (!best || L > best.L) best = { L, mx, mz, ix, iz }
    }
    if (!best) throw new Error(`no door for building ${def.building}`)
    this.ox = best.mx; this.oz = best.mz
    this.ux = best.ix; this.uz = best.iz
    // v is to the left walking in: scene z points south, so left of (ux, uz) is (uz, -ux).
    this.vx = best.iz; this.vz = -best.ix
    // As wide and deep as the plan allows, up to what was asked for.
    let W = Math.min(def.width, best.L - 2 * WALL_GAP)
    let D = def.depth
    const fits = (w, d) => {
      for (let a = 0; a <= 1; a += 0.25) {
        for (const [u, v] of [[WALL_GAP + (d - WALL_GAP) * a, -w / 2], [WALL_GAP + (d - WALL_GAP) * a, w / 2], [d, -w / 2 + w * a]]) {
          const [x, z] = this.toWorld(u + 0.01, v)
          if (!inRing(ring, x, z) || edgeDistance(ring, x, z) < WALL_GAP) return false
        }
      }
      return true
    }
    while (D > 6 && !fits(W, D)) { D -= 1; if (!fits(W, D)) W = Math.max(8, W - 1) }
    this.width = W; this.depth = D
    this.layout = layout(def.kind, W, D)
    this.lift = null                // the Exhibit Building's lift through the back wall (ADR-0027), set by Interiors
  }

  toWorld (u, v) { return [this.ox + this.ux * u + this.vx * v, this.oz + this.uz * u + this.vz * v] }

  toLocal (x, z) {
    const dx = x - this.ox; const dz = z - this.oz
    return [dx * this.ux + dz * this.uz, dx * this.vx + dz * this.vz]
  }

  // Where a person of radius r may stand: in the room clear of its walls and furniture, in the doorway, or in the lift
  // while it's here. shell is how far the drawn body reaches; the doorway, the lift and the furniture keep r, and the
  // solid back and side walls use the further of the two. The front wall stays at r, because the doorway only reaches
  // the first r and a deeper front inset would stop someone in the opening.
  allows (u, v, r = 0.35, shell = r) {
    const W = this.width / 2
    const s = Math.max(r, shell)
    if (u >= -DOOR_OUT && u <= r + 0.05 && Math.abs(v) <= DOOR / 2 - r) return true
    if (this.lift?.allows(u, v, r, 0, shell)) return true
    if (u < r || u > this.depth - s || Math.abs(v) > W - s) return false
    return !hits(this.layout, u, v, r)
  }

  // Inside the room, its doorway or the lift here (where this interior, not the street, decides how someone moves).
  holds (x, z) {
    const [u, v] = this.toLocal(x, z)
    if (this.lift?.holds(u, v, 0)) return true
    return u >= -DOOR_OUT && u <= this.depth && Math.abs(v) <= this.width / 2 && (u >= 0 || Math.abs(v) <= DOOR / 2)
  }

  // How high someone stands here: on the floor, or on the lift's floor while in it.
  floorAt (x, z) {
    const [u, v] = this.toLocal(x, z)
    return this.lift?.holds(u, v, 0) ? this.lift.y : this.floor
  }

  // A step from (x, z) toward (tx, tz): null if this interior has nothing to do with it; otherwise where it ends, sliding
  // along walls and furniture. Stepping out through the doorway hands back to the street.
  collide (x, z, tx, tz, r, shell = r) {
    const [u0, v0] = this.toLocal(x, z)
    const [u1, v1] = this.toLocal(tx, tz)
    const ok = (u, v) => this.allows(u, v, r, shell)
    const from = ok(u0, v0) || this.holds(x, z)
    if (!from && !ok(u1, v1)) return null
    if (ok(u1, v1)) return { x: tx, z: tz }
    // Out of the doorway, toward the street.
    if (u0 < 0.05 && Math.abs(v0) <= DOOR / 2 && u1 < u0) return null
    if (ok(u1, v0)) { const [x1, z1] = this.toWorld(u1, v0); return { x: x1, z: z1 } }
    if (ok(u0, v1)) { const [x1, z1] = this.toWorld(u0, v1); return { x: x1, z: z1 } }
    return { x, z }
  }

  // Just inside the door, facing in: where Building Inspect's 进入 puts someone.
  entrance () {
    const [x, z] = this.toWorld(2.2, 0)
    return { x, z, yaw: Math.atan2(this.uz, this.ux) }
  }
}

// All of them, for Walk Mode. On the street's level the hall a step concerns decides it, and the street the rest; on an
// Office Floor's level that floor decides every step, so nobody walks off it but by the lift.
export class Interiors {
  constructor (ground, defs = INTERIORS) {
    this.list = []                  // the halls and lobbies on their buildings' ground floors (ADR-0023)
    this.floors = []                // Office Floors (ADR-0027)
    this.lifts = []
    for (const d of defs) {
      let hall
      try { hall = new Interior(d, ground) } catch (e) { console.warn(`interior ${d.key}:`, e.message); continue }
      this.list.push(hall)
      if (!d.office) continue
      try {
        const office = new OfficeFloor(hall, ground)
        const lift = new Lift(hall, office)
        hall.lift = lift; office.lift = lift
        this.floors.push(office); this.lifts.push(lift)
      } catch (e) { console.warn(`office floor ${d.key}:`, e.message) }
    }
  }

  get (key) { return this.list.find(i => i.def.key === key) ?? null }

  collide (x, z, tx, tz, r, level = 0, shell = r) {
    if (level) {
      const f = this.floors.find(f => f.level === level)
      return f ? f.collide(x, z, tx, tz, r, shell) : { x, z }
    }
    for (const it of this.list) {
      if (Math.hypot(x - it.ox, z - it.oz) > it.depth + it.width) continue
      const p = it.collide(x, z, tx, tz, r, shell)
      if (p) return p
    }
    return null
  }

  // The floor under someone inside, or null on the street.
  floorAt (x, z, level = 0) {
    const it = this.at(x, z, level)
    if (it) return it.floorAt(x, z)
    return level ? this.floors.find(f => f.level === level)?.floor ?? null : null
  }

  // The hall or lobby someone is inside, past its doorway; null on the street and on the doorstep.
  roomAt (x, z) { return this.list.find(it => it.toLocal(x, z)[0] > 0 && it.holds(x, z)) ?? null }

  at (x, z, level = 0) {
    return (level ? this.floors.find(f => f.level === level && f.holds(x, z)) : this.list.find(it => it.holds(x, z))) ?? null
  }

  // The level of someone whose feet are at height y over (x, z): in a lift's car, the floor the car is at; on an Office
  // Floor, its level; else 0.
  levelAt (x, z, y) {
    for (const l of this.lifts) {
      const [u, v] = l.hall.toLocal(x, z)
      if (l.inside(u, v) && y > l.stops[0].floor - 0.5 && y < l.stops[l.stops.length - 1].floor + 0.5) return l.stops[l.at].level
    }
    for (const f of this.floors) if (f.holds(x, z) && Math.abs(y - f.floorAt(x, z)) < 1.5) return f.level
    return 0
  }

  // The lifts answer the one person walking: who = { x, z, level, still }.
  update (dt, who) { for (const l of this.lifts) l.update(dt, who) }

  // Walk Mode is entered again: a ride left part way when it was left finishes now, carrying nobody (Lift.settle).
  settle () { for (const l of this.lifts) l.settle() }

  // Whether a lift is carrying them between floors, so their eye rides with its floor.
  carrying (who) { return this.lifts.some(l => l.carrying(who)) }

  // What a lift door they're at has to tell them (Lift.hint), or null.
  liftHint (who) {
    for (const l of this.lifts) { const h = l.hint(who); if (h) return h }
    return null
  }
}

// ---- The Exhibit Building's lift and Office Floor (ADR-0027)

export const CAR = { w: 2.0, d: 2.0, door: 1.4, h: 2.4 }   // the car inside, and its doors, m
export const SHAFT_WALL = 0.15
// How far the hall-side opening reaches out from the shaft wall. A body stopped
// on the solid wall sits outside the old 0.6 m band; the boundary test measures
// that stop and requires this reach to include it.
export const HALL_SIDE_REACH = 0.75
const NEAR = 2.5                  // m in front of a lift door where standing still calls the car
const DOOR_T = 0.8                // s for the doors to open or shut
const WAIT_IN = 1.0               // s standing in the car before it goes
const IDLE = 3                    // s an open door waits with nobody near before it shuts
const RIDE = 4                    // s between the floors
const SLAB = 0.4                  // m from an Office Floor's ceiling up to the floor above

// Where the lift's car stands in the hall's frame: through the middle of the back wall.
export function shaft (hall) {
  const u0 = hall.depth + SHAFT_WALL
  return { u0, u1: u0 + CAR.d, v: 0 }
}

// The lift at the back of the hall, the one way between the hall and the Office Floor. Its car has a door at each end: the
// hall's end opens on the ground floor, the far end on the Office Floor, so someone walks in, goes up and walks straight
// out. It answers a person who stops at its door, and goes once they stop inside it; someone just walking past or into it
// is left alone.
export class Lift {
  constructor (hall, office) {
    this.hall = hall
    Object.assign(this, shaft(hall))
    // Each stop: its level and floor, and the end of the car that opens there (-1 the hall's, +1 the far one).
    this.stops = [{ level: 0, floor: hall.floor, end: -1 }, { level: office.level, floor: office.floor, end: 1 }]
    this.at = 0                     // the stop the car is at, or is leaving
    this.to = null                  // the stop it's going to
    this.y = hall.floor             // the car's floor
    this.phase = 'shut'             // shut | opening | open | closing | moving
    this.open = 0                   // how far the doors at its stop are open, 0 to 1
    this.t = 0                      // how far through the ride, 0 to 1
    this.rider = false              // someone is in the car for this ride
    this.waited = 0                 // s someone has stood in the car, or an open door has had nobody near
    this.armed = false              // someone has walked in since the car last arrived
    this.cameOut = false            // its rider is still at the door they came out of
    this.lastIn = null              // whether the walker was in the car at the last update (null: not known)
  }

  // Walk Mode is entered again. A ride that was under way when it was left (nothing updates the lift then) finishes at
  // once and carries nobody, so it can't later take someone who has come back somewhere else up to the Office Floor.
  settle () {
    if (this.phase === 'moving') { this.at = this.to; this.to = null; this.y = this.stops[this.at].floor; this.phase = 'opening' }
    this.rider = false; this.armed = false; this.cameOut = false; this.lastIn = null
  }

  // Someone's centre is in the car.
  inside (u, v) { return u > this.u0 && u < this.u1 && Math.abs(v - this.v) < CAR.w / 2 }

  // The opening at a stop's end of the car: from a little outside the shaft wall to a little inside the car.
  // On the hall side the reach is HALL_SIDE_REACH, so a body stopped on the solid wall is still in the opening.
  _doorway (stop, u, v, r = 0) {
    if (Math.abs(v - this.v) > CAR.door / 2 - r) return false
    return stop.end < 0
      ? u >= this.u0 - SHAFT_WALL - HALL_SIDE_REACH && u <= this.u0 + 0.6
      : u >= this.u1 - 0.6 && u <= this.u1 + SHAFT_WALL + 0.6
  }

  // Standing in front of a stop's door, outside the car.
  _near (stop, u, v) {
    if (Math.abs(v - this.v) > 2) return false
    return stop.end < 0
      ? u < this.u0 - SHAFT_WALL && u > this.u0 - SHAFT_WALL - NEAR
      : u > this.u1 + SHAFT_WALL && u < this.u1 + SHAFT_WALL + NEAR
  }

  // Where someone of radius r on a level may stand, as far as the lift goes: in the car while it's at their level (or
  // carrying them from it), and through its door there while that's open. A shut end keeps shell, the open end keeps r.
  allows (u, v, r, level, shell = r) {
    const stop = this.stops[this.at]
    if (stop.level !== level) return false
    const s = Math.max(r, shell)
    const u0 = this.u0 + (stop.end < 0 && this.open > 0.9 ? r : s)
    const u1 = this.u1 - (stop.end > 0 && this.open > 0.9 ? r : s)
    if (u >= u0 && u <= u1 && Math.abs(v - this.v) <= CAR.w / 2 - r) return true
    return this.phase !== 'moving' && this.open > 0.9 && this._doorway(stop, u, v, r)
  }

  // In the car, or in its open doorway, on a level: where the car's floor is the floor.
  holds (u, v, level) {
    const stop = this.stops[this.at]
    if (stop.level !== level) return false
    if (u > this.u0 - 0.05 && u < this.u1 + 0.05 && Math.abs(v - this.v) < CAR.w / 2 + 0.05) return true
    return this.open > 0 && this._doorway(stop, u, v)
  }

  carrying (who) { return this.phase === 'moving' && this.rider }

  // What to tell someone at a door of this lift: 'release' while they're still walking at it shut (it opens for someone who
  // stops), 'enter' once it's open, unless they've just come out of it; null anywhere else, in the car included. It changes
  // nothing about when the door opens.
  hint (who) {
    const [u, v] = this.hall.toLocal(who.x, who.z)
    const stop = this.stops.find(s => s.level === who.level)
    if (!stop || this.inside(u, v)) return null
    if (!this._near(stop, u, v) && !this._doorway(stop, u, v)) return null
    if (this.stops[this.at] === stop && this.phase !== 'moving' && this.open > 0.9) return this.cameOut ? null : 'enter'
    if (this.stops[this.at] === stop && this.phase === 'opening') return null
    return who.still ? null : 'release'
  }

  update (dt, who) {
    const [u, v] = this.hall.toLocal(who.x, who.z)
    const stop = this.stops[this.at]
    const here = who.level === stop.level
    const inCar = here && this.inside(u, v)
    // Stepping into the car counts as walking in, even when the key was let go on that very step: the lift is updated before
    // the walker moves, so it sees the step one update late.
    const steppedIn = inCar && this.lastIn === false
    this.lastIn = inCar
    // Someone who rode up is still 'just out' until they leave the door, or it shuts.
    if (this.cameOut && (!here || this.phase === 'shut' || (!inCar && !this._near(stop, u, v) && !this._doorway(stop, u, v)))) this.cameOut = false
    switch (this.phase) {
      case 'shut': {
        if (!who.still) break
        if (here && (inCar || this._near(stop, u, v))) { this.phase = 'opening'; break }
        // Standing at the door on the other floor calls the car there.
        const i = this.stops.findIndex(s => s !== stop && s.level === who.level && this._near(s, u, v))
        if (i >= 0) { this.to = i; this.rider = false; this.t = 0; this.phase = 'moving' }
        break
      }
      case 'opening':
        this.open = Math.min(1, this.open + dt / DOOR_T)
        if (this.open >= 1) { this.phase = 'open'; this.waited = 0 }
        break
      case 'open':
        // It goes for someone who walked in and stopped, not for someone still standing where it brought them.
        if (inCar) {
          if (!who.still || steppedIn) { this.armed = true; this.waited = 0 } else if (this.armed) this.waited += dt
          if (this.armed && this.waited >= WAIT_IN) { this.to = 1 - this.at; this.phase = 'closing' }
        } else if (here && (this._near(stop, u, v) || this._doorway(stop, u, v))) this.waited = 0
        else if ((this.waited += dt) >= IDLE) { this.to = null; this.phase = 'closing' }
        break
      case 'closing':
        // Someone stepping into the doorway opens it again.
        if (here && !inCar && this._doorway(stop, u, v)) { this.to = null; this.phase = 'opening'; break }
        this.open = Math.max(0, this.open - dt / DOOR_T)
        if (this.open > 0) break
        if (this.to == null) this.phase = 'shut'
        else { this.rider = inCar; this.t = 0; this.phase = 'moving' }
        break
      case 'moving': {
        if (this.rider && !inCar) this.rider = false     // someone no longer in the car isn't riding it
        const a = stop.floor; const b = this.stops[this.to].floor
        this.t = Math.min(1, this.t + dt / RIDE)
        this.y = a + (b - a) * this.t * this.t * (3 - 2 * this.t)
        if (this.t < 1) break
        this.at = this.to; this.to = null
        if (this.rider) who.level = this.stops[this.at].level
        this.cameOut = this.rider
        this.rider = false
        this.armed = false
        this.phase = 'opening'
        break
      }
    }
  }
}

// The Exhibit Building's Office Floor: a whole floor of the building, two storeys above its hall, set out from the
// Footprint in the hall's frame. The lift is the only way on or off.
export class OfficeFloor {
  constructor (hall, ground) {
    const def = hall.def; const o = def.office
    const b = ground.building(def.building)
    this.def = def
    this.hall = hall
    this.level = o.level
    this.storey = (b.roof - b.ground) / o.floors
    this.floor = b.ground + (o.level - 1) * this.storey
    this.height = this.storey - SLAB
    if (this.floor < hall.floor + hall.height + SLAB) throw new Error('it would cut into the hall')
    if (this.floor + this.storey > b.roof + 1e-6) throw new Error('it would be above the roof')
    this.ring = b.ring.map(([x, z]) => hall.toLocal(x, z))
    this.lift = null
    this.layout = officeLayout(this.ring, shaft(hall), this.height)
    this.people = []                // Occupants standing still, (u, v, r): they stop a walker as the furniture does
  }

  // Near the floor: inside its Footprint, or within m of it, and not far above it. Where it can be seen from at all.
  near (x, z, y, m = 2) {
    const [u, v] = this.toLocal(x, z)
    return y < this.floor + this.storey + 20 && (inRing(this.ring, u, v) || edgeDistance(this.ring, u, v) <= m)
  }

  setPeople (list) { this.people = list }

  toWorld (u, v) { return this.hall.toWorld(u, v) }
  toLocal (x, z) { return this.hall.toLocal(x, z) }

  // Inside the floor's glass by at least m.
  within (u, v, m = 0) { return inRing(this.ring, u, v) && edgeDistance(this.ring, u, v) >= WALL_GAP + m }

  // past: Occupants not to count, for someone already overlapping them (collide).
  allows (u, v, r = 0.35, past = null, shell = r) {
    if (this.lift?.allows(u, v, r, this.level, shell)) return true
    if (!this.within(u, v, r) || hits(this.layout, u, v, r)) return false
    for (const p of this.people) if (!past?.includes(p) && Math.hypot(u - p.u, v - p.v) < p.r + r) return false
    return true
  }

  holds (x, z) {
    const [u, v] = this.toLocal(x, z)
    return this.within(u, v, -0.05) || !!this.lift?.holds(u, v, this.level)
  }

  floorAt (x, z) {
    const [u, v] = this.toLocal(x, z)
    return this.lift?.holds(u, v, this.level) ? this.lift.y : this.floor
  }

  // Sliding along walls and furniture as a hall does; a step it won't take ends where it began. An Occupant put down on
  // the walker (the demo clock moved) doesn't trap them: a step away from it is allowed, a step further in isn't.
  collide (x, z, tx, tz, r, shell = r) {
    const [u0, v0] = this.toLocal(x, z)
    const [u1, v1] = this.toLocal(tx, tz)
    const on = this.people.filter(p => Math.hypot(u0 - p.u, v0 - p.v) < p.r + r)
    const ok = on.length
      ? (u, v) => this.allows(u, v, r, on, shell) && on.every(p => Math.hypot(u - p.u, v - p.v) > Math.hypot(u0 - p.u, v0 - p.v))
      : (u, v) => this.allows(u, v, r, null, shell)
    if (ok(u1, v1)) return { x: tx, z: tz }
    if (ok(u1, v0)) { const [x1, z1] = this.toWorld(u1, v0); return { x: x1, z: z1 } }
    if (ok(u0, v1)) { const [x1, z1] = this.toWorld(u0, v1); return { x: x1, z: z1 } }
    return { x, z }
  }
}

// What stands on an Office Floor, in the hall's frame, from its Footprint ring (u, v) and where the lift's car is: the core
// round the lift, the lobby in front of it and the Floor Monitor's wall facing whoever steps out, a meeting room in a corner,
// a row of offices along the far façade, columns along the glass, and pods of desks wherever else they fit with room to walk
// round. boxes (u, v, du, dv, h, what) and columns (u, v, r) stop people; rooms say where each room is and its door.
export function officeLayout (ring, sh, H) {
  const within = (u, v, m) => inRing(ring, u, v) && edgeDistance(ring, u, v) >= WALL_GAP + m
  const rectWithin = (u0, u1, v0, v1, m) => {
    const n = Math.ceil(Math.max(u1 - u0, v1 - v0) / 0.5)
    for (let i = 0; i <= n; i++) {
      const a = i / n
      const pts = [[u0 + (u1 - u0) * a, v0], [u0 + (u1 - u0) * a, v1], [u0, v0 + (v1 - v0) * a], [u1, v0 + (v1 - v0) * a]]
      for (const [u, v] of pts) if (!within(u, v, m)) return false
    }
    return true
  }
  const boxes = []; const columns = []; const rooms = []
  const taken = []
  const free = (u0, u1, v0, v1) => taken.every(t => u1 <= t[0] || u0 >= t[1] || v1 <= t[2] || v0 >= t[3])
  const take = (u0, u1, v0, v1) => taken.push([u0, u1, v0, v1])
  const add = (u0, u1, v0, v1, h, what, more) => {
    const b = { u: (u0 + u1) / 2, v: (v0 + v1) / 2, du: u1 - u0, dv: v1 - v0, h, what, ...more }
    boxes.push(b)
    return b
  }
  const us = ring.map(p => p[0]); const vs = ring.map(p => p[1])
  const U0 = Math.min(...us) + WALL_GAP; const U1 = Math.max(...us) - WALL_GAP
  const V0 = Math.min(...vs) + WALL_GAP; const V1 = Math.max(...vs) - WALL_GAP

  // The core: the lift shaft, with the stair and washrooms either side, the lift's door facing the lobby.
  const cu0 = sh.u0 - SHAFT_WALL - 0.3; const cu1 = sh.u1 + SHAFT_WALL; const cv = 4.5
  if (!rectWithin(cu0, cu1, sh.v - cv, sh.v + cv, 0)) throw new Error('no room for the core')
  add(cu0, cu1, sh.v - cv, sh.v + cv, H, 'core', { door: CAR.door })
  take(cu0, cu1, sh.v - cv, sh.v + cv)
  // The lobby, a planter either side, and across it the Floor Monitor's wall.
  const LOBBY = 6
  take(cu1, cu1 + LOBBY, sh.v - cv, sh.v + cv)
  for (const s of [-1, 1]) add(cu1 + 0.3, cu1 + 1.3, sh.v + s * (cv - 0.6) - 0.5, sh.v + s * (cv - 0.6) + 0.5, 0.6, 'planter')
  if (rectWithin(cu1 + LOBBY, cu1 + LOBBY + 0.3, sh.v - 3.5, sh.v + 3.5, 0.5)) {
    add(cu1 + LOBBY, cu1 + LOBBY + 0.3, sh.v - 3.5, sh.v + 3.5, 2.8, 'monitor')
    take(cu1 + LOBBY - 0.8, cu1 + LOBBY + 1.1, sh.v - 4.3, sh.v + 4.3)
  }

  // A room: a wall on each side that isn't façade, glass unless said otherwise, and a door in one of them. door: the side
  // it's in (axis, s), where along that side (at) and how wide (w). walls: what each side is made of, by 'u-1', 'u1', 'v-1'
  // or 'v1'; 'none' leaves a side to the room next door.
  const room = (kind, u0, u1, v0, v1, door, walls = {}) => {
    const r = { kind, u: (u0 + u1) / 2, v: (v0 + v1) / 2, du: u1 - u0, dv: v1 - v0, door: null }
    const G = 0.1
    for (const [axis, s] of [['u', -1], ['u', 1], ['v', -1], ['v', 1]]) {
      const what = walls[axis + s] ?? 'glass'
      if (what === 'none') continue
      const along = axis === 'u' ? [v0, v1] : [u0, u1]
      const at = axis === 'u' ? (s < 0 ? u0 : u1) : (s < 0 ? v0 : v1)
      const mid = (along[0] + along[1]) / 2
      const [mu, mv] = axis === 'u' ? [at, mid] : [mid, at]
      if (edgeDistance(ring, mu, mv) < WALL_GAP + 0.2) continue          // façade: the floor's own glass is this side
      const gap = door.axis === axis && door.s === s ? [door.at - door.w / 2, door.at + door.w / 2] : null
      for (const [a, b] of gap ? [[along[0], gap[0]], [gap[1], along[1]]] : [along]) {
        if (b - a < 0.05) continue
        if (axis === 'u') add(at - G / 2, at + G / 2, a, b, H, what)
        else add(a, b, at - G / 2, at + G / 2, H, what)
      }
      if (gap) r.door = axis === 'u' ? { u: at, v: door.at } : { u: door.at, v: at }
    }
    rooms.push(r)
    return r
  }

  // The meeting room, in the first corner of the floor it fits, its door in the side that opens onto the most floor.
  let table = null
  meeting:
  for (const [du, dv] of [[10, 7], [7, 10], [8, 6], [6, 8]]) {
    for (const [cu, cvv] of [[U0, V0], [U0, V1], [U1, V0], [U1, V1]]) {
      const u0 = cu === U0 ? U0 : U1 - du; const v0 = cvv === V0 ? V0 : V1 - dv
      const u1 = u0 + du; const v1 = v0 + dv
      if (!rectWithin(u0, u1, v0, v1, -0.01) || !free(u0, u1, v0, v1)) continue
      let best = null
      for (const [axis, s] of [['u', -1], ['u', 1], ['v', -1], ['v', 1]]) {
        const mu = axis === 'u' ? (s < 0 ? u0 - 1.5 : u1 + 1.5) : (u0 + u1) / 2
        const mv = axis === 'v' ? (s < 0 ? v0 - 1.5 : v1 + 1.5) : (v0 + v1) / 2
        if (!within(mu, mv, 0.5) || !free(mu - 0.5, mu + 0.5, mv - 0.5, mv + 0.5)) continue
        const d = edgeDistance(ring, mu, mv)
        if (!best || d > best.d) best = { axis, s, d, at: axis === 'u' ? (v0 + v1) / 2 : (u0 + u1) / 2 }
      }
      if (!best) continue
      const r = room('meeting', u0, u1, v0, v1, { ...best, w: 1.2 })
      // The table along the room's length, its chairs with it; a screen at the end away from the door.
      const long = du >= dv
      const tl = (long ? du : dv) - 3.6
      table = add(r.u - (long ? tl / 2 : 1.3), r.u + (long ? tl / 2 : 1.3), r.v - (long ? 1.3 : tl / 2), r.v + (long ? 1.3 : tl / 2), 0.75, 'table', { long, seats: Math.floor(tl / 0.9) })
      take(u0 - 1.2, u1 + 1.2, v0 - 1.2, v1 + 1.2)
      break meeting
    }
  }

  // A row of offices along the façade farthest from the lift: 4.5 m deep and about 4.2 m wide, a glass front with a door
  // each, solid walls between, a desk by the window and a bookcase.
  const OD = 4.5; const front = U1 - OD
  const cells = []
  if (front > cu1 + LOBBY + 4) {
    const step = 0.05; const runs = []
    let start = null
    for (let v = V0; v <= V1 + 1e-6; v += step) {
      const ok = v + step <= V1 + 1e-6 && within(front, v, -0.01) && within(U1, v, -0.01) && within(front, v + step, -0.01) && within(U1, v + step, -0.01) && free(front, U1, v, v + step)
      if (ok && start == null) start = v
      if (!ok && start != null) { runs.push([start, v]); start = null }
    }
    if (start != null) runs.push([start, V1])
    for (const [a, b] of runs) {
      const n = Math.floor((b - a) / 4.2)
      if (n < 1 || !rectWithin(front, U1, a, b, -0.01)) continue
      const w = (b - a) / n
      for (let i = 0; i < n; i++) {
        const va = a + i * w; const vb = va + w
        const r = room('office', front, U1, va, vb, { axis: 'u', s: -1, at: va + 0.95, w: 1.1 }, { 'v-1': i ? 'none' : 'wall', v1: 'wall' })
        add(U1 - 2.5, U1 - 1.0, r.v - 0.8, r.v + 0.8, 0.75, 'officeDesk')
        add(front + 0.7, front + 2.7, vb - 0.6, vb - 0.2, 2.0, 'shelf')
        cells.push({ va, vb })
      }
      take(front - 1.6, U1, a, b)
    }
  }

  // Pods of four desks, two facing two, in rows across the rest of the floor, with 1.6 m between rows, 1.4 m between pods
  // and 1.5 m to walk along the glass. A pod's box takes in its chairs.
  const PU = 2.7; const PV = 2.8
  for (let u = U0 + 1.6 + PU / 2; u + PU / 2 <= U1 - 1.6; u += PU + 1.6) {
    for (let v = V0 + 1.6 + PV / 2; v + PV / 2 <= V1 - 1.6; v += PV + 1.4) {
      const r = [u - PU / 2, u + PU / 2, v - PV / 2, v + PV / 2]
      if (!rectWithin(r[0] - 0.2, r[1] + 0.2, r[2] - 0.2, r[3] + 0.2, 1.3) || !free(r[0] - 0.8, r[1] + 0.8, r[2] - 0.6, r[3] + 0.6)) continue
      add(...r, 0.75, 'desk')
      take(...r)
    }
  }

  // Columns in the glass line, about every 8 m along each façade.
  const n = ring.length
  const sign = ringSign(ring)
  for (let i = 0; i < n; i++) {
    const [a0, b0] = ring[i]; const [a1, b1] = ring[(i + 1) % n]
    const L = Math.hypot(a1 - a0, b1 - b0)
    if (L < 6) continue
    const eu = (a1 - a0) / L; const ev = (b1 - b0) / L
    const iu = -ev * sign; const iv = eu * sign                         // inward
    const k = Math.ceil((L - 2) / 8.4)
    for (let j = 0; j <= k; j++) {
      const s = 1 + (L - 2) * j / k
      const u = a0 + eu * s + iu * (WALL_GAP + 0.36); const v = b0 + ev * s + iv * (WALL_GAP + 0.36)
      if (!within(u, v, 0.3) || hits({ columns, boxes }, u, v, 0.4)) continue
      columns.push({ u, v, r: 0.35 })
    }
  }
  const placed = { columns, boxes }
  const fits = (u, v, r) => within(u, v, r) && !hits(placed, u, v, r)
  const inRoom = (u, v) => rooms.some(r => Math.abs(u - r.u) < r.du / 2 && Math.abs(v - r.v) < r.dv / 2) ||
    (u > cu0 - 0.5 && u < cu1 + 0.5 && Math.abs(v - sh.v) < cv + 0.5)

  // Where Occupants stand (ADR-0027), facing what they're at: the end of a pod, round the meeting table, an office's bookcase.
  const spots = { open: [], meeting: [], office: [] }
  const spot = (list, u, v, fu, fv) => { if (fits(u, v, 0.25)) list.push({ u, v, face: [fu, fv] }) }
  const pods = boxes.filter(b => b.what === 'desk')
  for (const p of pods) for (const s of [-1, 1]) spot(spots.open, p.u, p.v + s * (p.dv / 2 + 0.4), 0, -s)
  if (table) {
    // In the table's own terms: a along its length, c across it.
    const at = (a, c) => table.long ? [table.u + a, table.v + c] : [table.u + c, table.v + a]
    const dir = (a, c) => table.long ? [a, c] : [c, a]
    const half = (table.long ? table.du : table.dv) / 2; const side = (table.long ? table.dv : table.du) / 2
    for (const s of [-1, 1]) spot(spots.meeting, ...at(s * (half + 0.45), 0), ...dir(-s, 0))
    for (const a of [-half / 2, half / 2]) for (const s of [-1, 1]) spot(spots.meeting, ...at(a, s * (side + 0.35)), ...dir(0, -s))
  }
  for (const c of cells) spot(spots.office, front + 1.7, c.vb - 1.05, 0, 1)

  // Aisles a few Occupants walk up and down: the corridor in front of the offices, and the longest clear aisle between
  // pods. A path keeps 0.3 m clear of everything on the way, and out of the rooms.
  const open = (u, v) => fits(u, v, 0.3) && !inRoom(u, v)
  const clear = (a, b) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    for (let s = 0; s <= len + 1e-6; s += 0.25) if (!open(a[0] + (b[0] - a[0]) * s / len, a[1] + (b[1] - a[1]) * s / len)) return false
    return true
  }
  // The longest clear stretch along a line: u fixed (along v) or v fixed (along u).
  const longest = (alongV, at, lo, hi) => {
    let best = null; let start = null
    for (let x = lo; x <= hi + 1e-6; x += 0.25) {
      const ok = x + 0.25 <= hi && (alongV ? open(at, x) : open(x, at))
      if (ok && start == null) start = x
      if (!ok && start != null) { if (!best || x - start > best[1] - best[0]) best = [start, x - 0.25]; start = null }
    }
    if (!best) return null
    const [a, b] = [best[0] + 0.5, best[1] - 0.5]
    return alongV ? { a: [at, a], b: [at, b] } : { a: [a, at], b: [b, at] }
  }
  const paths = []
  if (cells.length) {
    const p = longest(true, front - 0.8, V0, V1)
    if (p && p.b[1] - p.a[1] > 8 && clear(p.a, p.b)) paths.push(p)
  }
  let aisle = null
  const mids = xs => { const u = [...new Set(xs.map(x => +x.toFixed(2)))].sort((a, b) => a - b); return u.slice(1).map((x, i) => (x + u[i]) / 2) }
  for (const v of mids(pods.map(p => p.v))) { const p = longest(false, v, U0, U1); if (p && (!aisle || p.b[0] - p.a[0] > aisle.len)) aisle = { ...p, len: p.b[0] - p.a[0] } }
  for (const u of mids(pods.map(p => p.u))) { const p = longest(true, u, V0, V1); if (p && (!aisle || p.b[1] - p.a[1] > aisle.len)) aisle = { ...p, len: p.b[1] - p.a[1] } }
  if (aisle && aisle.len > 8 && clear(aisle.a, aisle.b)) paths.push({ a: aisle.a, b: aisle.b })

  // Simulated Cameras up at the ceiling: one in a corner of the open office looking across its desks, one down the
  // corridor in front of the offices. Where they hang is set by rule (合成); what they show is simulated (模拟).
  const cameras = []
  const camY = H - 0.25
  if (pods.length) {
    const cu = pods.reduce((s, p) => s + p.u, 0) / pods.length; const cvp = pods.reduce((s, p) => s + p.v, 0) / pods.length
    const corners = [[U0 + 0.8, V0 + 0.8], [U0 + 0.8, V1 - 0.8], [U1 - 0.8, V0 + 0.8], [U1 - 0.8, V1 - 0.8]]
      .filter(([u, v]) => within(u, v, 0.1) && !inRoom(u, v))
      .sort((a, b) => Math.hypot(b[0] - cu, b[1] - cvp) - Math.hypot(a[0] - cu, a[1] - cvp))
    if (corners[0]) cameras.push({ id: '3F-01', name: '开放办公区', u: corners[0][0], v: corners[0][1], y: camY, at: [cu, 0.6, cvp] })
  }
  if (paths[0] && cells.length) {
    const p = paths[0]
    cameras.push({ id: '3F-02', name: '教研室走廊', u: p.b[0] - 0.3, v: p.b[1] + 0.3, y: camY, at: [p.a[0], 0.9, p.a[1] + (p.b[1] - p.a[1]) * 0.25] })
  }
  return { columns, boxes, rooms, core: { u0: cu0, u1: cu1, v0: sh.v - cv, v1: sh.v + cv }, spots, paths, cameras }
}

// The floor's ring moved inward by d (to the floor's glass), corner by corner where the moved edges meet.
export function insetRing (ring, d) {
  const n = ring.length
  const sign = ringSign(ring)
  const lines = ring.map(([a0, b0], i) => {
    const [a1, b1] = ring[(i + 1) % n]
    const L = Math.hypot(a1 - a0, b1 - b0) || 1
    const eu = (a1 - a0) / L; const ev = (b1 - b0) / L
    return { pu: a0 - ev * sign * d, pv: b0 + eu * sign * d, eu, ev }
  })
  return lines.map((l, i) => {
    const p = lines[(i - 1 + n) % n]
    const den = p.eu * l.ev - p.ev * l.eu
    if (Math.abs(den) < 1e-6) return [l.pu, l.pv]
    const t = ((l.pu - p.pu) * l.ev - (l.pv - p.pv) * l.eu) / den
    return [p.pu + p.eu * t, p.pv + p.ev * t]
  })
}

// Which way a ring winds: 1 or -1, the sign of its area, so that (-ey, ex) times it points inward from an edge.
function ringSign (ring) {
  let area = 0
  for (let i = 0; i < ring.length; i++) { const [a, b] = ring[i]; const [c, d] = ring[(i + 1) % ring.length]; area += a * d - c * b }
  return area > 0 ? 1 : -1
}

// Inside a box or a column of a layout, for someone of radius r.
function hits (layout, u, v, r) {
  for (const c of layout.columns) if (Math.hypot(u - c.u, v - c.v) < c.r + r) return true
  for (const b of layout.boxes) if (Math.abs(u - b.u) < b.du / 2 + r && Math.abs(v - b.v) < b.dv / 2 + r) return true
  return false
}

// What stands in the room, in its own frame: columns (u, v, r) and boxes (u, v, du, dv, h, what).
export function layout (kind, W, D) {
  const columns = []
  const boxes = []
  const lobby = kind === 'lobby'
  // Two rows of columns, clear of the door's line.
  for (const fu of lobby ? [0.36, 0.68] : [0.4, 0.72]) {
    for (const fv of [-0.3, 0.3]) columns.push({ u: D * fu, v: W * fv, r: lobby ? 0.55 : 0.4 })
  }
  // Reception desk to one side, facing the door; benches and planters along the other.
  boxes.push({ u: D * 0.58, v: -W * 0.3 + (lobby ? 0 : 1), du: 1.0, dv: lobby ? 5.5 : 4, h: 1.1, what: 'desk' })
  boxes.push({ u: D * 0.5, v: W * 0.36, du: 0.6, dv: 3.2, h: 0.45, what: 'bench' })
  boxes.push({ u: D * 0.24, v: W * 0.38, du: 1.2, dv: 1.2, h: 0.6, what: 'planter' })
  boxes.push({ u: D * 0.24, v: -W * 0.38, du: 1.2, dv: 1.2, h: 0.6, what: 'planter' })
  if (!lobby) boxes.push({ u: D * 0.84, v: W * 0.25, du: 0.4, dv: 4.5, h: 2.2, what: 'board' })
  // The back wall: lifts (a lobby) or the stair and a notice wall (a hall), drawn on the wall, standing in nobody's way.
  const lifts = lobby ? 4 : 2
  return { columns, boxes, lifts }
}

function inRing (ring, x, z) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]; const [xj, zj] = ring[j]
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

function edgeDistance (ring, x, z) {
  let best = Infinity
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i]; const [x1, z1] = ring[(i + 1) % ring.length]
    const ex = x1 - x0; const ez = z1 - z0; const L2 = ex * ex + ez * ez || 1
    const t = Math.max(0, Math.min(1, ((x - x0) * ex + (z - z0) * ez) / L2))
    best = Math.min(best, Math.hypot(x - x0 - ex * t, z - z0 - ez * t))
  }
  return best
}
