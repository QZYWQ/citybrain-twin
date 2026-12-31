// Feature Card fields and their Provenance (stop-line-iter4 slice 2, cut 2; CONTEXT.md, Feature Card and Provenance): every
// value shown is 开放, 合成 or 模拟 by the human's rule, and a value with no data isn't shown.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OPEN, SIM, SYN, buildingFields, junctionFields, pipeFields, sensorFields, streetCameraFields } from '../src/ui/card-fields.js'
import { junctionFacts, junctionIds, junctionNow } from '../src/sim/junctions.js'
import { STREET_CAMERAS } from '../src/layers/street-cameras.js'

const by = fields => Object.fromEntries(fields.map(f => [f.key, f]))
const every = fields => fields.every(f => [OPEN, SYN, SIM].includes(f.prov) && f.value != null && f.value !== '' && !/undefined|null|NaN/.test(String(f.value)))

const building = o => ({ id: 1, name: '某写字楼', func: 'office', funcSrc: 'osm', h: 150, hSrc: 'tagged', floors: 45, area: 2390.6, zone: '', src: 'osm', ...o })

test('a building\'s height is open only from an OSM height or floor count, and always names its Height Source', () => {
  for (const [hSrc, prov] of [['tagged', OPEN], ['levels', OPEN], ['model', SYN], ['estimate', SYN], ['curated', SYN]]) {
    const h = by(buildingFields(building({ hSrc }))).h
    assert.equal(h.prov, prov, hSrc)
    assert.ok(h.via.length > 0, `${hSrc} names where the height came from`)
  }
  assert.equal(by(buildingFields(building({ hSrc: 'model' }))).h.via, '模型估算')
  assert.equal(by(buildingFields(building({ hSrc: 'levels' }))).h.via, 'OSM 层数 × 3.3 m')
})

test('a height with no Height Source is not shown, nor the floors worked out from it', () => {
  const f = by(buildingFields(building({ hSrc: undefined })))
  assert.equal(f.h, undefined)
  assert.equal(f.floors, undefined)
})

test('floors are open only where they are OSM\'s own count; worked out from a height they are synthetic', () => {
  assert.equal(by(buildingFields(building({ hSrc: 'levels' }))).floors.prov, OPEN)
  for (const hSrc of ['tagged', 'model', 'estimate', 'curated']) assert.equal(by(buildingFields(building({ hSrc }))).floors.prov, SYN, hSrc)
})

test('a building\'s function is open when OSM tags it, synthetic when inferred from land use', () => {
  assert.equal(by(buildingFields(building({ funcSrc: 'osm' }))).func.prov, OPEN)
  const inferred = by(buildingFields(building({ funcSrc: 'inferred', func: 'residential' }))).func
  assert.equal(inferred.prov, SYN)
  assert.equal(inferred.value, '住宅')
  assert.equal(by(buildingFields(building({ funcSrc: 'unknown' }))).func, undefined)
})

test('an office the data build made by its name-and-height rules is synthetic, not OSM\'s', () => {
  const f = by(buildingFields(building({ funcSrc: 'rule' }))).func
  assert.equal(f.prov, SYN)
  assert.equal(f.via, '按名称和高度判定为办公')
})

test('a building\'s footprint, its area and the campus it stands in are open; a missing one is left out', () => {
  const f = by(buildingFields(building({ zone: '中山大学(广州校区南校园)', src: 'ml' })))
  assert.equal(f.zone.prov, OPEN)
  assert.equal(f.area.prov, OPEN)
  assert.equal(f.area.value, '2,391')
  assert.equal(f.src.value, 'Overture')
  assert.equal(by(buildingFields(building({ zone: '' }))).zone, undefined)
  assert.ok(every(buildingFields(building())))
})

const pipe = o => ({ id: 1252, layer: 'water', dn: 200, material: '球墨铸铁', year: 1999, length: 92.83, road: '', campus: true, condition: '老化', depth0: 1.2, depth1: 1.4, fromKind: 'hydrant', toKind: 'valve', synthetic: true, ...o })

test('every attribute of a synthetic Pipe is synthetic; one with no data is left out', () => {
  const fields = pipeFields(pipe())
  assert.ok(fields.length >= 6)
  assert.ok(fields.every(f => f.prov === SYN))
  assert.ok(every(fields))
  const f = by(fields)
  assert.equal(f.road, undefined)
  assert.equal(f.nodes.value, '消火栓 → 阀门')
  assert.equal(f.depth.value, '1.2 – 1.4')
  assert.equal(by(pipeFields(pipe({ road: '新港西路' }))).road.value, '新港西路')
})

test('an imported network\'s Pipe claims no origin, so its values are not shown', () => {
  assert.deepEqual(pipeFields(pipe({ synthetic: false })), [])
})

// A crossroads of two two-way roads (approaches 0-3 into box 0) and a bend (box 1), with one Signal at the crossroads.
const net = {
  boxes: [{ x: 0, y: 5, z: 0, r: 30 }, { x: 400, y: 5, z: 0, r: 20 }],
  links: [
    { j0: -1, j1: 0, in: 100, cls: 2, sig: 0 }, { j0: -1, j1: 0, in: 100, cls: 2, sig: 0 },
    { j0: -1, j1: 0, in: 80, cls: 3, sig: 0 }, { j0: -1, j1: 0, in: 80, cls: 3, sig: 0 },
    { j0: 0, j1: 1, in: 120, cls: 4, sig: -1 }, { j0: -1, j1: 1, in: 90, cls: 4, sig: -1 },
    { j0: 0, j1: 0, in: 10, cls: 2, sig: -1 },                                 // inside the box: no way in
  ],
  signals: [{ src: 'osm', cycle: 52, offset: 0, split: [26, 16] }],
}

