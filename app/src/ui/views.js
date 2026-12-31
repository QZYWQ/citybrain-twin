// Ways of holding the camera beyond the map: Walk Mode, Aerial Mode with the Tour Craft, and Building Inspect
// (CONTEXT.md). Each is a rig controller (ADR-0017); this file only switches between them and keeps the UI's state.
import { reactive } from 'vue'
import { EYE, WalkController } from '../engine/walk.js'
import { ChaseController } from '../engine/chase.js'
import { InspectController } from '../engine/inspect.js'
import { AerialFlight } from '../roam/aerial.js'
import { GUIDED_TOUR } from '../roam/guided.js'
import { MOVED, landing as landingFor, landingNotice } from '../roam/landing.js'
import { bumpSelection, enterUnderground, isCurrentSelection, leaveUnderground, pipeTagsNear, setDepthScale, store, twin } from './store.js'

let stopRoute

export function bindViewRouteStop (stop) {
  stopRoute = stop
}

export const view = reactive({
  mode: 'map',                   // map | walk | aerial | inspect
  third: true,                   // Walk Mode from behind the Protagonist (ADR-0030); ?view=first, or V, for first person
  aerial: { name: '', progress: 0, paused: false },
  xray: false,                   // Walk Mode's X-ray window
  inspect: null,                 // { id, auto }
  notice: '',                    // a line on screen when a mode couldn't go where it was asked, e.g. 步行 over the river
  lift: '',                      // a line on screen from a lift door the walker is at (ADR-0027)
})

let walk = null
let inspect = null
let flight = null
let unFlight = null
let beforeInspect = null          // { mode, pose } to go back to
let landing = 0                   // the newest Walk Mode landing; an older one still flying gives way to it

const rig = () => twin.rig

// With ?perf on, each mode change records how long its synchronous part took (stop-line 9).
const timed = (label, fn) => (...a) => twin.perf ? twin.perf.timed(label, () => fn(...a)) : fn(...a)

// ---- Walk Mode

// Where the view is looking on the ground, when nobody said where to land.
function lookPoint () {
  const r = rig()
  const t = r.target; const c = r.camera.position
  return { x: t.x, z: t.z, yaw: Math.atan2(t.z - c.z, t.x - c.x) }
}

// Shows a line on screen for a while; a newer one replaces it.
let noticeTimer = 0
function say (text) {
  clearTimeout(noticeTimer)
  view.notice = text || ''
  if (text) noticeTimer = setTimeout(() => { view.notice = '' }, 8000)
}

// Where 步行 goes when there's no ground near the view: the Guided Tour's walking start.
const WALK_START = GUIDED_TOUR.find(l => l.kind === 'walk').from

// Lands at (x, z) facing yaw, or where the view looks. Over the river or a bridge, or anywhere else nobody can stand, it
// lands on the nearest ground facing back at where was asked, and says so (roam/landing.js). Comes down in two moves so
// the camera doesn't cut through buildings on a long diagonal: to a spot above and behind, then down to the eye.
// first: first person for this walk whatever the visitor chose, for a view framed from the eye.
function needWalker (first = false) {
  const profile = twin.protagonist?.profile
  walk = walk || new WalkController(twin.ground, {
    blocked: (x, z) => twin.under.view.inCut(x, z, 0.4), space: twin.interiors?.space,
    exteriorRadius: profile?.exteriorRadius, standingRadius: profile?.standingRadius, groundedGait: !!profile?.locomotion,
  })
  walk.third = view.third && !first
}

