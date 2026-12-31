// The two Business Stories (CONTEXT.md) in the real twin: the steps of ui/story-steps.js, acted out through the same store
// calls the Cockpit uses. Each step sets the whole of what it shows, so the panel can go to any step, back or forward; a
// click in the scene on what the step lit up moves the story on (stepAfterPick). Nothing is staged: the alarm is simulated
// (模拟), the valves and the outage are the Isolation Analysis of the Synthetic Network (合成), queues are the traffic sim's.
import { reactive, watch } from 'vue'
import { STORIES, approachSide, rankCongestion, stepAfterPick } from './story-steps.js'
import { junctionFacts, junctionIds, junctionNow } from '../sim/junctions.js'
import {
  clearSelection, enterUnderground, leaveUnderground, pipeAt, setLayers, setSceneItem, setStoryPick, setTrafficItem, showJunction, showPipe, store, twin,
} from './store.js'
import { FAILED_PIPE, stopTour } from './tour.js'
import { stopGuided } from './guided.js'
import { stopRoute } from './roam.js'
import { leaveAll, view } from './views.js'

export const story = reactive({
  choosing: false,          // the panel offers the two stories
  key: null,                // the story running: 'burst' | 'junction'
  index: 0,
  busy: false,
  info: {},                 // what the panel shows for the current step
})

// Each start and stop is a new run. Whatever was waiting on a fetch when its run ended does nothing more when it resumes.
let run = 0
const stale = mine => mine !== run

