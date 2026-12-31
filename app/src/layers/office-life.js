// Life on 中文堂's Office Floor (ADR-0027): its Occupants, the Floor Monitor's screen on the lobby wall, and the Simulated
// Cameras whose pictures that screen shows. Every value, every person and every picture is simulated (模拟), and says so:
// the screen labels each reading, each Occupant carries a 模拟 tag, and the pictures say they're the twin's own rendering.
import { CanvasTexture, Group, HalfFloatType, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, SRGBColorSpace, Sprite, SpriteMaterial, WebGLRenderTarget } from 'three'
import { PEAK, floorState, peopleAt, placeOccupants, walkerAt } from '../sim/floor-monitor.js'
import { loadVatPerson, vatInstances, VatCycle } from './vat-person.js'

export const CAM_LAYER = 1          // what a Simulated Camera sees: the Office Floor, its people and the lights, not the city
const PIC = [384, 216]              // a camera picture, px
const SHOT_EVERY = 0.5              // s between camera pictures; the two cameras take turns
const DRAW_EVERY = 1                // s between redraws of the screen
const W = 1600                      // the screen's canvas, px across

// Colours are drawn darker than they're meant to look: the scene's grading lifts everything by its exposure.
const C = {
  bg: '#060b10', line: 'rgba(70, 130, 150, 0.45)', t1: '#a8b7be', t2: '#71848d', t3: '#55656d', num: '#3d9fb8',
  bar: 'rgba(70, 120, 140, 0.55)', sim: '#9a8ed8', simLine: 'rgba(130, 118, 200, 0.8)',
}
const SANS = '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
const MONO = '"IBM Plex Mono", "SFMono-Regular", Menlo, monospace'
const hash = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

export class OfficeLife {
  constructor (engine, office) {
    this.engine = engine
    this.office = office
    this.group = new Group()
    this.list = []
    this.key = null
    this.drawnAt = -Infinity
    this.shotAt = -Infinity
    this.nextCam = 0
    this.wasOn = false
    this.pictures = []
    this.streetPictures = []
  }

  // people: the CC0 character already loaded for the street, shared if there is one.
  async load (people = null) {
    const o = this.office; const it = o.hall
    const m = o.layout.boxes.find(b => b.what === 'monitor')
    if (m) this._screen(m)
    // The cameras: one render target each, seeing only the Office Floor's layer.
    this.cams = o.layout.cameras.map(c => {
      const cam = new PerspectiveCamera(64, PIC[0] / PIC[1], 0.05, 90)
      const [x, z] = o.toWorld(c.u, c.v); const [ax, az] = o.toWorld(c.at[0], c.at[2])
      // The lens, just under the housing drawn round c.y (layers/interiors.js), so the housing isn't in the picture.
      cam.position.set(x, o.floor + c.y - 0.1, z)
      cam.lookAt(ax, o.floor + c.at[1], az)
      cam.layers.set(CAM_LAYER)
      return { def: c, cam, rt: new WebGLRenderTarget(PIC[0], PIC[1], { type: HalfFloatType }) }
    })
    // A picture with no camera behind it (a Footprint with room for only one) isn't left as a blank white panel.
    this.pictures.forEach((p, i) => { if (this.cams[i]) p.material.map = this.cams[i].rt.texture; else p.visible = false })
    // Occupants: the street's baked CC0 character (ADR-0025), always baked here, each with a 模拟 tag over the head.
    this.vat = people ? vatInstances(people, PEAK) : await loadVatPerson('data/people/business-man', PEAK).catch(e => { console.warn('occupants:', e.message); return null })
    if (this.vat) {
      this.vat.mesh.geometry.instanceCount = 0
      this.group.add(this.vat.mesh)
    }
    const tagTex = tagTexture()
    this.tags = []
    for (let i = 0; i < PEAK; i++) {
      const s = new Sprite(new SpriteMaterial({ map: tagTex, depthWrite: false }))
      s.scale.set(0.34, 0.15, 1)
      s.visible = false
      this.tags.push(s)
      this.group.add(s)
    }
    this.vx = it.vx; this.vz = it.vz; this.ux = it.ux; this.uz = it.uz
    return this
  }

