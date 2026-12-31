// Camera paths as plain numbers. Nothing here touches the renderer, so motion can be tested without a GPU.

// A path through timed keys { t, p: [x,y,z], q: [x,y,z] }, using non-uniform Catmull-Rom tangents.
// Starts and ends at rest. Returns sample(t, out), which fills out.p and out.q.
export function keyedPath (keys) {
  const tan = (p0, p1, t0, t1, c) => (t1 > t0 ? (p1[c] - p0[c]) / (t1 - t0) : 0)
  return function sample (t, out = {}) {
    let i = 0
    while (i < keys.length - 2 && t > keys[i + 1].t) i++
    const a = keys[i]; const b = keys[i + 1]
    const h = b.t - a.t
    const s = Math.max(0, Math.min(1, (t - a.t) / h))
    const prev = keys[Math.max(i - 1, 0)]; const next = keys[Math.min(i + 2, keys.length - 1)]
    const hermite = (key) => [0, 1, 2].map(c => {
      const m0 = i === 0 ? 0 : tan(prev[key], b[key], prev.t, b.t, c)
      const m1 = i + 2 >= keys.length ? 0 : tan(a[key], next[key], a.t, next.t, c)
      const s2 = s * s; const s3 = s2 * s
      return (2 * s3 - 3 * s2 + 1) * a[key][c] + (s3 - 2 * s2 + s) * h * m0 + (-2 * s3 + 3 * s2) * b[key][c] + (s3 - s2) * h * m1
    })
    out.p = hermite('p')
    out.q = hermite('q')
    return out
  }
}
