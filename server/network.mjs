// In-memory Utility Network and surface buildings: spatial queries, Cross-Section and Isolation Analysis.
// Everything here is a real computation on the network's graph. The network itself is synthetic (ADR-0004).
import fs from 'node:fs'
import path from 'node:path'
import { RTree } from './rtree.mjs'

export const LAYERS = [
  { key: 'water', zh: '给水', pressure: true },
  { key: 'storm', zh: '雨水', pressure: false },
  { key: 'sewage', zh: '污水', pressure: false },
  { key: 'gas', zh: '燃气', pressure: true },
  { key: 'power', zh: '电力', pressure: false },
  { key: 'telecom', zh: '通信', pressure: false },
]

// Simulated Sensors (CONTEXT.md), one kind per reading the Cockpit shows. Where they stand is made up by rule (合成); what
// they read is simulated (模拟). reading is the matching field of simulated().
export const SENSOR_KINDS = [
  { key: 'waterPressure', zh: '给水压力', layer: 0, nodeKind: 'valve', reading: 'waterPressureMPa' },
  { key: 'stormFill', zh: '雨水充满度', layer: 1, nodeKind: 'manhole', reading: 'stormFillPct' },
  { key: 'sewerFlow', zh: '污水流量', layer: 2, nodeKind: 'manhole', reading: 'sewerFlowM3h' },
  { key: 'gasPressure', zh: '燃气压力', layer: 3, nodeKind: 'valve', reading: 'gasPressureKPa' },
]
export const SENSORS_PER_KIND = 5
export const SENSOR_GAP = 150          // m between two sensors of one kind, at least
export const SENSOR_APART = 40         // m between sensors of two kinds, at least, so their markers don't draw as one

const FUNC_ZH = { residential: '住宅', office: '办公', commercial: '商业', education: '教育', public: '公共', industrial: '工业', village: '城中村', other: '其他' }
const HEIGHT_BINS = [[0, 15], [15, 30], [30, 60], [60, 100], [100, 200], [200, 1000]]
const DN_BINS = [[0, 110], [110, 200], [200, 400], [400, 800], [800, 1200], [1200, 3000]]
const DEPTH_BINS = [[0, 1], [1, 2], [2, 3], [3, 5], [5, 8], [8, 40]]

function pointInPolygon (x, y, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function segsIntersect (a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const o1 = o(a, b, c); const o2 = o(a, b, d); const o3 = o(c, d, a); const o4 = o(c, d, b)
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)
}

function lineTouchesPolygon (coords, poly) {
  for (const p of coords) if (pointInPolygon(p[0], p[1], poly)) return true
  for (let i = 0; i < coords.length - 1; i++) {
    for (let j = 0, k = poly.length - 1; j < poly.length; k = j++) {
      if (segsIntersect(coords[i], coords[i + 1], poly[k], poly[j])) return true
    }
  }
  return false
}

// Floor-area provenance follows the buildings just summed (area × floors is unchanged above).
// OSM's own floor count is the only open floor source. A tagged height is open as a height, but the floor
// count derived from it is still an estimate, so it cannot open the area. Model, rule and curated floors are
// synthetic too. An empty set, or any floor source outside those five, cannot be attributed.
const SYNTHETIC_FLOOR = new Set(['tagged', 'model', 'estimate', 'curated'])

function floorAreaProvenance (buildings) {
  if (!buildings.length) return null
  let synthetic = false
  for (const b of buildings) {
    if (b.hSrc === 'levels') continue
    if (SYNTHETIC_FLOOR.has(b.hSrc)) synthetic = true
    else return null
  }
  return synthetic ? '合成' : '开放'
}

