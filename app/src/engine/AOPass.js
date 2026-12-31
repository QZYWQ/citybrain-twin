// Screen-space ambient occlusion from depth alone: half-res horizon-style sampling, bilateral blur, multiply.
// The radius scales with distance so that it grounds buildings from the air as well as at street level.
import { HalfFloatType, LinearFilter, NearestFilter, RedFormat, ShaderMaterial, Uniform, UnsignedByteType, Vector2, WebGLRenderTarget, Matrix4 } from 'three'
import { Pass } from 'postprocessing'

const FS_VERT = /* glsl */`
  varying vec2 vUv;
  void main () { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }
`

const AO_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tDepth;
  uniform mat4 uInvProj, uProj;
  uniform vec2 uRes;
  uniform float uRadius, uIntensity, uFrame;

  vec3 viewPos (vec2 uv) {
    float z = texture2D(tDepth, uv).x;
    vec4 c = vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    vec4 v = uInvProj * c;
    return v.xyz / v.w;
  }
  float ign (vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

  void main () {
    float z0 = texture2D(tDepth, vUv).x;
    if (z0 >= 1.0) { gl_FragColor = vec4(1.0); return; }
    vec3 P = viewPos(vUv);
    // Normal from the smaller of each pair of depth differences, which avoids halos at silhouettes.
    vec2 e = 1.0 / uRes;
    vec3 dxp = viewPos(vUv + vec2(e.x, 0.0)) - P;
    vec3 dxn = P - viewPos(vUv - vec2(e.x, 0.0));
    vec3 dyp = viewPos(vUv + vec2(0.0, e.y)) - P;
    vec3 dyn = P - viewPos(vUv - vec2(0.0, e.y));
    vec3 dx = abs(dxp.z) < abs(dxn.z) ? dxp : dxn;
    vec3 dy = abs(dyp.z) < abs(dyn.z) ? dyp : dyn;
    vec3 N = normalize(cross(dx, dy));

    float dist = -P.z;
    float r = clamp(dist * 0.045, 1.2, 70.0) * uRadius;
    float proj = uProj[1][1] * 0.5 / max(dist, 0.01);
    float rUv = clamp(r * proj, 0.004, 0.18);

    const int N_S = 14;
    float noise = ign(gl_FragCoord.xy) * 6.2831853;
    float occ = 0.0;
    float weight = 0.0;
    for (int i = 0; i < N_S; i++) {
      float t = (float(i) + 0.5) / float(N_S);
      float ang = noise + float(i) * 2.399963;
      vec2 off = vec2(cos(ang), sin(ang) * uRes.x / uRes.y) * rUv * sqrt(t);
      vec3 S = viewPos(vUv + off);
      vec3 v = S - P;
      float d2 = dot(v, v);
      float falloff = clamp(1.0 - d2 / (r * r), 0.0, 1.0);
      float h = max(dot(N, v) / sqrt(d2 + 1e-4) - 0.08, 0.0);
      occ += h * falloff;
      weight += 1.0;
    }
    float ao = clamp(1.0 - uIntensity * occ / weight, 0.0, 1.0);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`

const BLUR_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tAO, tDepth;
  uniform vec2 uDir;
  uniform float uNear, uFar;
  float lin (float z) { z = z * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
  void main () {
    float d0 = lin(texture2D(tDepth, vUv).x);
    float sum = 0.0, wsum = 0.0;
    for (int i = -4; i <= 4; i++) {
      vec2 uv = vUv + uDir * float(i);
      float d = lin(texture2D(tDepth, uv).x);
      float w = exp(-float(i * i) * 0.12) * exp(-abs(d - d0) / (d0 * 0.02 + 0.3));
      sum += texture2D(tAO, uv).r * w;
      wsum += w;
    }
    float v = sum / max(wsum, 1e-4);
    gl_FragColor = vec4(v, v, v, 1.0);
  }
`

const COMPOSITE_FRAG = /* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tColor, tAO;
  uniform float uStrength;
  void main () {
    vec4 c = texture2D(tColor, vUv);
    float ao = texture2D(tAO, vUv).r;
    gl_FragColor = vec4(c.rgb * mix(1.0, ao, uStrength), c.a);
  }
`

export class AOPass extends Pass {
  constructor (camera, { radius = 1, intensity = 1.9, strength = 0.9, scale = 0.5 } = {}) {
    super('AOPass')
    this.needsSwap = true
    this.needsDepthTexture = true
    this.viewCamera = camera
    this.scale = scale
    this.enabled = true
    const opts = { minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, type: HalfFloatType }
    this.rtA = new WebGLRenderTarget(4, 4, opts)
    this.rtB = new WebGLRenderTarget(4, 4, opts)
    const shared = { depthTest: false, depthWrite: false, vertexShader: FS_VERT }
    this.aoMat = new ShaderMaterial({
      ...shared,
      fragmentShader: AO_FRAG,
      uniforms: {
        tDepth: new Uniform(null), uInvProj: new Uniform(new Matrix4()), uProj: new Uniform(new Matrix4()),
        uRes: new Uniform(new Vector2(4, 4)), uRadius: new Uniform(radius), uIntensity: new Uniform(intensity), uFrame: new Uniform(0),
      },
    })
    this.blurMat = new ShaderMaterial({
      ...shared,
      fragmentShader: BLUR_FRAG,
      uniforms: { tAO: new Uniform(null), tDepth: new Uniform(null), uDir: new Uniform(new Vector2()), uNear: new Uniform(1), uFar: new Uniform(1000) },
    })
    this.compMat = new ShaderMaterial({
      ...shared,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: { tColor: new Uniform(null), tAO: new Uniform(null), uStrength: new Uniform(strength) },
    })
    this.fullscreenMaterial = this.aoMat
  }

  setDepthTexture (depthTexture) {
    this.depthTexture = depthTexture
  }

  setSize (w, h) {
    const W = Math.max(4, Math.floor(w * this.scale)); const H = Math.max(4, Math.floor(h * this.scale))
    this.rtA.setSize(W, H)
    this.rtB.setSize(W, H)
    this.aoMat.uniforms.uRes.value.set(W, H)
    this.res = [W, H]
  }

  render (renderer, inputBuffer, outputBuffer) {
    if (!this.depthTexture) return
    const cam = this.viewCamera
    const a = this.aoMat.uniforms
    a.tDepth.value = this.depthTexture
    a.uProj.value.copy(cam.projectionMatrix)
    a.uInvProj.value.copy(cam.projectionMatrixInverse)

    this.fullscreenMaterial = this.aoMat
    renderer.setRenderTarget(this.rtA)
    renderer.render(this.scene, this.camera)

    const b = this.blurMat.uniforms
    b.tDepth.value = this.depthTexture
    b.uNear.value = cam.near
    b.uFar.value = cam.far
    this.fullscreenMaterial = this.blurMat

    b.tAO.value = this.rtA.texture
    b.uDir.value.set(1.5 / this.res[0], 0)
    renderer.setRenderTarget(this.rtB)
    renderer.render(this.scene, this.camera)

    b.tAO.value = this.rtB.texture
    b.uDir.value.set(0, 1.5 / this.res[1])
    renderer.setRenderTarget(this.rtA)
    renderer.render(this.scene, this.camera)

    const c = this.compMat.uniforms
    c.tColor.value = inputBuffer.texture
    c.tAO.value = this.rtA.texture
    this.fullscreenMaterial = this.compMat
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer)
    renderer.render(this.scene, this.camera)
  }
}
