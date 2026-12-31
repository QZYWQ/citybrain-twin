import { shared } from '../materials/building.js'
import { NightCelebration } from './night-celebration.js'

export const COMPARISONS = Object.freeze({
  street: { title: '猎德街区焕新', left: '原状 · 开放', right: '烟火示范 · 合成', detail: '木棉落花 · 模拟' },
  river: { title: '珠江昼夜光影', left: '午后晴空 · 16:20', right: '珠江夜景与烟花 · 20:30 模拟' },
})
export function comparisonPose (world, mode, street) {
  if (mode === 'river') return { p: [1660, 185, 700], q: [400, 157, -104] }
  const { ground } = world
  const a = street.pose(183, -6.5)
  const b = street.pose(146, 9.5)
  return { p: [a.x, ground.heightAt(a.x, a.z) + 11.5, a.z], q: [b.x, ground.heightAt(b.x, b.z) + 3.4, b.z] }
}

export const swipeRatio = value => Math.max(.05, Math.min(.95, value))
const CLEAR = { fog: 0, rain: 0, snow: 0, over: 0, wet: 0, surf: 0 }
const dateOf = hour => new Date(Date.UTC(2026, 9, 20) + (hour - 8) * 3600000)

export function withComparisonState (items, draw) {
  const previous = items.map(([owner, key]) => owner[key])
  try {
    for (const [owner, key, value] of items) owner[key] = value
    return draw()
  } finally {
    items.forEach(([owner, key], i) => { owner[key] = previous[i] })
  }
}

export class SwipeComparison {
  constructor (world) {
    this.world = world
    this.mode = null
    this.ratio = .5
    this.environment = [null, null]
    this.dates = [dateOf(16 + 1 / 3), dateOf(20.5)]
  }

  setMode (mode, street) {
    if (!Object.hasOwn(COMPARISONS, mode)) return
    const { world } = this
    this.mode = mode
    this.street = street
    this.nightStart = null
    if (mode === 'river' && !this.night) {
      this.night = new NightCelebration(world.engine.scene, {
        mirror: world.water.material.uniforms.uCelebration,
        tower: world.hero.material.userData.celebration,
      })
    }
  }

  pose () {
    return comparisonPose(this.world, this.mode, this.street)
  }

  apply = (index, draw) => {
    const { world, mode, street } = this
    const groups = [world.city.buildings.group, world.trees?.group, world.street?.group]
      .filter(Boolean).map(group => [group, 'visible', true])
    if (mode === 'street') {
      const layer = world.nextStreet
      const render = index === 0
        ? () => this.withLight(0, draw)
        : () => this.withLight(0, () => {
            const t = world.engine.simTime
            if (street !== layer) street.update({ dt: Math.min(.1, t - (this.streetTime ?? t)) })
            this.streetTime = t
            return street.withPreview(draw)
          })
      return withComparisonState(groups, () => layer && (index === 0 || layer !== street) ? layer.withOriginal(render) : render())
    }
    groups.push([world.water, 'reflectionEnabled', true])
    if (world.boats) groups.push([world.boats.group, 'visible', true])
    return withComparisonState(groups, () => this.withLight(index, draw))
  }

  withLight (index, draw) {
    const w = this.world
    const e = w.engine
    const night = this.night
    const previous = { date: e.date, night: shared.uNight.value, env: e.envRT, sun: e._envSun, dirty: e.envDirty, visible: e.scene.environment }
    const cues = night ? [night.group.visible, night.clock.value, night.mirror.value, night.tower.value] : null
    const environmentGround = e.envGroundMat?.color.clone()
    const sky = () => {
      e.updateSky()
      shared.uNight.value = Math.max(0, Math.min(1, (.08 - e.sunWorld.y) / .17))
    }
    const light = (weather) => {
      e.updateFill(shared.uNight.value, weather.over)
      w.weather.apply(e.simTime, weather)
      w.water.update()
      w.nightSky.update(e.camera)
    }
    try {
      e.date = this.dates[index]
      sky()
      light(CLEAR)
      const env = this.environment[index]
      if (env) { e.envRT = env.rt; e.scene.environment = env.rt.texture }
      else {
        e.envRT = null
        e._envSun = null
        e.envDirty = true
        e.updateEnvironment()
        this.environment[index] = { rt: e.envRT }
      }
      if (night) {
        if (index === 1) this.nightStart ??= e.simTime
        night.update(index === 1 ? 74.5 + (4.3 + e.simTime - this.nightStart) % 11.8 : 0, shared.uNight.value)
      }
      return draw()
    } finally {
      if (night) [night.group.visible, night.clock.value, night.mirror.value, night.tower.value] = cues
      Object.assign(e, { date: previous.date, envRT: previous.env, _envSun: previous.sun, envDirty: previous.dirty })
      e.scene.environment = previous.visible
      if (environmentGround) e.envGroundMat.color.copy(environmentGround)
      e.updateSky()
      shared.uNight.value = previous.night
      light(w.weather.cur)
    }
  }

  close () {
    this.mode = null
    this.world.engine.setSwipe(null)
    for (const env of this.environment) env?.rt.dispose()
    this.environment = [null, null]
    this.world.engine.shadowDirty = true
  }
}
