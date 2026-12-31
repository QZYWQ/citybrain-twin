// Architectural accents only. The tiles, navigable decks and boat clearance stay authoritative.
import { DoubleSide, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { shared } from '../materials/building.js'
import { Kit } from './kit.js'
import { westRail, eastRail, walk, outerWalk, ctf, ifc } from './axis-sites.js'

const pearl = [.76, .82, .85]
const steel = [.31, .45, .53]
const brass = [.77, .53, .27]
const up = [0, 1, 0]
const lift = ([x, y, z], h) => [x, y + h, z]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)

function chain (n, point, join) {
  let a = point(0)
  for (let i = 1; i <= n; i++) {
    const b = point(i / n)
    join(a, b, i)
    a = b
  }
}

// Square sections with flat normals, accumulated directly into one indexed buffer per site.
function beam (kit, a, b, radius, color = pearl, light = 0) {
  const axis = new Vector3().subVectors(new Vector3(...b), new Vector3(...a)).normalize()
  const u = new Vector3(Math.abs(axis.y) > .95 ? 1 : 0, Math.abs(axis.y) > .95 ? 0 : 1, 0)
    .cross(axis).normalize()
  const v = new Vector3().crossVectors(axis, u)
  const sides = [u, v, u.clone().negate(), v.clone().negate()]
  for (let i = 0; i < 4; i++) {
    const n = sides[i], tangent = sides[(i + 1) % 4]
    const corner = (p, sign) => new Vector3(...p).addScaledVector(n, radius).addScaledVector(tangent, sign * radius).toArray()
    kit.quad(corner(a, -1), corner(a, 1), corner(b, 1), corner(b, -1), n.toArray(), color, light)
  }
}

function railing (k, path) {
  path.slice(1).forEach((b, i) => {
    const a = path[i]
    beam(k, lift(a, 1.28), lift(b, 1.28), .13, pearl, 1)
    beam(k, lift(a, .58), lift(b, .58), .055)
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 4)
    for (let j = 0; j < n; j++) {
      const foot = mix(a, b, j / n)
      beam(k, foot, lift(foot, 1.28), .08, steel)
    }
  })
}

function liede (k) {
  for (const [side, path] of [westRail, eastRail.slice().reverse()].entries()) {
    railing(k, path)
    const sign = side ? 1 : -1
    const rail = z => {
      const i = path.findIndex(p => p[2] >= z)
      const a = path[i - 1], b = path[i]
      return mix(a, b, (z - a[2]) / (b[2] - a[2]))
    }
    const [x, y, z] = rail(-100)
    for (const dir of [-1, 1]) {
      const shell = (t, rib) => [
        x + sign * (8 * Math.sin(Math.PI * t) - 15.8 * t ** 4 + rib * 1.6),
        y + 112 * t,
        z + dir * (2 + (11 + rib * 4) * Math.sin(Math.PI * t) + 3 * (1 - t)),
      ]
      for (const rib of [-1, 0, 1]) {
        chain(32, t => shell(t, rib), (a, b) => beam(k, a, b, rib ? 1.3 : 2.75, rib ? pearl : steel, rib === 1 ? 1 : 0))
      }
      for (let j = 1; j <= 16; j++) {
        beam(k, shell(.55 + .026 * j, 1), lift(rail(z + dir * (25 + 10.5 * j)), 1), .18)
      }
    }
    beam(k, lift(rail(z - 6), 2.1), lift(rail(z + 6), 2.1), 2.1, steel)
  }
}

