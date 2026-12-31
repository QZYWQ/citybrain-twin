// The living street: vehicles, pedestrians and signals, drawn from sim/traffic-sim.js. Simulated, and no traffic data is implied.
import {
  DataTexture, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  NearestFilter, RGBAFormat, RingGeometry, UnsignedByteType,
} from 'three'
import { CUT_GLSL, cutUniforms, shared } from '../materials/building.js'
import { GATHER_MIN, KIND_LENGTH, KIND_WIDTH, TrafficSim } from '../sim/traffic-sim.js'
import { carNearNow, frontAt, loadGltfVehicle, roofOf, withParts } from './gltf-vehicle.js'
import { Kit } from './kit.js'
import { bakedNow, loadVatPerson, VatCycle } from './vat-person.js'
import { nearestEye } from '../engine/eyes.js'

const BODY = [1, 1, 1]            // vehicle bodies take their colour per instance
const GLASS = [0.03, 0.045, 0.06]
const DARK = [0.025, 0.025, 0.028]
const LIGHT = [1, 1, 1]
const PAINT = ['#d9dadb', '#ececea', '#2a2c30', '#8d9299', '#74201c', '#27415f', '#b9b4a4', '#17191c', '#eeeeea', '#4a4f55', '#c4c6c8']
const BUS = ['#2c8c5e', '#e4e6e4', '#2a7fb5']
const TAXI = ['#1f8f8a', '#2a9d8f', '#e0c341']
const PLATE = [0.04, 0.13, 0.45]
const TRIM = [0.06, 0.06, 0.065]
const TRUCK = ['#e7e6df', '#3f6f9a', '#b7bcc0']

const hex = s => [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255].map(c => c ** 2.2)

function wheels (k, xs, half, r = 0.33) {
  const hex = Array.from({ length: 6 }, (_, i) => [Math.cos(-i * Math.PI / 3) * r, Math.sin(-i * Math.PI / 3) * r])
  for (const x of xs) {
    for (const z of [-half, half]) k.profile(hex.map(([u, v]) => [x + u, r + v]), 0.12, DARK, 4, 0, { zc: z })
  }
}

// Parts: 0 body, 1 glass, 2 headlight, 3 tail light, 4 unlit dark, 5 shadow on the road.
function shadow (k, length, width) {
  k.quad([-length / 2, 0.035, width / 2], [length / 2, 0.035, width / 2], [length / 2, 0.035, -width / 2], [-length / 2, 0.035, -width / 2], [0, 1, 0], [0, 0, 0], 5)
}
function lights (k, front, back, y, half) {
  for (const z of [-half, half]) {
    k.box(front, y, z, 0.03, 0.1, 0.26, LIGHT, 2)
    k.box(back, y + 0.05, z, 0.03, 0.12, 0.3, LIGHT, 3)
  }
}

// What reads at street level: bumpers, number plates, door mirrors. Plates are blue, as most Chinese plates are.
function details (k, front, back, half, y, mirrorX, mirrorY) {
  k.box(front - 0.04, y - 0.18, 0, 0.12, 0.2, half * 2 - 0.08, TRIM, 4)
  k.box(back + 0.04, y - 0.18, 0, 0.12, 0.2, half * 2 - 0.08, TRIM, 4)
  k.box(front + 0.03, y - 0.2, 0, 0.02, 0.14, 0.44, PLATE, 4)
  k.box(back - 0.03, y - 0.1, 0, 0.02, 0.14, 0.44, PLATE, 4)
  if (mirrorX != null) for (const z of [-half - 0.08, half + 0.08]) k.box(mirrorX, mirrorY, z, 0.12, 0.12, 0.16, BODY)
}

function sedan ({ taxi = false } = {}) {
  const k = new Kit()
  shadow(k, 4.5, 1.76)
  k.profile([[-2.25, 0.32], [-2.25, 0.82], [-1.85, 0.94], [1.15, 0.86], [2.25, 0.68], [2.25, 0.32]], 0.88, BODY)
  k.profile([[-1.72, 0.9], [-1.05, 1.42], [0.2, 1.44], [1.1, 0.88]], 0.76, GLASS, 1)
  k.box(-0.42, 1.455, 0, 1.2, 0.03, 1.36, BODY)
  wheels(k, [-1.4, 1.4], 0.77)
  lights(k, 2.26, -2.26, 0.62, 0.62)
  details(k, 2.25, -2.25, 0.88, 0.62, 1.0, 0.98)
  // A taxi: the roof sign, lit at night like a headlight, and a pale band along the sides.
  if (taxi) {
    k.box(-0.35, 1.56, 0, 0.36, 0.2, 0.9, [1, 0.86, 0.3], 2)
    for (const z of [-0.885, 0.885]) k.box(-0.1, 0.72, z, 3.6, 0.12, 0.02, [0.92, 0.92, 0.9])
  }
  return k.build()
}

