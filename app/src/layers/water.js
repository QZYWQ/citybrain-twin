// River and ponds: true planar reflection (the skyline really is in the water), wind ripples, sun glitter.
import {
  Color, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, PerspectiveCamera, Plane, RepeatWrapping,
  ShaderMaterial, Vector3, WebGLRenderTarget, DataTexture, RGBAFormat, UnsignedByteType,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { shared } from '../materials/building.js'

// Tileable normal map, built once from a sum of directional waves.
function rippleTexture (size = 256) {
  const data = new Uint8Array(size * size * 4)
  const waves = []
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 44; i++) {
    const a = rnd() * Math.PI * 2
    const f = 1 + Math.floor(rnd() * 13)
    waves.push({ kx: Math.round(Math.cos(a) * f), ky: Math.round(Math.sin(a) * f), p: rnd() * 6.28, amp: 1 / (f * 0.7 + 1) })
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0; let dy = 0
      const u = x / size * Math.PI * 2; const v = y / size * Math.PI * 2
      for (const w of waves) {
        const c = Math.cos(w.kx * u + w.ky * v + w.p) * w.amp
        dx += w.kx * c
        dy += w.ky * c
      }
      const nx = -dx * 0.045; const ny = -dy * 0.045
      const l = Math.hypot(nx, ny, 1)
      const i = (x + y * size) * 4
      data[i] = (nx / l * 0.5 + 0.5) * 255
      data[i + 1] = (ny / l * 0.5 + 0.5) * 255
      data[i + 2] = (1 / l * 0.5 + 0.5) * 255
      data[i + 3] = 255
    }
  }
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  t.wrapS = t.wrapT = RepeatWrapping
  t.minFilter = LinearMipmapLinearFilter
  t.magFilter = LinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

