// The local geometry uses one crown radius across X/Z and one height along Y.
import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from 'three'

export const TREE_FORMS = ['spreading', 'upright', 'palm', 'understory', 'bauhinia', 'royalPalm']
export const TREE_LOD_DISTANCES = [205, 650]
const WOOD = new Color('#827260')
const PALETTES = [
  ['#657d47', '#738b4b', '#526b42'],
  ['#667e50', '#7d9054', '#586e46'],
  ['#587341', '#71894a', '#557041'],
  ['#617d46', '#779350', '#537042'],
  ['#47734a', '#97ac51', '#365c3c'],
  ['#85a448', '#69934a', '#386638'],
].map(colors => colors.map(color => new Color(color)))

// Crown outline and silhouette gaps are authored as two overlapping tiers.
const CLOUDS = [
  [[0.1, .53, .58, .83], [1.22, .54, .66, .79], [2.51, .57, .60, .85],
    [3.60, .49, .68, .86], [4.83, .62, .62, .76], [5.68, .40, .69, .72],
    [.9, .26, .84, .80], [2.95, .24, .82, .74], [4.96, .27, .84, .77]],
  [[.32, .34, .60, .67], [1.64, .35, .64, .65], [3.22, .35, .58, .70],
    [4.74, .37, .64, .67], [.09, .31, .77, .69], [2.1, .27, .77, .64],
    [4.33, .29, .79, .65], [5.26, .13, .90, .65], [2.08, .11, .91, .60]],
  null,
  [[.11, .48, .44, .82], [1.27, .46, .49, .76], [2.56, .47, .54, .82],
    [3.82, .49, .51, .88], [5.22, .45, .54, .83], [2.1, .17, .72, 1.05]],
]

export function treeFormIndex (height, radius, seed) {
  if (height < 10 && seed < 0.38) return 3
  if (seed < 0.12 || (seed > 0.94 && radius / height < 0.28)) return 2
  return radius / height > 0.32 || seed < 0.40 ? 0 : 1
}

// Reuse planted positions and crown envelopes. Keep the SC-02 approach
// and Guangzhou Bridge corridor in their original planting scheme.
export function districtTree (x, z, height, radius, seed) {
  const base = treeFormIndex(height, radius, seed)
  const park = (x > -1550 && x < -160 && z > -240 && z < 75 && Math.abs(x + 510) > 65) ||
    (x > 330 && x < 515 && z > -1800 && z < -650) ||
    (x > -1300 && x < 940 && z > -620 && z < -460) ||
    (x > -2600 && x < -1700 && z > 1150 && z < 1900 && Math.abs(z - 1547) > 18)
  if (park && height >= 9 && radius >= 2.5) {
    if (seed > .78 && seed < .92) return 4
    if (seed < .11) return 5
  }
  return base
}

export function treeDimensions (form, height, radius) {
  if (form === 5) return [Math.min(18, height * 1.18), Math.min(4.2, radius * .94)]
  if (form === 4) return [Math.min(10, height * .9), radius]
  if (form === 3) return [height * 0.36, radius * 0.55]
  if (form === 2) return [height * 0.9, radius * 0.83]
  return [height, radius]
}

export function treeLod (distance) {
  if (distance < TREE_LOD_DISTANCES[0]) return 0
  if (distance < TREE_LOD_DISTANCES[1]) return 1
  return 2
}

