// The Protagonist (CONTEXT.md, ADR-0030): the one skinned character the visitor walks as in Third-Person View.
// It draws whatever the walker says is there (WalkController.body, handed on as the frame's visitor).
import { AnimationMixer, CanvasTexture, CircleGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoadSurface } from '../engine/surface.js'
import { PlayerFeet } from './player-feet.js'

const FADE = 0.2                 // s from one gait to the next
export const PLAYER_URL = 'data/protagonist/protagonist-game-v1.glb'
const PLANTED = 0.015            // m above its lowest point a foot still counts as on the ground
const STEP_UP = 0.6              // m: a road higher than this over the walker is a road overhead, not the one underfoot
const SETTLE = 14                // per second, how fast the feet take up a kerb's change of height

// How fast a clip walks, from how fast its planted foot goes backward. foot: samples round one cycle, [{ y, z }], z forward.
export function plantedSpeed (foot, dt) {
  const low = Math.min(...foot.map(f => f.y))
  const rates = []
  foot.forEach((a, i) => {
    const b = foot[(i + 1) % foot.length]
    if (a.y < low + PLANTED && b.y < low + PLANTED) rates.push((a.z - b.z) / dt)
  })
  rates.sort((a, b) => a - b)
  return rates[Math.floor(rates.length / 2)] ?? 0
}

const GAITS = ['Idle', 'Walk', 'Run']

const wrapPhase = phase => phase - Math.floor(phase)

// Anchor both halves of the cycle to the same foot's touchdown in each clip.
export function alignedRunPhase (phase, walk, run) {
  const [[walkLeft], [walkRight]] = walk
  const [[runLeft], [runRight]] = run
  const elapsed = wrapPhase(phase - walkRight)
  const walkHalf = wrapPhase(walkLeft - walkRight)
  const runHalf = wrapPhase(runLeft - runRight)
  const first = elapsed < walkHalf
  const start = first ? 0 : walkHalf
  const u = (elapsed - start) / (first ? walkHalf : 1 - walkHalf)
  const smooth = u * u * (3 - 2 * u)
  const mapped = elapsed + (runHalf - walkHalf) * (first ? smooth : 1 - smooth)
  return wrapPhase(runRight + mapped)
}

export function describePlayerModel (gltf, { requiredProfile = false } = {}) {
  const clips = GAITS.map(name => {
    const clip = gltf.animations.find(clip => clip.name === name)
    if (!clip || !(clip.duration > 0)) throw new Error(`Missing protagonist action: ${name}`)
    return clip
  })
  const profile = gltf.parser.json.asset.extras?.citybrainPlayer
  if (requiredProfile && profile?.feet?.length !== 2) throw new Error('Missing protagonist locomotion profile')
  const feet = (profile?.feet ?? ['FootL']).map(name => {
    const foot = gltf.scene.getObjectByName(name)
    if (!foot?.isBone) throw new Error(`Missing protagonist foot bone: ${name}`)
    return foot
  })
  return { clips, feet, profile }
}

export class Protagonist {
  // roads: the road mesh's geometry, for where the feet go (engine/surface.js).
  constructor (engine, roads = null) {
    this.engine = engine
    this.surface = engine.roadSurface ?? (roads ? new RoadSurface(roads) : null)
    this.feet = null
    this.group = new Group()
    this.group.visible = false
    this.gait = null
  }

  async load (url = PLAYER_URL, options = { requiredProfile: true }) {
    const gltf = await new GLTFLoader().loadAsync(url)
    const { clips, feet, profile } = describePlayerModel(gltf, options)
    this.modelUrl = url
    this.profile = profile
    this.footBones = feet
    this.model = gltf.scene
    this.meshes = []
    this.model.traverse(o => {
      if (!o.isSkinnedMesh) return
      this.meshes.push(o)
      o.frustumCulled = false    // its bounds are the bind pose's; the person is always in front of the camera anyway
      o.receiveShadow = true     // the street's shadows fall on it
    })
    if (!this.meshes.length) throw new Error(`Missing skinned protagonist geometry: ${url}`)
    this.mesh = this.meshes.at(-1)
    this.soleSamples = collectSoles(this.model)
    this.mixer = new AnimationMixer(this.model)
    this.actions = Object.fromEntries(clips.map(c => [c.name, this.mixer.clipAction(c)]))
    this.placement = profile?.legs ? new PlayerFeet(this.model, profile.legs) : null
    const motion = profile?.locomotion
    if (!motion?.walkStride || !motion.runStride) throw new Error('Missing protagonist gait strides')
    this.natural = { Walk: motion.walkStride / clips[1].duration, Run: motion.runStride / clips[2].duration }
    this.chest = this.model.getObjectByName('Spine2')
    this.shadows = feet.map(() => contactShadow())
    this.group.add(this.model, ...this.shadows)
    this.engine.scene.add(this.group)
    return this
  }

