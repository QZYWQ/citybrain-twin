import { refOf } from '../roam/building-refs.js'
import { commerceRows, inCommerce } from './street-commerce.js'
import { streetPlantingRows } from './street-planting.js'

// The street is named, not numbered: growing the District renumbers the traffic graph's links (T12), so the way and its
// two OSM nodes pick the link out (pipeline/10_traffic.py writes them). SAMPLE.link is the index the shipped data happens
// to give it, kept for the reports that quote one.
export const SAMPLE = {
  way: 519662802, from: 12723370589, to: 5066761077,
  link: 2835, startM: 56.94, endM: 93.55, sidewalkM: 10.8, curbM: 9.4, taxiM: 7.95,
}

// The link SAMPLE names, wherever the traffic graph has put it.
export function sampleLink (net) {
  const i = net.links.findIndex(l => l.way === SAMPLE.way && l.n0 === SAMPLE.from && l.n1 === SAMPLE.to)
  if (i < 0) throw new Error('Street frontage has no link in its commissioned direction')
  return i
}

export const SHOPS = ['SM_Shop_ChaChaanTeng.glb', 'SM_Shop_Changfen.glb', 'SM_Shop_Liangcha.glb']
export const UPPERS = ['SM_Shop_Upper_Mosaic80.glb', 'SM_Shop_Upper_Tile90.glb', 'SM_Shop_Upper_Parapet.glb']
export const TREES = ['SM_Tree_Banyan_Hero.glb', 'SM_Tree_Camphor_Hero.glb', 'SM_Tree_Kapok_Hero.glb']

// Left matches scripts/next-street-candidates.mjs sideFacts: leftOfTravel is the negative of pointAt's (rx, rz).
function rawPointAt (pts, dist) {
  let run = 0
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x
    const dz = pts[i].z - pts[i - 1].z
    const ds = Math.hypot(dx, dz)
    if (run + ds >= dist || i === pts.length - 1) {
      const t = ds < 1e-6 ? 0 : Math.max(0, Math.min(1, (dist - run) / ds))
      const n = ds || 1
      return {
        x: pts[i - 1].x + dx * t,
        y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t,
        z: pts[i - 1].z + dz * t,
        tx: dx / n,
        tz: dz / n,
        lx: dz / n,
        lz: -dx / n,
      }
    }
    run += ds
  }
  const p = pts[pts.length - 1]
  return { x: p.x, y: p.y, z: p.z, tx: 1, tz: 0, lx: 0, lz: -1 }
}

// Smooth the offset normal through the short bend so adjacent paving edges share positions.
export function pointAt (pts, dist) {
  const p = rawPointAt(pts, dist)
  const a = rawPointAt(pts, dist - 1), b = rawPointAt(pts, dist + 1)
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
  return { ...p, tx: (b.x - a.x) / len, tz: (b.z - a.z) / len, lx: (b.z - a.z) / len, lz: -(b.x - a.x) / len }
}

export function polyLength (pts) {
  let n = 0
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)
  return n
}

export function pose (pts, station, lateral) {
  const a = pointAt(pts, station)
  return { station, lateral, x: a.x + a.lx * lateral, z: a.z + a.lz * lateral, tx: a.tx, tz: a.tz, lx: a.lx, lz: a.lz }
}

// Local +X along travel. Three.js yaw sends local +X to (cos yaw, -sin yaw).
export function yawAlong (tx, tz) {
  return Math.atan2(-tz, tx)
}

// Shop fronts face the roadway, back toward the left sidewalk's outer side.
export function yawFaceRoad (lx, lz) {
  return Math.atan2(-lx, -lz)
}

// One run of 4 m paving modules covering [from, to] with no seam: the module is 4 m long in its own geometry, so the
// pitch it is placed at is the length it is baked to. Baking every module to the sample's 3.661 m while placing it at
// 4 m left a 0.339 m strip of bare terrain every 4 m along the link (2026-11-20).
export function pavingRun (from, to) {
  const count = Math.max(1, Math.ceil((to - from) / 4 - 1e-9))
  const pitch = (to - from) / count
  return Array.from({ length: count }, (_, i) => ({ station: from + (i + 0.5) * pitch, stretch: pitch / 4 }))
}

