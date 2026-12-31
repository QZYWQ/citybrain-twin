// The clock owns the camera, chapter cues and simulation. Each chapter can start on its own.
import {
  clearSelection, clearExcavation, enterUnderground, excavateAt, leaveUnderground, runIsolation, sectionAlong,
  selectBox, selectBuildings, setLayers, setSceneItem, setSensorKind, setStreetCameras, setTool, setTrafficItem,
  showAllThemes, showPipe, store, twin,
} from './store.js'
import { closeShowcase, openCameraWall, openComparison, openFloorExplorer, prepareStreet, restoreFloors, selectFloor, setComparisonRatio, showcase } from './showcase.js'
import { closeHeightLimit, openHeightLimit, recomputeHeightLimit, runHeightLimit, setHeightLimitValue } from './height-limit-tool.js'
import { closeViewshed, openViewshed, setViewshedObserver, setViewshedParam } from './viewshed-tool.js'
import { exhibitFloorStation, view } from './views.js'
import { comparisonPose } from '../layers/swipe-comparison.js'
import { EYE } from '../engine/walk.js'
import { NightCelebration } from '../layers/night-celebration.js'
import { drawRoute, roam } from './roam.js'
import {
  BOX, CHAPTERS, HALL, HEIGHT_BOX, LINKAGE_BOX, RIVER_SWIPE, SITE, STREET_SWIPE, TOUR_DURATION, VIEWSHED_SITE, WALL,
  chapterAt, createTourCamera, hourAt, smooth,
} from './tour-script.js'

export { CHAPTERS, TOUR_DURATION }
export const FAILED_PIPE = 1264             // Campus water main DN200 in the shipped Utility Network.
const LAYER_FILTER = [1, 2, 4, 5]
const celebrations = new WeakMap()
let session = null

function celebration (world) {
  if (!celebrations.has(world)) {
    celebrations.set(world, new NightCelebration(world.engine.scene, {
      mirror: world.water.material.uniforms.uCelebration,
      tower: world.hero.material.userData.celebration,
    }))
  }
  return celebrations.get(world)
}

function caption (text, sub = '', big = false, top = false) {
  Object.assign(store.tour, { caption: text, sub, big, top })
}

const tourView = { tour: true, fly: false }
const showCaption = (title, sub, big, top) => () => caption(title, sub, big, top)
const quiet = showCaption('')
const weather = (kind, immediate = false) => twin.setWeather(store.weather = kind, { immediate })

function waitFor (run, t, ready, failed = () => false) {
  run.wait = { t, ready, failed, elapsed: 0 }
}

function swipe (run, mode, times) {
  setComparisonRatio(.85)
  waitFor(run, times[0], () => showcase.ready, () => !!showcase.error)
  return openComparison(mode, tourView)
}

