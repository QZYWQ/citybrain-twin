// What the District stands on (ADR-0013). The side of the plate shows the same soil a cut shows. Past it there is only the
// Far Field: one flat, muted picture for orientation, with nothing on it pretending to be a city.
import { CircleGeometry, Mesh, MeshStandardMaterial, SRGBColorSpace, TextureLoader } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { STRATA_GLSL } from '../materials/strata.glsl.js'
import { hashGLSL } from '../materials/shared.glsl.js'
import { shared } from '../materials/building.js'

export const PLATE_BOTTOM = -60
const HALF = 27000                // half-size of the Sentinel-2 picture
const RADIUS = 150000

function sideMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, envMapIntensity: 0.25 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uNight: shared.uNight })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _top; varying vec3 vPlate; varying float vTop;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlate = (modelMatrix * vec4(position, 1.0)).xyz; vTop = _top;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vPlate; varying float vTop; uniform float uNight;\n${hashGLSL}\n${STRATA_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        float plateDepth = vTop - vPlate.y;
        vec2 plateP = vec2(vPlate.x + vPlate.z, vPlate.y);
        // Strata get thicker with distance: one metre of fill is less than a pixel from where this is usually seen.
        diffuseColor.rgb = strata(plateDepth, plateP, 1.0) * mix(1.0, 0.55, smoothstep(10.0, 60.0, plateDepth));
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        // A thin lit edge on top of the wall, so the District's outline reads at dusk and at night.
        float plateEdge = smoothstep(0.9, 0.0, vTop - vPlate.y);
        totalEmissiveRadiance += vec3(0.45, 0.85, 1.0) * plateEdge * (0.16 + 0.5 * uNight);
      `)
  }
  return m
}

function farMaterial (tex) {
  const m = new MeshStandardMaterial({ color: 0xffffff, map: tex, roughness: 1, metalness: 0, envMapIntensity: 0.15 })
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFar;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFar = (modelMatrix * vec4(position, 1.0)).xyz;')
    s.uniforms.uNight = shared.uNight
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFar; uniform float uNight;')
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        // After dark, the same colour nightsky.js gives the horizon.
        totalEmissiveRadiance += vec3(0.042, 0.03, 0.036) * uNight * smoothstep(2500.0, 30000.0, length(vFar - cameraPosition));
      `)
      .replace('#include <map_fragment>', /* glsl */`
        // Monochrome on purpose. Colour and detail belong to what was actually modelled.
        vec2 farUv = vec2(vFar.x + ${HALF.toFixed(1)}, ${HALF.toFixed(1)} - vFar.z) / ${(2 * HALF).toFixed(1)};
        float farLum = dot(texture2D(map, farUv).rgb, vec3(0.3, 0.59, 0.11));
        vec2 farEdge = abs(farUv - 0.5) * 2.0;
        float farIn = 1.0 - smoothstep(0.86, 1.0, max(farEdge.x, farEdge.y));
        float farV = mix(0.03, 0.016 + farLum * 0.13, farIn);
        // Lighter toward the horizon, so that the sun's own haze takes it and there's no hard line against the sky.
        float farAway = smoothstep(5000.0, 70000.0, length(vFar - cameraPosition));
        farV = mix(farV, 0.2, farAway);
        // A one-kilometre grid: this is a base, not more city.
        vec2 farG = abs(fract(vFar.xz / 1000.0) - 0.5);
        float farW = max(fwidth(vFar.x), fwidth(vFar.z)) / 1000.0;
        float farLine = 1.0 - smoothstep(0.0, 1.5 * farW, 0.5 - max(farG.x, farG.y));
        diffuseColor.rgb = vec3(farV * 0.86, farV, farV * 1.16) + vec3(0.012, 0.02, 0.026) * farLine * smoothstep(0.05, 0.005, farW);
      `)
  }
  return m
}

export async function loadPlate (engine) {
  const side = (await new GLTFLoader().loadAsync('data/ground/plate.glb')).scene.children[0]
  side.removeFromParent()
  side.material = sideMaterial()
  side.frustumCulled = false
  side.matrixAutoUpdate = false
  side.updateMatrix()
  engine.scene.add(side)

  const tex = await new TextureLoader().loadAsync('data/ground/far.webp')
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  const far = new Mesh(new CircleGeometry(RADIUS, 64).rotateX(-Math.PI / 2), farMaterial(tex))
  far.position.y = PLATE_BOTTOM
  far.frustumCulled = false
  far.renderOrder = -20
  engine.scene.add(far)
  return { side, far }
}
