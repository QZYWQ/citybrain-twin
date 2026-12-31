// Cockpit state, and the one Selection every panel reads. See CONTEXT.md for what these words mean.
import { reactive } from 'vue'
import { LAYER_META } from '../materials/pipe.js'
import { staffPoint } from '../layers/pit.js'
import { DEFAULT_EXAGGERATION } from '../layers/underground.js'
import { keepAfterRequery, pruneAction } from './themes.js'
import { junctionFacts, junctionNow } from '../sim/junctions.js'

export const store = reactive({
  ready: false,
  syntheticStreet: false,
  mode: 'city',                 // city | underground
  tool: 'inspect',              // inspect | box | height | viewshed | excavate | section
  hideUi: false,
  overview: null,
  pipeTotals: null,             // the whole Utility Network
  pipeVisible: null,            // only the Utility Layers switched on: what the panel's figures describe
  selection: null,              // { kind: 'buildings'|'pipes'|'junctions'|'sensors'|'streetCameras', ids, label, source, stats, match }
  card: null,                   // the one picked feature's attributes
  isolation: null,
  section: null,
  excavation: null,
  sectionDraft: null,
  // Height-Limit Analysis (CONTEXT.md, ADR-0033): its tool state, the range-scoped building fields, and the result.
  // ui/height-limit-tool.js runs it; the judgement itself is the pure ui/height-limit.js.
  heightLimit: { active: false, range: null, limit: null, buildings: null, result: null, loading: false, failed: false, seq: 0 },
  // Viewshed Analysis (CONTEXT.md, ADR-0034): the one Observer, its four parameters, and whether its depth map is ready.
  // ui/viewshed-tool.js runs it; layers/viewshed.js draws it. The observer is in map coordinates (x, y), as a click gives it.
  viewshed: { active: false, observer: null, height: 30, yaw: 0, hfov: 80, distance: 400, loading: false, ready: false, failed: false, depthDraws: 0 },
  layers: LAYER_META.map(l => ({ ...l, on: true })),     // the Utilities Theme's items
  // The other Themes' items (CONTEXT.md, Theme; ui/themes.js).
  scene: { buildings: true, trees: true, street: true },
  traffic: { cars: true, people: true, signals: true, boats: true },
  sensorKinds: [],              // { key, zh, layer, reading, count, on }, as the server places them
  streetCameras: true,          // the Simulated Sensors Theme's other item (ADR-0032)
  hour: 16.33,
  weather: 'clear',
  readings: null,
  readingHistory: [],
  labels: [],
  tour: { playing: false, loading: false, paused: false, t: 0, duration: 0, chapter: 0, caption: '', error: '' },
  stats: { fps: 0 },
  heightModel: null,
  depthScale: DEFAULT_EXAGGERATION,
  synthetic: true,              // from the data, and true until the data says otherwise (ADR-0004)
  perf: false,                  // ?perf panel
  panelOpen: false,
  layerTree: false,              // the layer tree unfolded (components/LayerTree.vue)
})

export let twin = null
export function bindTwin (t) { twin = t }

// Each new Selection takes a number; one whose data arrives after a newer one was made is dropped. A click's fetch
// resolving late must not undo a double-click's Building Inspect, for one.
let selectionSeq = 0
let utilityVisibilitySeq = 0
let buildingVisibilitySeq = 0
export const bumpSelection = () => ++selectionSeq
export const isCurrentSelection = seq => seq === selectionSeq

const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return r.json()
}

export async function loadOverview () {
  const [overview, pipes, meta] = await Promise.all([
    fetch('/api/overview').then(r => r.json()),
    post('/api/pipes/query', {}),
    fetch('/api/meta').then(r => r.json()),
  ])
  store.overview = overview
  store.pipeTotals = store.pipeVisible = pipes.stats
  store.sensorKinds = (twin.sensors?.kinds ?? []).map(k => ({ ...k, on: true }))
  store.heightModel = meta.heightModel
  store.synthetic = meta.synthetic
}