// A taxi's roof sign, lit at night like a headlight, sitting on a roof of this height and middle (the glTF sedan's).
function taxiSign ({ top, x }) {
  const k = new Kit()
  k.box(x, top + 0.1, 0, 0.36, 0.2, 0.9, [1, 0.86, 0.3], 2)
  return k.build()
}

function suv () {
  const k = new Kit()
  shadow(k, 4.7, 1.86)
  k.profile([[-2.35, 0.38], [-2.35, 1.0], [-2.2, 1.08], [1.35, 1.02], [2.35, 0.84], [2.35, 0.38]], 0.93, BODY)
  k.profile([[-2.15, 1.05], [-1.95, 1.68], [0.35, 1.72], [1.3, 1.04]], 0.82, GLASS, 1)
  k.box(-0.8, 1.735, 0, 2.3, 0.04, 1.52, BODY)
  wheels(k, [-1.5, 1.5], 0.82, 0.38)
  lights(k, 2.36, -2.36, 0.74, 0.68)
  details(k, 2.35, -2.35, 0.93, 0.74, 1.15, 1.12)
  for (const z of [-0.62, 0.62]) k.box(-0.8, 1.79, z, 2.0, 0.06, 0.06, TRIM, 4)     // roof rails
  return k.build()
}

// A glTF bus's route board: the Far Vehicle's 0.3 m of height, 1.6 m width and colour, lit like a headlight. It lies on the bus's
// own sloping brow, a finger's width proud of it, between the top of the windscreen and the roof, in two plates because the brow
// has a crease at 2.885 m.
const BOARD = { heights: [2.66, 2.885, 2.96], half: 0.8, proud: 0.012 }
export function busBoard (g) {
  const k = new Kit()
  const { heights: h, half, proud } = BOARD
  for (let i = 0; i + 1 < h.length; i++) {
    const x0 = frontAt(g, h[i]) + proud; const x1 = frontAt(g, h[i + 1]) + proud
    const dx = x1 - x0; const dy = h[i + 1] - h[i]; const len = Math.hypot(dx, dy)
    k.quad([x0, h[i], half], [x0, h[i], -half], [x1, h[i + 1], -half], [x1, h[i + 1], half], [dy / len, -dx / len, 0], [0.9, 0.55, 0.1], 2)
  }
  return k.build()
}

export function farBus () {
  const k = new Kit()
  shadow(k, 11.5, 2.5)
  k.box(0, 0.75, 0, 11.5, 1.0, 2.5, BODY)
  k.box(0, 1.75, 0, 11.3, 1.0, 2.46, GLASS, 1)
  k.box(0, 2.65, 0, 11.5, 0.8, 2.5, BODY)
  wheels(k, [-3.6, 3.6], 1.14, 0.5)
  lights(k, 5.76, -5.76, 0.8, 1.0)
  details(k, 5.75, -5.75, 1.25, 0.75)
  k.box(5.77, 2.85, 0, 0.04, 0.3, 1.6, [0.9, 0.55, 0.1], 2)                       // route display, lit
  return k.build()
}

export function farTruck () {
  const k = new Kit()
  shadow(k, 8.4, 2.4)
  k.box(-1.25, 1.95, 0, 5.9, 2.4, 2.4, BODY)
  k.box(3.05, 1.15, 0, 2.2, 1.3, 2.3, BODY)
  k.box(3.2, 2.15, 0, 1.7, 0.75, 2.2, GLASS, 1)
  k.box(0, 0.65, 0, 8.3, 0.2, 2.2, DARK, 4)
  wheels(k, [-3.0, -1.9, 3.1], 1.08, 0.46)
  lights(k, 4.2, -4.25, 0.72, 0.95)
  details(k, 4.15, -4.2, 1.15, 0.72, 3.9, 1.9)
  return k.build()
}

