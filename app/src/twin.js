// The scene's control surface: what the Cockpit, the Tour and a Roam are allowed to do to the 3D world.
// The camera lives in engine/rig.js, the layers in scene/manifest.js, and what's open below ground in layers/below-view.js.
import { MathUtils, Plane, Raycaster, Vector2, Vector3 } from 'three'
import { Engine } from './engine/Engine.js'
import { CameraRig } from './engine/rig.js'
import { assemble } from './scene/assembly.js'
import { LAYERS } from './scene/manifest.js'
import { qualityProfile } from './scene/quality.js'
import { shared } from './materials/building.js'
import { Perf } from './engine/perf.js'
import { junctionIds } from './sim/junctions.js'
import { FloorExplorer } from './layers/floor-explorer.js'

const ease = t => t * t * t * (t * (t * 6 - 15) + 10)

export class Twin {
  constructor (canvas, opts) {
    this.canvas = canvas
    this.opts = opts
    this.engine = new Engine(canvas, opts)
    this.tweens = []
    this.listeners = new Set()
    this.raycaster = new Raycaster()
    this.autoRender = !opts.manual
  }

  async init (onProgress = () => {}) {
    const e = this.engine
    onProgress('正在建立大气模型', 0.04)
    await e.initSky()
    e.initPost()
    this.size()
    addEventListener('resize', () => this.size())

    this.profile = qualityProfile(e.quality)
    this.scene = await assemble(LAYERS, { engine: e, profile: this.profile, tween: (d, f, o) => this.tween(d, f, o) }, (text, p) => onProgress(text, 0.06 + p * 0.9))
    Object.assign(this, this.scene.layers)
    for (const o of this.scene.unreflected()) this.water.excludeFromReflection(o)
    const office = this.interiors?.offices.find(({ office }) => office.hall.def.key === 'zhongwen')
    if (office) {
      this.floorExplorer = new FloorExplorer(e, office.office)
      if (this.streetCameras) office.life.bindStreetCameras(this.streetCameras, () => ({
        cars: this.traffic.sim.cars.length, boats: this.boats?.sim.boats.length ?? 0,
      }))
    }
    if (this.streetCameras) {
      this.streetCameras.bridgeReflection = cam => this.water.render(e.renderer, e.scene, cam)
    }
    this.under.onCut = spec => this.traffic.setCut(spec)

    this.rig = new CameraRig(e.camera, this.canvas, { onJump: () => { e.shadowDirty = true } })
    e.nearCap = pos => this.rig.nearCap(pos)
    const xs = this.boundary.ring.map(p => p[0]); const ys = this.boundary.ring.map(p => p[1])
    this.rig.setBounds({ minX: Math.min(...xs) - 200, maxX: Math.max(...xs) + 200, minZ: -Math.max(...ys) - 200, maxZ: -Math.min(...ys) + 200 })
    this.rig.setView([-900, 640, 1500], [350, 20, -700])
    this.rig.controls.update()

    e.frameListeners.push((dt, t) => this._tick(dt, t))
    this.setHour(16.33)
    return this
  }

  size () {
    this.engine.setSize(innerWidth, innerHeight)
  }

  _tick (dt, t) {
    const t0 = this.perf ? performance.now() : 0
    const e = this.engine
    for (const tw of this.tweens) {
      tw.t += dt
      const k = Math.min(1, tw.dur > 0 ? tw.t / tw.dur : 1)
      tw.fn(tw.easing ? ease(k) : k, k)
    }
    this.tweens = this.tweens.filter(tw => {
      if (tw.t >= tw.dur) { tw.done?.(); return false }
      return true
    })
    this.rig.update(dt)
    e.focus = e.focus ?? new Vector3()
    e.focus.copy(this.rig.target)

    shared.uTime.value = t
    // Lights follow the real sun altitude, coming on through civil twilight.
    shared.uNight.value = MathUtils.clamp((0.08 - e.sunWorld.y) / 0.17, 0, 1)
    e.updateFill(shared.uNight.value, this.weather.cur.over)
    this.floorExplorer?.update(dt)
    this.streetCameras?.setWall('office', !!this.interiors?.visitingOffice)
    const eyes = this.streetCameras?.eyes(e.focus, e.camera) ?? [e.camera.position]
    this.scene.update({ dt, t, camera: e.camera, viewportH: innerHeight * e.pixelRatio, focus: e.focus, visitor: this.rig.visitor(), eyes, monitorEyes: this.streetCameras?.wallActive ? this.streetCameras.feeds.map(f => f.cam.position) : undefined })
    for (const fn of this.listeners) fn(dt, t)
    if (this.perf) this.perf.tick(performance.now() - t0)
  }

  // ?perf: measure every frame from now on (engine/perf.js).
  enablePerf () {
    this.perf = this.engine.perf = new Perf(this.engine.renderer)
    return this.perf
  }