export function visibleLayerKeys () {
  return store.layers.filter(l => l.on).map(l => l.key)
}

// The layers a query may draw from: those asked for, if any, and only those switched on.
const shownLayers = (asked) => visibleLayerKeys().filter(k => !asked || asked.includes(k))

function setSelection (sel) {
  store.selection = sel
  twin.applySelection(sel ? { [sel.kind]: sel.ids } : {})
}

export function clearSelection () {
  bumpSelection()
  store.selection = null
  store.card = null
  store.isolation = null
  twin.applySelection({})
  twin.under.alarm()
  // A Burst Analysis's tags go with it: closing its card used to leave 关阀 hanging over the scene.
  if (store.labels.some(l => l.kind === 'valve' || l.kind === 'burst')) store.labels = store.labels.filter(l => l.kind !== 'valve' && l.kind !== 'burst')
}

// ---- Chart to 3D

export async function selectBuildings (filter, label, match) {
  if (!store.scene.buildings) return null                 // switched off, buildings can't be chosen
  const mine = bumpSelection()
  const visibility = buildingVisibilitySeq
  store.card = null
  const r = await post('/api/buildings/query', filter)
  if (mine !== selectionSeq || visibility !== buildingVisibilitySeq) return r
  setSelection({ kind: 'buildings', ids: r.ids, stats: r.stats, label, source: 'chart', match })
  return r
}

// base names the pick without its length, so the label can be rewritten when a layer switch changes what's in it.
export async function selectPipes (filter, label, match, base = null) {
  const mine = bumpSelection()
  const visibility = utilityVisibilitySeq
  store.card = null
  store.isolation = null
  twin.under.alarm()
  const r = await post('/api/pipes/query', { ...filter, layers: shownLayers(filter.layers) })
  if (mine !== selectionSeq || visibility !== utilityVisibilitySeq) return r
  setSelection({ kind: 'pipes', ids: r.ids, stats: r.stats, label, source: 'chart', match, filter, base })
  return r
}

// ---- 3D to chart

export async function selectBox (polygon) {
  const mine = bumpSelection()
  const mode = store.mode
  const visibility = mode === 'underground' ? utilityVisibilitySeq : buildingVisibilitySeq
  const r = await post('/api/selection', { polygon, layers: visibleLayerKeys() })
  if (mine !== selectionSeq || mode !== store.mode) return r
  if (visibility !== (mode === 'underground' ? utilityVisibilitySeq : buildingVisibilitySeq)) return r
  store.card = null
  store.isolation = null
  twin.under.alarm()
  if (store.mode === 'city' && !store.scene.buildings) {
    clearSelection()
  } else if (store.mode === 'underground') {
    setSelection({ kind: 'pipes', ids: r.pipes.ids, stats: r.pipes.stats, label: `框选 · ${r.pipes.stats.lengthKm} km 管线`, source: 'box', queryMs: r.queryMs, polygon })
  } else {
    setSelection({ kind: 'buildings', ids: r.buildings.ids, stats: r.buildings.stats, label: `框选 · ${r.buildings.stats.count.toLocaleString()} 栋建筑`, source: 'box', queryMs: r.queryMs, polygon })
  }
  return r
}

// Pipes under the pointer, found from their real geometry. The search reaches wider than the ground point because a
// deep Pipe seen at an angle lies well away from the spot on the surface that covers it.
export async function pipeAt (clientX, clientY, layers = visibleLayerKeys()) {
  const g = twin.groundPoint(clientX, clientY)
  if (!g) return null
  const r = Math.max(18, g.world.distanceTo(twin.engine.camera.position) * 0.05)
  const polygon = [[g.x - r, g.y - r], [g.x + r, g.y - r], [g.x + r, g.y + r], [g.x - r, g.y + r]]
  const { pipes } = await post('/api/pipes/near', { polygon, layers })
  return twin.nearestPipe(clientX, clientY, pipes)
}

