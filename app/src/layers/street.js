// Street furniture and ground detail (ADR-0016): what makes a street read as a street once you're close to it.
// Instanced by cell, and only drawn near the camera. Placed by rule on real roads; see pipeline/11_street.py.
import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardMaterial, Sphere, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { CUT_GLSL, cutUniforms, shared } from '../materials/building.js'
import { CROP_GLSL, cropUniforms } from '../materials/crop.js'
import { hashGLSL } from '../materials/shared.glsl.js'
import { Kit } from './kit.js'
import { nearestEye } from '../engine/eyes.js'

const CELL = 300
const STEEL = [0.26, 0.27, 0.29]
const DARK = [0.05, 0.05, 0.055]
const GLOW = 1                     // part number of anything lit at night

// A shared bike, parked. Local x along the frame. Each wheel is a tyre on a rim, open between its spokes (ADR-0031); aExtra says
// which wheel a vertex belongs to, 1 the rear and 2 the front, so a test can measure it.
export function bikeGeometry () {
  const k = new Kit()
  const yellow = [0.75, 0.55, 0.05]
  const metal = [0.5, 0.51, 0.53]
  const Y = 0.32
  ;[-0.46, 0.46].forEach((x, i) => {
    const wheel = i + 1
    k.ring(x, Y, 0.31, 0.272, 0.016, 16, DARK, 0, wheel, { inner: false })
    k.ring(x, Y, 0.272, 0.252, 0.011, 16, metal, 0, wheel, { outer: false })
    k.tube([x, Y, -0.028], [x, Y, 0.028], 0.022, 6, metal, 0, wheel, { caps: false })
    for (let s = 0; s < 6; s++) {
      const a = s / 6 * Math.PI * 2
      k.tube([x + Math.cos(a) * 0.018, Y + Math.sin(a) * 0.018, 0], [x + Math.cos(a) * 0.256, Y + Math.sin(a) * 0.256, 0], 0.0035, 3, metal, 0, wheel, { caps: false })
    }
  })
  k.tube([-0.475, 0.58, 0], [0.475, 0.58, 0], 0.024, 8, yellow)        // top tube
  k.tube([-0.46, Y, 0], [-0.2, 0.58, 0], 0.016, 6, yellow, 0, 0, { caps: false })   // rear stay and fork: open wheels would otherwise hang off nothing
  k.tube([0.46, Y, 0], [0.42, 0.58, 0], 0.018, 6, yellow, 0, 0, { caps: false })
  k.tube([-0.2, 0.57, 0], [-0.2, 0.91, 0], 0.022, 8, yellow, 0, 0, { caps: false }) // seat post, its top under the saddle
  k.box(-0.2, 0.93, 0, 0.26, 0.05, 0.1, DARK)                           // saddle
  k.tube([0.42, 0.57, 0], [0.42, 1.07, 0], 0.022, 8, yellow, 0, 0, { caps: false }) // stem, its top in the handlebar
  k.tube([0.42, 1.06, -0.25], [0.42, 1.06, 0.25], 0.02, 8, DARK)       // handlebar
  return k.build()
}

