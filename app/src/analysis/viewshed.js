// Viewshed Analysis (CONTEXT.md, ADR-0034): the 2.5D ray used to check the drawn result.
// An Observer looks out over a distance, a heading and a field of view; a target point on the ground or on a building is
// visible when no Footprint prism and no terrain rises above the straight line between them. Pure: no DOM, no three, no
// network. The 3D layer renders a depth map from the same Observer; this function is how that picture is checked.
//
// Scene axes: x east, y up, z = -north. Yaw 0 looks north, positive toward east. A Footprint is a prism from its ground to
// its roof, with its ring in scene x, z — the same shape engine/ground.js gives a building.
export const DEFAULT_VFOV = 50
export const HFOV_MIN = 60
export const HFOV_MAX = 100
export const OBSERVER_HEIGHT_MIN = 2
export const OBSERVER_HEIGHT_MAX = 300
export const DISTANCE_MIN = 50
export const DISTANCE_MAX = 700

const GROUND_STEP = 2           // metres between terrain samples along the sight line
const EDGE = 0.05               // a hair, so a target lying on its own roof is not cut by its own prism
const BOX = 4                   // the sight line's own box, widened by this much, before a Footprint is tested

const boxes = new WeakMap()

function ringBox (ring) {
  let b = boxes.get(ring)
  if (b) return b
  let x0 = Infinity; let x1 = -Infinity; let z0 = Infinity; let z1 = -Infinity
  for (const [x, z] of ring) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  b = { x0, x1, z0, z1 }
  boxes.set(ring, b)
  return b
}

function inside (x, z, ring) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]; const zi = ring[i][1]
    const xj = ring[j][0]; const zj = ring[j][1]
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

// The part of a segment that lies inside a ring, as t0..t1 along it, or null. Handles concave rings and re-entry.
function segmentInside (ax, az, bx, bz, ring) {
  const ex = bx - ax; const ez = bz - az
  const ts = [0, 1]
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x1 = ring[j][0]; const z1 = ring[j][1]
    const dx = ring[i][0] - x1; const dz = ring[i][1] - z1
    const den = ex * dz - ez * dx
    if (Math.abs(den) < 1e-9) continue
    const vx = x1 - ax; const vz = z1 - az
    const t = (vx * dz - vz * dx) / den
    const u = (vx * ez - vz * ex) / den
    if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(t)
  }
  ts.sort((a, b) => a - b)
  for (let i = 0; i < ts.length - 1; i++) {
    const t0 = ts[i]; const t1 = ts[i + 1]
    if (t1 - t0 < 1e-9) continue
    const m = (t0 + t1) / 2
    if (inside(ax + ex * m, az + ez * m, ring)) return { t0, t1 }
  }
  return null
}

// A point is in the picture only inside the distance and both fields of view. Outside is no result, not "invisible".
function inView (o, t) {
  const dx = t.x - o.x; const dy = t.y - o.y; const dz = t.z - o.z
  const flat = Math.hypot(dx, dz)
  const distance = Math.hypot(flat, dy)
  if (!(distance > 1e-6) || distance > o.distance) return { inRange: false, distance }
  let off = Math.atan2(dx, -dz) - o.yaw
  off = Math.atan2(Math.sin(off), Math.cos(off))
  if (Math.abs(off) > (o.hfov ?? 80) * Math.PI / 360 + 1e-9) return { inRange: false, distance }
  const pitch = Math.atan2(dy, flat)
  if (Math.abs(pitch) > (o.vfov ?? DEFAULT_VFOV) * Math.PI / 360 + 1e-9) return { inRange: false, distance }
  return { inRange: true, distance }
}

// What stands between the Observer and the target, if anything: 'ground', a Footprint id, or null.
function blocker (o, t, footprints, groundAt) {
  const dx = t.x - o.x; const dy = t.y - o.y; const dz = t.z - o.z
  const distance = Math.hypot(dx, dy, dz)
  const n = Math.max(4, Math.ceil(distance / GROUND_STEP))
  for (let i = 1; i < n; i++) {
    const f = i / n
    const x = o.x + dx * f; const z = o.z + dz * f
    if (o.y + dy * f < groundAt(x, z) - EDGE) return 'ground'
  }

  const x0 = Math.min(o.x, t.x) - BOX; const x1 = Math.max(o.x, t.x) + BOX
  const z0 = Math.min(o.z, t.z) - BOX; const z1 = Math.max(o.z, t.z) + BOX
  for (const fp of footprints) {
    if (!fp || !fp.ring || fp.ring.length < 3) continue
    const b = ringBox(fp.ring)
    if (b.x1 < x0 || b.x0 > x1 || b.z1 < z0 || b.z0 > z1) continue
    // A target on a roof does not get blocked by its own prism (a ground point inside a footprint still does); nor does
    // the building the Observer stands in.
    if (inside(t.x, t.z, fp.ring) && t.y >= fp.roof - EDGE) continue
    if (inside(o.x, o.z, fp.ring)) continue
    const part = segmentInside(o.x, o.z, t.x, t.z, fp.ring)
    if (!part) continue
    const y0 = o.y + dy * part.t0; const y1 = o.y + dy * part.t1
    if (Math.max(y0, y1) < fp.ground - EDGE) continue
    if (Math.min(y0, y1) > fp.roof + EDGE) continue
    if (part.t0 < 1 - 1e-6) return fp.id
  }
  return null
}

