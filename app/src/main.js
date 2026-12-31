import { createApp } from 'vue'
import App from './ui/App.vue'
import './ui/style.css'
import * as ui from './ui/store.js'
import * as tour from './ui/tour.js'
import * as roamer from './ui/roam.js'
import * as views from './ui/views.js'
import * as guidedUi from './ui/guided.js'
import * as stories from './ui/stories.js'
import * as showcase from './ui/showcase.js'
import { bindTwin, loadOverview, startReadings, store } from './ui/store.js'
import { Twin } from './twin.js'
import { markCorridor, markVisualFacades } from './materials/building.js'
import { refOf } from './roam/building-refs.js'
import { corridorIds, corridorLife } from './roam/corridor.js'
import { GUIDED_TOUR } from './roam/guided.js'
import { AERIAL_ROUTES } from './roam/aerial.js'
import { bindViewshedStatus } from './ui/viewshed-tool.js'
import { applyBoot, bootEffects } from './ui/motion.js'

const params = new URLSearchParams(location.search)

// Places that orient a viewer. Coordinates are from the data itself (see features/buildings.json). A building's name goes
// when buildings are switched off (Scene Base Theme); the Campus's stays.
const PLACES = [
  { text: '广州塔', x: 423.6, y: 470, z: 219.8, maxDist: 9000, building: true },
  { text: '周大福金融中心', x: 574.3, y: 540, z: -1015.4, maxDist: 9000, building: true },
  { text: '广州国际金融中心', x: 293.4, y: 450, z: -1024.5, maxDist: 9000, building: true },
  { text: '广州大剧院', x: 179.2, y: 60, z: -749.3, maxDist: 2600, building: true },
  { text: '广东省博物馆', x: 656.8, y: 55, z: -683.7, maxDist: 2600, building: true },
  { text: '中山大学南校园', x: -2248, y: 70, z: 1290, maxDist: 7000 },
].map(p => ({ ...p, kind: 'place' }))

async function boot () {
  const canvas = document.getElementById('gl')
  const twin = new Twin(canvas, {
    quality: params.get('q') || 'high',
    pixelRatio: params.has('pr') ? +params.get('pr') : undefined,
    manual: params.has('manual'),
  })
  bindTwin(twin)
  window.__twin = twin
  window.__ui = ui              // the capture scripts drive the same store calls the Cockpit uses
  window.__tour = tour
  window.__roam = roamer
  window.__views = views
  window.__guided = guidedUi
  window.__stories = stories
  window.__showcase = showcase
  const app = createApp(App)
  const loader = createLoader()
  loader.update('正在启动', 0.02)
  await twin.init((text, p) => loader.update(text, p))
  showcase.bindShowcase(twin)
  twin.rig.onDrop = views.dropped
  views.bindViewRouteStop(roamer.stopRoute)
  roamer.bindRoamNavigation(() => {
    guidedUi.stopGuided()
    views.leaveAll()
  })
  bindViewshedStatus(twin.viewshed)
  // The checks written for first person say so; and with no model loaded there's nobody to follow.
  if (params.get('view') === 'first' || !twin.protagonist) views.view.third = false
  if (params.has('perf')) { twin.enablePerf(); store.perf = true }
  // The demo corridor gets the detailed façade (ADR-0021); ?corridor=0 turns that off, for comparison. Its streets have the
  // most Pedestrians either way (ADR-0024).
  const corridor = corridorIds(twin.ground, GUIDED_TOUR, [AERIAL_ROUTES.river, AERIAL_ROUTES.guided])
  if (params.get('corridor') !== '0') markCorridor(corridor)
  if (params.get('visualSample') === '1') {
    const { visualFacadeRefs } = await import('./layers/next-street-prototype.js')
    markVisualFacades(visualFacadeRefs.map(([ref, use]) => [refOf(ref), use]))
  }
  twin.traffic?.sim.setLife(corridorLife(twin.ground, corridor))
  loader.update('正在载入统计', 0.97)
  await loadOverview()
  store.labels = [...PLACES]
  roamer.restore()
  // The Tour is one way in, not the way in: an ordinary visit opens the Roam tools only on a comfortable width.
  // Reduced motion holds tour and guided for the existing buttons, and arms a roam already paused.
  const plan = applyBoot({
    innerWidth,
    tour: params.has('tour'),
    roam: params.has('roam'),
    guided: params.has('guided'),
    reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  })
  roamer.roam.open = plan.dockOpen
  app.mount('#app')
  startReadings()
  await twin.start()
  if (params.get('visualSample') === '1') {
    const sampleView = params.get('sampleView')
    if (sampleView === 'bridge') {
      twin.setHour(store.hour = 10.25)
      twin.rig.setView([-568, 5.25, -430], [-541, 2.7, -414.5])
    } else if ((sampleView === 'street' || sampleView === 'street-dusk') && twin.ground.sampleStreet) {
      const segment = twin.nextStreet?.commercial
      if (sampleView === 'street-dusk') twin.setHour(store.hour = 18.56)
      const p = twin.ground.sampleStreet.pose(segment?.start ?? 63)
      await views.enterWalk({ x: p.x, z: p.z, yaw: Math.atan2(p.tz, p.tx), fly: false })
    } else if (sampleView === 'person') {
      await views.enterWalk({ x: -2141, z: 1492, yaw: Math.PI / 2, fly: false })
    }
    if (sampleView) twin.engine.renderFrame(0)
  }
  store.syntheticStreet = !!twin.nextStreet?.commercial
  store.ready = true
  loader.remove()
  window.__ready = true
  for (const effect of bootEffects(plan)) {
    if (effect === 'playTour') tour.playTour()
    else if (effect === 'holdTour') tour.playTour({ paused: true })
    else if (effect === 'playRoute') roamer.playRoute()
    else if (effect === 'pauseRoute') roamer.pauseRoute()
    else if (effect === 'startGuided') guidedUi.startGuided()
  }
}

// App.vue's handlers need the scene to exist, so loading is shown by this small element until it does.
function createLoader () {
  const el = document.createElement('div')
  el.className = 'loader'
  el.innerHTML = '<div class="loader-box"><h1>CityBrain Twin</h1><p></p><div class="bar"><i></i></div></div>'
  document.body.append(el)
  const p = el.querySelector('p')
  const bar = el.querySelector('.bar i')
  return {
    update (text, v) { p.textContent = text; bar.style.width = `${v * 100}%` },
    fail (text) { p.textContent = text; el.querySelector('.bar').remove() },
    remove () { el.remove() },
  }
}

boot().catch(err => {
  console.error(err)
  window.__bootError = String(err?.stack || err)
  const el = document.querySelector('.loader') || document.body.appendChild(Object.assign(document.createElement('div'), { className: 'loader', innerHTML: '<div class="loader-box"><h1>CityBrain Twin</h1><p></p></div>' }))
  el.querySelector('p').textContent = `启动失败：${err?.message || err}。请确认服务已启动，然后刷新页面。`
  el.querySelector('.bar')?.remove()
})