// While a Business Story runs (ui/stories.js), a click in the scene is the story's: it answers true when it took the click.
let storyPick = null
export function setStoryPick (fn) { storyPick = fn }

// Below ground a sensor's marker stands over everything else, so it's tried first; above ground, a Street Camera's pole
// unless a building is in front of it, a building, then the Junction Box on the road under the pointer.
export async function pickAt (clientX, clientY) {
  if (storyPick && await storyPick(clientX, clientY)) return null
  if (store.mode === 'underground') {
    const s = twin.sensors?.at(clientX, clientY, (x, y, z) => twin.project(x, y, z))
    if (s) {
      showSensor(s.id)
      return { type: 'sensor', id: s.id }
    }
    const id = await pipeAt(clientX, clientY)
    if (id != null) {
      await showPipe(id)
      return { type: 'pipe', id }
    }
  }
  const eye = twin.engine.camera.position
  const cam = store.mode === 'city' ? twin.streetCameras?.at(clientX, clientY, (x, y, z) => twin.project(x, y, z), eye) : null
  const hit = twin.pick(clientX, clientY)
  if (cam && (!hit || hit.point.distanceTo(eye) > cam.distance)) {
    showStreetCamera(cam.camera.id)
    return { type: 'street-camera', id: cam.camera.id }
  }
  if (hit) {
    await showBuilding(hit.id)
    return hit
  }
  const j = store.mode === 'city' ? twin.junctionAt(clientX, clientY) : null
  if (j == null) { clearSelection(); return null }
  showJunction(j)
  return { type: 'junction', id: j }
}

// One picked feature: its card, and the Selection that's only it. Whatever was open below ground for a burst goes.
function pickOne (card, selection, applied) {
  bumpSelection()
  store.card = card
  store.isolation = null
  twin.under.alarm()
  store.selection = { source: 'click', stats: null, ...selection }
  twin.applySelection(applied)
}

export function showJunction (id) {
  const sim = twin.traffic?.sim
  const j = sim && junctionFacts(sim.net, id)
  if (!j) return
  pickOne({ type: 'junction', ...j, now: junctionNow(sim, j) }, { kind: 'junctions', ids: [id], label: `路口 #${id}` }, { junctions: [id] })
  watchJunction(id)
}

// A junction's lights and queues change as the traffic simulation runs: its card reads them again twice a second.
let unJunction = null
function watchJunction (id) {
  unJunction?.()
  let last = 0
  unJunction = twin.onFrame(() => {
    const c = store.card
    if (c?.type !== 'junction' || c.id !== id) { unJunction?.(); unJunction = null; return }
    const now = performance.now()
    if (now - last < 500) return
    last = now
    c.now = junctionNow(twin.traffic.sim, c)
  })
}

export function showSensor (id) {
  const s = twin.sensors?.all.find(x => x.id === id)
  if (!s) return
  const zh = store.sensorKinds.find(k => k.key === s.kind)?.zh ?? ''
  pickOne({ type: 'sensor', ...s, kindZh: zh }, { kind: 'sensors', ids: [id], label: `${zh} ${id}`, sensorKind: s.kind }, { sensors: [id] })
}

// A Street Camera picked: its card and its picture. From the map, the view goes to it, so its street has its people and
// near cars (layers/street-cameras.js, pictureLive); walking or inspecting, the view stays where it is until 前往.
export function showStreetCamera (id, { fly = true } = {}) {
  const c = twin.streetCameras?.list.find(x => x.id === id)
  if (!c || !store.streetCameras) return
  pickOne({ type: 'street-camera', ...c, live: false }, { kind: 'streetCameras', ids: [id], label: `${c.zh} ${c.id}` }, { streetCameras: [id] })
  if (fly && twin.rig.controller === 'map') goToStreetCamera(id)
  watchStreetCamera(id)
}

