// A Pedestrian drawn from a baked character (ADR-0025): each vertex's position and normal for every frame of a walk and an
// idle sit in two textures (scripts/bake-pedestrian.mjs), and the vertex shader reads its own, blending the two frames
// either side of where the cycle is. Instanced like the rest of the street, so drawing more costs no skeleton per person.
import {
  BufferAttribute, Color, DataTexture, DynamicDrawUsage, Float32BufferAttribute, HalfFloatType, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, MeshStandardMaterial, NearestFilter, RGBAFormat, UnsignedByteType,
} from 'three'
import { CUT_GLSL, cutUniforms, shared } from '../materials/building.js'

// Within this many metres of the camera a Pedestrian is drawn baked; beyond, as the cylinder figure (ADR-0025).
export const BAKED_RANGE = 22
const BAKED_HOLD = 2            // m past the range a baked person stays baked, so walking along the edge doesn't flicker

export function bakedNow (distance, wasBaked, range = BAKED_RANGE) {
  return distance < (wasBaked ? range + BAKED_HOLD : range)
}

export async function loadVatPerson (base, count = 1) {
  const [meta, bin] = await Promise.all([fetch(base + '.json').then(r => r.json()), fetch(base + '.bin').then(r => r.arrayBuffer())])
  const { vertices: V, width: W, rowsPerFrame: rows, frames } = meta
  let at = 0
  const take = (Type, bytes) => { const a = new Type(bin, at, bytes / Type.BYTES_PER_ELEMENT); at += bytes; return a }
  const index = take(meta.indexType === 'uint16' ? Uint16Array : Uint32Array, meta.bytes.index)
  at += meta.bytes.indexPad
  const colour = take(Uint8Array, meta.bytes.colour)
  const pos = take(Uint16Array, meta.bytes.positions)
  const nrm = take(Uint8Array, meta.bytes.normals)

  const g = new InstancedBufferGeometry()
  g.setIndex(new BufferAttribute(index, 1))
  g.setAttribute('position', new Float32BufferAttribute(new Float32Array(V * 3), 3))     // the textures say where
  g.setAttribute('normal', new Float32BufferAttribute(new Float32Array(V * 3), 3))
  const rgb = new Float32Array(V * 3); const shade = new Float32Array(V); const vid = new Float32Array(V); const c = new Color()
  for (let i = 0; i < V; i++) {
    c.setRGB(colour[i * 4] / 255, colour[i * 4 + 1] / 255, colour[i * 4 + 2] / 255).convertSRGBToLinear()
    rgb.set([c.r, c.g, c.b], i * 3)
    shade[i] = colour[i * 4 + 3] === 0 ? 1 : 0
    vid[i] = i
  }
  g.setAttribute('color', new Float32BufferAttribute(rgb, 3))
  g.setAttribute('aShadow', new Float32BufferAttribute(shade, 1))
  g.setAttribute('aVid', new Float32BufferAttribute(vid, 1))
  const pose = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
  const anim = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
  g.setAttribute('iPose', pose)
  g.setAttribute('iAnim', anim)
  g.instanceCount = 0

  const tex = (data, type) => {
    const t = new DataTexture(data, W, rows * frames, RGBAFormat, type)
    t.magFilter = t.minFilter = NearestFilter
    t.generateMipmaps = false
    t.needsUpdate = true
    return t
  }
  const mesh = new Mesh(g, vatMaterial(tex(pos, HalfFloatType), tex(nrm, UnsignedByteType), W, rows))
  mesh.frustumCulled = false
  return { mesh, pose, anim, meta }
}

// Another set of people from a character already loaded: the same vertices, textures and material, its own instances.
export function vatInstances (vat, count) {
  const src = vat.mesh.geometry
  const g = new InstancedBufferGeometry()
  g.setIndex(src.index)
  for (const name of ['position', 'normal', 'color', 'aShadow', 'aVid']) g.setAttribute(name, src.getAttribute(name))
  const pose = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
  const anim = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage)
  g.setAttribute('iPose', pose)
  g.setAttribute('iAnim', anim)
  g.instanceCount = 0
  const mesh = new Mesh(g, vat.mesh.material)
  mesh.frustumCulled = false
  return { mesh, pose, anim, meta: vat.meta }
}

// iPose: x, y, z, heading. iAnim: frame before, frame after, how far between, height scale.
function vatMaterial (posTex, nrmTex, width, rows) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, envMapIntensity: 0.6 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms, { uVatPos: { value: posTex }, uVatNrm: { value: nrmTex } })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 iPose; attribute vec4 iAnim; attribute float aVid; attribute float aShadow;
        uniform sampler2D uVatPos; uniform sampler2D uVatNrm;
        flat varying float vShadow;
        ivec2 vatAt (float frame) {
          float i = frame * ${(rows * width).toFixed(1)} + aVid;
          return ivec2(int(mod(i, ${width.toFixed(1)})), int(floor(i / ${width.toFixed(1)})));
        }
        ${CUT_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        ivec2 vatA = vatAt(iAnim.x); ivec2 vatB = vatAt(iAnim.y);
        float vatC = cos(iPose.w), vatS = sin(iPose.w);
        vec3 vatN = normalize(mix(texelFetch(uVatNrm, vatA, 0).xyz, texelFetch(uVatNrm, vatB, 0).xyz, iAnim.z) * 2.0 - 1.0);
        objectNormal = vec3(vatN.x * vatC - vatN.z * vatS, vatN.y, vatN.x * vatS + vatN.z * vatC);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 vatP = mix(texelFetch(uVatPos, vatA, 0).xyz, texelFetch(uVatPos, vatB, 0).xyz, iAnim.z) * iAnim.w;
        transformed = vec3(iPose.x + vatP.x * vatC - vatP.z * vatS, iPose.y + vatP.y, iPose.z + vatP.x * vatS + vatP.z * vatC);
        vShadow = aShadow;
        if (cutAway(iPose.xyz)) transformed = vec3(0.0);`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        flat varying float vShadow;`)
      // The contact shadow takes no light, like the other people's.
      .replace('#include <opaque_fragment>', `if (vShadow > 0.5) outgoingLight = vec3(0.0);
        #include <opaque_fragment>`)
  }
  return m
}

// Where in its loop one person is: walking, the cycle moves with the ground they actually covered, so feet don't slide;
// standing, the idle plays at its own pace. Returns the iAnim values.
export class VatCycle {
  constructor (meta) { this.meta = meta; this.phase = 0; this.clip = null; this.last = null }

  step (p, dt) {
    // A still render (no time passed) says nothing about walking or standing.
    if (!(dt > 0) && this.frames) return this.frames
    const { clips, metresPerCycle } = this.meta
    const moved = this.last ? Math.hypot(p.x - this.last[0], p.z - this.last[1]) : 0
    this.last = [p.x, p.z]
    const walking = p.moving > 0.5 && moved > 0.05 * dt
    const clip = walking ? clips.walk : clips.idle
    if (clip !== this.clip) { this.clip = clip; this.phase = 0 }
    // A jump (placed somewhere new) isn't a stride.
    const step = walking ? Math.min(moved, 3 * dt) / metresPerCycle : dt / clip.duration
    this.phase = (this.phase + step) % 1
    const f = this.phase * clip.frames
    const a = Math.floor(f) % clip.frames
    this.frames = [clip.start + a, clip.start + (a + 1) % clip.frames, f - Math.floor(f)]
    return this.frames
  }
}
