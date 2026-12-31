// The street layer's paving must cover the whole link with no bare strip: a 4 m module baked to whatever pitch it is
// placed at. Before 2026-11-20 every module was baked to the sample block's 36.61/10 = 3.661 m while the link placed
// them 4 m apart, leaving 0.339 m of terrain exposed every 4 m and dropping the walker 0.37 m at each seam.
//
// This checks the layout the module actually produces against the module's real length, not a copy of its loops.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { SAMPLE, layoutLink, pavingRun, polyLength, sampleLink } = await import('../src/layers/next-street-prototype.js')

const readGlbSpan = file => {
  const buf = readFileSync(path.join(root, 'data/next-prototypes/T11/glb', file))
  const jsonLen = buf.readUInt32LE(12)
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString())
  let min = Infinity
  let max = -Infinity
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const acc = json.accessors[prim.attributes.POSITION]
      min = Math.min(min, acc.min[0], acc.min[2])
      max = Math.max(max, acc.max[0], acc.max[2])
    }
  }
  return max - min
}

const net = JSON.parse(readFileSync(path.join(root, 'data/traffic/net.json')))
const bin = readFileSync(path.join(root, 'data/traffic/net.bin'))
const P = new Float32Array(bin.buffer, bin.byteOffset, bin.byteLength / 4)
const link = net.links[sampleLink(net)]
const pts = []
for (let i = 0; i < link.n; i++) {
  const o = (link.a + i) * 3
  pts.push({ x: P[o], y: P[o + 1], z: P[o + 2] })
}
const L = polyLength(pts)
const rows = layoutLink(pts)

const KINDS = ['SM_Paving_Sidewalk_GZ_4m.glb', 'SM_Paving_Curb_4m.glb', 'SM_Paving_Tactile_Guide_4m.glb']

test('every paving module is baked to exactly the length it is placed at', () => {
  for (const kind of KINDS) {
    const length = readGlbSpan(kind)
    assert.ok(Math.abs(length - 4) < 1e-6, kind + ' spans ' + length + ' m, expected 4')
    for (const row of rows.filter(r => r.file === kind)) {
      const baked = length * (row.stretch ?? 1)
      assert.ok(baked > 0.9 && baked <= 4 + 1e-9, kind + ' @ ' + row.station + ' bakes to ' + baked)
    }
  }
})

test('paving covers the link end to end with no gap', () => {
  for (const kind of KINDS) {
    const length = readGlbSpan(kind)
    const spans = rows.filter(r => r.file === kind)
      .map(r => [r.station - length * (r.stretch ?? 1) / 2, r.station + length * (r.stretch ?? 1) / 2])
      .sort((a, b) => a[0] - b[0])
    assert.ok(spans.length > 0, kind)
    assert.ok(spans[0][0] <= 1e-6, kind + ' starts at ' + spans[0][0])
    assert.ok(spans[spans.length - 1][1] >= L - 1e-6, kind + ' ends at ' + spans[spans.length - 1][1] + ' of ' + L)
    for (let i = 1; i < spans.length; i++) {
      const gap = spans[i][0] - spans[i - 1][1]
      assert.ok(Math.abs(gap) < 1e-6, kind + ' gap of ' + gap + ' m at ' + spans[i][0])
    }
  }
})

test('the sample block and the link share their join', () => {
  const runA = pavingRun(0, SAMPLE.startM)
  const runB = pavingRun(SAMPLE.endM, L)
  const last = runA[runA.length - 1]
  const first = runB[0]
  assert.ok(Math.abs(last.station + last.stretch * 2 - SAMPLE.startM) < 1e-9, 'first run ends at ' + (last.station + last.stretch * 2))
  assert.ok(Math.abs(first.station - first.stretch * 2 - SAMPLE.endM) < 1e-9, 'second run starts at ' + (first.station - first.stretch * 2))
})

test('street furniture and decals reach past the sample block', () => {
  const outside = r => r.station < SAMPLE.startM || r.station > SAMPLE.endM
  const furniture = rows.filter(r => /SM_Furn_/.test(r.file))
  const decals = rows.filter(r => /SM_Decal_/.test(r.file))
  assert.ok(furniture.filter(outside).length >= 8, 'furniture outside the sample: ' + furniture.filter(outside).length)
  assert.ok(decals.filter(outside).length >= 4, 'decals outside the sample: ' + decals.filter(outside).length)
  const inBand = furniture.filter(r => r.lateral > 10.0 && r.lateral < 11.6)
  assert.equal(inBand.length, 0, 'furniture in the walking band: ' + JSON.stringify(inBand.map(r => [r.file, r.station])))
  const trees = rows.filter(r => /SM_Tree_/.test(r.file)).map(r => r.station)
  const clash = furniture.filter(f => trees.some(t => Math.abs(t - f.station) < 1.5))
  assert.equal(clash.length, 0, 'furniture on a tree: ' + JSON.stringify(clash.map(r => r.station)))
})