export function goToStreetCamera (id) {
  const v = twin.streetCameras?.vantage(id)
  return v ? twin.rig.flyTo(v.position, v.target, 2.2) : Promise.resolve()
}

// Whether the picture is running, for the card, as the view comes and goes.
let unStreetCamera = null
function watchStreetCamera (id) {
  unStreetCamera?.()
  unStreetCamera = twin.onFrame(() => {
    const c = store.card
    if (c?.type !== 'street-camera' || c.id !== id) { unStreetCamera?.(); unStreetCamera = null; return }
    if (c.live !== twin.streetCameras.live) c.live = twin.streetCameras.live
  })
}

export async function showBuilding (id) {
  const mine = bumpSelection()
  const b = await fetch(`/api/buildings/${id}`).then(r => r.json())
  if (mine !== selectionSeq) return
  store.card = { type: 'building', ...b }
  store.isolation = null
  twin.under.alarm()
  store.selection = { kind: 'buildings', ids: [id], label: b.name || `建筑 ${id}`, source: 'click', stats: null }
  twin.applySelection({ buildings: [id] })
}

export async function showPipe (id) {
  const mine = bumpSelection()
  const p = await fetch(`/api/pipes/${id}`).then(r => r.json())
  if (mine !== selectionSeq) return p
  store.card = { type: 'pipe', ...p }
  store.isolation = null
  twin.under.alarm()
  store.selection = { kind: 'pipes', ids: [id], label: `${p.layerZh} DN${p.dn}`, source: 'click', stats: null, layer: p.layer }
  twin.applySelection({ pipes: [id] })
  return p
}

export async function runIsolation (pipeId) {
  const mine = selectionSeq
  const iso = await post('/api/pipes/isolate', { pipe: pipeId })
  if (!isCurrentSelection(mine)) return iso
  store.isolation = iso
  if (!iso.supported) return iso
  const ids = [...iso.isolatedPipes, ...iso.secondaryPipes]
  twin.applySelection({ pipes: ids, buildings: iso.affectedBuildings })
  twin.under.alarm([pipeId], iso.valves.map(v => v.id))
  store.selection = { kind: 'pipes', ids, label: `爆管影响 · ${iso.isolatedKm} km`, source: 'analysis', stats: null, layer: iso.layer }
  store.labels = store.labels.filter(l => l.kind !== 'valve' && l.kind !== 'burst').concat(iso.valves.slice(0, 12).map(v => ({
    kind: 'valve', x: v.x, y: twin.under.displayY(v.z, v.ground) + 1, z: -v.y, zp: v.z, g: v.ground, lift: 1, text: '关阀', sub: `V-${v.id}`,
  })))
  // Where it burst: the middle of the failed Pipe, so the story starts there and the valves round it make sense.
  const p = store.card?.type === 'pipe' && store.card.id === pipeId ? store.card : await fetch(`/api/pipes/${pipeId}`).then(r => r.json())
  if (isCurrentSelection(mine) && p?.coords?.length) {
    const c = p.coords[Math.floor((p.coords.length - 1) / 2)]; const d = p.coords[Math.ceil((p.coords.length - 1) / 2)]
    const zp = (p.z0 + p.z1) / 2; const g = zp + (p.depth0 + p.depth1) / 2
    store.labels.push({ kind: 'burst', x: (c[0] + d[0]) / 2, y: twin.under.displayY(zp, g) + 1.5, z: -(c[1] + d[1]) / 2, zp, g, lift: 1.5, text: '爆管点', sub: `${p.layerZh} DN${p.dn} · #${p.id}` })
  }
  return iso
}

// ---- Below ground

export function enterUnderground ({ x = -2248, z = 1290, r = 620, view = [-2820, 520, 2130], target = [-2248, 0, 1290], fly = true, floor = false } = {}) {
  store.mode = 'underground'
  setTool('inspect')
  clearSelection()
  twin.under.view.enter(x, z, r, 2.2, { floor })
  if (fly) twin.rig.flyTo(view, target, 2.6)
  watchNearTags()
}

