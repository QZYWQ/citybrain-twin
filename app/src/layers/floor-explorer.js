import { DoubleSide, Group, Mesh, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three'
import { Kit } from './kit.js'
import { CAR, insetRing } from '../roam/interiors.js'
import { shared } from '../materials/building.js'

export const FLOOR_PARTS = { slab: '楼板', columns: '结构柱', walls: '外墙', fixtures: '隔断与陈设' }
const USES = ['迎宾大厅', '教学与研讨层', '智慧办公与指挥中心', '开放教学层',
  '科研协作层', '标准办公层', '科研工作室', '行政办公层']

const color = (r, g, b) => [r, g, b]
const concrete = color(.28, .38, .40)
const deck = color(.45, .54, .51)
const edge = color(.13, .48, .52)
const walnut = color(.38, .23, .13)
const steel = color(.17, .28, .32)
const wall = color(.51, .55, .49)
const light = color(.16, .65, .70)
const cloth = color(.36, .12, .11)

export function floorSchedule (office) {
  const { hall, ring, storey } = office
  const area = Math.abs(ring.reduce((sum, [u, v], i) => {
    const [a, b] = ring[(i + 1) % ring.length]
    return sum + u * b - a * v
  }, 0)) / 2
  return USES.map((use, i) => ({
    level: i + 1, use, area: Math.round(area),
    elevation: hall.floor + i * storey,
    walk: i === 0 || i + 1 === office.level,
    provenance: '合成',
  }))
}

export class FloorDrawer {
  constructor (count = 8) {
    this.count = count
    this.selected = null
    this.parts = Object.fromEntries(Object.keys(FLOOR_PARTS).map(key => [key, true]))
  }

  select (level) {
    if (Number.isInteger(level) && level >= 1 && level <= this.count) this.selected = level
  }

  setPart (key, visible) {
    if (Object.hasOwn(this.parts, key)) this.parts[key] = !!visible
  }

  restore () { this.selected = null }

  target (level) {
    if (this.selected === null) return { out: 0, up: 0, opacity: 1 }
    if (level === this.selected) return { out: 29, up: 2.4, opacity: 1 }
    if (level > this.selected) return { out: -3, up: 3.2 + (level - this.selected) * 1.15, opacity: .12 }
    return { out: 0, up: 0, opacity: .88 }
  }
}

function plan (office, level) {
  const { hall, layout, height } = office
  const ring = insetRing(office.ring, .62)
  const k = Object.fromEntries(Object.keys(FLOOR_PARTS).map(key => [key, new Kit().setFrame(hall.ox, 0, hall.oz, Math.atan2(hall.uz, hall.ux))]))
  const box = (part, u, y, v, du, dy, dv, col) => k[part].box(u, y, -v, du, dy, dv, col, 0, 0, { bottom: true })
  const outline = (part, a, b, y, tall, width, col) => {
    const A = [a[0], y, -a[1]]
    const B = [b[0], y, -b[1]]
    const d = Math.hypot(B[0] - A[0], B[2] - A[2])
    const nu = -(B[2] - A[2]) / (d || 1) * width / 2
    const nv = (B[0] - A[0]) / (d || 1) * width / 2
    const contour = [[A[0] + nu, A[2] + nv], [B[0] + nu, B[2] + nv], [B[0] - nu, B[2] - nv], [A[0] - nu, A[2] - nv]]
    for (let i = 0; i < 4; i++) {
      const [u, v] = contour[i]
      const [x, z] = contour[(i + 1) % 4]
      const l = Math.hypot(x - u, z - v) || 1
      k[part].quad([u, y - tall / 2, v], [x, y - tall / 2, z], [x, y + tall / 2, z], [u, y + tall / 2, v], [(z - v) / l, 0, -(x - u) / l], col)
    }
    k[part].quad(...contour.map(([u, v]) => [u, y + tall / 2, v]), [0, 1, 0], col)
  }

  const base = ring.map(([u, v]) => k.slab._v(u, 0, -v, 0, 1, 0, deck, 0, 0))
  for (const tri of ShapeUtils.triangulateShape(ring.map(([u, v]) => new Vector2(u, v)), [])) k.slab.idx.push(...tri.map(i => base[i]))
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    outline('slab', a, b, -.2, .4, .18, edge)
    outline('walls', a, b, .33, .62, .16, steel)
  }

  const { core } = layout
  const lv = hall.lift.v
  const columns = level === 1 ? hall.layout.columns : layout.columns
  for (const { u, v, r } of columns) {
    box('columns', u, height * .42, v, r * 1.9, height * .84, r * 1.9, concrete)
    box('columns', u, .12, v, r * 2.35, .23, r * 2.35, steel)
  }
  for (const sign of [-1, 1]) {
    box('columns', (core.u0 + core.u1) / 2, height * .46, lv + sign * (CAR.w / 2 + .13), core.u1 - core.u0, height * .92, .24, concrete)
  }
  box('columns', core.u0, height * .46, lv, .22, height * .92, CAR.w, steel)
  box('fixtures', core.u1, height * .34, lv, .26, height * .68, CAR.door, light)

  const fixture = (b, detailed) => {
    if (b.what === 'core') return
    const partition = b.what === 'wall' || b.what === 'glass'
    const h = partition ? .92 : Math.min(b.h ?? .8, 1.7)
    const surface = partition ? (b.what === 'glass' ? edge : wall) : walnut
    box('fixtures', b.u, h / 2, b.v, b.du, h, b.dv, surface)
    if (b.what === 'monitor') {
      box('fixtures', b.u - b.du / 2 - .05, .98, b.v, .08, 1.25, b.dv * .8, steel)
      for (const sign of [-1, 1]) box('fixtures', b.u - b.du / 2 - .12, 1, b.v + sign * b.dv * .18, .07, .86, b.dv * .32, light)
    }
    if (detailed && ['desk', 'officeDesk'].includes(b.what)) {
      for (const sign of [-1, 1]) {
        box('fixtures', b.u + sign * .25, h + .14, b.v, .06, .27, b.dv * .42, light)
        box('fixtures', b.u + sign * b.du * .65, .28, b.v, .38, .55, .46, steel)
      }
    }
  }
  if (level === 1) {
    box('fixtures', hall.depth * .44, .018, 0, hall.depth * .8, .025, 2.8, cloth)
    for (const b of hall.layout.boxes) fixture(b, true)
  } else {
    for (const b of layout.boxes) {
      if (level !== office.level && b.what === 'monitor') continue
      if (level !== office.level && level % 2 === 0 && b.what === 'desk') {
        fixture({ ...b, what: 'table', du: b.du * .82, dv: b.dv * .83 }, false)
      } else fixture(b, true)
    }
  }
  return k
}

