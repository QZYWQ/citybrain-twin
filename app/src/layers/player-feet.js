import { Quaternion, Vector3 } from 'three'

const TERRAIN_THRESHOLD = .035
const MAX_CORRECTION = .20

function setWorldRotation (bone, rotation) {
  const parent = bone.parent.getWorldQuaternion(new Quaternion()).invert()
  bone.quaternion.copy(parent.multiply(rotation)).normalize()
  bone.updateWorldMatrix(false, true)
}

// Preserve the animated knee plane and limb lengths; keep the shoe at its
// requested world orientation after bending the leg.
export function placeLeg (hip, knee, foot, target, rotation, transportKnee = false, fallbackPole) {
  const h = hip.getWorldPosition(new Vector3())
  const k = knee.getWorldPosition(new Vector3())
  const f = foot.getWorldPosition(new Vector3())
  const upper = h.distanceTo(k)
  const lower = k.distanceTo(f)
  const axis = target.clone().sub(h)
  const distance = Math.max(Math.abs(upper - lower) + 0.0001, Math.min(upper + lower - 0.0001, axis.length()))
  axis.normalize()
  const along = (upper * upper - lower * lower + distance * distance) / (2 * distance)
  const bend = k.clone().sub(h)
  // Keep the knee pole attached to the animated chain when the ankle target shifts.
  if (transportKnee) {
    const previousAxis = f.clone().sub(h).normalize()
    bend.addScaledVector(previousAxis, -bend.dot(previousAxis))
      .applyQuaternion(new Quaternion().setFromUnitVectors(previousAxis, axis))
  }
  bend.addScaledVector(axis, -bend.dot(axis))
  if (bend.lengthSq() < 1e-8 && fallbackPole) {
    bend.copy(fallbackPole).addScaledVector(axis, -fallbackPole.dot(axis))
  }
  if (bend.lengthSq() < 1e-8) return
  const middle = h.clone().addScaledVector(axis, along)
    .addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, upper * upper - along * along)))
  const end = h.clone().addScaledVector(axis, distance)

  const from = k.clone().sub(h).normalize()
  const to = middle.clone().sub(h).normalize()
  const correction = new Quaternion().setFromUnitVectors(from, to)
  setWorldRotation(hip, correction.multiply(hip.getWorldQuaternion(new Quaternion())))
  knee.getWorldPosition(k)
  foot.getWorldPosition(f)
  from.copy(f).sub(k).normalize()
  to.copy(end).sub(k).normalize()
  correction.setFromUnitVectors(from, to)
  setWorldRotation(knee, correction.multiply(knee.getWorldQuaternion(new Quaternion())))
  setWorldRotation(foot, rotation)
}

export class PlayerFeet {
  constructor (model, definitions) {
    this.corrections = []
    this.legs = definitions.map(({ bones, heel, toe, sole = [heel, toe] }) => {
      const [hip, knee, foot] = bones.map(name => model.getObjectByName(name))
      if (!hip?.isBone || knee?.parent !== hip || foot?.parent !== knee) {
        throw new Error(`Invalid protagonist leg chain: ${bones.join(', ')}`)
      }
      return { hip, knee, foot, sole: sole.map(point => new Vector3(...point)) }
    })
  }

  // The mixer may skip unchanged tracks. Restore its pose before the
  // next animation sample, including the first frame back on flat ground.
  restore () {
    for (const [bone, q] of this.corrections) bone.quaternion.copy(q)
    this.corrections.length = 0
  }

  // No horizontal anchors. A change of floor under the outsole can lift
  // the shoe but cannot drag a planted foot through a turn.
  update (body, dt, floorAt, rootHeight = body.feet) {
    if (body.gait === 'Idle' || !dt) return
    const forward = new Vector3(Math.cos(body.heading), 0, Math.sin(body.heading))
    for (const { hip, knee, foot, sole } of this.legs) {
      const ankle = foot.getWorldPosition(new Vector3())
      const rotation = foot.getWorldQuaternion(new Quaternion())
      let low = Infinity; let high = -Infinity; let rise = -Infinity
      for (const local of sole) {
        const p = local.clone().applyQuaternion(rotation).add(ankle)
        const y = floorAt(p.x, p.z)
        low = Math.min(low, y)
        high = Math.max(high, y)
        rise = Math.max(rise, y - p.y)
      }
      const relief = Math.max(high - low, Math.abs(high - (rootHeight ?? low)))
      if (relief <= TERRAIN_THRESHOLD || rise <= 0) continue
      const weight = Math.min(1, (relief - TERRAIN_THRESHOLD) / .055)
      const target = ankle.clone()
      target.y += weight * Math.min(MAX_CORRECTION, rise + .002)
      for (const bone of [hip, knee, foot]) this.corrections.push([bone, bone.quaternion.clone()])
      placeLeg(hip, knee, foot, target, rotation, true, forward)
    }
  }
}