// Close to, the X-ray view tags the mains round where the camera looks with their layer, DN and depth, as a cut does.
// From higher up, the tags go: the network reads by colour there, and a tag would cover what it names.
let unNearTags = null
let nearTagAt = null
let nearTagQuery = 0
function watchNearTags () {
  unNearTags?.()
  nearTagAt = null
  unNearTags = twin.onFrame(() => {
    const u = twin.under
    if (store.mode !== 'underground') { dropNearTags(); unNearTags?.(); unNearTags = null; return }
    const on = !store.excavation && u.view.entered && !u.view.floor && u.near > 0.55
    if (!on) { dropNearTags(); return }
    const f = twin.rig.target
    if (nearTagAt && Math.hypot(f.x - nearTagAt.x, f.z - nearTagAt.z) < 8) return
    nearTagAt = { x: f.x, z: f.z }
    const q = ++nearTagQuery
    pipeTagsNear(f.x, f.z, 45, { max: 8 }).then(tags => {
      if (q === nearTagQuery && nearTagAt) store.labels = store.labels.filter(l => !l.auto).concat(tags.map(t => ({ ...t, auto: true })))
    })
  })
}

function dropNearTags () {
  if (!nearTagAt) return
  nearTagAt = null
  nearTagQuery++
  store.labels = store.labels.filter(l => !l.auto)
}

export function leaveUnderground () {
  store.mode = 'city'
  setTool('inspect')
  clearSelection()
  forgetExcavation()
  dropNearTags()
  unNearTags?.()
  unNearTags = null
  store.labels = store.labels.filter(l => l.kind !== 'valve' && l.kind !== 'burst')
  twin.under.view.leave()
}

let excavationSeq = 0
const isCutLabel = l => l.kind === 'pit' || l.kind === 'ruler'

// Which corner of a cut is furthest from the camera right now, in the cut's own axes.
function farCorner ({ x, z, angle = 0 }) {
  const cam = twin.engine.camera.position
  const dx = x - cam.x; const dz = z - cam.z
  const c = Math.cos(angle); const s = Math.sin(angle)
  return [dx * c + dz * s >= 0 ? 1 : -1, -dx * s + dz * c >= 0 ? 1 : -1]
}

function forgetExcavation () {
  excavationSeq++
  store.excavation = null
  store.section = null
  store.labels = store.labels.filter(l => !isCutLabel(l))
}

// Depth marks on the survey staff in a cut, every two metres.
function rulerLabels (spec) {
  const [x, z] = staffPoint(spec)
  const out = []
  for (let d = 0; d <= spec.depth; d += 2) out.push({ kind: 'ruler', x, y: spec.ground - d, z, text: d === 0 ? '地面' : `${d} m` })
  return out
}

export function clearExcavation () {
  forgetExcavation()
  twin.under.view.fill()
}

// A tool can keep the pointer for itself, as box-select does while it's the current tool.
export function setTool (k) {
  store.tool = k
  store.sectionDraft = null
  twin.rig.hold('tool', k === 'box' || k === 'excavate' || k === 'height')
}

// A cut goes as deep as what's in it, and no deeper: a bare wall below the Pipes shows nothing.
function depthFor (pipes) {
  const reach = pipes.filter(p => !p.service).map(p => Math.max(p.depth0, p.depth1) + p.dn / 1000)
  return Math.min(9.5, Math.max(3.6, Math.max(0, ...reach) + 1.1))
}

