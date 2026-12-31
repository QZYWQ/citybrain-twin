<script>
export function escapeOne (state) {
  if (state.moreOpen) return { action: 'close-more' }
  if (state.tour) return { action: 'stop-tour' }
  if (state.story) return { action: 'stop-story' }
  if (state.roam) return { action: 'stop-route' }
  if (state.guided) return { action: 'stop-guided' }
  if (state.height) return { action: 'close-height' }
  if (state.viewshed) return { action: 'close-viewshed' }
  if (state.selection) return { action: 'clear-selection' }
  if (state.away) return { action: 'back' }
  if (state.tool && state.tool !== 'inspect') return { action: 'tool-inspect' }
  if (state.panels) return { action: 'close-panels' }
  return { action: null }
}

export function focusRestore ({ opener, openerVisible, more, moreVisible, query, queryVisible }) {
  if (opener && openerVisible) return opener
  if (more && moreVisible) return more
  if (query && queryVisible) return query
  return null
}

// A scene click is the 查询 tool. A chart row is that row. A box selection keeps the tool button already noted.
export function openerAfterPick ({ source, query, entry, current }) {
  if (source === 'click') return query || current
  if (source === 'chart') return entry || query || current
  return current
}

export function trapTab (event, items) {
  if (event.key !== 'Tab' || !items.length) return false
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && event.active === first) {
    event.preventDefault()
    last.focus()
    return true
  }
  if (!event.shiftKey && event.active === last) {
    event.preventDefault()
    first.focus()
    return true
  }
  return false
}

export function escapeRoam (roam, { stopRoute }) {
  if (roam.state !== 'idle') stopRoute()
  roam.open = false
}

export function narrowTask (width, opened) {
  if (!(width <= 1100)) return null
  if (opened === 'card') return 'focus-card'
  if (opened === 'analysis') return 'focus-analysis'
  if (opened === 'story') return 'focus-story'
  if (opened === 'guided') return 'focus-guided'
  if (opened === 'section') return 'focus-section'
  if (opened === 'dock') return 'focus-dock'
  return null
}

export function narrowOpening (width, kind, surfaces) {
  const dock = !!surfaces.dock
  const analysis = !!surfaces.analysis
  const section = !!surfaces.section
  const selection = !!surfaces.selection
  if (width <= 1100 && kind === 'dock' && surfaces.fromMore) {
    return { open: kind, closed: ['selection', 'analysis'], dock: true, analysis: false, section, selection: false }
  }
  if (width <= 1100 && kind === 'card' && (surfaces.story || surfaces.guided || section)) {
    const open = surfaces.story ? 'story' : surfaces.guided ? 'guided' : 'section'
    return { open, closed: [], dock, analysis, section, selection }
  }
  if (!(width <= 1100 && (kind === 'guided' || kind === 'story'))) {
    return { open: kind, closed: [], dock, analysis, section, selection }
  }
  return { open: kind, closed: ['dock', 'analysis', 'section'], dock: false, analysis: false, section: false }
}
</script>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue'
import CityPanel from './components/CityPanel.vue'
import FeatureCard from './components/FeatureCard.vue'
import HeightLimitPanel from './components/HeightLimitPanel.vue'
import LayerTree from './components/LayerTree.vue'
import RoamDock from './components/RoamDock.vue'
import SectionChart from './components/SectionChart.vue'
import UndergroundPanel from './components/UndergroundPanel.vue'
import ViewBar from './components/ViewBar.vue'
import ViewshedPanel from './components/ViewshedPanel.vue'
import GuidedPanel from './components/GuidedPanel.vue'
import PerfPanel from './components/PerfPanel.vue'
import StoryPanel from './components/StoryPanel.vue'
import CameraWall from './components/CameraWall.vue'
import SwipeCompare from './components/SwipeCompare.vue'
import FloorExplorer from './components/FloorExplorer.vue'
import {
  closeShowcase, openCameraWall, openComparison, openFloorExplorer, restoreFloors, selectFloor, setComparisonMode,
  setComparisonRatio, setFloorPart, showcase, stepIntoFloor, visitCamera,
} from './showcase.js'
import './showcase.css'
import { openStories, stopStory, story, storyLabel } from './stories.js'
import { clearExcavation, clearSelection, excavateAt, pickAt, sectionAlong, selectBox, setMode, setTool as useTool, store, twin } from './store.js'
import { CHAPTERS, jumpTourChapter, playTour, stopTour, toggleTourPause } from './tour.js'
import { WALL } from './tour-script.js'
import { LINKAGE_BOX } from './tour-script.js'
import { PLACES, placeAt } from './places.js'
import { drawRoute, onFlightKey, pauseRoute, releaseFlightKeys, roam, stopRoute } from './roam.js'
import { back, enterAerial, enterWalk, inspectBuilding, leaveAerial, leaveWalk, toggleWalkView, view } from './views.js'
import { guided, startGuided, stopGuided } from './guided.js'
import { buildingsChangedHeightLimit, closeHeightLimit, openHeightLimit, runHeightLimit } from './height-limit-tool.js'
import { buildingsChangedViewshed, closeViewshed, openViewshed, setViewshedObserver } from './viewshed-tool.js'

