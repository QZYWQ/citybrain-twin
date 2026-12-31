import {
  AdditiveBlending, BufferGeometry, DoubleSide, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh,
  MeshStandardMaterial, Object3D, ShaderMaterial, Vector3,
} from 'three'
import { shared } from '../materials/building.js'

export const COMMERCE = Object.freeze({ start: 100, end: 190, clearInner: 10.4, clearOuter: 12.24, apronOuter: 18.3 })
const groundFloor = (name, width, reach) => ({ file: `SM_Shop_${name}.glb`, width, reach })
const tea = groundFloor('ChaChaanTeng', 4.14, 3.72)
const rolls = groundFloor('Changfen', 4.14, 3.66)
const herbs = groundFloor('Liangcha', 4.14, 3.52)
const sweets = groundFloor('Dessert', 5.14, 3.63)
const corner = groundFloor('Store', 5.14, 3.66)
const daiPaiDong = groundFloor('DaiPaiDong_8m', 8.10, 4.25)
const arcade = groundFloor('Arcade_4m', 4.10, 3.46)
const UPPERS = ['Mosaic80', 'Tile90', 'Tile00'].map(style => `SM_Shop_Upper_${style}.glb`)
const PARAPET = 'SM_Shop_Upper_Parapet.glb'
const LIGHTS = 'SM_Prop_StringLights_4m.glb'
const PARKED = 'SM_Veh_Sedan.glb'
const PETALS = 'SIM_KapokFall_Cards.glb'
export const KAPOK = 'SM_Tree_Kapok_Hero.glb'
export const COMMERCE_ASSETS = new Set([tea.file, rolls.file, herbs.file, sweets.file, corner.file, daiPaiDong.file, arcade.file,
  ...UPPERS, PARAPET, LIGHTS, PARKED, PETALS, KAPOK,
  'SM_Veh_DeliveryScooter.glb', 'SM_Veh_MotorScooter.glb', 'SM_Furn_Bench.glb', 'SM_Furn_Bin.glb',
  'SM_Furn_Lamp_Pedestrian.glb', 'SM_Decal_Puddle_01.glb', 'SM_Decal_Puddle_02.glb', 'SM_Decal_WetPatch_01.glb'])
export const SEDAN_BAY = { start: 175.4, end: 183.8, station: 179.6, lateral: 7.96 }

// Width of the plot, module, and number of upper levels. The arcade leaves a
// transverse opening in the row. The stalls are new synthetic structures.
const TERRACE = [
  [5, tea, 2], [5, rolls, 2], [8.3, daiPaiDong, 2], [5.7, sweets, 3],
  [4.2, arcade, 0], [5.4, herbs, 2], [5.5, corner, 2], [5.1, tea, 3],
  [5.0, rolls, 2], [5.5, sweets, 2], [8.3, daiPaiDong, 2], [5.5, herbs, 3],
  [5.5, corner, 2], [5.0, tea, 2], [5.0, rolls, 3], [6.0, sweets, 2],
]

export const inCommerce = station => station >= COMMERCE.start && station <= COMMERCE.end

