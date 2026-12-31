// The one owner of the camera. Everything that moves the view goes through here: the person's pointer, a flight to a
// new view, and a path being driven (the Tour, a Roam). Only one of them has the camera at a time:
//   drive > flight > the person, and a tool can hold the pointer for itself.
// "The person" is one controller at a time (ADR-0017): the map controls by default, or Walk Mode, the chase behind the
// Tour Craft, or Building Inspect. A controller is { name, enter(rig), leave(rig), resume(rig), update(dt, rig),
// pointer(type, event, rig) }, all optional but update. enter() runs when the controller first has the camera, which is
// after any flight or drive in progress; resume() when the camera comes back to it later.
// A flight that isn't the controller's own (flyTo without { own: true }), or a drive, ends the controller: the camera
// was sent somewhere for another reason, so the person is back on the map. onDrop(ctl) says so.
import { Vector3 } from 'three'
import { MapControls } from 'three/addons/controls/MapControls.js'

const ease = t => t * t * t * (t * (t * 6 - 15) + 10)
const MAX_POLAR = Math.PI * 0.492

export class CameraRig {
  // onJump: the view changed more than damping would, so anything cached against the old view is stale.
  constructor (camera, dom, { onJump = () => {}, onDrop = () => {} } = {}) {
    this.camera = camera
    this.onJump = onJump
    this.onDrop = onDrop
    const c = this.controls = new MapControls(camera, dom)
    c.enableDamping = true
    c.dampingFactor = 0.08
    c.screenSpacePanning = false
    // The wheel zooms toward what's under the pointer, as a map does, not toward the middle of the screen (iteration 3).
    c.zoomToCursor = true
    c.minDistance = 8
    c.maxDistance = 16000
    c.maxPolarAngle = MAX_POLAR
    this._flight = null
    this._driver = null
    this._holds = new Set()
    this._move = new Vector3()
    this._ctl = null
    this._entered = false
    // Pointer input for a controller. MapControls has its own listeners and is switched off while a controller runs.
    // A release always gets through, so a drag can't outlive the button however control changed in between.
    const fwd = type => e => { if (this._ctl?.pointer && (this.userControl || type === 'up')) this._ctl.pointer(type, e, this) }
    dom.addEventListener('pointerdown', fwd('down'))
    addEventListener('pointermove', fwd('move'))
    addEventListener('pointerup', fwd('up'))
    addEventListener('pointercancel', fwd('up'))
    dom.addEventListener('wheel', e => { if (this._ctl?.pointer && this.userControl) { e.preventDefault(); this._ctl.pointer('wheel', e, this) } }, { passive: false })
  }

  // The near plane's upper limit from the controller holding the camera, if it has one.
  nearCap (pos) { return (this._driver ?? this._ctl)?.nearCap?.(pos) ?? Infinity }

  // Where the visitor is: the person's own spot once a controller holding one has the camera (Walk Mode), otherwise the camera.
  visitor () { return (this._driver ? this._driver.visitor?.() : this._entered && this._ctl?.visitor?.()) || this.camera.position }

  // Which controller has the person's input: 'map', or the name of the one set.
  get controller () { return this._ctl?.name ?? 'map' }

  // Hands the person's input to a controller, or back to the map controls with null. A flight or drive in progress
  // keeps the camera; the controller enters from wherever it ends.
  setController (ctl) {
    if (ctl === this._ctl) return
    this._ctl?.leave?.(this)
    this._ctl = ctl
    this._entered = false
    if (ctl && this.mode === 'free') { this._entered = true; ctl.enter?.(this) }
    if (!ctl) this._allowThisView()
    this._sync()
    this.onJump()
  }

  _drop () {
    const ctl = this._ctl
    if (!ctl) return
    this.setController(null)
    this.onDrop(ctl)
  }

  get mode () { return this._driver ? 'drive' : this._flight ? 'flight' : 'free' }
  get target () { return this.controls.target }
  // Whether the person's pointer currently moves the camera.
  get userControl () { return this.mode === 'free' && this._holds.size === 0 }

  pose () { return { p: this.camera.position.toArray(), q: this.controls.target.toArray() } }

  // A tool that needs the pointer takes it for as long as it wants: box-select, for instance.
  hold (who, on) {
    if (on) this._holds.add(who)
    else this._holds.delete(who)
    this._sync()
  }

  setView (p, q) {
    this._apply(p, q)
    this._allowThisView()
    this._resume()
    this.onJump()
  }

  // Resolves when the flight ends, when something takes the camera away, or at once if a drive already has it.
  flyTo (p, q, dur = 2.4, { arc = 0, own = false } = {}) {
    if (this._driver) return Promise.resolve()       // whoever has the camera keeps it
    if (!own) this._drop()
    this._flight?.resolve()
    const p0 = this.camera.position.clone(); const q0 = this.controls.target.clone()
    const p1 = new Vector3(...p); const q1 = new Vector3(...q)
    return new Promise(resolve => {
      this._flight = { t: 0, dur, p0, q0, p1, q1, arc, resolve }
      this._sync()
    })
  }

