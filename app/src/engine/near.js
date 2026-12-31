// The near plane (ADR-0018): as far out as 24-bit depth would like, and never past the nearest building or the ground,
// so nothing the camera comes close to is cut away.
export const NEAR_MIN = 0.1
const NEAR_MAX = 400

// cap: an upper limit from whoever holds the camera, for things the Ground doesn't know (the Tour Craft).
export function nearPlane (ground, x, y, z, cap = Infinity) {
  if (!ground) return Math.max(1.0, Math.min(y * 0.15, NEAR_MAX, cap))
  const above = y - ground.heightAt(x, z)
  let near = Math.max(NEAR_MIN, Math.min(above * 0.15, NEAR_MAX))
  // Anything within this distance could be on screen nearer than the plane. Half of it keeps even the frame's corners
  // (about 40 degrees off axis) in front of the plane.
  const c = ground.clearance(x, y, z, near * 2)
  if (c < near * 2) near = Math.max(NEAR_MIN, c * 0.5)
  return Math.min(near, cap)
}