export function treeFormGeometry (form, lod) {
  const positions = [], normals = [], texcoords = [], colors = [], indices = []
  const royal = form === 5
  const palette = PALETTES[form]
  const vertex = (point, normal, u, v, color) => {
    positions.push(point.x, point.y, point.z)
    normals.push(normal.x, normal.y, normal.z)
    texcoords.push(u, v)
    colors.push(color.r, color.g, color.b)
    return positions.length / 3 - 1
  }
  const join = (a, b, c, d) => indices.push(a, b, c, a, c, d)
  const tube = (rings, sides) => {
    const start = positions.length / 3
    for (let j = 0; j < rings.length; j++) {
      const [x, y, z, radius] = rings[j]
      const [x0, y0, z0] = rings[Math.max(0, j - 1)]
      const [x1, y1, z1] = rings[Math.min(rings.length - 1, j + 1)]
      const axis = new Vector3(x1 - x0, y1 - y0, z1 - z0).normalize()
      const along = new Vector3(axis.y, -axis.x, 0).normalize()
      const across = new Vector3().crossVectors(axis, along)
      for (let i = 0; i < sides; i++) {
        const a = i * Math.PI * 2 / sides
        const normal = along.clone().multiplyScalar(Math.cos(a)).addScaledVector(across, Math.sin(a))
        const shape = 1 + 0.11 * Math.cos(3 * a + y * 4)
        const point = new Vector3(x, y, z).addScaledVector(normal, radius * shape)
        vertex(point, normal, form === 2 || royal ? -2 : -1, y, WOOD)
      }
      if (!j) continue
      for (let i = 0; i < sides; i++) {
        const a = start + (j - 1) * sides + i
        const b = start + (j - 1) * sides + (i + 1) % sides
        join(a, b, b + sides, a + sides)
      }
    }
  }
  const cloud = (center, angle, width, height, tilt, tile, color) => {
    const across = new Vector3(Math.cos(angle), tilt, Math.sin(angle)).multiplyScalar(width * .5)
    const up = new Vector3(-Math.sin(angle) * tilt, 1, Math.cos(angle) * tilt).multiplyScalar(height * .5)
    const base = positions.length / 3
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const point = center.clone().addScaledVector(across, x).addScaledVector(up, y)
      const normal = new Vector3(
        point.x * .62 + x * across.x * .7,
        .50 + (point.y - .66) * 2.4,
        point.z * .62 + x * across.z * .7,
      ).normalize()
      vertex(point, normal, (tile + (x < 0 ? .02 : .98)) / 3, y < 0 ? .02 : .98, color)
    }
    join(base, base + 1, base + 2, base + 3)
  }
  if (form === 2 || royal) {
    const stem = royal ? [[0, -.025, 0, .065], [.01, .3, 0, .048], [.02, .68, 0, .04], [.02, .84, 0, .032]] : [[0, -.025, 0, .047], [.02, .29, -.03, .038], [.085, .58, -.047, .031], [.17, .81, -.08, .026]]
    tube(lod === 0 ? stem : stem.filter((_, i) => i !== 1 && (lod === 1 || i !== 2)), [7, 5, 3][lod])
    const fronds = [12, 9, 5][lod], segments = [4, 3, 2][lod]
    for (let i = 0; i < fronds; i++) {
      const a = i * Math.PI * 2 / fronds + .14 * Math.cos(i * 5)
      const layers = i % 3
      const reach = .64 + .23 * (layers / 2) + .12 * Math.sin(i * 2.4)
      const direction = new Vector3(Math.cos(a), 0, Math.sin(a))
      const across = new Vector3(-direction.z, 0, direction.x)
      const base = positions.length / 3
      for (let j = 0; j <= segments; j++) {
        const t = j / segments
        const p = royal
          ? new Vector3(.02, .84 + (.42 - .09 * layers) * t - .39 * t * t, 0)
          : new Vector3(.17, .81 + (.48 - .046 * layers) * t - (.36 + .095 * layers) * t * t, -.08)
        p.addScaledVector(direction, reach * t * (royal ? 1.26 : 1))
        const n = new Vector3(direction.x * .43, .92 - .6 * t, direction.z * .43).normalize()
        for (const side of [-1, 1]) {
          const edge = p.clone().addScaledVector(across, .205 * side)
          edge.y += .03 * side * Math.cos(i * 2)
          vertex(edge, n, (2 + (side < 0 ? .02 : .98)) / 3, .02 + .96 * t, palette[layers])
        }
        if (j > 0) join(base + 2 * j - 2, base + 2 * j - 1, base + 2 * j + 1, base + 2 * j)
      }
    }
  } else {
    const low = form === 3
    const bend = form === 0 ? -.05 : .03
    const stem = low
      ? [[0, -.03, 0, .041], [.02, .28, -.02, .027], [.05, .57, .015, .014]]
      : [[0, -.022, 0, .049], [bend * .35, .10, .012, .039], [bend, .33, .023, .029],
          [bend * .2, .53, -.024, .021], [.08, .73, -.01, .008]]
    if (lod < 2 || low) tube(lod === 0 ? stem : [stem[0], stem[2], ...stem.slice(3)], [7, 5, 3][lod])
    if (lod === 0 && !low) {
      for (const [x, z] of [[-.26, .19], [.32, -.13]]) {
        tube([[0, .42, 0, .016], [x * .34, .56, z * .36, .011], [x, .69, z, .003]], 4)
      }
    }
    for (const [i, [angle, reach, y, width]] of CLOUDS[form === 4 ? 0 : form].entries()) {
      const center = new Vector3(Math.cos(angle) * reach, y, Math.sin(angle) * reach)
      if (form === 4) {
        center.y -= .045 * (i % 2)
        if (i % 2 === 1 && lod === 0) {
          const blossoms = center.clone().add(new Vector3(.08 * Math.cos(angle), .09, .08 * Math.sin(angle)))
          cloud(blossoms, angle + .65, width * .64, .19, .25, 1, new Color(i % 4 === 1 ? '#ff92d2' : '#ee419a'))
        }
      }
      const height = low ? .47 : form === 0 ? .31 : .33
      const count = [4, 3, 1][lod]
      for (let j = 0; j < count; j++) {
        const p = center.clone()
        p.y += [0, .025, -.05, .07][j]
        p.x += [.03, -.075, .08, -.05][j] * Math.sin(i * 2.4)
        p.z += [0, .075, -.05, .055][j] * Math.cos(i * 1.5)
        cloud(p, angle + [0.19, 1.65, .92, -.59][j], width * (lod === 2 ? 1.2 : 1),
          height * (j ? .91 : 1), [0.08, -.26, .34, -.33][j], (i + j) % 2, form === 4 && (i + j) % 3 === 1 ? new Color('#e05caa') : palette[(i + j) % 3])
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(texcoords, 2))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  return geometry
}
