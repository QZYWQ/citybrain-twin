import { westRail, eastRail, outerWalk } from './axis-sites.js'
// The scheduled Pearl River celebration is simulated. Particle trajectories are evaluated on the GPU
// in both the main and planar reflection passes, using one immutable buffer and the same clock.
import { AdditiveBlending, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, Points, ShaderMaterial, Vector4 } from 'three'

const PALETTE = [
  [1, .53, .055], // gold willow
  [1, .065, .032], // vermilion
  [.025, .65, 1], // cyan blue
  [.66, .055, 1], // violet magenta
]
const CUES = [
  // Launch time, river x/z, height, palette, and burst radius scale.
  [74.58, 850, 117, 182, 0, .76], [75.01, 80, -162, 273, 2, 1.05],
  [75.94, 230, -25, 365, 3, 1.20], [76.62, 940, 155, 213, 1, .72],
  [77.33, -140, -90, 215, 0, 1.10], [77.66, 680, -128, 263, 2, .80],
  [78.29, 906, 82, 302, 3, .74], [78.45, 1080, 108, 158, 1, .53],
  [79.18, 910, 160, 184, 1, .78], [79.24, 90, -168, 303, 2, 1.28],
  [79.40, 215, -2, 370, 3, 1.12], [79.64, 650, -125, 165, 0, .98],
  [81.38, 972, 145, 233, 0, .74], [81.70, -100, -74, 221, 1, 1.08],
  [82.13, 520, -173, 306, 2, 1.05], [82.52, 925, 65, 292, 3, .72],
  [83.92, 1010, 149, 175, 2, .70], [83.93, 360, -25, 341, 3, 1.07],
  [84.10, -136, -104, 267, 0, 1.35], [84.48, 688, -147, 162, 1, .74],
]

export function celebrationOn (t, night) {
  return t >= 72 && t < 88 && night > .7
}