export async function excavateAt (x, y, { hx = 16, hz = 10, angle = 0, fly = true, commitWhen = commit => commit() } = {}) {
  const sequence = ++excavationSeq
  const c = Math.cos(angle); const s = Math.sin(angle)
  // angle is measured in scene axes (z = -north), so map coordinates flip the sine.
  const polygon = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([u, v]) => [x + u * c - v * s, y - (u * s + v * c)])
  const r = await post('/api/pipes/query', { polygon, layers: visibleLayerKeys() })
  if (sequence !== excavationSeq) return
  const hits = await Promise.all(r.ids.slice(0, 40).map(id => fetch(`/api/pipes/${id}`).then(q => q.json())))
  return commitWhen(() => {
    if (sequence !== excavationSeq) return
    const first = hits.find(h => !h.service) || hits[0]
    const ground = first ? first.z0 + first.depth0 + first.dn / 2000 : 6
    const depth = depthFor(hits)
    const spec = { x, z: -y, hx, hz, angle, depth, ground }
    spec.far = farCorner(spec)
    twin.under.view.cut(spec)
    store.excavation = { x, y, hx, hz, angle, depth, ground, count: r.ids.length, lengthKm: r.stats.lengthKm, pipes: hits, stats: r.stats }
    store.labels = store.labels.filter(l => !isCutLabel(l)).concat(pitLabels(hits, polygon), rulerLabels(spec))
    if (fly) twin.rig.flyTo([x - hx * 1.9, ground + hx * 1.55, -y + hz * 2.6], [x, ground - depth * 0.55, -y], 2.2)
    return store.excavation
  })
}

// Each distinct pipe gets one tag, where it actually runs through the cut.
function pitLabels (pipes, polygon) {
  const out = []
  const inside = (px, py) => {
    let hit = false
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, yi] = polygon[i]; const [xj, yj] = polygon[j]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) hit = !hit
    }
    return hit
  }
  const seen = new Set()
  for (const p of pipes) {
    if (p.service || seen.size > 12) continue
    const key = `${p.layer}${p.dn}`
    if (seen.has(key)) continue
    const c = p.coords
    let point = null
    for (let i = 0; i < c.length - 1 && !point; i++) {
      for (let k = 0; k <= 8; k++) {
        const f = k / 8
        const px = c[i][0] + (c[i + 1][0] - c[i][0]) * f
        const py = c[i][1] + (c[i + 1][1] - c[i][1]) * f
        if (inside(px, py)) { point = [px, py]; break }
      }
    }
    if (!point) continue
    seen.add(key)
    const y = (p.z0 + p.z1) / 2
    out.push({ kind: 'pit', x: point[0], y: y + p.dn / 2000 + 0.25, z: -point[1], text: `${p.layerZh} DN${p.dn}`, sub: `埋深 ${((p.depth0 + p.depth1) / 2).toFixed(1)} m`, layer: p.layer })
  }
  return out
}

// Tags for the Pipes around someone walking with the X-ray window open: one per layer and size, placed where each
// passes nearest, at the depth it's drawn at. Service connections are left out, as they are in a cut.
// from: { x, z, fx, fz } drops points behind someone standing at (x, z) facing (fx, fz).
export async function pipeTagsNear (x, z, r = 25, { max = 8, from = null } = {}) {
  const y = -z
  const polygon = [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]]
  const { pipes } = await post('/api/pipes/near', { polygon, layers: visibleLayerKeys() })
  const ahead = at => !from || (at.x - from.x) * from.fx + (-at.y - from.z) * from.fz > 3
  const ranked = pipes.filter(p => !p.service).map(p => ({ p, at: nearestOn(p.coords, x, y) })).filter(o => o.at.d < r && ahead(o.at)).sort((a, b) => a.at.d - b.at.d)
  const seen = new Set()
  const out = []
  for (const { p, at } of ranked) {
    const key = `${p.layer}:${p.dn}`
    if (seen.has(key)) continue
    seen.add(key)
    const meta = LAYER_META[p.layer]
    const zp = p.z0 + (p.z1 - p.z0) * at.f; const g = p.g0 + (p.g1 - p.g0) * at.f
    // At the depth it will be drawn at once a Depth Stretch change has finished, not mid-way through it.
    // g and zp let the tag follow the pipe as the drawn depth changes (the X-ray view eases to true depth close to).
    out.push({ kind: 'pit', x: at.x, y: g - (g - zp) * store.depthScale + p.dn / 2000 + 0.3, z: -at.y, g, zp, lift: p.dn / 2000 + 0.3, text: `${meta.zh} DN${p.dn}`, sub: `埋深 ${(g - zp).toFixed(1)} m`, layer: meta.key })
    if (out.length >= max) break
  }
  return out
}