const BEATS = [
  [
    [0, showCaption('CityBrain Twin', '广州 · 地上地下一体数字孪生', true)],
    [5.7, quiet],
    [8.6, showCaption('珠江 · 水上天际线', '镜像相机实时渲染倒影')],
    [15.4, quiet],
  ],
  [
    [16, showCaption('猎德西浦大街', '从开放地表到合成商业示范街')],
    [STREET_SWIPE[0], (run) => { caption(''); return swipe(run, 'street', STREET_SWIPE) }],
    [STREET_SWIPE[1], run => {
      closeShowcase()
      run.releaseStreet = run.street.activatePreview?.(twin.nextStreet)
      if (run.releaseStreet) run.unStreet = twin.onFrame(dt => run.street.update({ dt }))
    }],
    [27, showCaption('猎德西浦大街', '合成示范街 · 木棉落花模拟', false, true)],
    [33, showCaption('广州街坊的午后', '华记茶餐厅、荣记肠粉与骑楼下的和记凉茶', false, true)],
    [38, quiet],
    [45, showCaption('华灯初上', '18:45 蓝调 · 灯串、暖光铺装与模拟落花', false, true)],
    [48.6, () => {
      weather('rain')
      caption('蓝调阵雨', '实时雨丝与湿路面反光 · 模拟', false, true)
    }],
    [53, () => { weather('clear'); caption('') }],
  ],
  [
    [58, showCaption('珠江新城 · 规划分析', '建筑数据与三维场景联动')],
    [60.7, showCaption('图表 → 建筑', '高度 100–200 m · 对应建筑实时高亮')],
    [60.7, () => selectBuildings({ hmin: 100, hmax: 200 }, '高度 100–200 m', 'h:100')],
    [BOX[0], showCaption('街区框选 → 图表', 'R-tree 空间查询 · 统计写回数据面板')],
    [64.65, () => selectBox(LINKAGE_BOX)],
    [BOX[1], run => {
      clearSelection()
      store.panelOpen = false
      setTool('height')
      openHeightLimit()
      setHeightLimitValue(150)
      caption('控高分析', '150 m 演示输入 · 超限体量标红')
      waitFor(run, BOX[1], () => !!store.heightLimit.result, () => store.heightLimit.failed)
      return runHeightLimit(HEIGHT_BOX)
    }],
    [75, () => { closeHeightLimit(); caption('') }],
    [77.5, run => {
      setTool('viewshed')
      openViewshed()
      const { x, y, ...parameters } = VIEWSHED_SITE
      for (const [name, value] of Object.entries(parameters)) setViewshedParam(name, value)
      setViewshedObserver(x, y)
      caption('三维可视域', '珠江北岸观察点 · 深度图计算可见与遮挡')
      waitFor(run, 77.5, () => store.viewshed.ready, () => store.viewshed.failed)
    }],
    [83.4, () => { closeViewshed(); caption('') }],
  ],
  [
    [84, showCaption('中山大学南校园 · 中文堂', '楼层拆解与城市运行态势')],
    [89.5, () => { caption(''); return openFloorExplorer(8, tourView) }],
    ...[7, 6, 5, 4, 3, 2, 1].map((level, i) => [90.1 + i * .59, () => selectFloor(level)]),
    [94.25, () => selectFloor(3)],
    [97.2, () => restoreFloors()],
    [98, () => {
      closeShowcase()
      return openCameraWall(tourView)
    }],
    [HALL[0], showCaption('中文堂 · 迎宾大厅', 'F1 · 抛光石材与红毯')],
    [102, run => {
      caption('城市运行指挥中心', '中文堂 F3 · 实时态势大屏')
      waitFor(run, 102, () => showcase.ready, () => !!showcase.error || !twin.streetCameras)
    }],
    [WALL[0], run => {
      caption('')
      waitFor(run, WALL[0], () => showcase.ready, () => !!showcase.error || !twin.streetCameras)
    }],
    [WALL[1], () => closeShowcase()],
  ],
  [
    [116, showCaption('珠江两岸 · 昼夜光影')],
    [RIVER_SWIPE[0], run => { caption(''); return swipe(run, 'river', RIVER_SWIPE) }],
    [RIVER_SWIPE[1], () => {
      closeShowcase()
      caption('珠江夜景 · 灯光秀', '20 组多色节庆烟花 · 实时江面倒影')
    }],
    [129, quiet],
  ],
  [
    [138, showCaption('中山大学南校园', '从珠江飞抵校园 · 地上地下一体')],
    [144.2, () => {
      enterUnderground({ fly: false, r: 640 })
      caption('地下管网 · 分层', store.synthetic ? '六类合成管网' : '六类导入管网', false, true)
    }],
    [146, () => setLayers(LAYER_FILTER, false)],
    [147.8, () => setLayers(LAYER_FILTER, true)],
    [148.7, showCaption('爆管拓扑隔离', '关阀、停水管段与受影响建筑 · 合成', false, true)],
    [148.7, async (run, current) => {
      await showPipe(FAILED_PIPE)
      if (current()) await runIsolation(FAILED_PIPE)
    }],
    [153.4, () => {
      clearSelection()
      caption('路面开挖', '真实比例呈现埋深与管径 · 地层为示意', false, true)
      return excavateAt(SITE.x, -SITE.z, { hx: 18, hz: 12, angle: -.12, fly: false })
    }],
    [156.8, () => {
      caption('管线横断面', '埋深与净距 · 按六类管网编码', false, true)
      return sectionAlong([SITE.x - 3, -SITE.z - 17], [SITE.x + 3, -SITE.z + 17], { fly: false })
    }],
    [161, () => {
      leaveUnderground()
      caption('地上城市 · 地下管网', store.synthetic ? '开放地表数据 · 合成管网' : '开放地表数据 · 导入管网', true)
    }],
  ],
]

