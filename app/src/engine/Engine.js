import { addDayClouds } from './day-clouds.js'
// Renderer, physically based sky and the post stack.
// Lighting is the atmosphere model's: sun and sky come from one precomputed Bruneton model, so
// the sky colour, the light on façades and the haze over distance agree at every hour.
import {
  BackSide, Color, HalfFloatType, HemisphereLight, Matrix4, Mesh, MeshBasicMaterial, NoToneMapping, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, SphereGeometry, Vector3, WebGLRenderer, PCFShadowMap,
} from 'three'
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode, VignetteEffect, BrightnessContrastEffect, HueSaturationEffect } from 'postprocessing'
import { AOPass } from './AOPass.js'
import {
  AerialPerspectiveEffect, PrecomputedTexturesLoader, SkyMaterial, SunDirectionalLight,
  getSunDirectionECEF, getMoonDirectionECEF,
} from '@takram/three-atmosphere'
import { worldToECEF, ORIGIN } from './frame.js'
import { nearPlane } from './near.js'
import { SwipeRender } from './swipe-render.js'

const SECOND = 1000

export class Engine {
  constructor (canvas, { quality = 'high', pixelRatio } = {}) {
    this.canvas = canvas
    this.quality = quality
    this.renderer = new WebGLRenderer({
      canvas, antialias: false, stencil: true, depth: true, powerPreference: 'high-performance', logarithmicDepthBuffer: false,
    })
    this.renderer.toneMapping = NoToneMapping
    this.renderer.toneMappingExposure = 3.4
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.pixelRatio = pixelRatio ?? Math.min(window.devicePixelRatio || 1, quality === 'ultra' ? 2 : 1.5)
    this.renderer.setPixelRatio(this.pixelRatio)

    this.scene = new Scene()
    this.camera = new PerspectiveCamera(42, 1, 2, 220000)
    this.camera.position.set(0, 800, 1800)
    this.camera.lookAt(0, 0, 0)
    this.scene.add(this.camera)

    this.date = new Date('2026-10-20T08:20:00Z')       // 16:20 in Guangzhou: warm, long-shadow afternoon
    this.simTime = 0
    this.fixedDt = null
    this.frameListeners = []
    this.preRender = []
    this.stats = { frame: 0, fps: 0, ms: 0 }
    this.shadowInterval = 0.2       // simulated seconds; a moving sun must not re-render a 4096 map on every frame
    this._shadowAge = Infinity

    this.w2e = worldToECEF()
    this.sunDir = new Vector3()
    this.moonDir = new Vector3()
    this.sunWorld = new Vector3()
    this.ground = null             // the Ground query, once loaded (engine/ground.js)
    this.shadowFocus = new Vector3(0, 0, 0)
  }

  async initSky () {
    const r = this.renderer
    const texPath = 'assets/atmosphere'
    const loader = new PrecomputedTexturesLoader({ format: 'binary' }).setType(r)
    this.atmoTex = await new Promise((resolve, reject) => loader.load(texPath, resolve, undefined, reject))

    this.skyMat = new SkyMaterial({ ...this.atmoTex })
    addDayClouds(this.skyMat, this.sunWorld)
    this.skyMat.worldToECEFMatrix.copy(this.w2e)
    this.sky = new Mesh(new PlaneGeometry(2, 2), this.skyMat)
    this.sky.frustumCulled = false
    this.sky.renderOrder = 1000 // use opaque depth to skip hidden sky pixels
    this.scene.add(this.sky)

    this.sunLight = new SunDirectionalLight({ distance: 6000 })
    this.sunLight.transmittanceTexture = this.atmoTex.transmittanceTexture
    this.sunLight.worldToECEFMatrix.copy(this.w2e)
    this.sunLight.castShadow = true
    this.scene.add(this.sunLight)
    this.scene.add(this.sunLight.target)
    // Fill light. By day it lifts shadows that the filtered sky alone leaves nearly black. The sky model goes black
    // after dusk and a city doesn't, so at night it stands for skyglow above and street light bounced up from below.
    this.fill = new HemisphereLight(0xffffff, 0xffffff, 0)
    this.scene.add(this.fill)

    // Ambient and reflections both come from one filtered sky, so glass reflects what lights the street.
    this.envScene = new Scene()
    this.envSky = new Mesh(new PlaneGeometry(2, 2), this.skyMat)
    this.envSky.frustumCulled = false
    this.envScene.add(this.envSky)
    this.envGroundMat = new MeshBasicMaterial({ color: 0x101010, side: BackSide, depthWrite: false })
    const lower = new Mesh(new SphereGeometry(5000, 24, 12, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), this.envGroundMat)
    this.envScene.add(lower)
    this.pmrem = new PMREMGenerator(this.renderer)
    this.envDirty = true
    this.scene.environmentIntensity = 0.85

    const sm = this.renderer.shadowMap
    const size = this.quality === 'low' ? 2048 : 4096
    this.sunLight.shadow.mapSize.set(size, size)
    this.sunLight.shadow.bias = -0.0006
    this.sunLight.shadow.normalBias = 0.8
    this.shadowDirty = true

    this.aerial = new AerialPerspectiveEffect(this.camera, { ...this.atmoTex })
    this.aerial.worldToECEFMatrix.copy(this.w2e)
    this.aerial.correctGeometricError = false
  }