export class Twin {
  constructor (dataDir) {
    const t0 = Date.now()
    const read = f => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'))
    this.buildings = read('features/buildings.json')
    // Offices that the data build's own rules made although it marked them osm (pipeline/02b_func_rule_ids.py).
    const ruled = path.join(dataDir, 'features/building_func_rule.json')
    if (fs.existsSync(ruled)) for (const id of JSON.parse(fs.readFileSync(ruled, 'utf8')).ids) if (this.buildings[id]) this.buildings[id].funcSrc = 'rule'
    const net = read('features/network.json')
    this.report = read('features/network_report.json')
    this.synthetic = net.synthetic
    this.note = net.note
    this.campus = net.campus
    const hc = path.join(dataDir, 'features/height_calibration.json')
    this.heights = fs.existsSync(hc) ? JSON.parse(fs.readFileSync(hc, 'utf8')) : null
    this.pipeCount = net.pipeCount

    this.nodes = new Map()
    for (const r of net.nodes) {
      const [id, kind, layer, x, y, ground, z, building] = r
      this.nodes.set(id, { id, kind, layer, x, y, ground, z, building })
    }
    this.pipes = net.pipes.map(r => {
      const [id, layer, from, to, dn, material, year, z0, z1, length, flow, road, campus, condition, service, coords] = r
      return { id, layer, from, to, dn, material, year, z0, z1, length, flow, road, campus: !!campus, condition, service: !!service, coords }
    })
    this.buildingService = net.buildingService

    // Adjacency per Node.
    this.adj = new Map()
    for (const p of this.pipes) {
      if (!this.adj.has(p.from)) this.adj.set(p.from, [])
      if (!this.adj.has(p.to)) this.adj.set(p.to, [])
      this.adj.get(p.from).push(p.id)
      this.adj.get(p.to).push(p.id)
    }
    this.servedBy = new Map()
    this.buildingService.forEach((pid, bid) => {
      if (pid < 0) return
      if (!this.servedBy.has(pid)) this.servedBy.set(pid, [])
      this.servedBy.get(pid).push(bid)
    })

    // Spatial indexes.
    const pb = new Float64Array(this.pipes.length * 4)
    this.pipes.forEach((p, i) => {
      let a = Infinity; let b = Infinity; let c = -Infinity; let d = -Infinity
      for (const q of p.coords) {
        if (q[0] < a) a = q[0]
        if (q[1] < b) b = q[1]
        if (q[0] > c) c = q[0]
        if (q[1] > d) d = q[1]
      }
      pb.set([a, b, c, d], i * 4)
    })
    this.pipeIndex = new RTree(pb)
    const bb = new Float64Array(this.buildings.length * 4)
    this.buildings.forEach((b, i) => bb.set([b.x, b.y, b.x, b.y], i * 4))
    this.buildingIndex = new RTree(bb)
    this.loadMs = Date.now() - t0
  }

  // ---- Buildings

  overview () {
    const fn = {}; const hb = HEIGHT_BINS.map(() => 0); const src = {}
    let floorArea = 0
    for (const b of this.buildings) {
      fn[b.func] = (fn[b.func] || 0) + 1
      src[b.hSrc] = (src[b.hSrc] || 0) + 1
      hb[HEIGHT_BINS.findIndex(([a, c]) => b.h >= a && b.h < c)]++
      floorArea += b.area * b.floors
    }
    return {
      synthetic: this.synthetic,
      buildings: {
        count: this.buildings.length,
        floorAreaEstimate: Math.round(floorArea),
        floorAreaProvenance: floorAreaProvenance(this.buildings),
        byFunction: Object.entries(fn).map(([k, v]) => ({ key: k, zh: FUNC_ZH[k] || k, count: v })).sort((a, b) => b.count - a.count),
        byHeight: HEIGHT_BINS.map(([a, c], i) => ({ lo: a, hi: c, count: hb[i] })),
        heightSources: src,
      },
      network: this.report,
    }
  }

