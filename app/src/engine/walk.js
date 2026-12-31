// Walk Mode (CONTEXT.md): on the ground, in first person with the eye 1.7 m up, or in Third-Person View from behind the
// Protagonist (ADR-0030). The Ground query keeps the walker out of walls and water and on the Plate. A rig controller
// (ADR-0017): WASD from rig.setMotion, drag to look.
export const EYE = 1.7
// Outdoor footprints on the two counted wall pins. Horizontal reach of this
// protagonist above the feet. The boundary test measures the current GLB and
// checks this circle covers that reach. It is not a pass for every surface,
// and it does not scale or hide the body.
// docs/proof/next/T06/red-boundary.json.
export const RADIUS = 0.72
// Surfaces a zero vertex count on those two pins does not cover. The pins are named by OSM ref, not by footprint id:
// ids are list positions and move when the District is re-cut (T12), refs say which building is meant.
export const OUTDOOR_RADIUS_SCOPE = Object.freeze({
  fullScene: false,
  countedPins: Object.freeze(['w184738716', 'w301319400']),
  unmeasured: Object.freeze([
    'office-glass',
    'furniture',
    'hall-front-inner',
    'car-side-walls',
    'door-jamb',
    'other-buildings',
    'bridge',
    'bank',
  ]),
})
// Standing circle at a doorway, in the lift car, and beside furniture. Not the
// Interior. The lift opening is 1.4 m, and a 0.66 m circle does not leave a
// path through it, so this stays 0.35 m. The same call also passes RADIUS as
// the solid hall wall, because a body stopped 0.35 m from that wall still
// stands in it.
const STAND = 0.35
const WALK = 1.4                 // m/s
const RUN = 4.0
// Third-person cruise speeds. The distance clock adapts cadence to clip stride.
const GAIT_WALK = 1.5
const GAIT_RUN = 3.4
const LOOK = 0.0042              // radians per pixel dragged
const PITCH = 1.25
// Third-Person View: how far behind, the height it swings round, and how much further down it looks than the walker does.
export const FOLLOW = 4.0
const PIVOT = 1.2
const TILT = -0.12
const TILT_RANGE = [-0.85, 0.4]
const CAMERA_R = 0.25            // m the camera keeps from a wall
const BOOM_STEP = 0.2            // m tested at a time, walking the line out from the person
const BOOM_HALVINGS = 6          // then narrowed down to a few mm, so the camera doesn't move in steps
const BOOM_OUT = 2.5             // m/s it eases back out; it comes in at once
const TOO_CLOSE = 0.8            // m: nearer than this the camera would be inside the body, so the body isn't drawn
const CEILING = 2.2              // m above an indoor floor the camera stays under, the lowest ceiling being the lift's 2.4
const TURN = 10                  // rad/s the body turns toward where it's going
const ACCELERATION = 6.5          // m/s²
const BRAKE = 8.5                // m/s²
const TURN_BRAKE = 19           // m/s² when changing direction
const STEP_TURN = 5.5           // rad/s, buys time for an alternating support step
const angleDelta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b))
const gaitOf = speed => speed < 0.2 ? 'Idle' : speed < (WALK + RUN) / 2 ? 'Walk' : 'Run'

export class WalkController {
  // blocked(x, z): somewhere else a person can't step, such as an open Excavation.
  // space: the Interiors (roam/interiors.js), which decide steps through their doors and inside, and the floor there.
  // third: Third-Person View, the camera behind the person; otherwise first person. Whichever it is, the walker's own x, y
  // (the eye) and z are where the person is.
  constructor (ground, { blocked = () => false, space = null, third = false, exteriorRadius = RADIUS, standingRadius = STAND, groundedGait = false } = {}) {
    this.name = 'walk'
    this.ground = ground
    this.blocked = blocked
    this.space = space
    this.exteriorRadius = exteriorRadius
    this.standingRadius = standingRadius
    this.groundedGait = groundedGait
    this.x = 0; this.y = 0; this.z = 0
    this.yaw = 0; this.pitch = 0
    this.level = 0                  // 0 on the street and in the halls; up on an Office Floor, its level (ADR-0027)
    this.still = true               // no movement keys held: what a lift answers
    this.third = third
    this.placed = false             // put somewhere yet; until then there's only the camera to go by
    this.heading = 0                // where the Protagonist faces
    this.speed = 0                  // m/s actually covered over the ground
    this.boom = null                // m from the person to the camera now; null to take whatever is free at once
    this._drag = null
  }

