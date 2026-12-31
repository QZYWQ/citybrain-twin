// A Tower's Crown (ADR-0028) is found from the geometry alone. A wall quad's top height reaches the façade shader through a
// flat varying, which takes a triangle's last (provoking) vertex; a wall reaching within 3 m of the height the feature
// texture stores (4 m steps) is on the top tier. Where that tier starts is read from each tile as it loads (towerTiers).
// These hold for every Tower in the shipped tiles, at both levels of detail.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { towerTiers } from '../src/materials/building.js'
import { refOf, setBuildingRefs } from '../src/roam/building-refs.js'

const TILES = new URL('../../data/tiles/buildings/', import.meta.url)
const STYLE = new URL('../../data/features/buildings_style.bin', import.meta.url)
const have = fs.existsSync(TILES) && fs.existsSync(STYLE)
// Footprint ids are list positions (T12): the towers this test names are resolved by their OSM refs.
const REFS = new URL('../../data/ground/refs.json', import.meta.url)
if (fs.existsSync(REFS)) setBuildingRefs(JSON.parse(fs.readFileSync(REFS)).refs)

// The attributes and indices of a tile's one primitive (pipeline/03_building_tiles.py writes no compression).
function readTile (file) {
  const b = fs.readFileSync(file)
  const len = b.readUInt32LE(12)
  const j = JSON.parse(b.subarray(20, 20 + len).toString())
  const bin = b.subarray(20 + len + 8)
  const prim = j.meshes[0].primitives[0]
  const get = (a, Type) => {
    const acc = j.accessors[a]; const view = j.bufferViews[acc.bufferView]
    const n = acc.count * ({ SCALAR: 1, VEC2: 2, VEC3: 3 })[acc.type]
    const off = bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0)
    return new Type(bin.buffer.slice(off, off + n * Type.BYTES_PER_ELEMENT))
  }
  return {
    uv: get(prim.attributes.TEXCOORD_0, Float32Array),
    gid: get(prim.attributes._GID, Float32Array),
    kind: get(prim.attributes._KIND, Float32Array),
    idx: get(prim.indices, j.accessors[prim.indices].componentType === 5125 ? Uint32Array : Uint16Array),
  }
}

test('every Tower wall hands its quad top to the shader, and only top-tier walls reach the Crown test', { skip: !have && 'no tiles' }, () => {
  const feat = fs.readFileSync(STYLE)
  const style = g => feat[g * 8]
  const stored = g => feat[g * 8 + 4] * 4                       // bHeight in the shader
  const tower = g => stored(g) >= 88 && style(g) <= 2
  const tops = new Map()                                        // gid -> wall quad tops seen
  let walls = 0
  for (const name of fs.readdirSync(TILES).filter(n => n.endsWith('.glb') && !n.startsWith('._'))) {
    const { uv, gid, kind, idx } = readTile(new URL(name, TILES))
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]; const b = idx[t + 1]; const c = idx[t + 2]
      if (kind[a] !== 0) continue
      const g = Math.round(gid[a])
      if (!tower(g)) continue
      walls++
      const top = Math.max(uv[a * 2 + 1], uv[b * 2 + 1], uv[c * 2 + 1])
      assert.equal(uv[c * 2 + 1], top, `building ${g} (${name}): a wall triangle's last vertex isn't a top corner`)
      let s = tops.get(g); if (!s) tops.set(g, (s = new Set()))
      s.add(Math.round(top * 100) / 100)
    }
  }
  assert.ok(tops.size > 400, `${tops.size} Towers with walls`)
  assert.ok(walls > 10000, `${walls} Tower wall triangles`)
  for (const [g, s] of tops) {
    const h = stored(g)
    const reach = [...s].filter(v => v >= h - 3)
    assert.ok(reach.length > 0, `building ${g}: no wall reaches its top (stored ${h} m)`)
    // The top tier's walls end 1 m under the roof, at the parapet's top, or (coarser tiles) at the roof: never between
    // h - 3 and h - 1, so a lower tier is never taken for the top one.
    for (const v of reach) assert.ok(v >= h - 1 - 0.01 && v < h + 4.7, `building ${g}: a wall top of ${v} m against stored ${h} m`)
  }
})

test('towerTiers reads where each top tier starts, the same from either level of detail', { skip: !have && 'no tiles' }, () => {
  const feat = fs.readFileSync(STYLE)
  const read = prefix => {
    const f = Uint8Array.from(feat)
    for (let i = 7; i < f.length; i += 8) f[i] = 0
    let towers = 0
    for (const name of fs.readdirSync(TILES).filter(n => n.startsWith(prefix) && n.endsWith('.glb'))) {
      const { uv, gid, kind, idx } = readTile(new URL(name, TILES))
      towers += towerTiers(f, { uv, gid, kind, index: idx })
    }
    return { f, towers }
  }
  const leaf = read('l_'); const parent = read('p_')
  assert.ok(leaf.towers > 400, `${leaf.towers} Towers in the leaf tiles`)
  let stepped = 0; let differ = 0
  for (let g = 0; g * 8 < feat.length; g++) {
    if (leaf.f[g * 8 + 7]) stepped++
    if (parent.f[g * 8 + 7] && leaf.f[g * 8 + 7] !== parent.f[g * 8 + 7]) differ++
  }
  assert.equal(differ, 0, 'a Tower whose top tier starts elsewhere in its coarser tile')
  assert.ok(stepped > 60 && stepped < leaf.towers, `${stepped} stepped Towers of ${leaf.towers}`)
  // Measured in the tiles: three single-tier towers (walls from the ground straight to the top), and the two named towers'
  // top tiers, which start at 422.6 m (西塔) and 503.5 m (东塔). Decoded, a start is at most one 510th of the height low.
  const at = g => { const h = feat[g * 8 + 4] * 4; const c = leaf.f[g * 8 + 7]; return c ? h * (0.5 + c / 510) : 0 }
  // Named by OSM ref, as the scene names them: a gid is a position in the list and moves when the District is re-cut.
  for (const ref of ['w511404891', 'w589994629', 'w543830127']) assert.equal(at(refOf(ref)), 0, `building ${ref} has one tier`)
  for (const [ref, start] of [['w184738716', 422.6], ['w511404889', 503.5]]) {
    const g = refOf(ref)
    const h = feat[g * 8 + 4] * 4
    assert.ok(at(g) <= start && at(g) > start - h / 510 - 0.05, `building ${ref}: top tier from ${at(g).toFixed(2)} m, geometry ${start} m`)
  }
})