function sparkGeometry () {
  const source = [], direction = [], cue = [], tint = []
  let seed = 137
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  for (const [at, x, z, apex, palette, scale] of CUES) {
    const color = PALETTE[palette]
    const willow = palette === 0
    const rise = 1.05 + apex / 850
    for (let i = 0; i < 180; i++) {
      const rocket = i < 24
      const u = 1 - 2 * random()
      const phi = random() * Math.PI * 2
      const r = Math.sqrt(1 - u * u)
      const speed = (49 + random() * 61) * scale * (willow ? 1.12 : 1)
      source.push(x, apex, z)
      direction.push(Math.cos(phi) * r * speed, u * speed * (willow ? .74 : 1), Math.sin(phi) * r * speed)
      cue.push(at, rise, rocket ? -i / 24 : random(), (willow ? 2.72 : 1.88) + random() * .53)
      tint.push(...color)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(source, 3))
  geo.setAttribute('velocity', new Float32BufferAttribute(direction, 3))
  geo.setAttribute('cue', new Float32BufferAttribute(cue, 4))
  geo.setAttribute('tint', new Float32BufferAttribute(tint, 3))
  return geo
}

const SPARK_VERT = /* glsl */`
  uniform float filmTime, viewport;
  attribute vec3 velocity, tint;
  attribute vec4 cue;
  varying vec3 color;
  varying float gain;
  void main () {
    float age = filmTime - cue.x;
    float burst = age - cue.y;
    vec3 p = position;
    float size;
    if (cue.z <= 0.0) {
      float trail = -cue.z;
      float flying = (age - trail * .28) / cue.y;
      float height = 1.0 - pow(1.0 - clamp(flying, 0.0, 1.0), 1.45);
      p.y = mix(2.0, p.y, height);
      p.xz += velocity.xz * trail * .09 + vec2(-14.0, 7.0) * (1.0-height);
      gain = step(0.0, flying) * (1.0 - smoothstep(0.0, .18, burst)) * pow(1.0-trail, 1.45) * 2.1;
      color = mix(tint, vec3(1.0, .61, .25), .26);
      size = mix(2.2, 4.8, 1.0-trail);
    } else {
      float t = max(burst, 0.0);
      float travelled = (1.0 - exp(-.86 * t)) / .86;
      p += velocity * travelled + vec3(t * 4.0, -19.0*t*t, 0);
      float decay = pow(1.0 - clamp(t / cue.w, 0.0, 1.0), 1.55);
      float sparkle = .54 + .46 * sin(cue.z * 383.0 + t * (17.0 + 11.0*cue.z));
      // Fade in as the sparks separate, so additive cores stay distinct under HDR bloom.
      float ignition = smoothstep(.02, .25, burst);
      gain = ignition * decay * mix(1.0, .48 + .52 * sparkle, smoothstep(.13, .61, t)) * 2.8;
      color = mix(tint, vec3(1.0, .72, .43), .055 + .13 * exp(-t * 5.0));
      size = mix(2.7, 5.2, cue.z);
    }
    if (gain < .008 || p.y < 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 1.0;
    } else {
      vec4 view = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * view;
      gl_PointSize = clamp(size * viewport * projectionMatrix[1][1] / (-2.0 * view.z), 1.3, 25.0);
    }
  }
`
const SPARK_FRAG = /* glsl */`
  varying vec3 color;
  varying float gain;
  void main () {
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r = dot(uv, uv);
    if (r > 1.0) discard;
    float core = exp(-r * 5.0) * (1.0 - smoothstep(.66, 1.0, r));
    gl_FragColor = vec4(color * gain, core);
  }
`

// Rails follow the shipped bridge decks in scene coordinates. Their simulated light travels
// along the deck, and is rendered in the same river mirror as the physical deck.
const RAILS = [westRail, eastRail, outerWalk]

function bridgeLights (clock) {
  const positions = [], uv = [], indices = []
  for (const [rail, line] of RAILS.entries()) {
    let along = 0
    for (let i = 0; i < line.length; i++) {
      const [x, y, z] = line[i]
      const index = positions.length / 3
      if (i) {
        const prev = line[i - 1]
        along += Math.hypot(x - prev[0], z - prev[2])
        indices.push(index - 2, index - 1, index, index, index - 1, index + 1)
      }
      positions.push(x, y, z, x, y + 1.75, z)
      uv.push(along + rail * 52, 0, along + rail * 52, 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  const material = new ShaderMaterial({
    uniforms: { filmTime: clock }, side: DoubleSide, depthWrite: false,
    transparent: true, blending: AdditiveBlending,
    vertexShader: `varying vec2 rail; void main () {
      rail = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
    fragmentShader: `uniform float filmTime; varying vec2 rail; void main () {
      float wave = sin(rail.x * .043 - filmTime * 3.2) * .5 + .5;
      float crest = pow(wave, 5.0);
      vec3 color = mix(vec3(1.0, .29, .09), vec3(.06, .72, .95), wave);
      gl_FragColor = vec4(color * (.65 + crest * 3.0), sin(rail.y * 3.14159));
    }`,
  })
  return new Mesh(geometry, material)
}

export class NightCelebration {
  constructor (scene, { mirror, tower }) {
    this.clock = { value: 0 }
    this.viewport = { value: 1 }
    this.group = new Group()
    this.group.name = 'simulated-pearl-river-celebration'
    this.group.visible = false
    this.mirror = mirror
    this.tower = tower
    const sparks = new Points(sparkGeometry(), new ShaderMaterial({
      uniforms: { filmTime: this.clock, viewport: this.viewport },
      vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    }))
    const viewport = new Vector4()
    sparks.frustumCulled = false
    sparks.onBeforeRender = renderer => { this.viewport.value = renderer.getCurrentViewport(viewport).w }
    this.group.add(bridgeLights(this.clock), sparks)
    scene.add(this.group)
  }

  update (t, night) {
    const on = celebrationOn(t, night)
    this.group.visible = on
    this.clock.value = on ? t : 0
    this.mirror.value = on ? 1 : 0
    this.tower.value = on ? t : -1
  }

  stop () { this.update(0, 0) }
}
