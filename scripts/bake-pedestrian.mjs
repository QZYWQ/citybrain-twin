// Bakes a skinned glTF character's walk and idle into vertex animation textures for Pedestrians (ADR-0025): every vertex's
// position and normal at each sampled frame, so the browser draws people as plain instances that fetch their pose from a
// texture instead of running a skeleton each. Runs in node with three's own loader and skinning, nothing else.
// Output, scene units (metres), facing +x like the rest of the street's people (layers/traffic.js), feet at y = 0:
//   <out>.json  vertices, texture width, rows per frame, clips { walk, idle: { start, frames, duration } }, metres per walk cycle
//   <out>.bin   index (Uint16 or Uint32), colour (Uint8 RGBA, sRGB; alpha 0 marks the contact shadow),
//               positions (Float16 RGBA, width x rows), normals (Uint8 RGBA, n * 0.5 + 0.5)
// usage: node scripts/bake-pedestrian.mjs <in.glb> <out-without-extension>
import { readFileSync, writeFileSync } from 'node:fs'
import { AnimationMixer, Color, DataUtils, Vector3 } from '../app/node_modules/three/build/three.module.js'
import { GLTFLoader } from '../app/node_modules/three/examples/jsm/loaders/GLTFLoader.js'

const [input, out] = process.argv.slice(2)
if (!input || !out) { console.error('usage: node scripts/bake-pedestrian.mjs <in.glb> <out-without-extension>'); process.exit(2) }

const HEIGHT = 1.75            // m, standing, before each person's own height (layers/traffic.js varies it)
const WIDTH = 2048             // texels per row of the animation textures
const CLIPS = { walk: { name: 'Walk', frames: 20 }, idle: { name: 'Idle', frames: 12 } }
const SHADOW = { r: 0.3, y: 0.015, n: 12 }

const b = readFileSync(input)
const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', resolve, reject))
const scene = gltf.scene
scene.updateMatrixWorld(true)
const meshes = []
scene.traverse(o => { if (o.isSkinnedMesh) meshes.push(o) })
const skinned = meshes.reduce((s, m) => s + m.geometry.attributes.position.count, 0)
const V = skinned + SHADOW.n + 1

// Every skinned vertex where the clip puts it at time t, in the glTF's own frame. Normals by the same blend, as directions.
function sample (clip, t, pos, nrm) {
  const mixer = new AnimationMixer(scene)
  mixer.clipAction(clip).play()
  mixer.setTime(t)
  scene.updateMatrixWorld(true)
  const v = new Vector3(); const w = new Vector3(); const n = new Vector3()
  let k = 0
  for (const m of meshes) {
    m.skeleton.update()
    const P = m.geometry.attributes.position; const N = m.geometry.attributes.normal
    for (let i = 0; i < P.count; i++, k++) {
      v.fromBufferAttribute(P, i); n.fromBufferAttribute(N, i)
      w.copy(v).addScaledVector(n, 0.01)
      m.applyBoneTransform(i, v).applyMatrix4(m.matrixWorld)
      m.applyBoneTransform(i, w).applyMatrix4(m.matrixWorld)
      pos.set([v.x, v.y, v.z], k * 3)
      w.sub(v).normalize()
      nrm.set([w.x, w.y, w.z], k * 3)
    }
  }
  mixer.stopAllAction(); mixer.uncacheRoot(scene)
}

