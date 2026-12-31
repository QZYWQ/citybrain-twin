// Aerial Mode's flight (ADR-0020): the Tour Craft along an Aerial Route. Pure maths over roam/route.js, no renderer.
// Placed from the data: the river's main channel sampled every 250 m, the bridges where OSM's bridge ways cross it,
// and the towers' Footprints. Map coordinates (east, north) are turned into scene [x, altitude, -north] below.

import { buildRoute, RouteRunner } from './route.js'

const TOWER = { x: 423.6, y: -219.8 }          // Canton Tower, map
const AXIS_X = 430                              // Zhujiang New Town's central axis, midway between IFC and CTF

// Map (east, north, altitude) -> a Waypoint. q is unused by the craft; the chase camera looks at the craft.
const wp = (e, n, alt, name = '') => ({ p: [e, alt, -n], q: [e, alt, -n], dwell: 0, name })
const loopAround = (c, r, from, to, alts, step = 30) => {
  const out = []
  const n = Math.round(Math.abs(to - from) / step)
  for (let i = 0; i <= n; i++) {
    const a = (from + (to - from) * i / n) * Math.PI / 180
    out.push(wp(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, alts[0] + (alts[1] - alts[0]) * Math.sin(Math.PI * i / n)))
  }
  return out
}

export const AERIAL_ROUTES = {
  // The whole loop: down the river from the east past Liede Bridge, round Canton Tower, up the axis between the
  // twin towers, and back east over the New Town.
  river: {
    name: '珠江 · 天际线',
    loop: true,
    speed: 38,
    waypoints: [
      wp(2600, 10, 150, '东段江面'),
      wp(1900, 130, 115),
      wp(1390, 135, 95, '猎德大桥'),
      wp(900, 150, 100),
      wp(520, 95, 120, '江面倒影'),
      wp(-60, 40, 140, '海心桥'),
      ...loopAround(TOWER, 190, 140, 450, [190, 330]).map((w, i) => (i === 3 ? { ...w, name: '环绕广州塔' } : w)),
      wp(AXIS_X, 420, 230),
      wp(AXIS_X, 1020, 250, '双塔之间'),
      wp(AXIS_X + 80, 1520, 270),
      wp(1150, 1650, 290, '珠江新城'),
      wp(1900, 1100, 250),
      wp(2600, 450, 190),
    ],
  },
}

// The Guided Tour's first leg: the same places, one way, ending over the river after the towers.
AERIAL_ROUTES.guided = {
  name: '珠江 · 天际线（导览）',
  loop: false,
  speed: 55,
  waypoints: [
    ...AERIAL_ROUTES.river.waypoints.slice(1, AERIAL_ROUTES.river.waypoints.findIndex(w => w.name === '双塔之间') + 1),
    wp(AXIS_X - 260, 1400, 300),
  ],
}

const G = 9.81
const MAX_BANK = 25 * Math.PI / 180

// Flies a Route as an aircraft: heading along the path, nose up when climbing, banked into turns by the rate of turn
// (a coordinated turn: tan(bank) = speed * turn rate / g), eased so it rolls in rather than snapping.
export class AerialFlight {
  constructor (key = 'river', { speed } = {}) {
    const def = AERIAL_ROUTES[key]
    this.def = def
    this.route = buildRoute(def.waypoints, { loop: def.loop })
    this.runner = new RouteRunner(this.route, { speed: speed ?? def.speed, rampS: 4 })
    this.bank = 0
    this.paused = false
    this.pose = this._pose(0, 0)
  }

  get done () { return this.runner.done }
  get progress () { return this.runner.progress }

  step (dt) {
    if (this.paused || dt <= 0) return this.pose
    const prev = this.pose.heading
    this.runner.step(dt)
    const pose = this._pose(this.runner.s, this.runner.v)
    let turn = pose.heading - prev
    turn = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt
    const want = Math.max(-MAX_BANK, Math.min(MAX_BANK, Math.atan(this.runner.v * turn / G)))
    this.bank += (want - this.bank) * Math.min(1, dt * 1.6)
    pose.bank = this.bank
    this.pose = pose
    return pose
  }

  _pose (s, v) {
    const r = this.route
    const a = r.sample(s).p
    const b = r.sample(s + 6).p
    const back = r.sample(s - 6).p
    const dx = b[0] - back[0]; const dy = b[1] - back[1]; const dz = b[2] - back[2]
    return {
      x: a[0], y: a[1], z: a[2],
      heading: Math.atan2(dz, dx),
      pitch: Math.atan2(dy, Math.hypot(dx, dz)) * 0.6,
      bank: this.bank,
      speed: v,
    }
  }
}
