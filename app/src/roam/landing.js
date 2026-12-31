// Where Walk Mode puts someone who asked to walk at (x, z), and what to tell them when that isn't where they asked
// (stop-line-iter4 slice 1, U1). Mid-river and on a bridge deck the nearest ground is more than 120 m away, and landing
// used to give up there without a word while the camera stayed in the air.
// Pure, over the Ground query (engine/ground.js) and data/ground/river.json, so it runs the same in node as in the browser.

export const NEAR = 120        // m; ground this close is where they asked, give or take
export const FAR = 600         // m; the nearest bank of the widest reach is well inside this. Searching it costs a few ms.
export const MOVED = 5         // m; a landing further than this from (x, z) isn't where they asked, and they're told why

// { x, z, why, over, d }: why is 'here' (ground within NEAR), 'shore' (the nearest ground, further off) or 'start' (the
// fallback, usually the Guided Tour's walking start); over is 'bridge', 'water' or null for what was at (x, z); d is how
// far the landing is from (x, z). null when there's nowhere to stand at all.
// onBridge(x, z): whether a bridge deck is there (the browser asks the bridges' mesh, Twin.onBridge). Without river data
// nothing is named, and a far landing is told only that it moved.
export function landing (ground, x, z, { river = null, onBridge = null, fallback = null } = {}) {
  const near = ground.standNear(x, z, 0.35, FAR)
  const to = near ?? (fallback && ground.standNear(fallback.x, fallback.z, 0.35, NEAR))
  if (!to) return null
  const d = Math.hypot(to.x - x, to.z - z)
  // What was there only matters when the landing is somewhere else. The river first: asking the bridges' mesh costs a
  // few ms, and only a deck over the river needs naming.
  const over = d > MOVED && !ground.walkable(x, z) && river && inRiver(river, x, z)
    ? onBridge?.(x, z) ? 'bridge' : 'water'
    : null
  return { ...to, why: !near ? 'start' : d <= NEAR ? 'here' : 'shore', over, d }
}

// What to say on screen about a landing, or null when it's where they asked.
export function landingNotice (l) {
  if (!l) return '这里找不到可以站立的地面，暂不能步行'
  if (l.why === 'start') return '附近没有可以站立的地面，已落到导览步行起点'
  if (l.over === 'bridge') return `桥面暂不可步行，已落到最近的岸边（约 ${Math.round(l.d)} m）`
  if (l.over === 'water') return `江面不可步行，已落到最近的岸边（约 ${Math.round(l.d)} m）`
  if (l.why === 'shore') return `这里不可步行，已落到最近可以站立的地面（约 ${Math.round(l.d)} m）`
  return null
}

// Whether (x, z) is within the river's half-width of its centre line. river: { line: [[x, z, half], ...] }.
export function inRiver (river, x, z) {
  const L = river.line
  for (let i = 1; i < L.length; i++) {
    const [ax, az, ah] = L[i - 1]; const [bx, bz, bh] = L[i]
    const dx = bx - ax; const dz = bz - az; const len2 = dx * dx + dz * dz
    const u = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0
    if (Math.hypot(x - ax - dx * u, z - az - dz * u) <= ah + (bh - ah) * u) return true
  }
  return false
}
