// Half-open vertex ranges on the shipped pedestrian strips, guarded by
// their complete XYZ envelopes. The rising main span (32432..32591)
// shares the same footprint as the flat branch and must stay intact.
const strips = {
  bridges: [
    [31980, 32000, -193, -156, 1.75, 6.41, -105, -55],
    [32592, 32696, -159, -90, 17.65, 19.15, -59, 115],
    [81852, 81884, -159, -156, 1, 4.82, -58, -55],
    [82716, 82908, -159, -109, 1, 17.57, -58, 109],
  ],
  roads: [
    [82536, 82546, -193, -156, 3.25, 6.42, -105, -55],
    [86340, 86392, -159, -90, 19.15, 19.17, -59, 115],
  ],
}

export function removeHaixinRemnants (geometry, layer) {
  const p = geometry.attributes.position
  const marks = new Uint8Array(p.count)
  let tag = 0
  for (const [first, end, xmin, xmax, ymin, ymax, zmin, zmax] of strips[layer]) {
    if (p.count < end) return 0
    for (let i = first; i < end; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
      if (x < xmin || x > xmax || y < ymin || y > ymax || z < zmin || z > zmax) return 0
    }
    marks.fill(++tag, first, end)
  }
  const src = geometry.index.array
  const kept = new src.constructor(src.length)
  let n = 0
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2]
    if (marks[a] && marks[a] === marks[b] && marks[a] === marks[c]) continue
    kept[n++] = a
    kept[n++] = b
    kept[n++] = c
  }
  geometry.setIndex(new geometry.index.constructor(kept.subarray(0, n), 1))
  return (src.length - n) / 3
}
