// The Guided Tour in the real twin: the world its runner (roam/guided.js) asks, plus what the panel shows.
// Every leg acts through the same calls the visitor's own buttons use (views.js, store.js). Nothing is staged.
import { reactive } from 'vue'
import { markVisualFacades } from '../materials/building.js'
import { refOf } from '../roam/building-refs.js'
import { GUIDED_TOUR, GuidedRunner } from '../roam/guided.js'
import { clearExcavation, enterUnderground, excavateAt, leaveUnderground, showAllThemes, store, twin } from './store.js'
import { stopRoute } from './roam.js'
import { aerialFlight, enterAerial, enterWalk, inspectBuilding, leaveAll, leaveAerial, leaveInspect, leaveWalk, pauseAerial, view, walker } from './views.js'

export const guided = reactive({
  active: false,               // running or paused: the tour is on and the panel is its sign
  paused: false,
  index: 0,
  titles: GUIDED_TOUR.map(l => l.title),
  title: '',
  prompt: '',
  confirm: false,
  finished: false,
})

let runner = null
let unFrame = null
let ready = false               // the current leg has finished moving the camera into place
let goal = null                 // the leg's goal, while its beacon is up: hidden while paused, back on resume
let enterLoadedStreet = null    // the street is loaded, but its paused leg has not started the landing
let releasePausedLeg = null

function releaseLeg () {
  const release = releasePausedLeg
  releasePausedLeg = null
  release?.()
}

// Pausing has to stop three things at once, or the panel lies: the leg's clock (the runner), whatever the leg is driving
// (a flight over the river, a walker, the Inspect orbit: all of them are rig controllers, and a hold stops the rig from
// updating any of them), and the beacon that asks the visitor to walk on. The aerial leg's pose comes from a frame
// callback that views.js keeps, not from the runner, so pauseAerial is the other half of it.
const FREEZE = 'guided-pause'

function freeze (on) {
  twin.rig?.hold(FREEZE, on)
  // A flight already under way (the Tour flies to the craft, then down to the street) is the one motion a hold does not
  // stop, so the rig itself is paused: it keeps the flight where it is rather than creeping on, and carries it on after.
  twin.rig?.setPaused?.(on)
  pauseAerial(on)
  twin.signs?.goal(on ? null : goal)
}

const world = {
  begin (leg) {
    ready = false
    goal = null
    // The leg definitions are shared by tours. A late response belongs to this runner and this leg only.
    const tour = runner
    const isCurrent = () => runner === tour && tour.leg === leg
    const whenRunning = async action => {
      while (isCurrent() && !tour.running) {
        await new Promise(resolve => { releasePausedLeg = resolve })
      }
      if (isCurrent()) return action()
    }
    const enter = () => {
      if (!isCurrent()) return
      Promise.resolve(BEGIN[leg.kind](leg, whenRunning)).then(
        () => { if (isCurrent()) ready = true },
        error => { if (isCurrent()) console.warn('Guided leg could not start', leg.id, error) },
      )
    }
    if (leg.kind !== 'street') { enter(); return }

    const streetSettled = () => {
      if (!isCurrent()) return
      if (tour.running) enter()
      else enterLoadedStreet = enter
    }
    // The walk is still usable if its optional street layer fails to load.
    void ensureStreet().then(streetSettled, streetSettled)
  },
  done (leg) {
    if (!ready) return false
    return DONE[leg.kind]?.(leg) ?? false
  },
  end (leg, how) {
    enterLoadedStreet = null
    releaseLeg()
    END[leg.kind]?.(leg, how)
  },
}

const streetPending = new WeakMap()
const streetFrame = new WeakMap()

// The boot flag already has a manifest update. A street installed after boot has exactly one frame listener.
export async function ensureStreet ({ commercial } = {}) {
  const world = twin
  const current = world.nextStreet
  if (current?.enabled && (!commercial || current.commercial)) return current
  const inFlight = streetPending.get(world)
  if (inFlight) {
    const layer = await inFlight
    return !commercial || layer.commercial ? layer : ensureStreet({ commercial })
  }
  const pending = (async () => {
    const { loadNextStreetPrototype, visualFacadeRefs } = await import('../layers/next-street-prototype.js')
    streetFrame.get(world)?.()
    current?.dispose?.()
    world.nextStreet = null
    const layer = await loadNextStreetPrototype(world.engine, { water: world.water, trees: world.trees, street: world.street }, { commercial })
    world.nextStreet = layer
    if (layer.commercial) {
      store.syntheticStreet = true
      markVisualFacades(visualFacadeRefs.map(([ref, use]) => [refOf(ref), use]))
    }
    streetFrame.set(world, world.onFrame(dt => layer.update?.({ dt })))
    return layer
  })().finally(() => streetPending.delete(world))
  streetPending.set(world, pending)
  return pending
}

