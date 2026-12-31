// Boats on the Pearl River (stop-line 6): cruise boats outlined in light at night, as the river's night cruises are,
// water buses, and sand barges. Driven by sim/boats.js; simulated, like the traffic.
import {
  AdditiveBlending, CanvasTexture, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, Quaternion, Vector3, Euler,
} from 'three'
import { CUT_GLSL, cutUniforms, shared } from '../materials/building.js'
import { BOAT_TYPES, BoatSim } from '../sim/boats.js'
import { Kit } from './kit.js'

const WHITE = [0.82, 0.84, 0.86]
const BLUE = [0.08, 0.2, 0.42]
const GLASS = [0.04, 0.06, 0.08]
const RUST = [0.24, 0.09, 0.06]
const SAND = [0.5, 0.4, 0.27]
const DARK = [0.05, 0.05, 0.06]
// Parts: 0 painted, 1 glass (dark by day), 2 cabin windows (lit at night), 3 light strips (their colour, at night).

function cruise () {
  const k = new Kit()
  k.profile([[-21, -0.8], [-21, 2.1], [18.5, 2.1], [21, 1.7], [17, -0.8]], 4.75, WHITE)
  k.box(-1.5, 1.45, 0, 37.5, 0.5, 9.6, BLUE)
  k.box(-1.5, 3.3, 0, 31, 2.6, 8.4, WHITE)
  k.box(-1.5, 3.25, 0, 30.4, 1.3, 8.5, GLASS, 2)
  k.box(-2, 5.85, 0, 24, 2.4, 7.6, WHITE)
  k.box(-2, 5.8, 0, 23.4, 1.2, 7.7, GLASS, 2)
  k.box(-2, 7.7, 0, 20, 0.14, 8.6, WHITE)
  for (const x of [-11.5, -2, 7.5]) for (const z of [-4.1, 4.1]) k.box(x, 7.35, z, 0.12, 0.6, 0.12, DARK)
  // Light strips along every deck edge.
  for (const [y, len, w, x] of [[2.15, 38, 9.62, -1.5], [4.62, 31, 8.45, -1.5], [7.08, 24, 7.65, -2], [7.8, 20, 8.65, -2]]) {
    k.box(x, y, w / 2, len, 0.1, 0.06, [1.0, 0.72, 0.28], 3)
    k.box(x, y, -w / 2, len, 0.1, 0.06, [1.0, 0.72, 0.28], 3)
  }
  return k.build()
}

function waterBus () {
  const k = new Kit()
  k.profile([[-13, -0.6], [-13, 1.8], [11, 1.8], [13, 1.4], [10.5, -0.6]], 3.5, WHITE)
  k.box(0, 1.2, 0, 24, 0.4, 7.1, BLUE)
  k.box(-0.5, 3.0, 0, 18, 2.4, 6.2, WHITE)
  k.box(-0.5, 3.0, 0, 17.4, 1.2, 6.3, GLASS, 2)
  k.box(5.5, 4.6, 0, 3.6, 0.9, 4.2, GLASS, 1)
  k.box(-0.5, 4.25, 3.15, 18, 0.08, 0.05, [0.35, 0.8, 1.0], 3)
  k.box(-0.5, 4.25, -3.15, 18, 0.08, 0.05, [0.35, 0.8, 1.0], 3)
  return k.build()
}

function barge () {
  const k = new Kit()
  k.profile([[-26, -1.2], [-26, 2.0], [24.5, 2.0], [26, 1.4], [23.5, -1.2]], 5.25, RUST)
  k.box(-2, 2.6, 0, 36, 1.2, 8.6, SAND)
  k.profile([[-18, 3.2], [-12, 4.3], [10, 4.3], [14, 3.2]], 3.6, SAND)
  k.box(-22.5, 4.2, 0, 5, 4.0, 6.6, WHITE)
  k.box(-22.5, 5.4, 0, 5.1, 0.9, 6.7, GLASS, 2)
  k.box(-23.5, 7.6, 0, 0.15, 2.8, 0.15, DARK)
  k.box(-23.5, 9.05, 0, 0.3, 0.3, 0.3, [1, 1, 1], 3)
  k.box(-22.5, 6.3, 3.4, 0.3, 0.3, 0.2, [0.1, 1, 0.2], 3)
  k.box(-22.5, 6.3, -3.4, 0.3, 0.3, 0.2, [1, 0.1, 0.05], 3)
  return k.build()
}

