// Ground and road surfaces are procedural, so they stay crisp at any distance (ADR-0006).
import { MeshStandardMaterial, DoubleSide } from 'three'
import { hashGLSL } from './shared.glsl.js'
import { CUT_GLSL, cutUniforms, shared } from './building.js'
import { CROP_GLSL, cropUniforms } from './crop.js'

const COMMON_PARS = /* glsl */`
  uniform float uNight;
  uniform float uTime;
  uniform float uSnow;
  uniform float uWet;
  ${hashGLSL}
  ${CUT_GLSL}
  ${CROP_GLSL}
  // Paving joints. g: the point in paver units, rows already staggered; u: the same point unstaggered, for the size of a pixel
  // (staggering jumps between rows and would spike it); w: each joint's half-width in paver units, per axis. A joint is drawn
  // crisp while it is a pixel or more wide on screen and eased into the shade it averages to once it isn't, so paving keeps
  // its joints as far as they can be seen and doesn't shimmer beyond. Returns how much of the pixel is joint.
  float pavingJoints (vec2 g, vec2 u, vec2 w) {
    vec2 fw = max(fwidth(u), vec2(1e-5));
    vec2 e = 0.5 - abs(fract(g) - 0.5);
    vec2 line = 1.0 - smoothstep(w - fw * 0.5, w + fw * 0.5, e);
    line = mix(line, 2.0 * w, smoothstep(w * 2.0, w * 6.0, fw));
    return 1.0 - (1.0 - line.x) * (1.0 - line.y);
  }
`

function applyWeather (rough = 'rough') {
  return /* glsl */`
    if (uWet > 0.001) {
      float puddle = smoothstep(0.42, 0.62, fbm(vWorld.xz * 0.12));
      albedo *= mix(1.0, 0.55, uWet);
      ${rough} = mix(${rough}, mix(0.4, 0.04, puddle), uWet);
    }
    if (uSnow > 0.001) {
      float amt = uSnow * (0.75 + 0.5 * vnoise(vWorld.xz * 0.5));
      albedo = mix(albedo, vec3(0.9, 0.92, 0.95), clamp(amt, 0.0, 1.0));
      ${rough} = mix(${rough}, 0.9, clamp(amt, 0.0, 1.0));
    }
  `
}

// ---------------------------------------------------------------------- land