function vehicleMaterial () {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.5, envMapIntensity: 1.15 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 iPose; attribute vec4 iTint; attribute float aPart;
        flat varying float vPart; flat varying float vBrake; varying float vDist; flat varying vec3 vTint;
        ${CUT_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float c0 = cos(iPose.w), s0 = sin(iPose.w); objectNormal = vec3(objectNormal.x * c0 - objectNormal.z * s0, objectNormal.y, objectNormal.x * s0 + objectNormal.z * c0); }`)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        vPart = aPart; vTint = iTint.rgb; vBrake = iTint.a;
        float d = distance(cameraPosition, iPose.xyz);
        vDist = d;
        // Lights stay visible from altitude: vehicles grow with distance past a limit, like a telephoto streak.
        vec3 lp = transformed * (1.0 + smoothstep(500.0, 3000.0, d) * 2.2);
        float c = cos(iPose.w), s = sin(iPose.w);
        transformed = vec3(iPose.x + lp.x * c - lp.z * s, iPose.y + lp.y, iPose.z + lp.x * s + lp.z * c);
        if (cutAway(iPose.xyz)) transformed = vec3(0.0);`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        flat varying float vPart; flat varying float vBrake; varying float vDist; flat varying vec3 vTint; uniform float uNight;`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        if (vPart < 0.5) diffuseColor.rgb = vTint;
        else if (vPart > 1.5 && vPart < 3.5) diffuseColor.rgb = vPart < 2.5 ? vec3(0.8, 0.8, 0.75) * vColor.rgb : vec3(0.3, 0.02, 0.02);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (vPart > 3.5) roughnessFactor = 0.9;
        else if (vPart > 0.5 && vPart < 1.5) roughnessFactor = 0.08;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        if (vPart > 3.5) metalnessFactor = 0.0;`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        if (vPart > 1.5 && vPart < 3.5) {
          float far = 1.0 + smoothstep(600.0, 3000.0, vDist) * 3.0;
          // Headlights are white in their vertex colour; a taxi's roof sign and a bus's route board carry their own.
          if (vPart < 2.5) totalEmissiveRadiance += vec3(1.0, 0.92, 0.74) * vColor.rgb * 9.0 * uNight * far;
          else totalEmissiveRadiance += vec3(1.0, 0.08, 0.04) * (uNight * 2.5 + vBrake * (1.2 + 6.0 * uNight)) * far;
        }`)
      // The shadow patch takes no light at all.
      .replace('#include <opaque_fragment>', `if (vPart > 4.5) outgoingLight = vec3(0.0);
        #include <opaque_fragment>`)
  }
  return m
}

function instanced (geo, count, material) {
  const g = new InstancedBufferGeometry()
  g.index = geo.index
  for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k])
  const pose = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
  const tint = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
  g.setAttribute('iPose', pose)
  g.setAttribute('iTint', tint)
  g.instanceCount = count
  const mesh = new Mesh(g, material)
  mesh.frustumCulled = false
  return { mesh, pose, tint }
}

// ---- People

// Parts: 0 skin, 1 upper body, 2 legs, 3 hair, 5 shadow. aExtra: 1 left leg, 2 right leg, 3 left arm, 4 right arm.
// Rounded from tapered cylinders, so a passer-by a few metres off reads as a person rather than a stack of boxes.
function person () {
  const k = new Kit()
  const W = [1, 1, 1]
  k.disc(0, 0.03, 0, 0.34, 8, [0, 0, 0], 5)
  for (const [z, limb] of [[-0.1, 1], [0.1, 2]]) {
    k.cylinder(0, z, 0.08, 0.88, 0.062, 0.088, 7, W, 2, limb)
    k.box(0.04, 0.045, z, 0.25, 0.09, 0.11, [0.05, 0.05, 0.05], 3, limb)
  }
  k.cylinder(0, 0, 0.84, 1.0, 0.15, 0.15, 9, W, 2)              // hips, in the trousers' colour
  k.cylinder(0, 0, 1.0, 1.42, 0.15, 0.19, 9, W, 1)              // torso, broader at the shoulders
  for (const [z, limb] of [[-0.235, 3], [0.235, 4]]) {
    k.cylinder(0, z, 0.86, 1.4, 0.038, 0.05, 6, W, 1, limb)
    k.cylinder(0, z, 0.78, 0.86, 0.035, 0.04, 6, W, 0, limb)     // hand
  }
  k.cylinder(0, 0, 1.42, 1.5, 0.05, 0.05, 6, W, 0)              // neck
  k.cylinder(0, 0, 1.5, 1.7, 0.095, 0.1, 9, W, 0)               // head
  k.cylinder(-0.01, 0, 1.64, 1.75, 0.106, 0.085, 9, W, 3)       // hair
  return k.build()
}