export class FloorExplorer {
  constructor (engine, office) {
    this.engine = engine
    this.office = office
    this.floors = floorSchedule(office)
    this.state = new FloorDrawer(this.floors.length)
    this.group = new Group()
    this.group.visible = false
    this.group.name = 'zhongwen-floor-explorer'
    const materials = this.materials = this.floors.map(() => new MeshStandardMaterial({
      vertexColors: true, side: DoubleSide, roughness: .73, transparent: true, emissive: 0x1d2b2c, emissiveIntensity: .4,
    }))
    this.drawers = this.floors.map((floor, index) => {
      const meshes = Object.fromEntries(Object.entries(plan(office, floor.level)).map(([key, kit]) => [key, new Mesh(kit.build(), materials[index])]))
      const group = new Group()
      group.position.y = floor.elevation
      group.add(...Object.values(meshes))
      this.group.add(group)
      return { floor, group, meshes, material: materials[index], out: 0, up: 0 }
    })
    engine.scene.add(this.group)
  }

  get active () { return this.group.visible }

  open () {
    this.state = new FloorDrawer(this.floors.length)
    this.group.visible = true
    this.previousShell = shared.uHiddenBuilding.value
    shared.uHiddenBuilding.value = this.office.hall.def.building
    this.update(0, true)
  }

  close () {
    if (!this.active) return
    this.group.visible = false
    shared.uHiddenBuilding.value = this.previousShell
    this.state.restore()
    for (const drawer of this.drawers) { drawer.out = 0; drawer.up = 0; drawer.material.opacity = 1 }
  }

  pose () {
    const { hall } = this.office
    const [x, z] = hall.toWorld(5, 0)
    const [px, pz] = hall.toWorld(-59, 64)
    return { p: [px, hall.floor + 76, pz], q: [x, hall.floor + 16, z] }
  }

  update (dt, snap = false) {
    if (!this.active) return
    const { hall } = this.office
    const ease = snap ? 1 : 1 - Math.exp(-dt * 7)
    for (const d of this.drawers) {
      const { out, up, opacity } = this.state.target(d.floor.level)
      d.out += (out - d.out) * ease
      d.up += (up - d.up) * ease
      d.material.opacity += (opacity - d.material.opacity) * ease
      d.material.depthWrite = d.material.opacity > .6
      d.group.position.set(-hall.ux * d.out, d.floor.elevation + d.up, -hall.uz * d.out)
      for (const [key, mesh] of Object.entries(d.meshes)) mesh.visible = this.state.parts[key] && (key !== 'fixtures' || d.material.opacity > .35)
    }
  }
}
