// Canton Tower: white lattice by day; by night the real tower's LED skin, a colour wave climbing its waist.
import { MeshStandardMaterial } from 'three'
import { shared } from './building.js'

export function createHeroMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.5, envMapIntensity: 1.1 })
  const showClock = m.userData.celebration = { value: -1 }
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, { uCelebration: showClock })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _height; attribute float _kind; varying float vH; flat varying float vKindH; varying vec3 vWH;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = _height; vKindH = _kind; vWH = (modelMatrix * vec4(position, 1.0)).xyz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vH; flat varying float vKindH; varying vec3 vWH; uniform float uNight; uniform float uTime; uniform float uCelebration;')
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        float k = floor(vKindH + 0.5);
        vec3 alb = vec3(0.78, 0.8, 0.82);
        float rg = 0.42, mt = 0.5;
        if (k > 0.5 && k < 1.5) { alb = vec3(0.32, 0.33, 0.35); rg = 0.7; mt = 0.1; }
        if (k > 1.5 && k < 2.5) {
          // Enclosed floors: dark glass with floor bands.
          float band = smoothstep(0.38, 0.5, abs(fract(vH / 4.6) - 0.5));
          alb = mix(vec3(0.03, 0.05, 0.07), vec3(0.3), band);
          rg = mix(0.08, 0.6, band); mt = mix(0.92, 0.1, band);
        }
        if (k > 2.5) { alb = vec3(0.84, 0.85, 0.86); rg = 0.35; mt = 0.6; }
        diffuseColor.rgb = alb;
      `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rg;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mt;')
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        if (uNight > 0.01) {
          float wave = vH / 60.0 - uTime * 0.28;
          vec3 c1 = vec3(1.0, 0.18, 0.5), c2 = vec3(0.2, 0.55, 1.0), c3 = vec3(0.65, 0.2, 1.0);
          vec3 led = mix(mix(c1, c2, 0.5 + 0.5 * sin(wave * 6.28)), c3, 0.5 + 0.5 * sin(wave * 3.1 + 1.0));
          float gain = k < 0.5 ? 2.6 : k > 2.5 ? 1.6 : k > 1.5 ? 0.25 : 0.06;
          totalEmissiveRadiance += led * gain * uNight * 0.2;
          if (uCelebration >= 0.0 && (k < 0.5 || k > 2.5)) {
            float crest = pow(0.5 + 0.5 * sin(vH * 0.082 - uCelebration * 3.4), 10.0);
            vec3 pulse = mix(vec3(0.05, 0.62, 0.96), vec3(1.0, 0.21, 0.31), 0.5 + 0.5 * sin(uCelebration * 1.15 - vH * 0.012));
            totalEmissiveRadiance += pulse * gain * uNight * (0.09 + 0.30 * crest);
          }
          if (k > 1.5 && k < 2.5) totalEmissiveRadiance += vec3(1.0, 0.85, 0.6) * 0.7 * uNight * smoothstep(0.42, 0.5, abs(fract(vH / 4.6) - 0.5));
          // The red aviation lights on the mast.
          if (k > 2.5 && vH > 590.0) totalEmissiveRadiance += vec3(1.0, 0.1, 0.05) * 6.0 * uNight * step(0.5, fract(uTime * 0.7));
        }
      `)
  }
  return m
}