function personMaterial () {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, envMapIntensity: 0.6 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 iPose; attribute vec4 iTint; attribute float aPart; attribute float aExtra;
        uniform float uTime;
        flat varying float vPart; flat varying vec2 vLook;
        ${CUT_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float c0 = cos(iPose.w), s0 = sin(iPose.w); objectNormal = vec3(objectNormal.x * c0 - objectNormal.z * s0, objectNormal.y, objectNormal.x * s0 + objectNormal.z * c0); }`)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        vPart = aPart; vLook = iTint.rg;
        // iTint: shirt, trousers, stride phase, moving. Limbs swing in opposition, about the hip and the shoulder.
        vec3 lp = transformed;
        if (aExtra > 0.5) {
          float pivot = aExtra < 2.5 ? 0.86 : 1.4;
          float dir = (aExtra == 1.0 || aExtra == 4.0) ? 1.0 : -1.0;
          float a = sin(uTime * 7.2 + iTint.b) * 0.55 * iTint.a * dir * (aExtra < 2.5 ? 1.0 : 0.7);
          float py = lp.y - pivot;
          lp = vec3(lp.x * cos(a) - py * sin(a), pivot + lp.x * sin(a) + py * cos(a), lp.z);
        }
        float d = distance(cameraPosition, iPose.xyz);
        // People differ in height, from about 1.55 to 1.9 m, keyed off their look so each keeps theirs.
        lp *= (0.9 + 0.2 * fract(iTint.r * 23.17)) * (1.0 + smoothstep(120.0, 450.0, d) * 1.1);
        float c = cos(iPose.w), s = sin(iPose.w);
        transformed = vec3(iPose.x + lp.x * c - lp.z * s, iPose.y + lp.y, iPose.z + lp.x * s + lp.z * c);
        if (cutAway(iPose.xyz)) transformed = vec3(0.0);`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        flat varying float vPart; flat varying vec2 vLook;
        vec3 shirt (float k) {
          k = fract(k) * 7.0;
          if (k < 1.0) return vec3(0.78, 0.78, 0.76);
          if (k < 2.0) return vec3(0.09, 0.1, 0.13);
          if (k < 3.0) return vec3(0.1, 0.2, 0.4);
          if (k < 4.0) return vec3(0.55, 0.1, 0.09);
          if (k < 5.0) return vec3(0.65, 0.55, 0.3);
          if (k < 6.0) return vec3(0.14, 0.32, 0.26);
          return vec3(0.42, 0.42, 0.45);
        }`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        if (vPart < 0.5) diffuseColor.rgb = vec3(0.62, 0.44, 0.32);
        else if (vPart < 1.5) diffuseColor.rgb = shirt(vLook.x);
        else if (vPart < 2.5) diffuseColor.rgb = fract(vLook.y * 3.0) < 0.6 ? vec3(0.06, 0.07, 0.1) : vec3(0.28, 0.25, 0.2);
        else if (vPart < 3.5) diffuseColor.rgb = vec3(0.02, 0.018, 0.016);`)
      .replace('#include <opaque_fragment>', `if (vPart > 4.5) outgoingLight = vec3(0.0);
        #include <opaque_fragment>`)
  }
  return m
}

// ---- Signals

const POLE = [0.2, 0.21, 0.22]
const HEAD = [0.03, 0.03, 0.035]

