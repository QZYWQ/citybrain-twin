// The Ground query (ADR-0017): ground height, where a person can stand, walls, and how far the nearest building is.
// Pure data and maths over data/ground/walk.bin (pipeline/12_walk.py), so it runs the same in node as in the browser.
// Scene axes throughout: x east, y up, z = -north. A Footprint is a prism from its ground to its roof.

const BIN = 64                 // metres; the spatial hash cell for Footprints

export class Ground {
  static async load (base = 'data/ground/', get = fetch) {
    const meta = await (await get(base + 'walk.json')).json()
    const buf = await (await get(base + 'walk.bin')).arrayBuffer()
    return new Ground(meta, buf)
  }

  constructor (meta, buf) {
    const { nx, ny, offsets, count, verts } = meta
    this.meta = meta
    this.count = count
    this.maxRoof = meta.maxRoof
    this._h = new Uint16Array(buf, 0, nx * ny)
    this._walk = new Uint8Array(buf, nx * ny * 2, nx * ny)
    this._start = new Uint32Array(buf, offsets.start, count + 1)
    this._gh = new Float32Array(buf, offsets.gh, count * 2)
    this._ids = new Int32Array(buf, offsets.id, count)
    const xy = new Float32Array(buf, offsets.xy, verts * 2)
    const xz = this._xz = new Float32Array(verts * 2)
    for (let i = 0; i < verts; i++) { xz[i * 2] = xy[i * 2]; xz[i * 2 + 1] = -xy[i * 2 + 1] }

    this._box = new Float32Array(count * 4)
    this._cells = new Map()
    this._byId = new Map()
    for (let k = 0; k < count; k++) {
      let x0 = Infinity; let x1 = -Infinity; let z0 = Infinity; let z1 = -Infinity
      for (let v = this._start[k]; v < this._start[k + 1]; v++) {
        const x = xz[v * 2]; const z = xz[v * 2 + 1]
        if (x < x0) x0 = x; if (x > x1) x1 = x
        if (z < z0) z0 = z; if (z > z1) z1 = z
      }
      this._box.set([x0, x1, z0, z1], k * 4)
      for (let bx = Math.floor(x0 / BIN); bx <= Math.floor(x1 / BIN); bx++) {
        for (let bz = Math.floor(z0 / BIN); bz <= Math.floor(z1 / BIN); bz++) {
          const key = cellKey(bx, bz)
          let list = this._cells.get(key)
          if (!list) this._cells.set(key, list = [])
          list.push(k)
        }
      }
      this._byId.set(this._ids[k], k)
    }
    this._stamp = new Uint32Array(count)
    this._query = 0
    this._near = { d: 0, x: 0, z: 0 }
  }

  // ---- the grid