export function layoutSample (pts) {
  const { startM, endM, curbM } = SAMPLE
  const rows = []
  const push = (file, station, lateral, aim, extra) => rows.push({ file, ...pose(pts, station, lateral), aim, ...extra })
  const count = Math.ceil((endM - startM) / 4)
  const span = (endM - startM) / count
  const paving = Array.from({ length: count }, (_, i) => startM + (i + 0.5) * span)
  for (const s of paving) {
    push('SM_Paving_Sidewalk_GZ_4m.glb', s, 11.4, 'travel', { stretch: span / 4 })
    push('SM_Paving_Curb_4m.glb', s, curbM - 0.15, 'travel', { stretch: span / 4 })
    push('SM_Paving_Tactile_Guide_4m.glb', s, 10.2, 'travel', { stretch: span / 4 })
  }
  // The recessed parking bay ends at 9.125 m; the 4 m sidewalk covers 9.4–13.4 m.
  for (let cycle = 0; cycle < 2; cycle++) {
    SHOPS.forEach((file, i) => {
      const station = Math.round((startM + 3 + (cycle * 3 + i) * 6) * 100) / 100
      push(file, station, 14.6, 'faceRoad')
      push(UPPERS[i], station, 14.6, 'faceRoad')
    })
  }
  TREES.forEach((file, i) => push(file, 62.94 + i * 12, 12.8, 'travel'))
  push('SM_Furn_Lamp_Pedestrian.glb', 68.94, 12.3, 'travel')
  push('SM_Furn_Bin.glb', 80.94, 12.3, 'travel')
  push('SM_Furn_Planter_Stone.glb', 92.94, 12.3, 'travel')
  push('SM_Decal_Puddle_01.glb', 70, 11.4, 'travel')
  push('SM_Decal_WetPatch_01.glb', 82, 11.4, 'travel')
  push('SM_Veh_Taxi.glb', 75.25, SAMPLE.taxiM, 'travel')
  return rows
}

// The verified 36 m block stays as it is. The rest of this one link gets the same pattern.
export function layoutLink (pts) {
  const rows = layoutSample(pts)
  const length = polyLength(pts)
  const push = (file, station, lateral, aim, extra) => rows.push({ file, ...pose(pts, station, lateral), aim, ...extra })
  // The sample block is already laid by layoutSample; everything here is outside it.
  const taken = station => station > SAMPLE.startM - 4 && station < SAMPLE.endM + 4
  // Paving covers the whole link, in runs that end exactly where the sample block starts and stops: no bare strip at
  // either end, and every run's pitch is the length its modules are baked to.
  for (const run of [pavingRun(0, SAMPLE.startM), pavingRun(SAMPLE.endM, length)]) {
    for (const { station, stretch } of run) {
      // Full precision: a run's modules share edges only if their stations are not rounded to centimetres. Rounding
      // to 2 dp left 2–6 mm slivers of bare terrain at some joins.
      push('SM_Paving_Sidewalk_GZ_4m.glb', station, 11.4, 'travel', { stretch })
      push('SM_Paving_Curb_4m.glb', station, SAMPLE.curbM - 0.15, 'travel', { stretch })
      push('SM_Paving_Tactile_Guide_4m.glb', station, 10.2, 'travel', { stretch })
    }
  }
  let shop = 0
  for (let s = 8; s < length - 8; s += 6) {
    const station = Math.round(s * 100) / 100
    if (taken(station)) continue
    const file = SHOPS[shop % 3]
    const upper = UPPERS[shop % 3]
    shop++
    push(file, station, 14.6, 'faceRoad')
    push(upper, station, 14.6, 'faceRoad')
  }
  let tree = 0
  const trees = []
  for (let s = 14; s < length - 10; s += 12) {
    const station = Math.round(s * 100) / 100
    if (taken(station)) continue
    push(TREES[tree % 3], station, 12.8, 'travel')
    trees.push(station)
    tree++
  }
  // Street furniture and decals along the rest of the link, on the same side of the walking band as the sample's:
  // lamps, a bin and a stone planter at 12.3 m, puddles and wet patches at 11.4 m, all clear of the 10.3–11.31 m band
  // the walker actually uses and of each tree trunk. The sample's three items and two decals stay exactly where the
  // T11 proof put them; these are stations outside that block only.
  const clear = (list, station, gap) => list.every(s => Math.abs(s - station) >= gap)
  for (let s = 20; s < length - 6; s += 24) {
    const station = Math.round(s * 100) / 100
    if (taken(station) || !clear(trees, station, 2.5)) continue
    push('SM_Furn_Lamp_Pedestrian.glb', station, 12.3, 'travel')
  }
  for (let s = 34; s < length - 6; s += 71) {
    const station = Math.round(s * 100) / 100
    if (taken(station) || !clear(trees, station, 2.5)) continue
    push('SM_Furn_Bin.glb', station, 12.3, 'travel')
  }
  for (let s = 47; s < length - 10; s += 96) {
    const station = Math.round(s * 100) / 100
    if (taken(station) || !clear(trees, station, 3)) continue
    push('SM_Furn_Planter_Stone.glb', station, 12.3, 'travel')
  }
  let decal = 0
  for (let s = 16; s < length - 6; s += 31) {
    const station = Math.round(s * 100) / 100
    if (taken(station)) continue
    push(decal % 2 === 0 ? 'SM_Decal_Puddle_01.glb' : 'SM_Decal_WetPatch_01.glb', station, 11.4, 'travel')
    decal++
  }
  return rows
}

