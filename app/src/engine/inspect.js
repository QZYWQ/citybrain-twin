// Building Inspect (CONTEXT.md): the camera orbits one building and never loses it. Drag orbits, the wheel approaches
// until the camera is GAP from the nearest wall, Q and E move the point looked at up and down the building.
import { Vector3 } from 'three'

const GAP = 7                    // metres from any building surface
const DAMP = 6

export class InspectController {
  // b: Ground.building(id)
  constructor (ground, b) {
    this.name = 'inspect'
    this.ground = ground
    this.b = b
    const h = b.roof - b.ground
    this.focus = new Vector3(b.cx, b.ground + h * (h > 60 ? 0.45 : 0.6), b.cz)
    this.minDist = Math.max(b.radius * 0.6, 12)
    this.maxDist = Math.max(b.radius * 9, h * 2.6, 240)
    this.auto = false
    this.az = 0; this.el = 0.4; this.dist = 100
    this._cur = { az: 0, el: 0.4, dist: 100 }
    this._drag = null
    this._p = new Vector3()
  }

  // A good first view: far enough to see the whole building, from the side the camera is already on.
  opening (from) {
    const h = this.b.roof - this.b.ground
    const dist = Math.min(this.maxDist, Math.max(this.b.radius * 3.2, h * 1.15, 70))
    const az = Math.atan2(from.z - this.focus.z, from.x - this.focus.x)
    return this._at(az, 0.38, dist, new Vector3())
  }

  enter (rig) { this._drag = null; this.resume(rig) }

  resume (rig) {
    const c = rig.camera.position
    const dx = c.x - this.focus.x; const dy = c.y - this.focus.y; const dz = c.z - this.focus.z
    const d = Math.max(Math.hypot(dx, dy, dz), 1)
    this.az = Math.atan2(dz, dx)
    this.el = Math.asin(Math.max(-1, Math.min(1, dy / d)))
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, d))
    Object.assign(this._cur, { az: this.az, el: this.el, dist: this.dist })
    this._apply(rig)
  }

  update (dt, rig) {
    const m = rig._motion
    const h = this.b.roof - this.b.ground
    if (this.auto) this.az += dt * 0.14
    if (m) {
      if (m.up) this.focus.y = Math.max(this.b.ground + 2, Math.min(this.b.roof, this.focus.y + m.up * Math.max(h, 20) * 0.35 * dt))
      if (m.right) this.az += m.right * 0.7 * dt
      if (m.forward) this.dist *= Math.exp(-m.forward * 0.9 * dt)
    }
    this.el = Math.max(-0.1, Math.min(1.35, this.el))
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist))
    const k = 1 - Math.exp(-dt * DAMP)
    const c = this._cur
    c.az += (this.az - c.az) * k; c.el += (this.el - c.el) * k; c.dist += (this.dist - c.dist) * k
    // Never into a wall: stand off, then climb, until clear. What's wanted follows, so the wheel stops at the wall.
    for (let i = 0; i < 16; i++) {
      this._at(c.az, c.el, c.dist, this._p)
      if (this.ground.clearance(this._p.x, this._p.y, this._p.z, GAP) >= GAP) break
      c.dist *= 1.06; c.el = Math.min(1.35, c.el + 0.02)
      if (this.dist < c.dist) this.dist = c.dist
    }
    this._apply(rig)
  }

  pointer (type, e) {
    if (type === 'down' && e.button === 0) this._drag = { x: e.clientX, y: e.clientY }
    else if (type === 'up' || (type === 'move' && !(e.buttons & 1))) this._drag = null
    else if (type === 'move' && this._drag) {
      this.az += (e.clientX - this._drag.x) * 0.006
      this.el += (e.clientY - this._drag.y) * 0.005
      this._drag = { x: e.clientX, y: e.clientY }
      this.auto = false
    } else if (type === 'wheel') {
      this.dist *= Math.exp(e.deltaY * 0.0012)
    }
  }

  _at (az, el, dist, out) {
    const ce = Math.cos(el)
    out.set(this.focus.x + Math.cos(az) * ce * dist, this.focus.y + Math.sin(el) * dist, this.focus.z + Math.sin(az) * ce * dist)
    out.y = Math.max(out.y, this.ground.heightAt(out.x, out.z) + 1.6)
    return out
  }

  _apply (rig) {
    this._at(this._cur.az, this._cur.el, this._cur.dist, this._p)
    rig.camera.position.copy(this._p)
    rig.controls.target.copy(this.focus)
    rig.camera.lookAt(this.focus)
  }
}