function enterWalkNow ({ x, z, yaw, pitch = -0.06, fly = true, first = false } = {}) {
  if (!twin.ground) return Promise.resolve(false)
  const at = x == null ? lookPoint() : { x, z, yaw: yaw ?? lookPoint().yaw }
  // Inside a hall or lobby (ADR-0023), people stand where they're put, on its floor.
  const room = twin.interiors?.space?.at(at.x, at.z)
  const s = room ? { x: at.x, z: at.z, d: 0 } : landingFor(twin.ground, at.x, at.z, { river: twin.boats?.river, onBridge: (x, z) => twin.onBridge(x, z), fallback: WALK_START })
  if (!s) { say(landingNotice(s)); return Promise.resolve(false) }
  leaveAll()
  stopRoute?.()
  say(room ? '' : landingNotice(s))
  needWalker(first)
  watchLift()
  const y = (room ? room.floor : twin.ground.heightAt(s.x, s.z)) + EYE
  if (s.why === 'start') at.yaw = WALK_START.yaw
  else if (s.d > MOVED) at.yaw = Math.atan2(at.z - s.z, at.x - s.x)
  const fx = Math.cos(at.yaw); const fz = Math.sin(at.yaw)
  view.mode = 'walk'
  const token = ++landing
  if (!fly) { rig().setController(walk); walk.place(rig(), s.x, s.z, at.yaw, pitch); return Promise.resolve(true) }
  // The walker takes the camera only once it's down: handed over earlier, it would land wherever the camera was.
  walk.placed = false                     // nor is it where it last stood, if something interrupts the landing
  const cp = Math.cos(pitch) * 10
  const still = () => token === landing && view.mode === 'walk'
  const end = walk.third ? walk.poseAt(s.x, s.z, at.yaw, pitch, y - EYE) : { p: [s.x, y, s.z], q: [s.x + fx * cp, y + Math.sin(pitch) * 10, s.z + fz * cp] }
  return rig().flyTo([s.x - fx * 60, y + 55, s.z - fz * 60], [s.x, y, s.z], 1.6, { own: true })
    .then(() => still() && rig().flyTo(end.p, end.q, 1.4, { own: true }))
    .then(() => {
      if (!still()) return false
      rig().setController(walk)
      if (walk.third) walk.place(rig(), s.x, s.z, at.yaw, pitch)
      return true
    })
}

// Back up above where the walk ended, looking down at it.
function leaveWalkNow ({ fly = true } = {}) {
  if (view.mode !== 'walk') return Promise.resolve()
  walkXrayNow(false)
  say('')                         // where the landing went no longer matters
  view.mode = 'map'
  const c = rig().visitor()
  const yaw = walk.yaw
  rig().setController(null)
  if (!fly) return Promise.resolve()
  return rig().flyTo([c.x - Math.cos(yaw) * 110, c.y + 85, c.z - Math.sin(yaw) * 110], [c.x, c.y - EYE, c.z], 1.8)
}

export const walker = () => walk

// V: first person, or from behind the Protagonist. Only while the walker has the camera.
export function toggleWalkView () {
  if (view.mode !== 'walk' || rig().controller !== 'walk' || !rig().userControl) return
  view.third = !walk.third
  walk.setThird(view.third, rig())
}

// What a lift door the walker is at says (Lift.hint): it opens for someone who stops, so a walker still walking at it is
// told to let go of the key; once it's open, to step in. It says nothing about when the door opens; the lift decides that.
const LIFT_SAYS = { release: '松开行走键后开门', enter: '进入电梯' }
let unLift = null
function watchLift () {
  if (unLift) return
  unLift = twin.onFrame(() => {
    // Only once the walker has the camera: on the way down to a landing, the walker is still where it was last time.
    const h = view.mode === 'walk' && walk && twin.rig.controller === 'walk' ? twin.interiors?.space?.liftHint(walk) : null
    const text = LIFT_SAYS[h] ?? ''
    if (view.lift !== text) view.lift = text
  })
}

// The hall or lobby a building has, if any.
export const interiorOf = id => twin.interiors?.space?.list.find(it => it.def.building === id) ?? null

