// Viewshed Analysis in the 3D scene (slice 5, ADR-0034): one depth map drawn from the Observer, and a pass after tone
// mapping that colours what the main frame shows as visible or hidden. The depth map is redrawn only when the Observer or
// one of its parameters changes; the main camera moving does not touch it.
//
// Nothing in materials/building.js, materials/ground.js or layers/water.js changes. The depth map draws the objects that
// already exist through a camera layer bit and a depth override material; the tiles are the same meshes the city streams.
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial,
  MeshDepthMaterial, NearestFilter, PerspectiveCamera, RingGeometry, RGBADepthPacking, RGBAFormat, SphereGeometry, Uniform,
  UnsignedByteType, Vector2, Vector3, WebGLRenderTarget,
} from 'three'
import { BlendFunction, Effect, EffectAttribute, EffectPass } from 'postprocessing'
import { DEFAULT_VFOV } from '../analysis/viewshed.js'

const BLOCKER = 2               // camera layer bit: building tiles, the Hero Model and the ground surfaces, nothing else
const DEPTH_H = 512
const DEPTH_MIN_W = 256
const DEPTH_MAX_W = 1536
const NEAR = 0.5
const RANGE_PAD = 80            // metres of tile beyond the distance, for boxes that straddle the edge
const BIAS = 2                 // m. A tile roof can sit a metre or two off its Footprint prism (viewshed.js roofClearance).
const BIAS_PER_M = 0

const FRAG = `
uniform sampler2D uObs;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform mat4 uObsProjView;
uniform vec3 uObsPos;
uniform vec2 uObsNearFar;
uniform float uFar;
uniform vec3 uVisible;
uniform vec3 uHidden;
uniform float uOpacity;

float obsLinear (float d) {
  float ndc = d * 2.0 - 1.0;
  return 2.0 * uObsNearFar.x * uObsNearFar.y / (uObsNearFar.y + uObsNearFar.x - ndc * (uObsNearFar.y - uObsNearFar.x));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  outputColor = inputColor;
  if (depth >= 0.999999) return;
  vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 v = uInvProj * clip;
  vec4 world = uCamWorld * vec4(v.xyz / v.w, 1.0);
  if (length(world.xyz - uObsPos) > uFar) return;
  vec4 oc = uObsProjView * vec4(world.xyz, 1.0);
  if (oc.w <= 0.0) return;
  vec2 ouv = oc.xy / oc.w * 0.5 + 0.5;
  if (ouv.x < 0.0 || ouv.x > 1.0 || ouv.y < 0.0 || ouv.y > 1.0) return;
  float packed = unpackRGBAToDepth(texture2D(uObs, ouv));
  if (packed >= 0.999999) return;
  float seen = obsLinear(packed);
  float bias = ${BIAS.toFixed(1)};
  vec3 c = (oc.w <= seen + bias) ? uVisible : uHidden;
  outputColor = vec4(mix(inputColor.rgb, c, uOpacity), inputColor.a);
}
`

class ViewshedEffect extends Effect {
  constructor (engine, uniforms) {
    super('ViewshedOverlay', FRAG, { blendFunction: BlendFunction.NORMAL, attributes: EffectAttribute.DEPTH, uniforms })
    this.engine = engine
  }

  update () {
    const cam = this.engine.camera
    cam.updateMatrixWorld()
    this.uniforms.get('uInvProj').value.copy(cam.projectionMatrixInverse)
    this.uniforms.get('uCamWorld').value.copy(cam.matrixWorld)
  }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const lineGeometry = n => {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3))
  return g
}