const post = (url, body) => fetch(url, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
// The story panel takes the lower right of the open view, so what a step is about goes above it: camera and aim both move
// toward the camera's side by LEAD of the viewing distance, and the subject lands in the upper half of the frame. side moves
// it right by that much of the distance (left when negative): right of a Feature Card on the left, left when there's none.
const LEAD = 0.2
const CARD = 0.12
const NO_CARD = -0.08
const fly = (pos, target, s = 2, side = CARD) => {
  const dx = pos[0] - target[0]; const dz = pos[2] - target[2]
  const dist = Math.hypot(dx, pos[1] - target[1], dz); const h = Math.hypot(dx, dz) || 1
  // Toward the camera: along (dx, dz). Looking along (-dx, -dz) its right is (dz, -dx), so its left is (-dz, dx).
  const ox = (dx * LEAD - dz * side) * dist / h; const oz = (dz * LEAD + dx * side) * dist / h
  return twin.rig.flyTo([pos[0] + ox, pos[1], pos[2] + oz], [target[0] + ox, target[1], target[2] + oz], s)
}
const isStoryLabel = l => !!l.story

export const steps = () => (story.key ? STORIES[story.key].steps : [])

export function openStories () {
  stopStory()
  story.choosing = true
}

// The burst story is about the Tour's campus water main (tour.js, FAILED_PIPE).
export async function startStory (key) {
  stopStory()
  if (store.tour.playing) stopTour()
  stopGuided()
  stopRoute()
  if (view.mode !== 'map') leaveAll()
  const mine = ++run
  story.key = key
  story.busy = true
  try {
    if (key === 'burst') await prepareBurst(FAILED_PIPE, mine)
    else prepareJunction()
  } finally {
    if (!stale(mine)) story.busy = false
  }
  if (!stale(mine)) return goto(0)
}

export async function goto (i, to = null) {
  if (!story.key || i < 0 || i >= steps().length) return
  const mine = run
  story.busy = true
  story.index = i
  try {
    if (story.key === 'burst') await burstStep(i, to, mine)
    else junctionStep(i, to)
  } finally {
    if (!stale(mine)) story.busy = false
  }
}

export const next = () => goto(story.index + 1)
export const prev = () => goto(story.index - 1)

export function stopStory () {
  story.choosing = false
  if (!story.key) return
  run++
  story.key = null
  story.busy = false
  story.info = {}
  unWatch?.()
  unWatch = null
  store.labels = store.labels.filter(l => !isStoryLabel(l))
  clearSelection()
  twin.traffic?.mark([])
}

// A story yields to the visitor. Whatever they do to the Selection or the view outside the story's own steps (the card's ×,
// 清除, a chart, a box, 地上 / 地下), or switching off what the story is about, ends it, rather than leaving its step half
// drawn with nothing left to click. Sync, so a change the story makes itself, while busy, is told apart.
const visitor = () => story.key && !story.busy
watch(() => store.selection, () => { if (visitor()) stopStory() }, { flush: 'sync' })
watch(() => store.mode, () => { if (visitor()) stopStory() }, { flush: 'sync' })
watch(() => story.key === 'burst' && !!story.info.pipe && (!store.scene.buildings || store.layers.find(l => l.key === story.info.pipe.layer)?.on === false),
  off => { if (off && visitor()) stopStory() }, { flush: 'sync' })
watch(() => story.key === 'junction' && (!store.traffic.cars || !store.traffic.signals),
  off => { if (off && visitor()) stopStory() }, { flush: 'sync' })

// ---- 3D to panel: a click in the scene, or on one of the story's tags

setStoryPick(async (clientX, clientY) => {
  if (!story.key) return false
  if (story.busy) return true
  const mine = run
  let pick = null
  if (story.key === 'burst') {
    const id = await pipeAt(clientX, clientY, [story.info.pipe.layer])
    if (stale(mine)) return true
    const hit = id == null ? twin.pick(clientX, clientY) : null
    pick = id != null ? { type: 'pipe', id } : hit ? { type: 'building', id: hit.id } : null
  } else {
    const id = store.mode === 'city' ? twin.junctionAt(clientX, clientY) : null
    pick = id != null ? { type: 'junction', id } : null
  }
  await onPick(pick)
  return true
})

// The story's tags in the scene (关阀, 爆管点, the alarm) can be clicked too.
export function storyLabel (l) {
  if (story.key && !story.busy && l.pick) onPick({ type: l.pick, id: l.valve ?? null })
}

async function onPick (pick) {
  if (!story.key) return
  const to = stepAfterPick(story.key, story.index, pick, context())
  if (to) await goto(to.index, to)
}

function context () {
  const i = story.info
  if (story.key === 'burst') {
    return { pipe: i.pipe.id, valves: new Set(i.iso.valves.map(v => v.id)), outage: new Set([...i.iso.isolatedPipes, ...i.iso.secondaryPipes]), affected: new Set(i.iso.affectedBuildings) }
  }
  return { top: new Set(i.top.map(t => t.id)), junction: i.id }
}

// ---- Burst Response

async function prepareBurst (pipeId, mine) {
  const [p, iso] = await Promise.all([fetch(`/api/pipes/${pipeId}`).then(r => r.json()), post('/api/pipes/isolate', { pipe: pipeId })])
  // Where the buildings that lose service stand, so the outage steps can frame them.
  const homes = iso.supported ? await Promise.all(iso.affectedBuildings.map(id => fetch(`/api/buildings/${id}`).then(r => r.json()).then(b => ({ x: b.x, y: b.y })))) : []
  if (stale(mine)) return
  const c = p.coords[Math.floor((p.coords.length - 1) / 2)]; const d = p.coords[Math.ceil((p.coords.length - 1) / 2)]
  const zp = (p.z0 + p.z1) / 2; const g = zp + (p.depth0 + p.depth1) / 2
  const mid = { x: (c[0] + d[0]) / 2, y: (c[1] + d[1]) / 2, zp, g }
  // What the story is about has to be on screen: the failed Pipe's layer, and the buildings that lose service.
  const layer = store.layers.findIndex(l => l.key === p.layer)
  if (!store.layers[layer].on) setLayers([layer], true)
  if (!store.scene.buildings) setSceneItem('buildings', true)
  story.info = { pipe: p, iso, mid, homes, valve: null, focus: null, focusName: '' }
  enterUnderground({ x: mid.x, z: -mid.y, r: 560, fly: false })
}

function burstTags (i) {
  const { pipe: p, iso, mid } = story.info
  const at = (x, y, zp, g, lift) => ({ x, y: twin.under.displayY(zp, g) + lift, z: -y, zp, g, lift, story: true })
  const tags = []
  if (i === 0) tags.push({ ...at(mid.x, mid.y, mid.zp, mid.g, 1.5), kind: 'burst', pick: 'alarm', text: '模拟告警', sub: `${p.layerZh} DN${p.dn} · #${p.id}` })
  if (i >= 1) tags.push({ ...at(mid.x, mid.y, mid.zp, mid.g, 1.5), kind: 'burst', pick: 'burst', text: '爆管点', sub: `${p.layerZh} DN${p.dn} · #${p.id}` })
  if (i >= 2 && iso.supported) {
    for (const v of iso.valves.slice(0, 12)) {
      tags.push({ ...at(v.x, v.y, v.z, v.ground, 1), kind: 'valve', pick: 'valve', valve: v.id, text: '关阀', sub: `V-${v.id}`, on: v.id === story.info.valve })
    }
  }
  return tags
}

async function burstStep (i, to, mine) {
  const info = story.info
  const { pipe: p, iso, mid } = info
  // The valve clicked in the scene (3D to panel) stays picked out from 关阀 on; going back to 关阀 or before forgets it.
  if (i >= 3 && typeof to?.focus === 'number') info.valve = to.focus
  else if (i <= 2) info.valve = null
  if (i === 4 && to?.focus?.type) {
    info.focus = to.focus
    info.focusName = to.focus.type === 'building' ? await fetch(`/api/buildings/${to.focus.id}`).then(r => r.json()).then(b => b.name || `建筑 #${b.id}`) : `管段 #${to.focus.id}`
    if (stale(mine)) return
  } else if (i < 4) {
    info.focus = null
  }
  if (i === 0) {
    clearSelection()
    twin.under.alarm([p.id])
    fly([mid.x - 420, mid.g + 360, -mid.y + 520], [mid.x, mid.g - 4, -mid.y], 2.2)
  } else {
    if (store.card?.type !== 'pipe' || store.card.id !== p.id) await showPipe(p.id)
    if (stale(mine)) return
    store.isolation = null
    const valves = i >= 2 && iso.supported ? iso.valves.map(v => v.id) : []
    if (i >= 3 && iso.supported) {
      const ids = [...iso.isolatedPipes, ...iso.secondaryPipes]
      twin.applySelection({ pipes: ids, buildings: iso.affectedBuildings })
      store.selection = { kind: 'pipes', ids, label: `爆管影响 · ${iso.isolatedKm} km`, source: 'analysis', stats: null, layer: iso.layer }
    } else {
      twin.applySelection({ pipes: [p.id] })
      store.selection = { kind: 'pipes', ids: [p.id], label: `${p.layerZh} DN${p.dn}`, source: 'click', stats: null, layer: p.layer }
    }
    twin.under.alarm([p.id], valves)
    if (i === 4) store.isolation = iso
    // The burst, then its valves, then the buildings that lose service too.
    const pts = [mid, ...(i >= 2 ? iso.valves : []), ...(i >= 3 ? info.homes : [])]
    const xs = pts.map(q => q.x); const ys = pts.map(q => q.y)
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2; const cy = (Math.min(...ys) + Math.max(...ys)) / 2
    // Far enough out that every valve shows and the X-ray's own pipe tags (close up only) stay away.
    const span = Math.max(40, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * (i >= 3 ? 1.5 : i === 2 ? 1.8 : 2.2)
    fly([cx - span * 0.75, mid.g + span * 0.9, -cy + span * 1.1], [cx, mid.g - 3, -cy], 1.8)
  }
  store.labels = store.labels.filter(l => !isStoryLabel(l) && l.kind !== 'valve' && l.kind !== 'burst').concat(burstTags(i))
}

// ---- Junction Congestion

let facts = null              // every junction's road-graph facts, worked out once
let unWatch = null
const NEAR = 600              // m round the point the camera looks at

function prepareJunction () {
  if (store.mode === 'underground') leaveUnderground()
  // The story starts from the Traffic Theme: the cars and the lights it's about are drawn.
  for (const k of ['cars', 'signals']) if (!store.traffic[k]) setTrafficItem(k, true)
  const sim = twin.traffic.sim
  facts ??= junctionIds(sim.net).map(id => junctionFacts(sim.net, id))
  story.info = { top: [], id: null, facts: null, now: null, ways: [] }
}

// The junctions backed up most right now round what the visitor is looking at, so their rings can be seen; the whole
// District if none is backed up there.
function rankNear (sim) {
  const f = twin.rig.target
  const top = rankCongestion(sim, facts.filter(j => Math.hypot(j.x - f.x, j.z - f.z) < NEAR))
  return top.length ? top : rankCongestion(sim, facts)
}

function junctionStep (i, to) {
  const sim = twin.traffic.sim
  const info = story.info
  const boxes = sim.net.boxes
  unWatch?.()
  unWatch = null
  store.labels = store.labels.filter(l => !isStoryLabel(l))
  if (i === 0) {
    clearSelection()
    info.top = rankNear(sim)                   // 此刻: ranked again whenever the step is shown
    if (info.top.length) {
      const xs = info.top.map(t => boxes[t.id].x); const zs = info.top.map(t => boxes[t.id].z)
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2; const cz = (Math.min(...zs) + Math.max(...zs)) / 2
      const span = Math.max(160, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
      // From this far up a 1.6 m ring is lost: draw them about a hundredth of the view across.
      twin.traffic.mark(info.top.map(t => boxes[t.id]), Math.max(1.6, span * 0.012))
      fly([cx - span * 0.35, span * 1.05 + 60, cz + span * 0.85], [cx, 4, cz], 2.2, NO_CARD)
    }
    return
  }
  const id = to?.focus ?? info.id ?? info.top[0]?.id
  if (id == null) return
  if (id !== info.id) { info.id = id; info.facts = junctionFacts(sim.net, id) }
  const j = info.facts
  const b = boxes[id]
  const read = () => {
    info.now = junctionNow(sim, j)
    info.ways = info.now.ways.map(w => wayView(sim, info.now.lights, w))
    if (story.index === 2) store.labels = store.labels.filter(l => !isStoryLabel(l)).concat(info.ways.map(w => w.tag))
  }
  if (i === 3) {
    showJunction(id)
  } else {
    clearSelection()
    twin.traffic.mark([b])
  }
  read()
  // Lights and queues move on as the sim runs: the panel and the tags read them again twice a second.
  let last = performance.now()
  unWatch = twin.onFrame(() => {
    const now = performance.now()
    if (now - last < 500 || story.key !== 'junction') return
    last = now
    read()
  })
  if (i !== 3) {
    // The box and its stop lines, where the approach tags go: steep, so the street trees hide less of them, and further out
    // for a big box (reach runs 20–500 m).
    const stops = j.approaches.map(k => sim.jn.at(k, sim.links[k].in))
    const xs = [b.x, ...stops.map(p => p[0])]; const zs = [b.z, ...stops.map(p => p[2])]
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2; const cz = (Math.min(...zs) + Math.max(...zs)) / 2
    const k = Math.max(1, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 110)
    fly([cx + 30 * k, b.y + 200 * k, cz + 75 * k], [cx, b.y, cz], 2, NO_CARD)
  }
}

const LIGHT_ZH = ['红', '黄', '绿']
const PHASE_ZH = ['主方向', '次方向']

// One way into the junction, for the panel and for its tag at the stop line. lights: what each phase shows, null with no Signal.
function wayView (sim, lights, w) {
  const l = sim.links[w.link]
  const a = sim.jn.at(w.link, Math.max(0, l.in - 8)); const p = sim.jn.at(w.link, l.in)
  const side = approachSide(p[0] - a[0], p[2] - a[2])
  const light = lights ? LIGHT_ZH[lights[w.phase]] : null
  return {
    link: w.link, side, phase: lights ? PHASE_ZH[w.phase] : null, light, queued: w.queued,
    tag: { kind: 'way', x: p[0], y: p[1] + 2, z: p[2], text: `${side}进口`, sub: `${light ? `${light}灯 · ` : ''}排队 ${w.queued} 辆`, story: true, light },
  }
}