const vert = /* glsl */`
  attribute float _shore;
  varying vec3 vW;
  varying vec4 vClip;
  varying float vShore;
  void main () {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vShore = _shore;
    vClip = projectionMatrix * viewMatrix * w;
    gl_Position = vClip;
  }
`
const frag = /* glsl */`
  precision highp float;
  uniform sampler2D uRipple, uReflect;
  uniform vec3 uSunDir, uSunColor, uSkyColor, uDeep, uSilt, uFoam;
  uniform float uTime, uNight, uWind, uWet, uSnow, uCelebration;
  varying vec3 vW;
  varying vec4 vClip;
  varying float vShore;

  float hash12 (vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float noise (vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  // One octave of the tileable ripple map, k tiles a metre, as a slope (x, z). It fades out once a pixel spans a fair part of
  // its finest wave, so a far or grazing river smooths over instead of aliasing into noise.
  vec2 octave (vec2 p, float k, vec2 drift) {
    vec2 q = p * k + drift * uTime;
    float foot = max(length(dFdx(q)), length(dFdy(q)));
    return (texture2D(uRipple, q).xy * 2.0 - 1.0) * (1.0 - smoothstep(0.03, 0.14, foot));
  }

  void main () {
    vec3 V = cameraPosition - vW;
    float dist = length(V);
    V /= dist;
    vec2 p = vW.xz;
    float t = uTime;

    // Swell, wind waves, chop riding the current east, and fine ripples near the camera.
    vec2 slope = octave(p, 0.024, vec2(0.010, 0.006)) * 0.7 + octave(p, 0.067, vec2(-0.016, 0.021)) * 0.8
      + octave(p, 0.18, vec2(0.05, -0.032)) * 0.6 + octave(p, 0.55, vec2(-0.085, -0.06)) * 0.35;
    float amp = (0.2 + 0.22 * uWind) * mix(1.0, .42, uCelebration);
    vec3 N = normalize(vec3(slope.x * amp, 1.0, slope.y * amp));

    // Fresnel: the water's own colour looking down at it, the sky and the city as the view flattens out.
    float cosT = clamp(dot(N, V), 0.0, 1.0);
    float F = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);

    vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
    // Stretch reflections vertically like real water, and keep near-shore distortion small.
    vec2 dist2 = N.xz * vec2(0.035, 0.14) * clamp(90.0 / (dist * 0.05 + 40.0), 0.25, 1.0);
    // The mirror camera's image is flipped left to right, and a point on the water keeps its height in it.
    vec2 ruv = vec2(1.0 - uv.x, uv.y) + dist2;
    float smear = 0.004 + 0.008 * clamp(length(slope) * amp, 0.0, 1.0);
    vec3 refl = texture2D(uReflect, ruv).rgb * 0.28;
    refl += (texture2D(uReflect, ruv + vec2(0.0, smear)).rgb + texture2D(uReflect, ruv - vec2(0.0, smear)).rgb) * 0.22;
    refl += (texture2D(uReflect, ruv + vec2(0.0, smear * 2.3)).rgb + texture2D(uReflect, ruv - vec2(0.0, smear * 2.3)).rgb) * 0.14;

    // The Pearl River is opaque with silt: an olive body, browner in slow plumes that drift downstream, and browner
    // still along the banks, where the current stirs the bed. Metres from the bank come from the mesh (pipeline/04_ground.py).
    float bank = vShore * 90.0;
    vec2 down = vec2(0.6, 0.0) * t;
    float plume = noise((p - down) * 0.0045) * 0.62 + noise((p - down * 1.7) * 0.019) * 0.38;
    float silt = clamp(0.2 + 0.75 * plume + 0.35 * (1.0 - smoothstep(0.0, 50.0, bank)), 0.0, 1.0);
    vec3 body = mix(uDeep, uSilt, silt);

    // Light scattered back by the silt: sky from above, sun by how much each wave faces it; against the sun, light comes
    // through the wave crests.
    float sunUp = clamp(uSunDir.y * 2.2 + 0.1, 0.0, 1.0);
    vec3 ambient = uSkyColor * 0.9;
    float facing = clamp(dot(N, uSunDir) / max(uSunDir.y, 0.08), 0.0, 2.0);
    vec3 scatter = body * (ambient * (0.75 + 0.25 * N.y) + uSunColor * sunUp * 0.3 * mix(1.0, facing, 0.6));
    vec2 sunH = normalize(uSunDir.xz + 1e-4);
    float against = pow(max(dot(normalize(-V.xz + 1e-4), sunH), 0.0), 3.0);
    scatter += body * uSunColor * sunUp * against * clamp(length(slope) * amp * 2.0, 0.0, 1.0) * 0.45;

    // The bank: water in the quay's shadow, darkest right at the wall. Metres from the bank only mean that where they change
    // across the water: some triangles have all three corners on the bank (most ponds; the pipeline adds no points inside),
    // and there the shadow and the foam below stay off. A true distance changes a metre a metre; there it's near nothing.
    float shoreReal = smoothstep(0.1, 0.3, fwidth(bank) / max(fwidth(p.x) + fwidth(p.y), 1e-4));
    float nearWall = (1.0 - smoothstep(0.0, 8.0, bank)) * shoreReal;
    scatter *= 1.0 - 0.35 * nearWall;

    vec3 color = mix(scatter, refl, max(F, .37 * uCelebration));

    // Sun glitter.
    vec3 Ng = normalize(vec3(slope.x * amp * 2.2, 1.0, slope.y * amp * 2.2));
    vec3 H = normalize(V + uSunDir);
    float spec = pow(max(dot(Ng, H), 0.0), 520.0);
    color += uSunColor * spec * 9.0 * clamp(uSunDir.y * 8.0, 0.0, 1.0);

    // Broken, dirty foam where wavelets lap at the wall and fall back. Fades as it narrows below a pixel or two.
    float lap = 0.5 + 0.5 * sin(t * 1.3 + noise(p * 0.08) * 6.28);
    float reach = 0.5 + 1.5 * lap * noise(p * 0.23 + t * 0.05);
    float foam = (1.0 - smoothstep(reach * 0.4, reach, bank)) * smoothstep(0.35, 0.75, noise(p * 0.9 + vec2(t * 0.3, 0.0)));
    foam *= (1.0 - smoothstep(0.6, 2.0, fwidth(bank))) * shoreReal;
    color = mix(color, uFoam * (ambient + uSunColor * sunUp * 0.35), foam * 0.6);

    // Rain roughens the surface: reflections go dull.
    if (uWet > 0.001) color = mix(color, ambient * body * 2.0 + refl * 0.3, uWet * 0.5);

    gl_FragColor = vec4(color, 1.0);
  }
`