const MODELS = {
  // Double-armed street lamp, arm reaching out over the road (local +z is the road side).
  lamp () {
    const k = new Kit()
    k.cylinder(0, 0, 0, 9.4, 0.1, 0.06, 6, STEEL)
    k.box(0, 9.4, 1.0, 0.07, 0.07, 2.1, STEEL)
    k.box(0, 9.3, 2.1, 0.22, 0.1, 0.62, DARK)
    k.box(0, 9.24, 2.1, 0.16, 0.02, 0.5, [1, 0.9, 0.7], GLOW)
    return k.build()
  },
  // Twelve metres of clipped hedge. Long side along local x.
  hedge () {
    const k = new Kit()
    k.box(0, 0.5, 0, 12, 0.72, 0.72, [0.055, 0.13, 0.04])
    k.box(0, 0.92, 0, 11.8, 0.14, 0.58, [0.09, 0.19, 0.055])
    k.box(0, 0.1, 0, 12.1, 0.2, 0.84, [0.34, 0.33, 0.3])
    return k.build()
  },
  bin () {
    const k = new Kit()
    k.cylinder(0, 0, 0, 0.82, 0.22, 0.25, 7, [0.12, 0.26, 0.2])
    k.cylinder(0, 0, 0.82, 0.92, 0.27, 0.25, 7, [0.2, 0.21, 0.22])
    return k.build()
  },
  bench () {
    const k = new Kit()
    k.box(0, 0.44, 0, 1.8, 0.05, 0.42, [0.34, 0.2, 0.1])
    k.box(0, 0.78, -0.2, 1.8, 0.36, 0.04, [0.34, 0.2, 0.1])
    for (const x of [-0.75, 0.75]) k.box(x, 0.22, 0, 0.06, 0.44, 0.4, DARK)
    return k.build()
  },
  // Canopy shelter with a seat, an ad panel lit at night, and a stop pole.
  busstop () {
    const k = new Kit()
    k.box(0, 2.68, 0, 7.2, 0.1, 1.9, [0.72, 0.74, 0.76])
    for (const x of [-3.3, 3.3]) k.box(x, 1.32, -0.75, 0.1, 2.64, 0.1, STEEL)
    k.box(0, 1.5, -0.86, 6.4, 1.6, 0.03, [0.06, 0.08, 0.1])
    k.box(-3.2, 1.45, 0, 0.12, 2.1, 1.3, [0.92, 0.94, 0.95], GLOW)
    k.box(0, 0.46, -0.55, 3.4, 0.07, 0.42, [0.5, 0.52, 0.54])
    k.cylinder(4.3, 0.55, 0, 3.2, 0.05, 0.05, 6, STEEL)
    k.box(4.3, 2.9, 0.55, 0.5, 0.62, 0.05, [0.12, 0.34, 0.65])
    return k.build()
  },
  bike: bikeGeometry,
  // A subway entrance: glass canopy over steps, with the line's sign on a lit box.
  subway () {
    const k = new Kit()
    for (const z of [-2.2, -1.1, 1.1]) k.box(0, 0.5, z, 7.4, 1.0, 0.2, [0.6, 0.6, 0.58])
    k.box(0, 3.2, 0, 7.6, 0.14, 4.6, [0.32, 0.36, 0.4])
    k.box(-3.6, 1.65, 0, 0.1, 3.1, 4.4, [0.1, 0.16, 0.2])
    k.box(3.6, 1.65, -1.9, 0.1, 3.1, 0.2, STEEL)
    k.box(3.6, 1.65, 1.9, 0.1, 3.1, 0.2, STEEL)
    k.box(3.85, 2.7, 0, 0.5, 1.0, 1.1, [0.85, 0.15, 0.1], GLOW)
    k.box(0, 0.02, 0, 7, 0.04, 4.0, [0.05, 0.05, 0.06])
    return k.build()
  },
  // A parked car, in one of a few colours. iPose.w of the instance's scale picks the colour in the shader.
  parked () {
    const k = new Kit()
    k.quad([-2.25, 0.035, 0.88], [2.25, 0.035, 0.88], [2.25, 0.035, -0.88], [-2.25, 0.035, -0.88], [0, 1, 0], [0, 0, 0], 2)
    k.profile([[-2.25, 0.32], [-2.25, 0.82], [-1.85, 0.94], [1.15, 0.86], [2.25, 0.68], [2.25, 0.32]], 0.88, [1, 1, 1], 3)
    k.profile([[-1.72, 0.9], [-1.05, 1.42], [0.2, 1.44], [1.1, 0.88]], 0.76, [0.03, 0.045, 0.06])
    for (const x of [-1.4, 1.4]) for (const z of [-0.82, 0.82]) k.box(x, 0.33, z, 0.66, 0.66, 0.24, DARK)
    return k.build()
  },
  // A manhole cover, on the road.
  cover () {
    const k = new Kit()
    k.disc(0, 0, 0, 0.42, 10, [0.09, 0.085, 0.08])
    return k.build()
  },
}

// How far away each kind is drawn, in metres. The little things aren't missed from further off.
const RANGE = { lamp: 1500, hedge: 800, bin: 300, bench: 300, busstop: 700, bike: 320, subway: 800, parked: 800, cover: 240 }
const SMALL = new Set(['bin', 'bench', 'bike', 'cover'])
const hasShadowQuad = new Set(['parked'])

function material () {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.1, envMapIntensity: 0.6 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 iPos; attribute float iScale; attribute float aPart;
        flat varying float vPart; flat varying float vPick;
        ${CUT_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float c0 = cos(iPos.w), s0 = sin(iPos.w); objectNormal = vec3(objectNormal.x * c0 - objectNormal.z * s0, objectNormal.y, objectNormal.x * s0 + objectNormal.z * c0); }`)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        vPart = aPart; vPick = iScale;
        float c = cos(iPos.w), s = sin(iPos.w);
        transformed = vec3(iPos.x + transformed.x * c - transformed.z * s, iPos.y + transformed.y, iPos.z + transformed.x * s + transformed.z * c);
        if (cutAway(iPos.xyz)) transformed = vec3(0.0);`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        uniform float uNight; flat varying float vPart; flat varying float vPick;
        vec3 paint (float k) {
          k = fract(k) * 5.0;
          if (k < 1.0) return vec3(0.72, 0.73, 0.74);
          if (k < 2.0) return vec3(0.03, 0.035, 0.04);
          if (k < 3.0) return vec3(0.3, 0.32, 0.35);
          if (k < 4.0) return vec3(0.85, 0.85, 0.84);
          return vec3(0.1, 0.17, 0.3);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vPart > 2.5) diffuseColor.rgb = paint(vPick);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vPart > 0.5 && vPart < 1.5) totalEmissiveRadiance += diffuseColor.rgb * uNight * 3.2;`)
      .replace('#include <opaque_fragment>', `if (vPart > 1.5 && vPart < 2.5) outgoingLight = vec3(0.0);
        #include <opaque_fragment>`)
  }
  return m
}