function interiorCamera () {
  const lobby = exhibitFloorStation(1)
  const office = exhibitFloorStation(3)
  if (!lobby || !office) return {}
  const eye = ({ x, z, floor, yaw, pitch }) => ({
    p: [x, floor + EYE, z],
    q: [x + 10 * Math.cos(yaw), floor + EYE + 10 * Math.tan(pitch), z + 10 * Math.sin(yaw)],
  })
  const door = lobby.hall.entrance()
  return {
    hall: {
      door: eye({ ...lobby, x: door.x, z: door.z }),
      inside: eye({ ...lobby, x: lobby.x + lobby.hall.ux * 2, z: lobby.z + lobby.hall.uz * 2 }),
    },
    office: {
      entry: eye(office),
      screen: eye({ ...office, x: office.x + Math.cos(office.yaw) * .66, z: office.z + Math.sin(office.yaw) * .66 }),
    },
  }
}

function saveScene () {
  return {
    pose: twin.rig.pose(), hour: twin.hour, weather: store.weather, mode: store.mode, tool: store.tool,
    hideUi: store.hideUi, panelOpen: store.panelOpen, tree: store.layerTree, dock: roam.open,
    scene: { ...store.scene }, traffic: { ...store.traffic }, streetCameras: store.streetCameras,
    layers: store.layers.map(l => l.on), sensors: store.sensorKinds.map(s => [s.key, s.on]),
    selection: store.selection, card: store.card, isolation: store.isolation,
    excavation: store.excavation, section: store.section, sectionDraft: store.sectionDraft,
    pit: twin.under.view.pit, lens: twin.under.view.entered, floor: twin.under.view.floor,
    labels: store.labels.filter(l => !l.auto),
    reflection: twin.water.reflectionEnabled, craft: twin.craft?.group.visible,
    inspect: view.inspect?.id, weatherState: twin.weather && {
      cur: { ...twin.weather.cur }, from: { ...twin.weather.from }, to: { ...twin.weather.to },
      kind: twin.weather.kind, k: twin.weather.k,
    },
    height: { ...store.heightLimit }, viewshed: { ...store.viewshed },
  }
}

function resetScene () {
  closeHeightLimit()
  closeViewshed()
  if (store.mode === 'underground') leaveUnderground()
  else { clearExcavation(); clearSelection() }
  setTool('inspect')
  showAllThemes()
}

