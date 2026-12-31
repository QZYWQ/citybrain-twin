// A Roam: Bookmarks, and a Route the person builds and flies themselves. What they make stays in this browser.
import { reactive, watch } from 'vue'
import { buildRoute, parseRouteFile, routeFile, RouteRunner } from '../roam/route.js'
import { clearExcavation, enterUnderground, leaveUnderground, store, twin } from './store.js'

let leaveNavigation

export function bindRoamNavigation (leave) {
  leaveNavigation = leave
}

const KEY = 'citybrain-twin.roam.v1'
const MAX_BOOKMARKS = 24
const THUMB = [192, 108]

// Starting points, chosen by eye. Thumbnails ship with the app (scripts/thumbs.mjs).
export const PRESET_BOOKMARKS = [
  { id: 'p-skyline', name: '珠江新城天际线', p: [560, 28, 22], q: [430, 90, -1000], hour: 16.33 },
  { id: 'p-tower', name: '广州塔', p: [1040, 250, 860], q: [423, 240, 219], hour: 17.1 },
  { id: 'p-overview', name: '两岸全景', p: [1900, 620, 1950], q: [430, 100, -850], hour: 16.33 },
  { id: 'p-night', name: '珠江夜景', p: [-240, 120, 200], q: [395, 90, -950], hour: 20 },
  { id: 'p-campus', name: '中山大学南校园', p: [-2820, 470, 2050], q: [-2248, 0, 1290], hour: 10.5 },
  { id: 'p-pipes', name: '校园地下管网', p: [-2820, 520, 2130], q: [-2248, 0, 1290], hour: 16.33, mode: 'underground' },
]

export const PRESET_ROUTE = [
  { p: [1900, 620, 1950], q: [430, 100, -850], dwell: 0, name: '两岸全景' },
  { p: [900, 120, 40], q: [440, 170, -900], dwell: 0, name: '下降到江面' },
  { p: [300, 34, 22], q: [410, 90, -1000], dwell: 2, name: '天际线倒影' },
  { p: [-300, 150, 420], q: [423, 200, 219], dwell: 0, name: '绕过广州塔' },
  { p: [-1450, 520, 1250], q: [-2248, 0, 1290], dwell: 0, name: '飞向校园' },
  { p: [-2820, 300, 2050], q: [-2248, 0, 1290], dwell: 1, name: '校园全貌' },
]

export const roam = reactive({
  open: false,
  tab: 'bookmarks',                 // bookmarks | route
  bookmarks: [],                    // the person's own; presets are kept apart so they can't be lost
  waypoints: PRESET_ROUTE.map(w => ({ ...w })),
  speed: 80,
  loop: false,
  state: 'idle',                    // idle | flying | paused
  progress: 0,
  message: '',
})

export const allBookmarks = () => [...PRESET_BOOKMARKS, ...roam.bookmarks]

// ---- Keeping it. localStorage can be missing or full; the app still works, it just won't remember.

export function restore () {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (saved) {
      if (Array.isArray(saved.bookmarks)) roam.bookmarks = saved.bookmarks.slice(0, MAX_BOOKMARKS)
      if (Array.isArray(saved.waypoints) && saved.waypoints.length) roam.waypoints = saved.waypoints
      if (typeof saved.speed === 'number') roam.speed = saved.speed
      roam.loop = !!saved.loop
    }
  } catch { /* nothing kept, so start from the presets */ }
  watch(() => [roam.bookmarks, roam.waypoints, roam.speed, roam.loop], save, { deep: true })
  syncMotionSpeed()
}

function save () {
  try {
    localStorage.setItem(KEY, JSON.stringify({ bookmarks: roam.bookmarks, waypoints: roam.waypoints, speed: roam.speed, loop: roam.loop }))
  } catch {
    say('浏览器存储不可用，刷新后不会保留')
  }
}

function say (text) {
  roam.message = text
  clearTimeout(say.t)
  say.t = setTimeout(() => { roam.message = '' }, 3200)
}

// ---- Bookmarks

function thumbnail () {
  const c = document.createElement('canvas')
  c.width = THUMB[0]; c.height = THUMB[1]
  // Drawn in the same task as the render, while the drawing buffer is still valid.
  twin.engine.renderFrame(0)
  const src = twin.canvas
  const scale = Math.max(c.width / src.width, c.height / src.height)
  const w = src.width * scale; const h = src.height * scale
  c.getContext('2d').drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h)
  return c.toDataURL('image/jpeg', 0.62)
}

export function addBookmark (name) {
  if (roam.bookmarks.length >= MAX_BOOKMARKS) { say(`书签最多 ${MAX_BOOKMARKS} 个`); return null }
  const { p, q } = twin.rig.pose()
  const mine = {
    id: `b-${Date.now().toString(36)}-${roam.bookmarks.length}`,
    name: name?.trim() || `视角 ${roam.bookmarks.length + 1}`,
    p, q, hour: store.hour, weather: store.weather, mode: store.mode, thumb: thumbnail(),
  }
  roam.bookmarks.push(mine)
  return mine
}

export function removeBookmark (id) {
  roam.bookmarks = roam.bookmarks.filter(b => b.id !== id)
}

export function renameBookmark (id, name) {
  const b = roam.bookmarks.find(x => x.id === id)
  if (b && name.trim()) b.name = name.trim().slice(0, 24)
}

