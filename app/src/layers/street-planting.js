import { BoxGeometry, InstancedMesh, Matrix4, MeshStandardMaterial } from 'three'
import { inCommerce, KAPOK } from './street-commerce.js'

// The 400 mm tactile strip begins at 10.00 m. Keep the full pit between it and the kerb.
export const STREET_PLANTING = {
  lateral: 9.8, tactileEdge: 10, walkEdge: 10.3, clearHeight: 2.8, rootDepth: 0.075,
  pit: { length: 2.38, width: 0.52, offset: 0.08, rim: 0.065, rise: 0.045 },
  trees: [
    { file: 'canopy-spreading.glb', height: 8.7, clearHeight: 3.05, trunkRadius: 0.155, rotation: 0.1 },
    { file: 'canopy-upright.glb', height: 10.4, clearHeight: 3.05, trunkRadius: 0.145, rotation: 1.9 },
  ],
  shrub: 'underplanting.glb',
}
const STATIONS = [16, 29, 42, 52, 63, 82, 94, 103, 112, 121, 130, 139, 149, 158, 168, 177, 187, 199, 210, 221]
const UNPLANTED = new Set([16, 52, 82, 199])
const KAPOK_STATIONS = new Set([103, 121, 168])

export function streetPlantingRows (length, pose, curb, ground, rows) {
  const { lateral, tactileEdge, walkEdge, clearHeight, rootDepth, pit, trees } = STREET_PLANTING
  const halfLength = pit.length / 2
  const inner = lateral - pit.offset - pit.width / 2
  const outer = lateral - pit.offset + pit.width / 2
  if (inner < curb || outer >= tactileEdge) return []
  return STATIONS.flatMap((station, i) => {
    const kapok = inCommerce(station) && KAPOK_STATIONS.has(station) && rows.some(row => row.synthetic)
    const tree = kapok
      ? { file: KAPOK, height: 11.15, clearHeight: 3.1, trunkRadius: 0.145, rotation: 1.35, scale: 0.78 }
      : trees[i % trees.length]
    if (station - halfLength < 1.6 || station + halfLength > length - 1.6) return []
    if (tree.clearHeight - rootDepth < clearHeight || lateral + tree.trunkRadius >= walkEdge ||
      lateral - tree.trunkRadius < inner || lateral + tree.trunkRadius > outer) return []
    const inFront = rows.some(row => {
      const distance = Math.abs(row.station - station)
      if (row.entrance) return distance < halfLength + (row.width ?? 3.2) / 2 + 0.35
      if (row.file === 'SM_Veh_Taxi.glb') return distance < halfLength + 3.5
      return row.file.startsWith('SM_Furn_') && row.lateral < 11.6 && distance < halfLength + 0.8
    })
    if (inFront) return []
    for (const along of [-halfLength, 0, halfLength]) {
      for (const across of [inner, outer]) {
        const point = pose(station + along, across)
        if (!ground.walkable(point.x, point.z)) return []
      }
    }
    const position = pose(station, lateral)
    if (!ground.walkable(position.x, position.z) || ground.near(position.x, position.z, tree.trunkRadius).length) return []
    return [{ ...position, ...tree, pit, shrub: !UNPLANTED.has(station), kapok }]
  })
}

export function createTreePitMaterials () {
  const soil = new MeshStandardMaterial({ color: '#504435', roughness: 1 })
  soil.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPitUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPitUv = uv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPitUv;')
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 dirt = vPitUv * vec2(212.0, 43.0);
        float grit = fract(sin(dot(floor(dirt), vec2(23.7, 97.9))) * 45131.3);
        float pebble = 1.0 - smoothstep(0.22, 0.49, length(fract(dirt) - 0.5));
        diffuseColor.rgb *= 0.79 + 0.28 * grit + grit * pebble * 0.27;
      `)
  }
  return {
    granite: new MeshStandardMaterial({ color: '#797a74', roughness: 0.94 }),
    iron: new MeshStandardMaterial({ color: '#3d3d36', roughness: 0.88, metalness: 0.34 }),
    soil,
  }
}

export function appendTreePit (batches, row, materials, transform) {
  const { length, width, offset, rim, rise } = row.pit
  // Local +Z faces the kerb. The tree is slightly toward the walking side of the pit.
  const block = (material, w, h, d, x, y, z) => {
    if (!batches.has(material)) batches.set(material, [])
    batches.get(material).push(new Matrix4().makeScale(w, h, d).setPosition(x, y, z).premultiply(transform))
  }
  block(materials.soil, length - rim, 0.013, width - rim, 0, 0.008, offset)
  for (const sign of [-1, 1]) {
    block(materials.granite, length, rise, rim, 0, rise / 2, offset + sign * (width - rim) / 2)
    block(materials.granite, rim, rise, width - 2 * rim, sign * (length - rim) / 2, rise / 2, offset)
  }
  // Central soil collar, iron panels and planted pockets at both ends.
  for (const sign of [-1, 1]) {
    const end = row.shrub ? 0.56 : length / 2 - rim
    for (let x = 0.28; x < end; x += 0.064) {
      block(materials.iron, 0.026, 0.023, width - 2 * rim, sign * x, 0.024, offset)
    }
    for (const side of [-1, 1]) {
      block(materials.iron, end - 0.26, 0.021, 0.025, sign * (end + 0.26) / 2, 0.025, offset + side * 0.11)
    }
  }
}

export function installTreePits (group, batches) {
  const box = new BoxGeometry()
  for (const [material, matrices] of batches) {
    const mesh = new InstancedMesh(box, material, matrices.length)
    mesh.name = 'street-tree-pits'
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

export function fitKapokBole (root, row) {
  root.scale.setScalar(row.scale)
  root.traverse(mesh => {
    if (!mesh.isMesh || mesh.material.name !== 'M_BarkKapok') return
    const geometry = mesh.geometry.clone()
    const pos = geometry.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      const radius = Math.hypot(x, z) * row.scale
      if (radius <= row.trunkRadius || y >= 4.3) continue
      const t = Math.max(0, Math.min(1, (y - 3.6) / .7))
      const scale = Math.min(1, row.trunkRadius / radius) * (1 - t * t * (3 - 2 * t)) + t * t * (3 - 2 * t)
      pos.setXYZ(i, x * scale, y, z * scale)
    }
    geometry.computeVertexNormals()
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    mesh.geometry = geometry
  })
}
