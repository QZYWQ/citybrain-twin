// Run with: node --test server/server.test.mjs
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RTree } from './rtree.mjs'
import { Twin } from './network.mjs'
import { createServer } from './index.mjs'

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data')
let twin, srv, base

before(async () => {
  twin = new Twin(DATA)
  srv = createServer(twin)
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${srv.address().port}`
})
after(() => srv.close())

const post = async (p, body) => {
  const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(body) })
  assert.equal(r.status, 200)
  return r.json()
}

// Simulated Sensors (CONTEXT.md): placed by rule, so where they stand is 合成; what they read is 模拟.
test('Simulated Sensors: four kinds, on Campus mains of their own layer, spread out', async () => {
  const { SENSOR_KINDS, SENSORS_PER_KIND, SENSOR_GAP, SENSOR_APART } = await import('./network.mjs')
  const s = twin.sensors()
  assert.deepEqual(s.kinds.map(k => k.zh), ['给水压力', '雨水充满度', '污水流量', '燃气压力'])
  assert.ok(s.sensors.length > 0, 'there are sensors to check')
  for (const k of s.kinds) {
    const mine = s.sensors.filter(x => x.kind === k.key)
    assert.equal(mine.length, k.count)
    assert.ok(k.count >= 3 && k.count <= SENSORS_PER_KIND, `${k.key}: ${k.count}`)
    for (let i = 0; i < mine.length; i++) {
      for (let j = i + 1; j < mine.length; j++) {
        const d = Math.hypot(mine[i].x - mine[j].x, mine[i].y - mine[j].y)
        assert.ok(d >= SENSOR_GAP, `${mine[i].id} and ${mine[j].id} are ${d.toFixed(0)} m apart`)
      }
    }
  }
  for (const x of s.sensors) {
    const def = SENSOR_KINDS.find(k => k.key === x.kind)
    const n = twin.nodes.get(x.node)
    assert.ok(n, `${x.id} stands on a Node`)
    assert.equal(n.layer, def.layer)
    assert.equal(n.kind, def.nodeKind)
    assert.deepEqual([x.x, x.y, x.z, x.ground], [n.x, n.y, n.z, n.ground])
    const mains = twin.adj.get(n.id).map(i => twin.pipes[i]).filter(p => p.campus && !p.service)
    assert.ok(mains.length > 0, `${x.id} is on a Campus main`)
    assert.equal(x.dn, Math.max(...mains.map(p => p.dn)))
  }
  // Two kinds never share a spot: their markers would draw as one from any distance.
  for (const a of s.sensors) {
    for (const b of s.sensors) {
      if (a.kind === b.kind) continue
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= SENSOR_APART, `${a.id} and ${b.id}`)
    }
  }
  assert.equal(new Set(s.sensors.map(x => x.id)).size, s.sensors.length, 'ids are unique')
})

test('the sensors route says positions are synthetic and readings simulated', async () => {
  const r = await (await fetch(base + '/api/sensors')).json()
  assert.equal(r.positions, '合成')
  assert.equal(r.readings, '模拟')
  assert.deepEqual(r.sensors, twin.sensors().sensors)
})

test('R-tree returns exactly what a brute-force scan returns', () => {
  const n = 5000
  const boxes = new Float64Array(n * 4)
  let seed = 7
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let i = 0; i < n; i++) {
    const x = rnd() * 1000; const y = rnd() * 1000
    boxes.set([x, y, x + rnd() * 20, y + rnd() * 20], i * 4)
  }
  const tree = new RTree(boxes)
  for (let q = 0; q < 200; q++) {
    const a = rnd() * 1000; const b = rnd() * 1000; const c = a + rnd() * 200; const d = b + rnd() * 200
    const got = []
    tree.search(a, b, c, d, i => got.push(i))
    const want = []
    for (let i = 0; i < n; i++) {
      if (boxes[i * 4] <= c && boxes[i * 4 + 2] >= a && boxes[i * 4 + 1] <= d && boxes[i * 4 + 3] >= b) want.push(i)
    }
    assert.deepEqual(got.sort((x, y) => x - y), want)
  }
})

test('every network response says it is synthetic', async () => {
  const stats = await post('/api/pipes/query', { layers: ['water'] })
  assert.equal(stats.stats.synthetic, true)
  const p = await (await fetch(`${base}/api/pipes/0`)).json()
  assert.equal(p.synthetic, true)
  const meta = await (await fetch(`${base}/api/meta`)).json()
  assert.equal(meta.synthetic, true)
})

test('layer filter returns only that layer, and stats add up', async () => {
  const r = await post('/api/pipes/query', { layers: ['gas'] })
  assert.ok(r.ids.length > 1000)
  const gas = r.stats.byLayer.find(l => l.key === 'gas')
  assert.equal(gas.count, r.ids.length)
  for (const l of r.stats.byLayer) if (l.key !== 'gas') assert.equal(l.count, 0)
})

test('polygon selection matches a scan of the same area', async () => {
  const poly = [[-2600, -1500], [-2000, -1500], [-2000, -1000], [-2600, -1000]]
  const r = await post('/api/selection', { polygon: poly })
  assert.ok(r.buildings.ids.length > 0)
  assert.ok(r.pipes.ids.length > 0)
  const inBox = twin.buildings.filter(b => b.x > -2600 && b.x < -2000 && b.y > -1500 && b.y < -1000).map(b => b.id).sort((a, b) => a - b)
  assert.deepEqual(r.buildings.ids.sort((a, b) => a - b), inBox)
})

// Height-Limit Analysis (slice 4): the box's fields, the same buildings 框选 picks, and no whole-table answer for no box.
test('Height-Limit Analysis returns only the fields for the box, and the same buildings as 框选', async () => {
  const poly = [[-2600, -1500], [-2000, -1500], [-2000, -1000], [-2600, -1000]]
  const r = await post('/api/buildings/height-limit', { polygon: poly })
  const q = await post('/api/buildings/query', { polygon: poly })
  assert.deepEqual(r.buildings.map(b => b.id).sort((a, b) => a - b), q.ids.sort((a, b) => a - b))
  assert.ok(r.buildings.length > 0, 'the box has buildings to check')
  for (const b of r.buildings) {
    assert.deepEqual(Object.keys(b).sort(), ['g', 'h', 'hSrc', 'id', 'name', 'x', 'y'])
    const full = twin.buildings[b.id]
    assert.deepEqual([b.h, b.hSrc, b.g, b.x, b.y], [full.h, full.hSrc, full.g, full.x, full.y])
    assert.ok(b.x >= -2600 && b.x <= -2000 && b.y >= -1500 && b.y <= -1000)
  }
  const nothing = await post('/api/buildings/height-limit', {})
  assert.deepEqual(nothing.buildings, [], 'no box is not the whole table')
})

test('Cross-Section hits are on the line and within the ground', async () => {
  const main = twin.pipes.find(p => p.layer === 0 && p.dn >= 300 && !p.service && p.coords.length === 2 && p.length > 30)
  const [a, b] = main.coords
  const mx = (a[0] + b[0]) / 2; const my = (a[1] + b[1]) / 2
  const nx = -(b[1] - a[1]) / main.length; const ny = (b[0] - a[0]) / main.length
  const sec = await post('/api/pipes/section', { a: [mx - nx * 20, my - ny * 20], b: [mx + nx * 20, my + ny * 20] })
  assert.ok(sec.hits.some(h => h.pipe === main.id), 'the pipe we crossed on purpose must be reported')
  for (const h of sec.hits) {
    assert.ok(h.at >= 0 && h.at <= sec.length)
    assert.ok(h.depth > 0, `pipe ${h.pipe} is buried`)
  }
  for (let i = 1; i < sec.hits.length; i++) assert.ok(sec.hits[i].at >= sec.hits[i - 1].at, 'hits are sorted along the line')
})

test('Isolation Analysis: valves bound the outage, and shutting them really disconnects it', async () => {
  const mains = twin.pipes.filter(p => p.layer === 0 && !p.service && p.dn >= 300 && p.length > 20)
  let checked = 0
  for (const failed of mains.slice(0, 400).filter((_, i) => i % 20 === 0)) {
    const iso = await post('/api/pipes/isolate', { pipe: failed.id })
    assert.equal(iso.supported, true)
    assert.ok(iso.isolatedPipes.includes(failed.id))
    const valves = new Set(iso.valves.map(v => v.id))
    assert.ok(valves.size > 0, 'an outage must be bounded by at least one valve')
    // Walk from the failed pipe without passing through a valve: must never leave the reported set.
    const allowed = new Set(iso.isolatedPipes)
    const seen = new Set()
    const stack = [failed.from, failed.to]
    while (stack.length) {
      const n = stack.pop()
      if (seen.has(n)) continue
      seen.add(n)
      if (valves.has(n)) continue
      for (const pid of twin.adj.get(n) || []) {
        const p = twin.pipes[pid]
        if (p.layer !== failed.layer) continue
        assert.ok(allowed.has(pid), `pipe ${pid} is reachable without crossing a valve but was not reported`)
        stack.push(p.from === n ? p.to : p.from)
      }
    }
    checked++
  }
  assert.ok(checked >= 10)
})

test('nearby-Pipe geometry is flagged, and matches the query it came from', async () => {
  const polygon = [[-2130, -1570], [-2100, -1570], [-2100, -1530], [-2130, -1530]]
  const near = await post('/api/pipes/near', { polygon, layers: ['water'] })
  const query = await post('/api/pipes/query', { polygon, layers: ['water'] })
  assert.equal(near.synthetic, true)
  assert.deepEqual(near.pipes.map(p => p.id).sort((a, b) => a - b), [...query.ids].sort((a, b) => a - b))
  assert.ok(near.pipes.length > 0)
  for (const p of near.pipes) assert.ok(p.coords.length >= 2 && Number.isFinite(p.z0) && Number.isFinite(p.z1))
})

test('Isolation Analysis tells one Campus burst from another (ADR-0007)', () => {
  const ids = []
  twin.pipes.forEach((p, i) => { if (p.layer === 0 && p.campus && !p.service) ids.push(i) })   // layer 0 is water
  assert.ok(ids.length > 100, `only ${ids.length} Campus water Pipes`)
  const zones = new Map()
  let largestKm = 0
  for (const id of ids) {
    const iso = twin.isolate(id)
    const key = [...iso.isolatedPipes].sort((a, b) => a - b).join()
    zones.set(key, (zones.get(key) || 0) + 1)
    largestKm = Math.max(largestKm, iso.isolatedKm)
  }
  const share = Math.max(...zones.values()) / ids.length
  assert.ok(share < 0.25, `${(share * 100).toFixed(0)}% of Campus bursts shut the same zone`)
  assert.ok(largestKm < 2, `largest Campus zone is ${largestKm} km`)
})

test('the Tour bursts a Pipe worth showing, on the Campus', () => {
  const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../app/src/ui/tour.js'), 'utf8')
  const id = +src.match(/const FAILED_PIPE = (\d+)/)[1]
  const p = twin.pipes[id]
  assert.equal(p.layer, 0)        // water
  assert.equal(p.campus, true)
  const iso = twin.isolate(id)
  assert.ok(iso.valves.length >= 3, `only ${iso.valves.length} valves`)
  assert.ok(iso.affectedBuildings.length >= 10, `only ${iso.affectedBuildings.length} buildings`)
})

test('Isolation Analysis declines layers with no pressure', async () => {
  const storm = twin.pipes.find(p => p.layer === 1)
  const iso = await post('/api/pipes/isolate', { pipe: storm.id })
  assert.equal(iso.supported, false)
})

test('static serving refuses traversal and hides macOS metadata', async () => {
  const r1 = await fetch(`${base}/data/../server/index.mjs`)
  assert.notEqual(await r1.text().then(t => t.includes('createServer')), true)
  const r2 = await fetch(`${base}/..%2f..%2fetc%2fpasswd`)
  assert.ok(r2.status === 403 || r2.status === 404)
  const r3 = await fetch(`${base}/data/._secret`)
  assert.equal(r3.status, 404)
})

test('Simulated Readings are flagged', () => {
  assert.equal(twin.simulated(100).simulated, true)
})

// Provenance (CONTEXT.md): an office the data build made by its name-and-height rules isn't OSM's (pipeline/02b_func_rule_ids.py).
test('floor area keeps the recorded total and follows the queried set', async () => {
  const overview = await (await fetch(`${base}/api/overview`)).json()
  // The recorded total is the sum over the District's buildings, so it moves when the District does: T12 grew the crop by
  // 1.6 km2 (2026-11-20) and the total went from 87,707,704 to 88,976,065 m².
  assert.equal(overview.buildings.floorAreaEstimate, 88976065)
  assert.equal(overview.buildings.floorAreaProvenance, '合成')
  // OSM way 987771814 is a single OSM-levels block: footprint 967.4 m² and 7 floors.
  // 967.4 × 7 = 6771.8, rounded by the unchanged total to 6772. Its 2 m box holds only itself.
  // Named by OSM ref, not by list position: growing the crop renumbers the ids (T12).
  const level = twin.buildings.find(b => b.ref === 'w987771814')
  assert.ok(level, 'the OSM-levels block is still in the District')
  assert.equal(level.hSrc, 'levels')
  assert.equal(level.area, 967.4)
  assert.equal(level.floors, 7)
  const box = await post('/api/buildings/query', {
    polygon: [[level.x - 1, level.y - 1], [level.x + 1, level.y - 1], [level.x + 1, level.y + 1], [level.x - 1, level.y + 1]],
  })
  assert.deepEqual(box.ids, [level.id])
  assert.equal(box.stats.floorAreaEstimate, 6772)
  assert.equal(box.stats.floorAreaProvenance, '开放')
  assert.notEqual(box.stats.floorAreaEstimate, overview.buildings.floorAreaEstimate)
  const none = await post('/api/buildings/query', { polygon: [[0, 0], [0.1, 0], [0.1, 0.1]] })
  assert.deepEqual(none.ids, [])
  assert.equal(none.stats.floorAreaProvenance, null)
})

test('offices made by the build\'s own rules say so, not osm', async () => {
  const { ids } = JSON.parse(fs.readFileSync(path.join(DATA, 'features/building_func_rule.json'), 'utf8'))
  assert.ok(ids.length > 0)
  for (const id of ids) assert.equal(twin.buildings[id].funcSrc, 'rule', `building ${id}`)
  const b = await (await fetch(`${base}/api/buildings/${ids[0]}`)).json()
  assert.equal(b.funcSrc, 'rule')
  assert.ok(twin.buildings.some(x => x.func === 'office' && x.funcSrc === 'osm'), 'offices OSM does tag stay osm')
})

test('street assets are ordinary files served inside the data directory', async () => {
  const folder = path.join(DATA, 'next-prototypes')
  assert.ok(fs.lstatSync(folder).isDirectory())
  const relative = 'next-prototypes/T11/glb/SM_Paving_Curb_4m.glb'
  const response = await fetch(`${base}/data/${relative}`)
  assert.equal(response.status, 200)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(DATA, relative)))
})