export function goToBookmark (b) {
  stopRoute()
  leaveNavigation?.() // a Bookmark returns to the map and ends a Guided Tour
  if (b.hour != null) {
    store.hour = b.hour
    twin.setHour(b.hour)
  }
  if (b.weather && b.weather !== store.weather) {
    store.weather = b.weather
    twin.setWeather(b.weather)
  }
  if (store.mode === 'underground' && b.mode !== 'underground') {
    clearExcavation()
    leaveUnderground()
  } else if (b.mode === 'underground' && store.mode !== 'underground') {
    enterUnderground({ fly: false })
  }
  return twin.rig.flyAcross(b.p, b.q)
}

// ---- The Route

export function addWaypoint () {
  const { p, q } = twin.rig.pose()
  roam.waypoints.push({ p, q, dwell: 0, name: '' })
  drawRoute()
}

export function removeWaypoint (i) {
  roam.waypoints.splice(i, 1)
  drawRoute()
}

export function moveWaypoint (i, by) {
  const j = i + by
  if (j < 0 || j >= roam.waypoints.length) return
  const [w] = roam.waypoints.splice(i, 1)
  roam.waypoints.splice(j, 0, w)
  drawRoute()
}

export function clearRoute () {
  stopRoute()
  roam.waypoints = []
  drawRoute()
}

export function resetRoute () {
  stopRoute()
  roam.waypoints = PRESET_ROUTE.map(w => ({ ...w }))
  drawRoute()
}

export function goToWaypoint (i) {
  stopRoute()
  const w = roam.waypoints[i]
  if (w) twin.rig.flyAcross(w.p, w.q)
}

let runner = null
let release = null
let flightToken = 0

export function playRoute () {
  if (roam.state === 'paused' && runner) return resumeRoute()
  if (roam.waypoints.length < 2) { say('至少需要两个航点'); return }
  stopRoute()
  leaveNavigation?.()
  const route = buildRoute(roam.waypoints, { loop: roam.loop })
  runner = new RouteRunner(route, { speed: roam.speed })
  roam.state = 'flying'
  roam.progress = 0
  drawRoute()
  // Fly to the start first, however far away the person has wandered.
  const token = ++flightToken
  const start = route.sample(0)
  twin.rig.flyAcross(start.p, start.q).then(() => { if (token === flightToken && roam.state === 'flying') engage() })
}

function engage () {
  release = twin.rig.drive((dt) => {
    runner.speed = roam.speed
    const pose = runner.step(dt)
    roam.progress = runner.progress
    if (runner.done) { stopRoute(); return null }
    return pose
  })
}

export function pauseRoute () {
  if (roam.state !== 'flying') return
  roam.state = 'paused'
  flightToken++
  twin.rig.stopFlight()        // it may still be flying to the start, or back to where it left off
  release?.()
  release = null
}

function resumeRoute () {
  leaveNavigation?.()
  roam.state = 'flying'
  const token = ++flightToken
  // The person may have looked around while paused. Come back to the Route before going on.
  const pose = runner.route.sample(runner.s)
  twin.rig.flyAcross(pose.p, pose.q).then(() => { if (token === flightToken && roam.state === 'flying') engage() })
}

export function stopRoute () {
  flightToken++
  if (roam.state !== 'idle') twin.rig.stopFlight()
  release?.()
  release = null
  runner = null
  roam.state = 'idle'
  roam.progress = 0
  drawRoute()
}

export function setSpeed (v) {
  roam.speed = v
  syncMotionSpeed()
}

function syncMotionSpeed () {
  keys.speed = roam.speed
  twin?.rig?.setMotion(keys)
}

// ---- Flying with the keyboard

const keys = { forward: 0, right: 0, up: 0, fast: false, speed: 80 }
const HELD = new Set()
const AXES = { w: ['forward', 1], s: ['forward', -1], d: ['right', 1], a: ['right', -1], e: ['up', 1], q: ['up', -1], arrowup: ['forward', 1], arrowdown: ['forward', -1], arrowright: ['right', 1], arrowleft: ['right', -1] }

export function onFlightKey (e, down) {
  const k = e.key.toLowerCase()
  keys.fast = e.shiftKey
  if (!AXES[k]) return false
  if (down) HELD.add(k)
  else HELD.delete(k)
  keys.forward = keys.right = keys.up = 0
  for (const h of HELD) keys[AXES[h][0]] += AXES[h][1]
  twin.rig.setMotion(keys)
  return true
}

export function releaseFlightKeys () {
  HELD.clear()
  keys.forward = keys.right = keys.up = 0
  twin?.rig?.setMotion(keys)
}

// ---- Files

export function exportRoute () {
  const blob = new Blob([routeFile({ waypoints: roam.waypoints, speed: roam.speed, loop: roam.loop })], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'citybrain-route.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export function importRoute (text) {
  try {
    const r = parseRouteFile(text)
    stopRoute()
    roam.waypoints = r.waypoints
    if (r.speed) setSpeed(r.speed)
    roam.loop = r.loop
    drawRoute()
    say(`已导入 ${r.waypoints.length} 个航点`)
    return true
  } catch (err) {
    say(`导入失败：${err.message}`)
    return false
  }
}

// ---- Showing the Route in the scene while it's being edited

export function drawRoute () {
  const showing = roam.open && roam.tab === 'route' && roam.state !== 'flying' && roam.waypoints.length > 0
  twin.routeLine?.show(showing ? roam.waypoints : [], roam.loop)
  store.labels = store.labels.filter(l => l.kind !== 'wp').concat(showing
    ? roam.waypoints.map((w, i) => ({ kind: 'wp', x: w.p[0], y: w.p[1], z: w.p[2], text: `${i + 1}`, sub: w.name || '' }))
    : [])
}
