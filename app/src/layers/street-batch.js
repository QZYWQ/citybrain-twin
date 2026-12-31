import { Box3, BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { STREET_PLANTING } from './street-planting.js'
import { COMMERCE_ASSETS } from './street-commerce.js'

const loader = new GLTFLoader()
const cache = new Map()
const plantingFiles = new Set([...STREET_PLANTING.trees.map(tree => tree.file), STREET_PLANTING.shrub])

// Embedded GLB images get different blob URLs. Hash the encoded bytes once,
// keeping unknown sources distinct on hosts without Web Crypto.
const imageKeys = new WeakMap()
async function indexStreetTextures (gltf) {
  const parser = gltf.parser
  if (!parser || !globalThis.crypto?.subtle) return gltf
  const hashes = new Map()
  for (const [texture, ref] of parser.associations) {
    if (!texture.isTexture || ref.textures == null) continue
    const image = parser.json.images?.[parser.json.textures[ref.textures].source]
    if (image?.bufferView == null) continue
    if (!hashes.has(image.bufferView)) {
      const bytes = await parser.getDependency('bufferView', image.bufferView)
      hashes.set(image.bufferView, Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.'))
    }
    imageKeys.set(texture.source, hashes.get(image.bufferView))
  }
  return gltf
}

// Keep the cached GLTF intact for other consumers. Even one refractive lens
// would make WebGLRenderer render the entire opaque city again.
export function streetGlass (source) {
  if (!(source.transmission > 0)) return source
  const glass = source.clone()
  glass.opacity = Math.min(source.opacity, 1 - .68 * source.transmission)
  glass.transmission = 0
  glass.transparent = true
  glass.depthWrite = false
  glass.roughness = .12
  glass.envMapIntensity = 1.35
  glass.forceSinglePass = true
  return glass
}

function materialKey (material) {
  const meta = { textures: {}, images: {} }
  // Avoid serializing decoded images to canvas/data URLs during loading.
  for (const texture of Object.values(material)) {
    if (texture?.isTexture) meta.images[texture.source.uuid] = { uuid: texture.source.uuid }
  }
  const data = material.toJSON(meta)
  data.color = material.color?.toArray()
  data.emissive = material.emissive?.toArray()
  data.name = material.name.replace(/\.\d{3}$/, '')
  delete data.uuid
  for (const [slot, texture] of Object.entries(material)) {
    if (!texture?.isTexture) continue
    const state = meta.textures[texture.uuid]
    if (!state || data[slot] !== texture.uuid) return material.uuid
    data[slot] = { ...state, name: undefined, uuid: undefined, image: imageKeys.get(texture.source) ?? texture.source.uuid }
  }
  return JSON.stringify(data)
}

export function loadTemplate (file, visualSample) {
  const directory = /^SM_Veh_(Taxi|Sedan)\.glb$/.test(file) ? '/assets/street'
    : plantingFiles.has(file) ? '/data/sample-proof/vegetation'
    : visualSample && COMMERCE_ASSETS.has(file) ? '/data/sample-proof/street'
      : '/data/next-prototypes/T11/glb'
  const url = `${directory}/${file}`
  if (!cache.has(url)) {
    const loading = loader.loadAsync(url).then(indexStreetTextures).catch(err => {
      cache.delete(url)
      throw err
    })
    cache.set(url, loading)
  }
  return cache.get(url)
}

export function seat (root) {
  root.updateMatrixWorld(true)
  const box = new Box3().setFromObject(root)
  const c = box.getCenter(new Vector3())
  root.position.x -= c.x
  root.position.z -= c.z
  root.position.y -= box.min.y
  root.updateMatrixWorld(true)
  return new Box3().setFromObject(root)
}

function meshSignature (geometry, material) {
  const attrs = Object.entries(geometry.attributes).sort(([a], [b]) => a.localeCompare(b)).map(([name, attr]) =>
    [name, attr.array.constructor.name, attr.itemSize, attr.normalized, attr.gpuType])
  return JSON.stringify([material.uuid, attrs, !!geometry.index, material.transparent])
}

// One draw per material for everything that does not move. The taxi stays a separate rig.
export function mergeStaticHolders (group, skip) {
  group.updateWorldMatrix(true, false)
  const inverse = group.matrixWorld.clone().invert()
  const buckets = new Map()
  const remove = []
  const paints = new Map()
  for (const holder of [...group.children]) {
    if (skip.has(holder)) continue
    holder.updateWorldMatrix(true, true)
    holder.traverse(o => {
      if (!o.isMesh) return
      const g = o.geometry.clone()
      g.applyMatrix4(inverse.clone().multiply(o.matrixWorld))
      if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i))
      if (!g.attributes.normal) g.computeVertexNormals()
      if (!g.attributes.uv) g.setAttribute('uv', new Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2))
      let material = o.material
      // Solid paint differs only in albedo. Keep lighting, textures, custom
      // shaders, animated emitters and transparent draw order independent.
      if (material.isMeshStandardMaterial && !material.transparent && !material.vertexColors &&
          !g.attributes.color && !material.emissive.getHex() && !material.map &&
          material.onBeforeCompile === MeshStandardMaterial.prototype.onBeforeCompile) {
        const paint = material.clone()
        paint.color.setScalar(1)
        paint.vertexColors = true
        paint.name = ''
        const signature = materialKey(paint)
        if (!paints.has(signature)) paints.set(signature, paint)
        const colors = new Float32Array(g.attributes.position.count * 3)
        for (let i = 0; i < colors.length; i += 3) material.color.toArray(colors, i)
        g.setAttribute('color', new Float32BufferAttribute(colors, 3))
        material = paints.get(signature)
      }
      const key = meshSignature(g, material) + o.castShadow + o.receiveShadow
      if (!buckets.has(key)) buckets.set(key, { material, geos: [], cast: false, receive: false })
      const b = buckets.get(key)
      b.geos.push(g)
      b.cast = b.cast || (o.castShadow && !o.material.transparent)
      b.receive = b.receive || o.receiveShadow
      remove.push(o)
    })
  }
  for (const o of remove) o.removeFromParent()
  for (const holder of [...group.children]) {
    if (!skip.has(holder) && holder.children.length === 0) holder.removeFromParent()
  }
  let draws = 0
  for (const b of buckets.values()) {
    let geo = null
    try {
      geo = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false)
    } catch (error) {
      console.warn('Street merge exception', error)
    }
    if (!geo) console.warn('Street merge fallback', b.material.name, b.geos.length)
    if (geo && b.geos.length > 1) for (const original of b.geos) original.dispose()
    const parts = geo ? [geo] : b.geos
    for (const part of parts) {
      part.computeBoundingSphere()
      const mesh = new Mesh(part, b.material)
      mesh.castShadow = b.cast
      mesh.receiveShadow = b.receive
      mesh.name = group.name === 'next-street-prototype' ? 'sample-merged' : 'taxi-merged'
      group.add(mesh)
      draws++
    }
  }
  return draws
}

