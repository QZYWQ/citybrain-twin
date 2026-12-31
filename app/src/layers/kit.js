// A small modelling kit for the street-level objects. Everything is a few solids with one colour per part, which is all that
// survives at the distance these are seen from. An extra per-vertex number says which part a vertex belongs to.
import { BufferAttribute, BufferGeometry } from 'three'

export class Kit {
  constructor () {
    this.pos = []; this.nor = []; this.col = []; this.part = []; this.extra = []; this.idx = []
    this.setFrame()
  }

  // Everything added next is moved to (x, y, z), turned by yaw about the vertical. Local +x is forward, +z is to the right.
  setFrame (x = 0, y = 0, z = 0, yaw = 0) {
    this.f = { x, y, z, c: Math.cos(yaw), s: Math.sin(yaw) }
    return this
  }

  _v (x, y, z, nx, ny, nz, color, part, extra) {
    const { f } = this
    this.pos.push(f.x + x * f.c - z * f.s, f.y + y, f.z + x * f.s + z * f.c)
    this.nor.push(nx * f.c - nz * f.s, ny, nx * f.s + nz * f.c)
    this.col.push(...color)
    this.part.push(part)
    this.extra.push(extra)
    return this.pos.length / 3 - 1
  }

  // Four corners, given round the outside so that the front faces the normal.
  quad (a, b, c, d, n, color, part = 0, extra = 0) {
    const i = [a, b, c, d].map(p => this._v(p[0], p[1], p[2], n[0], n[1], n[2], color, part, extra))
    this.idx.push(i[0], i[1], i[2], i[0], i[2], i[3])
    return this
  }

