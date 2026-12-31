// Height-Limit Analysis as a tool (slice 4, ADR-0033): its own state, the box-scoped fetch, and the recompute a changed
// Height Limit runs without redrawing the range. The judgement is the pure ui/height-limit.js; what's drawn is
// layers/height-limit.js. Closing the tool clears all three.
import { analyzeHeightLimit } from './height-limit.js'
import { setTool, store, twin } from './store.js'

const post = (url, body) => fetch(url, { method: 'POST', body: JSON.stringify(body) }).then(r => (r.ok ? r.json() : Promise.reject(new Error(`${url}: ${r.status}`))))

const clearDrawing = () => twin.heightLimit?.clear()

export function openHeightLimit () {
  const h = store.heightLimit
  if (h.active) return
  h.seq++
  Object.assign(h, { active: true, range: null, limit: null, buildings: null, result: null, loading: false, failed: false })
  clearDrawing()
}

export function closeHeightLimit () {
  const h = store.heightLimit
  if (!h.active && !h.result) return
  h.seq++
  Object.assign(h, { active: false, range: null, limit: null, buildings: null, result: null, loading: false, failed: false })
  clearDrawing()
  // The tool is a mode of the map's pointer; closing it gives the pointer back to the view.
  if (store.tool === 'height') setTool('inspect')
}

// A rectangle drawn on the ground: ask the server for the fields of the buildings it picked (the same filter 框选 uses) and
// judge them at the Height Limit already typed, if there is one.
export async function runHeightLimit (polygon) {
  const h = store.heightLimit
  if (!h.active) return
  h.range = polygon
  h.buildings = null
  h.result = null
  h.loading = true
  h.failed = false
  clearDrawing()
  const mine = ++h.seq
  let buildings = null
  try {
    const r = await post('/api/buildings/height-limit', { polygon })
    buildings = r.buildings
  } catch (err) {
    console.error(err)
  }
  if (mine !== h.seq || !h.active) return
  h.loading = false
  h.buildings = buildings
  h.failed = !buildings
  recomputeHeightLimit()
}

// The typed value changes: judge the buildings already in hand again. The range is not redrawn and the server is not asked.
export function setHeightLimitValue (value) {
  const h = store.heightLimit
  h.limit = typeof value === 'number' && Number.isFinite(value) ? value : null
  if (!h.range) { h.result = null; clearDrawing(); return }
  if (h.buildings) recomputeHeightLimit()
  else { h.result = null; clearDrawing() }
}

// Every range or limit change comes through here. The Canton Tower is a Hero Model and not in buildings.json, so only its
// centre goes in (Layer query id -1), to say it was in the range without inventing a height for it.
export function recomputeHeightLimit () {
  const h = store.heightLimit
  if (!h.active) return
  if (!h.range || !h.buildings) { h.result = null; clearDrawing(); return }
  const tower = twin.ground?.building(-1)
  const hero = tower ? { x: tower.cx, y: -tower.cz } : null
  const result = analyzeHeightLimit({
    buildings: h.buildings,
    polygon: h.range,
    limit: h.limit,
    calibration: store.heightModel,
    buildingsOn: store.scene.buildings,
    hero,
  })
  h.result = result
  if (result.ok) twin.heightLimit?.show(result, h.range)
  else clearDrawing()
}

// The 建筑 item went off: the result and the drawing go with it, but the range and the fields stay, so switching it back on
// re-runs the same analysis rather than asking for a new box.
export function buildingsChangedHeightLimit (on) {
  const h = store.heightLimit
  if (!h.active) return
  if (!on) { h.result = null; clearDrawing() } else if (h.buildings && h.range) recomputeHeightLimit()
}