function restoreScene (saved, moveCamera = true) {
  resetScene()
  const hidden = saved.layers.flatMap((on, i) => on ? [] : [i])
  if (hidden.length) setLayers(hidden, false)
  for (const [key, on] of Object.entries(saved.scene)) setSceneItem(key, on)
  for (const [key, on] of Object.entries(saved.traffic)) setTrafficItem(key, on)
  for (const [key, on] of saved.sensors) setSensorKind(key, on)
  setStreetCameras(saved.streetCameras)
  if (saved.lens) enterUnderground({ ...saved.lens, floor: saved.floor, fly: false })
  if (saved.pit) twin.under.view.cut(saved.pit)
  setTool(saved.tool)
  Object.assign(store, {
    hour: ((saved.hour % 24) + 24) % 24, weather: saved.weather, hideUi: saved.hideUi, mode: saved.mode,
    panelOpen: saved.panelOpen, layerTree: saved.tree, labels: saved.labels, selection: saved.selection,
    card: saved.card, isolation: saved.isolation, excavation: saved.excavation, section: saved.section,
    sectionDraft: saved.sectionDraft,
  })
  if (saved.selection) twin.applySelection({
    [saved.selection.kind]: saved.selection.ids, ...(saved.isolation?.supported ? { buildings: saved.isolation.affectedBuildings } : {}),
  })
  if (saved.isolation?.supported) twin.under.alarm([saved.card?.id ?? FAILED_PIPE], saved.isolation.valves.map(v => v.id))
  twin.setHour(saved.hour)
  if (saved.weatherState) Object.assign(twin.weather, saved.weatherState)
  else twin.setWeather(saved.weather)
  twin.water.reflectionEnabled = saved.reflection
  if (saved.craft != null) twin.craft.show(saved.craft)
  if (saved.inspect != null) twin.setFocus(saved.inspect)
  if (saved.height.active) {
    openHeightLimit()
    Object.assign(store.heightLimit, { ...saved.height, seq: store.heightLimit.seq, loading: false })
    if (saved.height.loading && saved.height.range) void runHeightLimit(saved.height.range)
    else recomputeHeightLimit()
  }
  const { observer, height, yaw, hfov, distance, active } = saved.viewshed
  Object.assign(store.viewshed, { height, yaw, hfov, distance })
  if (active) {
    openViewshed()
    if (observer) setViewshedObserver(observer.x, observer.y)
  }
  if (moveCamera) twin.rig.setView(saved.pose.p, saved.pose.q)
  roam.open = saved.dock
  drawRoute()
}

function clearChapter (run) {
  run.version++
  run.chain = null
  run.wait = null
  closeShowcase()
  run.unStreet?.()
  run.releaseStreet?.()
  run.unStreet = run.releaseStreet = null
  run.visitor = null
  run.interior = false
  run.actor.update({ visitor: {} })
  run.night.stop()
  if (twin.streetCameras?.officeOpen) twin.streetCameras.setWall('office', false)
  twin.water.reflectionEnabled = true
  resetScene()
  weather('clear', true)
}

function activateChapter (run, index) {
  if (run.chapter !== -1) clearChapter(run)
  run.chapter = index
  run.cue = 0
  Object.assign(store.tour, { chapter: index, box: false, place: CHAPTERS[index].place, simulation: false, error: '' })
  store.panelOpen = index === 2
  caption('')
}

function tick (run, t) {
  const index = chapterAt(t)
  if (run.chapter !== index) activateChapter(run, index)
  const version = run.version
  const current = () => session === run && version === run.version
  const entries = BEATS[index]
  while (run.cue < entries.length && entries[run.cue][0] <= t && !run.wait) {
    const [, action] = entries[run.cue++]
    const invoke = () => current() && action(run, current)
    const result = run.chain ? run.chain.then(invoke) : invoke()
    if (result?.then) {
      const task = Promise.resolve(result).catch(() => {
        if (current()) store.tour.error = '这一段的数据暂未载入'
      }).finally(() => {
        if (run.chain === task) run.chain = null
      })
      run.chain = task
    }
  }
  if (run.wait && t !== run.wait.t) t = store.tour.t = run.wait.t
  const h = hourAt(t)
  if (run.hour !== h) {
    run.hour = h
    store.hour = h % 24
    twin.setHour(h)
  }
  const fireworksStart = RIVER_SWIPE[1]
  run.night.update(index === 4 && t > fireworksStart ? 74.5 + t - fireworksStart : 0,
    Math.max(0, Math.min(1, (.08 - twin.engine.sunWorld.y) / .17)))
  store.tour.simulation = run.night.group.visible
  store.tour.box = index === 2 && t >= BOX[0] && t < BOX[1]
  if (index === 5) store.tour.place = store.mode === 'underground' ? 'underground' : 'campus'
  if (showcase.kind === 'comparison') {
    const [from, to] = index === 1 ? STREET_SWIPE : RIVER_SWIPE
    const f = Math.max(0, Math.min(1, (t - from - .22) / (to - from - .58)))
    setComparisonRatio(.85 - .7 * smooth(f))
  }
  const pose = run.camera(t)
  twin.water.reflectionEnabled = !pose.body
  run.interior = !!pose.interior
  run.visitor = pose.body ? {
    body: pose.body, protagonist: run.actor, holdPose: store.tour.paused,
    x: pose.body.x, y: pose.body.feet + EYE, z: pose.body.z,
  } : null
  if (!run.visitor && run.actor.group.visible) run.actor.update({ visitor: {} })
  return pose
}