  enter (rig) { this._drag = null; this.resume(rig) }

  // Lands wherever the camera now is, facing where it looks, on the Office Floor if the camera is on one. A spot inside a
  // wall or in the water moves to the nearest place a person can stand.
  resume (rig) {
    if (this.third && this.placed) {                    // the camera isn't the person: they're where they were
      this.space?.settle()
      this.level = this.space?.levelAt(this.x, this.z, this.y - EYE) ?? 0
      this.y = this._floor(this.x, this.z) + EYE
      this.boom = null
      this._apply(rig)
      return
    }
    const c = rig.camera.position; const t = rig.target
    this.space?.settle()
    this.level = this.space?.levelAt(c.x, c.z, c.y - EYE) ?? 0
    const s = this._stand(c.x, c.z)
    this.x = s.x; this.z = s.z
    this.y = this._floor(s.x, s.z) + EYE
    const dx = t.x - c.x; const dz = t.z - c.z
    if (Math.hypot(dx, dz) > 1e-3) this.yaw = Math.atan2(dz, dx)
    this.pitch = Math.max(-PITCH, Math.min(PITCH, Math.atan2(t.y - c.y, Math.hypot(dx, dz))))
    if (this.pitch < -1.0) this.pitch = -0.12           // handed a view from high above: look ahead, not at the feet
    this._arrive(rig)
  }

  // Puts the walker at a spot facing a heading, at once, on the street's level unless told which. For a Guided Tour leg that
  // starts somewhere.
  place (rig, x, z, yaw, pitch = -0.05, level = 0) {
    this.space?.settle()
    this.level = level
    const s = this._stand(x, z)
    this.x = s.x; this.z = s.z; this.yaw = yaw; this.pitch = pitch
    this.y = this._floor(s.x, s.z) + EYE
    this._arrive(rig)
  }

  _arrive (rig) {
    this.heading = this.yaw; this.speed = 0; this.placed = true; this.boom = null
    this._apply(rig)
  }

  // First person or Third-Person View, now.
  setThird (on, rig) { this.third = on; this.heading = this.yaw; this.boom = null; this._apply(rig) }

  // Where the camera and what it looks at will be for someone put here: a flight ends there, so handing over doesn't jump.
  poseAt (x, z, yaw, pitch, floor, level = 0) {
    const d = this._aim(yaw, pitch)
    return { p: this._camera(x, floor, z, d, this._reach(x, floor + PIVOT, z, d, level), level), q: this._lookPoint(x, floor, z, d) }
  }

  // Where the person is, for whatever depends on that and not on the camera (the rig hands this on, ADR-0030).
  visitor () { return this }

  // The Protagonist as it should be drawn this frame; null when there's nobody to draw.
  get body () {
    if (!this.third || this.boom <= TOO_CLOSE) return null
    return {
      x: this.x, feet: this.y - EYE, z: this.z, heading: this.heading, speed: this.speed, gait: gaitOf(this.speed),
      onStreet: !this.level && !this.space?.at(this.x, this.z),
    }
  }

  // Where to stand for (x, z): there, if it's inside or up on an Office Floor; otherwise the nearest spot on the street.
  _stand (x, z) {
    if (this.level || this.space?.at(x, z)) return { x, z }
    return this.ground.standNear(x, z, this.exteriorRadius) ?? { x, z }
  }

