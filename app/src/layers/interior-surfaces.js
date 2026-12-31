import { CanvasTexture, DoubleSide, MeshStandardMaterial, SRGBColorSpace } from 'three'
import { shared } from '../materials/building.js'

export const STONE = 3
export const TIMBER = 4
export const BRUSHED = 5
export const TEXTILE = 6

function finishes () {
  const tile = 256
  const images = Array.from({ length: 3 }, () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = tile * 2
    const ctx = canvas.getContext('2d')
    return { canvas, ctx, pixels: ctx.createImageData(canvas.width, canvas.height) }
  })
  const tau = Math.PI * 2
  const wave = (x, y, a, b) => Math.sin(tau * (x * a + y * b))
  const hash = (x, y, seed) => ((Math.imul(x + 37, 0x45d9f3b) ^ Math.imul(y + 71, 0x27d4eb2d) ^ Math.imul(seed, 0x119de1f3)) >>> 0) / 4294967296
  const noise = (x, y, scale, seed) => {
    const a = Math.floor(x * scale)
    const b = Math.floor(y * scale)
    const fx = x * scale - a
    const fy = y * scale - b
    const sx = fx * fx * (3 - 2 * fx)
    const sy = fy * fy * (3 - 2 * fy)
    const h = (i, j) => hash((i + scale) % scale, (j + scale) % scale, seed)
    const lo = h(a, b) * (1 - sx) + h(a + 1, b) * sx
    const hi = h(a, b + 1) * (1 - sx) + h(a + 1, b + 1) * sx
    return lo * (1 - sy) + hi * sy
  }
  const sample = (type, x, y) => {
    const grain = wave(x, y, 51, 39) * wave(x, y, 29, -41)
    const joint = d => 1 - Math.min(1, d)
    if (type === 0) {
      const drift = .62 * noise(x, y, 4, 1) + .22 * noise(x, y, 9, 2) + .11 * noise(x, y, 20, 7)
      const veins = Math.pow(.5 + .5 * wave(x, y + drift, 1, 1), 39)
      const clouds = noise(x, y, 11, 3)
      const grout = joint(Math.min(x, 1 - x, y, 1 - y) * 100)
      return [228 + 19 * clouds + 5 * grain - (17 + 22 * clouds) * veins - 60 * grout, .25 + .08 * clouds + .07 * veins + .46 * grout, (.008 * grain - .062 * grout) / 8]
    }
    if (type === 1) {
      const knots = .17 * wave(x, y, 1, 1) + .045 * wave(x, y, 5, 1)
      const grooves = Math.pow(.5 + .5 * wave(x + knots, y, 5, 0), 10)
      const lines = .6 * wave(x + knots, y, 21, 1) + .4 * wave(x, y, 47, 2)
      const seam = joint(Math.min(x, 1 - x) * 85)
      return [233 + 11 * lines - 33 * grooves - 47 * seam, .38 + .1 * grooves + .09 * seam, (.013 * lines - .045 * seam) / 8]
    }
    if (type === 2) {
      const lines = .6 * wave(x, y, 67, 1) + .4 * wave(x, y, 113, -1)
      return [231 + 14 * lines + 4 * grain, .31 + .075 * lines, (.012 * lines + .002 * grain) / 8]
    }
    const weave = wave(x, y, 54, 0) * wave(x, y, 0, 54)
    const seam = joint(Math.min(x, 1 - x, y, 1 - y) * 120)
    return [229 + 15 * weave - 35 * seam + 4 * grain, .81 + .08 * seam, (.014 * weave - .04 * seam) / 8]
  }
  const wrap = v => (v + 1) % 1
  for (let kind = 0; kind < 4; kind++) {
    for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
      const u = x / tile
      const v = y / tile
      const [albedo, roughness, h] = sample(kind, u, v)
      const dx = (sample(kind, wrap(u + 1 / tile), v)[2] - h) * 27
      const dy = (sample(kind, u, wrap(v + 1 / tile))[2] - h) * 27
      const i = 4 * ((y + (1 - (kind >> 1)) * tile) * tile * 2 + x + (kind % 2) * tile)
      images[0].pixels.data.set([albedo, albedo, albedo, 255], i)
      images[1].pixels.data.set([255, roughness * 255, 255, 255], i)
      images[2].pixels.data.set([128 - dx * 127, 128 + dy * 127, 255, 255], i)
    }
  }
  return images.map(({ canvas, ctx, pixels }, i) => {
    ctx.putImageData(pixels, 0, 0)
    const t = new CanvasTexture(canvas)
    if (i === 0) t.colorSpace = SRGBColorSpace
    t.anisotropy = 8
    return t
  })
}

export function interiorMaterial () {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .05, envMapIntensity: 1, side: DoubleSide })
  const [albedo, roughness, normal] = finishes()
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uNight: shared.uNight, uFinish: { value: albedo }, uRough: { value: roughness }, uRelief: { value: normal } })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart; varying vec3 vFinishP, vFinishN; varying float vPart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart; vFinishP = position; vFinishN = normal;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight;
        uniform sampler2D uFinish, uRough, uRelief;
        varying vec3 vFinishP, vFinishN;
        varying float vPart;
        vec2 finishUV (vec2 p, vec2 tile) {
          return (fract(p) * (255.0 / 256.0) + (0.5 / 256.0) + tile) * .5;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        bool finish = vPart > 2.5;
        vec3 axis = abs(vFinishN);
        vec2 rawUV = axis.y > .55 ? vFinishP.xz : vec2(axis.x > axis.z ? vFinishP.z : vFinishP.x, vFinishP.y);
        vec2 finishTile = vec2(mod(vPart - 3.0, 2.0), floor((vPart - 3.0) / 2.0));
        vec2 finishScale = vPart < 3.5 ? vec2(.83) : (vPart < 4.5 ? vec2(.78, .27) : vec2(1.5));
        rawUV *= finishScale;
        vec2 stoneIndex = floor(rawUV);
        vec2 texUV = rawUV;
        if (vPart > 2.5 && vPart < 3.5 && mod(stoneIndex.x + stoneIndex.y, 2.0) > .5) texUV = vec2(rawUV.y, -rawUV.x);
        vec2 finishAt = finishUV(texUV, finishTile);
        if (finish) diffuseColor.rgb *= textureGrad(uFinish, finishAt, dFdx(texUV) * .5, dFdy(texUV) * .5).rgb;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (finish) roughnessFactor = textureGrad(uRough, finishAt, dFdx(texUV) * .5, dFdy(texUV) * .5).g;`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (vPart > 4.5 && vPart < 5.5) metalnessFactor = .62;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition);
        vec2 duv1 = dFdx(texUV), duv2 = dFdy(texUV);
        vec3 tangent = cross(dp2, normal) * duv1.x + cross(normal, dp1) * duv2.x;
        vec3 bitangent = cross(dp2, normal) * duv1.y + cross(normal, dp1) * duv2.y;
        vec3 relief = textureGrad(uRelief, finishAt, duv1 * .5, duv2 * .5).xyz * 2.0 - 1.0;
        if (finish) {
          float scale = inversesqrt(max(1e-12, max(dot(tangent,tangent),dot(bitangent,bitangent))));
          normal = normalize(mat3(tangent * scale, bitangent * scale, normal) * relief);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        bool lamp = abs(vPart - 2.0) < .4;
        totalEmissiveRadiance += diffuseColor.rgb * (lamp ? (1.05 + .8 * uNight) : (.22 + .12 * uNight));`)
  }
  return m
}
