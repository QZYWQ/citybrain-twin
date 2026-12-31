// Simulated Sensors (CONTEXT.md) in the scene: a diamond over each, a stem down to the Pipe it sits on, a ring where it
// meets the ground. Drawn with the Utility Network, so only while something below ground is open: they are its instruments,
// and the street above stays as it was. Where they stand is made up by rule (合成); what they read is simulated (模拟).
import {
  AdditiveBlending, CanvasTexture, Color, CylinderGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial,
  OctahedronGeometry, PlaneGeometry, Quaternion, Vector3,
} from 'three'
import { LAYER_META } from '../materials/pipe.js'

const SIZE_AT = 110          // m: past this, markers grow with distance so they keep their size on screen
const SIZE_MAX = 16
const HEAD_UP = 5.5          // m over the ground, at the near size

function ringTexture () {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,0.18)')
  grad.addColorStop(0.62, 'rgba(255,255,255,0.08)')
  grad.addColorStop(0.78, 'rgba(255,255,255,1)')
  grad.addColorStop(0.9, 'rgba(255,255,255,0.35)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  return new CanvasTexture(c)
}

export class Sensors {
  constructor (engine, under) {
    this.engine = engine
    this.under = under
    this.group = new Group()
    this.group.visible = false
    this.hidden = new Set()           // sensor kinds switched off
    this._m = new Matrix4(); this._q = new Quaternion(); this._p = new Vector3(); this._s = new Vector3(); this._y = new Vector3(0, 1, 0)
  }

  async load () {
    const r = await (await fetch('/api/sensors')).json()
    this.kinds = r.kinds
    this.all = r.sensors
    this.list = this.all
    const n = Math.max(1, this.all.length)
    const part = (geo, mat) => {
      const m = new InstancedMesh(geo, mat, n)
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.frustumCulled = false
      m.renderOrder = 30
      this.group.add(m)
      return m
    }
    this.head = part(new OctahedronGeometry(1, 0), new MeshBasicMaterial({ toneMapped: false }))
    const stem = new CylinderGeometry(1, 1, 1, 6, 1, true)
    stem.translate(0, 0.5, 0)
    this.stem = part(stem, new MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false }))
    const ring = new PlaneGeometry(2, 2)
    ring.rotateX(-Math.PI / 2)
    this.ring = part(ring, new MeshBasicMaterial({ map: ringTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false }))
    this._colour()
    this.engine.scene.add(this.group)
    return this
  }

  // A sensor kind on or off.
  setKind (key, on) {
    if (on) this.hidden.delete(key)
    else this.hidden.add(key)
    this.list = this.all.filter(s => !this.hidden.has(s.kind))
    this._colour()
  }

  _colour () {
    const c = new Color()
    this.list.forEach((s, i) => {
      c.set(LAYER_META.find(l => l.key === s.layer).color)
      this.head.setColorAt(i, c)
      this.stem.setColorAt(i, c.clone().lerp(new Color(1, 1, 1), 0.55))
      this.ring.setColorAt(i, c)
    })
    for (const m of [this.head, this.stem, this.ring]) {
      m.count = this.list.length
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  }

  // The picked sensor (CONTEXT.md, Selection) is drawn larger; null for none.
  select (id) { this.selected = id }

  // How much a marker is scaled up at this distance, so it keeps its size on screen.
  _size (x, cam) { return Math.min(SIZE_MAX, Math.max(1, Math.hypot(x.x - cam.x, x.ground - cam.y, -x.y - cam.z) / SIZE_AT)) }

  // The drawn sensor whose diamond is under a screen point, within tol pixels. project: world point to screen, or null.
  at (clientX, clientY, project, tol = 16) {
    if (!this.group.visible) return null
    const cam = this.engine.camera.position
    let best = null; let bestD = tol
    for (const x of this.list) {
      const q = project(x.x, x.ground + HEAD_UP * this._size(x, cam), -x.y)
      const d = q ? Math.hypot(q.x - clientX, q.y - clientY) : Infinity
      if (d < bestD) { best = x; bestD = d }
    }
    return best
  }

  update (camera, t) {
    const show = this.under.group.visible && this.list.length > 0
    this.group.visible = show
    if (!show) return
    const { _m: m, _p: p, _s: s } = this
    const cam = camera.position
    const spin = this._q.setFromAxisAngle(this._y, t * 0.6)
    const still = this._still ??= new Quaternion()
    this.list.forEach((x, i) => {
      const g = x.ground
      const k = this._size(x, cam)
      const top = g + HEAD_UP * k
      const big = x.id === this.selected ? 1.7 : 1
      m.compose(p.set(x.x, top, -x.y), spin, s.set(0.9 * k * big, 1.25 * k * big, 0.9 * k * big))
      this.head.setMatrixAt(i, m)
      // Down to the Pipe at the depth it's drawn at now (the X-ray view stretches depth), up to the diamond's lower tip.
      const bottom = this.under.displayY(x.z, g)
      m.compose(p.set(x.x, bottom, -x.y), still, s.set(0.08 * k, top - 1.25 * k * big - bottom, 0.08 * k))
      this.stem.setMatrixAt(i, m)
      m.compose(p.set(x.x, g + 0.15, -x.y), still, s.set(2.4 * k * big, 1, 2.4 * k * big))
      this.ring.setMatrixAt(i, m)
    })
    for (const mesh of [this.head, this.stem, this.ring]) mesh.instanceMatrix.needsUpdate = true
  }
}
