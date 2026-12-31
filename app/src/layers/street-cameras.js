// Street Cameras (CONTEXT.md, ADR-0032): fixed viewpoints on District streets whose pictures are the twin drawing the street
// as the demo runs. They stand for no real device and show no real footage. Not the Simulated Cameras on the Office Floor.
// The selected camera and camera wall share the same capture path. Every picture says 模拟 in its own pixels.
import {
  CanvasTexture, Group, HalfFloatType, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial,
  SRGBColorSpace, Vector3, WebGLRenderTarget,
} from 'three'
import { Kit } from './kit.js'

export const PIC = [640, 360]              // a picture, px
export const SHOT_EVERY = 0.5              // s of demo time between pictures while one is picked

// Where each stands (合成): a pole on open ground beside the road, found from the data by sight lines (docs/proof/iter5/
// slice-3/diag/placement-search.mjs) and picked by eye. pole: [x, z]; lensH: lens height over the ground (m); aim: what it
// looks at, [x, height over the ground there, z]; vfov: vertical field of view (deg), the picture being 16:9.
// view: where 前往 puts the visitor, found the same way to be clear of the crowns: `back` m behind the lens, turned `side`
// degrees off straight behind it, `up` m above it.
export const STREET_CAMERAS = [
  {
    id: 'SC-01',
    zh: '路口监控',
    place: '路口 #320 东北角',
    // The busiest junction (iteration 3's box 320), from its north-east corner across the box to the south-west.
    // Re-picked 2026-11-21 (T12) against the re-cut District: 1 m west and 3 m north of the old spot, which is where the
    // rebuilt trees and carriageway leave the pole a metre clear of the lanes and 5 of 45 sight lines blocked (45 before).
    pole: [96.5, -1241], lensH: 5, aim: [93, 0.5, -1216], vfov: 60, view: { side: -30, back: 18, up: 13 },
  },
  {
    id: 'SC-02',
    zh: '街道监控',
    place: '中文堂前街道',
    // The street in front of 中文堂 (Demo Corridor), beside where the Guided Tour's walk ends, looking east along the
    // sidewalk. Hung under the trees' crowns, which close over the street any higher.
    // Shifted 2 m east to clear the foreground trunk. Keep the approach short of the western crown.
    pole: [-2135, 1547], lensH: 3.2, aim: [-2126, 0.8, 1550], vfov: 60, view: { side: 0, back: 10, up: 1 },
  },
  {
    id: 'SC-03', zh: '烟火街监控', place: '猎德西浦大街商业示范段',
    pole: [1194, -745], lensH: 19, aim: [1136, 10, -690], vfov: 50, view: { side: 25, back: 6, up: 5 },
  },
  {
    id: 'SC-04', zh: '桥岸监控', place: '广州大桥北岸 · 珠江航道',
    pole: [-563, -40], lensH: 31, aim: [-480, 7, 164], vfov: 48, view: { side: -15, back: 7, up: 6 },
  },
]

export class CameraWallSchedule {
  constructor (count, interval = 0.2) {
    this.count = count
    this.interval = interval
    this.reset()
  }

  reset () {
    this.cursor = 0
    this.captured = 0
    this.last = -Infinity
  }

  get ready () { return this.captured >= this.count }

  next (time, active) {
    if (!active || (this.ready && time >= this.last && time - this.last < this.interval)) return null
    const index = this.cursor++ % this.count
    this.captured++
    this.last = time
    return index
  }
}

const STEEL = [0.34, 0.35, 0.37]
const HOUSING = [0.82, 0.83, 0.82]
const DARK = [0.04, 0.04, 0.045]
const LED = [0.9, 0.08, 0.05]
const ARM = 0.9                  // m from the pole's axis to the camera housing's mount
const FRONT = 1.09               // m from the axis to the housing's front face
const yawOf = c => Math.atan2(c.aim[2] - c.pole[1], c.aim[0] - c.pole[0])

// Where a Street Camera's lens is and what it looks at, in scene axes. heightAt: the ground under a point.
export function lensOf (c, heightAt) {
  const [x, z] = c.pole
  const yaw = yawOf(c)
  const y = heightAt(x, z) + c.lensH
  const at = FRONT + 0.03
  return {
    position: [x + Math.cos(yaw) * at, y, z + Math.sin(yaw) * at],
    target: [c.aim[0], heightAt(c.aim[0], c.aim[2]) + c.aim[1], c.aim[2]],
  }
}

// The traffic simulation keeps its people within 420 m of where the view looks and only below 900 m (layers/traffic.js):
// further off, the street would be empty, so the picture doesn't run. f: { focus, camera: { y } }.
export const LIVE_R = 300
export const pictureLive = (c, f) => f.camera.y < 900 && Math.hypot(f.focus.x - c.pole[0], f.focus.z - c.pole[1]) <= LIVE_R