  initPost () {
    const r = this.renderer
    const samples = this.quality === 'low' ? 0 : 4
    this.composer = new EffectComposer(r, { frameBufferType: HalfFloatType, multisampling: samples, stencilBuffer: true, depthBuffer: true })
    this.renderPass = new RenderPass(this.scene, this.camera)
    this.composer.addPass(this.renderPass)

    if (this.quality !== 'low') {
      this.ao = new AOPass(this.camera, { scale: this.quality === 'ultra' ? 1 : 0.5 })
      this.composer.addPass(this.ao)
    }

    this.bloom = new BloomEffect({ intensity: 0.75, luminanceThreshold: 0.92, luminanceSmoothing: 0.2, mipmapBlur: true, radius: 0.72, levels: 7 })
    this.grade = new BrightnessContrastEffect({ brightness: -0.01, contrast: 0.08 })
    this.sat = new HueSaturationEffect({ saturation: 0.14, hue: 0 })
    this.vignette = new VignetteEffect({ darkness: 0.42, offset: 0.32 })
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })
    this.smaa = new SMAAEffect({ preset: SMAAPreset.HIGH })

    this.postPass = new EffectPass(this.camera, this.aerial, this.bloom, this.tone)
    this.composer.addPass(this.postPass)
    this.gradePass = new EffectPass(this.camera, this.sat, this.grade, this.vignette)
    this.composer.addPass(this.gradePass)
    if (samples === 0) this.composer.addPass(new EffectPass(this.camera, this.smaa))
  }

  setSize (w, h) {
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h, false)
    this.composer?.setSize(w, h, false)
    this.onResize?.(w * this.pixelRatio, h * this.pixelRatio)
  }

  addWeather (w) {
    // Weather sits with the atmosphere, before tone mapping, so fog glows and rain catches light correctly.
    const pass = new EffectPass(this.camera, this.aerial, w.effect, this.bloom, this.tone)
    const i = this.composer.passes.indexOf(this.postPass)
    this.composer.removePass(this.postPass)
    this.composer.addPass(pass, i)
    this.postPass = pass
  }

  // Sun position from date/time: real ephemeris at the real location.
  updateSky () {
    getSunDirectionECEF(this.date, this.sunDir)
    getMoonDirectionECEF(this.date, this.moonDir)
    this.skyMat.sunDirection.copy(this.sunDir)
    this.skyMat.moonDirection.copy(this.moonDir)
    this.aerial.sunDirection.copy(this.sunDir)
    this.sunLight.sunDirection.copy(this.sunDir)

    const inv = this._invW2E ?? (this._invW2E = new Matrix4().copy(this.w2e).invert())
    this.sunWorld.copy(this.sunDir).transformDirection(inv)

    // Shadows follow where the camera looks, not the origin, so nearby detail gets the resolution.
    this.shadowFocus.set(this.focus?.x ?? this.camera.position.x, 0, this.focus?.z ?? this.camera.position.z)
    this.sunLight.target.position.copy(this.shadowFocus)
    this.sunLight.target.updateMatrixWorld()
    this.sunLight.update()
    this.sunLight.position.copy(this.shadowFocus).addScaledVector(this.sunWorld, 6000)
    this.sunLight.updateMatrixWorld()
  }

  // Rebuilds the reflection environment when the sun has moved enough to notice.
  updateEnvironment () {
    if (!this.envDirty && this._envSun && this._envSun.dot(this.sunWorld) > 0.9996) return
    this.envDirty = false
    this._envSun = (this._envSun ?? new Vector3()).copy(this.sunWorld)
    // Below the horizon the city reflects itself: dull by day, faintly warm at night.
    const day = Math.max(0, Math.min(1, this.sunWorld.y * 5 + 0.25))
    const sunI = this.sunLight.color.clone().multiplyScalar(this.sunLight.intensity)
    this.envGroundMat.color.setRGB(0.11 * day + 0.012, 0.105 * day + 0.009, 0.095 * day + 0.006)
    const prev = this.envRT
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 20000)
    this.scene.environment = this.envRT.texture
    prev?.dispose()
    void sunI
  }

  // night: 0 (day) to 1 (night). overcast lifts the fill because cloud spreads the sky's light evenly.
  updateFill (night, overcast = 0) {
    const f = this.fill
    f.color.setRGB(0.62 + (0.17 - 0.62) * night, 0.72 + (0.215 - 0.72) * night, 0.9 + (0.33 - 0.9) * night)
    f.groundColor.setRGB(0.2 + 0.04 * night, 0.18 - 0.01 * night, 0.15 - 0.04 * night)
    f.intensity = 0.3 + (0.7 - 0.3) * night + 0.2 * overcast * (1 - night)
  }

  get sunAltitude () { return Math.asin(Math.max(-1, Math.min(1, this.sunWorld.y))) }

  setDate (date) {
    const jump = Math.abs(date - this.date) >= 5 * 60000
    this.date = date
    this.updateSky()
    // Compare with the last rendered map so small increments accumulate.
    if (jump || !this._shadowSun || this._shadowSun.dot(this.sunWorld) < Math.cos(Math.PI / 180) ||
      (this._shadowSun.y > -.02) !== (this.sunWorld.y > -.02)) this.shadowDirty = true
    if (jump) this._shadowAge = this.shadowInterval
  }

  // Tight, camera-scaled shadow frustum. Fine when close, covering the visible city when high.
  updateShadowFrustum () {
    const cam = this.camera
    const alt = Math.max(cam.position.y, 20)
    const span = Math.min(Math.max(alt * 2.6, 350), 7000)
    const sc = this.sunLight.shadow.camera
    const changed = this._lastSpan === undefined || Math.abs(span - this._lastSpan) / this._lastSpan > 0.08 ||
      this._lastCam?.distanceTo(cam.position) > span * 0.08
    if (!changed && !this.shadowDirty) return false
    sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span
    sc.near = 100; sc.far = 13000
    sc.updateProjectionMatrix()
    this._lastSpan = span
    this._lastCam = (this._lastCam ?? cam.position.clone()).copy(cam.position)
    return true
  }

  // Moves the world on by dt without drawing, which is how capture jumps to a moment in the Tour.
  advance (dt) {
    const cam = this.camera
    if (this.simulationPaused?.()) dt = 0
    this.simTime += dt
    this._shadowAge += dt
    for (const fn of this.frameListeners) fn(dt, this.simTime)
    // After the camera has moved for this frame: the near plane scales with height above the ground so 24-bit depth
    // holds up, and comes in for anything close (ADR-0018). nearCap() is the camera holder's own limit.
    cam.near = nearPlane(this.ground, cam.position.x, cam.position.y, cam.position.z, this.nearCap?.(cam.position) ?? Infinity)
    cam.updateProjectionMatrix()
    this.focus = this.focus ?? new Vector3()
    this.updateSky()
    return dt
  }

  setSwipe (session) {
    this.swipe = session
    if (session) this.swipeRender ??= new SwipeRender(this)
    else {
      this.swipeRender?.dispose()
      this.swipeRender = null
    }
  }

  renderFrame (dt) {
    const perf = this.perf
    if (perf) perf.beginFrame()
    dt = this.advance(dt)
    const needShadow = this.updateShadowFrustum()
    this.updateEnvironment()
    // dt 0 is a still frame being settled for capture, which always gets a current map.
    if ((needShadow || this.shadowDirty) && (dt === 0 || this._shadowAge >= this.shadowInterval)) {
      this.renderer.shadowMap.needsUpdate = this.sunWorld.y > -0.02
      this._shadowSun = (this._shadowSun ?? new Vector3()).copy(this.sunWorld)
      this.shadowDirty = false
      this._shadowAge = 0
    }
    const t0 = perf ? performance.now() : 0
    const draw = () => {
      for (const fn of this.preRender) fn()
      this.composer.render(dt)
    }
    if (this.swipe) this.swipeRender.render(dt, this.swipe, draw)
    else draw()
    if (perf) perf.endFrame(performance.now() - t0)
    this.stats.frame++
  }
}

export { SECOND, ORIGIN }