const dragRect = ref(null)
const drawing = ref(null)
const pitDraft = ref(null)
const labelEls = ref([])
const panelOpen = toRef(store, 'panelOpen')
const place = ref('skyline')
const officeMonitor = ref(false)
const insideRoom = ref(false)
const showcaseRoot = ref(null)
let showcaseOpener = null
const showcaseLocked = computed(() => store.mode !== 'city' || store.tour.loading || guided.active || !!story.key || roam.state !== 'idle')
const showcaseEntries = [
  { label: '路况监控', open: openCameraWall },
  { label: '卷帘对比', open: openComparison },
  { label: '楼层拆解', open: openFloorExplorer },
]
function startShowcase (e, open) {
  showcaseOpener = e?.currentTarget ?? document.activeElement
  moreOpen.value = false
  void open()
}
watch(() => showcase.kind, (kind, before) => {
  if (store.tour.playing) return
  nextTick(() => {
    if (kind) showcaseRoot.value?.querySelector('[data-showcase-focus]')?.focus()
    else if (before && shown(showcaseOpener)) showcaseOpener.focus()
    else if (before) moreBtn.value?.focus()
  })
})
const filmBox = ref(null)
const showFeature = computed(() => !store.tour.playing || showcase.ready &&
  (showcase.kind !== 'cameras' || store.tour.t >= WALL[0]))
const tourControl = ref(null)
const tourButton = ref(null)
const footerTourButton = ref(null)
let tourEntry = 'header'
const uiWidth = ref(typeof window === 'undefined' ? 1280 : window.innerWidth)
const moreOpen = ref(false)
const openedTask = ref(null)
const openerEl = ref(null)
const moreBtn = ref(null)
const queryBtn = ref(null)
const firstAction = ref(null)
let unFrame = null
const placeShown = computed(() => !insideRoom.value && !moreOpen.value && !store.hideUi
  && (uiWidth.value > 1100 || (!panelOpen.value && !store.layerTree && !openedTask.value))
  && !store.section && !(roam.open && !store.tour.playing))

const TOOLS = computed(() => store.mode === 'city'
  ? [{ k: 'inspect', zh: '查询' }, { k: 'box', zh: '框选' }, { k: 'height', zh: '控高' }, { k: 'viewshed', zh: '可视域' }]
  : [{ k: 'inspect', zh: '查询' }, { k: 'box', zh: '框选' }, { k: 'excavate', zh: '开挖' }, { k: 'section', zh: '断面' }])
