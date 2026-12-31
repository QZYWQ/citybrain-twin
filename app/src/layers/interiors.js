// Interiors (ADR-0023, ADR-0027): the halls and lobbies of roam/interiors.js, and 中文堂's Office Floor and lift, drawn from
// the same layouts that stop people walking through the furniture. Outside, each hall gets an entrance on its façade: glass
// doors under a canopy and its name, so the way in can be found from the street.
import { CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, PlaneGeometry, PointLight, SRGBColorSpace, ShapeUtils, Vector2 } from 'three'
import { CAR, DOOR, Interiors, SHAFT_WALL, WALL_GAP, insetRing } from '../roam/interiors.js'
import { Kit } from './kit.js'
import { CAM_LAYER, OfficeLife } from './office-life.js'
import { EYE } from '../engine/walk.js'
import { BRUSHED, interiorMaterial, STONE, TEXTILE, TIMBER } from './interior-surfaces.js'

const lin = h => [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2)
const PALETTE = {
  lobby: { floorA: lin('#d9d4c9'), floorB: lin('#a39b8e'), border: lin('#3b3936'), wall: lin('#8d8478'), panel: lin('#5a4634'), ceiling: lin('#e4e2dc'), column: lin('#d7d2c8'), accent: lin('#b08a4e') },
  hall: { floorA: lin('#d8cdbd'), floorB: lin('#c4b7a8'), border: lin('#5b3a2a'), wall: lin('#d8cfc0'), panel: lin('#654737'), ceiling: lin('#ece8de'), column: lin('#cbbfae'), accent: lin('#9e2b25') },
}
const METAL = lin('#8e9399')
const DARK = lin('#1d2024')
const GREEN = lin('#3f6b35')
const SOIL = lin('#3a2c22')
const LIGHT = [1, 0.93, 0.8]              // part 2: lit, warm white
const SCREEN = [0.08, 0.22, 0.29]          // part 2: a display