// The north ramp already follows the OSM deck. Close its last metres
// to the quay. The south landing sits 16 m above dry land.
function landings (k) {
  k.quad([-25.08, 3.15, -155.64], [-26.75, 3.15, -157.08],
    [-23.55, 3.0, -160.78], [-21.88, 3.0, -159.34], up, steel)
  const a = lift(walk.at(-1), .07), b = lift(outerWalk.at(-1), .07)
  const point = (base, t, level = t) => [base[0] + 31 * t, base[1] - 16.18 * level, base[2] + 22.2 * t]
  const normal = [.813, 0, .582]
  for (let i = 0; i < 96; i++) {
    const t = i / 96, next = (i + 1) / 96
    const left = point(a, next, t), right = point(b, next, t)
    k.quad(point(a, t), point(b, t), right, left, up, pearl)
    k.quad(left, right, point(b, next), point(a, next), normal, steel)
  }
  k.quad(lift(a, -.28), lift(b, -.28), lift(point(b, 1), -.28), lift(point(a, 1), -.28), [0, -1, 0], steel)
  for (const edge of [a, b]) {
    beam(k, lift(edge, -.18), lift(point(edge, 1), -.18), .21, steel)
    beam(k, lift(edge, 1.2), lift(point(edge, 1), 1.2), .09)
    for (let j = 0; j <= 10; j++) {
      const foot = point(edge, j / 10)
      beam(k, foot, lift(foot, 1.2), .065, steel)
    }
  }
  for (const t of [0, .33, .66]) {
    const [x, y, z] = point(mix(a, b, .5), t)
    k.box(x, (y + 2.9) / 2, z, 1.5, y - 2.9, 1.5, steel)
  }
}

function haixin (k) {
  landings(k)
  railing(k, walk)
  railing(k, outerWalk)
  const distance = [0]
  for (let i = 1; i < walk.length; i++) {
    const [x, , z] = walk[i], prev = walk[i - 1]
    distance.push(distance[i - 1] + Math.hypot(x - prev[0], z - prev[2]))
  }
  const arch = i => {
    const [x, y, z] = outerWalk[i]
    const rise = Math.sin(Math.PI * distance[i] / distance.at(-1))
    return [x - 16 * rise, y + 1.45 + 55 * rise, z + 13 * rise]
  }
  for (let i = 1; i < walk.length; i++) {
    const a = walk[i - 1], b = walk[i], c = outerWalk[i], d = outerWalk[i - 1]
    const wood = [.58, .38, .22]
    k.quad(...[a, b, c, d].map(p => lift(p, .07)), up, wood)
    beam(k, arch(i - 1), arch(i), 1.42)
    beam(k, lift(arch(i - 1), 1.42), lift(arch(i), 1.42), .28, brass, 1)
    beam(k, c, arch(i), .13, pearl)
    beam(k, lift(a, .09), lift(d, .09), .055, brass)
    beam(k, lift(a, .28), lift(b, .28), .28, steel)
  }
}

// Match the scale and height breaks of pipeline/03_building_tiles.py. Split
// diamonds at every polygon corner so no chord cuts through the façade.
function tower (k, east) {
  const [ring, cx, cz, base, height, tiers] = east
    ? [ctf, 574.3, -1015.4, 3, 530, [[.46, 1], [.72, .9], [.86, .8], [.95, .68], [1, .52]]]
    : [ifc, 293.4, -1024.5, 3.7, 440.2, [[.9, 1], [.96, .92], [1, .78]]]
  let bottom = base
  for (const [fraction, scale] of tiers) {
    const top = base + height * fraction
    const point = ([x, z], y) => [cx + (x - cx) * (scale + .017), y, cz + (z - cz) * (scale + .017)]
    for (let i = 1; i < ring.length; i++) {
      const a = point(ring[i - 1], bottom), b = point(ring[i], bottom)
      const h = top - bottom
      const span = Math.hypot(b[0] - a[0], b[2] - a[2])
      beam(k, lift(a, h), lift(b, h), .44, east ? brass : pearl, east ? 2 : 1)
      if (east) {
        const n = Math.ceil(span / 3.2)
        for (let j = 0; j < n; j++) {
          const p = mix(a, b, j / n)
          beam(k, p, lift(p, h), .24, pearl, j === 0 ? 2 : 0)
        }
      } else {
        const n = Math.ceil(h / 19)
        for (let j = 0; j < n; j++) {
          const lo = h * j / n, hi = h * (j + 1) / n
          beam(k, lift(a, lo), lift(b, hi), .29, steel, j % 4 === 0 ? 1 : 0)
          beam(k, lift(b, lo), lift(a, hi), .29, steel)
        }
      }
    }
    bottom = top
  }
  if (!east) {
    const rim = t => [cx + 25 * Math.cos(t), bottom + 7 + 5 * Math.cos(t), cz + 21 * Math.sin(t)]
    chain(60, t => rim(t * Math.PI * 2), (a, b) => {
      beam(k, a, b, .72, pearl, 1)
      beam(k, [a[0], bottom - .5, a[2]], a, .32, steel)
    })
  }
}