// Nearest point on a polyline in map coordinates, with how far along it lies (0..1).
function nearestOn (c, x, y) {
  let total = 0
  for (let i = 0; i < c.length - 1; i++) total += Math.hypot(c[i + 1][0] - c[i][0], c[i + 1][1] - c[i][1])
  let best = { d: Infinity, x: c[0][0], y: c[0][1], f: 0 }
  let along = 0
  for (let i = 0; i < c.length - 1; i++) {
    const ax = c[i][0]; const ay = c[i][1]; const ex = c[i + 1][0] - ax; const ey = c[i + 1][1] - ay
    const len = Math.hypot(ex, ey)
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (len * len || 1)))
    const px = ax + ex * t; const py = ay + ey * t
    const d = Math.hypot(x - px, y - py)
    if (d < best.d) best = { d, x: px, y: py, f: total ? (along + len * t) / total : 0 }
    along += len
  }
  return best
}

export async function sectionAlong (a, b, { fly = true } = {}) {
  const sequence = ++excavationSeq
  const sec = await post('/api/pipes/section', { a, b })
  if (sequence !== excavationSeq) return
  const visible = new Set(visibleLayerKeys())
  sec.hits = sec.hits.filter(h => visible.has(h.layer))
  store.section = sec
  const mx = (a[0] + b[0]) / 2; const my = (a[1] + b[1]) / 2
  const dx = b[0] - a[0]; const dy = b[1] - a[1]
  const L = Math.hypot(dx, dy) || 1
  const angle = Math.atan2(-dy, dx)
  const ground = sec.hits.length ? sec.hits[0].ground : 6
  // Open toward whoever is looking, so the wall on the section line faces them.
  const cam = twin.engine.camera.position
  let nx = dy / L; let nz = dx / L
  if ((cam.x - mx) * nx + (cam.z + my) * nz < 0) { nx = -nx; nz = -nz }
  const width = Math.min(16, Math.max(7, L * 0.4))
  const depth = Math.min(10, Math.max(3.6, Math.max(0, ...sec.hits.map(h => h.depth + h.dn / 1000)) + 1.1))
  const section = { px: mx, pz: -my, nx, nz, stub: 0.9, hits: sec.hits }
  const spec = { x: mx + nx * width / 2, z: -my + nz * width / 2, hx: L / 2, hz: width / 2, angle, depth, ground, section }
  spec.far = farCorner(spec)
  twin.under.view.cut(spec)
  store.excavation = { x: mx, y: my, hx: L / 2, hz: width / 2, angle, depth, ground, count: sec.hits.length, section: true, pipes: [] }
  store.labels = store.labels.filter(l => !isCutLabel(l)).concat(sec.hits.slice(0, 14).map(h => ({
    kind: 'pit', x: h.x + nx * section.stub, y: h.z + h.dn / 2000 + 0.22, z: -h.y + nz * section.stub, text: `${h.layerZh} DN${h.dn}`, sub: `埋深 ${h.depth.toFixed(1)} m`, layer: h.layer,
  })), rulerLabels(spec))
  if (fly) {
    // Steep enough to see the whole wall over the near edge of the cut.
    const back = width + Math.max(8, L * 0.35)
    twin.rig.flyTo([mx + nx * back, ground + Math.max(10, L * 0.5), -my + nz * back], [mx, ground - depth * 0.9, -my], 2)
  }
  return sec
}