export function createLandMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, envMapIntensity: 0.25 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _class; flat varying float vClass; varying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClass = _class; vWorld = (modelMatrix * vec4(position, 1.0)).xyz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nflat varying float vClass; varying vec3 vWorld;\n${COMMON_PARS}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        if (cutGround(vWorld)) discard;
        float cls = floor(vClass + 0.5);
        vec2 P = vWorld.xz;
        float dist = length(cameraPosition - vWorld);
        float big = fbm(P * 0.008);
        float mid = fbm(P * 0.07);
        float fine = vnoise(P * 1.7);
        vec3 albedo = vec3(0.4);
        float rough = 0.95;

        if (cls < 0.5) {
          // Urban ground: worn concrete and compacted earth between buildings.
          albedo = mix(vec3(0.17, 0.165, 0.15), vec3(0.27, 0.255, 0.225), big);
          albedo = mix(albedo, vec3(0.13, 0.16, 0.09), smoothstep(0.48, 0.72, mid) * 0.55);
          // Courtyards and small lots: faint blocks of different paving catch the eye at altitude.
          vec2 lot = floor(P / vec2(23.0, 17.0));
          albedo *= 0.8 + 0.38 * hash21(lot);
          albedo *= 0.88 + 0.24 * fine;
        } else if (cls < 1.5) {
          // Grass. Large patches, mown bands at close range.
          vec3 a = vec3(0.13, 0.24, 0.07), b = vec3(0.24, 0.34, 0.11), c = vec3(0.32, 0.36, 0.17);
          albedo = mix(a, b, smoothstep(0.25, 0.65, mid));
          albedo = mix(albedo, c, smoothstep(0.55, 0.85, big) * 0.6);
          albedo *= 0.82 + 0.36 * fine;
          rough = 0.98;
        } else if (cls < 2.5) {
          // Plaza paving.
          vec2 u = P / vec2(2.4, 1.2);
          vec2 g = u;
          g.x += step(1.0, mod(g.y, 2.0)) * 0.5;
          float joint = pavingJoints(g, u, vec2(0.02) / vec2(2.4, 1.2));
          float tile = hash21(floor(g));
          albedo = mix(vec3(0.56, 0.54, 0.5), vec3(0.66, 0.63, 0.57), tile) * (0.88 + 0.22 * mid);
          albedo *= 1.0 - joint * 0.32;
          rough = 0.82;
        } else if (cls < 3.5) {
          // Sidewalk: small brick pavers, a little warm.
          // Joints 3 cm wide, kept as far as a pixel will hold them (pavingJoints), and each paver a touch darker at its edges.
          vec2 u = P / vec2(0.6, 0.3);
          vec2 g = u;
          g.x += step(1.0, mod(g.y, 2.0)) * 0.5;
          float joint = pavingJoints(g, u, vec2(0.015) / vec2(0.6, 0.3));
          vec2 e = abs(fract(g) - 0.5);
          vec2 fu = fwidth(u);
          float bevel = smoothstep(0.36, 0.48, max(e.x, e.y)) * (1.0 - smoothstep(0.1, 0.3, max(fu.x, fu.y)));
          albedo = mix(vec3(0.36, 0.33, 0.3), vec3(0.45, 0.4, 0.36), hash21(floor(g))) * (0.86 + 0.2 * mid);
          albedo *= (1.0 - joint * 0.4) * (1.0 - bevel * 0.07);
          rough = 0.86;
        } else if (cls < 4.5) {
          // Sports pitch: mown stripes.
          float band = step(0.5, fract(dot(P, vec2(0.7071, 0.7071)) / 11.0));
          albedo = mix(vec3(0.13, 0.33, 0.13), vec3(0.17, 0.4, 0.16), band) * (0.92 + 0.15 * fine);
          rough = 0.8;
        } else if (cls < 5.5) {
          // Running track.
          albedo = vec3(0.52, 0.2, 0.15) * (0.9 + 0.18 * fine);
          rough = 0.85;
        } else if (cls < 6.5) {
          // Under the canopy: dark soil and leaf litter.
          albedo = mix(vec3(0.1, 0.13, 0.06), vec3(0.17, 0.17, 0.09), mid) * (0.8 + 0.4 * fine);
        } else if (cls < 7.5) {
          albedo = mix(vec3(0.52, 0.44, 0.33), vec3(0.42, 0.36, 0.28), mid) * (0.85 + 0.25 * fine);
        } else if (cls < 8.5) {
          albedo = vec3(0.17, 0.17, 0.18) * (0.86 + 0.25 * mid);
          rough = 0.86;
        } else {
          // Riverside promenade: long stone slabs.
          vec2 g = P / vec2(3.0, 3.0);
          vec2 e = abs(fract(g) - 0.5);
          float joint = smoothstep(0.47, 0.5, max(e.x, e.y)) * smoothstep(120.0, 30.0, dist);
          albedo = mix(vec3(0.42, 0.4, 0.36), vec3(0.5, 0.47, 0.42), hash21(floor(g))) * (1.0 - joint * 0.3);
          rough = 0.78;
        }
        ${applyWeather()}
        diffuseColor.rgb = albedo;
      `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
  }
  return m
}

// ---------------------------------------------------------------------- roads

export function createRoadMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms, cropUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _road; attribute vec4 _meta; varying vec4 vRoad; varying vec4 vMeta; varying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = _road; vMeta = _meta; vWorld = (modelMatrix * vec4(position, 1.0)).xyz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vRoad; varying vec4 vMeta; varying vec3 vWorld;\n${COMMON_PARS}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        if (cutGround(vWorld) || cropInside(vWorld) < 0.0) discard;
        float lat = vRoad.x, along = vRoad.y, hw = vRoad.z, lanes = vRoad.w;
        float cls = floor(vMeta.x + 0.5);
        float direction = vMeta.y;
        float oneway = abs(direction);
        float d0 = vMeta.z, d1 = vMeta.w;
        float dist = length(cameraPosition - vWorld);
        vec2 P = vWorld.xz;
        float fw = max(fwidth(lat), 0.002);
        float fa = max(fwidth(along), 0.002);
        vec3 albedo;
        float rough;

        if (cls > 8.5) {
          // Railway: ballast and rails.
          albedo = vec3(0.26, 0.25, 0.23) * (0.8 + 0.4 * vnoise(P * 3.0));
          float rails = smoothstep(0.08 + fw, 0.08, abs(abs(lat) - 0.72));
          albedo = mix(albedo, vec3(0.46, 0.46, 0.48), rails);
          rough = 0.9;
        } else if (cls > 6.5) {
          // Footpaths and pedestrian streets are paved, not asphalt.
          vec2 u = P / vec2(0.7, 0.35);
          vec2 g = u;
          g.x += step(1.0, mod(g.y, 2.0)) * 0.5;
          float joint = pavingJoints(g, u, vec2(0.015) / vec2(0.7, 0.35));
          albedo = mix(vec3(0.5, 0.47, 0.42), vec3(0.6, 0.56, 0.5), hash21(floor(g)));
          albedo *= (0.85 + 0.25 * fbm(P * 0.1)) * (1.0 - 0.38 * joint);
          rough = 0.85;
        } else {
          // Asphalt: older and lighter on minor streets; patched; darker wheel tracks at close range.
          float base = mix(0.085, 0.13, smoothstep(2.0, 6.0, cls));
          float n = fbm(P * 0.11);
          float aggregate = vnoise(P * 28.0);
          albedo = vec3(base) * (0.82 + 0.5 * n) * (0.93 + 0.14 * aggregate * smoothstep(50.0, 12.0, dist));
          albedo *= vec3(1.0, 1.0, 1.02);
          float patchN = smoothstep(0.66, 0.68, fbm(P * 0.05 + 11.0));
          albedo = mix(albedo, albedo * 1.35, patchN * 0.5);
          rough = 0.88;

          if (lat < 50.0 && lanes > 0.5) {
            float lw = 2.0 * hw / lanes;
            float inMark = step(0.0, d0) * step(0.0, d1);      // no paint inside a junction
            float paint = 0.0;
            vec3 paintC = vec3(0.86, 0.86, 0.82);

            // Solid edge lines.
            float edge = 1.0 - smoothstep(0.08, 0.08 + fw, abs(abs(lat) - (hw - 0.35)));
            paint = max(paint, edge * step(1.5, lanes) * inMark);

            // Centre: double yellow on two-way roads with room for it.
            float isCentre = 0.0;
            if (oneway < 0.5 && lanes > 1.5) {
              float yel = 1.0 - smoothstep(0.07, 0.07 + fw, abs(abs(lat) - 0.17));
              isCentre = yel * inMark;
            }

            // Dashed lane dividers.
            float offset = (lat + hw) / lw;
            float toLine = abs(fract(offset + 0.5) - 0.5) * lw;
            float notEdge = step(0.8, min(lat + hw, hw - lat));
            float notMid = oneway > 0.5 ? 1.0 : step(0.8, abs(lat));
            float dash = step(fract(along / 9.0), 0.4);
            float divider = (1.0 - smoothstep(0.06, 0.06 + fw, toLine)) * dash * notEdge * notMid;
            paint = max(paint, divider * inMark * step(1.5, lanes));

            // Approach to a junction: stop line and zebra. Every signalised crossing has them.
            if (cls < 5.5 && lanes > 1.5) {
              for (int side = 0; side < 2; side++) {
                float d = side == 0 ? d0 : d1;
                if (d > 0.0 && d < 7.2) {
                  float zebra = step(0.8, d) * (1.0 - step(4.6, d));
                  float stripes = step(0.5, fract((lat + 40.0) / 1.2));
                  paint = max(paint, zebra * stripes * (1.0 - smoothstep(90.0, 45.0, 0.0)));
                  float signAtEnd = side == 0 ? -1.0 : 1.0;
                  float isApproach = oneway > 0.5 ? step(0.5, direction * signAtEnd) : step(0.0, signAtEnd * lat);
                  float stopL = (1.0 - smoothstep(0.2, 0.2 + fa, abs(d - 5.8)));
                  paint = max(paint, stopL * isApproach);
                }
              }
            }
            // Paint has worn patches and fades from afar, or a far-off road becomes a white smear.
            float worn = 0.65 + 0.35 * smoothstep(0.3, 0.6, fbm(P * 0.6));
            float farFade = smoothstep(2200.0, 600.0, dist);
            albedo = mix(albedo, paintC, paint * worn * farFade);
            albedo = mix(albedo, vec3(0.8, 0.62, 0.16), isCentre * worn * farFade);
            rough = mix(rough, 0.6, paint * farFade);
          }
        }

        // Street lighting. Pools every ~32 m on proper roads; far away it merges into a glowing line.
        vec3 emisR = vec3(0.0);
        if (uNight > 0.01 && cls < 6.5) {
          float lightOn = step(cls, 5.5);
          float pool = 0.5 + 0.5 * cos(along / 32.0 * 6.2831853);
          pool = pow(pool, 3.0);
          float farMix = smoothstep(200.0, 900.0, dist);
          float strength = mix(0.025 + 0.26 * pool, 0.15, farMix) * lightOn;
          float roadRank = cls < 2.5 ? 1.0 : cls < 4.5 ? 0.72 : 0.42;
          emisR = vec3(1.0, 0.66, 0.34) * strength * roadRank * uNight * 0.95;
        }
        ${applyWeather()}
        diffuseColor.rgb = albedo;
      `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += emisR * 0.32;')
  }
  return m
}

