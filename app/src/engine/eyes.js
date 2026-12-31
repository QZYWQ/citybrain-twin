// The eyes the scene is drawn for this frame (ADR-0032): the visitor's camera first, then a Street Camera's lens while its
// picture runs. Whatever is drawn close up near one eye and simply further off (cars, people, street furniture, trees)
// measures from the nearest of them. eyes: [{ x, y, z }, ...], never empty.
export function nearestEye (x, y, z, eyes) {
  let d = Infinity
  for (let i = 0; i < eyes.length; i++) {
    const e = eyes[i]
    const di = Math.hypot(x - e.x, y - e.y, z - e.z)
    if (di < d) d = di
  }
  return d
}
