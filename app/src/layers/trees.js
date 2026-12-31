import {
  Box3, CanvasTexture, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshDepthMaterial, MeshStandardMaterial, RepeatWrapping, RGBADepthPacking, Sphere, TextureLoader, Vector3, SRGBColorSpace,
} from 'three'
import { CUT_GLSL, cutUniforms, shared } from '../materials/building.js'
import { RoadSurface } from '../engine/surface.js'
import { nearestEye } from '../engine/eyes.js'
import { TREE_FORMS, TREE_LOD_DISTANCES, treeDimensions, treeFormGeometry, districtTree, treeFormIndex, treeLod } from './tree-forms.js'

const CELL = 320
const STRIDE = 6

function leafAtlas () {
  const tile = 256
  const canvas = document.createElement('canvas')
  canvas.width = 3 * tile
  canvas.height = tile
  const context = canvas.getContext('2d')
  let seed = 2371
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  function leaflet (x, y, angle, length, width) {
    const shade = Math.round(172 + random() * 83)
    context.save()
    context.translate(x, y)
    context.rotate(angle)
    const brightness = context.createLinearGradient(0, -width, length, width)
    brightness.addColorStop(0, `rgb(${shade},${shade},${shade})`)
    brightness.addColorStop(.56, `rgb(${shade - 40},${shade - 23},${shade - 32})`)
    brightness.addColorStop(1, '#fff5cb')
    context.fillStyle = brightness
    context.beginPath()
    context.moveTo(0, 0)
    context.bezierCurveTo(length * 0.26, -width, length * 0.67, -width, length, 0)
    context.bezierCurveTo(length * 0.65, width, length * 0.25, width * 0.7, 0, 0)
    context.fill()
    context.restore()
  }
  for (let kind = 0; kind < 3; kind++) {
    const center = kind * tile + 128
    const palm = kind === 2
    if (!palm) {
      // Multiply short branching shoots into two irregular clusters. Avoid
      // a straight spine or a solid edge once the alpha mask is mipmapped.
      context.strokeStyle = '#9b9b9b'
      context.lineWidth = 1.4
      for (let i = 0; i < 22; i++) {
        const a = i * 2.39996 + kind * .6
        const r = (30 + 77 * Math.sqrt(i / 22)) * (0.78 + .22 * random())
        const x = center + Math.cos(a) * r
        const y = 126 + Math.sin(a) * r * .88
        const dx = Math.cos(a) * (20 + random() * 22)
        const dy = Math.sin(a) * (13 + random() * 22)
        context.beginPath()
        context.moveTo(x - dx * .7, y - dy * .7)
        context.quadraticCurveTo(x + 4, y - 5, x + dx, y + dy)
        context.stroke()
        for (let j = 0; j < 9; j++) {
          const side = j % 2 === 0 ? 1 : -1
          const t = (j - 3) / 6
          const length = 13 + 11 * random()
          leaflet(x + dx * t + (random() - .5) * 8, y + dy * t + (random() - .5) * 8,
            a + side * (.65 + random() * .95), length, length * (.26 + .14 * random()))
        }
      }
      continue
    }
    context.strokeStyle = '#8b8b8b'
    context.lineWidth = palm ? 3 : 4
    context.beginPath()
    context.moveTo(center - 7, 242)
    context.quadraticCurveTo(center + 17, 134, center + 1, 14)
    context.stroke()
    for (let i = 0; i < 28; i++) {
      const t = i / 28
      const span = Math.pow(Math.sin((t * 0.89 + 0.11) * Math.PI), 0.72)
      for (const side of [-1, 1]) {
        leaflet(center + 8 * Math.sin(t * Math.PI), 228 - 207 * t,
          (side < 0 ? Math.PI : 0) - side * 0.53, 108 * span * (0.75 + random() * 0.25), 6)
      }
    }
    leaflet(center + 2, 41, -Math.PI / 2, 31, 5)
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 4
  return map
}

const VERT_PARS = /* glsl */`
  attribute vec4 iPos; // x, y, z, height
  attribute vec2 iMisc; // radius, seed
  uniform float uTime;
  uniform vec2 uPitC, uPitH;
  uniform float uPitOn;
  varying vec3 vTreeBase;
  varying float vLeaf;
  varying float vHeight;
  varying vec3 vBark;
  varying float vPalm;
  mat2 treeRotation () {
    float angle = iMisc.y * 6.2831853;
    float cs = cos(angle), sn = sin(angle);
    return mat2(cs, sn, -sn, cs);
  }
  vec3 treeScale () {
    return vec3(iMisc.x, iPos.w, iMisc.x);
  }
`
const VERT_XFORM = /* glsl */`
  vec3 treePoint = position * treeScale();
  vBark = treePoint;
  vPalm = step(uv.x, -1.5);
  treePoint.xz = treeRotation() * treePoint.xz;
  float phase = dot(iPos.xz, vec2(.041, .023));
  float gust = .65 + .35 * sin(.52 * uTime - phase);
  float sway = sin(1.15 * uTime - phase + iMisc.y * 3.0);
  float flutter = step(0.0, uv.x) * sin(7.3 * uTime + phase + dot(treePoint, vec3(2.,3.,4.)));
  treePoint.xz += vec2(.87,.49) * iPos.w * position.y * position.y *
    (gust * (.009 + .014 * sway) + .0025 * flutter);
  transformed = iPos.xyz + treePoint;
  if (uPitOn > 0.5 && distance(iPos.xz, uPitC) < length(uPitH) + 34.0) transformed = iPos.xyz;
  vTreeBase = iPos.xyz;
  vLeaf = step(0.0, uv.x);
  vHeight = position.y;
`
const FRAG_PARS = /* glsl */`
  varying vec3 vTreeBase;
  varying float vLeaf;
  varying float vHeight;
  varying vec3 vBark;
  varying float vPalm;
  uniform float uSnow, uNight;
  uniform sampler2D uBarkMap;
  ${CUT_GLSL}
  float grainHash(vec2 p) {
    p = fract(p * vec2(0.1031, 0.11369));
    p += dot(p, p.yx + 19.19);
    return fract((p.x + p.y) * p.x);
  }
  float grain(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(grainHash(i), grainHash(i + vec2(1, 0)), f.x),
      mix(grainHash(i + vec2(0, 1)), grainHash(i + vec2(1)), f.x), f.y);
  }
  float barkAlbedo() {
    // Two projected sides blend around the bole. Noise scales are in metres.
    vec2 w = abs(vBark.xz);
    w = w / max(w.x + w.y, 0.0001);
    float y = vBark.y;
    vec3 bark = texture2D(uBarkMap, vec2(vBark.z, y) * 2.6).rgb * w.x +
                texture2D(uBarkMap, vec2(vBark.x, y) * 2.6).rgb * w.y;
    float tone = dot(bark, vec3(0.2126, 0.7152, 0.0722));
    float u = (vBark.z * w.x + vBark.x * w.y) * 23.0;
    float coarse = grain(vec2(u, y * 4.3));
    float rings = smoothstep(0.74, 0.96, sin(47.0 * y + coarse * 1.5));
    float detail = 1.0 - smoothstep(0.17, 0.55, fwidth(y * 11.0));
    return 0.56 + 0.23 * coarse + min(0.66, tone * 2.5) - 0.22 * rings * vPalm * detail;
  }
`
const TREE_MAP = /* glsl */`
  if (cutAway(vTreeBase)) discard;
  if (vLeaf > 0.5) diffuseColor *= texture2D(map, vMapUv);
`

export function createTreeMaterials () {
  const map = leafAtlas()
  const bark = new TextureLoader().load(new URL('../assets/city-tree-bark.jpg', import.meta.url).href)
  bark.colorSpace = SRGBColorSpace
  bark.wrapS = bark.wrapT = RepeatWrapping
  bark.anisotropy = 4
  const mat = new MeshStandardMaterial({
    map, vertexColors: true, side: DoubleSide, alphaTest: 0.23, roughness: 0.98, envMapIntensity: 0.46,
  })
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, map, side: DoubleSide, alphaTest: 0.23 })
  for (const material of [mat, depth]) {
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, shared, cutUniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_XFORM}`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
        .replace('#include <map_fragment>', TREE_MAP)
      if (material === mat) {
        shader.uniforms.uBarkMap = { value: bark }
        shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', /* glsl */`
          #include <beginnormal_vertex>
          if (uv.x < 0.0) objectNormal /= max(treeScale(), vec3(0.01));
          objectNormal.xz = treeRotation() * objectNormal.xz;
        `)
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', /* glsl */`
          #include <color_fragment>
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.77, 0.81),
            vLeaf * uSnow * smoothstep(0.52, 0.95, vHeight) * 0.68);
          if (vLeaf > 0.5) {
            float canopyTop = smoothstep(0.37, 0.96, vHeight);
            diffuseColor.rgb *= mix(vec3(.53,.71,.61), vec3(1.26,1.19,.91), canopyTop);
            diffuseColor.rgb *= .8 + .44 * grainHash(vTreeBase.xz);
          } else {
            diffuseColor.rgb *= barkAlbedo();
          }
          diffuseColor.rgb *= 1.0 - 0.12 * uNight;
        `).replace('#include <normal_fragment_begin>', /* glsl */`
          #include <normal_fragment_begin>
          // Foliage normals describe the cloud, regardless of which face of a card is visible.
          if (vLeaf > 0.5) normal *= faceDirection;
        `).replace('#include <lights_fragment_end>', /* glsl */`
          #include <lights_fragment_end>
          reflectedLight.directSpecular *= 0.14;
          reflectedLight.indirectSpecular *= 0.28;
        `).replace('#include <emissivemap_fragment>', /* glsl */`
          #include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.13, 0.155, 0.078) *
            vLeaf * smoothstep(0.36, 0.94, vHeight) * (1.0 - uNight);
        `)
      }
    }
  }
  return { mat, depth }
}

export class Trees {
  constructor (engine) {
    this.engine = engine
    this.group = new Group()
    this.cells = []
    this.count = 0
    this.lodDist = TREE_LOD_DISTANCES
  }

  async load (url, onProgress, bridgeSurface) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`City vegetation: ${res.status}`)
    const records = new Float32Array(await res.arrayBuffer())
    this.count = records.length / STRIDE
    const forms = TREE_FORMS.map((_, form) => [0, 1, 2].map(lod => treeFormGeometry(form, lod)))
    const { mat, depth } = createTreeMaterials()
    this.mat = mat

    const bridge = bridgeSurface
      ? (typeof bridgeSurface.at === 'function' ? bridgeSurface : new RoadSurface(bridgeSurface))
      : null
    const bins = new Map()
    for (let i = 0; i < records.length; i += STRIDE) {
      const x = records[i], z = records[i + 2]
      // Keep the Haixinsha stage and terraced seating clear of synthetic trees.
      if ((x >= 315 && x <= 515 && Math.abs(z + 344) < 39) ||
          (x < 300 && Math.abs(z + 344) < 86 && Math.abs(Math.hypot(x - 395, z + 344) - 128) < 22)) {
        this.count--
        continue
      }
      let form = districtTree(x, z, records[i + 3], records[i + 4], records[i + 5])
      if (form >= 4 && bridge) {
        const margin = records[i + 4] * 1.55 + 1
        if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) =>
          bridge.at(x + dx * margin, z + dz * margin) != null)) {
          form = treeFormIndex(records[i + 3], records[i + 4], records[i + 5])
        }
      }
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)},${form}`
      if (!bins.has(key)) bins.set(key, { form, offsets: [] })
      bins.get(key).offsets.push(i)
    }
    const lower = new Vector3(), upper = new Vector3()
    for (const { form, offsets } of bins.values()) {
      const n = offsets.length
      const pos = new Float32Array(n * 4), misc = new Float32Array(n * 2)
      const bounds = new Box3()
      let cx = 0, cy = 0, cz = 0
      for (const [j, i] of offsets.entries()) {
        const [h, r] = treeDimensions(form, records[i + 3], records[i + 4])
        const x = records[i], y = records[i + 1], z = records[i + 2]
        pos.set([x, y, z, h], j * 4)
        misc.set([r, records[i + 5]], j * 2)
        const reach = r * 1.55 + h * 0.045
        bounds.expandByPoint(lower.set(x - reach, y - 0.03 * h, z - reach))
        bounds.expandByPoint(upper.set(x + reach, y + 1.28 * h, z + reach))
        cx += x; cy += y; cz += z
      }
      // Every LOD and the depth pass observe the same buffers, including sample-street hiding/restoration.
      const iPos = new InstancedBufferAttribute(pos, 4)
      const iMisc = new InstancedBufferAttribute(misc, 2)
      const sphere = bounds.getBoundingSphere(new Sphere())
      const meshes = forms[form].map((source, lod) => {
        const geometry = new InstancedBufferGeometry()
        geometry.index = source.index
        for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr)
        geometry.setAttribute('iPos', iPos)
        geometry.setAttribute('iMisc', iMisc)
        geometry.instanceCount = n
        geometry.boundingSphere = sphere
        const mesh = new Mesh(geometry, mat)
        mesh.customDepthMaterial = depth
        mesh.castShadow = lod === 0
        mesh.receiveShadow = true
        mesh.visible = false
        mesh.matrixAutoUpdate = false
        this.group.add(mesh)
        return mesh
      })
      this.cells.push({ form, center: new Vector3(cx / n, cy / n, cz / n), meshes, n })
    }
    this.engine.scene.add(this.group)
    onProgress?.(1)
    return this
  }

  update (eyes) {
    for (const { center, meshes, form } of this.cells) {
      const distance = nearestEye(center.x, center.y, center.z, eyes)
      // Low shrubs are sub-pixel detail at district scale.
      const lod = form === 3 && distance > 1800 ? -1 : treeLod(distance)
      for (const [i, mesh] of meshes.entries()) mesh.visible = i === lod
    }
  }
}
