import { hashGLSL } from '../materials/shared.glsl.js'

// Keep rays in local east/up/south space for the main, reflected and PMREM cameras.
export function addDayClouds (sky, sun) {
  Object.assign(sky.uniforms, {
    cloudSun: { value: sun }, cloudTime: { value: 0 }, cloudCover: { value: 0 },
  })
  sky.vertexShader = 'out vec3 cloudRay;\n' + sky.vertexShader.replace('getCameraRay(origin, direction);',
    'getCameraRay(origin, direction); cloudRay = direction;')
  sky.fragmentShader = /* glsl */`
    precision highp float;
    in vec3 cloudRay;
    uniform vec3 cloudSun;
    uniform float cloudTime, cloudCover;
    ${hashGLSL}
  ` + sky.fragmentShader.replace('outputColor.a = 1.0;', /* glsl */`
    outputColor.a = 1.0;
    vec3 d = normalize(cloudRay);
    float daylight = smoothstep(-.065, .055, cloudSun.y);
    if (daylight > .0 && d.y > .0) {
      vec2 drift = cloudTime * vec2(.009,.005);
      vec2 q = d.xz / (d.y + .105);
      vec2 p = q * mix(1.55, 1.05, cloudCover) - drift;
      float density = fbm(p) + .12 * (fbm(p * 6.7) - .47);
      float edge = .56 - .32 * cloudCover;
      float cumulus = smoothstep(edge - .065, edge + .13, density);
      float cirrus = smoothstep(.49,.75,fbm(q * vec2(.65,3.6) - drift * .58)) * .33;
      float facing = max(0., dot(d, cloudSun));
      float gold = (1. - smoothstep(.0,.42,cloudSun.y)) * (.32 + .68 * facing);
      float light = clamp(.68 + 1.6 * (vnoise(p + cloudSun.xz * .19) - density), .15, 1.);
      vec3 tint = mix(vec3(.96, .98, 1.), vec3(1., .48, .19), gold);
      vec3 cloud = tint * mix(.135,.47,light) * mix(1.,.52,cloudCover) * (.55 + .45 * daylight);
      float opacity = (cumulus + (1. - cumulus) * cirrus) * smoothstep(.0,.14,d.y);
      outputColor.rgb = mix(outputColor.rgb, cloud, opacity * daylight * .78);
    }
  `)
}
