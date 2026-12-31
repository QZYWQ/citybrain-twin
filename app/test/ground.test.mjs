// The Ground query (ADR-0017) on the real baked data: heights, walls, water, and clearance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { haveGround as have, loadGround } from './ground-data.mjs'

const ground = loadGround()
const CTF = { x: 574.3, z: -1015.4 }          // Chow Tai Fook Finance Centre, from features/buildings.json

test('ground height agrees with each building\'s own ground', { skip: !have }, () => {
  let close = 0
  for (let k = 0; k < ground.count - 1; k += 7) {
    const id = ground._ids[k]
    const b = ground.building(id)
    if (Math.abs(ground.heightAt(b.cx, b.cz) - b.ground) < 2) close++
  }
  const n = Math.ceil((ground.count - 1) / 7)
  assert.ok(close / n > 0.95, `${close} of ${n} within 2 m`)
  const campus = ground.heightAt(-2248, 1290)
  assert.ok(campus > 10 && campus < 30, `Campus ground ${campus}`)
})

test('the river is not walkable, the bank is', { skip: !have }, () => {
  assert.equal(ground.walkable(430, -60), false)
  assert.equal(ground.walkable(-2248 + 60, 1290 + 200) || ground.walkable(-2100, 1548), true)
})

test('towers are found, and the Hero Model stands in for Canton Tower', { skip: !have }, () => {
  const id = ground.buildingAt(CTF.x, CTF.z)
  assert.ok(id != null && id >= 0)
  const b = ground.building(id)
  assert.ok(b.roof - b.ground > 480, `CTF height ${b.roof - b.ground}`)
  assert.equal(ground.buildingAt(423.6, 219.8), -1)
})

test('clearance measures to the nearest wall or roof', { skip: !have }, () => {
  const b = ground.building(ground.buildingAt(CTF.x, CTF.z))
  // Due east of the tower's box at mid-height: the wall is somewhere between the box and the centre.
  const x = b.cx + b.radius + 30
  const c = ground.clearance(x, 300, b.cz, 400)
  assert.ok(c >= 30 - 1e-3 && c <= b.radius + 30, `clearance ${c}`)
  assert.equal(ground.clearance(b.cx, 300, b.cz, 400), 0)
  // Above every roof, the search ends at once.
  assert.equal(ground.clearance(0, 2000, 0, 100), 100)
})

test('walking into a tower slides along it and never enters', { skip: !have }, () => {
  const b = ground.building(ground.buildingAt(CTF.x, CTF.z))
  let p = ground.standNear(b.cx + b.radius + 15, b.cz + 3)
  assert.ok(p)
  for (let i = 0; i < 400; i++) {
    const dx = b.cx - p.x; const dz = b.cz - p.z; const L = Math.hypot(dx, dz) || 1
    p = ground.collide(p.x, p.z, p.x + dx / L * 0.4, p.z + dz / L * 0.4)
    assert.equal(ground.buildingAt(p.x, p.z), null, `inside at step ${i}`)
  }
  assert.ok(ground.clearance(p.x, ground.heightAt(p.x, p.z) + 1.7, p.z, 10) >= 0.34)
})

test('walking into the river stops at the bank', { skip: !have }, () => {
  // From the north bank by the Opera House, straight south toward the water.
  let p = ground.standNear(179, -700)
  assert.ok(p)
  for (let i = 0; i < 3000; i++) p = ground.collide(p.x, p.z, p.x, p.z + 0.5)
  assert.ok(ground._land(p.x, p.z))
  assert.ok(p.z < 0, `walked to z ${p.z}`)
})

test('standing near a point inside a building lands outside it', { skip: !have }, () => {
  const p = ground.standNear(CTF.x, CTF.z, 0.35, 120)
  assert.ok(p)
  assert.ok(ground.walkable(p.x, p.z))
})
