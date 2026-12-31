// The top of the drawn road and paving at a point. The Ground query's heights come from an 8 m grid of the terrain, and the
// road mesh sits up to 0.3 m above it: nothing that only needs an eye height notices, but a pair of shoes would be under the
// road. A ray through 136,000 triangles every frame would cost too much, so the triangles are indexed by cell once (ADR-0030),
// in two flat arrays: thousands of little ones would stay on the heap for the garbage collector to walk, frame after frame.
export class RoadSurface {
  constructor (geometry, cell = 16) {
    const P = this.P = geometry.attributes.position
    this.I = geometry.index
    this.cell = cell
    let x0 = Infinity; let x1 = -Infinity; let z0 = Infinity; let z1 = -Infinity
    for (let i = 0; i < P.count; i++) {
      x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i))
      z0 = Math.min(z0, P.getZ(i)); z1 = Math.max(z1, P.getZ(i))
    }
    this.x0 = x0; this.z0 = z0
    this.cols = Math.floor((x1 - x0) / cell) + 1
    this.rows = Math.floor((z1 - z0) / cell) + 1
    const n = (this.I ? this.I.count : P.count) / 3
    // first[c] to first[c + 1]: where cell c's triangles are in list.
    const first = this.first = new Int32Array(this.cols * this.rows + 1)
    for (let t = 0; t < n; t++) this._eachCell(t, c => { first[c + 1]++ })
    for (let c = 0; c < this.cols * this.rows; c++) first[c + 1] += first[c]
    const list = this.list = new Int32Array(first[this.cols * this.rows])
    const next = first.slice()
    for (let t = 0; t < n; t++) this._eachCell(t, c => { list[next[c]++] = t })
  }

  _eachCell (t, fn) {
    const [a, b, c] = this._corners(t)
    const P = this.P
    const i0 = this._col(Math.min(P.getX(a), P.getX(b), P.getX(c))); const i1 = this._col(Math.max(P.getX(a), P.getX(b), P.getX(c)))
    const j0 = this._row(Math.min(P.getZ(a), P.getZ(b), P.getZ(c))); const j1 = this._row(Math.max(P.getZ(a), P.getZ(b), P.getZ(c)))
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) fn(j * this.cols + i)
  }

  _col (x) { return Math.floor((x - this.x0) / this.cell) }
  _row (z) { return Math.floor((z - this.z0) / this.cell) }

  _corners (t) {
    const i = t * 3
    return this.I ? [this.I.getX(i), this.I.getX(i + 1), this.I.getX(i + 2)] : [i, i + 1, i + 2]
  }

  // Height of the highest triangle over (x, z) and not above below, or null where there's none.
  at (x, z, below = Infinity) {
    const col = this._col(x); const row = this._row(z)
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return null
    const cell = row * this.cols + col
    const P = this.P
    let top = null
    for (let k = this.first[cell]; k < this.first[cell + 1]; k++) {
      const [a, b, c] = this._corners(this.list[k])
      const ax = P.getX(a); const az = P.getZ(a)
      const v0x = P.getX(b) - ax; const v0z = P.getZ(b) - az
      const v1x = P.getX(c) - ax; const v1z = P.getZ(c) - az
      const area = v0x * v1z - v1x * v0z
      if (area === 0) continue
      const px = x - ax; const pz = z - az
      const u = (px * v1z - v1x * pz) / area
      const v = (v0x * pz - px * v0z) / area
      if (u < 0 || v < 0 || u + v > 1) continue
      const y = P.getY(a) + u * (P.getY(b) - P.getY(a)) + v * (P.getY(c) - P.getY(a))
      if (y <= below && (top === null || y > top)) top = y
    }
    return top
  }
}