// Into a building's hall or lobby: down to the street in front of its door, then in through it, walking from there.
function enterInteriorNow (id, { fly = true } = {}) {
  const it = interiorOf(id)
  if (!it) return Promise.resolve(false)
  const e = it.entrance()
  if (!fly) return enterWalkNow({ x: e.x, z: e.z, yaw: e.yaw, fly: false })
  leaveAll()
  stopRoute?.()
  needWalker()
  walk.placed = false
  watchLift()
  view.mode = 'walk'
  const token = ++landing
  const still = () => token === landing && view.mode === 'walk'
  const [ox, oz] = it.toWorld(-16, 0)
  const y = it.floor + EYE
  const ahead = (px, pz) => [px + it.ux * 10, y, pz + it.uz * 10]
  const end = walk.third ? walk.poseAt(e.x, e.z, e.yaw, -0.04, it.floor) : { p: [e.x, y, e.z], q: ahead(e.x, e.z) }
  return rig().flyTo([ox, y + 6, oz], [e.x, y, e.z], 1.8, { own: true })
    .then(() => still() && rig().flyTo(end.p, end.q, 1.6, { own: true }))
    .then(() => {
      if (!still()) return false
      rig().setController(walk)
      walk.place(rig(), e.x, e.z, e.yaw, -0.04)
      return true
    })
}

// Direct access uses the same walker, floor and collision checks as the lift exit.
export function exhibitFloorStation (level) {
  const hall = twin.interiors?.space.get('zhongwen')
  if (!hall) return null
  if (level === 1) {
    const [x, z] = hall.toWorld(1.15, 1.45)
    return { x, z, floor: hall.floor, yaw: Math.atan2(hall.uz, hall.ux) + .125, pitch: .065, hall }
  }
  const floor = twin.interiors.space.floors.find(f => f.hall === hall && f.level === level)
  if (!floor) return null
  const { core } = floor.layout
  const site = [[core.u1 + 1.15, 2.75], [core.u1 + 1.4, 1.8], [core.u1 + 2.1, -1.8]]
    .find(([u, v]) => floor.allows(u, v, .4))
  if (!site) return null
  const [x, z] = floor.toWorld(...site)
  const monitor = floor.layout.boxes.find(b => b.what === 'monitor')
  const [ax, az] = floor.toWorld(monitor.u, monitor.v)
  return { x, z, floor: floor.floor, yaw: Math.atan2(az - z, ax - x), pitch: .015, hall }
}

export function walkExhibitFloor (level, { first = true } = {}) {
  const site = exhibitFloorStation(level)
  if (!site) return false
  const { x, z, yaw, pitch } = site
  if (level === 1) return enterWalkNow({ x, z, yaw, pitch, fly: false, first })
  leaveAll()
  stopRoute?.()
  needWalker(first)
  watchLift()
  say('')
  view.mode = 'walk'
  ++landing
  rig().setController(walk)
  walk.place(rig(), x, z, yaw, pitch, level)
  return true
}