// aPart: 0 metal, 6 lamp. aExtra on a lamp: which head it belongs to; its colour's red channel says which lamp it is.
function signalGeometry (heads, crossings = []) {
  const k = new Kit()
  heads.forEach((h, i) => {
    // Facing the traffic that arrives, with local +z toward the kerb it stands on. h is measured in map coordinates, so travel
    // in the scene is (cos h, -sin h), and that's the local +x of this frame.
    k.setFrame(h.x, h.y, h.z, -h.h)
    const reach = Math.min(h.arm, 12)
    k.cylinder(0, 0, 0, 6.3, 0.11, 0.08, 6, POLE, 0, i)
    k.box(0, 6.05, -reach / 2, 0.09, 0.09, reach, POLE, 0, i)
    for (const at of [-reach, -reach * 0.5]) {
      k.box(0, 5.55, at, 0.26, 1.02, 0.34, HEAD, 0, i)
      k.box(-0.14, 5.55, at, 0.02, 1.12, 0.48, HEAD, 0, i)
      for (const [lamp, y] of [[0, 5.88], [1, 5.55], [2, 5.22]]) {
        // Faces back along the road, at whoever is coming.
        k.quad([-0.135, y - 0.12, at + 0.12], [-0.135, y + 0.12, at + 0.12], [-0.135, y + 0.12, at - 0.12], [-0.135, y - 0.12, at - 0.12], [-1, 0, 0], [lamp, 0, 0], 6, i)
      }
    }
    // A small repeater low on the pole, as Chinese junctions have.
    k.box(0.02, 3.1, 0, 0.2, 0.62, 0.22, HEAD, 0, i)
    for (const [lamp, y] of [[0, 3.3], [1, 3.1], [2, 2.9]]) {
      k.quad([-0.085, y - 0.07, 0.07], [-0.085, y + 0.07, 0.07], [-0.085, y + 0.07, -0.07], [-0.085, y - 0.07, -0.07], [-1, 0, 0], [lamp, 0, 0], 6, i)
    }
  })
  // Walk signals: a pole at each end of a zebra, its head facing the far kerb where people wait, a red figure standing over
  // a green one walking. Both ends of a zebra share one lamp, after the vehicle heads in the lamp texture.
  crossings.forEach((c, i) => {
    const lamp = heads.length + i
    for (const [A, B] of [[c.a, c.b], [c.b, c.a]]) {
      const dx = B[0] - A[0]; const dz = B[2] - A[2]; const L = Math.hypot(dx, dz) || 1
      // Beside the zebra, not in it: a step along the kerb.
      k.setFrame(A[0] - dz / L * 1.6, A[1] - 0.2, A[2] + dx / L * 1.6, Math.atan2(-dz, -dx))
      k.cylinder(0, 0, 0, 2.95, 0.06, 0.05, 6, POLE, 0, lamp)
      k.box(-0.12, 2.45, 0, 0.18, 0.8, 0.36, HEAD, 0, lamp)
      walkFigure(k, 2.64, 0, false, lamp)
      walkFigure(k, 2.26, 2, true, lamp)
    }
  })
  return k.build()
}

// A pictogram on a walk signal's face, built of small lit squares: standing (red) or striding (green).
function walkFigure (k, y, lamp, striding, extra) {
  const x = -0.215
  const sq = (cy, cz, h, w) => k.quad([x, cy - h / 2, cz + w / 2], [x, cy + h / 2, cz + w / 2], [x, cy + h / 2, cz - w / 2], [x, cy - h / 2, cz - w / 2], [-1, 0, 0], [lamp, 0, 0], 6, extra)
  sq(y + 0.115, 0, 0.06, 0.06)                     // head
  sq(y + 0.03, 0, 0.1, striding ? 0.06 : 0.08)      // body
  if (striding) {
    sq(y - 0.075, 0.035, 0.1, 0.035); sq(y - 0.075, -0.035, 0.1, 0.035)
    sq(y + 0.05, 0.06, 0.035, 0.05); sq(y + 0.03, -0.06, 0.035, 0.05)
  } else {
    sq(y - 0.075, 0, 0.1, 0.06)
    sq(y + 0.03, 0.055, 0.09, 0.025); sq(y + 0.03, -0.055, 0.09, 0.025)
  }
}

