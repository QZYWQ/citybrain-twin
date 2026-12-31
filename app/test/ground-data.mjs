// The baked Ground data the tests run on, or null where it hasn't been built (pipeline/12_walk.py).
import fs from 'node:fs'
import { Ground } from '../src/engine/ground.js'
import { setBuildingRefs } from '../src/roam/building-refs.js'

export const DATA = new URL('../../data/ground/', import.meta.url)
export const haveGround = fs.existsSync(new URL('walk.bin', DATA))

// The Ground's footprint ids are list positions; the buildings the scene means by name are resolved from their OSM refs,
// exactly as the scene does at boot (T12).
export function loadGround () {
  if (!haveGround) return null
  const b = fs.readFileSync(new URL('walk.bin', DATA))
  setBuildingRefs(JSON.parse(fs.readFileSync(new URL('refs.json', DATA))).refs)
  return new Ground(JSON.parse(fs.readFileSync(new URL('walk.json', DATA))), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
