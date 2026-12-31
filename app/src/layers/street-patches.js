// Reversible changes to existing street furniture and tree instances.
import { Vector3 } from 'three'
import { layoutSample, pose, SHOPS, touchesWalk } from './street-layout.js'

export function planFurnitureOnWalk (street, pts, patches, commerce) {
  let cleared = 0
  for (const cell of street?.cells ?? []) {
    const g = cell.mesh.geometry, pos = g.getAttribute('iPos'), keep = []
    for (let i = 0; i < g.instanceCount; i++) {
      const x = pos.getX(i), z = pos.getZ(i), yaw = pos.getW(i)
      // Hedges are 12 m long; test both ends too.
      const extent = cell.kind === 'hedge' ? 6.1 : 1
      const hit = [-extent, 0, extent].some(d => touchesWalk(pts, x + Math.cos(yaw) * d, z + Math.sin(yaw) * d, 0.8, commerce))
      if (hit) { cleared++; continue }
      keep.push(i)
    }
    if (keep.length === g.instanceCount) continue
    const count = g.instanceCount
    const saved = ['iPos', 'iScale'].map(name => {
      const attr = g.getAttribute(name)
      return [attr, attr.array.slice()]
    })
    patches.push({
      apply () {
        for (const [attr, copy] of saved) {
          keep.forEach((id, j) => attr.array.set(copy.subarray(id * attr.itemSize, (id + 1) * attr.itemSize), j * attr.itemSize))
          attr.needsUpdate = true
        }
        g.instanceCount = keep.length
      },
      undo () {
        for (const [attr, copy] of saved) {
          attr.array.set(copy)
          attr.needsUpdate = true
        }
        g.instanceCount = count
      },
    })
  }
  return cleared
}

export function planTreesOnWalk (trees, pts, ground, patches, commerce = false) {
  if (!trees?.cells) return 0
  const eye = new Vector3(1235.515, 17.011, -757.655)
  const focus = pose(pts, 75, 10)
  const rays = commerce ? [] : layoutSample(pts).filter(r => SHOPS.includes(r.file)).map(r => {
    const p = pose(pts, r.station, 12)
    return new Vector3(p.x, ground.heightAt(p.x, p.z) + 3.5, p.z)
  })
  let n = 0
  for (const cell of trees.cells) {
    const pos = cell.meshes[0].geometry.getAttribute('iPos')
    const misc = cell.meshes[0].geometry.getAttribute('iMisc')
    const p = pos.array
    const m = misc.array
    const saved = []
    for (let i = 0; i < pos.count; i++) {
      const x = p[i * 4], y = p[i * 4 + 1], z = p[i * 4 + 2], h = p[i * 4 + 3]
      if (!h) continue
      const radius = m[i * 2] * 1.55 + h * 0.02
      if (Math.abs(x - focus.x) > 90 || Math.abs(z - focus.z) > 90) {
        if (!touchesWalk(pts, x, z, radius, commerce)) continue
      }
      const crown = new Vector3(x, y + h * 0.66, z)
      const sightline = rays.some(end => {
        const d = end.clone().sub(eye)
        const t = Math.max(0, Math.min(1, crown.clone().sub(eye).dot(d) / d.lengthSq()))
        const q = eye.clone().addScaledVector(d, t).sub(crown)
        return Math.hypot(q.x, q.z) < radius && Math.abs(q.y) < h * 0.44
      })
      if (!touchesWalk(pts, x, z, radius, commerce) && !sightline) continue
      saved.push([i, p[i * 4 + 3], m[i * 2]])
      n++
    }
    if (!saved.length) continue
    patches.push({
      apply () {
        for (const [i] of saved) {
          p[i * 4 + 3] = 0
          m[i * 2] = 0
        }
        pos.needsUpdate = true
        misc.needsUpdate = true
      },
      undo () {
        for (const [i, height, radius] of saved) {
          p[i * 4 + 3] = height
          m[i * 2] = radius
        }
        pos.needsUpdate = true
        misc.needsUpdate = true
      },
    })
  }
  return n
}