function beginWalk (leg) {
  goal = { x: leg.goal.x, y: twin.ground.heightAt(leg.goal.x, leg.goal.z), z: leg.goal.z, r: leg.goal.r }
  twin.signs.goal(goal)
  return enterWalk({ x: leg.from.x, z: leg.from.z, yaw: leg.from.yaw })
}

const BEGIN = {
  aerial: leg => {
    void ensureStreet().catch(() => {})
    return enterAerial(leg.route)
  },
  street: beginWalk,
  walk: leg => beginWalk(leg),
  inspect: leg => inspectBuilding(leg.building),
  below: async (leg, whenRunning) => {
    if (view.mode === 'inspect') leaveInspect()
    const landed = await enterWalk({ ...leg.stand, first: true }) // framed from the eye, between the guard rail's posts
    if (!landed) return
    await whenRunning(() => {
      const { x, y, hx, hz, angle } = leg.cut
      enterUnderground({ x, z: -y, r: 40, fly: false })
      return excavateAt(x, y, { hx, hz, angle, fly: false, commitWhen: whenRunning })
    })
  },
  rise: () => leaveWalk(),
}

function reached (leg) {
  const w = walker()
  return view.mode === 'walk' && !!w && Math.hypot(w.x - leg.goal.x, w.z - leg.goal.z) < leg.goal.r
}

const DONE = {
  aerial: () => !!aerialFlight()?.done,
  street: reached,
  walk: reached,
  rise: () => twin.rig.mode === 'free',
}

function endWalk (leg, how) {
  twin.signs.goal(null)
  // Skipped: put the visitor where the leg would have left them, so the next leg starts where it expects.
  if (how === 'skip' && view.mode === 'walk') walker().place(twin.rig, leg.goal.x, leg.goal.z, leg.goal.yaw ?? leg.from.yaw)
}

const END = {
  aerial: () => leaveAerial(),
  street: endWalk,
  walk: endWalk,
  inspect: (leg, how) => { if (how === 'stop') leaveInspect() },
  below: () => {
    clearExcavation()
    if (store.mode === 'underground') leaveUnderground()
  },
}

function sync (r) {
  const leg = r.leg
  guided.paused = r.state === 'paused'
  guided.active = r.state === 'running' || r.state === 'paused'
  guided.finished = r.state === 'finished'
  guided.index = Math.max(0, r.index)
  guided.title = leg?.title ?? ''
  guided.prompt = leg?.prompt ?? ''
  guided.confirm = !!leg?.confirm
  if (r.state !== 'running' && r.state !== 'paused') { unFrame?.(); unFrame = null }
  if (r.state === 'finished') showAllThemes()
}

export function startGuided () {
  stopGuided()
  stopRoute()
  leaveAll()
  if (store.mode === 'underground') leaveUnderground()
  // The tour shows the whole twin, whatever the visitor had switched off, and leaves it so (stopGuided, sync). A Roam of the
  // visitor's own keeps what they chose.
  showAllThemes()
  goal = null
  freeze(false)
  runner = new GuidedRunner(GUIDED_TOUR, world, { onChange: sync })
  unFrame = twin.onFrame(dt => runner?.step(dt))
  runner.start()
}

export function stopGuided () {
  if (!runner) return
  const r = runner
  const running = r.state === 'running' || r.state === 'paused'
  runner = null
  freeze(false)
  goal = null
  r.stop()
  sync(r)
  guided.finished = false
  twin.signs.goal(null)
  if (view.mode !== 'map') leaveAll()
  clearExcavation()
  if (store.mode === 'underground') leaveUnderground()
  // A tour that ran to its end showed every Theme then (sync); what the visitor switched since is theirs.
  if (running) showAllThemes()
}

export const confirmLeg = () => runner?.confirm()
// Skip is an exit, so it is allowed while paused — but it also starts the next leg, whose camera setup is motion of its
// own, so the freeze goes with it. Left on, the tour would say "running" while the rig stayed held: the clock ran, the
// camera did not move, and the only way forward was a 暂停 then 继续导览 that then flew the leg's entry in one burst.
export function skipLeg () {
  if (runner?.state !== 'paused') { runner?.skip(); return }
  freeze(false)
  runner.skip()
}
export const guidedRunner = () => runner

// 暂停 and 继续导览: the visitor stops the tour and starts it again where it stood. Not the same 继续 as a confirm leg's,
// which says "I have looked at this one"; that one stays on the panel beside these.
export function pauseGuided () {
  if (!runner?.pause()) return
  freeze(true)
}

export function resumeGuided () {
  if (runner?.state !== 'paused') return
  freeze(false)
  runner.resume()
  releaseLeg()
  // A landing that never started may now enter. Motion already in progress continues from its paused pose.
  const enterStreet = enterLoadedStreet
  enterLoadedStreet = null
  enterStreet?.()
}