  onFrame (fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  tween (dur, fn, opts = {}) {
    const tw = { t: 0, dur, fn, done: opts.done, easing: opts.easing !== false }
    this.tweens.push(tw)
    return tw
  }

  async start () {
    this.engine.renderFrame(0)
    let last = performance.now()
    const loop = (t) => {
      const elapsed = (t - last) / 1000
      // Never further than this after a stall, and never backwards: an animation-frame timestamp is when the frame
      // began, so the first one can be earlier than the clock reading taken after a slow first render.
      const dt = Math.max(0, Math.min(elapsed, 0.1))
      last = t
      const t0 = performance.now()
      this.engine.renderFrame(dt)
      this.frameMs = performance.now() - t0
      // Real elapsed time, not the clamped step, or a slow machine would never read below 10 fps. Frame times are what
      // get averaged: averaging rates lets a few short gaps hide a long stall.
      if (elapsed > 0) {
        this.frameTimeSmooth = this.frameTimeSmooth ? this.frameTimeSmooth * 0.9 + elapsed * 0.1 : elapsed
        this.fpsSmooth = 1 / this.frameTimeSmooth
      }
      this._raf = requestAnimationFrame(loop)
    }
    if (this.autoRender) this._raf = requestAnimationFrame(loop)
  }

  // ------------------------------------------------------------- time and weather

  // Hour of day at Guangzhou (UTC+8). Sun comes from the real ephemeris.
  setHour (h) {
    this.hour = h
    const utcMs = Date.UTC(2026, 9, 20, 0, 0, 0) + (h - 8) * 3600000
    this.engine.setDate(new Date(utcMs))
  }

  setWeather (kind, options) { this.weather.set(kind, options) }

  // ------------------------------------------------------------- Themes

  // One item of a Theme (CONTEXT.md) drawn or not: Scene Base's buildings, trees and street furniture, Traffic's cars,
  // people, signals and boats, and the Street Cameras. Utility Layers go through under.setLayerVisible, sensor kinds through
  // sensors.setKind.
  show (key, on) {
    const group = { buildings: this.city.buildings.group, trees: this.trees?.group, street: this.street?.group, boats: this.boats?.group, streetCameras: this.streetCameras?.group }[key]
    if (group) group.visible = on
    else this.traffic.show(key, on)
    // Canton Tower is a Hero Model, drawn apart from the generated buildings but one of them all the same; the two halls a
    // visitor can walk into (ADR-0023) are the inside of buildings, and go with them.
    if (key === 'buildings' && this.hero) this.hero.visible = on
    if (key === 'buildings' && this.interiors) this.interiors.group.visible = on
    this.engine.shadowDirty = true
  }

  // ------------------------------------------------------------- Selection

  // The one Selection. Whatever chose it, chart or box, it lands here. A Junction Box gets a ring on the road, a Simulated
  // Sensor a larger marker, a Street Camera its picture; anything else picked takes them away.
  applySelection ({ buildings = null, pipes = null, junctions = null, sensors = null, streetCameras = null } = {}) {
    this.traffic?.mark(junctions?.length ? [this.traffic.sim.net.boxes[junctions[0]]] : [])
    this.sensors?.select(sensors?.[0] ?? null)
    this.streetCameras?.select(streetCameras?.[0] ?? null)
    const tex = shared.uState.value
    const d = tex.image.data
    // Red, green and blue are the Selection's; alpha is Building Inspect's outline (setFocus), which outlives it.
    for (let i = 0; i < d.length; i += 4) { d[i] = 0; d[i + 1] = 0; d[i + 2] = 0 }
    if (buildings) {
      const dim = buildings.length > 0 ? 255 : 0
      for (let i = 1; i < d.length; i += 4) d[i] = dim
      for (const id of buildings) { d[id * 4] = 255; d[id * 4 + 1] = 0 }
    }
    tex.needsUpdate = true
    this.under.select(pipes)
  }

  // Building Inspect's outline on one building, or none. Kept apart from the Selection's colours (alpha channel).
  setFocus (id) {
    const tex = shared.uState.value
    const d = tex.image.data
    for (let i = 3; i < d.length; i += 4) d[i] = 0
    if (id != null && id >= 0) d[id * 4 + 3] = 255
    tex.needsUpdate = true
  }

  setHeat (values) {
    const tex = shared.uState.value
    const d = tex.image.data
    if (values) for (let i = 0; i < values.length; i++) d[i * 4 + 2] = values[i]
    else for (let i = 2; i < d.length; i += 4) d[i] = 0
    tex.needsUpdate = true
  }

  // ------------------------------------------------------------- picking

  ndc (clientX, clientY) {
    const r = this.canvas.getBoundingClientRect()
    return new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
  }

  // Where a screen point meets the ground (map coordinates). The real surface first, because the District isn't flat:
  // the Campus sits near 18 m. Off the surface, the river level is the best remaining guess.
  groundPoint (clientX, clientY) {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.engine.camera)
    const hits = this.raycaster.intersectObjects([this.city.land, this.city.roads], false)
    if (hits[0]) return { x: hits[0].point.x, y: -hits[0].point.z, world: hits[0].point }
    const hit = new Vector3()
    const ok = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -this.water.level), hit)
    return ok ? { x: hit.x, y: -hit.z, world: hit } : null
  }

  // Whether a bridge deck is above (x, z), by a ray straight down through the bridges' own mesh. river.json's bridge
  // spans are too rough for this: one runs 80 m past where its deck crosses the channel.
  onBridge (x, z) {
    if (!this.city?.bridges) return false
    this.raycaster.set(new Vector3(x, 1000, z), new Vector3(0, -1, 0))
    return this.raycaster.intersectObject(this.city.bridges, false).length > 0
  }

  // Which of these Pipes is drawn under the pointer. Pipes are drawn wider than they are, so a ray through the true
  // 0.2 m cylinder misses what a person is aiming at. This measures on screen instead, at each Pipe's true depth.
  nearestPipe (clientX, clientY, pipes, tolerancePx = 9) {
    let best = null
    let bestD = tolerancePx
    for (const p of pipes) {
      const c = p.coords
      let total = 0
      for (let i = 0; i < c.length - 1; i++) total += Math.hypot(c[i + 1][0] - c[i][0], c[i + 1][1] - c[i][1])
      let along = 0
      for (let i = 0; i < c.length - 1; i++) {
        const len = Math.hypot(c[i + 1][0] - c[i][0], c[i + 1][1] - c[i][1])
        const at = d => {
          const f = total ? d / total : 0
          return this.under.displayY(p.z0 + (p.z1 - p.z0) * f, p.g0 + (p.g1 - p.g0) * f)
        }
        const ya = at(along)
        const yb = at(along + len)
        along += len
        const a = this.project(c[i][0], ya, -c[i][1])
        const b = this.project(c[i + 1][0], yb, -c[i + 1][1])
        if (!a || !b) continue
        const dx = b.x - a.x; const dy = b.y - a.y
        const k = Math.max(0, Math.min(1, ((clientX - a.x) * dx + (clientY - a.y) * dy) / (dx * dx + dy * dy || 1)))
        const d = Math.hypot(clientX - (a.x + dx * k), clientY - (a.y + dy * k))
        if (d >= bestD) continue
        // Under solid ground it can't be seen, so it can't be what was clicked.
        if (!this.under.view.exposes(c[i][0] + (c[i + 1][0] - c[i][0]) * k, -(c[i][1] + (c[i + 1][1] - c[i][1]) * k))) continue
        bestD = d
        best = p.id
      }
    }
    return best
  }

  // Picks the building under a screen point.
  pick (clientX, clientY) {
    // Switched off, buildings can't be picked: the ray would still find their tiles, which stay loaded.
    if (!this.city.buildings.group.visible) return null
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.engine.camera)
    const rc = this.raycaster
    const meshes = this.city.buildings.group.children.filter(m => m.visible)
    const hits = rc.intersectObjects(meshes, false)
    for (const h of hits) {
      if (this.under.view.hides(h.point.x, h.point.z)) continue
      const g = h.object.geometry.attributes._gid
      return { type: 'building', id: Math.round(g.getX(h.face.a)), point: h.point }
    }
    return null
  }

  officeMonitorAt (clientX, clientY) {
    if (!this.interiors?.visitingOffice) return false
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.engine.camera)
    return this.interiors.monitorAt(this.raycaster)
  }

  // The Junction Box under a screen point: of those where roads meet, the nearest whose reach covers where the pointer
  // meets the ground.
  junctionAt (clientX, clientY) {
    const net = this.traffic?.sim.net
    const g = net && this.groundPoint(clientX, clientY)
    if (!g) return null
    this._junctions ??= junctionIds(net)
    let best = null; let bestD = Infinity
    for (const i of this._junctions) {
      const b = net.boxes[i]
      const d = Math.hypot(b.x - g.world.x, b.z - g.world.z)
      if (d < b.r && d < bestD) { best = i; bestD = d }
    }
    return best
  }

  // Screen position of a world point, for labels. Null when behind the camera.
  project (x, y, z) {
    const v = new Vector3(x, y, z).project(this.engine.camera)
    if (v.z > 1 || v.z < -1) return null
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight }
  }

  async settle () {
    const e = this.engine
    e.renderFrame(0)
    await Promise.all([this.city.buildings.idle(), this.under.tiles.idle()])
    e.renderFrame(0)
    await Promise.all([this.city.buildings.idle(), this.under.tiles.idle()])
    e.renderFrame(0)
    e.renderFrame(0)
  }
}