export function entranceHolder (row, material, ground) {
  const { wall, width, entrance } = row
  const holder = new Group()
  const low = Math.max(wall.y, ground.heightAt(row.x, row.z))
  holder.position.set(row.x, low + 0.028, row.z)
  holder.rotation.y = wall.yaw
  const block = (kind, w, h, d, x, y, z) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), material[kind])
    mesh.position.set(x, y, z)
    mesh.receiveShadow = true
    holder.add(mesh)
  }
  const office = entrance === 'office'
  const height = office ? 3.0 : 2.52
  const reveal = Math.min(0.18, (wall.lateral - 13.4) * 0.35)
  const verge = wall.lateral - 13.4
  const reach = verge >= 0.85 && verge < 6 ? verge : Math.min(1.1, verge * 0.65)
  const breadth = Math.min(width * 0.85, 2.4)
  const sin = Math.sin(wall.yaw), cos = Math.cos(wall.yaw)
  const apron = new BufferGeometry()
  const vertices = []
  const indices = []
  const sections = Math.ceil(reach / 0.40)
  for (let i = 0; i <= sections; i++) {
    const forward = reach * i / sections
    for (const side of [-breadth / 2, breadth / 2]) {
      const x = row.x + cos * side + sin * forward
      const z = row.z - sin * side + cos * forward
      const y = ground.heightAt(x, z) + 0.04
      vertices.push(side, (i === 0 ? Math.max(y, low + 0.04) : y) - holder.position.y, forward)
    }
    if (i) {
      const a = 2 * (i - 1)
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  apron.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  apron.setIndex(indices)
  apron.computeVertexNormals()
  const landing = new Mesh(apron, material.pavers)
  landing.receiveShadow = true
  holder.add(landing)
  const panel = office ? 'glass' : entrance === 'service' ? 'service' : 'timber'
  block(panel, width - 0.20, height - 0.24, 0.034, 0, height / 2, 0.02)
  block('stone', 0.13, height, reveal, -width / 2 + 0.065, height / 2, reveal / 2)
  block('stone', 0.13, height, reveal, width / 2 - 0.065, height / 2, reveal / 2)
  block('stone', width, 0.22, reveal, 0, height - 0.11, reveal / 2)
  block('stone', width, 0.13, reveal, 0, 0.065, reveal / 2)
  if (office) {
    for (const side of [-1, 1]) {
      block('metal', 0.044, height - 0.22, 0.06, side * width * 0.28, height / 2, 0.054)
      block('metal', 0.034, 0.32, 0.045, side * 0.087, 1.08, 0.077)
    }
    block('metal', width - 0.18, 0.055, 0.065, 0, 2.26, 0.05)
    block('metal', 0.044, 2.15, 0.06, 0, 1.18, 0.059)
  } else {
    block('metal', 0.047, 0.36, 0.055, width * 0.26, 1.04, 0.067)
    if (entrance === 'service') {
      for (let n = 0; n < 5; n++) block('metal', width * 0.37, 0.034, 0.035, 0, 1.75 + n * 0.083, 0.051)
    } else {
      block('glass', width * 0.60, 0.28, 0.03, 0, 2.05, 0.051)
    }
  }
  return holder
}

export function createMaterialCache () {
  const commonMaterials = new Map()
  const resolved = new WeakMap()
  function reuseMaterial (material) {
    if (resolved.has(material)) return resolved.get(material)
    const surface = streetGlass(material)
    const key = materialKey(surface)
    if (!commonMaterials.has(key)) commonMaterials.set(key, surface)
    resolved.set(material, commonMaterials.get(key))
    return resolved.get(material)
  }
  return reuseMaterial
}