// Facing: from the middle of the head to the eyes, in the rest pose, to the nearest quarter turn (characters are authored
// facing along an axis; hair and posture pull the measured direction a few degrees off). Turned so that is +x.
const rest = { pos: new Float32Array(skinned * 3), nrm: new Float32Array(skinned * 3) }
const idleClip = gltf.animations.find(a => a.name.endsWith('|' + CLIPS.idle.name) || a.name === CLIPS.idle.name)
const walkClip = gltf.animations.find(a => a.name.endsWith('|' + CLIPS.walk.name) || a.name === CLIPS.walk.name)
if (!walkClip) { console.error(`no "${CLIPS.walk.name}" animation in ${input}: ${gltf.animations.map(a => a.name).join(', ')}`); process.exit(1) }
if (!idleClip) { console.error(`no "${CLIPS.idle.name}" animation in ${input}`); process.exit(1) }
sample(idleClip, 0, rest.pos, rest.nrm)
const centroid = names => {
  const c = [0, 0, 0]; let n = 0; let k = 0
  for (const m of meshes) {
    const count = m.geometry.attributes.position.count
    if (names.includes(m.material.name)) for (let i = k; i < k + count; i++) { c[0] += rest.pos[i * 3]; c[1] += rest.pos[i * 3 + 1]; c[2] += rest.pos[i * 3 + 2]; n++ }
    k += count
  }
  return c.map(x => x / n)
}
const eye = centroid(['Eye', 'Eyebrows']); const head = centroid(['Hair'])
const turn = -Math.round(Math.atan2(eye[2] - head[2], eye[0] - head[0]) / (Math.PI / 2)) * (Math.PI / 2)   // about y, face to +x
let minY = Infinity; let maxY = -Infinity
for (let i = 0; i < skinned; i++) { minY = Math.min(minY, rest.pos[i * 3 + 1]); maxY = Math.max(maxY, rest.pos[i * 3 + 1]) }
const scale = HEIGHT / (maxY - minY)
const ct = Math.cos(turn); const st = Math.sin(turn)
// Into the street's frame: turned, scaled, feet on y = 0, centred over the rest pose's feet.
const feet = centroid(['Black'])
const toStreet = (p, q, isNormal) => {
  for (let i = 0; i < p.length; i += 3) {
    let x = p[i]; let y = p[i + 1]; let z = p[i + 2]
    if (!isNormal) { x -= feet[0]; z -= feet[2]; y -= minY; x *= scale; y *= scale; z *= scale }
    q[i] = x * ct - z * st; q[i + 1] = y; q[i + 2] = x * st + z * ct
  }
}

// Colours from the materials, sRGB bytes; then the contact shadow, a disc whose alpha is 0.
const colour = new Uint8Array(V * 4)
{
  let k = 0; const c = new Color()
  for (const m of meshes) {
    c.copy(m.material.color).convertLinearToSRGB()
    for (let i = 0; i < m.geometry.attributes.position.count; i++, k++) colour.set([c.r * 255, c.g * 255, c.b * 255, 255].map(Math.round), k * 4)
  }
}

// Triangles, the skinned ones and then the shadow's fan.
const tris = []
{
  let base = 0
  for (const m of meshes) {
    const g = m.geometry; const count = g.attributes.position.count
    if (g.index) for (let i = 0; i < g.index.count; i++) tris.push(base + g.index.getX(i))
    else for (let i = 0; i < count; i++) tris.push(base + i)
    base += count
  }
  const c = skinned
  for (let i = 0; i < SHADOW.n; i++) tris.push(c, c + 1 + (i + 1) % SHADOW.n, c + 1 + i)
}
const index = V < 65536 ? new Uint16Array(tris) : new Uint32Array(tris)