  // The screen: one canvas for the words and numbers, and a plane over it for each camera picture.
  _screen (m) {
    const o = this.office
    const sw = m.dv - 1.54; const sh = 2.06; const yc = 1.55
    const H = Math.round(W * sh / sw)
    this.canvas = document.createElement('canvas')
    this.canvas.width = W; this.canvas.height = H
    this.tex = new CanvasTexture(this.canvas)
    this.tex.colorSpace = SRGBColorSpace
    this.tex.anisotropy = 8
    const face = m.u - m.du / 2 - 0.04
    const rot = Math.atan2(-o.hall.ux, -o.hall.uz)
    // Canvas px to the wall: x runs to the right of someone facing the screen, which is -v; y runs down.
    const place = (mesh, x, y, w, h, out) => {
      const v = m.v + (0.5 - (x + w / 2) / W) * sw
      const [px, pz] = o.toWorld(face - out, v)
      mesh.position.set(px, o.floor + yc + (0.5 - (y + h / 2) / H) * sh, pz)
      mesh.rotation.y = rot
      return mesh
    }
    this.screen = place(new Mesh(new PlaneGeometry(sw, sh), new MeshBasicMaterial({ map: this.tex, toneMapped: false })), 0, 0, W, H, 0)
    this.group.add(this.screen)
    this.layout = screenLayout(W, H)
    for (const r of this.layout.pictures) {
      const p = place(new Mesh(new PlaneGeometry(r.w / W * sw, r.h / H * sh), new MeshBasicMaterial({ color: 0xffffff })), r.x, r.y, r.w, r.h, 0.006)
      this.pictures.push(p)
      this.group.add(p)
    }
    for (const r of this.layout.street) {
      const p = place(new Mesh(new PlaneGeometry(r.w / W * sw, r.h / H * sh), new MeshBasicMaterial({ toneMapped: false })), r.x, r.y, r.w, r.h, 0.009)
      p.visible = false
      this.streetPictures.push(p)
      this.group.add(p)
    }
  }

  bindStreetCameras (cameras, counts) {
    this.cameras = cameras
    this.counts = counts
    this.streetPictures.forEach((picture, i) => {
      picture.material.map = cameras.feeds[i].texture
      picture.material.needsUpdate = true
      picture.layers.set(0)
    })
  }

  // f: the frame (dt, t, camera); hour: the demo clock; onFloor: the visitor is standing on the Office Floor.
  update (f, hour, onFloor) {
    const key = `${Math.floor(hour * 4)}:${peopleAt(hour)}`
    if (key !== this.key) {
      // Nobody is put down where the visitor stands.
      const c = f.visitor
      this._place(floorState(hour, f.t), key, onFloor ? this.office.toLocal(c.x, c.z) : null)
    }
    this._move(f)
    // The screen and the pictures only matter to someone up there; they're drawn as soon as someone arrives.
    if (!onFloor) { this.wasOn = false; return }
    this.streetPictures.forEach((picture, i) => { picture.visible = (this.cameras?.feeds[i].frames ?? 0) > 0 })
    if (!this.wasOn || f.t - this.drawnAt >= DRAW_EVERY || f.t < this.drawnAt) { this._draw(floorState(hour, f.t), hour); this.drawnAt = f.t }
    if (!this.wasOn) { for (const c of this.cams) this._shoot(c); this.shotAt = f.t } else if (f.t - this.shotAt >= SHOT_EVERY || f.t < this.shotAt) {
      this._shoot(this.cams[this.nextCam++ % this.cams.length])
      this.shotAt = f.t
    }
    this.wasOn = true
  }

  // Who is where for the Floor Monitor's zones; the ones standing still stop a walker.
  _place (st, key, avoid) {
    this.key = key
    this.state = st
    this.list = placeOccupants(this.office.layout, st.zones, avoid)
    this.office.setPeople(this.list.filter(p => !p.walk).map(p => ({ u: p.u, v: p.v, r: 0.3 })))
    this.cycles = this.vat ? this.list.map(() => new VatCycle(this.vat.meta)) : []
    // With no character to draw (it failed to load), no tags hang in the air over nobody.
    this.tags.forEach((s, i) => { s.visible = !!this.vat && i < this.list.length })
  }