  // Offline probes for archived models without stride metadata.
  _clipSpeed (name, foot = this.model.getObjectByName('FootL')) {
    const action = this.actions[name]
    const n = 48; const dt = action.getClip().duration / n
    const v = new Vector3(); const samples = []
    action.play()
    for (let i = 0; i < n; i++) {
      this.mixer.setTime(i * dt)
      this.model.updateMatrixWorld(true)
      foot.getWorldPosition(v)
      samples.push({ y: v.y, z: v.z })
    }
    action.stop()
    return plantedSpeed(samples, dt)
  }

  update (f) {
    const b = f.visitor.body
    this.group.visible = !!b
    if (b && !f.dt && this.gait) return
    this.placement?.restore()
    if (this.soleSamples) this.model.position.y = 0
    if (!b) {
      if (this.gait) this.mixer.stopAllAction()
      this.gait = null; this.feet = null
      this.baseChest = null
      this.bank = 0
      return
    }
    this._standOn(b, f.dt)
    const facing = Math.PI / 2 - b.heading
    const yaw = this.gait ? this.model.rotation.y : facing
    const error = Math.atan2(Math.sin(facing - yaw), Math.cos(facing - yaw))
    this.model.rotation.y = yaw + error * (1 - Math.exp(-25 * f.dt))
    // Remove last frame's additive rotation even if the mixer skips an
    // unchanged key. Lean into the turn, at most five degrees.
    if (this.chest && this.baseChest) this.chest.quaternion.copy(this.baseChest)
    this._locomotion(b, f.dt)
    if (this.chest) {
      this.baseChest ??= this.chest.quaternion.clone()
      this.baseChest.copy(this.chest.quaternion)
      this.bank = MathUtils.damp(this.bank ?? 0, MathUtils.clamp(-error * b.speed * .14, -.087, .087), 9, f.dt)
      this.chest.rotateZ(this.bank)
    }
    this.group.updateMatrixWorld(true)
    // Quaternion blending shortens the apparent stride and can push a
    // shoe below both input poses. Correct only penetration, never flight.
    if (this.soleSamples && ((this.engagement > 0 && this.engagement < 1) ||
      (this.running > 0 && this.running < 1))) {
      let lift = 0
      const point = new Vector3()
      for (const [mesh, i] of this.soleSamples) {
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld)
        lift = Math.max(lift, this.feet - point.y)
      }
      if (lift > 0) {
        this.model.position.y = lift + .0001
        this.model.updateMatrixWorld(true)
      }
    }
    if (b.onStreet && b.gait !== 'Idle') {
      this.placement?.update(b, f.dt, (x, z) => this._footFloor(b, x, z), this.feet)
    }
    this.shadows?.forEach((shadow, i) => {
      const p = this.footBones[i].getWorldPosition(shadow.position)
      p.x += .055 * Math.sin(this.model.rotation.y)
      p.z += .055 * Math.cos(this.model.rotation.y)
      const floor = this._footFloor(b, p.x, p.z)
      const lift = Math.max(0, p.y - floor - .10)
      shadow.material.opacity = .61 * Math.exp(-lift * 7)
      p.y = floor + .012
      p.sub(this.group.position)
      shadow.rotation.y = this.model.rotation.y
      shadow.scale.set(.155 + lift * .34, 1, .262 + lift * .22)
    })
  }

  _locomotion ({ speed, gait }, dt) {
    const { Idle, Walk, Run } = this.actions
    const moving = MathUtils.smoothstep(speed, .03, .74)
    const run = MathUtils.smoothstep(speed, 1.6, 3.17)
    if (!this.gait) {
      this.phase = 0
      this.engagement = moving
      this.running = run
      for (const action of [Idle, Walk, Run]) action.reset().play()
      Walk.paused = Run.paused = true
    }
    this.gait = gait
    const fade = (from, to) => from + MathUtils.clamp(to - from, -dt / FADE, dt / FADE)
    this.engagement = fade(this.engagement, moving)
    this.running = fade(this.running, run)
    // Distance clock. At either endpoint this advances at exactly
    // speed / naturalSpeed clip seconds per second. In between, both
    // clips share touchdown phase and the interpolated stride length.
    const stride = MathUtils.lerp(this.natural.Walk * Walk.getClip().duration,
      this.natural.Run * Run.getClip().duration, this.running)
    // Start from mid-support when leaving a planted idle. During the fade
    // only part of the authored stride is visible, so compensate for
    // shorter steps, bounded to avoid a cadence spike on the first frame.
    const distance = dt * speed
    this.phase = this.engagement
      ? wrapPhase(this.phase + distance / (stride * Math.max(.6, this.engagement)))
      : .24
    let walk = this.phase; let sprint = this.phase
    const support = this.profile?.locomotion?.support
    if (support && this.running > 0 && this.running < 1) {
      const half = events => wrapPhase(events[0][0] - events[1][0])
      // The recording can begin on either foot. A fixed right origin
      // would jump half a cycle on entering/leaving a left-first mix.
      const right = support.Walk[1][0]
      const delta = wrapPhase(support.Run[1][0] - right + .5) - .5
      const start = wrapPhase(right + delta * this.running)
      const master = [[wrapPhase(start + MathUtils.lerp(half(support.Walk), half(support.Run), this.running))], [start]]
      walk = alignedRunPhase(this.phase, master, support.Walk)
      sprint = alignedRunPhase(this.phase, master, support.Run)
    }
    Walk.time = walk * Walk.getClip().duration
    Run.time = sprint * Run.getClip().duration
    Idle.setEffectiveWeight(1 - this.engagement)
    Walk.setEffectiveWeight(this.engagement * (1 - this.running))
    Run.setEffectiveWeight(this.engagement * this.running)
    this.mixer.update(dt)
  }

  _footFloor (body, x, z) {
    if (!body.onStreet) return body.feet
    const sampled = this.engine.ground?.sampleStreet?.floorAt(x, z)
    if (sampled != null) return sampled
    const terrain = this.engine.ground?.heightAt(x, z) ?? this.feet
    const road = this.surface?.at(x, z, Math.min(this.feet + STEP_UP, terrain + STEP_UP))
    return road != null && road >= terrain - 0.06 ? road : terrain
  }

  // Feet on the drawn road; indoors the floor is exact. Small changes of height (a kerb) are eased, a long way is not.
  _standOn (b, dt) {
    const road = b.onStreet ? this.surface?.at(b.x, b.z, b.feet + STEP_UP) ?? null : null
    const sampleFloor = this.engine.ground?.sampleStreet?.floorAt(b.x, b.z)
    const ground = (b.onStreet ? sampleFloor : null) ?? Math.max(road ?? b.feet, b.feet)
    const snap = this.feet === null || !b.onStreet || Math.abs(ground - this.feet) > STEP_UP
    this.feet = snap ? ground : MathUtils.damp(this.feet, ground, SETTLE, dt)
    this.group.position.set(b.x, this.feet, b.z)
  }

}

// Two fading contact ellipses, independent of the throttled sun map.
function contactShadow () {
  const c = document.createElement('canvas'); c.width = c.height = 128
  const g = c.getContext('2d')
  const r = g.createRadialGradient(64, 64, 8, 64, 64, 64)
  r.addColorStop(0, '#000'); r.addColorStop(.44, 'rgba(0,0,0,.48)'); r.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = r; g.fillRect(0, 0, 128, 128)
  const m = new Mesh(new CircleGeometry(1, 24).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x000000, map: new CanvasTexture(c), transparent: true, depthWrite: false }))
  return m
}

// Cache the bind-pose outsole indices once. The toe can bend independently
// of the ankle, so a rigid heel-to-tip segment is insufficient here.
export function collectSoles (model) {
  const samples = []
  const point = new Vector3()
  model.updateMatrixWorld(true)
  model.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld)
      if (point.y < .055) samples.push([mesh, i])
    }
  })
  return samples
}