export class Water {
  constructor (engine, { level = 0.6, resolutionScale = 0.5 } = {}) {
    this.engine = engine
    this.level = level
    this.scale = resolutionScale
    this.rt = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 0, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true })
    this.rtCam = new PerspectiveCamera()
    this.material = new ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        uRipple: { value: rippleTexture() },
        uReflect: { value: this.rt.texture },
        uSunDir: { value: new Vector3(0, 1, 0) },
        uSunColor: { value: new Color(1, 1, 1) },
        uSkyColor: { value: new Color(0.2, 0.3, 0.4) },
        uDeep: { value: new Color(0.036, 0.042, 0.031) },
        uSilt: { value: new Color(0.062, 0.056, 0.035) },
        uFoam: { value: new Color(0.5, 0.47, 0.4) },
        uTime: shared.uTime,
        uNight: shared.uNight,
        uWet: shared.uWet,
        uSnow: shared.uSnow,
        uWind: { value: 0.4 },
        uCelebration: { value: 0 },
      },
    })
    this.reflectionEnabled = true
    this.hideInReflection = []
    this.reflectPlane = new Plane(new Vector3(0, 1, 0), -level)
  }

  // Register an Object3D to skip during the planar reflection pass; returns an idempotent release handle.
  excludeFromReflection (object3d) {
    if (!object3d) return () => {}
    if (!this.hideInReflection.includes(object3d)) this.hideInReflection.push(object3d)
    let released = false
    return () => {
      if (released) return
      released = true
      const i = this.hideInReflection.indexOf(object3d)
      if (i >= 0) this.hideInReflection.splice(i, 1)
    }
  }

  async load (url) {
    const g = await new GLTFLoader().loadAsync(url)
    this.mesh = g.scene.children[0]
    this.mesh.removeFromParent()
    this.mesh.material = this.material
    this.mesh.frustumCulled = false
    this.engine.scene.add(this.mesh)
    return this
  }

  // Sun and sky on the water follow the atmosphere model every frame.
  update () {
    const e = this.engine
    const u = this.material.uniforms
    u.uSunDir.value.copy(e.sunWorld)
    u.uSunColor.value.copy(e.sunLight.color).multiplyScalar(e.sunLight.intensity)
    const day = Math.max(0, Math.min(1, e.sunWorld.y * 4 + 0.2))
    u.uSkyColor.value.setRGB(0.02 + 0.2 * day, 0.03 + 0.28 * day, 0.05 + 0.38 * day)
  }

  setSize (w, h) {
    this.rt.setSize(Math.max(4, Math.floor(w * this.scale)), Math.max(4, Math.floor(h * this.scale)))
  }

  // Mirror the camera in the water plane and render the scene into a texture, clipped at the surface.
  render (renderer, scene, camera) {
    if (!this.reflectionEnabled) return
    const lvl = this.level
    const cam = this.rtCam
    camera.updateMatrixWorld()
    const pos = camera.position
    if (pos.y < lvl) return
    cam.fov = camera.fov; cam.aspect = camera.aspect; cam.near = camera.near; cam.far = camera.far
    cam.position.set(pos.x, 2 * lvl - pos.y, pos.z)
    const dir = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
    dir.y *= -1; up.y *= -1
    cam.up.copy(up)
    cam.lookAt(cam.position.clone().add(dir))
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()

    const hidden = []
    this.mesh.visible = false
    for (const o of this.hideInReflection) { if (o.visible) { hidden.push(o); o.visible = false } }
    const sm = renderer.shadowMap.autoUpdate
    const needs = renderer.shadowMap.needsUpdate
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = false
    const clip = renderer.clippingPlanes
    const prevLocal = renderer.localClippingEnabled
    renderer.clippingPlanes = [new Plane(new Vector3(0, 1, 0), -lvl + 0.15)]
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(this.rt)
    renderer.clear()
    renderer.render(scene, cam)
    renderer.setRenderTarget(prev)
    renderer.clippingPlanes = clip
    renderer.localClippingEnabled = prevLocal
    renderer.shadowMap.autoUpdate = sm
    renderer.shadowMap.needsUpdate = needs
    this.mesh.visible = true
    for (const o of hidden) o.visible = true
  }
}
