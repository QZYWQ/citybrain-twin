// Every solid in the kit must face outward: wound the other way, a renderer shows its inside and lights it backwards.
// Needs app/node_modules for three, so it's skipped where those aren't installed.
import assert from 'node:assert/strict'
import { test } from 'node:test'

let Kit = null
try { ({ Kit } = await import('../src/layers/kit.js')) } catch { /* no three here */ }

function assertOutward (k, what) {
  const t = k.idx
  assert.ok(t.length > 0, what)
  for (let i = 0; i < t.length; i += 3) {
    const p = j => [k.pos[t[j] * 3], k.pos[t[j] * 3 + 1], k.pos[t[j] * 3 + 2]]
    const a = p(i); const b = p(i + 1); const c = p(i + 2)
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const m = [k.nor[t[i] * 3], k.nor[t[i] * 3 + 1], k.nor[t[i] * 3 + 2]]
    const area = Math.hypot(...n)
    if (area < 1e-9) continue
    assert.ok(n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0, `${what}: triangle ${i / 3} faces inward`)
  }
}

const shapes = {
  box: k => k.box(1, 2, 3, 2, 1, 3, [1, 1, 1], 0, 0, { bottom: true }),
  cylinder: k => k.cylinder(0, 0, 0, 3, 1, 0.5, 8, [1, 1, 1]),
  profile: k => k.profile([[-2, 0.3], [-2, 0.8], [1, 0.9], [2, 0.3]], 0.9, [1, 1, 1]),
  'profile off centre': k => k.profile([[-1, 0], [-1, 1], [1, 1], [1, 0]], 0.2, [1, 1, 1], 0, 0, { zc: 0.8 }),
  disc: k => k.disc(0, 0, 0, 1, 8, [1, 1, 1]),
  'turned frame': k => k.setFrame(5, 1, -3, 1.1).box(0, 0, 0, 1, 1, 1, [1, 1, 1]),
}
for (const [name, make] of Object.entries(shapes)) {
  test(`${name} faces outward`, { skip: !Kit && 'three is not installed here' }, () => {
    const k = new Kit()
    make(k)
    assertOutward(k, name)
  })
}
