import { reactive } from 'vue'
import { SwipeComparison, swipeRatio } from '../layers/swipe-comparison.js'
import { goToStreetCamera, store, twin } from './store.js'
import { ensureStreet } from './guided.js'
import { walkExhibitFloor } from './views.js'

export const showcase = reactive({ kind: null, pending: false, ready: false, comparison: 'street', ratio: .5, level: null, parts: {}, error: '' })
let session = null
let comparison
let prepared
let preview

export async function prepareStreet () {
  if (twin.nextStreet?.commercial) return twin.nextStreet
  if (preview && !preview.enabled) preview = prepared = null
  prepared ??= import('../layers/next-street-prototype.js')
    .then(({ loadStreetPreview }) => loadStreetPreview(twin.engine, { water: twin.water, trees: twin.trees, street: twin.street }))
    .then(layer => {
      preview = layer
      if (twin.streetCameras?.wallActive) twin.streetCameras.primeWall()
      return layer
    })
    .catch(error => { prepared = null; throw error })
  return prepared
}

export function bindShowcase (world) {
  comparison = new SwipeComparison(world)
  if (world.streetCameras) {
    let time = 0
    world.streetCameras.commercialReady = () => !!(world.nextStreet?.commercial || preview)
    world.streetCameras.commercialView = draw => {
      const layer = world.nextStreet
      const street = layer?.commercial ? layer : preview
      if (!street) return draw()
      const now = world.engine.simTime
      if (street === preview) street.update({ dt: Math.min(.2, now - time) })
      time = now
      return layer && street !== layer ? layer.withOriginal(() => street.withPreview(draw)) : street.withPreview(draw)
    }
  }
  world.onFrame(() => {
    const cameras = world.streetCameras
    if (cameras?.officeOpen && !preview && !prepared && !world.nextStreet?.commercial) void prepareStreet().catch(() => {})
    if (session?.kind === 'cameras' && !showcase.pending) showcase.ready = cameras.wallReady && !!(preview || world.nextStreet?.commercial)
  })
}

function begin (kind, tour = false) {
  if ((!store.ready && !tour) || store.mode !== 'city') return
  if (tour ? !store.tour.playing : store.tour.playing || store.tour.loading || twin.rig.mode === 'drive') return
  if (session?.kind === kind) return session
  closeShowcase()
  session = { kind, tour }
  Object.assign(showcase, { kind, pending: false, ready: false, error: '' })
  return session
}

export function closeShowcase ({ restoreCamera = true } = {}) {
  const run = session
  if (!run) return false
  session = null
  if (run.kind === 'cameras') twin.streetCameras.setWall('dialog', false)
  if (run.kind === 'comparison') comparison.close()
  if (run.kind === 'floors' && run.pose) {
    twin.floorExplorer.close()
    twin.interiors.group.visible = run.interiors
    if (twin.trees) twin.trees.group.visible = run.trees
    twin.engine.shadowDirty = true
  }
  if (run.pose && !run.tour) {
    twin.rig.stopFlight()
    if (restoreCamera) twin.rig.setView(run.pose.p, run.pose.q)
  }
  twin.rig.hold('showcase', false)
  Object.assign(showcase, { kind: null, pending: false, ready: false, error: '' })
  return true
}

export async function openCameraWall ({ tour = false } = {}) {
  if (!twin?.streetCameras) return false
  const run = begin('cameras', tour)
  if (!run) return false
  if (run.load) return run.load
  showcase.pending = true
  if (!tour) twin.rig.hold('showcase', true)
  run.load = prepareStreet().then(() => {
    if (session !== run) return false
    const cameras = twin.streetCameras
    cameras.setWall('dialog', true)
    showcase.pending = false
    showcase.ready = cameras.wallReady
    return true
  }).catch(() => {
    if (session === run) Object.assign(showcase, { pending: false, error: '监控场景载入失败。关闭后可重试。' })
    return false
  })
  return run.load
}