function shown (o, t, footprints, groundAt) {
  if (!inView(o, t).inRange) return false
  return blocker(o, t, footprints, groundAt) == null
}

// How far (m) the target is from the nearest change of "in the picture and visible", by looking in eight directions on
// the target's own level and bisecting the first flip. Capped at the cap; a point deeper than that inside an occlusion
// reports the cap. On the ground, the samples follow the terrain.
function edgeDistance (o, t, footprints, groundAt, cap, followGround) {
  const base = shown(o, t, footprints, groundAt)
  let best = cap
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4
    const dx = Math.cos(a) * cap; const dz = Math.sin(a) * cap
    const px = t.x + dx; const pz = t.z + dz
    const p = { x: px, y: followGround ? groundAt(px, pz) : t.y, z: pz }
    if (shown(o, p, footprints, groundAt) === base) continue
    let lo = 0; let hi = cap
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2
      const mx = t.x + Math.cos(a) * mid; const mz = t.z + Math.sin(a) * mid
      const m = { x: mx, y: followGround ? groundAt(mx, mz) : t.y, z: mz }
      if (shown(o, m, footprints, groundAt) === base) lo = mid; else hi = mid
    }
    if (hi < best) best = hi
  }
  return best
}

// How close the sight line passes to the roof of any prism it crosses, vertically. A tile's roof is not always its
// Footprint's roof (a parapet, roof equipment or a pitched roof can be a metre or two off), so a point whose line grazes a
// roof is as much on the boundary as one a couple of metres sideways from a wall.
function roofClearance (o, t, footprints) {
  const dx = t.x - o.x; const dy = t.y - o.y; const dz = t.z - o.z
  const x0 = Math.min(o.x, t.x) - BOX; const x1 = Math.max(o.x, t.x) + BOX
  const z0 = Math.min(o.z, t.z) - BOX; const z1 = Math.max(o.z, t.z) + BOX
  let best = Infinity
  for (const fp of footprints) {
    if (!fp || !fp.ring || fp.ring.length < 3) continue
    const b = ringBox(fp.ring)
    if (b.x1 < x0 || b.x0 > x1 || b.z1 < z0 || b.z0 > z1) continue
    if (inside(t.x, t.z, fp.ring) && t.y >= fp.roof - EDGE) continue
    if (inside(o.x, o.z, fp.ring)) continue
    const part = segmentInside(o.x, o.z, t.x, t.z, fp.ring)
    if (!part) continue
    const y0 = o.y + dy * part.t0; const y1 = o.y + dy * part.t1
    const d = (Math.min(y0, y1) <= fp.roof && Math.max(y0, y1) >= fp.roof)
      ? 0
      : Math.min(Math.abs(y0 - fp.roof), Math.abs(y1 - fp.roof))
    if (d < best) best = d
  }
  return best
}

// observer: { x, y, z, yaw, hfov, vfov, distance }; target: { x, y, z }; footprints: [{ id, ring, ground, roof }];
// groundAt(x, z): terrain height. Returns { inRange, visible, blockedBy, boundaryDistance, distance }.
export function viewshedPoint ({
  observer = null, target = null, footprints = [], groundAt = () => 0,
  boundaryCap = 2, followGround = false,
} = {}) {
  if (!observer || !target) return { inRange: false, visible: null, blockedBy: null, boundaryDistance: null, distance: null }
  const view = inView(observer, target)
  if (!view.inRange) return { inRange: false, visible: null, blockedBy: null, boundaryDistance: null, distance: view.distance }
  const blockedBy = blocker(observer, target, footprints, groundAt)
  return {
    inRange: true,
    visible: blockedBy == null,
    blockedBy,
    boundaryDistance: boundaryCap > 0 ? Math.min(edgeDistance(observer, target, footprints, groundAt, boundaryCap, followGround), roofClearance(observer, target, footprints)) : null,
    distance: view.distance,
  }
}