function signalMaterial (stateTex) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.4, envMapIntensity: 0.6 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms, { uLampState: { value: stateTex } })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; attribute float aExtra;
        uniform sampler2D uLampState;
        flat varying float vLamp; flat varying float vOn;
        ${CUT_GLSL}`)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        vLamp = aPart > 5.5 ? color.r : -1.0;
        float st = texelFetch(uLampState, ivec2(int(aExtra + 0.5) % 1024, int(aExtra + 0.5) / 1024), 0).r * 255.0;
        // Lamps count from the top: red 0, yellow 1, green 2. States: red 0, yellow 1, green 2.
        vOn = abs(st - color.r) < 0.5 ? 1.0 : 0.0;
        if (cutAway((modelMatrix * vec4(position, 1.0)).xyz)) transformed = vec3(0.0);`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight; flat varying float vLamp; flat varying float vOn;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vLamp > -0.5) diffuseColor.rgb = vec3(0.02);`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        if (vLamp > -0.5 && vOn > 0.5) {
          vec3 lamp = vLamp < 0.5 ? vec3(1.0, 0.07, 0.04) : vLamp < 1.5 ? vec3(1.0, 0.62, 0.05) : vec3(0.05, 1.0, 0.42);
          totalEmissiveRadiance += lamp * (5.0 + 7.0 * uNight);
        }`)
  }
  return m
}

// ---- The layer

// How the bus and truck models go into the sim's space for them (ADR-0026). Their files are cut to the Far Vehicles' proportions,
// so scaling evenly to fit lands on the Far Vehicles' size (ADR-0031).
export const NEAR_FIT = {
  bus: { length: KIND_LENGTH[2], width: KIND_WIDTH[2], fit: 'inside' },
  truck: { length: KIND_LENGTH[3], width: KIND_WIDTH[3], fit: 'inside' },
}

export class Traffic {
  constructor (engine, profile) {
    this.engine = engine
    this.profile = profile
    this.group = new Group()
    this.showing = { cars: true, people: true, signals: true }     // the Traffic Theme's switches; the sim runs regardless
  }

  // Junction Boxes marked on the road, a ring round each one's reach: the picked one (CONTEXT.md, Selection), or the most
  // congested during the junction story. Empty takes them away. No fill inside: at the scene's exposure even a faint one
  // turned the asphalt cyan. width: the ring's, in metres. Wider than that is a view from far up, where trees and buildings
  // would hide a ring on the road: those are drawn over everything.
  mark (boxes = [], width = 1.6) {
    if (!this.marker) {
      this.marker = new Group()
      const mat = o => new MeshBasicMaterial({ color: 0x7fe3ff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, ...o })
      this.ringMat = mat()
      this.ringMatTop = mat({ depthTest: false })
      this.group.add(this.marker)
    }
    for (const m of this.marker.children) m.geometry.dispose()
    this.marker.clear()
    for (const box of boxes) {
      // A box's reach has 20 m of margin added (pipeline/10_traffic.py); the ring keeps half of it.
      const r = Math.max(10, box.r - 10, width * 3)
      const ring = new Mesh(new RingGeometry(1 - width / r, 1, 72), width > 1.6 ? this.ringMatTop : this.ringMat)
      ring.rotation.x = -Math.PI / 2
      ring.renderOrder = 25
      ring.position.set(box.x, box.y + 0.6, box.z)
      ring.scale.setScalar(r)
      this.marker.add(ring)
    }
    this.marker.visible = boxes.length > 0
  }

  // Cars, people or signals drawn or not. Hidden, they still move and change, so they come back where they'd be.
  show (kind, on) {
    this.showing[kind] = on
    if (kind === 'signals') this.signals.visible = on
    if (kind === 'cars') for (const f of this.fleets) { f.mesh.visible = on; if (f.near) f.near.mesh.visible = on }
  }

  async load () {
    const [net, bin] = await Promise.all([
      fetch('data/traffic/net.json').then(r => r.json()),
      fetch('data/traffic/net.bin').then(r => r.arrayBuffer()),
    ])
    this.sim = new TrafficSim(net, new Float32Array(bin), { cars: this.profile.cars, pedestrians: this.profile.pedestrians, seed: 91 })
    this._buildVehicles()
    await this._buildNearVehicles()
    this._buildPeople()
    // Those near the camera are drawn from the baked character (ADR-0025); optional, without it everyone is drawn the old way.
    const n = Math.max(1, this.sim.peds.length)
    this.vat = await loadVatPerson('data/people/business-man', n).catch(() => null)
    if (this.vat) {
      this.cycles = this.sim.peds.map(() => new VatCycle(this.vat.meta))
      this.baked = new Uint8Array(n)
      this.group.add(this.vat.mesh)
    }
    this._buildSignals(net.heads, net.crossings ?? [])
    this.engine.scene.add(this.group)
    return this
  }