  // A box from its centre and full sizes.
  box (cx, cy, cz, sx, sy, sz, color, part = 0, extra = 0, { bottom = false } = {}) {
    const x0 = cx - sx / 2; const x1 = cx + sx / 2; const y0 = cy - sy / 2; const y1 = cy + sy / 2; const z0 = cz - sz / 2; const z1 = cz + sz / 2
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], color, part, extra)
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], color, part, extra)
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], color, part, extra)
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], color, part, extra)
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], color, part, extra)
    if (bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], color, part, extra)
    return this
  }

  // An upright cylinder, open at the bottom.
  cylinder (x, z, y0, y1, r0, r1, sides, color, part = 0, extra = 0) {
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * Math.PI * 2; const a1 = (i + 1) / sides * Math.PI * 2
      const c0 = Math.cos(a0); const s0 = Math.sin(a0); const c1 = Math.cos(a1); const s1 = Math.sin(a1)
      const k = this.pos.length / 3
      this._v(x + c0 * r0, y0, z + s0 * r0, c0, 0, s0, color, part, extra)
      this._v(x + c1 * r0, y0, z + s1 * r0, c1, 0, s1, color, part, extra)
      this._v(x + c1 * r1, y1, z + s1 * r1, c1, 0, s1, color, part, extra)
      this._v(x + c0 * r1, y1, z + s0 * r1, c0, 0, s0, color, part, extra)
      this.idx.push(k, k + 2, k + 1, k, k + 3, k + 2)
    }
    const hub = this._v(x, y1, z, 0, 1, 0, color, part, extra)
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * Math.PI * 2; const a1 = (i + 1) / sides * Math.PI * 2
      const p = this._v(x + Math.cos(a0) * r1, y1, z + Math.sin(a0) * r1, 0, 1, 0, color, part, extra)
      const q = this._v(x + Math.cos(a1) * r1, y1, z + Math.sin(a1) * r1, 0, 1, 0, color, part, extra)
      this.idx.push(hub, q, p)
    }
    return this
  }

  // A shape drawn side-on in (x, y), pushed out sideways across z. Points run clockwise seen from +z, and must be convex.
  profile (points, halfWidth, color, part = 0, extra = 0, { zc = 0 } = {}) {
    const n = points.length
    const zf = zc + halfWidth; const zb = zc - halfWidth
    const front = points.map(p => this._v(p[0], p[1], zf, 0, 0, 1, color, part, extra))
    const back = points.map(p => this._v(p[0], p[1], zb, 0, 0, -1, color, part, extra))
    for (let i = 1; i < n - 1; i++) {
      this.idx.push(front[0], front[i + 1], front[i])
      this.idx.push(back[0], back[i], back[i + 1])
    }
    for (let i = 0; i < n; i++) {
      const a = points[i]; const b = points[(i + 1) % n]
      const nx = -(b[1] - a[1]); const ny = b[0] - a[0]; const l = Math.hypot(nx, ny) || 1
      this.quad([a[0], a[1], zf], [b[0], b[1], zf], [b[0], b[1], zb], [a[0], a[1], zb], [nx / l, ny / l, 0], color, part, extra)
    }
    return this
  }

  // A flat ring standing in the (x, y) plane, seen side-on like a wheel, centred at (cx, cy) and open in the middle. Corners fall
  // on the axes when sides is a multiple of 4, so it is exactly as wide as it is tall.
  // A wall that something else hides can be left out.
  ring (cx, cy, rOut, rIn, halfWidth, sides, color, part = 0, extra = 0, { outer = true, inner = true } = {}) {
    const zf = halfWidth; const zb = -halfWidth
    const at = (r, c, s, z) => [cx + c * r, cy + s * r, z]
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * Math.PI * 2; const a1 = (i + 1) / sides * Math.PI * 2
      const c0 = Math.cos(a0); const s0 = Math.sin(a0); const c1 = Math.cos(a1); const s1 = Math.sin(a1)
      this.quad(at(rOut, c0, s0, zf), at(rOut, c1, s1, zf), at(rIn, c1, s1, zf), at(rIn, c0, s0, zf), [0, 0, 1], color, part, extra)
      this.quad(at(rOut, c1, s1, zb), at(rOut, c0, s0, zb), at(rIn, c0, s0, zb), at(rIn, c1, s1, zb), [0, 0, -1], color, part, extra)
      if (outer) this._wall([at(rOut, c0, s0, zb), at(rOut, c1, s1, zb), at(rOut, c1, s1, zf), at(rOut, c0, s0, zf)], [c0, s0, 0], [c1, s1, 0], color, part, extra)
      if (inner) this._wall([at(rIn, c1, s1, zb), at(rIn, c0, s0, zb), at(rIn, c0, s0, zf), at(rIn, c1, s1, zf)], [-c1, -s1, 0], [-c0, -s0, 0], color, part, extra)
    }
    return this
  }

  // A round bar from one point to another, in any direction. Without caps, for bars too thin for their ends to be seen.
  tube (a, b, r, sides, color, part = 0, extra = 0, { caps = true } = {}) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const len = Math.hypot(...d); const n = d.map(v => v / len)
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
    const raw = cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)
    const rl = Math.hypot(...raw); const u = raw.map(v => v / rl); const v = cross(n, u)
    const dir = i => { const t = i / sides * Math.PI * 2; const c = Math.cos(t); const s = Math.sin(t); return [c * u[0] + s * v[0], c * u[1] + s * v[1], c * u[2] + s * v[2]] }
    const off = (o, e) => [o[0] + e[0] * r, o[1] + e[1] * r, o[2] + e[2] * r]
    for (let i = 0; i < sides; i++) {
      const e0 = dir(i); const e1 = dir(i + 1)
      this._wall([off(a, e0), off(a, e1), off(b, e1), off(b, e0)], e0, e1, color, part, extra)
      if (!caps) continue
      this._fan(b, off(b, e0), off(b, e1), n, color, part, extra)
      this._fan(a, off(a, e1), off(a, e0), n.map(c => -c), color, part, extra)
    }
    return this
  }

  // Four corners whose normals turn from n0 (corners 0 and 3) to n1 (corners 1 and 2), so a curved surface shades smoothly.
  _wall (p, n0, n1, color, part, extra) {
    const i = [p[0], p[1], p[2], p[3]].map((q, k) => { const m = k === 0 || k === 3 ? n0 : n1; return this._v(q[0], q[1], q[2], m[0], m[1], m[2], color, part, extra) })
    this.idx.push(i[0], i[1], i[2], i[0], i[2], i[3])
  }

  _fan (hub, p, q, n, color, part, extra) {
    const i = [hub, p, q].map(c => this._v(c[0], c[1], c[2], n[0], n[1], n[2], color, part, extra))
    this.idx.push(i[0], i[1], i[2])
  }

  // A flat disc lying on the ground.
  disc (x, y, z, r, sides, color, part = 0, extra = 0) {
    const hub = this._v(x, y, z, 0, 1, 0, color, part, extra)
    const ring = []
    for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2
      ring.push(this._v(x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, 1, 0, color, part, extra))
    }
    for (let i = 0; i < sides; i++) this.idx.push(hub, ring[(i + 1) % sides], ring[i])
    return this
  }

  build () {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    g.setAttribute('aPart', new BufferAttribute(new Float32Array(this.part), 1))
    g.setAttribute('aExtra', new BufferAttribute(new Float32Array(this.extra), 1))
    g.setIndex(this.idx)
    return g
  }
}
