// Height-Limit Analysis in the 3D scene (slice 4, ADR-0033): the part of each over-limit building that rises above the typed
// height, and the translucent control plane through the range. Nothing is drawn while the tool has no result.
//
// The red is a second pass over the building tiles' own geometry, not a change to the façade shader: one shared material
// looks each fragment's building up in a float texture of cut heights (ground + Height Limit, indexed by the tiles' _gid)
// and discards anything below it or not over the limit. So the overlay follows each tile's visibility, residency and
// reloads for free, and materials/building.js stays as it is.
import {
  BufferAttribute, BufferGeometry, DoubleSide, FloatType, FrontSide, Group, LineBasicMaterial, LineLoop, Mesh,
  MeshBasicMaterial, NearestFilter, RedFormat, DataTexture,
} from 'three'
import { shared } from '../materials/building.js'

const NONE = -1e9              // no cut: the fragment is not over the limit
const SEG_M = 24               // metres between control-plane vertices, so the plane follows the ground
const MIN_SEG = 8
const MAX_SEG = 48

const bboxOf = rows => {
  let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity
  for (const r of rows) {
    const x = r.x; const z = -r.y
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX, maxX, minZ, maxZ }
}

export class HeightLimit {
  constructor (engine, city) {
    this.engine = engine
    this.city = city
    this.group = new Group()
    this.group.name = 'height-limit'
    this.group.visible = false
    engine.scene.add(this.group)
    this.result = null
    this.bbox = null                   // where the over-limit buildings are, worked out once per result
    this.overlays = new Map()          // a tile's Mesh -> its red pass
    this.texW = 0
    this.cut = null                    // Float32Array of cut heights, one per building id
    this.uCut = { value: null }
    this._cutTexture = null
    this._material = null
    this._plane = null
    this._edge = null
    this._planeMat = null
    this._edgeMat = null
  }

  // ---- what the tool hands in

  show (result, polygon = null) {
    if (!result?.ok) return this.clear()
    this.result = result
    this.bbox = bboxOf(result.over.rows)
    this._dropOverlays()
    if (!this._texture()) return this.clear()
    this.cut.fill(NONE)
    for (const r of result.over.rows) {
      if (r.id >= 0 && r.id < this.cut.length && Number.isFinite(r.g)) this.cut[r.id] = r.g + result.limit
    }
    this._cutTexture.needsUpdate = true
    this._setPlane(polygon, result.limit)
    this.group.visible = true
    this.update()
  }

  // The tool closed, the Theme went off, or the limit stopped being valid: take every object out of the scene.
  clear () {
    this.result = null
    this.bbox = null
    this.group.visible = false
    this._dropOverlays()
    this._dropPlane()
  }

  _dropPlane () {
    if (this._plane) { this.group.remove(this._plane); this._plane.geometry.dispose(); this._plane = null }
    if (this._edge) { this.group.remove(this._edge); this._edge.geometry.dispose(); this._edge = null }
  }

  _dropOverlays () {
    for (const overlay of this.overlays.values()) this.group.remove(overlay)
    this.overlays.clear()
  }

  // Every frame while there is a result: a tile that has just arrived gets its red pass, one that went gets rid of it, and
  // each pass is drawn only when its tile is.
  update () {
    if (!this.result || !this.bbox) return
    const tiles = this.city.buildings.group.children
    if (!this.result.over.rows.length) return
    const present = new Set(tiles)
    for (const [mesh, overlay] of this.overlays) {
      if (!present.has(mesh)) { this.group.remove(overlay); this.overlays.delete(mesh) }
    }
    const { minX, maxX, minZ, maxZ } = this.bbox
    const hit = (bb) => bb.min.x <= maxX + 1 && bb.max.x >= minX - 1 && bb.min.z <= maxZ + 1 && bb.max.z >= minZ - 1
    for (const mesh of tiles) {
      let overlay = this.overlays.get(mesh)
      // A tile that streams in again as a new Mesh gets a new pass; one whose geometry changed in place gets one too.
      if (overlay && overlay.geometry !== mesh.geometry) {
        this.group.remove(overlay)
        this.overlays.delete(mesh)
        overlay = null
      }
      if (!overlay) {
        // The rows' bounds are world; a tile's bounding box is local until its matrix is applied.
        mesh.updateWorldMatrix(true, false)
        const g = mesh.geometry
        if (!g.boundingBox) g.computeBoundingBox()
        const bb = g.boundingBox?.clone().applyMatrix4(mesh.matrixWorld)
        if (!bb || !hit(bb)) continue
        overlay = new Mesh(g, this._overlayMaterial())
        overlay.matrixAutoUpdate = false
        overlay.castShadow = false
        overlay.receiveShadow = false
        overlay.frustumCulled = true
        overlay.renderOrder = 2             // after the opaque façades it lies on
        this.overlays.set(mesh, overlay)
        this.group.add(overlay)
      }
      overlay.visible = mesh.visible && this.city.buildings.group.visible
      // The height-limit group is at the origin, so the tile's world matrix is the pass's.
      overlay.matrix.copy(mesh.matrixWorld)
      overlay.matrixWorldNeedsUpdate = true
    }
  }