function boatMaterial () {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.1, envMapIntensity: 0.9 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; flat varying float vPart;
        ${CUT_GLSL}`)
      .replace('#include <project_vertex>', `vPart = aPart;
        if (cutAway((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz)) transformed = vec3(0.0);
        #include <project_vertex>`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        flat varying float vPart; uniform float uNight;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (vPart > 0.5 && vPart < 2.5) roughnessFactor = 0.08;`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        if (vPart > 1.5 && vPart < 2.5) totalEmissiveRadiance += vec3(1.0, 0.78, 0.5) * 0.7 * uNight;
        if (vPart > 2.5) totalEmissiveRadiance += vColor.rgb * 2.4 * uNight;`)
  }
  return m
}

// A pale V spreading behind the stern.
function wakeTexture () {
  const c = document.createElement('canvas')
  c.width = 64; c.height = 256
  const g = c.getContext('2d')
  for (let y = 0; y < 256; y++) {
    const t = y / 255                                   // 0 at the stern, 1 far behind
    const half = 6 + t * 26
    const a = (1 - t) ** 1.6 * 0.5
    const grad = g.createLinearGradient(32 - half, 0, 32 + half, 0)
    grad.addColorStop(0, 'rgba(255,255,255,0)')
    grad.addColorStop(0.18, `rgba(255,255,255,${a})`)
    grad.addColorStop(0.5, `rgba(255,255,255,${a * 0.25})`)
    grad.addColorStop(0.82, `rgba(255,255,255,${a})`)
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(32 - half, y, half * 2, 1)
  }
  return new CanvasTexture(c)
}

export class Boats {
  constructor (engine) {
    this.engine = engine
    this.group = new Group()
    this._m = new Matrix4(); this._q = new Quaternion(); this._e = new Euler(0, 0, 0, 'YXZ'); this._p = new Vector3(); this._s = new Vector3(1, 1, 1)
  }

  async load () {
    const river = await (await fetch('data/ground/river.json')).json()
    this.river = river               // also tells Walk Mode a click was on the water or a bridge (roam/landing.js)
    this.level = river.waterLevel
    this.sim = new BoatSim(river.line, { bridges: river.bridges ?? [] })
    const geos = [cruise(), waterBus(), barge()]
    const mat = boatMaterial()
    this.fleets = geos.map((g, type) => {
      const boats = this.sim.boats.filter(b => b.type === type)
      const mesh = new InstancedMesh(g, mat, Math.max(1, boats.length))
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.count = boats.length
      mesh.frustumCulled = false
      this.group.add(mesh)
      return { mesh, boats }
    })
    const wakeGeo = new PlaneGeometry(1, 1)
    wakeGeo.rotateX(-Math.PI / 2)
    wakeGeo.translate(0, 0, 0.5)                        // runs from the stern (z 0) back along local +z
    this.wake = new InstancedMesh(wakeGeo, new MeshBasicMaterial({ map: wakeTexture(), color: 0x9fb4bd, transparent: true, depthWrite: false, blending: AdditiveBlending }), this.sim.boats.length)
    this.wake.instanceMatrix.setUsage(DynamicDrawUsage)
    this.wake.frustumCulled = false
    this.group.add(this.wake)
    this.engine.scene.add(this.group)
    this.update(0, 0)
    return this
  }

  update (dt, t) {
    this.sim.step(dt)
    const { _m: m, _q: q, _e: e, _p: p, _s: s } = this
    let w = 0
    for (const { mesh, boats } of this.fleets) {
      boats.forEach((b, i) => {
        const roll = Math.sin(t * 0.9 + i * 1.7) * 0.012
        e.set(roll, -b.h, Math.sin(t * 0.6 + i) * 0.006)
        q.setFromEuler(e)
        p.set(b.x, this.level, b.z)
        s.set(1, 1, 1)
        mesh.setMatrixAt(i, m.compose(p, q, s))
        if (b.bridgeHold) return
        // The wake starts at the stern and runs back about one and a half boat lengths.
        const L = BOAT_TYPES[b.type].length
        e.set(0, -b.h - Math.PI / 2, 0)                // the plane's +z, turned to point astern
        q.setFromEuler(e)
        p.set(b.x - Math.cos(b.h) * L * 0.45, this.level + 0.05, b.z - Math.sin(b.h) * L * 0.45)
        s.set(BOAT_TYPES[b.type].beam * 1.3, 1, L * 1.2)
        this.wake.setMatrixAt(w++, m.compose(p, q, s))
      })
      mesh.instanceMatrix.needsUpdate = true
    }
    this.wake.count = w
    this.wake.instanceMatrix.needsUpdate = true
    // Foam shows by reflecting daylight; at night it would read as a beam of light, so it fades out.
    this.wake.material.color.setHex(0x9fb4bd).multiplyScalar(1 - 0.85 * shared.uNight.value)
  }
}
