import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Scene } from 'three'
import { NightCelebration, celebrationOn } from '../src/layers/night-celebration.js'
import { PLACES, placeAt } from '../src/ui/places.js'
import { bindTwin, store } from '../src/ui/store.js'
import { jumpTourChapter, playTour, stopTour, toggleTourPause, tourPending } from '../src/ui/tour.js'
import { bindShowcase, showcase } from '../src/ui/showcase.js'
import { CHAPTERS, RIVER_SWIPE, STREET_SWIPE, TOUR_DURATION, chapterAt, createTourCamera, hourAt } from '../src/ui/tour-script.js'

const street = {
  pose: (station, lateral) => ({ x: station, z: lateral, tx: 1, tz: 0 }),
  floorAt: () => 3,
  cameraClear: () => true,
}
const ground = { sampleStreet: street, buildingAt: () => null, heightAt: () => 3 }

test('the 164 s camera path covers six chapter boundaries and matches the gait speed to progress', () => {
  assert.equal(TOUR_DURATION, 164)
  assert.deepEqual(CHAPTERS.map(({ start, label }) => [start, label]), [
    [0, '天际线'], [16, '烟火街'], [58, '规划分析'], [84, '室内监控'], [116, '夜景烟花'], [138, '地下管网'],
  ])
  const camera = createTourCamera(ground)
  for (const [i, { start, place }] of CHAPTERS.entries()) {
    assert.equal(chapterAt(start), i)
    if (i > 0) assert.equal(chapterAt(start - .001), i - 1)
    assert.ok(PLACES[place])
  }
  for (let t = 0; t <= TOUR_DURATION; t += .05) {
    const { p, q, body } = camera(t)
    assert.ok([...p, ...q, hourAt(t)].every(Number.isFinite))
    assert.ok(Math.hypot(...p.map((v, i) => v - q[i])) > .25)
    if (!body) continue
    assert.ok(body.x >= 103 && body.x < 190)
    assert.equal(body.z, 10.8)
    assert.ok(p[2] >= 10.4 && p[2] <= 12.24)
    assert.ok(body.x - p[0] >= 4.5 && body.x - p[0] < 5.2)
    const next = camera(t + .0001).body
    if (next) assert.ok(Math.abs((next.x - body.x) / .0001 - body.speed) < .001)
  }
  assert.equal(camera(28).body.gait, 'Walk')
  assert.equal(camera(47).body.gait, 'Run')
  assert.ok(camera(57).body.x > 187)
  assert.ok(hourAt(28) < hourAt(47) && hourAt(48) === 18.75 && hourAt(132) === 20.5 && hourAt(158) % 24 < 18)
})

test('the readout uses the chapter and changes with camera focus, altitude and local time', () => {
  const at = (x, z, extra) => placeAt({ x, z, altitude: 35, hour: 16, commercial: true, ...extra })
  assert.equal(at(1150, -696), 'street')
  assert.equal(at(1150, -696, { altitude: 250 }), 'skyline')
  assert.equal(at(1150, -696, { commercial: false }), 'skyline')
  assert.equal(at(-475, -160), 'bridge')
  assert.equal(at(-2200, 1548), 'campus')
  assert.equal(at(-2200, 1548, { underground: true }), 'underground')
  assert.equal(at(423.6, 219.8), 'tower')
  assert.equal(at(423.6, 219.8, { hour: 20.5 }), 'night')
  assert.equal(at(423.6, 219.8, { hour: 4 }), 'night')
  assert.equal(at(1150, -696, { chapter: 'campus' }), 'campus')
})

