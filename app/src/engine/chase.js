// The camera behind the Tour Craft in Aerial Mode (ADR-0020). It follows on a damped spring, and the visitor can drag
// to look round the craft and use the wheel to come closer or stand off, all without stopping the flight.
import { Vector3 } from 'three'

const CLEAR = 14                 // metres the camera keeps from any building surface
export const CRAFT_RADIUS = 6.5  // half the wing span, and a little over
const BANK_FULL = 25 * Math.PI / 180

export class ChaseController {
  // follow() returns the craft's { x, y, z, heading }, heading as atan2(dz, dx).
  constructor (ground, follow) {
    this.name = 'chase'
    this.ground = ground
    this.follow = follow
    this.az = 0.35               // round from straight behind, radians
    this.el = 0.3                // above the craft, radians
    this.dist = 62
    this._pos = new Vector3()
    this._look = new Vector3()
    this._want = new Vector3()
    this._drag = null
  }

  enter (rig) { this._drag = null; this.resume(rig) }

  resume (rig) {
    this._pos.copy(rig.camera.position)
    const f = this.follow()
    this._look.set(f.x, f.y, f.z)
  }

  // Where the camera wants to be for a craft pose, kept clear of buildings and above the ground.
  // In a turn the camera swings to the outside, so what the turn goes round (Canton Tower, on the loop) stays in frame
  // beyond the craft. It follows the bank, which the flight already eases in and out.
  station (f, out = this._want) {
    const swing = Math.max(-1, Math.min(1, (f.bank ?? 0) / BANK_FULL)) * 1.35
    const a = f.heading + Math.PI + this.az + swing
    const ce = Math.cos(this.el)
    out.set(f.x + Math.cos(a) * ce * this.dist, f.y + Math.sin(this.el) * this.dist, f.z + Math.sin(a) * ce * this.dist)
    for (let i = 0; i < 10 && this.ground.clearance(out.x, out.y, out.z, CLEAR) < CLEAR; i++) out.y += 12
    out.y = Math.max(out.y, this.ground.heightAt(out.x, out.z) + 6)
    return out
  }

  update (dt, rig) {
    const f = this.follow()
    const want = this.station(f)
    const k = 1 - Math.exp(-dt * 3.2)
    this._pos.lerp(want, k)
    this._look.lerp(this._want.set(f.x, f.y, f.z), 1 - Math.exp(-dt * 8))
    rig.camera.position.copy(this._pos)
    rig.controls.target.copy(this._look)
    rig.camera.lookAt(this._look)
  }

  // The near plane must stay in front of the craft, which the Ground knows nothing about (ADR-0018).
  nearCap (cam) {
    const f = this.follow()
    return Math.max(0.3, (Math.hypot(cam.x - f.x, cam.y - f.y, cam.z - f.z) - CRAFT_RADIUS) * 0.5)
  }

  pointer (type, e) {
    if (type === 'down' && e.button === 0) this._drag = { x: e.clientX, y: e.clientY }
    else if (type === 'up' || (type === 'move' && !(e.buttons & 1))) this._drag = null
    else if (type === 'move' && this._drag) {
      this.az -= (e.clientX - this._drag.x) * 0.006
      this.el = Math.max(-0.15, Math.min(1.3, this.el + (e.clientY - this._drag.y) * 0.005))
      this._drag = { x: e.clientX, y: e.clientY }
    } else if (type === 'wheel') {
      this.dist = Math.max(18, Math.min(420, this.dist * Math.exp(e.deltaY * 0.0012)))
    }
  }
}