export async function visitCamera (id) {
  const run = session
  if (run?.kind !== 'cameras' || !twin.streetCameras.list.some(c => c.id === id)) return false
  if (id === 'SC-03') {
    try { await ensureStreet({ commercial: true }) } catch { return false }
  }
  if (session !== run) return false
  closeShowcase()
  await goToStreetCamera(id)
  return true
}

export function openComparison (mode = 'street', options = {}) {
  const run = begin('comparison', options.tour)
  if (!run) return Promise.resolve(false)
  if (!run.pose && !run.tour) {
    run.pose = twin.rig.pose()
    twin.rig.hold('showcase', true)
    setComparisonRatio(.5)
  }
  return setComparisonMode(mode, options)
}

export async function setComparisonMode (mode, { fly = true } = {}) {
  const run = session
  if (run?.kind !== 'comparison' || !['street', 'river'].includes(mode)) return false
  const ticket = run.request = Symbol(mode)
  showcase.pending = true
  showcase.error = ''
  try {
    const street = mode === 'street' ? await prepareStreet() : null
    if (session !== run || run.request !== ticket) return false
    // A split stays pinned to one view after this transition. The entry flight uses the ordinary renderer.
    twin.engine.setSwipe(null)
    comparison.setMode(mode, street)
    const pose = comparison.pose()
    if (fly && twin.autoRender) await twin.rig.flyTo(pose.p, pose.q, 1.25, { own: true, arc: mode === 'street' ? 82 : 155 })
    else if (!run.tour) twin.rig.setView(pose.p, pose.q)
    if (session !== run || run.request !== ticket) return false
    twin.engine.setSwipe(comparison)
    Object.assign(showcase, { comparison: mode, ready: true, pending: false })
    return true
  } catch {
    if (session === run && run.request === ticket) Object.assign(showcase, { pending: false, error: '对比场景载入失败。可切换视图或退出。' })
    return false
  }
}

export function setComparisonRatio (value) {
  if (!Number.isFinite(value) || !comparison) return
  comparison.ratio = showcase.ratio = swipeRatio(value)
}

export async function openFloorExplorer (level = null, { fly = true, tour = false } = {}) {
  const floor = twin?.floorExplorer
  if (!floor) return false
  const run = begin('floors', tour)
  if (!run) return false
  if (!run.pose) {
    run.pose = twin.rig.pose()
    run.interiors = twin.interiors.group.visible
    run.trees = twin.trees?.group.visible
    if (twin.trees) twin.trees.group.visible = false
    if (!tour) twin.rig.hold('showcase', true)
    twin.interiors.group.visible = false
    floor.open()
    Object.assign(showcase, { level: null, parts: { ...floor.state.parts }, ready: true })
  }
  if (level != null) selectFloor(level)
  const pose = floor.pose()
  if (fly && twin.autoRender) await twin.rig.flyTo(pose.p, pose.q, 1.35, { own: true, arc: 62 })
  else if (!tour) twin.rig.setView(pose.p, pose.q)
  return session === run
}

export function selectFloor (level) {
  if (session?.kind !== 'floors') return
  const { state } = twin.floorExplorer
  state.select(level)
  showcase.level = state.selected
  if (state.selected === 3) void prepareStreet().catch(() => {})
}

export function setFloorPart (key, visible) {
  if (session?.kind !== 'floors') return
  twin.floorExplorer.state.setPart(key, visible)
  showcase.parts = { ...twin.floorExplorer.state.parts }
}

export function restoreFloors () {
  if (session?.kind !== 'floors') return
  twin.floorExplorer.state.restore()
  showcase.level = null
  for (const key of Object.keys(showcase.parts)) setFloorPart(key, true)
}

export function stepIntoFloor (level = showcase.level) {
  if (session?.kind !== 'floors' || !twin.floorExplorer.floors.some(f => f.level === level && f.walk)) return false
  closeShowcase({ restoreCamera: false })
  return walkExhibitFloor(level)
}