  buildingStats (ids) {
    const fn = {}; const hb = HEIGHT_BINS.map(() => 0)
    const members = []
    let floorArea = 0; let h = 0; let top = null
    for (const id of ids) {
      const b = this.buildings[id]
      members.push(b)
      fn[b.func] = (fn[b.func] || 0) + 1
      hb[HEIGHT_BINS.findIndex(([a, c]) => b.h >= a && b.h < c)]++
      floorArea += b.area * b.floors
      h += b.h
      if (!top || b.h > top.h) top = b
    }
    return {
      count: ids.length,
      floorAreaEstimate: Math.round(floorArea),
      floorAreaProvenance: floorAreaProvenance(members),
      meanHeight: ids.length ? +(h / ids.length).toFixed(1) : 0,
      tallest: top && { id: top.id, name: top.name, h: top.h },
      byFunction: Object.entries(fn).map(([k, v]) => ({ key: k, zh: FUNC_ZH[k] || k, count: v })).sort((a, b) => b.count - a.count),
      byHeight: HEIGHT_BINS.map(([a, c], i) => ({ lo: a, hi: c, count: hb[i] })),
    }
  }

  // The fields Height-Limit Analysis needs for the buildings a box picked, and nothing else: the page never holds the whole
  // table, and the range-scoped array is what a changed Height Limit re-runs against (slice 4, ADR-0033).
  buildingHeights (ids) {
    return ids.map(id => {
      const b = this.buildings[id]
      return { id, name: b.name, x: b.x, y: b.y, g: b.g, h: b.h, hSrc: b.hSrc }
    })
  }

  filterBuildings ({ func, hmin, hmax, polygon }) {
    const out = []
    const test = b => (!func || b.func === func) && (hmin == null || b.h >= hmin) && (hmax == null || b.h < hmax)
    if (polygon) {
      const [a, c, d, e] = bboxOf(polygon)
      this.buildingIndex.search(a, c, d, e, i => {
        const b = this.buildings[i]
        if (test(b) && pointInPolygon(b.x, b.y, polygon)) out.push(i)
      })
    } else {
      for (let i = 0; i < this.buildings.length; i++) if (test(this.buildings[i])) out.push(i)
    }
    return out
  }

  // ---- Pipes

  pipeRecord (p) {
    const a = this.nodes.get(p.from); const b = this.nodes.get(p.to)
    const r = p.dn / 2000
    return {
      id: p.id, layer: LAYERS[p.layer].key, layerZh: LAYERS[p.layer].zh, dn: p.dn, material: p.material, year: p.year,
      length: p.length, road: p.road, campus: p.campus, condition: p.condition, service: p.service,
      depth0: a ? +(a.ground - p.z0 - r).toFixed(2) : null,
      depth1: b ? +(b.ground - p.z1 - r).toFixed(2) : null,
      z0: p.z0, z1: p.z1, flow: p.flow, from: p.from, to: p.to, fromKind: a?.kind, toKind: b?.kind,
      coords: p.coords,
      synthetic: this.synthetic,
    }
  }

  filterPipes ({ layers, dnMin, dnMax, material, condition, polygon, campus }) {
    const set = layers ? new Set(layers.map(k => LAYERS.findIndex(l => l.key === k))) : null
    const test = p => (!set || set.has(p.layer)) && (dnMin == null || p.dn >= dnMin) && (dnMax == null || p.dn < dnMax) &&
      (!material || p.material === material) && (!condition || p.condition === condition) && (campus == null || p.campus === campus)
    const out = []
    if (polygon) {
      const [a, c, d, e] = bboxOf(polygon)
      this.pipeIndex.search(a, c, d, e, i => {
        const p = this.pipes[i]
        if (test(p) && lineTouchesPolygon(p.coords, polygon)) out.push(i)
      })
    } else {
      for (let i = 0; i < this.pipes.length; i++) if (test(this.pipes[i])) out.push(i)
    }
    return out
  }