test('the simulated celebration only draws in the dark night chapter and clears the water and tower on exit', () => {
  assert.equal(celebrationOn(71.99, 1), false)
  assert.equal(celebrationOn(72, .7), false)
  assert.equal(celebrationOn(87.999, .71), true)
  assert.equal(celebrationOn(88, 1), false)
  const scene = new Scene()
  const mirror = { value: 0 }, tower = { value: -1 }
  const show = new NightCelebration(scene, { mirror, tower })
  const state = () => [show.group.visible, show.clock.value, mirror.value, tower.value]
  assert.deepEqual(state(), [false, 0, 0, -1])
  assert.equal(scene.children.length, 1)
  const points = show.group.children.find(obj => obj.isPoints)
  const colors = points.geometry.getAttribute('tint')
  const cue = points.geometry.getAttribute('cue')
  const locations = points.geometry.getAttribute('position')
  const launchSites = new Set(), palette = new Set(), moments = new Set()
  for (let i = 0; i < cue.count; i++) {
    launchSites.add([locations.getX(i), locations.getY(i), locations.getZ(i)].join(','))
    palette.add([colors.getX(i), colors.getY(i), colors.getZ(i)].join(','))
    moments.add(cue.getX(i))
  }
  assert.ok(launchSites.size >= 15)
  assert.equal(palette.size, 4)
  assert.ok(moments.size >= 15)
  show.update(81, 1)
  assert.deepEqual(state(), [true, 81, 1, 81])
  assert.equal(points.material.uniforms.filmTime, show.clock)
  assert.equal(show.group.children.find(obj => obj.isMesh).material.uniforms.filmTime, show.clock)
  show.update(81, .2)
  assert.deepEqual(state(), [false, 0, 0, -1])
  show.update(84, 1)
  show.stop()
  assert.deepEqual(state(), [false, 0, 0, -1])
})

function filmFixture () {
  const noop = () => {}
  const scene = new Scene()
  const mirror = { value: 0 }, tower = { value: -1 }
  const initial = { p: [0, 150, 0], q: [15, 50, 0] }
  let pose = initial, frame
  const listeners = new Set()
  const floor = { active: false, state: { parts: {}, select (level) { this.selected = level } },
    pose: () => ({ p: [-2310, 86, 1360], q: [-2248, 20, 1290] }),
    open () { this.active = true }, close () { this.active = false },
  }
  const cameras = { feeds: [], wallReady: true, setWall (source, visible) { this[source === 'office' ? 'officeOpen' : 'wallOpen'] = visible } }
  const actor = { modelUrl: 'data/protagonist/protagonist-game-v1.glb', group: { visible: false }, update: noop }
  const world = {
    nextStreet: { enabled: true, commercial: { start: 100, end: 190 }, pose: street.pose },
    trees: { group: { visible: true } }, interiors: { group: { visible: true }, space: { get: () => null } },
    floorExplorer: floor, streetCameras: cameras,
    onFrame (fn) { listeners.add(fn); return () => listeners.delete(fn) },
    protagonist: actor, ground, applySelection: noop, show: noop, setWeather: noop,
    engine: { scene, sunWorld: { y: 1 }, setSwipe (value) { this.swipe = value } },
    water: { reflectionEnabled: true, material: { uniforms: { uCelebration: mirror } } },
    hero: { material: { userData: { celebration: tower } } },
    under: { view: { fill: noop, enter () { this.entered = true }, leave () { this.entered = false } }, alarm: noop, setLayerVisible: noop },
    setHour (h) { this.hour = h; this.engine.sunWorld.y = h <= 18.8 || h >= 30 ? 1 : -.2 },
    rig: {
      pose: () => pose,
      setView: (p, q) => { pose = { p, q } },
      drive (step) { frame = step; return () => { frame = null } },
      stopFlight: noop,
      hold: noop,
    },
    hour: 15,
  }
  bindTwin(world)
  bindShowcase(world)
  const step = dt => {
    const next = frame(dt)
    if (next) world.rig.setView(next.p, next.q)
    for (const fn of listeners) fn(dt)
  }
  return { initial, mirror, tower, world, step, driving: () => !!frame }
}