// A name in Chinese, white on dark, for a sign.
function signTexture (title, sub) {
  const c = document.createElement('canvas')
  c.width = 1024; c.height = 256
  const g = c.getContext('2d')
  g.fillStyle = '#16181b'; g.fillRect(0, 0, 1024, 256)
  g.fillStyle = '#f2ead8'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = '600 112px "Noto Serif SC", "Source Han Serif SC", "Songti SC", serif'
  g.fillText(title, 512, sub ? 108 : 128)
  if (sub) { g.font = '400 52px "Noto Sans SC", "Source Han Sans SC", sans-serif'; g.fillStyle = '#c9b48a'; g.fillText(sub, 512, 205) }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

export class InteriorsLayer {
  constructor (engine) {
    this.engine = engine
    this.group = new Group()
  }

  // people: the baked CC0 character the traffic layer has already loaded (ADR-0025), if it has, for the Occupants to share.
  async load (people = null) {
    this.space = new Interiors(this.engine.ground)
    const mat = interiorMaterial()
    // The floor a lift's car is at, on every display it has: 1 at the hall, the Office Floor's number up there. One material
    // per lift, so every display changes at once.
    const digits = new Map()
    for (const l of this.space.lifts) {
      const tex = l.stops.map((st, i) => digitTexture(i ? String(st.level) : '1'))
      digits.set(l, { tex, mat: new MeshBasicMaterial({ map: tex[0], toneMapped: false }) })
    }
    const glass = new MeshPhysicalMaterial({ color: 0xbcd6e0, transparent: true, opacity: 0.16, roughness: 0.04, metalness: 0.1, envMapIntensity: 1.2, side: DoubleSide, depthWrite: false })
    for (const it of this.space.list) {
      const { solid, panes, displays } = build(it)
      const m = new Mesh(solid, mat)
      m.receiveShadow = false
      m.castShadow = false
      this.group.add(m)
      const g = new Mesh(panes, glass)
      g.renderOrder = 5
      this.group.add(g)
      this.group.add(...signs(it))
      if (it.def.key === 'zhongwen') {
        for (const [u, v, power] of [[5, 0, 55], [12, -4.8, 80]]) {
          const glow = new PointLight(0xffdfbb, power, 9, 2)
          const [x, z] = it.toWorld(u, v)
          glow.position.set(x, it.floor + it.height - .4, z)
          this.group.add(glow)
        }
      }
      for (const d of displays) this.group.add(facePlane(it, it.floor, d, digits.get(it.lift).mat))
    }
    // The Office Floor (ADR-0027) is shut inside the building: drawn only when the camera is in or right by the building.
    // Its lift goes with the hall, whose back wall it opens in, so the hall's lift door is there from the street too.
    this.offices = []
    for (const o of this.space.floors) {
      const near = new Group()
      const { solid, panes, displays } = buildOffice(o)
      near.add(new Mesh(solid, mat))
      const g = new Mesh(panes, glass)
      g.renderOrder = 5
      near.add(g)
      near.add(officeSign(o))
      const dg = digits.get(o.lift)
      for (const d of displays) near.add(facePlane(o.hall, o.floor, d, dg.mat))
      const lift = liftParts(o.hall, o.lift, mat, dg)
      const life = await new OfficeLife(this.engine, o).load(people)
      near.add(life.group)
      // What the Simulated Cameras see: this floor, its lift and its people (with the lights and the sky, below); not the
      // pictures they make, since a texture can't be drawn into itself.
      near.traverse(m => m.layers.enable(CAM_LAYER))
      lift.group.traverse(m => m.layers.enable(CAM_LAYER))
      for (const pic of life.pictures) pic.layers.set(0)
      this.offices.push({ office: o, near, lift, life })
      this.group.add(near, lift.group)
    }
    if (this.offices.length) {
      this.engine.scene.traverse(m => { if (m.isLight) m.layers.enable(CAM_LAYER) })
      this.engine.sky?.layers.enable(CAM_LAYER)
    }
    this.engine.scene.add(this.group)
    return this
  }

  monitorAt (raycaster) {
    return this.visitingOffice?.screen && raycaster.intersectObject(this.visitingOffice.screen, false).length > 0
  }

  update (f) {
    this.visitingOffice = null
    const d = this.engine.date
    const hour = (d.getUTCHours() + 8) % 24 + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600
    const p = f.visitor
    for (const o of this.offices) {
      moveLift(o.lift)
      o.near.visible = o.office.near(p.x, p.z, p.y)
      const onFloor = this.group.visible && o.near.visible && this.space.levelAt(p.x, p.z, p.y - EYE) === o.office.level
      if (onFloor) this.visitingOffice = o.life
      if (o.near.visible) o.life.update(f, hour, onFloor)
    }
  }
}

function build (it) {
  const k = new Kit()
  const gl = new Kit()
  const P = PALETTE[it.def.kind]
  const W = it.width; const D = it.depth; const H = it.height
  const yaw = Math.atan2(it.uz, it.ux)
  k.setFrame(it.ox, it.floor, it.oz, yaw)
  gl.setFrame(it.ox, it.floor, it.oz, yaw)
  // In Kit's frame x is u (inward) and z is -v.
  const quad = (kit, pts, n, col, part = 0) => kit.quad(...pts.map(([u, y, v]) => [u, y, -v]), [n[0], n[1], -n[2]], col, part)
  const box = (u, y, v, du, dy, dv, col, part = 0, opts) => k.box(u, y, -v, du, dy, dv, col, part, 0, opts)

  const showcase = it.def.key === 'zhongwen'
  // Floor: stone tiles in two tones inside a dark border.
  const T = 1.2
  for (let u = 0; u < D; u += T) {
    for (let v = -W / 2; v < W / 2; v += T) {
      const u1 = Math.min(D, u + T); const v1 = Math.min(W / 2, v + T)
      const edge = u < 0.6 || u1 > D - 0.6 || v < -W / 2 + 0.6 || v1 > W / 2 - 0.6
      const col = edge ? P.border : (Math.round(u / T) + Math.round(v / T)) % 2 ? P.floorA : P.floorB
      quad(k, [[u, 0.02, v], [u1, 0.02, v], [u1, 0.02, v1], [u, 0.02, v1]], [0, 1, 0], col, showcase ? STONE : 0)
    }
  }
  // Ceiling, with strips of light running in from the door.
  quad(k, [[0, H, -W / 2], [D, H, -W / 2], [D, H, W / 2], [0, H, W / 2]], [0, -1, 0], P.ceiling)
  for (let v = -W / 2 + 3; v < W / 2 - 2; v += 4) {
    if (showcase) box(D / 2, H - .07, v, D - 1.2, .15, .42, DARK, BRUSHED, { bottom: true })
    box(D / 2, H - .154, v, D - 2, .028, .16, LIGHT, 2, { bottom: true })
  }
  if (showcase) {
    box(D * .37, .027, 0, D * .68, .013, 2.9, lin('#6f1625'), TEXTILE)
    for (const v of [-1.36, 1.36]) box(D * .37, .035, v, D * .66, .006, .028, lin('#d1af76'))
  }
  // Walls: the back and both sides, with panel joints and a skirting. A hall with a lift (ADR-0027) has its doorway through
  // the back wall.
  const lift = it.lift
  const dl = lift ? lift.v - CAR.door / 2 : 0; const dr = lift ? lift.v + CAR.door / 2 : 0; const DH = 2.2
  if (lift) {
    quad(k, [[D, 0, -W / 2], [D, 0, dl], [D, H, dl], [D, H, -W / 2]], [-1, 0, 0], P.wall)
    quad(k, [[D, 0, dr], [D, 0, W / 2], [D, H, W / 2], [D, H, dr]], [-1, 0, 0], P.wall)
    quad(k, [[D, DH, dl], [D, DH, dr], [D, H, dr], [D, H, dl]], [-1, 0, 0], P.wall)
  } else quad(k, [[D, 0, -W / 2], [D, 0, W / 2], [D, H, W / 2], [D, H, -W / 2]], [-1, 0, 0], P.wall)
  for (const s of [-1, 1]) quad(k, [[0, 0, s * W / 2], [D, 0, s * W / 2], [D, H, s * W / 2], [0, H, s * W / 2]], [0, 0, -s], P.wall)
  if (showcase) for (const sign of [-1, 1]) {
    box(D / 2, 1.51, sign * (W / 2 - .03), D - .2, 2.75, .08, P.panel, TIMBER)
    box(D / 2, 2.93, sign * (W / 2 - .09), D - .35, .018, .028, LIGHT, 2)
  }
  for (let u = 2; u < D; u += 2.4) for (const s of [-1, 1]) box(u, H / 2, s * (W / 2 - 0.02), 0.04, H, 0.04, P.panel)
  for (const s of [-1, 1]) box(D / 2, 0.08, s * (W / 2 - 0.075), D, 0.16, 0.06, METAL, showcase ? BRUSHED : 0)
  // The back wall: a timber band at eye level, and the lifts, each with its floor display lit above it.
  let displays = []
  if (lift) {
    // The timber band either side of the lift, its door frame, the call button and the floor it's at.
    for (const [a, b] of [[-W / 2 + 0.2, dl - 0.8], [dr + 0.8, W / 2 - 0.2]]) box(D - 0.04, 1.2, (a + b) / 2, 0.06, 2.4, b - a, P.panel, TIMBER)
    if (showcase) box(D - .08, 1.1, -4.1, .15, .68, .84, lin('#84261c'), BRUSHED)
    displays = landing(box, D, lift.v, -1, true)
  } else box(D - 0.04, 1.2, 0, 0.06, 2.4, W - 0.4, P.panel)
  const lifts = lift ? 0 : it.layout.lifts
  for (let i = 0; i < lifts; i++) {
    const v = (i - (lifts - 1) / 2) * 3.0
    box(D - 0.1, 1.35, v, 0.12, 2.7, 1.5, METAL)
    box(D - 0.17, 1.35, v, 0.02, 2.6, 0.02, DARK)
    box(D - 0.15, 3.0, v, 0.04, 0.22, 0.6, [0.9, 0.35, 0.15], 2)
  }
  // The façade: glass from floor to ceiling, mullions every 1.6 m, a transom, and the doorway left open.
  for (let v = -W / 2; v <= W / 2 + 0.01; v += 1.6) {
    if (Math.abs(v) < DOOR / 2 - 0.05) continue
    box(0.05, H / 2, v, 0.1, H, 0.08, DARK)
  }
  box(0.05, 3.2, 0, 0.12, 0.12, W, DARK)
  box(0.05, H - 0.05, 0, 0.12, 0.1, W, DARK)
  for (const s of [-1, 1]) box(0.05, 1.6, s * DOOR / 2, 0.14, 3.2, 0.14, METAL)
  for (const [v0, v1] of [[-W / 2, -DOOR / 2], [DOOR / 2, W / 2]]) {
    quad(gl, [[0.02, 0, v0], [0.02, 0, v1], [0.02, H, v1], [0.02, H, v0]], [-1, 0, 0], [1, 1, 1])
  }
  quad(gl, [[0.02, 3.2, -DOOR / 2], [0.02, 3.2, DOOR / 2], [0.02, H, DOOR / 2], [0.02, H, -DOOR / 2]], [-1, 0, 0], [1, 1, 1])
  // Outside: the entrance as the street sees it. Glass doors standing open, a canopy, a lit soffit.
  for (const s of [-1, 1]) {
    box(-0.12, 1.5, s * (DOOR / 2 + 0.55), 0.06, 3.0, 1.0, DARK)
    quad(gl, [[-0.2, 0.05, s * DOOR / 2], [-0.2, 0.05, s * (DOOR / 2 + 1.0)], [-0.2, 2.9, s * (DOOR / 2 + 1.0)], [-0.2, 2.9, s * DOOR / 2]], [-1, 0, 0], [1, 1, 1])
  }
  box(-1.2, 3.55, 0, 2.6, 0.25, DOOR + 3.2, METAL)
  box(-1.2, 3.41, 0, 2.4, 0.03, DOOR + 3.0, LIGHT, 2, { bottom: true })
  for (const s of [-1, 1]) box(-2.3, 1.75, s * (DOOR / 2 + 1.4), 0.16, 3.5, 0.16, METAL)

  // What stands in the room: columns, the desk, benches, planters, a notice board.
  for (const c of it.layout.columns) {
    k.cylinder(c.u, -c.v, 0, H, c.r, c.r, 16, showcase ? P.panel : P.column, showcase ? TIMBER : 0)
    k.cylinder(c.u, -c.v, 0, 0.12, c.r + 0.08, c.r + 0.08, 16, DARK)
  }
  for (const b of it.layout.boxes) {
    if (b.what === 'desk') {
      box(b.u, b.h / 2, b.v, b.du, b.h, b.dv, P.panel, showcase ? TIMBER : 0)
      box(b.u, b.h + 0.03, b.v, b.du + 0.1, 0.06, b.dv + 0.1, showcase ? lin('#b8a692') : P.accent, showcase ? STONE : 0)
      box(b.u - b.du / 2 - 0.01, 0.55, b.v, 0.02, 0.06, b.dv - 0.2, LIGHT, 2)
      box(b.u + 0.15, b.h + 0.28, b.v - b.dv * 0.25, 0.04, 0.32, 0.5, SCREEN, 2)
      box(b.u + 0.15, b.h + 0.28, b.v + b.dv * 0.25, 0.04, 0.32, 0.5, SCREEN, 2)
    } else if (b.what === 'bench') {
      box(b.u, b.h - 0.04, b.v, b.du, 0.08, b.dv, P.panel)
      for (const s of [-1, 1]) box(b.u, (b.h - 0.08) / 2, b.v + s * (b.dv / 2 - 0.2), b.du - 0.1, b.h - 0.08, 0.08, METAL)
    } else if (b.what === 'planter') {
      box(b.u, b.h / 2, b.v, b.du, b.h, b.dv, DARK)
      box(b.u, b.h + 0.02, b.v, b.du - 0.1, 0.04, b.dv - 0.1, SOIL)
      leafyPlant(k, b.u, -b.v, b.h, 1.55)
    } else if (b.what === 'board') {
      box(b.u, b.h / 2 + 0.4, b.v, b.du, b.h, b.dv, P.panel, showcase ? TIMBER : 0)
      for (const i of [-1, 0, 1]) box(b.u - b.du / 2 - 0.01, b.h / 2 + 0.5, b.v + i * 1.45, 0.02, 1.4, 1.2, i ? [.034, .073, .086] : [.096, .12, .105])
    }
  }
  return { solid: k.build(), panes: gl.build(), displays }
}

function leafyPlant (k, x, z, base, height) {
  for (let i = 0; i < 15; i++) {
    const a = i * 2.39996
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    const h = height * (.7 + .26 * Math.sin(i * 5))
    const r = .12 + i % 5 * .064
    const start = [x, base, z]
    const stem = [x + dx * r, base + h, z + dz * r]
    k.tube(start, stem, .009, 4, GREEN)
    for (const side of [-1, 1]) {
      const y = stem[1] + side * .1
      const t = .19 + i % 3 * .036
      const root = [stem[0] - dx * .06, y - .036, stem[2] - dz * .06]
      const tip = [stem[0] + dx * t, y + side * .075, stem[2] + dz * t]
      const mid = [stem[0] + dx * t * .36, y + .04, stem[2] + dz * t * .36]
      k.quad(root, [mid[0] - dz * .093, y, mid[2] + dx * .093], tip, mid, [0, 1, 0], i % 2 ? GREEN : [.095, .21, .048])
      k.quad(root, mid, tip, [mid[0] + dz * .093, y, mid[2] - dx * .093], [0, 1, 0], [.042, .117, .024])
    }
  }
}

// The name over the lifts inside, and over the canopy outside, both facing the door.
function signs (it) {
  const tex = signTexture(it.def.name, it.def.sub)
  const m = new MeshBasicMaterial({ map: tex, toneMapped: false })
  const out = []
  const place = (u, y, w) => {
    const s = new Mesh(new PlaneGeometry(w, w / 4), m)
    const [x, z] = it.toWorld(u, 0)
    s.position.set(x, it.floor + y, z)
    // A plane faces +z; turn it to face along -u (into the room from the back wall) or along -u outside (to the street).
    s.rotation.y = Math.atan2(-it.ux, -it.uz)
    out.push(s)
    return s
  }
  place(it.depth - 0.12, Math.min(it.height - 1.0, 4.4), Math.min(8, it.width * 0.4))
  place(-2.52, 4.15, DOOR + 3.0)
  if (it.def.key === 'zhongwen') {
    const plaque = (title, sub, u, y, v, w) => facePlane(it, it.floor, [u, y, v, w, w / 4, -1],
      new MeshBasicMaterial({ map: signTexture(title, sub), toneMapped: false }))
    const desk = it.layout.boxes.find(b => b.what === 'desk')
    out.push(plaque('接待服务', 'RECEPTION', desk.u - desk.du / 2 - .025, .82, desk.v, 2.3))
    out.push(plaque('办公楼层 ↑', 'F3 智慧办公 · OPERATIONS', it.depth - .125, 2.85, -3.2, 2.65))
    const board = it.layout.boxes.find(b => b.what === 'board')
    for (const [i, title, sub] of [[-1, '访客登记', 'VISITOR CHECK-IN'], [0, '中文堂', 'ZHONGWEN HALL'], [1, '楼层导览', 'FLOOR GUIDE']]) {
      out.push(plaque(title, sub, board.u - board.du / 2 - .025, board.h / 2 + .5, board.v + i * 1.45, 1.12))
    }
    const fire = signTexture('消火栓', 'FIRE HOSE')
    const unit = facePlane(it, it.floor, [it.depth - .16, 1.1, -4.1, .78, .63, -1],
      new MeshBasicMaterial({ map: fire, color: 0xff6865 }))
    out.push(unit)
  }
  return out
}

// ---- The Exhibit Building's Office Floor and lift (ADR-0027)

const OFFICE = {
  carpetA: lin('#5d656e'), carpetB: lin('#545b64'), stoneA: lin('#d6d0c4'), stoneB: lin('#bdb5a7'),
  wall: lin('#e4dfd5'), core: lin('#cfc6b7'), wood: lin('#8a6446'), top: lin('#e0dcd4'), fabric: lin('#6d7f87'),
  chair: lin('#2a2e34'), ceiling: lin('#ebe9e3'), column: lin('#dad5cb'),
  books: ['#7a2e2a', '#2f4f6f', '#8a7a3a', '#3f5f3f', '#5a3f6a', '#b8b0a0'].map(lin),
}
const STEEL = lin('#b4b9bf')
const STEEL_DOOR = lin('#a3a9b0')
const RAIL = lin('#d9dde1')
const EXIT = [0.25, 0.95, 0.45]           // part 2: the green over a stair door
const DOOR_H = 2.2                        // m, a lift door's height

// Drawing in an interior's frame on one floor: u inward, v to the left walking in, y up from that floor. In Kit's frame x
// is u and z is -v.
function framed (kit, it, floor) {
  kit.setFrame(it.ox, floor, it.oz, Math.atan2(it.uz, it.ux))
  const quad = (pts, n, col, part = 0) => kit.quad(...pts.map(([u, y, v]) => [u, y, -v]), [n[0], n[1], -n[2]], col, part)
  return {
    quad,
    box: (u, y, v, du, dy, dv, col, part = 0, opts) => kit.box(u, y, -v, du, dy, dv, col, part, 0, opts),
    cyl: (u, v, y0, y1, r0, r1, sides, col, part = 0) => kit.cylinder(u, -v, y0, y1, r0, r1, sides, col, part),
    // A flat polygon (u, v) at height y, facing up (n 1) or down (n -1).
    poly: (pts, y, n, col, part = 0) => {
      const base = kit.pos.length / 3
      for (const [u, v] of pts) kit._v(u, y, -v, 0, n, 0, col, part, 0)
      for (const [a, b, c] of ShapeUtils.triangulateShape(pts.map(([u, v]) => new Vector2(u, v)), [])) kit.idx.push(base + a, base + b, base + c)
    },
    // An upright slab t thick from (u, v) a to b, between heights y0 and y1: for anything that runs along a slanted edge.
    bar: (a, b, y0, y1, t, col, part = 0) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const nu = -(b[1] - a[1]) / L; const nv = (b[0] - a[0]) / L
      const c = [[a[0] + nu * t / 2, a[1] + nv * t / 2], [b[0] + nu * t / 2, b[1] + nv * t / 2], [b[0] - nu * t / 2, b[1] - nv * t / 2], [a[0] - nu * t / 2, a[1] - nv * t / 2]]
      for (let i = 0; i < 4; i++) {
        const p = c[i]; const q = c[(i + 1) % 4]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
        quad([[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]], [(q[1] - p[1]) / l, 0, -(q[0] - p[0]) / l], col, part)
      }
      quad(c.map(([u, v]) => [u, y1, v]), [0, 1, 0], col, part)
    },
  }
}