  // ---- the cut heights, one texel per building

  // One texel per building, sized from the state texture the tiles already index by _gid, so the texture always covers every
  // id the geometry can carry. False when the building textures are not there yet.
  _texture () {
    if (this._cutTexture) return true
    const state = shared.uState.value
    if (!state) return false
    const w = shared.uTexW.value
    const buildings = state.image.width * state.image.height
    const h = Math.max(1, Math.ceil(buildings / w))
    this.texW = w
    this.cut = new Float32Array(w * h).fill(NONE)
    const tex = new DataTexture(this.cut, w, h, RedFormat, FloatType)
    tex.magFilter = tex.minFilter = NearestFilter
    tex.generateMipmaps = false
    tex.needsUpdate = true
    this._cutTexture = tex
    this.uCut.value = tex
    return true
  }

  // A transparent red pass over the tile's own geometry, cut per building in the vertex shader and discarded per fragment.
  _overlayMaterial () {
    if (this._material) return this._material
    const uCut = this.uCut
    const uTexW = { value: 0 }
    const uCutLen = { value: 0 }
    const mat = new MeshBasicMaterial({
      color: 0xff2f24, transparent: true, opacity: 0.62, side: FrontSide,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCut = uCut
      uTexW.value = this.texW
      uCutLen.value = this.cut?.length ?? 0
      shader.uniforms.uCutW = uTexW
      shader.uniforms.uCutLen = uCutLen
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float _gid;\nuniform sampler2D uCut;\nuniform int uCutW;\nuniform int uCutLen;\nvarying float vCut;\nvarying float vWorldY;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            int gid = int(_gid + 0.5);
            // Outside the table there is no height, so nothing is over the limit (never a texel 0 = red from the ground).
            vCut = (gid >= 0 && gid < uCutLen) ? texelFetch(uCut, ivec2(gid % uCutW, gid / uCutW), 0).r : -1e9;
            vWorldY = (modelMatrix * vec4(transformed, 1.0)).y;
          }`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vCut;\nvarying float vWorldY;')
        .replace('void main() {', `void main() {
          if (vCut < -1e8 || vWorldY < vCut) discard;`)
    }
    mat.customProgramCacheKey = () => 'height-limit-overlay'
    this._material = mat
    return mat
  }

  // ---- the control plane: the range at ground + Height Limit, following the terrain

  _setPlane (polygon, limit) {
    if (!polygon || polygon.length < 3) return
    this._dropPlane()
    const c = polygon.map(([x, y]) => [x, -y])
    const at = (u, v) => {
      const ax = c[0][0] + (c[1][0] - c[0][0]) * u
      const az = c[0][1] + (c[1][1] - c[0][1]) * u
      const bx = c[3][0] + (c[2][0] - c[3][0]) * u
      const bz = c[3][1] + (c[2][1] - c[3][1]) * u
      const x = ax + (bx - ax) * v
      const z = az + (bz - az) * v
      return [x, this.engine.ground?.heightAt(x, z) ?? 0, z]
    }
    const span = Math.max(
      Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]),
      Math.hypot(c[2][0] - c[3][0], c[2][1] - c[3][1]),
      Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]),
      Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]),
      1,
    )
    const n = Math.max(MIN_SEG, Math.min(MAX_SEG, Math.ceil(span / SEG_M)))
    const pos = new Float32Array((n + 1) * (n + 1) * 3)
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const [x, y, z] = at(i / n, j / n)
        const k = (j * (n + 1) + i) * 3
        pos[k] = x; pos[k + 1] = y + limit; pos[k + 2] = z
      }
    }
    const idx = new Uint32Array(n * n * 6)
    let q = 0
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i; const b = a + 1; const d = a + n + 1; const e = d + 1
        idx[q++] = a; idx[q++] = d; idx[q++] = b
        idx[q++] = b; idx[q++] = d; idx[q++] = e
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(pos, 3))
    geo.setIndex(new BufferAttribute(idx, 1))
    this._planeMat ??= new MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.16, side: DoubleSide, depthWrite: false })
    this._plane = new Mesh(geo, this._planeMat)
    this._plane.renderOrder = 1
    this.group.add(this._plane)

    // The range's edge, a line at the far side of the plane so it reads from above.
    const ring = []
    for (let i = 0; i <= n; i++) ring.push(at(i / n, 0))
    for (let j = 1; j <= n; j++) ring.push(at(1, j / n))
    for (let i = n - 1; i >= 0; i--) ring.push(at(i / n, 1))
    for (let j = n - 1; j >= 0; j--) ring.push(at(0, j / n))
    const ep = new Float32Array(ring.length * 3)
    ring.forEach(([x, y, z], k) => { ep[k * 3] = x; ep[k * 3 + 1] = y + limit + 0.05; ep[k * 3 + 2] = z })
    const eg = new BufferGeometry()
    eg.setAttribute('position', new BufferAttribute(ep, 3))
    this._edgeMat ??= new LineBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.9, depthWrite: false })
    this._edge = new LineLoop(eg, this._edgeMat)
    this._edge.renderOrder = 1
    this.group.add(this._edge)
  }
}