  // A paused rig does not move the camera by itself: a flight in progress waits where it is instead of creeping on, so
  // the visitor who stopped the Guided Tour gets the same view back when they start it again. What the visitor's own
  // pointer does is a separate question (hold()).
  setPaused (on) { this._paused = !!on }

  // A flight to a far-off view: its length sets its time, and it climbs over what's between.
  flyAcross (p, q, { own = false } = {}) {
    const d = this.camera.position.distanceTo(new Vector3(...p))
    return this.flyTo(p, q, Math.min(6, 1.2 + d / 700), { arc: Math.min(700, d * 0.22), own })
  }

  // Keys held for flying: forward, right and up, each -1, 0 or 1. Speed is in metres per second at cruising height, and eases
  // down near the ground, where the same speed would be a blur.
  setMotion (m) { this._motion = m }

  // The camera's target can't leave these bounds in free movement: { minX, maxX, minZ, maxZ }. Past them there's nothing to see.
  setBounds (b) { this._bounds = b }

  // Ends a flight where it is.
  stopFlight () {
    const f = this._flight
    if (!f) return
    this._flight = null
    this._allowThisView()
    this._sync()
    this._resume()
    this.onJump()
    f.resolve()
  }

  // Hands the camera to step(dt), which returns { p, q } each frame. Returns the function that hands it back.
  drive (step, { visitor, nearCap, keepController = false } = {}) {
    if (!keepController) this._drop()
    if (this._flight) { this._flight.resolve(); this._flight = null }
    const driver = { step, visitor, nearCap }
    this._driver = driver
    this._sync()
    return () => {
      if (this._driver !== driver) return
      this._driver = null
      this._allowThisView()
      this._sync()
      this._resume()
      this.onJump()
      if (this.userControl && !this._ctl) this.controls.update()
    }
  }

  update (dt) {
    if (this._driver) {
      const d = this._driver
      const pose = d.step(dt)
      // step() may have ended the drive, as the Tour does on its last frame.
      if (pose && this._driver === d) this._apply(pose.p, pose.q)
    } else if (this._flight && !this._paused) {
      const f = this._flight
      f.t += dt
      const k = ease(Math.min(1, f.dur > 0 ? f.t / f.dur : 1))
      this.camera.position.lerpVectors(f.p0, f.p1, k)
      if (f.arc) this.camera.position.y += Math.sin(Math.PI * k) * f.arc
      this.controls.target.lerpVectors(f.q0, f.q1, k)
      this.camera.lookAt(this.controls.target)
      if (f.t >= f.dur) {
        this._flight = null
        this._allowThisView()
        this._sync()
        this._resume()
        this.onJump()
        f.resolve()
      }
    }
    if (this.userControl && this._ctl) {
      this._ctl.update(dt, this)
    } else if (this.userControl) {
      this._fly(dt)
      this.controls.update()
      this._keepInBounds()
      // Once the person has moved back up from a low view, the usual limit applies again.
      this.controls.maxPolarAngle = Math.max(MAX_POLAR, Math.min(this.controls.maxPolarAngle, this._polar() + 1e-4))
    }
  }

  _fly (dt) {
    const m = this._motion
    if (!m || (!m.forward && !m.right && !m.up)) return
    const cam = this.camera.position
    this._move.subVectors(this.controls.target, cam).setY(0)
    if (this._move.lengthSq() < 1e-6) return
    this._move.normalize()
    const v = m.speed * (m.fast ? 3 : 1) * Math.min(1, Math.max(0.12, cam.y / 150)) * dt
    const dx = (this._move.x * m.forward - this._move.z * m.right) * v
    const dz = (this._move.z * m.forward + this._move.x * m.right) * v
    const dy = Math.max(m.up * v, 3 - cam.y)
    cam.x += dx; cam.y += dy; cam.z += dz
    this.controls.target.x += dx; this.controls.target.y += dy; this.controls.target.z += dz
    this.onJump()
  }

  _polar () {
    this._move.subVectors(this.camera.position, this.controls.target)
    return Math.acos(Math.max(-1, Math.min(1, this._move.y / Math.max(this._move.length(), 1e-6))))
  }

  // A view handed over from outside can be lower than the pointer is allowed to go: a Bookmark low over the river, looking up
  // at the towers. Left to the limit, the camera would jump the moment the person took over, so the limit gives way to it.
  _allowThisView () {
    this.controls.maxPolarAngle = Math.max(MAX_POLAR, this._polar() + 1e-4)
  }

  _keepInBounds () {
    const b = this._bounds
    if (!b) return
    const t = this.controls.target
    const dx = Math.max(b.minX, Math.min(b.maxX, t.x)) - t.x
    const dz = Math.max(b.minZ, Math.min(b.maxZ, t.z)) - t.z
    if (!dx && !dz) return
    t.x += dx; t.z += dz
    this.camera.position.x += dx; this.camera.position.z += dz
  }

  _apply (p, q) {
    this.camera.position.set(...p)
    this.controls.target.set(...q)
    this.camera.lookAt(this.controls.target)
  }

  _resume () {
    if (this._driver || this._flight || !this._ctl) return
    if (this._entered) { this._ctl.resume?.(this); return }
    this._entered = true
    this._ctl.enter?.(this)
  }

  _sync () { this.controls.enabled = this.userControl && !this._ctl }
}