  pipeStats (ids) {
    const byLayer = LAYERS.map(l => ({ key: l.key, zh: l.zh, count: 0, length: 0 }))
    const dn = DN_BINS.map(() => ({ count: 0, length: 0 }))
    const depth = DEPTH_BINS.map(() => ({ count: 0, length: 0 }))
    const mat = {}; const cond = {}
    let total = 0
    for (const id of ids) {
      const p = this.pipes[id]
      total += p.length
      byLayer[p.layer].count++
      byLayer[p.layer].length += p.length
      const di = DN_BINS.findIndex(([a, c]) => p.dn >= a && p.dn < c)
      if (di >= 0) { dn[di].count++; dn[di].length += p.length }
      const a = this.nodes.get(p.from)
      const dpt = a ? a.ground - p.z0 - p.dn / 2000 : 0
      const ei = DEPTH_BINS.findIndex(([x, y]) => dpt >= x && dpt < y)
      if (ei >= 0) { depth[ei].count++; depth[ei].length += p.length }
      mat[p.material] = (mat[p.material] || 0) + p.length
      cond[p.condition] = (cond[p.condition] || 0) + p.length
    }
    return {
      synthetic: this.synthetic,
      count: ids.length,
      lengthKm: +(total / 1000).toFixed(2),
      byLayer: byLayer.map(l => ({ ...l, length: +(l.length / 1000).toFixed(2) })),
      byDn: DN_BINS.map(([a, c], i) => ({ lo: a, hi: c, count: dn[i].count, length: +(dn[i].length / 1000).toFixed(2) })),
      byDepth: DEPTH_BINS.map(([a, c], i) => ({ lo: a, hi: c, count: depth[i].count, length: +(depth[i].length / 1000).toFixed(2) })),
      byMaterial: Object.entries(mat).map(([k, v]) => ({ key: k, length: +(v / 1000).toFixed(2) })).sort((a, b) => b.length - a.length),
      byCondition: Object.entries(cond).map(([k, v]) => ({ key: k, length: +(v / 1000).toFixed(2) })),
    }
  }

  // Cross-Section along a line: every Pipe it crosses, at true depth and size.
  crossSection (a, b) {
    const minx = Math.min(a[0], b[0]); const maxx = Math.max(a[0], b[0])
    const miny = Math.min(a[1], b[1]); const maxy = Math.max(a[1], b[1])
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const hits = []
    this.pipeIndex.search(minx, miny, maxx, maxy, i => {
      const p = this.pipes[i]
      const c = p.coords
      let run = 0
      for (let k = 0; k < c.length - 1; k++) {
        const d = Math.hypot(c[k + 1][0] - c[k][0], c[k + 1][1] - c[k][1])
        const hit = segIntersection(a, b, c[k], c[k + 1])
        if (hit) {
          const f = (run + d * hit.u) / Math.max(p.length, 1e-6)
          const z = p.z0 + (p.z1 - p.z0) * f
          const n0 = this.nodes.get(p.from); const n1 = this.nodes.get(p.to)
          const g = n0.ground + (n1.ground - n0.ground) * f
          hits.push({
            pipe: p.id, layer: LAYERS[p.layer].key, layerZh: LAYERS[p.layer].zh, dn: p.dn, material: p.material,
            at: +(hit.t * len).toFixed(2), z: +z.toFixed(2), ground: +g.toFixed(2), depth: +(g - z - p.dn / 2000).toFixed(2),
            x: +(a[0] + (b[0] - a[0]) * hit.t).toFixed(2), y: +(a[1] + (b[1] - a[1]) * hit.t).toFixed(2),
            dir: [+((c[k + 1][0] - c[k][0]) / Math.max(d, 1e-6)).toFixed(4), +((c[k + 1][1] - c[k][1]) / Math.max(d, 1e-6)).toFixed(4)],
          })
        }
        run += d
      }
    })
    hits.sort((x, y) => x.at - y.at)
    // Clearance between neighbours. CJJ/GB-style minimum clear spacing, simplified to one number per pair.
    const issues = []
    for (let i = 0; i < hits.length; i++) {
      for (let j = i + 1; j < hits.length; j++) {
        const h = hits[i]; const k = hits[j]
        const dist = Math.hypot(h.at - k.at, h.z - k.z) - h.dn / 2000 - k.dn / 2000
        const need = (h.layer === 'gas' || k.layer === 'gas') ? 0.5 : 0.15
        if (dist < need) issues.push({ a: h.pipe, b: k.pipe, clear: +dist.toFixed(2), need })
      }
    }
    return { synthetic: this.synthetic, length: +len.toFixed(1), hits, clearanceIssues: issues, a, b }
  }