const TOOL_HINT = {
  inspect: store => store.mode === 'city' ? '单击建筑查看属性' : '单击管线查看属性，可做爆管分析',
  box: () => '在场景中拖出矩形，图表随之更新',
  height: () => '在地面拖出矩形，再输入控高值',
  viewshed: () => '在地面单击放置观察点，再调高度、朝向、视角和距离',
  excavate: () => '在地面拖出基坑范围，单击则开 32 × 20 m',
  section: () => '在地面依次单击两点，画一条断面线',
}
const hint = computed(() => TOOL_HINT[store.tool](store))
const WEATHER = [{ k: 'clear', zh: '晴' }, { k: 'overcast', zh: '阴' }, { k: 'rain', zh: '雨' }, { k: 'fog', zh: '雾' }, { k: 'snow', zh: '雪' }]
const hourText = computed(() => {
  const minutes = Math.round(store.hour * 60) % (24 * 60)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
})
function noteOpener (e) {
  if (e?.currentTarget) openerEl.value = e.currentTarget
}
function toggleRoam (e, via) {
  noteOpener(e)
  const opening = !roam.open
  if (opening && via === 'more') {
    const plan = narrowOpening(uiWidth.value, 'dock', {
      fromMore: true,
      dock: roam.open,
      analysis: !!(store.heightLimit.active || store.viewshed.active),
      section: !!store.section,
      selection: !!store.selection,
    })
    for (const key of plan.closed) {
      if (key === 'selection' && store.selection) clearSelection()
      else if (key === 'analysis') {
        if (store.heightLimit.active) closeHeightLimit()
        if (store.viewshed.active) closeViewshed()
      }
    }
  }
  roam.open = !roam.open
  drawRoute()
}
function toggleTour (via = 'header') {
  if (store.tour.playing || store.tour.loading) return stopTour()
  tourEntry = via
  stopRoute()
  stopGuided()
  stopStory()
  void playTour()
}
watch([() => store.tour.playing, () => store.tour.loading], ([playing, loading], [wasPlaying, wasLoading]) => {
  if (playing) nextTick(() => tourControl.value?.focus())
  else if (!loading && (wasPlaying || wasLoading)) nextTick(() => {
    const opener = tourEntry === 'more' ? moreBtn.value : tourEntry === 'footer' ? footerTourButton.value : tourButton.value
    const target = shown(opener) ? opener : tourButton.value
    target?.focus()
  })
})
function togglePanel (kind, e) {
  noteOpener(e)
  const opening = kind === 'data' ? !panelOpen.value : !store.layerTree
  if (opening && uiWidth.value <= 1100) {
    if (kind === 'data') store.layerTree = false
    else panelOpen.value = false
    if (roam.open) escapeRoam(roam, { stopRoute })
    if (store.heightLimit.active) closeHeightLimit()
    if (store.viewshed.active) closeViewshed()
    if (store.selection) clearSelection()
  }
  if (kind === 'data') panelOpen.value = opening
  else store.layerTree = opening
}
function closeForNarrow (kind) {
  const plan = narrowOpening(uiWidth.value, kind, {
    dock: roam.open,
    analysis: !!(store.heightLimit.active || store.viewshed.active),
    section: !!store.section,
  })
  for (const key of plan.closed) {
    if (key === 'dock') roam.open = false
    else if (key === 'analysis') {
      if (store.heightLimit.active) closeHeightLimit()
      if (store.viewshed.active) closeViewshed()
    } else if (key === 'section' && store.section) clearExcavation()
  }
}
function toggleStory (e) {
  noteOpener(e)
  if (story.key || story.choosing) return stopStory()
  closeForNarrow('story')
  openStories()
}
// A Business Story's lights and their colours on the approach tags (ui/stories.js).
const LAMP = { 红: '#ff5a4e', 黄: '#ffc93c', 绿: '#3ddc84' }
function toggleWalk (e) {
  noteOpener(e)
  if (view.mode === 'walk') return leaveWalk()
  enterWalk()
}
function toggleAerial (e) {
  noteOpener(e)
  if (view.mode === 'aerial') return leaveAerial()
  enterAerial()
}
function toggleGuided (e) {
  noteOpener(e)
  if (guided.active) return stopGuided()
  if (store.tour.playing) stopTour()
  stopStory()
  closeForNarrow('guided')
  startGuided()
}
function trapMore (e) {
  const items = [...e.currentTarget.querySelectorAll('button, [href], input, select, textarea')].filter(el => !el.disabled)
  trapTab({ key: e.key, shiftKey: e.shiftKey, active: document.activeElement, preventDefault () { e.preventDefault() } }, items)
}
function onResize () { uiWidth.value = window.innerWidth }
watch(() => store.selection, (sel) => {
  if (!sel || (sel.source !== 'click' && sel.source !== 'chart')) return
  const entry = sel.source === 'chart' && document.activeElement?.tagName === 'TR' ? document.activeElement : null
  openerEl.value = openerAfterPick({ source: sel.source, query: queryBtn.value, entry, current: openerEl.value })
})
function rememberMore (e) {
  openerEl.value = e?.currentTarget || moreBtn.value
  nextTick(() => firstAction.value?.focus())
}
function bindQuery (key, el) {
  if (key === 'inspect') queryBtn.value = el
}
function fromSheet (e, run) {
  openerEl.value = e?.currentTarget || openerEl.value
  moreOpen.value = false
  run(e, 'more')
}
const escapeLayers = computed(() => ({
  moreOpen: moreOpen.value,
  tour: !!(store.tour.playing || store.tour.loading),
  story: !!(story.key || story.choosing),
  roam: roam.state !== 'idle',
  guided: !!guided.active,
  height: !!store.heightLimit.active,
  viewshed: !!store.viewshed.active,
  selection: !!store.selection,
  away: view.mode !== 'map',
  tool: store.tool,
  panels: panelOpen.value || store.layerTree,
}))
function shown (el) {
  if (!el || el.isConnected === false || typeof el.getClientRects !== 'function') return false
  return el.getClientRects().length > 0
}
function runEscape (action) {
  if (action === 'close-more') moreOpen.value = false
  else if (action === 'stop-tour') stopTour()
  else if (action === 'stop-story') stopStory()
  else if (action === 'stop-route') escapeRoam(roam, { stopRoute })
  else if (action === 'stop-guided') stopGuided()
  else if (action === 'close-height') closeHeightLimit()
  else if (action === 'close-viewshed') closeViewshed()
  else if (action === 'clear-selection') clearSelection()
  else if (action === 'back') back()
  else if (action === 'close-data') panelOpen.value = false
  else if (action === 'close-layers') store.layerTree = false
  else if (action === 'close-panels') { panelOpen.value = false; store.layerTree = false }
  else if (action === 'tool-inspect') {
    pitDraft.value = null
    setTool('inspect')
  }
}
function takeEscape (step) {
  if (!step?.action) return
  runEscape(step.action)
  nextTick(() => {
    const target = focusRestore({
      opener: openerEl.value,
      openerVisible: shown(openerEl.value),
      more: moreBtn.value,
      moreVisible: shown(moreBtn.value),
      query: queryBtn.value,
      queryVisible: shown(queryBtn.value),
    })
    target?.focus?.()
  })
}