export class Viewshed {
  constructor (engine, city, hero) {
    this.engine = engine
    this.city = city
    this.hero = hero
    this.group = new Group()
    this.group.name = 'viewshed'
    this.group.visible = false
    engine.scene.add(this.group)

    this.active = false
    this.observer = null            // scene x, z
    this.params = null              // { height, yaw, hfov, distance }
    this.dirty = false
    this.loading = false
    this.ready = false
    this.failed = false
    this.depthDraws = 0
    this.pass = null
    this.meshes = []
    this._rtW = 0

    this.cam = new PerspectiveCamera(DEFAULT_VFOV, 1, NEAR, 1000)
    this.cam.layers.set(BLOCKER)
    this.rt = new WebGLRenderTarget(4, 4, {
      format: RGBAFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter,
      depthBuffer: true, stencilBuffer: false,
    })
    this.depthMat = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })

    this.uniforms = new Map([
      ['uObs', new Uniform(null)],
      ['uInvProj', new Uniform(new Matrix4())],
      ['uCamWorld', new Uniform(new Matrix4())],
      ['uObsProjView', new Uniform(new Matrix4())],
      ['uObsPos', new Uniform(new Vector3())],
      ['uObsNearFar', new Uniform(new Vector2(NEAR, 1000))],
      ['uFar', new Uniform(1)],
      ['uVisible', new Uniform(new Color(0x35e08a))],
      ['uHidden', new Uniform(new Color(0xff4b3e))],
      ['uOpacity', new Uniform(0.52)],
    ])
    this._buildMarker()
  }

  _buildMarker () {
    const mat = new MeshBasicMaterial({ color: 0x7fe3ff, depthTest: false, transparent: true, opacity: 0.95 })
    this.eye = new Mesh(new SphereGeometry(1.2, 10, 8), mat)
    this.eye.renderOrder = 30
    this.pole = new Line(lineGeometry(2), new LineBasicMaterial({ color: 0x7fe3ff, depthTest: false, transparent: true, opacity: 0.8 }))
    this.pole.renderOrder = 30
    this.head = new Line(lineGeometry(2), new LineBasicMaterial({ color: 0x9fe8ff, depthTest: false, transparent: true, opacity: 0.9 }))
    this.head.renderOrder = 30
    this.ring = new Mesh(new RingGeometry(2.6, 3.2, 32), new MeshBasicMaterial({ color: 0x7fe3ff, side: DoubleSide, transparent: true, opacity: 0.8 }))
    this.ring.rotation.x = -Math.PI / 2
    this.ring.renderOrder = 29
    this.group.add(this.eye, this.pole, this.head, this.ring)
  }

  // The tool hands in the Observer (map x, y = -z) and the four parameters.
  set (observer, params) {
    this.active = true
    this.observer = observer
    this.params = params
    this.dirty = true
    this.ready = false
    this.failed = false
    this.loading = true
    this.group.visible = true
    this._detach()
    this._placeMarker()
    this._sync()
  }

  clear () {
    this.active = false
    this.observer = null
    this.params = null
    this.dirty = false
    this.ready = false
    this.failed = false
    this.loading = false
    this.group.visible = false
    this._detach()
    this._sync()
  }

  _sync () {
    this.onStatus?.({ loading: this.loading, ready: this.ready, failed: this.failed, depthDraws: this.depthDraws })
  }

  // Called every frame by the scene manifest, in list order. Preparing the tiles and drawing the depth map only happen
  // while the Observer is new or a parameter changed.
  update () {
    if (!this.active || !this.observer || !this.params) return
    this._placeMarker()
    if (!this.dirty) return
    if (!this.city.buildings.group.visible) { this.loading = false; this.ready = false; this._detach(); this._sync(); return }
    const { x, z } = this.observer
    const prep = this.city.buildings.prepare(x, z, this.params.distance + RANGE_PAD)
    this.meshes = prep.meshes
    if (!prep.ready) {
      this.failed = prep.status === 'degraded'
      this.loading = !this.failed
      this.ready = false
      this._detach()
      this._sync()
      return
    }
    this.failed = false
    this._renderDepth()
    this.dirty = false
    this.loading = false
    this.ready = true
    this._attach()
    this._sync()
  }

  _placeMarker () {
    const { x, z } = this.observer
    const g = this.engine.ground?.heightAt(x, z) ?? 0
    const yaw = this.params.yaw * Math.PI / 180
    const eye = g + this.params.height
    this.eye.position.set(x, eye, z)
    this.pole.geometry.attributes.position.array.set([x, g + 0.2, z, x, eye, z])
    this.pole.geometry.attributes.position.needsUpdate = true
    const fx = Math.sin(yaw); const fz = -Math.cos(yaw)
    this.head.geometry.attributes.position.array.set([x, eye, z, x + fx * 18, eye, z + fz * 18])
    this.head.geometry.attributes.position.needsUpdate = true
    this.ring.position.set(x, g + 0.25, z)
  }

  _renderDepth () {
    const { x, z } = this.observer
    const { height, yaw, hfov, distance } = this.params
    const g = this.engine.ground?.heightAt(x, z) ?? 0
    const eye = g + height
    const vfov = DEFAULT_VFOV
    const aspect = Math.tan(hfov * Math.PI / 360) / Math.tan(vfov * Math.PI / 360)
    const w = clamp(Math.round(DEPTH_H * aspect), DEPTH_MIN_W, DEPTH_MAX_W)
    if (this._rtW !== w) { this.rt.setSize(w, DEPTH_H); this._rtW = w }
    const cam = this.cam
    cam.fov = vfov
    cam.aspect = aspect
    cam.near = NEAR
    cam.far = distance + RANGE_PAD
    cam.position.set(x, eye, z)
    cam.rotation.set(0, -yaw * Math.PI / 180, 0, 'YXZ')
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()

    const u = this.uniforms
    u.get('uObs').value = this.rt.texture
    u.get('uObsProjView').value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    u.get('uObsPos').value.set(x, eye, z)
    u.get('uObsNearFar').value.set(NEAR, cam.far)
    u.get('uFar').value = distance

    // The layer bit is sticky, so a tile loaded for an earlier, wider Observer would still be drawn by this camera and
    // could block a sight line the current range does not contain. Clear every tile first, then light up this range.
    for (const m of this.city.buildings.group.children) m.layers.disable(BLOCKER)
    const saved = []
    const use = m => {
      if (!m) return
      m.layers.enable(BLOCKER)
      if (!m.visible) { saved.push(m); m.visible = true }
    }
    for (const m of this.meshes) use(m)
    use(this.city.land); use(this.city.roads); use(this.city.quays)
    if (this.hero && this.city.buildings.group.visible) use(this.hero)

    const renderer = this.engine.renderer
    const target = renderer.getRenderTarget()
    const clear = renderer.getClearColor(new Color())
    const alpha = renderer.getClearAlpha()
    const override = this.engine.scene.overrideMaterial
    const shadows = renderer.shadowMap.needsUpdate

    renderer.shadowMap.needsUpdate = false
    this.engine.scene.overrideMaterial = this.depthMat
    renderer.setClearColor(0xffffff, 1)
    renderer.setRenderTarget(this.rt)
    renderer.clear()
    renderer.render(this.engine.scene, cam)
    renderer.setRenderTarget(target)
    this.engine.scene.overrideMaterial = override
    renderer.setClearColor(clear, alpha)
    renderer.shadowMap.needsUpdate = shadows
    for (const m of saved) m.visible = false

    this._depth = null
    this.depthDraws++
  }

  _attach () {
    if (this.pass) return
    const effect = new ViewshedEffect(this.engine, this.uniforms)
    this.pass = new EffectPass(this.engine.camera, effect)
    const passes = this.engine.composer.passes
    const at = passes.indexOf(this.engine.gradePass)
    this.engine.composer.addPass(this.pass, at >= 0 ? at + 1 : undefined)
  }

  _detach () {
    if (!this.pass) return
    this.engine.composer.removePass(this.pass)
    this.pass.dispose()
    this.pass = null
  }

  // The same comparison the pass makes, on the CPU, for the checks: true when the Observer's depth map sees this point.
  probe (x, y, z) {
    if (!this.ready) return null
    const cam = this.cam
    const v = new Vector3(x, y, z).applyMatrix4(cam.matrixWorldInverse)
    if (v.z > -NEAR) return null
    const ndc = new Vector3(x, y, z).project(cam)
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return null
    const u = (ndc.x + 1) / 2; const w = (ndc.y + 1) / 2
    const px = Math.min(this.rt.width - 1, Math.max(0, Math.floor(u * this.rt.width)))
    const py = Math.min(this.rt.height - 1, Math.max(0, Math.floor(w * this.rt.height)))
    if (!this._depth || this._depth.length !== this.rt.width * this.rt.height * 4) {
      this._depth = new Uint8Array(this.rt.width * this.rt.height * 4)
      this.engine.renderer.readRenderTargetPixels(this.rt, 0, 0, this.rt.width, this.rt.height, this._depth)
    }
    const i = (py * this.rt.width + px) * 4
    const packed = decode(this._depth, i)
    if (packed >= 0.999999) return null
    const seen = this._linear(packed)
    const bias = BIAS + -v.z * BIAS_PER_M
    return { visible: -v.z <= seen + bias, distance: -v.z, seen }
  }

  _linear (d) {
    const n = NEAR; const f = this.cam.far
    const ndc = d * 2 - 1
    return 2 * n * f / (f + n - ndc * (f - n))
  }
}

// three's unpackRGBAToDepth over a byte buffer.
function decode (buf, i) {
  return buf[i] / 255 + buf[i + 1] / 65025 + buf[i + 2] / 16581375 + buf[i + 3] / 4228250625
}