  _buildVehicles () {
    // Sedans and taxis are the same size to the sim; one sedan in four is drawn as a taxi.
    const geos = [sedan(), suv(), farBus(), farTruck(), sedan({ taxi: true })]
    const groups = geos.map(() => [])
    let sedans = 0
    this.sim.cars.forEach(c => groups[c.kind === 0 && sedans++ % 4 === 0 ? 4 : c.kind].push(c))
    const mat = this.vehicleMat = vehicleMaterial()
    this.fleets = groups.map((cars, i) => {
      const f = instanced(geos[i], cars.length, mat)
      let seed = 13 + i * 97
      const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
      const colors = i === 2 ? BUS : i === 3 ? TRUCK : i === 4 ? TAXI : PAINT
      // Each car's paint, kept by car: near and far draw it from different instance lists.
      f.paint = new Float32Array(cars.length * 3)
      cars.forEach((_, k) => f.paint.set(hex(colors[Math.floor(rnd() * colors.length)]), k * 3))
      f.cars = cars
      this.group.add(f.mesh)
      return f
    })
    this.count = this.sim.cars.length
  }

  // Near the camera, sedans, taxis, buses and trucks are drawn from open-licence glTF models (ADR-0026); SUVs stay as they
  // are. Each is optional: a model that doesn't load leaves its kind drawn the simple way.
  async _buildNearVehicles () {
    const at = name => `data/vehicles/${name}/${name}.glb`
    const sedanGeo = loadGltfVehicle(at('sedan'), { length: KIND_LENGTH[0], width: KIND_WIDTH[0] })
    const models = [
      sedanGeo,
      null,
      loadGltfVehicle(at('bus'), NEAR_FIT.bus).then(g => withParts(g, busBoard(g))),
      loadGltfVehicle(at('truck'), NEAR_FIT.truck),
      sedanGeo.then(g => withParts(g, taxiSign(roofOf(g)))),          // a taxi: the same sedan, its roof sign kept
    ]
    const geos = await Promise.all(models.map(p => p?.catch(() => null)))
    geos.forEach((geo, i) => {
      if (!geo) return
      const fleet = this.fleets[i]
      const near = instanced(geo, Math.max(1, fleet.cars.length), this.vehicleMat)
      near.mesh.geometry.instanceCount = 0
      near.flags = new Uint8Array(fleet.cars.length)
      fleet.near = near
      this.group.add(near.mesh)
    })
  }

  _buildPeople () {
    this.people = instanced(person(), Math.max(1, this.sim.peds.length), personMaterial())
    this.people.mesh.geometry.instanceCount = 0
    this.group.add(this.people.mesh)
  }

  _buildSignals (heads, crossings) {
    const n = Math.max(1, heads.length + crossings.length)
    const h = Math.ceil(n / 1024)
    this.lampData = new Uint8Array(1024 * h * 4)
    this.lampTex = new DataTexture(this.lampData, 1024, h, RGBAFormat, UnsignedByteType)
    this.lampTex.magFilter = this.lampTex.minFilter = NearestFilter
    this.lampStates = new Uint8Array(heads.length + crossings.length)
    this.headLamps = this.lampStates.subarray(0, heads.length)
    this.walkLamps = this.lampStates.subarray(heads.length)
    this.signals = new Mesh(signalGeometry(heads, crossings), signalMaterial(this.lampTex))
    this.signals.frustumCulled = false
    this.group.add(this.signals)
    this._writeLamps()
  }

  _writeLamps () {
    this.sim.headStates(this.headLamps)
    this.sim.crossStates(this.walkLamps)
    const states = this.lampStates
    let changed = false
    for (let i = 0; i < states.length; i++) {
      if (this.lampData[i * 4] !== states[i]) {
        this.lampData[i * 4] = states[i]
        changed = true
      }
    }
    if (changed) this.lampTex.needsUpdate = true
  }