test('only boxes where roads meet count as junctions, not a bend', () => {
  assert.deepEqual(junctionIds(net), [0])
})

test('a junction\'s facts: its ways in, their road classes and its Signal', () => {
  const j = junctionFacts(net, 0)
  assert.deepEqual(j.approaches, [0, 1, 2, 3])
  assert.deepEqual(j.classes, [2, 3])
  assert.equal(j.signal.src, 'osm')
  assert.equal(junctionFacts(net, 1).signal, null)
  assert.equal(junctionFacts(net, 9), null)
})

test('the cars stopped on a junction\'s ways in, and what its lights show at this moment', () => {
  const j = junctionFacts(net, 0)
  const car = (link, s, v, o = {}) => ({ link, s, v, len: 4.5, placed: true, inBox: false, ...o })
  const cars = [car(0, 95, 0), car(0, 88, 0.2), car(2, 70, 0), car(1, 50, 9), car(3, 79, 0, { inBox: true }), car(4, 110, 0), car(0, 60, 0, { placed: false })]
  const now = junctionNow({ t: 3, links: net.links, cars }, j)
  assert.equal(now.queued, 3)
  assert.equal(now.longest, 100 - 88 + 4.5 / 2)          // to the tail of the furthest back: s is a car's middle
  assert.deepEqual(now.lights, [2, 0])                   // 3 s into a 52 s cycle: phase 0 green, phase 1 red
})

test('a junction\'s card: roads open, rule-made box and timing synthetic, lights and queues simulated', () => {
  const j = junctionFacts(net, 0)
  const f = by(junctionFields(j, { lights: [2, 0], queued: 3, longest: 16.5 }))
  assert.equal(f.roads.prov, OPEN)
  assert.equal(f.roads.value, '主干路、次干路')
  assert.equal(f.ways.prov, SYN)
  assert.equal(f.signal.prov, OPEN)
  assert.equal(f.timing.prov, SYN)
  assert.equal(f.lights.prov, SIM)
  assert.equal(f.lights.value, '主方向绿 · 次方向红')
  assert.equal(f.queued.prov, SIM)
  assert.equal(f.longest.prov, SIM)
  const rule = by(junctionFields({ ...j, signal: { ...j.signal, src: 'rule' } }, null))
  assert.equal(rule.signal.prov, SYN)
  assert.equal(rule.lights, undefined)
})

test('a junction with no Signal shows no Signal rows; nobody queued, no queue length', () => {
  const f = by(junctionFields({ ...junctionFacts(net, 0), signal: null }, { lights: null, queued: 0, longest: 0 }))
  assert.equal(f.signal, undefined)
  assert.equal(f.timing, undefined)
  assert.equal(f.lights, undefined)
  assert.equal(f.queued.value, 0)
  assert.equal(f.longest, undefined)
})

test('signals or cars switched off: their rows leave the card, the roads stay', () => {
  const j = junctionFacts(net, 0)
  const now = { lights: [2, 0], queued: 3, longest: 16.5 }
  const noSignals = by(junctionFields(j, now, { signals: false, cars: true }))
  assert.deepEqual([noSignals.signal, noSignals.timing, noSignals.lights], [undefined, undefined, undefined])
  assert.ok(noSignals.queued)
  const noCars = by(junctionFields(j, now, { signals: true, cars: false }))
  assert.deepEqual([noCars.queued, noCars.longest], [undefined, undefined])
  assert.ok(noCars.signal && noCars.roads)
})

test('a sensor\'s reading is simulated, where it stands is synthetic; no reading yet, no reading row', () => {
  const s = { id: 'S1-01', kind: 'waterPressure', node: 1384, nodeKind: 'valve', dn: 150 }
  const kind = { key: 'waterPressure', reading: 'waterPressureMPa', count: 5 }
  const f = by(sensorFields(s, kind, { waterPressureMPa: 0.3214 }))
  assert.equal(f.reading.prov, SIM)
  assert.equal(f.reading.value, '0.321')
  assert.equal(f.reading.unit, 'MPa')
  for (const k of ['place', 'node', 'dn']) assert.equal(f[k].prov, SYN, k)
  assert.equal(f.node.value, '阀门 #1384')
  assert.equal(by(sensorFields(s, kind, null)).reading, undefined)
  assert.equal(by(sensorFields({ ...s, nodeKind: undefined }, kind, null)).node, undefined)
})

test('a Street Camera\'s card: its picture is 模拟 and says it is the twin\'s own drawing; where it stands and its lens are 合成', () => {
  const [a, b] = STREET_CAMERAS.map(c => streetCameraFields(c))
  for (const f of [a, b]) {
    assert.ok(every(f))
    assert.ok(!f.some(x => x.prov === OPEN), 'nothing on it is open data')
    assert.equal(by(f).picture.prov, SIM)
    assert.match(by(f).picture.value, /非实拍/)
    assert.equal(by(f).place.prov, SYN)
    assert.equal(by(f).lens.prov, SYN)
  }
  assert.equal(by(a).place.value, '路口 #320 东北角')
  assert.equal(by(a).lens.value, '高 5 m · 朝南 · 水平视角 91°')
  assert.equal(by(b).lens.value, '高 3.2 m · 朝东 · 水平视角 91°')
})
