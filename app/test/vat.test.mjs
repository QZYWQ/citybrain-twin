// The baked Pedestrian (ADR-0025): the data says what the shader will draw, so check it here, and the cycle that picks frames.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { DataUtils } from 'three'
import { BAKED_RANGE, VatCycle, bakedNow } from '../src/layers/vat-person.js'

const base = new URL('../../data/people/business-man', import.meta.url)
const have = fs.existsSync(new URL(base.href + '.bin'))
const meta = have ? JSON.parse(fs.readFileSync(new URL(base.href + '.json'))) : null
const bin = have ? fs.readFileSync(new URL(base.href + '.bin')) : null

// Position of vertex i in frame f, in metres, facing +x.
function at (f, i) {
  const off = meta.bytes.index + meta.bytes.indexPad + meta.bytes.colour
  const t = ((f * meta.rowsPerFrame * meta.width) + i) * 4
  const h = k => DataUtils.fromHalfFloat(bin.readUInt16LE(off + (t + k) * 2))
  return [h(0), h(1), h(2)]
}

test('the file holds what its description says', { skip: !have }, () => {
  const b = meta.bytes
  assert.equal(bin.length, b.index + b.indexPad + b.colour + b.positions + b.normals)
  assert.equal(b.positions, meta.width * meta.rowsPerFrame * meta.frames * 8)
  assert.ok(meta.rowsPerFrame * meta.width >= meta.vertices)
  assert.equal(meta.clips.walk.frames + meta.clips.idle.frames, meta.frames)
})

test('a person 1.75 m tall standing on the ground', { skip: !have }, () => {
  const { start } = meta.clips.idle
  let lo = Infinity; let hi = -Infinity
  for (let i = 0; i < meta.vertices; i += 7) { const y = at(start, i)[1]; lo = Math.min(lo, y); hi = Math.max(hi, y) }
  assert.ok(Math.abs(hi - 1.75) < 0.05, `top at ${hi.toFixed(2)} m`)
  assert.ok(lo > -0.03 && lo < 0.05, `feet at ${lo.toFixed(3)} m`)
})

test('walking moves the limbs, frame to frame, and comes round to where it started', { skip: !have }, () => {
  const { start, frames } = meta.clips.walk
  const most = (fa, fb) => { let m = 0; for (let i = 0; i < meta.vertices; i += 3) { const a = at(fa, i); const b = at(fb, i); m = Math.max(m, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])) } return m }
  assert.ok(most(start, start + frames / 2) > 0.3, 'half a cycle apart, a foot or hand is well away')
  assert.ok(most(start, start + 1) > 0.02, 'next frame differs')
  // The last frame leads back into the first, not a jump.
  assert.ok(most(start + frames - 1, start) < most(start, start + frames / 2) / 3)
  assert.ok(meta.metresPerCycle > 1 && meta.metresPerCycle < 2.2, `${meta.metresPerCycle} m a cycle`)
})

test('the cycle follows the ground covered while walking, and idles when stopped', () => {
  const m = { metresPerCycle: 1.6, clips: { walk: { start: 0, frames: 20, duration: 1.33 }, idle: { start: 20, frames: 12, duration: 1.67 } } }
  const c = new VatCycle(m)
  const p = { x: 0, z: 0, moving: 1 }
  c.step(p, 0.1)
  // 0.8 m covered: half a cycle, frame 10 of the walk.
  for (let i = 0; i < 8; i++) { p.x += 0.1; c.step(p, 0.1) }
  assert.ok(Math.abs(c.phase - 0.5) < 1e-9, `phase ${c.phase}`)
  // Placed somewhere far away: that isn't a stride of hundreds of metres.
  p.x += 300
  c.step(p, 0.1)
  assert.ok(c.phase < 0.75, `phase ${c.phase} after a jump`)
  // Stopped: the idle, from its first frame.
  p.moving = 0
  const [a] = c.step(p, 0.1)
  assert.ok(a >= 20 && a < 32, `frame ${a}`)
})

test('a frame with no time in it (a still render) leaves the cycle where it was', () => {
  const m = { metresPerCycle: 1.6, clips: { walk: { start: 0, frames: 20, duration: 1.33 }, idle: { start: 20, frames: 12, duration: 1.67 } } }
  const c = new VatCycle(m)
  const p = { x: 0, z: 0, moving: 1 }
  c.step(p, 0.1)
  for (let i = 0; i < 5; i++) { p.x += 0.1; c.step(p, 0.1) }
  const before = c.step(p, 0)
  assert.equal(c.clip, m.clips.walk)
  assert.ok(before[0] < 20 && c.phase > 0.2, `${before} at phase ${c.phase}`)
})

// ADR-0025: the baked character within BAKED_RANGE of the camera, the cylinder figure beyond. Someone walking along the
// edge doesn't flicker between the two: once baked, they stay so a little past it.
test('who is drawn baked: 10 m is, 40 m is not, and the edge holds', () => {
  assert.equal(BAKED_RANGE, 22)
  assert.equal(bakedNow(10, false), true)
  assert.equal(bakedNow(40, false), false)
  assert.equal(bakedNow(40, true), false)
  assert.equal(bakedNow(21.9, false), true, 'everyone within 22 m is baked')
  assert.equal(bakedNow(22.5, false), false, 'not yet, from outside')
  assert.equal(bakedNow(22.5, true), true, 'still, from inside')
})
