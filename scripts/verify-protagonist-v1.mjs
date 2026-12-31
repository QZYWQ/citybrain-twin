// Examine the distributed GLB through the same loader and mixer as the viewer.
// Skip image decoding only. Distances are in metres except where marked.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { AnimationMixer, Texture, Vector3, Quaternion } from '../app/node_modules/three/build/three.module.js'
import { GLTFLoader } from '../app/node_modules/three/examples/jsm/loaders/GLTFLoader.js'

const dir = new URL('../data/protagonist/', import.meta.url)
const manifest = JSON.parse(fs.readFileSync(new URL('MANIFEST.json', dir)))
const bytes = fs.readFileSync(new URL(manifest.file, dir))
const loader = new GLTFLoader()
loader.register(() => ({ name: 'EXT_texture_webp', loadTexture: async () => new Texture() }))
const { scene, animations, parser } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '')
const profile = parser.json.asset.extras.citybrainPlayer
assert.deepEqual(profile, manifest.profile)
const mixer = new AnimationMixer(scene)
const hip = scene.getObjectByName('Hips')
const legs = profile.legs.map(({ bones, heel, toe }) => {
  const [upper, knee, foot] = bones.map(n => scene.getObjectByName(n))
  return { upper, knee, foot, axis: new Vector3(...toe).sub(new Vector3(...heel)), sole: [] }
})
scene.updateMatrixWorld(true)
scene.traverse(mesh => {
  if (!mesh.isSkinnedMesh) return
  const v = new Vector3()
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld)
    if (v.y < .057) legs[v.x > 0 ? 0 : 1].sole.push([mesh, i])
  }
})
const N = 240
const max = a => Math.max(...a.map(Math.abs))
const second = arr => max(arr.map((v, i) => arr[(i + 1) % N] + arr[(i + N - 1) % N] - 2 * v))
const result = {}
for (const clip of animations) {
  const name = clip.name
  const speed = manifest.metresPerSecond[name]
  const supportSides = profile.locomotion.support[name] ?? [[0, 0, 1, 1], [0, 0, 1, 1]]
  let seam = 0
  for (const track of clip.tracks) {
    const n = track.getValueSize()
    for (let k = 0; k < n; k++) seam = Math.max(seam, Math.abs(track.values[k] - track.values.at(k - n)))
  }
  mixer.stopAllAction()
  mixer.clipAction(clip).play()
  const hips = [], frames = []
  for (let i = 0; i < N; i++) {
    mixer.setTime(i * clip.duration / N)
    scene.updateMatrixWorld(true)
    hips.push(hip.getWorldPosition(new Vector3()).y)
    const phase = i / N
    frames.push(legs.map(({ upper, knee, foot, sole, axis }, j) => {
      const v = foot.getWorldPosition(new Vector3())
      const q = foot.getWorldQuaternion(new Quaternion())
      const dir = axis.clone().applyQuaternion(q)
      const temp = new Vector3()
      let low = Infinity
      for (const [mesh, k] of sole) low = Math.min(low, mesh.getVertexPosition(k, temp).applyMatrix4(mesh.matrixWorld).y)
      const [td, , , rel] = supportSides[j]
      const wrapped = phase < td ? phase + 1 : phase
      const stance = wrapped <= rel
      return {
        v, low, phase, stance,
        forwardZ: dir.z,
        yaw: Math.atan2(dir.x, dir.z) * 180 / Math.PI,
        knee: knee.getWorldPosition(new Vector3()),
        bend: upper.quaternion.angleTo(knee.quaternion),
      }
    }))
  }
  const flat = frames.flat()
  const left = frames.map(f => f[0])
  const right = frames.map(f => f[1])
  // Measure foot inward yaw only during stance / forward-pointing foot (exclude back-kick toe-down in Sprint)
  const stanceInward = Math.max(
    ...right.filter(f => f.stance && f.forwardZ > 0.05).map(f => f.yaw),
    ...left.filter(f => f.stance && f.forwardZ > 0.05).map(f => -f.yaw),
    -90,
  )
  const pelvisMeanMm = 1000 * hips.reduce((a, b) => a + b, 0) / N
  const maxSoleLiftMm = 1000 * Math.max(...flat.map(f => f.low))
  const fwdSoleLiftMm = 1000 * Math.max(...flat.filter(f => f.v.z > 0).map(f => f.low), 0)
  const metrics = result[name] = {
    seam,
    cadence: speed ? 120 / clip.duration : 0,
    pelvisMeanMm,
    pelvisMinMm: 1000 * Math.min(...hips),
    pelvisMaxMm: 1000 * Math.max(...hips),
    pelvisRangeMm: 1000 * (Math.max(...hips) - Math.min(...hips)),
    pelvisMaxSecondDifferenceMm: 1000 * second(hips),
    deepestMm: 1000 * Math.min(...flat.map(f => f.low)),
    maxSoleLiftMm,
    fwdSoleLiftMm,
    stanceInwardDegrees: stanceInward,
    peakKneeSpeed: max(right.map((f, i) => f.knee.distanceTo(right[(i + 1) % N].knee) * N / clip.duration)),
  }
  console.log(name, metrics)
}

for (const [name, m] of Object.entries(result)) {
  assert.ok(m.seam < 1e-6, `${name} loop seam ${m.seam}`)
  assert.ok(m.pelvisMaxSecondDifferenceMm < 6.0, `${name} pelvis spike ${m.pelvisMaxSecondDifferenceMm} mm`)
  assert.ok(m.deepestMm > -5 && m.deepestMm < 5, `${name} ground contact deepestMm=${m.deepestMm}`)
  assert.ok(m.stanceInwardDegrees < 8, `${name} stance inward ${m.stanceInwardDegrees} deg`)
}
// Walk must not high-step like climbing stairs, and must not drop pelvis vs Idle (no start-crouch)
assert.ok(result.Walk.fwdSoleLiftMm < 150, `Walk forward sole lift too high: ${result.Walk.fwdSoleLiftMm} mm`)
assert.ok(result.Walk.pelvisMeanMm >= result.Idle.pelvisMeanMm - 25, 'Walk pelvis drops too far below Idle (start crouch)')
// Run (Jog_Fwd_Loop) must stay upright and athletic without air-chair crouch
assert.ok(result.Run.pelvisMeanMm >= result.Idle.pelvisMeanMm - 60, 'Run pelvis drops too low (air-chair crouch)')
const runEffectiveCadence = 120 * 3.4 / profile.locomotion.runStride
assert.ok(runEffectiveCadence >= 155 && runEffectiveCadence <= 190, `Run effective cadence at 3.4 m/s: ${runEffectiveCadence}`)
assert.ok(result.Idle.peakKneeSpeed < 0.15, `Idle knee speed ${result.Idle.peakKneeSpeed}`)

if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n')