// A lift's door as a floor sees it: a metal frame, and beside it the call button and the floor display. wall: u of the wall's
// face; f: which way the face looks along u (-1 into the hall, +1 into the Office Floor's lobby). above: a floor display
// over the door too, where nothing else hangs there. Returns where the displays' numbers go: [u, y, v, width, height, f].
function landing (box, wall, v, f, above = false) {
  const d = CAR.door; const u = wall + f * 0.03
  for (const s of [-1, 1]) box(u, DOOR_H / 2, v + s * (d / 2 + 0.05), 0.06, DOOR_H, 0.1, METAL)
  box(u, DOOR_H + 0.05, v, 0.06, 0.1, d + 0.2, METAL)
  const pv = v + d / 2 + 0.4
  box(u, 1.25, pv, 0.03, 0.5, 0.2, METAL)
  box(u + f * 0.02, 1.12, pv, 0.02, 0.07, 0.07, LIGHT, 2)
  box(u + f * 0.02, 1.38, pv, 0.02, 0.1, 0.15, DARK)
  const displays = [[u + f * 0.032, 1.38, pv, 0.13, 0.065, f]]
  if (above) {
    box(u, DOOR_H + 0.4, v, 0.04, 0.3, 0.6, DARK)
    displays.push([u + f * 0.022, DOOR_H + 0.4, v, 0.5, 0.25, f])
  }
  return displays
}