  update (dt, rig) {
    const m = rig._motion
    this.still = !(m && (m.forward || m.right))
    this.space?.update(dt, this)
    const x0 = this.x; const z0 = this.z
    if (dt > 0) {
      if (this.groundedGait && this.third) this._groundedStep(m, dt)
      else if (!this.still) this._directStep(m, dt)
      this.speed = Math.hypot(this.x - x0, this.z - z0) / dt
    }
    // Eases onto the ground rather than snapping, so the 8 m grid's bilinear steps don't jolt the eye. In a lift, the eye
    // rides with the car's floor.
    const gy = this._floor(this.x, this.z) + EYE
    if (this.space?.carrying(this) || this.ground.sampleStreet?.contains(this.x, this.z)) this.y = gy
    else this.y += (gy - this.y) * Math.min(1, dt * 8)
    this._apply(rig, dt)
  }

  _directStep (motion, dt) {
    const v = (motion.fast ? RUN : WALK) * dt / (Math.hypot(motion.forward, motion.right) || 1)
    const fx = Math.cos(this.yaw); const fz = Math.sin(this.yaw)
    const intent = this._moveTo(
      this.x + (fx * motion.forward - fz * motion.right) * v,
      this.z + (fz * motion.forward + fx * motion.right) * v,
    )
    this._turnTo(intent, dt)
  }

  _groundedStep (motion, dt) {
    const wish = this.still ? this.heading : this.yaw + Math.atan2(motion.right, motion.forward)
    const offset = Math.abs(angleDelta(wish, this.heading))
    const speedLimit = this.still ? 0 : motion.fast ? GAIT_RUN : GAIT_WALK
    // Decelerate into a sharp pivot; smaller turns take a curved step.
    const alignment = Math.max(0, Math.min(1, (Math.cos(offset) - 0.45) / 0.55))
    const requested = speedLimit * alignment
    const brake = offset > Math.PI / 3 ? TURN_BRAKE : BRAKE
    const change = Math.max(-brake * dt, Math.min(ACCELERATION * dt, requested - this.speed))
    const speed = Math.max(0, this.speed + change)
    const brakingForPivot = !this.still && alignment === 0 && speed > 0.55
    if (!brakingForPivot) this._turnTo(wish, dt, STEP_TURN)
    if (speed < 0.001 || (alignment === 0 && !brakingForPivot)) return
    this._moveTo(this.x + Math.cos(this.heading) * speed * dt, this.z + Math.sin(this.heading) * speed * dt)
  }

  _moveTo (tx, tz) {
    const local = !this.level && this.ground.sampleStreet?.step(this.x, this.z, tx, tz)
    if (local) { tx = local.x; tz = local.z }
    const heading = Math.atan2(tz - this.z, tx - this.x)
    // Up on an Office Floor, the floor decides every step; there's no street to fall back on.
    const p = this.space?.collide(this.x, this.z, tx, tz, this.standingRadius, this.level, this.exteriorRadius) ??
      (this.level ? { x: this.x, z: this.z } : this.ground.collide(this.x, this.z, tx, tz, this.exteriorRadius))
    if (this.level || !this.blocked(p.x, p.z)) { this.x = p.x; this.z = p.z }
    return heading
  }

  // Indoors, the floor of the building or the lift; outside, the ground.
  _floor (x, z) { return this.space?.floorAt(x, z, this.level) ?? this.ground.sampleStreet?.floorAt(x, z) ?? this.ground.heightAt(x, z) }

  pointer (type, e) {
    if (type === 'down' && e.button === 0) this._drag = { x: e.clientX, y: e.clientY }
    else if (type === 'up' || (type === 'move' && !(e.buttons & 1))) this._drag = null
    else if (type === 'move' && this._drag) {
      this.yaw += (e.clientX - this._drag.x) * LOOK
      this.pitch = Math.max(-PITCH, Math.min(PITCH, this.pitch - (e.clientY - this._drag.y) * LOOK))
      this._drag = { x: e.clientX, y: e.clientY }
    }
  }

