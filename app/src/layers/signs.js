// Markers a Guided Tour puts in the scene: a glowing ring on the ground where a Walk leg ends, with a soft beam of
// light over it so it can be found from a distance.
//
// The beam is a landmark, not scenery: it has to read from 100 m away and must not become a wall of light across the
// street when the visitor is standing next to it. It therefore tapers to half its radius at the top and fades out as
// the camera closes in (2026-11-20; at 39.7 m it used to cover 16% of the frame's width for its full 26 m height).
import { AdditiveBlending, CylinderGeometry, DoubleSide, Group, Mesh, RingGeometry, ShaderMaterial, Vector3 } from 'three'

const RING_FRAG = /* glsl */`
  uniform float uTime;
  varying vec2 vUv;
  void main () {
    float r = length(vUv - 0.5) * 2.0;                    // 0 inside edge .. 1 outer edge of the ring geometry
    float band = smoothstep(0.62, 0.8, r) * (1.0 - smoothstep(0.86, 1.0, r));
    float pulse = 0.65 + 0.35 * sin(uTime * 3.2);
    gl_FragColor = vec4(vec3(0.35, 0.85, 1.0) * band * pulse * 1.6, band);
  }
`
const BEAM_FRAG = /* glsl */`
  uniform float uTime;
  uniform float uFade;
  varying vec2 vUv;
  void main () {
    // vUv.y is 0 at the top of the cylinder and 1 at its foot: the glow sits on the ground.
    float a = (1.0 - vUv.y) * (1.0 - vUv.y) * 0.55 * (0.8 + 0.2 * sin(uTime * 3.2)) * uFade;
    gl_FragColor = vec4(vec3(0.25, 0.75, 1.0) * a * 0.55, a);
  }
`
const VERT = /* glsl */`
  varying vec2 vUv;
  void main () { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`

const BEAM_H = 26            // m the beam stands above the ring
// m from the camera: the beam has faded out at the low end and is at full strength past the high end. The ring on
// the ground is the goal the visitor steps into; the beam is only for finding the place from up the street.
const NEAR_FADE = [38, 72]

export class Signs {
  constructor (engine) {
    this.uTime = { value: 0 }
    this.uFade = { value: 1 }
    this.engine = engine
    this._flat = new Vector3()
    const mat = (frag, extra = {}) => new ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: { uTime: this.uTime, ...extra }, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide })
    this.group = new Group()
    this.group.visible = false
    const ring = new Mesh(new RingGeometry(0.01, 1, 64, 1), mat(RING_FRAG))
    // RingGeometry's uv runs 0..1 across its square, so the shader measures radius from the centre.
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.06
    this.ring = ring
    // Half the radius at the top: the same footprint on the ground, without a cylinder wall at eye height.
    const beam = new Mesh(new CylinderGeometry(0.5, 1, 1, 32, 1, true), mat(BEAM_FRAG, { uFade: this.uFade }))
    beam.position.y = 0.5
    this.beam = beam
    this.group.add(ring, beam)
    engine.scene.add(this.group)
  }

  // A goal of radius r on the ground at (x, y, z), or none.
  goal (g) {
    this.group.visible = !!g
    if (!g) return
    this.group.position.set(g.x, g.y, g.z)
    this.ring.scale.set(g.r, g.r, 1)
    this.beam.scale.set(g.r * 0.7, BEAM_H, g.r * 0.7)
    this.beam.position.y = BEAM_H / 2
    this._fade()
  }

  // How solid the beam is at the camera's distance: a landmark from far off, gone once it would be in the way.
  _fade () {
    const cam = this.engine?.camera
    if (!cam || !this.group.visible) { this.uFade.value = 1; return }
    const d = cam.position.distanceTo(this._flat.copy(this.group.position).setY(cam.position.y))
    const t = (d - NEAR_FADE[0]) / (NEAR_FADE[1] - NEAR_FADE[0])
    this.uFade.value = Math.max(0, Math.min(1, t))
  }

  update (t, camera) {
    this.uTime.value = t
    this._fade()
  }
}
