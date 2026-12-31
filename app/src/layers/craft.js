// The Tour Craft (ADR-0020): a six-rotor eVTOL air taxi, built in code. About 7.2 m long with an 11.6 m wing.
// Local axes as the street kit's: +x forward, +y up, +z to the right. The origin is the craft's centre.
import {
  BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, SphereGeometry,
} from 'three'
import { Kit } from './kit.js'

const WHITE = [0.86, 0.88, 0.9]
const GREY = [0.32, 0.34, 0.37]
const ACCENT = [0.12, 0.62, 0.78]
const ROTOR_R = 1.15
const LIFT = 1.2                 // the mesh is modelled standing on its skids; this lifts the centre to the origin

// Fuselage stations: x, half-height, half-width, centre height. A teardrop, raised toward the tail.
const STATIONS = [
  [-3.6, 0.1, 0.08, 1.3], [-3.0, 0.3, 0.24, 1.22], [-2.0, 0.58, 0.47, 1.1], [-1.0, 0.8, 0.65, 1.03], [0, 0.9, 0.75, 1.0],
  [1.0, 0.93, 0.79, 1.0], [2.0, 0.86, 0.73, 0.99], [2.8, 0.68, 0.59, 0.97], [3.3, 0.43, 0.37, 0.95], [3.62, 0.0, 0.0, 0.92],
]

function fuselage () {
  const sides = 20
  const pos = []; const col = []; const idx = { body: [], glass: [] }
  for (const [x, ry, rz, cy] of STATIONS) {
    for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2
      const y = Math.cos(a); const z = Math.sin(a)
      pos.push(x, cy + y * ry, z * rz)
      // A band of the accent colour low along each side, as a livery stripe.
      col.push(...(y > -0.42 && y < -0.2 ? ACCENT : WHITE))
    }
  }
  for (let s = 0; s < STATIONS.length - 1; s++) {
    for (let i = 0; i < sides; i++) {
      const a = s * sides + i; const b = s * sides + (i + 1) % sides
      const c = a + sides; const d = b + sides
      // The canopy wraps the upper front; side windows run back along the cabin.
      const x = (STATIONS[s][0] + STATIONS[s + 1][0]) / 2
      const up = Math.cos((i + 0.5) / sides * Math.PI * 2)
      const glass = (x > 0.4 && x < 3.3 && up > 0.05) || (x > -1.4 && x <= 0.4 && up > 0.12 && up < 0.62)
      // Wound so the outside faces out (checked by the kit's outward test style: normal from computeVertexNormals).
      idx[glass ? 'glass' : 'body'].push(a, b, c, b, d, c)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3))
  g.setIndex([...idx.body, ...idx.glass])
  g.addGroup(0, idx.body.length, 0)
  g.addGroup(idx.body.length, idx.glass.length, 1)
  g.computeVertexNormals()
  return g
}

// Wing, pods, tail and skids: plain solids from the street kit.
function frame () {
  const k = new Kit()
  k.box(0.3, 1.95, 0, 1.4, 0.16, 11.6, WHITE)                          // high wing
  k.box(0.3, 1.78, 0, 1.2, 0.36, 0.9, WHITE)                           // pylon onto the cabin roof
  for (const z of [-5.0, -2.6, 2.6, 5.0]) k.box(0.3, 2.02, z, 2.6, 0.3, 0.3, GREY)
  k.box(-3.0, 1.45, 0, 0.8, 0.1, 4.2, WHITE)                           // tailplane
  for (const z of [-1.5, 1.5]) k.box(-3.0, 1.52, z, 1.5, 0.26, 0.26, GREY)
  k.profile([[-3.55, 1.35], [-3.4, 2.65], [-3.0, 2.65], [-2.4, 1.35]], 0.06, WHITE)   // fin
  for (const z of [-0.55, 0.55]) {
    k.box(0.2, 0.08, z, 3.2, 0.08, 0.1, GREY)                           // skids
    for (const x of [-0.8, 1.1]) k.box(x, 0.3, z * 0.8, 0.08, 0.44, 0.08, GREY)
  }
  for (const [x, z] of ROTORS) k.cylinder(x, z, 2.15, 2.32, 0.16, 0.12, 10, GREY)   // hubs
  return k.build()
}