  // Isolation Analysis: walk out from the failed Pipe until valves stop the walk; everything inside loses pressure.
  // Then find what else goes dark because its only route back to a source ran through that region.
  isolate (pipeId) {
    const failed = this.pipes[pipeId]
    if (!failed) return { error: 'unknown pipe' }
    const layer = failed.layer
    if (!LAYERS[layer].pressure) {
      return { synthetic: this.synthetic, supported: false, reason: `${LAYERS[layer].zh}管线无压力隔离，爆管分析仅适用于给水和燃气` }
    }
    const isolated = new Set([pipeId])
    const valves = new Set()
    const seenNodes = new Set()
    const stack = [failed.from, failed.to]
    while (stack.length) {
      const n = stack.pop()
      if (seenNodes.has(n)) continue
      seenNodes.add(n)
      const node = this.nodes.get(n)
      if (node.kind === 'valve') { valves.add(n); continue }
      for (const pid of this.adj.get(n) || []) {
        const p = this.pipes[pid]
        if (p.layer !== layer || isolated.has(pid)) continue
        isolated.add(pid)
        stack.push(p.from === n ? p.to : p.from)
      }
    }
    // Which parts still reach a source once those valves shut?
    const sources = []
    for (const nd of this.nodes.values()) if (nd.layer === layer && nd.kind === 'source') sources.push(nd.id)
    const reached = new Set()
    const pending = sources.filter(s => !seenNodes.has(s))
    for (const s of pending) reached.add(s)
    while (pending.length) {
      const n = pending.pop()
      if (valves.has(n)) continue
      for (const pid of this.adj.get(n) || []) {
        const p = this.pipes[pid]
        if (p.layer !== layer || isolated.has(pid)) continue
        const o = p.from === n ? p.to : p.from
        if (!reached.has(o)) { reached.add(o); pending.push(o) }
      }
    }
    const secondary = []
    if (sources.length) {
      const stranded = new Set()
      for (const v of valves) {
        for (const pid of this.adj.get(v) || []) {
          const p = this.pipes[pid]
          if (p.layer !== layer || isolated.has(pid)) continue
          const o = p.from === v ? p.to : p.from
          if (!reached.has(o)) stranded.add(o)
        }
      }
      const walk = [...stranded]
      const seen2 = new Set(walk)
      while (walk.length) {
        const n = walk.pop()
        for (const pid of this.adj.get(n) || []) {
          const p = this.pipes[pid]
          if (p.layer !== layer || isolated.has(pid)) continue
          if (!secondary.includes(pid)) secondary.push(pid)
          const o = p.from === n ? p.to : p.from
          if (!seen2.has(o) && !valves.has(o)) { seen2.add(o); walk.push(o) }
        }
      }
    }
    const affected = new Set()
    const collect = pid => {
      const list = this.servedBy.get(pid)
      if (list) for (const b of list) affected.add(b)
    }
    for (const pid of isolated) collect(pid)
    for (const pid of secondary) collect(pid)
    const len = [...isolated].reduce((s, i) => s + this.pipes[i].length, 0)
    return {
      synthetic: this.synthetic,
      supported: true,
      pipe: pipeId,
      layer: LAYERS[layer].key,
      layerZh: LAYERS[layer].zh,
      valves: [...valves].map(v => { const n = this.nodes.get(v); return { id: v, x: n.x, y: n.y, z: n.z, ground: n.ground } }),
      isolatedPipes: [...isolated],
      secondaryPipes: secondary,
      isolatedKm: +(len / 1000).toFixed(2),
      affectedBuildings: [...affected],
      failedAt: { x: failed.coords[0][0], y: failed.coords[0][1], z: failed.z0 },
      hasSources: sources.length > 0,
    }
  }

