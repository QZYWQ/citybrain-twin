// What is open onto the Utility Network right now: an X-ray lens, an Excavation (or a Cross-Section, which is a very thin
// one), or nothing. Holds the rules for how they interact, so no caller has to:
//   - an Excavation closes the lens, and filling it in reopens the lens if the view is still underground (ADR-0009)
//   - leaving the underground view takes both with it
// It never draws. It tells its adapter what to show, and a test can be the adapter. See ADR-0012.
//
// adapter: { lens(x, z, r), floor(on), cut(spec), fill(), look('xray' | 'cut'), tween(dur, fn(k)) }
// A floor lens opens only the ground: what stands on it stays, as for someone walking (Walk Mode's X-ray window).

export class BelowView {
  constructor (adapter) {
    this.a = adapter
    this.entered = null         // the lens to come back to: { x, z, r }
    this.lens = { x: 0, z: 0, r: 0 }
    this.pit = null             // { x, z, hx, hz, angle, depth, ground }
    this._tween = null
  }

  get underground () { return !!this.entered }

  enter (x, z, r = 520, dur = 2.2, { floor = false } = {}) {
    this.entered = { x, z, r }
    this.floor = floor
    this.a.floor?.(floor)
    // An open cut keeps the lens shut; filling it opens this lens (ADR-0009).
    if (this.pit) return
    this.a.look('xray')
    this._openLens(x, z, r, dur)
  }

  // Moves an open lens with someone walking: Walk Mode's X-ray window follows the walker. A cut stays where it was dug.
  follow (x, z) {
    if (!this.entered || this.pit) return
    this.entered.x = x; this.entered.z = z
    this.lens.x = x; this.lens.z = z
    this.a.lens(x, z, this.lens.r)
  }

  leave (dur = 1.2) {
    this.entered = null
    this._clearPit()
    // A floor lens stays floor-only while it closes, or everything round the walker would vanish as it shrank.
    this._closeLens(dur, () => { this.floor = false; this.a.floor?.(false) })
  }

  cut (spec) {
    if (this.entered) this._closeLens(0.9)
    this.a.look('cut')
    this.a.cut(spec)
    this.pit = spec
  }

  fill () {
    const had = !!this.pit
    this._clearPit()
    this.a.look('xray')
    if (had && this.entered) this._openLens(this.entered.x, this.entered.z, this.entered.r, 1.2)
  }

  // Whether what stands on the surface at a point is removed, so it can't be picked. Must agree with cutAway().
  hides (x, z) {
    return this.floor ? this.inCut(x, z) : this.exposes(x, z)
  }

  // Whether the ground at a point is open, so what's under it can be seen. Must agree with cutGround() in materials/building.js.
  exposes (x, z) {
    const L = this.lens
    if (L.r > 0.5 && Math.hypot(x - L.x, z - L.z) < L.r) return true
    return this.inCut(x, z)
  }

  // Inside an open Excavation, or within margin of its edge: where someone walking must not step.
  inCut (x, z, margin = 0) {
    const P = this.pit
    if (!P) return false
    const dx = x - P.x; const dz = z - P.z
    const c = Math.cos(P.angle ?? 0); const s = Math.sin(P.angle ?? 0)
    return Math.abs(dx * c + dz * s) < P.hx + margin && Math.abs(-dx * s + dz * c) < P.hz + margin
  }

  _clearPit () {
    this.pit = null
    this.a.fill()
  }

  _openLens (x, z, r, dur) {
    this.lens.x = x; this.lens.z = z
    this._animateLens(this.lens.r, r, dur)
  }

  _closeLens (dur, done) {
    this._animateLens(this.lens.r, 0, dur, done)
  }

  // Only the newest change of the lens runs, so opening right after closing can't leave two of them fighting.
  _animateLens (r0, r1, dur, done) {
    const token = (this._tween = {})
    this.a.tween(dur, k => {
      if (this._tween !== token) return
      // The centre is read each step, so a lens that follows a walker keeps up while it opens.
      this.lens = { x: this.lens.x, z: this.lens.z, r: r0 + (r1 - r0) * k }
      this.a.lens(this.lens.x, this.lens.z, this.lens.r)
      if (k >= 1) done?.()
    })
  }
}