// Double-click: a building opens Building Inspect, the ground lands Walk Mode there, facing the way the view faces.
// Not during a Business Story, whose clicks are its own.
function onDblClick (e) {
  if (showcase.kind || store.tour.playing || guided.active || story.key || store.tool !== 'inspect' || view.mode === 'aerial') return
  const hit = twin.pick(e.clientX, e.clientY)
  if (hit) return inspectBuilding(hit.id)
  if (view.mode !== 'map') return
  const g = twin.groundPoint(e.clientX, e.clientY)
  if (!g) return
  const cam = twin.engine.camera.position
  enterWalk({ x: g.world.x, z: g.world.z, yaw: Math.atan2(g.world.z - cam.z, g.world.x - cam.x) })
}
// Walking and flying want the whole view: the side panel folds away, and comes back as it was.
let panelBefore = null
watch(() => view.mode, (m) => {
  const immersive = m === 'walk' || m === 'aerial'
  if (store.tour.playing) return
  if (immersive && panelBefore == null) { panelBefore = panelOpen.value; panelOpen.value = false }
  if (!immersive && panelBefore != null && m === 'map') { panelOpen.value = panelBefore; panelBefore = null }
})
// The layer tree stands aside while walking or flying, as the side panel does, and during the Tour, which is for recording.
const treeShown = computed(() => view.mode !== 'walk' && view.mode !== 'aerial' && !store.tour.playing)
function syncNarrow (preferred) {
  const alive = {
    story: !!(story.key || story.choosing),
    guided: !!guided.active,
    analysis: !!(store.heightLimit.active || store.viewshed.active),
    card: !!store.selection,
    section: !!store.section,
    dock: !!roam.open,
  }
  const kind = preferred && alive[preferred]
    ? preferred
    : ['story', 'guided', 'analysis', 'card', 'section', 'dock'].find(key => alive[key])
  if (!kind) {
    openedTask.value = null
    return
  }
  const plan = narrowOpening(uiWidth.value, kind, {
    dock: alive.dock,
    analysis: alive.analysis,
    section: alive.section,
    selection: alive.card,
    story: alive.story,
    guided: alive.guided,
  })
  openedTask.value = plan.open
}
watch(() => store.selection, (value) => syncNarrow(value ? 'card' : null))
watch(() => !!(store.heightLimit.active || store.viewshed.active), (value) => syncNarrow(value ? 'analysis' : null))
watch(() => !!(story.key || story.choosing), (value) => syncNarrow(value ? 'story' : null))
watch(() => guided.active, (value) => syncNarrow(value ? 'guided' : null))
watch(() => store.section, (value) => syncNarrow(value ? 'section' : null))
watch(() => roam.open, (value) => syncNarrow(value ? 'dock' : null), { immediate: true })
// The Height-Limit Analysis and the Viewshed Analysis belong to the ground city and to the tool row (ADR-0033, ADR-0034):
// leaving the tool, going below ground, walking or flying, a Tour, a Guided Tour or a Business Story all close them. The
// 建筑 item clears their result and drawing but leaves the panel open with a note, and switching buildings back on
// re-runs the same range or the same Observer.
watch([() => store.tool, () => store.mode, () => store.tour.playing, () => guided.active, () => story.key, () => story.choosing, () => view.mode], ([tool, mode, touring, guidedOn, storyKey, choosing, viewMode]) => {
  const immersive = viewMode === 'walk' || viewMode === 'aerial'
  const away = mode !== 'city' || (!touring && (guidedOn || storyKey || choosing || immersive))
  if (store.heightLimit.active && (tool !== 'height' || away)) closeHeightLimit()
  if (store.viewshed.active && (tool !== 'viewshed' || away)) closeViewshed()
}, { flush: 'sync' })
watch(() => store.scene.buildings, on => { buildingsChangedHeightLimit(on); buildingsChangedViewshed(on) }, { flush: 'sync' })
const selLabel = computed(() => store.selection?.label)
const queryMs = computed(() => store.selection?.queryMs)

function setHour (e) {
  store.hour = +e.target.value
  twin.setHour(store.hour)
}
function setWeather (k) {
  store.weather = k
  twin.setWeather(k)
}
function setTool (k, e) {
  noteOpener(e)
  drawing.value = null
  if (k === 'height' && store.tool === 'height') { useTool('inspect'); return }
  if (k === 'viewshed' && store.tool === 'viewshed') { useTool('inspect'); return }
  useTool(k)
  if (e) {
    panelOpen.value = true
    if (uiWidth.value <= 1100 && roam.open) escapeRoam(roam, { stopRoute })
  }
  if (k === 'height') openHeightLimit()
  if (k === 'viewshed') openViewshed()
}

// ---- Pointer handling. A press that doesn't move is a click, so orbiting never selects.
let press = null
function onDown (e) {
  if (e.button !== 0 || store.tour.playing || showcase.kind) return
  // Taking hold of the view pauses a Roam: the person wants to look at something.
  if (roam.state === 'flying') pauseRoute()
  press = { x: e.clientX, y: e.clientY }
  if (store.tool === 'box' || store.tool === 'height') dragRect.value = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY }
  if (store.tool === 'excavate') {
    const g = twin.groundPoint(e.clientX, e.clientY)
    if (g) pitDraft.value = { a: g, b: g }
  }
}