export function setLayer (i, on) { return setLayers([i], on) }

// Several Utility Layers at once, as the Utilities Theme's own switch does: the panel and the Selection follow once.
export function setLayers (list, on) {
  if (list.some(i => store.layers[i].on !== on)) utilityVisibilitySeq++
  for (const i of list) {
    store.layers[i].on = on
    twin.under.setLayerVisible(i, on)
  }
  refreshVisibleTotals()
  return pruneSelection()
}

// The other Themes' items: drawn or not, and whatever is hidden leaves the Selection.
export function setSceneItem (key, on) {
  if (key === 'buildings' && store.scene.buildings !== on) buildingVisibilitySeq++
  store.scene[key] = on
  twin.show(key, on)
  return pruneSelection()
}

export function setTrafficItem (key, on) {
  store.traffic[key] = on
  twin.show(key, on)
}

export function setSensorKind (key, on) {
  const k = store.sensorKinds.find(s => s.key === key)
  if (!k) return
  k.on = on
  twin.sensors?.setKind(key, on)
  return pruneSelection()
}

export function setStreetCameras (on) {
  store.streetCameras = on
  twin.show('streetCameras', on)
  return pruneSelection()
}

// Every Theme back to its default, all on: the Tour and the Guided Tour show the whole twin, whatever the visitor hid.
export function showAllThemes () {
  const off = store.layers.flatMap((l, i) => l.on ? [] : [i])
  if (off.length) setLayers(off, true)
  for (const k in store.scene) if (!store.scene[k]) setSceneItem(k, true)
  for (const k in store.traffic) if (!store.traffic[k]) setTrafficItem(k, true)
  for (const s of store.sensorKinds) if (!s.on) setSensorKind(s.key, true)
  if (!store.streetCameras) setStreetCameras(true)
}

let totalsSeq = 0
async function refreshVisibleTotals () {
  const q = ++totalsSeq
  const r = await post('/api/pipes/query', { layers: visibleLayerKeys() })
  if (q === totalsSeq) store.pipeVisible = r.stats
}

// Whatever a switch hides leaves the Selection (CONTEXT.md, "filter" vs "selection"): a box or a chart pick is asked
// again with what's visible; a building, one Pipe or a burst's outage that's now hidden is dropped.
async function pruneSelection () {
  const sel = store.selection
  const shown = { buildings: store.scene.buildings, layer: k => store.layers.find(l => l.key === k)?.on !== false, sensor: k => store.sensorKinds.find(s => s.key === k)?.on !== false, streetCameras: store.streetCameras }
  const act = pruneAction(sel, shown)
  if (act === 'clear') return clearSelection()
  if (act !== 'requery') return
  if (sel.source === 'box') return selectBox(sel.polygon)
  const mine = bumpSelection()
  const r = await post('/api/pipes/query', { ...sel.filter, layers: shownLayers(sel.filter.layers) })
  if (mine !== selectionSeq || store.selection !== sel) return
  if (!keepAfterRequery(sel, r.ids.length)) return clearSelection()
  setSelection({ ...sel, ids: r.ids, stats: r.stats, label: sel.base ? `${sel.base} · ${r.stats.lengthKm} km` : sel.label })
}

export function setDepthScale (k) {
  store.depthScale = k
  twin.under.setDepthScale(k)
}

export function setMode (mode) {
  if (mode === store.mode) return
  if (mode === 'underground') enterUnderground()
  else leaveUnderground()
}

export function startReadings () {
  if (typeof EventSource === 'undefined') return
  const es = new EventSource('/api/telemetry')
  es.onmessage = (ev) => {
    const d = JSON.parse(ev.data)
    store.readings = d
    store.readingHistory.push(d.waterPressureMPa)
    if (store.readingHistory.length > 60) store.readingHistory.shift()
  }
}