export function commerceRows (length, at, ground) {
  if (length < COMMERCE.end + 2) return []
  const rows = []
  const add = (file, station, lateral, options = {}) => {
    rows.push({ ...at(station, lateral), file, aim: 'faceRoad', synthetic: true, ...options })
  }
  const shifts = [1.26, .45]
  let edge = COMMERCE.start
  for (const [i, [pitch, shop, floors]] of TERRACE.entries()) {
    const station = edge + pitch / 2 + (shifts[i] ?? 0)
    edge += pitch
    const lateral = (i === 0 ? 12.31 : 12.49) + shop.reach + (i % 3) * 0.14
    // Keep the full authored depth. Check both returns and the back wall
    // against sampled footprint clearance in the site's actual coordinates.
    let open = true
    for (let ds = -shop.width / 2; ds <= shop.width / 2 + .31 && open; ds += .3) {
      for (const dl of [-shop.reach, -2, 0, 2.19]) {
        const { x, z } = at(station + Math.min(ds, shop.width / 2), lateral + dl)
        if (ground.buildingAt(x, z) != null || ground.near(x, z, .07).length) {
          open = false
          break
        }
      }
    }
    if (!open) continue
    add(shop.file, station, lateral, { structure: 'ground', pitch })
    const upperY = 3.96
    // Double bays retain their own tile dates and parapets.
    const bays = shop === daiPaiDong ? [-2.015, 2.015] : [0]
    for (const [j, offset] of bays.entries()) {
      for (let level = 0; level < floors; level++) {
        add(UPPERS[(i + level + j) % UPPERS.length], station + offset, lateral + .065 + level * .035,
          { structure: 'upper', elevation: upperY + level * 3.2 })
      }
      if (floors) add(PARAPET, station + offset, lateral + .1 + floors * .035,
        { structure: 'parapet', elevation: upperY + floors * 3.2 })
      if (i % 3 !== 1 || shop === daiPaiDong) add(LIGHTS, station + offset, lateral - (shop === arcade ? 3.24 : 2.77),
        { elevation: 2.98 + (i % 2) * .11, suspended: true })
    }
  }
  for (const [file, station, lateral, turn] of [
    ['SM_Veh_DeliveryScooter.glb', 105.15, 13.04, 1.29],
    ['SM_Veh_MotorScooter.glb', 118.17, 13.03, 1.52],
    ['SM_Veh_DeliveryScooter.glb', 143.95, 13.05, 1.56],
    ['SM_Veh_MotorScooter.glb', 170.31, 13.10, 1.48],
    ['SM_Furn_Bench.glb', 128.82, 13.03, .19],
    ['SM_Furn_Bench.glb', 174.54, 13.17, -.11],
    ['SM_Furn_Bin.glb', 122.56, 12.93, .32],
    ['SM_Furn_Bin.glb', 167.85, 12.98, .06],
    ['SM_Furn_Lamp_Pedestrian.glb', 107.08, 12.98, .01],
    ['SM_Furn_Lamp_Pedestrian.glb', 129.43, 12.80, .12],
    ['SM_Furn_Lamp_Pedestrian.glb', 151.5, 12.98, -.18],
    ['SM_Furn_Lamp_Pedestrian.glb', 178.35, 12.98, .06],
  ]) add(file, station, lateral, { turn, extra: 'fixture' })
  for (const [name, station, lateral, turn] of [
    ['Puddle_01', 104, 12.15, .12], ['WetPatch_01', 112.2, 12.96, .10],
    ['Puddle_02', 117.5, 12.13, -.11], ['Puddle_01', 122.30, 12.46, .16],
    ['WetPatch_01', 126, 12.29, -.02], ['Puddle_02', 137, 12.49, -.15],
    ['WetPatch_01', 157.5, 12.63, .10], ['Puddle_01', 180, 11.99, -.04],
  ]) add(`SM_Decal_${name}.glb`, station, lateral, { turn, aim: 'travel', extra: 'wet' })
  add(PARKED, SEDAN_BAY.station, SEDAN_BAY.lateral, { extra: 'parkedCar' })
  return rows
}

export function commerceApron (at, height) {
  const vertices = [], indices = [], across = [13.405, 14.2, 16.25, COMMERCE.apronOuter]
  for (let s = COMMERCE.start; s <= COMMERCE.end; s += 0.5) {
    for (const lateral of across) {
      const p = at(s, lateral)
      vertices.push(p.x, height(p.x, p.z), p.z)
    }
    const row = vertices.length / 3 - across.length
    if (!row) continue
    for (let j = 0; j < across.length - 1; j++) {
      const a = row - across.length + j, b = row + j
      indices.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: '#817b70', roughness: .88, side: DoubleSide }))
  mesh.receiveShadow = true
  mesh.name = 'synthetic-street-apron'
  return mesh
}

export function glowStrength (material) {
  if (!material.emissive?.getHex()) return 0
  if (/Bulb|Glow|Tube/i.test(material.name)) return 3.75
  if (/Sign|Blade|LightBox|Lantern/i.test(material.name)) return 1.28
  return .82
}

export function streetNight (night) {
  const n = Math.min(1, Math.max(0, night / .83))
  return n * n * (3 - 2 * n)
}

