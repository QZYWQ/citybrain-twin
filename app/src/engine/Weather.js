// Weather in post: rain streaks and fog from depth, wet or snowy surfaces through shared uniforms.
import { Uniform, Vector3 } from 'three'
import { Effect, BlendFunction, EffectAttribute } from 'postprocessing'
import { shared } from '../materials/building.js'

// Function definitions take no space before the bracket: the effect compiler's renamer pattern-matches them.
const FRAG = /* glsl */`
  uniform float uFog, uRain, uSnowFall, uOvercast, uTimeW, uNightW, uCamNear, uCamFar;
  uniform vec3 uFogColor;

  float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

  // One layer of falling streaks: columns of random offset, stretched along the fall direction.
  float streaks(vec2 uv, float scale, float speed, float slant, float seed) {
    uv.x += uv.y * slant;
    vec2 g = vec2(uv.x * scale, uv.y * scale * 0.12 + uTimeW * speed);
    vec2 id = floor(g);
    vec2 f = fract(g);
    float r = h21(id + seed);
    if (r < 0.62) return 0.0;
    float x = abs(f.x - 0.5 - (r - 0.8));
    float line = smoothstep(0.08, 0.0, x);
    float head = smoothstep(0.0, 0.6, f.y) * smoothstep(1.0, 0.75, f.y);
    return line * head * r;
  }

  float flakes(vec2 uv, float scale, float speed, float seed) {
    vec2 g = uv * scale;
    g.y += uTimeW * speed;
    g.x += sin(uTimeW * 0.6 + g.y * 0.4 + seed) * 0.5;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float r = h21(id + seed);
    if (r < 0.7) return 0.0;
    vec2 o = (vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5) * 0.6;
    return smoothstep(0.1, 0.0, length(f - o));
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    float sceneDepth = readDepth(uv);
    vec3 c = inputColor.rgb;
    float sky = step(0.99999, sceneDepth);
    // Metres along the view axis. The near plane moves with altitude, so these uniforms are set every frame.
    float dist = (uCamNear * uCamFar) / (uCamFar - sceneDepth * (uCamFar - uCamNear));
    // Diffuse haze softens the textured cloud deck: a soft grey, dark at night, a little brighter overhead.
    vec3 cloud = uFogColor * mix(1.0, 0.035, uNightW) * mix(0.86, 1.1, smoothstep(0.35, 1.0, uv.y));
    if (uOvercast > 0.001) {
      float l = dot(c, vec3(0.3, 0.59, 0.11));
      c = mix(c, vec3(l) * vec3(0.84, 0.89, 0.96), uOvercast * 0.72);
      c = mix(c, cloud, sky * smoothstep(0.0, 0.5, uOvercast) * mix(.48, 1., uNightW));
    }
    if (uFog > 0.001) {
      // Visibility is about 2 km in full fog. The foreground stays clear, and far buildings dissolve into the cloud.
      float amt = 1.0 - exp(-pow(dist * uFog / 2000.0, 1.7));
      c = mix(c, cloud, clamp(amt, 0.0, 1.0));
    }
    if (uRain > 0.001) {
      float r = streaks(uv, 90.0, 5.2, 0.12, 1.0) * 0.55 + streaks(uv, 150.0, 7.0, 0.14, 7.0) * 0.32 + streaks(uv, 240.0, 9.0, 0.16, 11.0) * 0.2;
      c += vec3(0.55, 0.62, 0.72) * r * uRain * 0.16;
    }
    if (uSnowFall > 0.001) {
      float s = flakes(uv, 22.0, 0.42, 1.0) * 0.8 + flakes(uv, 44.0, 0.62, 5.0) * 0.5 + flakes(uv, 80.0, 0.8, 9.0) * 0.3;
      c += vec3(0.9, 0.95, 1.0) * s * uSnowFall * 0.4;
    }
    outputColor = vec4(c, inputColor.a);
  }
`

export class WeatherEffect extends Effect {
  constructor () {
    super('WeatherEffect', FRAG, {
      blendFunction: BlendFunction.SRC,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map([
        ['uFog', new Uniform(0)], ['uRain', new Uniform(0)], ['uSnowFall', new Uniform(0)], ['uOvercast', new Uniform(0)],
        ['uTimeW', new Uniform(0)], ['uNightW', new Uniform(0)], ['uCamNear', new Uniform(1)], ['uCamFar', new Uniform(1000)],
        ['uFogColor', new Uniform(new Vector3(0.27, 0.3, 0.335))],
      ]),
    })
  }
}

const PRESETS = {
  clear: { fog: 0, rain: 0, snow: 0, over: 0, wet: 0, surf: 0 },
  overcast: { fog: 0, rain: 0, snow: 0, over: 1, wet: 0.15, surf: 0 },
  rain: { fog: 0.45, rain: 1, snow: 0, over: 0.85, wet: 1, surf: 0 },
  fog: { fog: 1, rain: 0, snow: 0, over: 0.6, wet: 0.2, surf: 0 },
  snow: { fog: 0.3, rain: 0, snow: 1, over: 0.5, wet: 0, surf: 1 },
}

export class Weather {
  constructor (engine) {
    this.engine = engine
    this.effect = new WeatherEffect()
    this.cur = { ...PRESETS.clear }
    this.from = { ...PRESETS.clear }
    this.to = { ...PRESETS.clear }
    this.k = 1
    this.kind = 'clear'
  }

  set (kind, { immediate = false } = {}) {
    if (!PRESETS[kind]) return
    this.kind = kind
    this.from = { ...this.cur }
    this.to = { ...PRESETS[kind] }
    this.k = immediate ? 1 : 0
    if (immediate) Object.assign(this.cur, this.to)
  }

  update (dt, t) {
    if (this.k < 1) {
      this.k = Math.min(1, this.k + dt / 2.5)
      for (const key in this.cur) this.cur[key] = this.from[key] + (this.to[key] - this.from[key]) * this.k
    }
    this.apply(t)
  }

  apply (t, weather = this.cur) {
    const u = this.effect.uniforms
    u.get('uFog').value = weather.fog
    u.get('uRain').value = weather.rain
    u.get('uSnowFall').value = weather.snow
    u.get('uOvercast').value = weather.over
    u.get('uTimeW').value = t
    u.get('uNightW').value = shared.uNight.value
    const e = this.engine
    if (e.skyMat) {
      e.skyMat.uniforms.cloudTime.value = t
      e.skyMat.uniforms.cloudCover.value = weather.over
    }
    u.get('uCamNear').value = e.camera.near
    u.get('uCamFar').value = e.camera.far
    // Under cloud the sun stops casting and the sky does the lighting.
    // Below the horizon it casts nothing. Left on, a sun under the ground would still light vertical walls.
    const up = Math.max(0, Math.min(1, (e.sunWorld.y + 0.02) / 0.05))
    e.sunLight.intensity = (1 - 0.85 * weather.over) * up
    e.scene.environmentIntensity = 0.85 + 0.75 * weather.over
    shared.uWet.value = weather.wet
    shared.uSnow.value = weather.surf
  }
}