test('chapter buttons reset the timeline and the panels, pause holds time, and exit restores the cockpit', async () => {
  const { initial, mirror, tower, world, step, driving } = filmFixture()
  store.panelOpen = store.layerTree = true
  store.weather = 'rain'
  try {
    assert.equal(await playTour({ paused: true }), true)
    await tourPending()
    assert.equal(store.tour.duration, 164)
    assert.equal(store.panelOpen, false)
    assert.equal(store.layerTree, false)
    for (const index of [3, 1, 5, 2, 4, 0, 2, 0]) {
      const { start, place } = CHAPTERS[index]
      jumpTourChapter(index)
      assert.deepEqual([store.tour.t, store.tour.chapter, store.tour.place], [start, index, place])
      assert.equal(store.panelOpen, index === 2)
      step(.1)
      assert.equal(store.tour.t, start)
    }
    toggleTourPause()
    step(.25)
    assert.equal(store.tour.t, .25)
    jumpTourChapter(3)
    step(5.5)
    await tourPending()
    assert.equal(showcase.kind, 'floors')
    assert.equal(world.floorExplorer.active, true)
    assert.equal(world.trees.group.visible, false)
    jumpTourChapter(1)
    assert.equal(world.floorExplorer.active, false)
    assert.equal(world.trees.group.visible, true)
    assert.equal(world.interiors.group.visible, true)
    step(STREET_SWIPE[0] - CHAPTERS[1].start)
    await tourPending()
    step(.1)
    step(1)
    assert.equal(world.engine.swipe.mode, 'street')
    toggleTourPause()
    const held = [world.engine.swipe.ratio, world.hour, store.tour.t]
    assert.equal(world.engine.simulationPaused(), true)
    step(1)
    assert.deepEqual([world.engine.swipe.ratio, world.hour, store.tour.t], held)
    toggleTourPause()
    step(STREET_SWIPE[1] - store.tour.t + .001)
    await tourPending()
    step(5)
    assert.equal(world.water.reflectionEnabled, false)
    assert.equal(world.engine.swipe, null)
    jumpTourChapter(4)
    step(RIVER_SWIPE[0] - CHAPTERS[4].start + .01)
    await tourPending()
    step(.1)
    step(11)
    assert.equal(store.tour.simulation, true)
    assert.equal(mirror.value, 1)
    assert.ok(tower.value > 80)
    jumpTourChapter(3)
    assert.deepEqual([world.engine.swipe, mirror.value, tower.value], [null, 0, -1])
    step(23)
    await tourPending()
    step(.1)
    assert.equal(world.streetCameras.wallOpen, true)
    jumpTourChapter(0)
    assert.equal(world.streetCameras.wallOpen, false)
    stopTour()
    assert.equal(driving(), false)
    assert.equal(world.water.reflectionEnabled, true)
    assert.deepEqual(world.rig.pose(), initial)
    assert.equal(world.hour, 15)
    assert.equal(store.weather, 'rain')
    assert.equal(store.panelOpen, true)
    assert.equal(store.layerTree, true)
    assert.equal(store.tour.caption, '')
    assert.equal(store.tour.place, null)
  } finally {
    stopTour()
    store.panelOpen = store.layerTree = false
    store.weather = 'clear'
  }
})

test('cancelling while the film is preparing leaves no camera driver or simulation', async () => {
  const { mirror, tower, driving } = filmFixture()
  const preloading = playTour()
  assert.equal(store.tour.loading, true)
  stopTour()
  assert.equal(await preloading, false)
  assert.equal(store.tour.loading, false)
  assert.deepEqual([driving(), mirror.value, tower.value], [false, 0, -1])
})

test('a height result arriving after a backward chapter jump cannot reopen analysis', async () => {
  const { world, step } = filmFixture()
  const oldFetch = globalThis.fetch
  let announce, resolve
  const offered = new Promise(r => { announce = r })
  const pending = new Promise(r => { resolve = r })
  const json = data => new Response(JSON.stringify(data), { status: 200 })
  globalThis.fetch = async url => {
    if (url === '/api/buildings/query') return json({ ids: [], stats: {} })
    if (url === '/api/selection') return json({ buildings: { ids: [], stats: { count: 0 } }, queryMs: 1 })
    if (url === '/api/buildings/height-limit') { announce(); return pending }
    throw new Error('Unexpected request: ' + url)
  }
  try {
    assert.equal(await playTour(), true)
    jumpTourChapter(2)
    step(10.5)
    const inFlight = tourPending()
    await offered
    assert.equal(store.heightLimit.active, true)
    assert.equal(store.heightLimit.loading, true)
    jumpTourChapter(0)
    assert.equal(store.heightLimit.active, false)
    resolve(json({ buildings: [] }))
    await inFlight
    assert.equal(store.heightLimit.result, null)
    assert.equal(store.selection, null)
    assert.equal(store.tool, 'inspect')
    assert.equal(world.water.reflectionEnabled, true)
  } finally {
    stopTour()
    globalThis.fetch = oldFetch
  }
})