  // Where the Simulated Sensors stand, by rule: on the Campus, at Nodes of their kind on a main (the widest Pipe there at
  // least the median for that kind), clear of other kinds' sensors, and spread out by taking, each time, the one furthest
  // from those already placed. The first is the one nearest the middle of them all. No randomness, so every load places
  // the same sensors.
  sensors () {
    if (this._sensors) return this._sensors
    const sensors = []
    const kinds = SENSOR_KINDS.map((def, k) => {
      const cand = []
      for (const n of this.nodes.values()) {
        if (n.layer !== def.layer || n.kind !== def.nodeKind) continue
        const mains = (this.adj.get(n.id) || []).map(i => this.pipes[i]).filter(p => p.campus && !p.service)
        if (mains.length) cand.push({ n, dn: Math.max(...mains.map(p => p.dn)) })
      }
      const dns = cand.map(c => c.dn).sort((a, b) => a - b)
      const clear = c => sensors.every(s => Math.hypot(c.n.x - s.x, c.n.y - s.y) >= SENSOR_APART)
      const pool = cand.filter(c => c.dn >= dns[Math.floor(dns.length / 2)] && clear(c)).sort((a, b) => a.n.id - b.n.id)
      const chosen = []
      if (pool.length) {
        const mx = pool.reduce((s, c) => s + c.n.x, 0) / pool.length; const my = pool.reduce((s, c) => s + c.n.y, 0) / pool.length
        let first = pool[0]
        for (const c of pool) if (Math.hypot(c.n.x - mx, c.n.y - my) < Math.hypot(first.n.x - mx, first.n.y - my)) first = c
        chosen.push(first)
        while (chosen.length < SENSORS_PER_KIND) {
          let best = null; let bestD = -1
          for (const c of pool) {
            const d = Math.min(...chosen.map(o => Math.hypot(c.n.x - o.n.x, c.n.y - o.n.y)))
            if (d > bestD) { best = c; bestD = d }
          }
          if (bestD < SENSOR_GAP) break
          chosen.push(best)
        }
      }
      chosen.forEach(({ n, dn }, i) => sensors.push({
        id: `S${k + 1}-${String(i + 1).padStart(2, '0')}`, kind: def.key, layer: LAYERS[def.layer].key, node: n.id, nodeKind: n.kind, dn, x: n.x, y: n.y, z: n.z, ground: n.ground,
      }))
      return { key: def.key, zh: def.zh, layer: LAYERS[def.layer].key, reading: def.reading, count: chosen.length }
    })
    this._sensors = { kinds, sensors }
    return this._sensors
  }

  // Simulated Readings, flagged as such. Deterministic per second, so a recording repeats.
  simulated (t) {
    const wave = (p, a, f) => a * Math.sin(t * f + p)
    return {
      simulated: true,
      t,
      waterPressureMPa: +(0.32 + wave(0, 0.018, 0.09) + wave(2, 0.006, 0.31)).toFixed(3),
      stormFillPct: +(38 + wave(1, 7, 0.05)).toFixed(1),
      sewerFlowM3h: Math.round(2840 + wave(3, 180, 0.07)),
      gasPressureKPa: +(201 + wave(4, 1.6, 0.11)).toFixed(1),
      powerLoadMW: +(46.2 + wave(5, 2.8, 0.04)).toFixed(1),
      alarms: 0,
    }
  }
}

function bboxOf (poly) {
  let a = Infinity; let b = Infinity; let c = -Infinity; let d = -Infinity
  for (const [x, y] of poly) {
    if (x < a) a = x
    if (y < b) b = y
    if (x > c) c = x
    if (y > d) d = y
  }
  return [a, b, c, d]
}

function segIntersection (a, b, c, d) {
  const dx1 = b[0] - a[0]; const dy1 = b[1] - a[1]
  const dx2 = d[0] - c[0]; const dy2 = d[1] - c[1]
  const denom = dx1 * dy2 - dy1 * dx2
  if (Math.abs(denom) < 1e-12) return null
  const t = ((c[0] - a[0]) * dy2 - (c[1] - a[1]) * dx2) / denom
  const u = ((c[0] - a[0]) * dy1 - (c[1] - a[1]) * dx1) / denom
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null
}