// The cut being dragged out, lined up with the view so it's the rectangle the person is drawing.
function pitFrom ({ a, b }) {
  const cam = twin.engine.camera
  const yaw = Math.atan2(a.world.z - cam.position.z, a.world.x - cam.position.x) + Math.PI / 2
  const c = Math.cos(yaw); const s = Math.sin(yaw)
  const dx = b.world.x - a.world.x; const dz = b.world.z - a.world.z
  return {
    x: (a.world.x + b.world.x) / 2,
    z: (a.world.z + b.world.z) / 2,
    y: a.world.y,
    hx: Math.min(70, Math.max(3, Math.abs(dx * c + dz * s) / 2)),
    hz: Math.min(45, Math.max(3, Math.abs(-dx * s + dz * c) / 2)),
    angle: yaw,
  }
}
const pitOutline = computed(() => {
  if (!pitDraft.value) return null
  const p = pitFrom(pitDraft.value)
  const c = Math.cos(p.angle); const s = Math.sin(p.angle)
  const pts = [[-p.hx, -p.hz], [p.hx, -p.hz], [p.hx, p.hz], [-p.hx, p.hz]].map(([u, v]) => twin.project(p.x + u * c - v * s, p.y, p.z + u * s + v * c))
  return pts.every(Boolean) ? pts.map(q => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ') : null
})
function onMove (e) {
  if (dragRect.value) { dragRect.value.x1 = e.clientX; dragRect.value.y1 = e.clientY }
  if (store.tool === 'section' && store.sectionDraft) drawing.value = { x1: e.clientX, y1: e.clientY }
  if (pitDraft.value) {
    const g = twin.groundPoint(e.clientX, e.clientY)
    if (g) pitDraft.value = { a: pitDraft.value.a, b: g }
  }
}
async function onUp (e) {
  if (!press) return
  const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4
  press = null
  if (store.tool === 'box' || store.tool === 'height') {
    const r = dragRect.value
    dragRect.value = null
    if (!r || !moved) return
    const corners = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]].map(([x, y]) => twin.groundPoint(x, y))
    if (corners.some(c => !c)) return
    if (store.tool === 'height') return runHeightLimit(corners.map(c => [c.x, c.y]))
    await selectBox(corners.map(c => [c.x, c.y]))
    return
  }
  if (store.tool === 'excavate') {
    const draft = pitDraft.value
    pitDraft.value = null
    if (!draft) return
    if (moved) {
      const p = pitFrom(draft)
      await excavateAt(p.x, -p.z, { hx: p.hx, hz: p.hz, angle: p.angle })
    } else {
      await excavateAt(draft.a.x, draft.a.y)
    }
    setTool('inspect')
    return
  }
  if (moved) return
  if (store.tool === 'inspect' && twin.officeMonitorAt(e.clientX, e.clientY)) return startShowcase(null, openCameraWall)
  if (store.tool === 'viewshed') {
    const g = twin.groundPoint(e.clientX, e.clientY)
    if (g) setViewshedObserver(g.x, g.y)
    return
  }
  // The second click of a double-click is the double-click's, and Building Inspect keeps its building: a click there
  // would replace it with whatever the pointer is over.
  if (store.tool === 'inspect') {
    if (e.detail > 1 || view.mode === 'inspect') return
    openerEl.value = openerAfterPick({ source: 'click', query: queryBtn.value, entry: null, current: openerEl.value })
    return pickAt(e.clientX, e.clientY)
  }
  const g = twin.groundPoint(e.clientX, e.clientY)
  if (!g) return
  if (store.tool === 'section') {
    if (!store.sectionDraft) {
      store.sectionDraft = { a: [g.x, g.y], sx: e.clientX, sy: e.clientY }
    } else {
      const a = store.sectionDraft.a
      store.sectionDraft = null
      drawing.value = null
      await sectionAlong(a, [g.x, g.y])
      setTool('inspect')
    }
  }
}

function onKey (e) {
  if (e.key === 'Escape' && (store.tour.playing || store.tour.loading)) {
    e.preventDefault()
    stopTour()
    return
  }
  if (showcase.kind && !store.tour.playing) {
    if (e.key === 'Escape') { e.preventDefault(); closeShowcase() }
    if (e.key === 'Tab') {
      const items = [...(showcaseRoot.value?.querySelectorAll('button, input, [tabindex="0"]') ?? [])].filter(shown)
      trapTab({ key: e.key, shiftKey: e.shiftKey, active: document.activeElement, preventDefault: () => e.preventDefault() }, items)
    }
    return
  }
  if (e.key === 'Escape') {
    takeEscape(escapeOne(escapeLayers.value))
    return
  }
  if (e.target.tagName === 'INPUT' || store.tour.playing) return
  if (e.key === 'h' || e.key === 'H') store.hideUi = !store.hideUi
  if ((e.key === 'v' || e.key === 'V') && !e.repeat) toggleWalkView()
  if (!store.tour.playing && onFlightKey(e, true)) e.preventDefault()
}
function onKeyUp (e) { onFlightKey(e, false) }

// Two-line tags that sit above their point and step up out of each other's way.
const TAGGED = new Set(['pit', 'valve', 'burst', 'way'])

const boxStyle = computed(() => {
  const r = dragRect.value
  if (!r) return null
  return { left: Math.min(r.x0, r.x1) + 'px', top: Math.min(r.y0, r.y1) + 'px', width: Math.abs(r.x1 - r.x0) + 'px', height: Math.abs(r.y1 - r.y0) + 'px' }
})