// The two known Footprints have inferred commercial use, not known shops or doors.
const SAMPLE_SHOPS = [
  { station: 74, ref: 'a4e56360-0e26-40c5-969d-3e6099d8561f', file: SHOPS[0] },
  { station: 89, ref: '6e7b07f0-bacc-435b-aa63-5c4fe093996f', file: SHOPS[2] },
]
// These addresses are Footprint references. Only the use is inferred; these are visual entrances.
const SAMPLE_ENTRANCES = [
  { station: 58, ref: 'a602e745-0d58-4353-96c2-91a095b18f5f', use: 'office' },
  { station: 66, ref: 'cba25bb9-95b4-4e91-acba-26da1d967067', use: 'office' },
  { station: 98, ref: 'c87d9e73-2524-4d4e-94b6-082edc611c9b', use: 'service' },
  { station: 125, ref: 'e9b10026-95d9-4e90-a72f-64251023b0fe', use: 'neutral' },
  { station: 139, ref: 'f37f364e-e27c-4127-a245-1bef115f77eb', use: 'office' },
  { station: 163, ref: 'a59f9fe0-e3f6-454f-adc1-907b52fee6a4', use: 'office' },
]
export const visualFacadeRefs = [
  ...SAMPLE_SHOPS.map(({ref}) => [ref, 2]),
  ...SAMPLE_ENTRANCES.map(({ref, use}) => [ref, use === 'service' ? 3 : use === 'neutral' ? 4 : 2]),
]

function firstWall (ground, ray, buildingId) {
  const footprint = ground.building?.(buildingId)
  if (!footprint) return null
  const { ring } = footprint
  const cross = (ax, az, bx, bz) => ax * bz - az * bx
  let closest = null
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i]
    const [nx, nz] = ring[(i + 1) % ring.length]
    const dx = nx - x, dz = nz - z
    const det = cross(ray.lx, ray.lz, dx, dz)
    if (Math.abs(det) < 0.0001) continue
    const lateral = cross(x - ray.x, z - ray.z, dx, dz) / det
    const fraction = cross(x - ray.x, z - ray.z, ray.lx, ray.lz) / det
    if (fraction < 0 || fraction > 1 || lateral <= 0 || lateral >= (closest?.lateral ?? 32)) continue
    const span = Math.hypot(dx, dz)
    const flip = cross(dx, dz, ray.lx, ray.lz) > 0 ? -1 : 1
    closest = {
      x: ray.x + ray.lx * lateral, z: ray.z + ray.lz * lateral, lateral, y: footprint.ground,
      yaw: Math.atan2(-dz * flip, dx * flip), available: 2 * span * Math.min(fraction, 1 - fraction),
    }
  }
  return closest
}

function entranceRow (pts, ground, station, ref, id, use) {
  const ray = pointAt(pts, station)
  const wall = firstWall(ground, ray, id)
  if (!wall || wall.lateral < 13.75 || wall.available < 2.1) return null
  const width = Math.min(use === 'office' ? 3.8 : 2.6, wall.available - 0.24)
  const outwardX = Math.sin(wall.yaw), outwardZ = Math.cos(wall.yaw)
  const x = wall.x + outwardX * 0.035, z = wall.z + outwardZ * 0.035
  for (const along of [-width / 2, 0, width / 2]) {
    for (const depth of [0.22, 0.8]) {
      const px = x + along * outwardZ + depth * outwardX
      const pz = z - along * outwardX + depth * outwardZ
      if (!ground.walkable(px, pz)) return null
    }
  }
  return {
    ...pose(pts, station, wall.lateral), x, z, wall, width, file: 'entrance-' + use,
    entrance: use, buildingRef: ref, visualDoor: true,
  }
}