// Walk Mode's X-ray window: a 40 m lens that follows the walker, with tags on the Pipes within 25 m. The lens is the
// same X-ray view as from the air (BelowView), so its rules, its Depth Stretch and its 合成 label all still hold.
let unXray = null
let depthBefore = null
let xrayRestore = null            // the lens to put back when the window closes, if the view was underground already
let tagQuery = 0
function walkXrayNow (on = !view.xray) {
  if (on && view.mode !== 'walk') return
  if (!on && !view.xray) return
  view.xray = on
  unXray?.(); unXray = null
  if (!on) {
    store.labels = store.labels.filter(l => l.kind !== 'pit')
    if (depthBefore != null) { setDepthScale(depthBefore); depthBefore = null }
    // Back to the lens there was before, if the view was already underground; otherwise back to the surface.
    if (xrayRestore) twin.under.view.enter(xrayRestore.x, xrayRestore.z, xrayRestore.r, 1.2)
    else if (store.mode === 'underground') leaveUnderground()
    xrayRestore = null
    return
  }
  // Already underground: keep what's open (an Excavation stays, and the lens waits for it to be filled, ADR-0009).
  if (store.mode === 'underground') {
    const e = twin.under.view.entered
    xrayRestore = e ? { ...e } : null
    twin.under.view.enter(walk.x, walk.z, 40, 1.2, { floor: true })
  } else {
    xrayRestore = null
    enterUnderground({ x: walk.x, z: walk.z, r: 40, fly: false, floor: true })
  }
  // Seen from eye height, twice true depth separates the layers without sinking them out of the window.
  depthBefore = store.depthScale
  setDepthScale(2)
  let last = null
  unXray = twin.onFrame(() => {
    if (store.mode !== 'underground') { walkXrayNow(false); return }        // left from the top bar
    twin.under.view.follow(walk.x, walk.z)
    // Tags go where the walker is looking: on each Pipe in the window, the point nearest a spot 15 m ahead, and never
    // one behind the walker, where it couldn't be seen.
    const fx = Math.cos(walk.yaw); const fz = Math.sin(walk.yaw)
    const ax = walk.x + fx * 15; const az = walk.z + fz * 15
    if (last && Math.hypot(ax - last.x, az - last.z) < 5) return
    last = { x: ax, z: az }
    const q = ++tagQuery
    pipeTagsNear(ax, az, 30, { from: { x: walk.x, z: walk.z, fx, fz } }).then(tags => {
      // Only the newest answer counts: an older one arriving late would put back tags from somewhere else.
      if (view.xray && q === tagQuery) store.labels = store.labels.filter(l => l.kind !== 'pit').concat(tags)
    })
  })
}

// ---- Aerial Mode

// The craft follows an Aerial Route; the camera rides behind it. Starts paused until the camera has reached it.
function enterAerialNow (key = 'river', { fly = true } = {}) {
  leaveAll()
  stopRoute?.()
  flight = new AerialFlight(key)
  const craft = twin.craft
  craft.show(true)
  craft.setPose(flight.pose)
  const chase = new ChaseController(twin.ground, () => flight.pose)
  view.mode = 'aerial'
  Object.assign(view.aerial, { name: flight.def.name, progress: 0, paused: false })
  flight.paused = true
  unFlight = twin.onFrame((dt) => {
    if (rig().mode === 'drive') return
    flight.step(dt)
    craft.setPose(flight.pose)
    view.aerial.progress = flight.progress
  })
  const st = chase.station(flight.pose).clone()
  const at = [flight.pose.x, flight.pose.y, flight.pose.z]
  const go = fly ? rig().flyAcross(st.toArray(), at, { own: true }) : Promise.resolve(rig().setView(st.toArray(), at))
  rig().setController(chase)            // takes the camera when the flight to it ends
  return go.then(() => { if (flight && view.mode === 'aerial') flight.paused = view.aerial.paused })
}

export function pauseAerial (on = !view.aerial.paused) {
  if (!flight) return
  view.aerial.paused = on
  flight.paused = on
}

function leaveAerialNow () {
  if (view.mode !== 'aerial') return
  view.mode = 'map'
  unFlight?.(); unFlight = null
  flight = null
  twin.craft.show(false)
  rig().setController(null)
}

export const aerialFlight = () => flight

// ---- Building Inspect