onMounted(() => {
  onResize()
  addEventListener('resize', onResize)
  const c = document.getElementById('gl')
  c.addEventListener('pointerdown', onDown)
  c.addEventListener('dblclick', onDblClick)
  addEventListener('pointermove', onMove)
  addEventListener('pointerup', onUp)
  addEventListener('keydown', onKey)
  addEventListener('keyup', onKeyUp)
  addEventListener('blur', releaseFlightKeys)
  // Labels are positioned straight onto the DOM each frame, outside Vue's update cycle.
  let lastFps = 0
  let placeCandidate = 'skyline'
  let placeSince = 0
  unFrame = twin.onFrame(() => {
    const now = performance.now()
    officeMonitor.value = !!twin.interiors?.visitingOffice
    const pos = view.mode === 'walk' ? twin.rig.visitor() : twin.rig.target
    const room = twin.interiors?.space.at(pos.x, pos.z)
    insideRoom.value = (view.mode === 'walk' || store.tour.playing) &&
      (officeMonitor.value || !!room && pos.y >= room.floor && pos.y < room.floor + room.height)
    const key = placeAt({
      x: pos.x, z: pos.z, altitude: twin.engine.camera.position.y, hour: store.hour,
      underground: store.mode === 'underground', chapter: store.tour.place, commercial: store.syntheticStreet,
    })
    if (key !== placeCandidate) { placeCandidate = key; placeSince = now }
    if (store.tour.playing || now - placeSince > 200) place.value = key
    if (store.tour.box) {
      const points = LINKAGE_BOX.map(([x, n]) => twin.project(x, twin.ground.heightAt(x, -n) + 6, -n))
      filmBox.value = points.every(Boolean) ? points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') : null
    } else if (filmBox.value) filmBox.value = null
    const els = labelEls.value
    const placed = []
    // From the bottom up: a tag sits above its point, and moves further up if another is already there.
    // A tag on a Pipe follows the depth it's drawn at right now.
    const at = l => (l.zp != null ? twin.under.displayY(l.zp, l.g) + l.lift : l.y)
    const order = store.labels.map((l, i) => ({ l, i, p: twin.project(l.x, at(l), l.z) })).sort((a, b) => (b.p?.y ?? 0) - (a.p?.y ?? 0))
    for (const { l, i, p } of order) {
      const el = els[i]
      if (!el || !l) continue
      if (l.building && !store.scene.buildings) { el.style.display = 'none'; continue }
      const dist = l.maxDist ? Math.hypot(l.x - twin.engine.camera.position.x, l.z - twin.engine.camera.position.z) : 0
      if (!p || p.y < 66 || (l.maxDist && dist > l.maxDist)) { el.style.display = 'none'; continue }
      let y = p.y
      if (l.kind !== 'place') {
        // Two-line tags are about 36 px tall and up to 130 px wide.
        if (TAGGED.has(l.kind)) {
          y -= 6
          for (const q of placed) if (Math.abs(q.x - p.x) < 130 && Math.abs(y - q.y) < 38) y = q.y - 38
          placed.push({ x: p.x, y })
        }
      }
      el.style.display = ''
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${y.toFixed(1)}px)${TAGGED.has(l.kind) ? ' translate(-50%, -100%)' : ''}`
    }
    // By the clock rather than every so many frames, so that a slow machine sees it update too.
    if (now - lastFps > 1000) {
      lastFps = now
      const f = twin.fpsSmooth || 0
      store.stats.fps = f < 10 ? Math.round(f * 10) / 10 : Math.round(f)
    }
  })
})
onBeforeUnmount(() => { removeEventListener('resize', onResize); unFrame?.() })
</script>

<template>
  <div class="labels" :inert="moreOpen || showcase.kind ? true : undefined" :class="{ hide: store.hideUi, 'showcase-hidden': (!!showcase.kind && showFeature) || insideRoom }">
    <div v-for="(l, i) in store.labels" :key="i" :ref="el => (labelEls[i] = el)" class="lab" :class="[`lab-${l.kind}`, { 'lab-on': l.on, 'lab-pick': story.key && l.pick }]" @click="storyLabel(l)">
      <i v-if="l.layer" class="dot" :style="{ background: store.layers.find(x => x.key === l.layer)?.color }" />
      <i v-else-if="l.light" class="dot" :style="{ background: LAMP[l.light] }" />
      <span>{{ l.text }}<small v-if="l.sub">{{ l.sub }}</small></span>
    </div>
  </div>

  <div v-if="dragRect" class="dragbox" :style="boxStyle" />
  <svg v-if="filmBox" class="drawline film-box" aria-hidden="true"><polygon :points="filmBox" /></svg>
  <svg v-if="pitOutline" class="drawline"><polygon :points="pitOutline" /></svg>
  <svg v-if="store.sectionDraft" class="drawline">
    <line :x1="store.sectionDraft.sx" :y1="store.sectionDraft.sy" :x2="drawing?.x1 ?? store.sectionDraft.sx" :y2="drawing?.y1 ?? store.sectionDraft.sy" />
  </svg>

  <div v-if="store.ready" class="hud" :inert="moreOpen || store.hideUi || showcase.kind ? true : undefined" :class="{ hide: store.hideUi, 'showcase-hidden': !!showcase.kind && showcase.kind !== 'cameras', touring: store.tour.playing, 'at-linkage': store.tour.playing && store.tour.chapter === 2 && (panelOpen || store.heightLimit.active || store.viewshed.active), 'tree-open': treeShown && store.layerTree, 'left-low': store.perf || roam.open || !!store.section, [narrowTask(uiWidth, openedTask)]: !!narrowTask(uiWidth, openedTask) }">
    <header v-if="!store.tour.playing" class="top">
      <div class="brand">
        <h1>CityBrain Twin</h1>
        <p>广州 · 珠江新城至海珠 · 地上地下一体孪生</p>
      </div>
      <nav class="modes" aria-label="视图">
        <button :class="{ on: store.mode === 'city' }" @click="setMode('city')">地上城市</button>
        <button :class="{ on: store.mode === 'underground' }" @click="setMode('underground')">地下管网</button>
      </nav>
      <div class="env">
        <label class="clock">
          <span class="clock-num">{{ hourText }}</span>
          <input type="range" min="5" max="23" step="0.05" :value="store.hour" aria-label="一天中的时间" @input="setHour">
        </label>
        <div class="seg" role="group" aria-label="天气">
          <button v-for="w in WEATHER" :key="w.k" :class="{ on: store.weather === w.k }" @click="setWeather(w.k)">{{ w.zh }}</button>
        </div>
      </div>
      <button ref="tourButton" class="btn btn-main tour-launch" @click="toggleTour()">{{ store.tour.loading ? '取消准备' : '播放演示' }}</button>
    </header>

    <div v-if="!store.tour.playing" class="tools">
      <button v-for="t in TOOLS" :key="t.k" :ref="el => bindQuery(t.k, el)" :class="{ on: store.tool === t.k }" @click="setTool(t.k, $event)">{{ t.zh }}</button>
      <button v-if="uiWidth <= 1100" ref="moreBtn" type="button" aria-haspopup="dialog" :aria-expanded="moreOpen" @click="moreOpen = true; rememberMore($event)">更多</button>
      <button v-if="uiWidth <= 1100" type="button" :aria-expanded="store.layerTree" @click="togglePanel('layers', $event)">图层</button>
      <button v-if="uiWidth <= 1100" type="button" :aria-expanded="panelOpen" @click="togglePanel('data', $event)">数据面板</button>
      <span v-if="uiWidth > 1100" class="showcase-entry">
        <button v-for="item in showcaseEntries" :key="item.label" :disabled="showcaseLocked" @click="startShowcase($event, item.open)">{{ item.label }}</button>
      </span>
      <span class="tool-hint">{{ hint }}</span>
    </div>

    <Transition name="data-panel">
      <aside v-if="panelOpen" class="side" aria-label="数据面板" :inert="store.tour.playing ? true : undefined" :class="{ short: store.mode === 'city' && !store.scene.buildings }">
        <div class="side-head"><span>数据面板</span><button v-if="!store.tour.playing" class="side-toggle" @click="takeEscape({ action: 'close-data' })">收起</button></div>
        <div class="side-scroll">
          <CityPanel v-if="store.mode === 'city'" />
          <UndergroundPanel v-else />
        </div>
      </aside>
    </Transition>

    <Transition name="layer-panel"><LayerTree v-if="treeShown && store.layerTree" @close="takeEscape({ action: 'close-layers' })" /></Transition>
    <div :inert="store.tour.playing ? true : undefined">
      <FeatureCard @close="takeEscape({ action: 'clear-selection' })" />
    </div>
    <HeightLimitPanel />
    <ViewshedPanel />
    <ViewBar v-if="!store.tour.playing" />
    <button v-if="officeMonitor && !store.tour.playing" type="button" class="btn office-camera-link" @click="startShowcase($event, openCameraWall)">查看四路实时路况 ↗</button>
    <GuidedPanel />
    <StoryPanel />
    <PerfPanel v-if="store.perf" />
    <div :inert="store.tour.playing ? true : undefined"><SectionChart /></div>
    <RoamDock v-if="roam.open && !store.section" />

    <footer v-if="!store.tour.playing" class="bottom">
      <div class="prov">
        <span>地表 <b>OSM · Overture</b></span>
        <span>高度 <b>标注 + 模型</b></span>
        <span>地形 <b>Copernicus</b></span>
        <span :class="{ syn: store.synthetic }">地下 <b>{{ store.synthetic ? '合成管网，非实测' : '导入管网' }}</b></span>
        <span class="sim">读数与交通 <b>模拟</b></span>
        <span>范围 <b>天河、海珠 OSM 边界，非官方</b></span>
      </div>
      <div v-if="selLabel" class="selbar">
        <span>{{ selLabel }}</span>
        <small v-if="queryMs != null">R-tree {{ queryMs.toFixed(1) }} ms</small>
        <button class="link" @click="takeEscape({ action: 'clear-selection' })">清除</button>
      </div>
      <div class="play">
        <button class="btn" :class="{ 'btn-on': view.mode === 'walk' }" :disabled="guided.active || store.tour.playing || !!story.key" @click="toggleWalk">步行</button>
        <button class="btn" :class="{ 'btn-on': view.mode === 'aerial' }" :disabled="guided.active || store.tour.playing || !!story.key" @click="toggleAerial">空中</button>
        <button class="btn" :class="{ 'btn-on': guided.active }" :disabled="store.tour.playing" @click="toggleGuided">{{ guided.active ? '结束导览' : '导览' }}</button>
        <button class="btn" :class="{ 'btn-on': roam.open }" :aria-expanded="roam.open" @click="toggleRoam">漫游</button>
        <button class="btn" :class="{ 'btn-on': story.key || story.choosing }" :disabled="guided.active || store.tour.playing" @click="toggleStory">业务故事</button>
        <button ref="footerTourButton" class="btn" @click="toggleTour('footer')">{{ store.tour.loading ? '取消准备' : '播放演示' }}</button>
        <button class="btn" :aria-expanded="store.layerTree" @click="togglePanel('layers', $event)">图层</button>
        <button class="btn" :aria-expanded="panelOpen" @click="togglePanel('data', $event)">数据面板</button>
        <small class="fps">{{ store.stats.fps ? `${store.stats.fps} fps · ` : '' }}H 隐藏界面</small>
      </div>
    </footer>
    <div v-else-if="selLabel && store.tour.chapter === 2" class="selbar film-selection">
      <span>{{ selLabel }}</span><small v-if="queryMs != null">R-tree {{ queryMs.toFixed(1) }} ms</small>
    </div>
    <div v-if="placeShown" class="place-card" :class="{ 'place-in-film': store.tour.playing }">
      <Transition name="place">
        <div :key="place" class="place-name" :data-place="place"><strong>{{ PLACES[place].name }}</strong><span>{{ PLACES[place].sub }}</span></div>
      </Transition>
    </div>
  </div>

  <div v-if="moreOpen" class="more-layer">
    <button type="button" class="more-mask" aria-label="关闭更多" @click="takeEscape({ action: 'close-more' })"></button>
    <div class="more-sheet" role="dialog" aria-modal="true" aria-label="更多入口" @keydown="e => e.key === 'Tab' ? trapMore(e) : e.key === 'Escape' && (e.stopPropagation(), takeEscape(escapeOne(escapeLayers)))">
      <div class="more-head">
        <button type="button" class="close" aria-label="关闭" @click="takeEscape({ action: 'close-more' })">关闭</button>
      </div>
      <div class="more-columns">
        <div>
          <button ref="firstAction" type="button" class="btn" :disabled="guided.active || store.tour.playing || !!story.key" @click="fromSheet($event, toggleWalk)">{{ view.mode === 'walk' ? '退出步行' : '步行' }}</button>
          <button type="button" class="btn" :disabled="guided.active || store.tour.playing || !!story.key" @click="fromSheet($event, toggleAerial)">{{ view.mode === 'aerial' ? '退出空中' : '空中' }}</button>
        </div>
        <div>
          <button type="button" class="btn" :disabled="store.tour.playing" @click="fromSheet($event, toggleGuided)">{{ guided.active ? '结束导览' : '导览' }}</button>
          <button type="button" class="btn" @click="fromSheet($event, toggleRoam)">{{ roam.open ? '收起漫游' : '漫游' }}</button>
        </div>
        <div>
          <button type="button" class="btn" :disabled="guided.active || store.tour.playing" @click="fromSheet($event, toggleStory)">{{ story.key || story.choosing ? '结束故事' : '业务故事' }}</button>
          <button type="button" class="btn" @click="fromSheet($event, () => toggleTour('more'))">{{ store.tour.playing ? '停止演示' : '播放演示' }}</button>
        </div>
      </div>
      <div class="more-columns">
        <button v-for="item in showcaseEntries" :key="item.label" class="btn" :disabled="showcaseLocked" @click="startShowcase($event, item.open)">{{ item.label }}</button>
      </div>
      <p class="more-readout">{{ store.stats.fps ? `${store.stats.fps} fps · ` : '' }}H 隐藏界面</p>
    </div>
  </div>

  <div v-if="showcase.kind && showFeature" ref="showcaseRoot" :class="{ 'showcase-film': store.tour.playing }" :inert="store.tour.playing ? true : undefined">
    <CameraWall v-if="showcase.kind === 'cameras'" :feeds="twin.streetCameras.feeds" :ready="showcase.ready" :pending="showcase.pending" :error="showcase.error" :film="store.tour.playing"
      @close="closeShowcase()" @visit="visitCamera" />
    <SwipeCompare v-else-if="showcase.kind === 'comparison'" :mode="showcase.comparison" :ratio="showcase.ratio" :ready="showcase.ready"
      :pending="showcase.pending" :error="showcase.error" :film="store.tour.playing" @mode="setComparisonMode" @ratio="setComparisonRatio" @close="closeShowcase()" />
    <FloorExplorer v-else :floors="twin.floorExplorer.floors" :level="showcase.level" :parts="showcase.parts" :film="store.tour.playing"
      @select="selectFloor" @part="setFloorPart" @walk="stepIntoFloor" @restore="restoreFloors" @close="closeShowcase()" />
  </div>

  <small v-if="store.syntheticStreet && store.hideUi" class="sample-provenance">猎德合成示范街 · 木棉落花模拟</small>

  <!-- CC BY 3.0 asks for this wherever the bus is shown (data/vehicles/bus/SOURCE.md, ADR-0026): outside the HUD, so hiding the
       interface (H) for a clean recording doesn't hide it, and on its own line, since a third line of the sources lifted the
       footer into the Roam dock. -->
  <small v-if="store.ready" class="credit">主角 Microsoft Rocketbox MIT · 动作 CMU Mocap (NSF EIA-0196217) · 近景人车 Quaternius CC0 · Bus by Poly by Google, CC BY 3.0, via Poly Pizza，已改编（加长加高、改车身材质、加车灯）</small>

  <div v-if="store.tour.caption" :key="store.tour.caption" class="caption" :class="{ big: store.tour.big, top: store.tour.top }">
    <h2>{{ store.tour.caption }}</h2>
    <p v-if="store.tour.sub">{{ store.tour.sub }}</p>
  </div>
  <div v-if="store.tour.simulation" class="simulation-stamp"><b>模拟</b><span>珠江节庆烟花与灯光秀</span></div>
  <div v-if="store.tour.loading || store.tour.error" class="tour-status" role="status">{{ store.tour.error || '正在准备旗舰演示…' }}</div>
  <nav v-if="store.tour.playing" class="tour-controls" aria-label="播放演示控制">
    <div class="film-progress">
      <progress :value="store.tour.t" :max="store.tour.duration" aria-label="演示进度"></progress>
      <small>{{ Math.floor(store.tour.t) }} / {{ store.tour.duration }} s</small>
    </div>
    <div class="film-actions">
      <button ref="tourControl" class="film-pause" @click="toggleTourPause">{{ store.tour.paused ? '继续' : '暂停' }}</button>
      <div class="film-chapters" role="group" aria-label="演示章节">
        <button v-for="(chapter, i) in CHAPTERS" :key="chapter.start" :aria-current="i === store.tour.chapter ? 'step' : undefined" @click="jumpTourChapter(i)"><b>{{ i + 1 }}</b> {{ chapter.label }}</button>
      </div>
      <button class="film-exit" @click="() => stopTour()">退出 <kbd>Esc</kbd></button>
    </div>
  </nav>
  <div v-else-if="roam.state !== 'idle'" class="tourbar"><i :style="{ width: (roam.progress * 100) + '%' }" /></div>
</template>