  _apply (rig, dt = null) {
    if (this.third) { this._follow(rig, dt); return }
    const cp = Math.cos(this.pitch)
    rig.camera.position.set(this.x, this.y, this.z)
    rig.controls.target.set(this.x + Math.cos(this.yaw) * cp * 10, this.y + Math.sin(this.pitch) * 10, this.z + Math.sin(this.yaw) * cp * 10)
    rig.camera.lookAt(rig.controls.target)
  }

  _follow (rig, dt) {
    const d = this._aim(this.yaw, this.pitch)
    const floor = this.y - EYE
    const free = this._reach(this.x, floor + PIVOT, this.z, d, this.level)
    // In at once, so a wall is never seen from inside; back out gently, so walking past a corner doesn't jerk the view.
    this.boom = this.boom === null || dt === null || free < this.boom ? free : Math.min(free, this.boom + BOOM_OUT * dt)
    const c = this._camera(this.x, floor, this.z, d, this.boom, this.level)
    rig.camera.position.set(c[0], c[1], c[2])
    // The target is what it looks at, so a pose saved here (a Bookmark, the way back from Building Inspect) is what was on screen.
    const q = this._lookPoint(this.x, floor, this.z, d)
    rig.controls.target.set(...q)
    rig.camera.lookAt(...q)
  }

  _lookPoint (x, floor, z, d) { return [x + d[0] * 10, floor + PIVOT + d[1] * 10, z + d[2] * 10] }

  _turnTo (want, dt, rate = TURN) {
    const off = angleDelta(want, this.heading)
    this.heading += Math.sign(off) * Math.min(Math.abs(off), rate * dt)
  }

  _aim (yaw, pitch) {
    const tilt = Math.max(TILT_RANGE[0], Math.min(TILT_RANGE[1], pitch + TILT))
    const c = Math.cos(tilt)
    return [Math.cos(yaw) * c, Math.sin(tilt), Math.sin(yaw) * c]
  }

  // How far behind (x, py, z) the camera can stand, walking the line out from the person.
  _reach (x, py, z, d, level) {
    const room = level ? null : this.space?.roomAt(x, z) ?? null
    const clear = (a, b) => this._passes(x - d[0] * a, z - d[2] * a, x - d[0] * b, z - d[2] * b, py - d[1] * b, level, room)
    let done = 0
    while (done < FOLLOW) {
      let next = Math.min(FOLLOW, done + BOOM_STEP)
      if (clear(done, next)) { done = next; continue }
      for (let i = 0; i < BOOM_HALVINGS; i++) {
        const mid = (done + next) / 2
        if (clear(done, mid)) done = mid; else next = mid
      }
      break
    }
    return done
  }

  // Indoors the camera goes where a person could, and stays in: the façade would stand between it and the person, because a
  // building's outer walls are solid from outside (ADR-0023). On the street only buildings stop it.
  _passes (x, z, tx, tz, y, level, room) {
    if (!level && !room) return this.ground.clearance(tx, y, tz, CAMERA_R) >= CAMERA_R &&
      (this.ground.sampleStreet?.cameraClear(tx, y, tz) ?? true)
    if (room && room.toLocal(tx, tz)[0] < CAMERA_R) return false       // not through the doorway either
    const step = room ? room.collide(x, z, tx, tz, CAMERA_R) : this.space.collide(x, z, tx, tz, CAMERA_R, level)
    return !!step && step.x === tx && step.z === tz
  }

  _camera (x, floor, z, d, boom, level) {
    const cx = x - d[0] * boom; const cz = z - d[2] * boom
    // Pulled right in, the camera is where the eyes would be, not at the chest.
    let y = floor + PIVOT - d[1] * boom + (EYE - PIVOT) * Math.max(0, 1 - boom / TOO_CLOSE)
    const indoors = level || this.space?.at(cx, cz, level)
    y = Math.max(y, (indoors ? floor : this.ground.heightAt(cx, cz)) + CAMERA_R)
    return [cx, indoors ? Math.min(y, floor + CEILING) : y, cz]
  }
}