function stage (k) {
  // East of the existing curved grandstand on Haixinsha, facing west.
  const arc = (t, r, h) => [395 - r * Math.cos(t), 3 + h, -344 + r * Math.sin(t)]
  for (let j = 0; j < 14; j++) {
    const r = 112 + j * 2.3, h = .7 + j * 1.12
    chain(32, t => (t - .5) * 1.24, (a, b) => {
      k.quad(arc(a, r, h), arc(b, r, h), arc(b, r + 2.35, h), arc(a, r + 2.35, h), up, steel)
      k.quad(arc(a, r, h), arc(a, r, 0), arc(b, r, 0), arc(b, r, h), [1, 0, 0], pearl)
      if (j % 3 === 1) beam(k, arc(a, r, h), arc(b, r, h), .17, brass, 2)
    })
  }
  for (let j = 0; j < 4; j++) {
    const x = 343 + 48 * j
    k.box(x, 3.64, -344, 45, 1.4, 67, steel)
    for (const sign of [-1, 1]) {
      const sail = (t, edge) => [x + 13 * t * t, 4 + 72 * t, -344 + sign * (edge ? 3 + 29 * (1 - t ** 1.7) : 1)]
      chain(24, t => t, (a, b) => {
        k.quad(sail(a, 0), sail(a, 1), sail(b, 1), sail(b, 0), [-1, 0, 0], [.11, .27, .39], 3)
        beam(k, sail(a, 1), sail(b, 1), .55, pearl, 1)
        beam(k, sail(a, 0), sail(b, 0), .86)
        beam(k, sail(a, 0), sail(a, 1), .12, steel)
      })
      beam(k, [x - 21, 4, -344 + sign * 31], sail(.87, 1), .28)
    }
    for (const z of [-377, -311]) beam(k, [x - 22, 4.4, z], [x + 22, 4.4, z], .28, pearl, 1)
  }
}

export function axisLandmarks () {
  const group = new Group()
  group.name = 'pearl-river-landmarks'
  const material = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: .38, metalness: .28 })
  material.onBeforeCompile = shader => {
    shader.uniforms.uNight = shared.uNight
    shader.uniforms.uTime = shared.uTime
    shader.vertexShader = 'attribute float aPart; varying vec4 site;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nsite = vec4(position, aPart);')
    shader.fragmentShader = 'uniform float uNight, uTime; varying vec4 site;\n' + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', `
      float pulse = .5 + .5 * sin(dot(site.xyz, vec3(.04,.063,.046)) - 2.1*uTime);
      if (site.w > 2.5) {
        float band = sin(site.y * .27 + site.z * .12 + 2.0*uTime);
        totalEmissiveRadiance += uNight * mix(vec3(.05,.48,.94), vec3(.85,.18,.48), pulse) * (.43 + .17*band);
      } else if (site.w > .5) {
        vec3 hue = site.w > 1.5 ? vec3(1.,.59,.21) : vec3(.23,.79,1.);
        totalEmissiveRadiance += hue * uNight * (1.25 + 2.0*pow(pulse, 4.));
      }`)
  }
  // Group nearby sites without forcing the eastern bridge into every west-bank view.
  const batches = [
    ['liede', liede],
    ['haixin', haixin],
    ['axis-towers', k => { tower(k, false); tower(k, true) }],
    ['haixinsha', stage],
  ]
  for (const [name, draw] of batches) {
    const k = new Kit()
    draw(k)
    const mesh = new Mesh(k.build(), material)
    mesh.name = name
    group.add(mesh)
  }
  group.dispose = () => {
    group.removeFromParent()
    for (const mesh of group.children) mesh.geometry.dispose()
    group.clear()
    material.dispose()
  }
  return group
}