// ---------------------------------------------------------------------- bridges and quays

export function createConcreteMaterial (tint = [0.52, 0.51, 0.48], { quay = false } = {}) {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: DoubleSide })
  if (quay) m.customProgramCacheKey = () => 'guangzhou-quay'
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms, cropUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorld;\n${COMMON_PARS}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        if (cutGround(vWorld) || cropInside(vWorld) < 0.0) discard;
        vec2 P = vec2(vWorld.x + vWorld.z, vWorld.y);
        vec3 albedo = vec3(${tint.join(',')}) * (0.8 + 0.35 * fbm(P * vec2(0.15, 0.5)));
        // Where the river (level 0.6 m) meets a quay wall or a pier. The Pearl River is tidal here, so the wall is dark and
        // wet as high as the tide reaches, its top wavering along the wall, with green-black algae at the waterline and
        // stains streaking down from higher water.
        float wash = 1.6 + 0.5 * fbm(vec2(P.x * 0.3, 0.0));
        float wet = 1.0 - smoothstep(wash - 0.06, wash + 0.06, vWorld.y);
        float algae = 1.0 - smoothstep(0.7, 1.15, vWorld.y);
        float stain = (1.0 - smoothstep(2.0, 4.1, vWorld.y)) * (0.45 + 0.55 * fbm(vec2(P.x * 1.6, vWorld.y * 0.12)));
        albedo *= 1.0 - 0.32 * stain;
        albedo = mix(albedo, albedo * vec3(0.4, 0.42, 0.36), wet);
        albedo = mix(albedo, vec3(0.05, 0.065, 0.04), algae * 0.85);
        float rough = mix(0.9, 0.35, wet);
        ${quay ? /* glsl */`
          vec3 face = abs(cross(dFdx(vWorld), dFdy(vWorld)));
          float along = face.z >= face.x ? vWorld.x : vWorld.z;
          float detail = 1.0 - smoothstep(40.0, 125.0, length(cameraPosition - vWorld));
          if (detail > 0.001 && face.y < max(face.x, face.z)) {
            vec2 courses = vec2(along, vWorld.y - 0.68) / vec2(1.36, 0.48);
            vec2 staggered = courses + vec2(mod(floor(courses.y), 2.0) * 0.5, 0.0);
            float joints = pavingJoints(staggered, courses, vec2(0.011, 0.019));
            float block = hash21(floor(staggered));
            float cap = smoothstep(2.94, 3.12, vWorld.y);
            vec3 limestone = vec3(0.37, 0.35, 0.30) * (0.9 + 0.2 * block);
            limestone *= mix(0.52, 1.0, 1.0 - wet);
            limestone = mix(limestone, vec3(0.22, 0.23, 0.22), joints * 0.68 * (1.0 - cap));
            limestone = mix(limestone, vec3(0.51, 0.49, 0.44), cap * 0.85);
            albedo = mix(albedo, limestone, detail * (1.0 - algae * 0.84));
            rough = mix(rough, mix(0.78, 0.94, joints), detail * (1.0 - wet));
          }
        ` : ''}
        ${applyWeather()}
        diffuseColor.rgb = albedo;
      `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
  }
  return m
}