export function layoutVisualStreet (pts, ground, resolveRef = refOf) {
  const length = polyLength(pts)
  const rows = layoutLink(pts).filter(row =>
    !row.file.startsWith('SM_Shop_') && !row.file.startsWith('SM_Tree_') && !row.file.includes('Planter') &&
    (!inCommerce(row.station) || row.file.includes('Paving')))
  const at = (station, lateral) => pose(pts, station, lateral)
  rows.push(...commerceRows(length, at, ground))
  for (const { station, ref, use } of SAMPLE_ENTRANCES) {
    if (station >= length || inCommerce(station)) continue
    const id = resolveRef(ref)
    if (id == null) continue
    const row = entranceRow(pts, ground, station, ref, id, use)
    if (row) rows.push(row)
  }
  rows.push(...streetPlantingRows(length, (station, lateral) => pose(pts, station, lateral), SAMPLE.curbM, ground, rows))
  return rows
}

export const OMITTED = [
  { file: 'SM_Furn_BusStop.glb', reason: 'T10 says placement still depends on the street. This sample has no stop record.' },
  { file: 'SM_Character_Protagonist.glb', reason: 'The file has no clips. The existing protagonist stays.' },
  { file: 'SM_Veh_DeliveryVan.glb', reason: 'The taxi and sedan have dedicated bays. There is no delivery van bay.' },
  { file: 'SM_Paving_Tactile_4m.glb', reason: 'excluded_origin. Origin sits at X 7..11.' },
  { file: 'kloofendal_overcast_puresky_1k.hdr', reason: 'HDRI stays out until a compatibility check.' },
  { file: 'qwantani_dusk_2_puresky_2k.hdr', reason: 'HDRI stays out until a compatibility check.' },
]

export function linkPoints (P, link) {
  const pts = []
  for (let i = 0; i < link.n; i++) {
    const o = (link.a + i) * 3
    pts.push({ x: P[o], y: P[o + 1], z: P[o + 2] })
  }
  return pts
}

// Project onto the offset walking curve. Projecting onto the road centre at a bend
// can snap to a neighbouring segment eight metres away from the walker's path.
const walkCurves = new WeakMap()
export function project (pts, x, z) {
  let curve = walkCurves.get(pts)
  if (!curve) {
    curve = []
    const length = polyLength(pts)
    for (let s = 0; s <= length; s += 0.5) curve.push(pose(pts, s, SAMPLE.sidewalkM))
    const tail = curve[curve.length - 1]
    if (!tail || length - tail.station > 1e-3) curve.push(pose(pts, length, SAMPLE.sidewalkM))
    walkCurves.set(pts, curve)
  }
  let best = Infinity, result = null
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1], b = curve[i]
    const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz
    if (len2 < 1e-9) continue
    const along = ((x - a.x) * dx + (z - a.z) * dz) / len2
    const t = Math.max(0, Math.min(1, along))
    const px = x - a.x - dx * t, pz = z - a.z - dz * t
    const d = Math.hypot(px, pz)
    if (d < best) {
      best = d
      const pastEnd = (i === 1 && along < 0) || (i === curve.length - 1 && along > 1)
      const span = Math.sqrt(len2)
      const lx = dz / span, lz = -dx / span
      result = {
        station: a.station + (pastEnd ? along : t) * (b.station - a.station),
        lateral: SAMPLE.sidewalkM + px * lx + pz * lz,
        lx, lz,
      }
    }
  }
  return result
}

const walkBounds = new WeakMap()
export function nearWalk (pts, x, z, radius = 0) {
  let bounds = walkBounds.get(pts)
  if (!bounds) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    const length = polyLength(pts)
    for (let s = 0; s <= length; s += 8) {
      const p = pose(pts, s, 10)
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z)
    }
    bounds = [minX - 16, maxX + 16, minZ - 16, maxZ + 16]
    walkBounds.set(pts, bounds)
  }
  return x >= bounds[0] - radius && x <= bounds[1] + radius && z >= bounds[2] - radius && z <= bounds[3] + radius
}

export function touchesWalk (pts, x, z, radius = 0, commerce = false) {
  if (!nearWalk(pts, x, z, radius)) return false
  const p = project(pts, x, z)
  return p.station >= -radius && p.station <= polyLength(pts) + radius &&
    p.lateral + radius >= 6.6 && p.lateral - radius <= (commerce && inCommerce(p.station) ? 18.5 : 13.6)
}