// Where 前往 puts the view: behind the lens and above it, looking where it looks, so the pole and its street are in front.
export function vantageOf (c, heightAt) {
  const { position: l, target } = lensOf(c, heightAt)
  const a = Math.atan2(target[2] - l[2], target[0] - l[0]) + Math.PI + c.view.side * Math.PI / 180
  return { position: [l[0] + Math.cos(a) * c.view.back, l[1] + c.view.up, l[2] + Math.sin(a) * c.view.back], target }
}

// What is burned into a picture's pixels (so a screenshot carries it): which camera, 模拟, that it isn't footage, the demo
// time, and when the picture isn't running, that it's paused. hour: the demo clock.
export function captionsOf (c, hour, live) {
  const m = Math.round(hour * 60) % 1440
  return {
    title: `${c.id} ${c.zh}`,
    tag: '模拟',
    note: '孪生实时渲染 · 非实拍',
    time: `演示 ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
    paused: live ? null : '画面暂停 · 视角已离开此处',
  }
}

// The Street Camera whose pole or arm is under a screen point, within tol pixels, nearest the eye if several are; null for none.
// project: world point to screen, or null behind the view. Returns { camera, distance } (m from the eye to its lens).
export function poleAt (clientX, clientY, list, project, eye, heightAt, tol = 10) {
  let best = null
  for (const c of list) {
    const [x, z] = c.pole
    const g = heightAt(x, z)
    const lens = lensOf(c, heightAt).position
    const parts = [[[x, g, z], [x, g + c.lensH + 0.42, z]], [[x, g + c.lensH + 0.34, z], [lens[0], lens[1] + 0.02, lens[2]]]]
    const near = parts.some(([a, b]) => {
      const p = project(...a); const q = project(...b)
      return p && q && toSegment(clientX, clientY, p, q) <= tol
    })
    if (!near) continue
    const distance = Math.hypot(lens[0] - eye.x, lens[1] - eye.y, lens[2] - eye.z)
    if (!best || distance < best.distance) best = { camera: c, distance }
  }
  return best
}

function toSegment (x, y, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t))
}

// Every pole in one geometry from the modelling kit: a mast to just over the lens, an arm toward the view, the camera
// housing under it with its front face behind the lens, and a red light on top. Built from Kit solids, so no model to license.
export function poleGeometry (list, heightAt) {
  const k = new Kit()
  for (const c of list) {
    const [x, z] = c.pole
    const g = heightAt(x, z); const h = c.lensH
    k.setFrame(x, g, z, yawOf(c))
    k.cylinder(0, 0, 0, h + 0.42, 0.085, 0.065, 8, STEEL)
    k.box(ARM / 2, h + 0.34, 0, ARM, 0.07, 0.07, STEEL)
    k.box(ARM, h + 0.2, 0, 0.06, 0.22, 0.06, STEEL)
    k.box((ARM - 0.16 + FRONT) / 2, h + 0.02, 0, FRONT - ARM + 0.16, 0.16, 0.15, HOUSING, 0, 0, { bottom: true })
    k.box(FRONT + 0.005, h, 0, 0.01, 0.08, 0.08, DARK)
    k.box(ARM - 0.1, h + 0.13, 0, 0.04, 0.03, 0.04, LED)
  }
  return k.build()
}

// The scene's light is linear and HDR until the post stack's ACES tone mapping (engine/Engine.js); a picture goes through the
// same curve at the renderer's exposure, then to sRGB, before it is read back.
const toneShader = () => new ShaderMaterial({
  uniforms: { map: { value: null }, exposure: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main () { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform sampler2D map; uniform float exposure; varying vec2 vUv;
    vec3 fit (vec3 v) { return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081); }
    void main () {
      const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      vec3 c = clamp(OUT * fit(IN * (texture2D(map, vUv).rgb * exposure / 0.6)), 0.0, 1.0);
      c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      gl_FragColor = vec4(c, 1.0);
    }`,
  depthTest: false,
  depthWrite: false,
})

const SANS = '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
const MONO = '"IBM Plex Mono", "SFMono-Regular", Menlo, monospace'

export class StreetCameras {
  constructor (engine) {
    this.engine = engine
    this.list = STREET_CAMERAS
    this.group = new Group()
    this.selected = null
    this.live = false
    this.shotAt = -Infinity
    this.frames = 0                        // pictures shown since load, for the checks
    this.shown = null                      // what the last picture had burned into it
    this._eye = new Vector3()
    this._eyes = [null, this._eye]
    this._one = [null]
    this.wallSchedule = new CameraWallSchedule(this.list.length)
    this.wallOpen = false
    this.officeOpen = false
    this.wallFrames = 0
    this.wallEpoch = 0
  }