// Frames: walk then idle, each sampled evenly over one loop.
const rows = Math.ceil(V / WIDTH)
const totalFrames = CLIPS.walk.frames + CLIPS.idle.frames
const posTex = new Uint16Array(WIDTH * rows * totalFrames * 4)
const nrmTex = new Uint8Array(WIDTH * rows * totalFrames * 4)
const raw = { pos: new Float32Array(skinned * 3), nrm: new Float32Array(skinned * 3) }
const street = { pos: new Float32Array(skinned * 3), nrm: new Float32Array(skinned * 3) }
const footX = []                 // per walk frame: [left foot forward, its lowest y, right foot forward, its lowest y]
let frame = 0
const clips = {}
for (const [key, spec] of Object.entries(CLIPS)) {
  const clip = key === 'walk' ? walkClip : idleClip
  clips[key] = { start: frame, frames: spec.frames, duration: +clip.duration.toFixed(4) }
  for (let f = 0; f < spec.frames; f++, frame++) {
    sample(clip, f / spec.frames * clip.duration, raw.pos, raw.nrm)
    toStreet(raw.pos, street.pos, false); toStreet(raw.nrm, street.nrm, true)
    const at = frame * rows * WIDTH
    for (let i = 0; i < V; i++) {
      let x, y, z, nx, ny, nz
      if (i < skinned) { x = street.pos[i * 3]; y = street.pos[i * 3 + 1]; z = street.pos[i * 3 + 2]; nx = street.nrm[i * 3]; ny = street.nrm[i * 3 + 1]; nz = street.nrm[i * 3 + 2] } else {
        const a = (i - skinned - 1) / SHADOW.n * Math.PI * 2; const r = i === skinned ? 0 : SHADOW.r
        x = Math.cos(a) * r; y = SHADOW.y; z = Math.sin(a) * r; nx = 0; ny = 1; nz = 0
      }
      const t = (at + i) * 4
      posTex[t] = DataUtils.toHalfFloat(x); posTex[t + 1] = DataUtils.toHalfFloat(y); posTex[t + 2] = DataUtils.toHalfFloat(z); posTex[t + 3] = DataUtils.toHalfFloat(1)
      nrmTex[t] = Math.round((nx * 0.5 + 0.5) * 255); nrmTex[t + 1] = Math.round((ny * 0.5 + 0.5) * 255); nrmTex[t + 2] = Math.round((nz * 0.5 + 0.5) * 255); nrmTex[t + 3] = 255
    }
    if (key === 'walk') footX.push(feetOf(street.pos))
  }
}

// The two shoes, split by which side of the body they're on; for each, how far forward it is and how low.
function feetOf (p) {
  const s = [[0, Infinity, 0], [0, Infinity, 0]]          // [sum forward, lowest y, count] for the -z and +z shoe
  let k = 0
  for (const m of meshes) {
    const count = m.geometry.attributes.position.count
    if (m.material.name === 'Black') {
      for (let i = k; i < k + count; i++) {
        const side = p[i * 3 + 2] < 0 ? 0 : 1
        s[side][0] += p[i * 3]; s[side][1] = Math.min(s[side][1], p[i * 3 + 1]); s[side][2]++
      }
    }
    k += count
  }
  return [s[0][0] / s[0][2], s[0][1], s[1][0] / s[1][2], s[1][1]]
}

// Metres the body would cover per walk cycle: how fast the lower shoe slides back while it's planted, times the loop.
const dt = walkClip.duration / CLIPS.walk.frames
const slides = []
for (let f = 0; f < footX.length; f++) {
  const a = footX[f]; const b = footX[(f + 1) % footX.length]
  const side = a[1] <= a[3] ? 0 : 2
  const v = -(b[side] - a[side]) / dt
  if (v > 0) slides.push(v)
}
slides.sort((p, q) => p - q)
const speed = slides[Math.floor(slides.length / 2)]
const metresPerCycle = +(speed * walkClip.duration).toFixed(3)

const meta = {
  source: input.split('/').slice(-2).join('/'),
  vertices: V, width: WIDTH, rowsPerFrame: rows, frames: totalFrames, clips, metresPerCycle,
  height: HEIGHT, indices: index.length, indexType: index.BYTES_PER_ELEMENT === 2 ? 'uint16' : 'uint32',
  bytes: { index: index.byteLength, colour: colour.byteLength, positions: posTex.byteLength, normals: nrmTex.byteLength },
}
const pad = n => (4 - n % 4) % 4
const parts = [new Uint8Array(index.buffer), new Uint8Array(pad(index.byteLength)), colour, new Uint8Array(posTex.buffer), nrmTex]
meta.bytes.indexPad = pad(index.byteLength)
writeFileSync(out + '.bin', Buffer.concat(parts.map(p => Buffer.from(p.buffer, p.byteOffset, p.byteLength))))
writeFileSync(out + '.json', JSON.stringify(meta, null, 1))
console.log(JSON.stringify({ ...meta, turnDeg: +(turn * 180 / Math.PI).toFixed(1), scale: +scale.toFixed(3), walkSlide: +speed.toFixed(3) }))