// The building stays in focus: outlined, its card open, and the camera orbiting it. The camera moves at once; the
// card fills in when its attributes arrive.
async function inspectBuildingNow (id, { fly = true } = {}) {
  const b = twin.ground?.building(id)
  if (!b) return false
  // Inspecting one building after another keeps the way back to where the first began.
  const from = view.mode === 'inspect' ? beforeInspect : view.mode === 'walk' ? { mode: 'walk', pose: rig().pose() } : { mode: 'map' }
  leaveAll({ keepSelection: true })
  beforeInspect = from
  inspect = new InspectController(twin.ground, b)
  view.mode = 'inspect'
  view.inspect = { id, auto: false }
  twin.applySelection({})
  twin.setFocus(id)
  store.selection = { kind: 'buildings', ids: [id], label: id >= 0 ? `建筑 ${id}` : '广州塔', source: 'inspect', stats: null }
  const selection = bumpSelection()
  const controller = inspect
  const p = inspect.opening(rig().camera.position)
  const arrive = fly ? rig().flyTo(p.toArray(), inspect.focus.toArray(), 2, { own: true }) : rig().setView(p.toArray(), inspect.focus.toArray())
  rig().setController(inspect)          // takes the camera when the flight to it ends
  const card = id >= 0 ? await fetch(`/api/buildings/${id}`).then(r => r.json()) : null
  if (inspect !== controller || !isCurrentSelection(selection)) return false
  store.card = card ? { type: 'building', ...card } : null
  if (card?.name) store.selection = { ...store.selection, label: card.name }
  await arrive
  return true
}

export function autoOrbit (on = !view.inspect?.auto) {
  if (!inspect) return
  inspect.auto = on
  view.inspect.auto = on
}

// Back to whatever was before: the walk where it stood, or the map where the camera is now.
function leaveInspectNow () {
  if (view.mode !== 'inspect') return Promise.resolve()
  const back = beforeInspect
  dropInspect(false)
  view.mode = 'map'
  if (back?.mode === 'walk') {
    view.mode = 'walk'
    const go = rig().flyTo(back.pose.p, back.pose.q, 1.6, { own: true })
    rig().setController(walk)
    return go
  }
  rig().setController(null)
  return Promise.resolve()
}

export const inspector = () => inspect

function dropInspect (keepSelection) {
  inspect = null; beforeInspect = null; view.inspect = null
  twin.setFocus(null)
  if (!keepSelection) { store.card = null; store.selection = null }
}

// ---- any of them

// Leaves whatever mode is on, without flying anywhere.
export function leaveAll ({ keepSelection = false } = {}) {
  say('')                         // a notice is about the mode that raised it
  walkXrayNow(false)
  if (view.mode === 'aerial') leaveAerial()
  if (view.mode === 'inspect') dropInspect(keepSelection)
  view.mode = 'map'
  rig().setController(null)
}

// The rig let go of a controller because the camera was sent somewhere else: a cut opened from a card, a Route, the
// Tour. The mode ends where it is. Nothing flies, and whatever is open below ground stays open.
export function dropped () {
  say('')
  if (view.xray) {
    unXray?.(); unXray = null
    view.xray = false
    xrayRestore = null
    store.labels = store.labels.filter(l => l.kind !== 'pit')
    if (depthBefore != null) { setDepthScale(depthBefore); depthBefore = null }
    const e = twin.under.view.entered
    if (e) twin.under.view.enter(e.x, e.z, e.r, 0.6)              // the same lens, no longer floor-only
  }
  if (flight) { unFlight?.(); unFlight = null; flight = null; twin.craft.show(false) }
  if (view.mode === 'inspect') dropInspect(true)
  view.mode = 'map'
}

// Esc: one step back.
export function back () {
  if (view.mode === 'inspect') { leaveInspect(); return true }
  if (view.mode === 'walk') { leaveWalk(); return true }
  if (view.mode === 'aerial') { leaveAerial(); return true }
  return false
}

export const enterWalk = timed('进入步行', enterWalkNow)
export const leaveWalk = timed('退出步行', leaveWalkNow)
export const enterAerial = timed('进入空中', enterAerialNow)
export const leaveAerial = timed('退出空中', leaveAerialNow)
export const inspectBuilding = timed('进入建筑查看', inspectBuildingNow)
export const leaveInspect = timed('退出建筑查看', leaveInspectNow)
export const walkXray = timed('步行透视', walkXrayNow)
export const enterInterior = timed('进入室内', enterInteriorNow)