  _move (f) {
    const o = this.office
    const vat = this.vat
    this.list.forEach((p, i) => {
      const at = p.walk ? walkerAt(p.walk, f.t, p.offset) : p
      const [x, z] = o.toWorld(at.u, at.v)
      const fx = this.ux * at.face[0] + this.vx * at.face[1]; const fz = this.uz * at.face[0] + this.vz * at.face[1]
      const scale = 0.93 + 0.12 * hash(i)
      if (vat) {
        const [a, b, t] = this.cycles[i].step({ x, z, moving: p.walk ? 1 : 0 }, f.dt)
        const k = i * 4
        vat.pose.array.set([x, o.floor, z, Math.atan2(fz, fx)], k)
        vat.anim.array.set([a, b, t, scale], k)
      }
      this.tags[i]?.position.set(x, o.floor + 1.75 * scale + 0.3, z)
    })
    if (vat) {
      vat.mesh.geometry.instanceCount = this.list.length
      vat.pose.needsUpdate = true
      vat.anim.needsUpdate = true
    }
  }

  _shoot (c) {
    if (!c) return
    const r = this.engine.renderer
    const before = r.getRenderTarget()
    r.setRenderTarget(c.rt)
    r.clear()
    r.render(this.engine.scene, c.cam)
    r.setRenderTarget(before)
  }

  _draw (st, hour) {
    if (!this.canvas) return
    // What went on the screen, each with the tag drawn beside it, for the checks to read back.
    this.shown = { hour, rows: drawScreen(this.canvas.getContext('2d'), this.layout, st, hour, this.cams.map(c => c.def), this.counts?.()) }
    this.tex.needsUpdate = true
  }
}

// Where things go on the screen's canvas: three columns under a title, the camera pictures side by side on the right.
function screenLayout (w, h) {
  const top = 96
  const picW = 259; const picH = Math.round(picW * 9 / 16)
  const x = 938; const gap = 21
  return {
    w, h, top,
    cols: [36, 456, 896],
    dividers: [430, 862],
    street: Array.from({ length: 4 }, (_, i) => ({ x: x + (i % 2) * (picW + gap), y: 146 + Math.floor(i / 2) * (picH + 8), w: picW, h: picH })),
    pictures: [{ x, y: h - 113, w: 164, h: 92 }, { x: x + 250, y: h - 113, w: 164, h: 92 }],
  }
}

// A 模拟 tag; returns where it went on the canvas.
function pill (g, x, y, size = 22) {
  g.font = `600 ${size}px ${SANS}`
  const tw = g.measureText('模拟').width
  const pw = tw + size * 0.8; const ph = size * 1.35
  g.strokeStyle = C.simLine; g.lineWidth = 2
  g.beginPath(); g.roundRect(x, y - ph / 2, pw, ph, 5); g.stroke()
  g.fillStyle = C.sim; g.textAlign = 'left'; g.textBaseline = 'middle'
  g.fillText('模拟', x + size * 0.4, y + 1)
  return { x, y: y - ph / 2, w: pw, h: ph }
}

function text (g, s, x, y, font, colour, align = 'left') {
  g.font = font; g.fillStyle = colour; g.textAlign = align; g.textBaseline = 'alphabetic'
  g.fillText(s, x, y)
  return g.measureText(s).width
}