// Kerbs and tactile paving, stopped at the edge of the District like the roads are.
function linesMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.4, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms, cropUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _part; flat varying float vPart; varying vec3 vLineW; varying vec3 vLineN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = _part; vLineW = (modelMatrix * vec4(position, 1.0)).xyz; vLineN = normalize(mat3(modelMatrix) * objectNormal);')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nflat varying float vPart; varying vec3 vLineW; varying vec3 vLineN;\n${hashGLSL}\n${CUT_GLSL}\n${CROP_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        if (cutGround(vLineW) || cropInside(vLineW) < 0.0) discard;
        if (vPart < 0.5) {
          // Granite kerb: lighter than the paving and far lighter than the road, so the edge reads at eye height, flecked, and
          // in stones a metre long on the faces (along the kerb, worked out from the face's own normal). Joints ease out once
          // they're under a pixel.
          vec3 n = normalize(vLineN);
          float face = 1.0 - step(0.5, abs(n.y));
          vec2 t = normalize(vec2(-n.z, n.x) + vec2(1e-5));
          float s = dot(vLineW.xz, t);
          float fs = max(fwidth(s), 1e-4);
          float joint = face * (1.0 - smoothstep(0.01, 0.01 + fs, abs(fract(s + 0.5) - 0.5))) * (1.0 - smoothstep(0.04, 0.2, fs));
          float fleck = vnoise(vLineW.xz * 11.0 + vLineW.y * 7.0);
          diffuseColor.rgb = vec3(0.6, 0.6, 0.57) * (0.86 + 0.22 * fleck) * mix(1.0, 0.88, face) * (1.0 - 0.5 * joint);
        } else {
          diffuseColor.rgb = vec3(0.62, 0.46, 0.08);
        }
      `)
  }
  return m
}

export class Street {
  constructor (engine, profile) {
    this.engine = engine
    this.profile = profile
    this.group = new Group()
    this.cells = []
    this.counts = {}
  }

  async load () {
    const [meta, bin, lines] = await Promise.all([
      fetch('data/street/items.json').then(r => r.json()),
      fetch('data/street/items.bin').then(r => r.arrayBuffer()),
      new GLTFLoader().loadAsync('data/ground/street_lines.glb'),
    ])
    this.lines = lines.scene.children[0]
    this.lines.removeFromParent()
    this.lines.material = linesMaterial()
    this.lines.matrixAutoUpdate = false
    this.lines.updateMatrix()
    this.lines.frustumCulled = false
    this.lines.receiveShadow = true
    this.group.add(this.lines)

    const data = new Float32Array(bin)
    const { stride, ranges } = meta
    const mat = material()
    for (const [kind, [start, n]] of Object.entries(ranges)) {
      this.counts[kind] = n
      if (!n || (SMALL.has(kind) && !this.profile.smallFurniture)) continue
      const geo = MODELS[kind]()
      const bins = new Map()
      for (let i = start; i < start + n; i++) {
        const key = `${Math.floor(data[i * stride] / CELL)},${Math.floor(data[i * stride + 2] / CELL)}`
        if (!bins.has(key)) bins.set(key, [])
        bins.get(key).push(i)
      }
      const range = RANGE[kind] * this.profile.streetRange
      for (const ids of bins.values()) {
        const pos = new Float32Array(ids.length * 4)
        const scale = new Float32Array(ids.length)
        let cx = 0; let cy = 0; let cz = 0
        ids.forEach((id, j) => {
          const k = id * stride
          const road = this.engine.roadSurface?.at(data[k], data[k + 2], data[k + 1] + 0.6)
          pos[j * 4] = data[k]; pos[j * 4 + 1] = Math.max(data[k + 1], road ?? -Infinity); pos[j * 4 + 2] = data[k + 2]; pos[j * 4 + 3] = data[k + 3]
          scale[j] = data[k + 4]
          cx += data[k]; cy += data[k + 1]; cz += data[k + 2]
        })
        const center = new Vector3(cx / ids.length, cy / ids.length, cz / ids.length)
        const g = new InstancedBufferGeometry()
        g.index = geo.index
        for (const a of Object.keys(geo.attributes)) g.setAttribute(a, geo.attributes[a])
        g.setAttribute('iPos', new InstancedBufferAttribute(pos, 4))
        g.setAttribute('iScale', new InstancedBufferAttribute(scale, 1))
        g.instanceCount = ids.length
        g.boundingSphere = new Sphere(center, CELL)
        const mesh = new Mesh(g, mat)
        mesh.visible = false
        mesh.matrixAutoUpdate = false
        mesh.receiveShadow = !hasShadowQuad.has(kind)
        this.group.add(mesh)
        this.cells.push({ mesh, center, range, kind })
      }
    }
    this.engine.scene.add(this.group)
    return this
  }

  // eyes: the camera and any Street Camera lens drawing this frame (engine/eyes.js).
  update (eyes) {
    for (const c of this.cells) c.mesh.visible = nearestEye(c.center.x, c.center.y, c.center.z, eyes) < c.range + CELL
  }
}