function step (run, dt) {
  let t = store.tour.t
  if (!store.tour.paused) {
    const wait = run.wait
    if (wait) {
      t = wait.t
      wait.elapsed += dt
      if (wait.ready()) run.wait = null
      else if (wait.failed() || wait.elapsed >= 12) {
        run.wait = null
        store.tour.error ||= '这一段的数据暂未载入'
      }
    } else {
      t = Math.min(TOUR_DURATION, t + dt)
    }
    store.tour.t = t
  }
  const pose = tick(run, t)
  if (t < TOUR_DURATION) return pose
  stopTour()
  return null
}

export function tourPending () {
  const run = session
  return run?.loading?.then(() => run.chain) ?? run?.chain ?? Promise.resolve()
}

export function playTour ({ paused = false } = {}) {
  if (session) return session.loading
  const run = { chapter: -1, version: 0 }
  session = run
  Object.assign(store.tour, { loading: true, paused, duration: TOUR_DURATION, chapter: 0, t: 0, error: '' })
  run.loading = Promise.all([prepareStreet(), twin.protagonist, celebration(twin)]).then(([street, actor, night]) => {
    if (session !== run) return false
    if (!street.commercial) throw new Error('Commercial street did not load')
    run.street = street
    run.camera = createTourCamera(twin.ground, {
      street: street.walkSurface, streetSwipe: street.pose && comparisonPose(twin, 'street', street),
      floor: twin.floorExplorer?.pose(), ...interiorCamera(),
    })
    run.actor = actor
    run.night = night
    closeShowcase()
    run.saved = saveScene()
    resetScene()
    weather('clear', true)
    if (run.saved.inspect != null) twin.setFocus(null)
    if (run.saved.craft) twin.craft.show(false)
    store.layerTree = false
    roam.open = false
    drawRoute()
    store.hideUi = false
    Object.assign(store.tour, { playing: true, loading: false })
    twin.engine.simulationPaused = () => store.tour.paused
    run.release = twin.rig.drive(dt => step(run, dt), {
      visitor: () => run.visitor, nearCap: () => run.interior ? .1 : Infinity, keepController: true,
    })
    const pose = tick(run, 0)
    twin.rig.setView(pose.p, pose.q)
    return true
  }).catch(() => {
    if (session === run) {
      stopTour()
      store.tour.error = '演示素材载入失败，请重试'
    }
    return false
  }).finally(() => { run.loading = null })
  return run.loading
}

export function jumpTourChapter (index) {
  const run = session
  if (!run?.release || !CHAPTERS[index]) return
  activateChapter(run, index)
  store.tour.t = CHAPTERS[index].start
  const pose = tick(run, store.tour.t)
  twin.rig.setView(pose.p, pose.q)
}

export function toggleTourPause () {
  if (store.tour.playing) store.tour.paused = !store.tour.paused
}

export function stopTour (restore = true) {
  const run = session
  if (!run) return
  session = null
  delete twin.engine.simulationPaused
  if (run.saved) clearChapter(run)
  Object.assign(store.tour, { loading: false, playing: false, paused: false, caption: '', box: false, simulation: false, place: null, error: '' })
  if (run.saved) restoreScene(run.saved, restore)
  run.release?.()
}