  // A cut in the ground closes the road through it. spec is null when it's filled in.
  setCut (spec) {
    if (!spec) { this.sim.setObstacle(null); return }
    const c = Math.cos(spec.angle ?? 0); const s = Math.sin(spec.angle ?? 0)
    const margin = 2.5
    this.sim.setObstacle((x, z) => {
      const dx = x - spec.x; const dz = z - spec.z
      return Math.abs(dx * c + dz * s) < spec.hx + margin && Math.abs(-dx * s + dz * c) < spec.hz + margin
    })
  }

  update (f) {
    const { sim } = this
    const cam = f.camera.position
    // Only close enough to see them does anyone walk about.
    const near = cam.y < 900
    const drawPeople = near && this.showing.people
    this.people.mesh.visible = drawPeople
    if (this.vat) this.vat.mesh.visible = drawPeople
    if (near) sim.setFocus(f.focus.x, f.focus.z, 420)
    else if (sim.focus) sim.focus.r = 0
    sim.setCarFocus(f.focus.x, f.focus.z, Math.max(GATHER_MIN, Math.min(5000, cam.y * 1.8)))
    sim.monitorFocus = f.monitorEyes
    sim.step(f.dt)
    const eyes = f.eyes ?? [cam]
    // Each car into its kind's glTF list while near an eye (ADR-0026, engine/eyes.js), else into the simple one.
    for (const fleet of this.showing.cars ? this.fleets : []) {
      const { cars, paint, near } = fleet
      let n = 0; let m = 0
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i]
        const close = !!near && carNearNow(nearestEye(c.x, c.y, c.z, eyes), near.flags[i] === 1)
        if (near) near.flags[i] = close ? 1 : 0
        const into = close ? near : fleet
        const k = (close ? m++ : n++) * 4
        const pose = into.pose.array; const tint = into.tint.array
        pose[k] = c.x; pose[k + 1] = c.y; pose[k + 2] = c.z; pose[k + 3] = c.h
        tint[k] = paint[i * 3]; tint[k + 1] = paint[i * 3 + 1]; tint[k + 2] = paint[i * 3 + 2]; tint[k + 3] = c.braking
      }
      for (const [list, count] of near ? [[fleet, n], [near, m]] : [[fleet, n]]) {
        list.mesh.geometry.instanceCount = count
        list.pose.needsUpdate = true
        list.tint.needsUpdate = true
      }
    }
    if (drawPeople) {
      const pose = this.people.pose.array; const tint = this.people.tint.array
      const vat = this.vat
      const street = this.engine.ground?.sampleStreet
      let n = 0; let m = 0
      for (const p of sim.peds) {
        if (!p.active || street?.hidesPedestrian?.(p.x, p.z)) {
          if (vat) { this.baked[p.id] = 0; this.cycles[p.id].last = null }
          continue
        }
        // Close to an eye, the baked character; further off, the cylinder figure.
        const baked = vat && bakedNow(nearestEye(p.x, p.y, p.z, eyes), this.baked[p.id] === 1)
        if (vat) this.baked[p.id] = baked ? 1 : 0
        if (baked) {
          const [a, b, t] = this.cycles[p.id].step(p, f.dt)
          const k = m * 4
          vat.pose.array[k] = p.x; vat.pose.array[k + 1] = p.y; vat.pose.array[k + 2] = p.z; vat.pose.array[k + 3] = p.h
          // Heights from about 1.58 to 1.93 m, keyed off their look like the cylinder figures'.
          vat.anim.array[k] = a; vat.anim.array[k + 1] = b; vat.anim.array[k + 2] = t; vat.anim.array[k + 3] = 0.9 + 0.2 * ((p.look * 23.17) % 1)
          m++
          continue
        }
        if (vat) this.cycles[p.id].last = null
        const k = n * 4
        pose[k] = p.x; pose[k + 1] = p.y; pose[k + 2] = p.z; pose[k + 3] = p.h
        tint[k] = p.look; tint[k + 1] = p.look * 7.3; tint[k + 2] = p.phase; tint[k + 3] = p.moving
        n++
      }
      this.people.mesh.geometry.instanceCount = n
      this.people.pose.needsUpdate = true
      this.people.tint.needsUpdate = true
      if (vat) {
        vat.mesh.geometry.instanceCount = m
        vat.pose.needsUpdate = true
        vat.anim.needsUpdate = true
      }
    }
    this._writeLamps()
  }
}