export function wetStreetMaterial (source, splash) {
  const material = source.clone()
  material.transparent = true
  material.alphaTest = 0
  material.opacity = Math.min(material.opacity, splash ? .19 : .32)
  material.color.setRGB(.19, .21, .22)
  material.depthWrite = false
  material.polygonOffset = true
  material.polygonOffsetFactor = -2
  material.polygonOffsetUnits = -2
  material.roughness = splash ? .44 : .28
  material.metalness = .05
  material.envMapIntensity = .86
  material.onBeforeCompile = shader => {
    shader.uniforms.uNight = shared.uNight
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        #ifdef USE_MAP
          // The source mask has a hard contour inside its rectangular UV bounds.
          float feather = 1.0 - smoothstep(0.10, 0.45, length(vMapUv - 0.5));
          diffuseColor.a *= feather * smoothstep(0.0, 0.12, diffuseColor.a);
        #endif
      `)
      .replace('#include <opaque_fragment>', `
        float glance = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
        vec3 pavementBounce = vec3(0.24, 0.13, 0.067) * (0.05 + 0.95 * glance);
        outgoingLight += pavementBounce * smoothstep(0.02, 0.85, uNight);
        #include <opaque_fragment>
      `)
  }
  return material
}

export function storefrontSpill (rows, at, height) {
  const vertices = [], uv = [], indices = []
  for (const row of rows) {
    if (row.structure !== 'ground') continue
    const base = vertices.length / 3
    const front = row.lateral - 1.71
    const width = Math.min(row.pitch * .98, 6.8)
    const along = 8, across = 8
    for (let j = 0; j <= across; j++) {
      const v = j / across
      for (let i = 0; i <= along; i++) {
        const u = i / along
        const p = at(row.station + (u - .5) * width, front - (1 - v) * 3.8)
        const x = p.x, z = p.z
        vertices.push(x, height(x, z) + .026, z)
        uv.push(u, v)
        if (i && j) {
          const a = base + (j - 1) * (along + 1) + i - 1, b = a + along + 1
          indices.push(a, a + 1, b, b, a + 1, b + 1)
        }
      }
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setIndex(indices)
  const material = new ShaderMaterial({
    uniforms: { night: shared.uNight },
    vertexShader: `varying vec2 local; void main() {
      local = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
    fragmentShader: `uniform float night; varying vec2 local; void main() {
      float spread = mix(1.8, 1.18, local.y);
      vec2 offset = (local - vec2(.5, .63)) * vec2(spread * 1.45, 2.15);
      float falloff = exp(-3.1 * dot(offset, offset));
      vec2 edgeFade = smoothstep(vec2(0.0), vec2(.31, .37), local)
        * smoothstep(vec2(0.0), vec2(.31, .26), 1.0 - local);
      float edge = edgeFade.x * edgeFade.y;
      float level = smoothstep(.015, .8, night);
      gl_FragColor = vec4(vec3(.39, .212, .088), falloff * edge * level * .105);
    }`,
    blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2,
  })
  const mesh = new Mesh(geo, material)
  mesh.name = 'synthetic-warm-pavement-spill'
  return mesh
}

export const petalFile = PETALS
export function flowerFall (template, sites) {
  const source = template.getObjectByProperty('isMesh', true)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([-.062, -.043, 0, .062, -.043, 0, .062, .043, 0, -.062, .043, 0], 3))
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.computeVertexNormals()
  const material = source.material.clone()
  material.transparent = false
  material.alphaTest = .31
  material.opacity = 1
  material.depthWrite = true
  material.side = DoubleSide
  material.emissive?.set('#a82d13')
  material.emissiveIntensity = .64
  const perSite = 36
  const mesh = new InstancedMesh(geometry, material, sites.length * perSite)
  const particle = new Object3D()
  const tiny = new Matrix4().makeScale(0, 0, 0)
  const card = new Vector3()
  let time = 0
  mesh.frustumCulled = false
  mesh.name = 'simulated-local-kapok-fall'
  function update (dt) {
    time += dt
    for (const [j, site] of sites.entries()) {
      for (let i = 0; i < perSite; i++) {
        const id = j * perSite + i
        const duration = 9.5 + (i % 7) * .54
        const phase = (time / duration + i * .6180339 + j * .313) % 1
        if (phase > .98) {
          mesh.setMatrixAt(id, tiny)
          continue
        }
        const sway = time * (1.3 + (i % 5) * .12) + i * 4.94
        card.set(site.x + Math.sin(i * 2.4) * (1.02 + i % 4 * .45) + Math.sin(sway) * .31 + phase * .83,
          site.y + .13 + (1 - phase) * (5.9 + (i % 5) * .59),
          site.z + Math.cos(i * 2.4) * (1.11 + i % 6 * .58) + Math.cos(sway * .83) * .45)
        particle.position.copy(card)
        particle.rotation.set(sway * .37, sway * .46 + i, Math.sin(sway * .9))
        particle.scale.setScalar(.69 + (i % 7) * .12)
        particle.updateMatrix()
        mesh.setMatrixAt(id, particle.matrix)
      }
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  update(0)
  return { mesh, update }
}