const ROTORS = [[0.3, -5.0], [0.3, -2.6], [0.3, 2.6], [0.3, 5.0], [-3.0, -1.5], [-3.0, 1.5]]

// Two blades as a blur: dense at the leading edge, fading behind, as a filmed rotor looks.
function bladeTexture () {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')
  g.translate(128, 128)
  g.fillStyle = 'rgba(255,255,255,0.10)'
  g.beginPath(); g.arc(0, 0, 126, 0, Math.PI * 2); g.fill()
  for (const base of [0, Math.PI]) {
    for (let i = 0; i < 24; i++) {
      g.fillStyle = `rgba(255,255,255,${(0.5 * (1 - i / 24) ** 2).toFixed(3)})`
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 126, base - i * 0.035, base - (i + 1) * 0.035, true); g.fill()
    }
  }
  g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 3
  g.beginPath(); g.arc(0, 0, 124, 0, Math.PI * 2); g.stroke()
  return new CanvasTexture(c)
}

export class TourCraft {
  constructor (engine) {
    this.engine = engine
    this.group = new Group()
    this.group.rotation.order = 'YZX'
    this.group.visible = false
    const body = new Group()
    body.position.y = -LIFT
    this.group.add(body)

    const paint = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.15 })
    const glass = new MeshStandardMaterial({ color: 0x0b141c, roughness: 0.06, metalness: 0.9 })
    body.add(new Mesh(fuselage(), [paint, glass]))
    body.add(new Mesh(frame(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.2 })))

    const blur = new MeshBasicMaterial({ map: bladeTexture(), color: 0x30343a, transparent: true, depthWrite: false, side: DoubleSide })
    this.rotors = ROTORS.map(([x, z], i) => {
      const m = new Mesh(new CircleGeometry(ROTOR_R, 40), blur)
      m.rotation.order = 'YXZ'
      m.rotation.x = -Math.PI / 2
      m.position.set(x, 2.36, z)
      m.userData.dir = i % 2 ? 1 : -1                 // neighbours turn opposite ways, as on the real thing
      body.add(m)
      return m
    })

    // Navigation lights: red on the left wing tip, green on the right, a white strobe on the fin. Bright enough for bloom.
    const lamp = (rgb, x, y, z, r = 0.11) => {
      const m = new Mesh(new SphereGeometry(r, 10, 8), new MeshBasicMaterial({ color: new Color(...rgb) }))
      m.position.set(x, y, z)
      body.add(m)
      return m
    }
    lamp([9, 0.4, 0.3], 0.3, 1.95, -5.86)
    lamp([0.3, 9, 0.6], 0.3, 1.95, 5.86)
    this.strobe = lamp([12, 12, 12], -3.25, 2.7, 0, 0.13)
    this.beacon = lamp([10, 0.6, 0.2], 0, 0.05, 0, 0.1)

    for (const m of body.children) { m.castShadow = false; m.receiveShadow = false }
    engine.scene.add(this.group)
  }

  show (on) { this.group.visible = on }

  // pose: { x, y, z, heading, pitch, bank } from roam/aerial.js
  setPose (p) {
    this.group.position.set(p.x, p.y, p.z)
    this.group.rotation.set(p.bank, -p.heading, p.pitch)
  }

  update (dt, t) {
    if (!this.group.visible) return
    for (const r of this.rotors) r.rotation.y += r.userData.dir * dt * 9
    this.strobe.visible = (t % 1.2) < 0.08
    this.beacon.visible = (t % 1.0) > 0.5
  }
}