  load (ground) {
    this.heightAt = (x, z) => ground.heightAt(x, z)
    this.mesh = new Mesh(poleGeometry(this.list, this.heightAt), new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 }))
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.matrixAutoUpdate = false
    this.group.add(this.mesh)
    this.engine.scene.add(this.group)
    this.single = this._feed()
    this.cam = this.single.cam
    this.canvas = this.single.canvas
    this.feeds = this.list.map(def => {
      const feed = this._feed()
      feed.def = def
      this._aim(feed.cam, def)
      feed.cam.far = def.id === 'SC-04' ? 2300 : 1300
      feed.cam.updateProjectionMatrix()
      feed.texture = new CanvasTexture(feed.canvas)
      feed.texture.colorSpace = SRGBColorSpace
      return feed
    })
    return this
  }

  // The Street Cameras item of the Simulated Sensors Theme.
  show (on) { this.group.visible = on }

  // The picked Street Camera (CONTEXT.md, Selection), or null. Its picture starts with the next frame that can have one.
  select (id) {
    this.selected = this.list.find(c => c.id === id) ?? null
    this.shotAt = -Infinity
    this.live = false
    if (!this.selected) return
    this._aim(this.cam, this.selected)
    this._eye.copy(this.cam.position)
    this._paintBlank()
  }

  _feed () {
    const canvas = document.createElement('canvas')
    canvas.width = PIC[0]
    canvas.height = PIC[1]
    canvas.className = 'cam-picture'
    return { canvas, cam: new PerspectiveCamera(60, PIC[0] / PIC[1], 0.3, 4000), frames: 0 }
  }

  _aim (cam, def) {
    const { position, target } = lensOf(def, this.heightAt)
    cam.fov = def.vfov
    cam.position.set(...position)
    cam.lookAt(...target)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
  }

  get wallActive () { return this.wallOpen || this.officeOpen }
  get wallReady () { return !!this.feeds && this.feeds.every(feed => feed.epoch === this.wallEpoch) }

  primeWall () {
    this.wallEpoch++
    this.wallSchedule.reset()
  }

  setWall (source, on) {
    const before = this.wallActive
    if (source === 'office') this.officeOpen = !!on
    else this.wallOpen = !!on
    if (this.wallActive && !before) this.primeWall()
    if (!this.wallActive && before) this.disposeWall()
  }

  disposeWall () {
    this.primeWall()
    for (const feed of this.feeds ?? []) {
      feed.hdr?.dispose()
      feed.hdr = null
    }
  }

  vantage (id) { const c = this.list.find(x => x.id === id); return c ? vantageOf(c, this.heightAt) : null }

  // The eyes this frame is drawn for (engine/eyes.js): the visitor's camera, and the picked lens while its picture runs.
  // Called before the layers update, so near and far are already right for the picture taken in this frame.
  eyes (focus, camera) {
    this.live = !!this.selected && this.group.visible && pictureLive(this.selected, { focus, camera: { y: camera.position.y } })
    this._eyes[0] = this._one[0] = camera.position
    const eyes = this.live ? this._eyes : this._one
    return this.wallActive ? [...eyes, ...this.feeds.map(feed => feed.cam.position)] : eyes
  }

  at (clientX, clientY, project, eye) {
    return this.group.visible ? poleAt(clientX, clientY, this.list, project, eye, this.heightAt) : null
  }

  update (f) {
    if (!this.selected && !this.wallActive) return
    const d = this.engine.date
    this.hour = (d.getUTCHours() + 8) % 24 + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600
    const index = this.wallSchedule.next(f.t, this.wallActive)
    if (index != null) {
      const feed = this.feeds[index]
      if (!feed.pending && (index !== 2 || this.commercialReady?.() !== false)) {
        const epoch = this.wallEpoch
        const shown = () => {
          if (epoch !== this.wallEpoch) return
          this._paint(true, feed, feed.def)
          feed.frames++
          feed.epoch = epoch
          feed.texture.needsUpdate = true
          this.wallFrames++
        }
        const draw = () => {
          if (index === 3) this.bridgeReflection?.(feed.cam)
          const readback = this._shoot(feed, feed.def, f.dt > 0)
          if (readback) {
            feed.pending = true
            void readback.then(shown, () => {}).finally(() => { feed.pending = false })
          } else shown()
        }
        if (index === 2 && this.commercialView) this.commercialView(draw)
        else draw()
      }
    }
    if (!this.selected) return
    if (!this.live) { if (this.shown && !this.shown.paused) this._paint(false); return }
    if (f.t - this.shotAt < SHOT_EVERY && f.t >= this.shotAt) return
    this.shotAt = f.t
    this._shoot(this.single, this.selected)
    this._paint(true)
    this.frames++
    this.pixelsReady = true
  }

  _shoot (feed, def, deferRead = false) {
    const r = this.engine.renderer
    feed.hdr ??= new WebGLRenderTarget(PIC[0], PIC[1], { type: HalfFloatType, samples: this.engine.quality === 'low' ? 0 : 2 })
    if (!this.ldr) {
      this.ldr = new WebGLRenderTarget(PIC[0], PIC[1])
      this.tone = toneShader()
      this.quad = new Scene()
      this.quad.add(new Mesh(new PlaneGeometry(2, 2), this.tone))
      this.ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
    }
    feed.pixels ??= new Uint8Array(PIC[0] * PIC[1] * 4)
    const t0 = performance.now()
    const before = r.getRenderTarget()
    const shadow = r.shadowMap.needsUpdate
    try {
      r.shadowMap.needsUpdate = false
      r.setRenderTarget(feed.hdr)
      r.clear()
      r.render(this.engine.scene, feed.cam)
      this.tone.uniforms.map.value = feed.hdr.texture
      this.tone.uniforms.exposure.value = r.toneMappingExposure
      r.setRenderTarget(this.ldr)
      r.render(this.quad, this.ortho)
      if (deferRead) return r.readRenderTargetPixelsAsync(this.ldr, 0, 0, PIC[0], PIC[1], feed.pixels)
      r.readRenderTargetPixels(this.ldr, 0, 0, PIC[0], PIC[1], feed.pixels)
    } finally {
      r.setRenderTarget(before)
      r.shadowMap.needsUpdate = shadow
      this.lastShotMs = performance.now() - t0
    }
  }

  _paintBlank () {
    const g = this.canvas.getContext('2d')
    g.fillStyle = '#05080b'
    g.fillRect(0, 0, PIC[0], PIC[1])
    this.pixelsReady = false
    this._caption(g, false, '正在渲染…')
  }

  // The last picture read back, rows flipped from GL's bottom-up order, with its captions drawn into it.
  _paint (live, feed = this.single, def = this.selected) {
    const g = feed.canvas.getContext('2d')
    if (live || this.pixelsReady) {
      const [w, h] = PIC
      const img = feed.image ??= g.createImageData(w, h)
      if (live) for (let y = 0; y < h; y++) img.data.set(feed.pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4)
      g.putImageData(img, 0, 0)
    }
    this._caption(g, live, null, def)
  }

  _caption (g, live, waiting = null, def = this.selected) {
    const [w, h] = [480, 270]
    g.save()
    g.scale(PIC[0] / w, PIC[1] / h)
    const k = captionsOf(def, this.hour ?? 12, live || waiting != null)
    const grad = g.createLinearGradient(0, 0, 0, 30)
    grad.addColorStop(0, 'rgba(0,0,0,0.6)'); grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad; g.fillRect(0, 0, w, 30)
    const low = g.createLinearGradient(0, h - 26, 0, h)
    low.addColorStop(0, 'rgba(0,0,0,0)'); low.addColorStop(1, 'rgba(0,0,0,0.6)')
    g.fillStyle = low; g.fillRect(0, h - 26, w, 26)
    g.textBaseline = 'middle'
    g.fillStyle = '#e8eef0'; g.textAlign = 'left'; g.font = `600 14px ${SANS}`
    g.fillText(k.title, 10, 15)
    // 模拟 in its pill, top right.
    g.font = `600 13px ${SANS}`
    const tw = g.measureText(k.tag).width
    g.fillStyle = 'rgba(20,14,40,0.75)'; g.strokeStyle = '#a99ce6'; g.lineWidth = 1.5
    g.beginPath(); g.roundRect(w - tw - 22, 5, tw + 14, 20, 4); g.fill(); g.stroke()
    g.fillStyle = '#c3b8f5'; g.fillText(k.tag, w - tw - 15, 15.5)
    g.font = `500 11.5px ${SANS}`; g.fillStyle = '#d4dde0'
    g.fillText(k.note, 10, h - 11)
    g.font = `500 11.5px ${MONO}`; g.textAlign = 'right'
    g.fillText(k.time, w - 10, h - 11)
    const centre = waiting ?? k.paused
    if (centre) {
      if (!waiting) { g.fillStyle = 'rgba(4,7,10,0.55)'; g.fillRect(0, 30, w, h - 56) }
      g.textAlign = 'center'; g.font = `600 15px ${SANS}`; g.fillStyle = '#e8eef0'
      g.fillText(centre, w / 2, h / 2)
    }
    g.restore()
    if (def === this.selected && g.canvas === this.canvas) this.shown = { ...k, paused: live ? null : k.paused, waiting }
  }
}