// A number for a lift's displays: a lit digit on black.
function digitTexture (s) {
  const c = document.createElement('canvas')
  c.width = 128; c.height = 64
  const g = c.getContext('2d')
  g.fillStyle = '#050505'; g.fillRect(0, 0, 128, 64)
  g.fillStyle = '#d9541a'; g.font = '700 54px "IBM Plex Mono", Menlo, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(s, 64, 35)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

// A flat thing on a wall of an interior: [u, y, v, width, height, f], facing along u by f (or along v, where f is 'v-').
function facePlane (it, floor, [u, y, v, w, h, f], mat) {
  const m = new Mesh(new PlaneGeometry(w, h), mat)
  const [x, z] = it.toWorld(u, v)
  m.position.set(x, floor + y, z)
  m.rotation.y = f === 'v-' ? Math.atan2(-it.vx, -it.vz) : Math.atan2(f * it.ux, f * it.uz)
  return m
}

// An office chair at (u, v), facing along u by f.
function chair (f, u, v) {
  f.box(u, 0.46, v, 0.48, 0.07, 0.48, OFFICE.chair)
  f.cyl(u, v, 0.06, 0.43, 0.035, 0.035, 6, METAL)
  f.box(u, 0.04, v, 0.5, 0.04, 0.08, METAL)
  f.box(u, 0.04, v, 0.08, 0.04, 0.5, METAL)
  return (face) => f.box(u - face * 0.23, 0.78, v, 0.06, 0.55, 0.46, OFFICE.chair)
}

// The whole floor: carpet, its own glass all round, the ceiling with its lights, the core and the lift's door, rooms, desks.
function buildOffice (o) {
  const it = o.hall
  const k = new Kit(); const gl = new Kit()
  const f = framed(k, it, o.floor); const g = framed(gl, it, o.floor)
  const H = o.height; const L = o.layout
  const glassLine = insetRing(o.ring, WALL_GAP)
  const inside = (u, v, m) => o.within(u, v, m)

  // Carpet tiles in two greys; the lobby in stone, inside a dark border.
  f.poly(glassLine, 0.01, 1, OFFICE.carpetA, TEXTILE)
  const us = glassLine.map(p => p[0]); const vs = glassLine.map(p => p[1])
  const T = 1.2
  for (let u = Math.floor(Math.min(...us) / T) * T; u < Math.max(...us); u += T) {
    for (let v = Math.floor(Math.min(...vs) / T) * T; v < Math.max(...vs); v += T) {
      if ((Math.round(u / T) + Math.round(v / T)) % 2 === 0) continue
      if (!inside(u, v, 0) || !inside(u + T, v, 0) || !inside(u, v + T, 0) || !inside(u + T, v + T, 0)) continue
      f.quad([[u, 0.015, v], [u + T, 0.015, v], [u + T, 0.015, v + T], [u, 0.015, v + T]], [0, 1, 0], OFFICE.carpetB, TEXTILE)
    }
  }
  const core = L.core
  const lob = [core.u1, core.u1 + 6, core.v0, core.v1]
  f.box((lob[0] + lob[1]) / 2, 0.02, (lob[2] + lob[3]) / 2, lob[1] - lob[0], 0.02, lob[3] - lob[2], DARK)
  for (let u = lob[0] + 0.15; u < lob[1] - 0.15; u += 0.9) {
    for (let v = lob[2] + 0.15; v < lob[3] - 0.15; v += 0.9) {
      const u1 = Math.min(u + 0.9, lob[1] - 0.15); const v1 = Math.min(v + 0.9, lob[3] - 0.15)
      const col = (Math.round(u / 0.9) + Math.round(v / 0.9)) % 2 ? OFFICE.stoneA : OFFICE.stoneB
      f.quad([[u, 0.035, v], [u1, 0.035, v], [u1, 0.035, v1], [u, 0.035, v1]], [0, 1, 0], col, STONE)
    }
  }

  // Ceiling, and panels of light in it on a 2.4 by 3 m grid.
  f.poly(glassLine, H, -1, OFFICE.ceiling)
  for (let u = 1.8; u < Math.max(...us); u += 2.4) {
    for (let v = Math.min(...vs) + 1.5; v < Math.max(...vs); v += 3) {
      if (!inside(u, v, 0.8) || (u > core.u0 - 0.5 && u < core.u1 + 0.5 && v > core.v0 - 0.5 && v < core.v1 + 0.5)) continue
      f.box(u, H - .035, v, .68, .07, 1.65, DARK, BRUSHED, { bottom: true })
    for (const off of [-.12, .12]) f.box(u + off, H - .074, v, .12, .014, 1.5, LIGHT, 2, { bottom: true })
    }
  }

  // The floor's own glass, all round: floor to ceiling, mullions every 1.6 m, a dark sill and head.
  for (let i = 0; i < glassLine.length; i++) {
    const a = glassLine[i]; const b = glassLine[(i + 1) % glassLine.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 0.05) continue
    g.quad([[a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [a[0], H, a[1]]], [0, 0, 1], [1, 1, 1])
    f.bar(a, b, 0, 0.12, 0.14, DARK)
    f.bar(a, b, H - 0.14, H, 0.14, DARK)
    const eu = (b[0] - a[0]) / len; const ev = (b[1] - a[1]) / len
    for (let s = 0; s <= len + 0.01; s += 1.6) {
      const p = [a[0] + eu * Math.min(s, len), a[1] + ev * Math.min(s, len)]
      f.bar(p, [p[0] + eu * 0.07, p[1] + ev * 0.07], 0, H, 0.1, DARK)
    }
  }

  // The core: walls round the lift shaft and the stair and washrooms either side, the lift's door, the floor's name.
  const lift = o.lift; const d = CAR.door; const lv = lift.v
  const cu = (core.u0 + core.u1) / 2; const cvm = (core.v0 + core.v1) / 2
  f.box(core.u0 + 0.1, H / 2, cvm, 0.2, H, core.v1 - core.v0, OFFICE.core)
  for (const v of [core.v0 + 0.1, core.v1 - 0.1]) f.box(cu, H / 2, v, core.u1 - core.u0, H, 0.2, OFFICE.core)
  f.box(core.u1 - 0.1, H / 2, (core.v0 + lv - d / 2) / 2, 0.2, H, lv - d / 2 - core.v0, OFFICE.core)
  f.box(core.u1 - 0.1, H / 2, (lv + d / 2 + core.v1) / 2, 0.2, H, core.v1 - lv - d / 2, OFFICE.core)
  f.box(core.u1 - 0.1, (DOOR_H + H) / 2, lv, 0.2, H - DOOR_H, d, OFFICE.core)
  for (const s of [-1, 1]) f.box(cu, H / 2, lv + s * (CAR.w / 2 + 0.1), core.u1 - core.u0 - 0.4, H, 0.12, OFFICE.core)
  f.box(cu, H - 0.02, cvm, core.u1 - core.u0, 0.04, core.v1 - core.v0, OFFICE.core)
  f.box(core.u1 + 0.01, 0.06, cvm, 0.03, 0.12, core.v1 - core.v0, DARK)
  const displays = landing(f.box, core.u1, lv, 1)
  for (const [s, sign] of [[1, EXIT], [-1, LIGHT]]) {
    const v = lv + s * 3.1
    f.box(core.u1 + 0.02, 1.05, v, 0.04, 2.1, 0.92, OFFICE.wood)
    f.box(core.u1 + 0.05, 1.0, v - s * 0.34, 0.03, 0.04, 0.12, METAL)
    f.box(core.u1 + 0.04, 2.3, v, 0.02, 0.14, 0.36, sign, 2)
  }

  for (const b of L.boxes) {
    if (b.what === 'wall') f.box(b.u, H / 2, b.v, b.du, H, b.dv, OFFICE.wall)
    else if (b.what === 'glass') {
      // A glass partition: the pane, rails top and bottom, a post at each end and every 1.2 m.
      const alongU = b.du > b.dv
      const a = alongU ? [b.u - b.du / 2, b.v] : [b.u, b.v - b.dv / 2]
      const e = alongU ? [b.u + b.du / 2, b.v] : [b.u, b.v + b.dv / 2]
      g.quad([[a[0], 0, a[1]], [e[0], 0, e[1]], [e[0], H, e[1]], [a[0], H, a[1]]], [0, 0, 1], [1, 1, 1])
      f.bar(a, e, 0, 0.1, 0.08, DARK)
      f.bar(a, e, H - 0.08, H, 0.08, DARK)
      const len = Math.max(b.du, b.dv)
      for (let s = 0; s <= len + 0.01; s += Math.min(1.2, len)) {
        const t = Math.min(s, len - 0.05)
        const p = alongU ? [a[0] + t, a[1]] : [a[0], a[1] + t]
        f.box(p[0] + (alongU ? 0.025 : 0), H / 2, p[1] + (alongU ? 0 : 0.025), 0.05, H, 0.05, DARK)
      }
    } else if (b.what === 'core' || b.what === 'monitor') {
      if (b.what === 'monitor') {
        // The Floor Monitor's wall: timber, with its screen facing the lift. The screen is off until it has readings.
        f.box(b.u, b.h / 2, b.v, b.du, b.h, b.dv, OFFICE.wood, TIMBER)
        f.box(b.u - b.du / 2 - 0.01, 1.55, b.v, 0.02, 2.2, b.dv - 1.4, METAL)
        f.box(b.u - b.du / 2 - 0.025, 1.55, b.v, 0.02, 2.06, b.dv - 1.54, DARK)
      }
    } else if (b.what === 'planter') {
      f.box(b.u, b.h / 2, b.v, b.du, b.h, b.dv, DARK)
      f.box(b.u, b.h + 0.02, b.v, b.du - 0.1, 0.04, b.dv - 0.1, SOIL)
      leafyPlant(k, b.u, -b.v, b.h, 1.4)
    } else if (b.what === 'desk') {
      // A pod: two desks facing two across a fabric screen, a dark monitor on each, chairs out either side.
      f.box(b.u, 0.73, b.v, 1.5, 0.04, b.dv, OFFICE.top)
      for (const s of [-1, 1]) f.box(b.u, 0.36, b.v + s * (b.dv / 2 - 0.03), 1.5, 0.72, 0.04, METAL)
      f.box(b.u, 0.97, b.v, 0.04, 0.44, b.dv, OFFICE.fabric)
      for (const su of [-1, 1]) {
        for (const sv of [-1, 1]) {
          const v = b.v + sv * b.dv / 4
          for (const offset of [-.19, .19]) {
            f.box(b.u + su * .23, 1.06, v + offset, .042, .29, .365, DARK)
            f.box(b.u + su * .254, 1.06, v + offset, .006, .251, .327, [.10, .25, .31], 2)
            f.box(b.u + su * .258, .963, v + offset, .006, .012, .30, [.16, .52, .57], 2)
          }
          f.box(b.u + su * .49, .757, v, .12, .015, .37, DARK)
          f.box(b.u + su * 0.24, 0.85, v, 0.12, 0.2, 0.05, METAL)
          chair(f, b.u + su * 1.08, v)(-su)
        }
      }
    } else if (b.what === 'table') {
      const tl = b.long ? b.du : b.dv
      const ax = (along, across) => b.long ? [b.u + along, b.v + across] : [b.u + across, b.v + along]
      f.box(b.u, 0.725, b.v, b.long ? tl : 1.3, 0.05, b.long ? 1.3 : tl, OFFICE.wood)
      for (const s of [-1, 1]) { const [u, v] = ax(s * (tl / 2 - 0.4), 0); f.box(u, 0.35, v, b.long ? 0.08 : 1.0, 0.7, b.long ? 1.0 : 0.08, METAL) }
      for (let i = 0; i < b.seats; i++) {
        const along = -tl / 2 + 0.45 + i * (tl - 0.9) / Math.max(1, b.seats - 1)
        for (const s of [-1, 1]) {
          const [u, v] = ax(along, s * 0.95)
          const back = chair(f, u, v)
          if (!b.long) back(-s)
          else f.box(u, 0.78, v + s * 0.23, 0.46, 0.55, 0.06, OFFICE.chair)
        }
      }
    } else if (b.what === 'officeDesk') {
      // The desk by the window, its chair in the box with it.
      const du = b.u + b.du / 2 - 0.4
      f.box(du, 0.73, b.v, 0.8, 0.04, b.dv, OFFICE.wood)
      for (const s of [-1, 1]) f.box(du, 0.36, b.v + s * (b.dv / 2 - 0.03), 0.8, 0.72, 0.04, OFFICE.wood)
      f.box(du + 0.15, 1.06, b.v, 0.03, 0.34, 0.58, DARK)
      chair(f, du - 0.75, b.v)(1)
    } else if (b.what === 'shelf') {
      f.box(b.u, b.h / 2, b.v, b.du, b.h, b.dv, OFFICE.wood, TIMBER)
      let n = 0
      for (const y of [0.42, 0.84, 1.26, 1.68]) {
        for (let u = b.u - b.du / 2 + 0.08; u < b.u + b.du / 2 - 0.1; u += 0.09) {
          const h = 0.24 + 0.06 * ((n * 7) % 3)
          f.box(u, y + h / 2, b.v - 0.03, 0.05, h, b.dv - 0.12, OFFICE.books[n++ % OFFICE.books.length])
        }
      }
    }
  }
  for (const col of L.columns) {
    f.cyl(col.u, col.v, 0, H, col.r, col.r, 14, OFFICE.column)
    f.cyl(col.u, col.v, 0, 0.1, col.r + 0.05, col.r + 0.05, 14, DARK)
  }
  // The Simulated Cameras' housings under the ceiling, each with its red light on.
  for (const cam of L.cameras) {
    f.box(cam.u, H - 0.04, cam.v, 0.18, 0.08, 0.18, DARK)
    f.cyl(cam.u, cam.v, cam.y - 0.03, H - 0.08, 0.07, 0.09, 10, DARK)
    f.box(cam.u, cam.y - 0.03, cam.v, 0.04, 0.03, 0.04, [1, 0.12, 0.08], 2)
  }
  return { solid: k.build(), panes: gl.build(), displays }
}

// The floor's name over the lift's door, facing whoever waits for it.
function officeSign (o) {
  const tex = signTexture('中文堂 3F', '办公层')
  const s = new Mesh(new PlaneGeometry(2.4, 0.6), new MeshBasicMaterial({ map: tex, toneMapped: false }))
  const [x, z] = o.toWorld(o.layout.core.u1 + 0.02, o.lift.v)
  s.position.set(x, o.floor + 2.65, z)
  s.rotation.y = Math.atan2(o.hall.ux, o.hall.uz)
  return s
}

// The lift's car, and its doors: two leaves at each end of the car, which ride with it, and two at each floor's door.
function liftParts (it, lift, mat, digit) {
  const group = new Group()
  const k = new Kit(); const f = framed(k, it, lift.stops[0].floor)
  const { u0, u1, v } = lift; const w = CAR.w; const d = CAR.door; const h = CAR.h
  const um = (u0 + u1) / 2
  // Stone floor, a lit ceiling, steel walls with their joints, a rail along each side, a button panel by the hall's door.
  f.box(um, -0.03, v, CAR.d, 0.06, w, DARK)
  f.box(um, 0.002, v, CAR.d - 0.2, 0.004, w - 0.2, OFFICE.stoneB)
  f.box(um, h + 0.03, v, CAR.d, 0.06, w, OFFICE.ceiling)
  f.box(um, h - 0.01, v, CAR.d - 0.5, 0.02, w - 0.7, LIGHT, 2, { bottom: true })
  for (const s of [-1, 1]) {
    f.box(um, h / 2, v + s * (w / 2 + 0.02), CAR.d, h, 0.04, STEEL)
    for (const du of [-0.5, 0.5]) f.box(um + du, h / 2, v + s * (w / 2 - 0.002), 0.012, h, 0.004, DARK)
    f.box(um, 0.95, v + s * (w / 2 - 0.05), CAR.d - 0.4, 0.04, 0.04, RAIL)
    f.box(um, 0.08, v + s * (w / 2 - 0.01), CAR.d, 0.16, 0.02, DARK)
  }
  const pv = v + w / 2 - 0.012
  f.box(u0 + 0.35, 1.25, pv, 0.24, 0.62, 0.02, DARK)
  f.box(u0 + 0.35, 1.47, pv - 0.012, 0.15, 0.08, 0.01, DARK)
  for (const y of [1.12, 1.26]) f.box(u0 + 0.35, y, pv - 0.012, 0.06, 0.06, 0.01, LIGHT, 2)
  for (const [end, inward] of [[u0, 1], [u1, -1]]) {
    for (const s of [-1, 1]) f.box(end, h / 2, v + s * (d / 2 + (w - d) / 4), 0.04, h, (w - d) / 2, STEEL)
    f.box(end, (DOOR_H + h) / 2, v, 0.04, h - DOOR_H, d, STEEL)
    f.box(end + inward * 0.03, DOOR_H + 0.1, v, 0.02, 0.15, 0.34, DARK)
  }
  const car = new Mesh(k.build(), mat)
  group.add(car)
  // The car's displays ride with it: over each door, and on the button panel.
  const floor0 = lift.stops[0].floor
  for (const [end, inward] of [[u0, 1], [u1, -1]]) car.add(facePlane(it, floor0, [end + inward * 0.042, DOOR_H + 0.1, v, 0.3, 0.13, inward], digit.mat))
  car.add(facePlane(it, floor0, [u0 + 0.35, 1.47, pv - 0.02, 0.13, 0.065, 'v-'], digit.mat))
  // Leaves of brushed steel, one dark along the edge where they meet.
  const leaves = (u, floor, parent) => [-1, 1].map(s => {
    const kk = new Kit(); const ff = framed(kk, it, floor)
    ff.box(u, DOOR_H / 2, v + s * d / 4, 0.04, DOOR_H, d / 2, STEEL_DOOR, BRUSHED)
    if (s > 0) ff.box(u, DOOR_H / 2, v + 0.006, 0.046, DOOR_H, 0.012, DARK)
    const m = new Mesh(kk.build(), mat)
    parent.add(m)
    return { m, s }
  })
  return {
    group,
    car,
    lift,
    digit,
    vx: it.vx,
    vz: it.vz,
    carDoors: [leaves(u0 + 0.05, lift.stops[0].floor, car), leaves(u1 - 0.05, lift.stops[0].floor, car)],
    landings: [leaves(it.depth + 0.05, lift.stops[0].floor, group), leaves(u1 + SHAFT_WALL - 0.05, lift.stops[1].floor, group)],
  }
}

// The car to where the lift has it, and each pair of doors as far open as the lift says.
function moveLift (p) {
  const l = p.lift
  p.car.position.y = l.y - l.stops[0].floor
  const open = l.phase === 'moving' ? 0 : l.open
  const end = l.stops[l.at].end
  const slide = (pair, amount) => {
    for (const { m, s } of pair) { const o = s * (CAR.door / 2 - 0.03) * amount; m.position.set(p.vx * o, 0, p.vz * o) }
  }
  slide(p.landings[0], l.at === 0 ? open : 0)
  slide(p.landings[1], l.at === 1 ? open : 0)
  slide(p.carDoors[0], end < 0 ? open : 0)
  slide(p.carDoors[1], end > 0 ? open : 0)
  // The displays show the floor the car is nearer.
  const map = p.digit.tex[Math.abs(l.y - l.stops[0].floor) <= Math.abs(l.y - l.stops[1].floor) ? 0 : 1]
  if (p.digit.mat.map !== map) p.digit.mat.map = map
}