const hhmm = hour => { const m = Math.round(hour * 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

// Draws the screen and returns its rows as [what, value, where its 模拟 tag was drawn].
function drawScreen (g, L, st, hour, cams, counts) {
  const { w, h, top, cols } = L
  const shown = []
  g.fillStyle = C.bg; g.fillRect(0, 0, w, h)
  g.strokeStyle = C.line; g.lineWidth = 3; g.strokeRect(1.5, 1.5, w - 3, h - 3)
  // Title, and the demo time it's all for.
  const tw = text(g, '中文堂 F3 · 城市运行指挥中心', 36, 58, `600 40px ${SANS}`, C.t1)
  pill(g, 36 + tw + 18, 44, 26)
  text(g, `演示时间 ${hhmm(hour)}`, w - 36, 58, `500 32px ${MONO}`, C.t2, 'right')
  g.fillStyle = C.line; g.fillRect(24, 82, w - 48, 2)
  for (const x of L.dividers) g.fillRect(x, top + 6, 2, h - top - 24)
  const head = (s, x) => { const ww = text(g, s, x, top + 36, `600 32px ${SANS}`, C.t1); return pill(g, x + ww + 14, top + 25, 22) }

  // People: how many are in, where, and over the day.
  let x = cols[0]
  shown.push(['人员', `${st.people} 人在室`, head('人员', x)])
  const nw = text(g, String(st.people), x, top + 196, `600 150px ${MONO}`, C.num)
  text(g, '人在室', x + nw + 14, top + 196, `500 34px ${SANS}`, C.t2)
  const rows = [['开放办公区', st.zones.open], ['会议室', st.zones.meeting], ['教研室', st.zones.offices], ['走动中', st.zones.walking]]
  rows.forEach(([name, n], i) => {
    const y = top + 248 + i * 40
    text(g, name, x, y, `400 28px ${SANS}`, C.t2)
    text(g, String(n), x + 300, y, `600 30px ${MONO}`, C.t1, 'right')
    shown.push([`人员·${name}`, String(n), pill(g, x + 314, y - 10, 18)])
  })
  const by = h - 22; const bh = 66; const bw = 20; const gap = (356 - 15 * bw) / 14
  text(g, '今日在室', x, by - bh - 12, `400 20px ${SANS}`, C.t3)
  shown.push(['人员·今日在室', st.day.join(' '), pill(g, x + 92, by - bh - 19, 16)])
  st.day.forEach((n, i) => {
    const hh = Math.max(2, n / PEAK * bh)
    g.fillStyle = i + 7 === Math.floor(hour) ? C.num : C.bar
    g.fillRect(x + i * (bw + gap), by - hh, bw, hh)
  })
  text(g, '7时', x, by + 20, `400 16px ${SANS}`, C.t3)
  text(g, '21时', x + 356, by + 20, `400 16px ${SANS}`, C.t3, 'right')

  // Environment.
  x = cols[1]
  head('环境', x)
  const env = [['温度', st.env.temp.toFixed(1), '°C'], ['湿度', String(st.env.humidity), '%'], ['二氧化碳', String(st.env.co2), 'ppm'], ['照度', String(st.env.lux), 'lx']]
  env.forEach(([name, value, unit], i) => {
    const y = top + 58 + i * 110
    text(g, name, x, y + 26, `400 26px ${SANS}`, C.t2)
    const tag = pill(g, x + 270, y + 17, 18)
    const vw = text(g, value, x, y + 92, `600 60px ${MONO}`, C.num)
    text(g, unit, x + vw + 10, y + 92, `400 28px ${SANS}`, C.t2)
    shown.push([name, `${value} ${unit}`, tag])
  })

  x = cols[2]
  head('全域路况', x)
  text(g, '模拟 · 非实拍', w - 37, top + 33, `500 21px ${SANS}`, C.sim, 'right')
  if (counts) {
    text(g, `道路车辆 ${counts.cars}    航道船舶 ${counts.boats}`, x + 48, h - 131, `500 20px ${MONO}`, C.t1)
    pill(g, w - 91, h - 138, 15)
  }
  L.street.forEach(r => {
    g.strokeStyle = C.line; g.lineWidth = 2; g.strokeRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2)
  })
  L.pictures.forEach((r, i) => {
    const c = cams[i]
    if (!c) return
    shown.push([`摄像头 ${c.id} ${c.name}`, '画面', pill(g, r.x + r.w + 8, r.y + 13, 16)])
    g.strokeStyle = C.line; g.lineWidth = 2; g.strokeRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2)
    text(g, `${c.id} · ${c.name} · 非实拍`, r.x, r.y + r.h + 17, `500 16px ${SANS}`, C.t1)
  })
  return shown
}

// The tag over an Occupant's head: 模拟 in a small pill.
function tagTexture () {
  const c = document.createElement('canvas')
  c.width = 136; c.height = 60
  const g = c.getContext('2d')
  g.fillStyle = 'rgba(6, 10, 16, 0.78)'
  g.beginPath(); g.roundRect(2, 2, 132, 56, 12); g.fill()
  g.strokeStyle = C.simLine; g.lineWidth = 3; g.stroke()
  g.fillStyle = C.sim; g.font = `600 34px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText('模拟', 68, 32)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}
