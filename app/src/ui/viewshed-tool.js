// Viewshed Analysis as a tool (slice 5, ADR-0034): the Observer, the four parameters, and the hand-off to the depth map.
// The drawing and the readiness of the tiles live in layers/viewshed.js; this file only owns the Cockpit state.
import { DISTANCE_MAX, DISTANCE_MIN, HFOV_MAX, HFOV_MIN, OBSERVER_HEIGHT_MAX, OBSERVER_HEIGHT_MIN } from '../analysis/viewshed.js'
import { setTool, store, twin } from './store.js'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const params = v => ({ height: v.height, yaw: v.yaw, hfov: v.hfov, distance: v.distance })

// Connect renderer status to the panel once the scene manifest has installed the layer.
export function bindViewshedStatus (layer) {
  layer.onStatus = status => Object.assign(store.viewshed, status)
}

// The layer takes scene coordinates; the store keeps the map coordinates a click gives.
function push () {
  const v = store.viewshed
  if (!v.active || !v.observer) return
  twin.viewshed?.set({ x: v.observer.x, z: -v.observer.y }, params(v))
}

export function openViewshed () {
  const v = store.viewshed
  if (v.active) return
  v.active = true
  v.observer = null
  v.loading = false
  v.ready = false
  twin.viewshed?.clear()
}

export function closeViewshed () {
  const v = store.viewshed
  if (!v.active) return
  v.active = false
  v.observer = null
  v.loading = false
  v.ready = false
  twin.viewshed?.clear()
  // The tool is a mode of the map's pointer; closing it gives the pointer back to the view.
  if (store.tool === 'viewshed') setTool('inspect')
}

// A click on the ground puts the Observer there and starts the first depth map.
export function setViewshedObserver (x, y) {
  const v = store.viewshed
  if (!v.active) return
  v.observer = { x, y }
  push()
}

export function setViewshedParam (key, value) {
  const v = store.viewshed
  if (typeof value !== 'number' || !Number.isFinite(value)) return
  if (key === 'height') v.height = clamp(value, OBSERVER_HEIGHT_MIN, OBSERVER_HEIGHT_MAX)
  else if (key === 'yaw') v.yaw = ((value % 360) + 360) % 360
  else if (key === 'hfov') v.hfov = clamp(value, HFOV_MIN, HFOV_MAX)
  else if (key === 'distance') v.distance = clamp(value, DISTANCE_MIN, DISTANCE_MAX)
  else return
  push()
}

// The 建筑 item went off: the result and the drawing go, the Observer and the parameters stay. Back on, the same
// Observer renders again rather than asking for a new click.
export function buildingsChangedViewshed (on) {
  const v = store.viewshed
  if (!v.active) return
  if (!on) {
    twin.viewshed?.clear()
    v.loading = false
    v.ready = false
  } else {
    push()
  }
}