  // Ground height (m) under a scene point, bilinear between 8 m nodes. Off the grid, the nearest edge.
  heightAt (x, z) {
    const { nx, ny, x0, y0, cell, heightScale } = this.meta
    const fi = Math.max(0, Math.min(nx - 1.001, (x - x0) / cell))
    const fj = Math.max(0, Math.min(ny - 1.001, (-z - y0) / cell))
    const i = Math.floor(fi); const j = Math.floor(fj)
    const u = fi - i; const v = fj - j
    const h = this._h
    const a = h[j * nx + i]; const b = h[j * nx + i + 1]
    const c = h[(j + 1) * nx + i]; const d = h[(j + 1) * nx + i + 1]
    return ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v) * heightScale
  }

  // On land inside the crop, and not inside a building.
  walkable (x, z) {
    return this._land(x, z) && this.buildingAt(x, z) == null
  }

  _land (x, z) {
    const { nx, ny, x0, y0, cell } = this.meta
    const i = Math.round((x - x0) / cell); const j = Math.round((-z - y0) / cell)
    if (i < 0 || j < 0 || i >= nx || j >= ny) return false
    return this._walk[j * nx + i] === 1
  }

  // ---- Footprints

  // The building whose Footprint contains this point, as its id (-1 is the Hero Model), or null.
  buildingAt (x, z) {
    let hit = null
    this._each(x, z, 0, k => {
      if (hit == null && this._inside(k, x, z)) hit = this._ids[k]
    })
    return hit
  }

  // One building's shape: ground, roof, centre of its box, the radius that encloses it, and its ring in scene x, z.
  building (id) {
    const k = this._byId.get(id)
    if (k == null) return null
    const b = this._box
    const cx = (b[k * 4] + b[k * 4 + 1]) / 2; const cz = (b[k * 4 + 2] + b[k * 4 + 3]) / 2
    const ring = []
    let radius = 0
    for (let v = this._start[k]; v < this._start[k + 1]; v++) {
      const x = this._xz[v * 2]; const z = this._xz[v * 2 + 1]
      ring.push([x, z])
      radius = Math.max(radius, Math.hypot(x - cx, z - cz))
    }
    return { id, ground: this._gh[k * 2], roof: this._gh[k * 2 + 1], cx, cz, radius, ring }
  }

  // Ids of the buildings whose Footprint comes within r of a point, and a building's roof height.
  near (x, z, r) {
    const out = []
    this._each(x, z, r, k => {
      const e = this._inside(k, x, z) ? 0 : this._edge(k, x, z).d
      if (e <= r) out.push(this._ids[k])
    })
    return out
  }

  roof (id) {
    const k = this._byId.get(id)
    return k == null ? null : this._gh[k * 2 + 1]
  }

  // Distance (m) from a point to the nearest building surface, searching no further than maxR. 0 inside one.
  clearance (x, y, z, maxR = 200) {
    if (y - this.maxRoof > maxR) return maxR
    let best = maxR
    this._each(x, z, maxR, k => {
      const g = this._gh[k * 2]; const top = this._gh[k * 2 + 1]
      const dv = y > top ? y - top : y < g ? g - y : 0
      if (dv >= best) return
      const dh = this._inside(k, x, z) ? 0 : this._edge(k, x, z).d
      const d = Math.hypot(dh, dv)
      if (d < best) best = d
    })
    return best
  }

  // Where a person of this radius ends up trying to move from (x, z) to (tx, tz): out of walls, sliding along them,
  // and not into water or off the Plate. Moved in short steps so a fast step can't jump through a thin wall.
  collide (x, z, tx, tz, r = 0.35) {
    const steps = Math.max(1, Math.ceil(Math.hypot(tx - x, tz - z) / (r * 0.5)))
    const dx = (tx - x) / steps; const dz = (tz - z) / steps
    let px = x; let pz = z
    for (let s = 0; s < steps; s++) {
      let q = this._pushOut(px + dx, pz + dz, r)
      if (!this._land(q[0], q[1])) {
        // Slide along the shore: keep whichever axis of the step stays on land.
        if (this._land(px + dx, pz)) q = this._pushOut(px + dx, pz, r)
        else if (this._land(px, pz + dz)) q = this._pushOut(px, pz + dz, r)
        else q = [px, pz]
        if (!this._land(q[0], q[1])) q = [px, pz]
      }
      px = q[0]; pz = q[1]
    }
    return { x: px, z: pz }
  }

  // The nearest point a person of radius r can stand, searching outward in rings. For landing somewhere picked.
  standNear (x, z, r = 0.35, maxR = 60) {
    const ok = (px, pz) => {
      if (!this._land(px, pz)) return null
      const q = this._pushOut(px, pz, r)
      return this._land(q[0], q[1]) && this.buildingAt(q[0], q[1]) == null ? { x: q[0], z: q[1] } : null
    }
    const here = ok(x, z)
    if (here) return here
    for (let rad = 2; rad <= maxR; rad += 2) {
      const n = Math.ceil(rad * 1.6)
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2
        const p = ok(x + Math.cos(a) * rad, z + Math.sin(a) * rad)
        if (p) return p
      }
    }
    return null
  }

  _pushOut (x, z, r) {
    for (let it = 0; it < 4; it++) {
      let moved = false
      this._each(x, z, r, k => {
        if (moved) return
        const inside = this._inside(k, x, z)
        const e = this._edge(k, x, z)
        if (!inside && e.d >= r) return
        // Out along the line from the wall's nearest point; from inside, through that point.
        const len = e.d || 1e-6
        const ux = (x - e.x) / len; const uz = (z - e.z) / len
        const s = inside ? -1 : 1
        x = e.x + ux * s * (r + 1e-3)
        z = e.z + uz * s * (r + 1e-3)
        moved = true
      })
      if (!moved) break
    }
    return [x, z]
  }

  // Calls fn(k) once for each Footprint whose box comes within r of (x, z).
  _each (x, z, r, fn) {
    const stamp = ++this._query
    const b = this._box
    for (let bx = Math.floor((x - r) / BIN); bx <= Math.floor((x + r) / BIN); bx++) {
      for (let bz = Math.floor((z - r) / BIN); bz <= Math.floor((z + r) / BIN); bz++) {
        const list = this._cells.get(cellKey(bx, bz))
        if (!list) continue
        for (const k of list) {
          if (this._stamp[k] === stamp) continue
          this._stamp[k] = stamp
          if (x < b[k * 4] - r || x > b[k * 4 + 1] + r || z < b[k * 4 + 2] - r || z > b[k * 4 + 3] + r) continue
          fn(k)
        }
      }
    }
  }

  _inside (k, x, z) {
    const xz = this._xz
    let hit = false
    const s = this._start[k]; const e = this._start[k + 1]
    for (let i = s, j = e - 1; i < e; j = i++) {
      const xi = xz[i * 2]; const zi = xz[i * 2 + 1]; const xj = xz[j * 2]; const zj = xz[j * 2 + 1]
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit
    }
    return hit
  }

  // Nearest point on a Footprint's outline, and the distance to it. Reuses one object: copy what you keep.
  _edge (k, x, z) {
    const xz = this._xz
    const out = this._near
    out.d = Infinity
    const s = this._start[k]; const e = this._start[k + 1]
    for (let i = s, j = e - 1; i < e; j = i++) {
      const ax = xz[j * 2]; const az = xz[j * 2 + 1]; const bx = xz[i * 2]; const bz = xz[i * 2 + 1]
      const ex = bx - ax; const ez = bz - az
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)))
      const px = ax + ex * t; const pz = az + ez * t
      const d = Math.hypot(x - px, z - pz)
      if (d < out.d) { out.d = d; out.x = px; out.z = pz }
    }
    return out
  }
}

const cellKey = (bx, bz) => (bx + 2048) * 4096 + (bz + 2048)
