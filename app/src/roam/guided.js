// A Guided Tour (CONTEXT.md, ADR-0019): one exhibit script whose legs run in order. Each leg names how the visitor
// moves, what they're told, and what finishes it. The runner only keeps time and asks the world whether a leg is done,
// so it runs on stepped time in a test with a fake world. ui/guided.js is the real world.
//
// world: { begin(leg), done(leg, t) -> bool, end(leg, how) }   how: 'done' | 'skip' | 'stop'
// A leg: { id, kind, title, prompt, confirm?, timeout?, ...whatever its kind needs }
//   confirm   the visitor finishes it with 继续 (or it times out)
//   timeout   seconds after which it moves on by itself, so an unattended exhibit never stalls

import { refOf } from './building-refs.js'

export class GuidedRunner {
  constructor (legs, world, { onChange = () => {} } = {}) {
    this.legs = legs
    this.world = world
    this.onChange = onChange
    this.index = -1
    this.t = 0
    this.state = 'idle'          // idle | running | paused | finished | stopped
    this.confirmed = false
  }

  get leg () { return this.legs[this.index] ?? null }

  start () {
    this.index = -1
    this.state = 'running'
    this._next(null)
  }

  // Paused counts as on the leg: the clock stops, so a leg's timeout cannot push the visitor on while they are stopped.
  // What a leg does with the world (a flight, a walk) is the world's own; pause()/resume() tell it (ui/guided.js freezes
  // those, because a runner cannot stop a flight it never started).
  step (dt) {
    if (this.state !== 'running') return
    const leg = this.leg
    this.t += dt
    const finished = leg.confirm ? this.confirmed : this.world.done(leg, this.t)
    if (finished || (leg.timeout && this.t >= leg.timeout)) this._next('done')
  }

  pause () {
    if (this.state !== 'running') return false
    this.state = 'paused'
    this.onChange(this)
    return true
  }

  resume () {
    if (this.state !== 'paused') return false
    this.state = 'running'
    this.onChange(this)
    return true
  }

  // The visitor's 继续 on a leg that waits for it. Not while paused: a stopped tour cannot be answered for.
  confirm () {
    if (this.state === 'running' && this.leg?.confirm) this.confirmed = true
  }

  // Skip and stop are exits, and an exit is always allowed, paused or not. Skipping is also a start: it begins the next leg,
  // whose camera setup is motion of its own, so a paused tour that skips goes on running rather than frozen on a leg that
  // is still flying into place.
  skip () {
    if (!this.running && this.state !== 'paused') return
    if (this.state === 'paused') this.state = 'running'
    this._next('skip')
  }

  stop () {
    if (!this.running && this.state !== 'paused') return
    this.world.end(this.leg, 'stop')
    this.state = 'stopped'
    this.onChange(this)
  }

  get running () { return this.state === 'running' }

  _next (how) {
    if (this.leg && how) this.world.end(this.leg, how)
    this.index++
    this.t = 0
    this.confirmed = false
    if (this.index >= this.legs.length) {
      this.state = 'finished'
      this.onChange(this)
      return
    }
    this.onChange(this)
    this.world.begin(this.leg)
  }
}

// Campus places, from the Footprints (scripts reproduce them: docs/proof/iter2). Scene coordinates.
const SITE = { x: -2112, z: 1548 }                       // where the Tour's excavation is
const WALK_FROM = { x: -2141.0, z: 1459.2 }              // 75 m north of the goal, at least 8 m from any wall on the way
const WALK_TO = { x: -2141.0, z: 1534.2 }                // in front of 中文堂
const ZHONGWEN_REF = 'w301319400'     // 中文堂, by OSM ref (roam/building-refs.js): the footprint id moves with the crop

// The default script: river and skyline from the air, the one street, then the Campus walk, a building, and under the road.
// Link 2835, left sidewalk, the same band the street layer walks. Not the campus walk.
const STREET_FROM = { x: 1260.0439017823005, z: -772.0058058934401, yaw: 2.413861214051245 }
const STREET_TO = { x: 1062.4074610164157, z: -640.9675832865656, yaw: 2.583699523613893, r: 6 }

export const GUIDED_TOUR = [
  {
    id: 'aerial', kind: 'aerial', route: 'guided',
    title: '空中 · 珠江与天际线',
    prompt: '乘观光飞行器沿珠江飞过猎德大桥和海心桥，环绕广州塔，再从双塔之间穿过。拖动可以环视。',
  },
  {
    id: 'street', kind: 'street', from: STREET_FROM, goal: STREET_TO,
    title: '步行 · 猎德西浦大街',
    prompt: '按 W 向前走，走进前方的发光圈。拖动鼠标转头，按住 Shift 跑。',
    timeout: 180,
  },
  {
    id: 'walk', kind: 'walk', from: { ...WALK_FROM, yaw: Math.PI / 2 }, goal: { ...WALK_TO, r: 5 },
    title: '步行 · 中山大学南校园',
    prompt: '按 W 向前走，走进前方的发光圈。拖动鼠标转头，按住 Shift 跑。',
    timeout: 120,
  },
  {
    id: 'inspect', kind: 'inspect', ref: ZHONGWEN_REF, get building () { return refOf(ZHONGWEN_REF) }, confirm: true, timeout: 60,
    title: '建筑查看 · 中文堂',
    // 中文堂 has a hall (ADR-0023): say so here, where the top bar already offers 进入大厅.
    prompt: '拖动绕楼一圈，滚轮推近，Q / E 上下。这栋楼能走进去：点上方的「进入大厅」。看完点「继续」。',
  },
  {
    id: 'below', kind: 'below', confirm: true, timeout: 60,
    // At the cut's west end, 0.8 m back and between two guard-rail posts, looking along it: the Pipes run away from the
    // visitor, as in a trench, instead of crossing close in front. Further back, or looking more steeply, the rail hides
    // them (pit.js: rail 0.5 m out, 1.47 m high; posts every 2.4 m on this end).
    stand: { x: SITE.x - 18.52, z: SITE.z + 3.44, yaw: -0.12, pitch: -0.42 },
    cut: { x: SITE.x, y: -SITE.z, hx: 18, hz: 12, angle: -0.12 },
    title: '地下 · 路面开挖',
    prompt: '脚下是校园管网。坑里的管线按真实埋深和管径显示，土层为示意。看完点「继续」。',
  },
  {
    id: 'rise', kind: 'rise',
    title: '升空',
    prompt: '导览结束，可以继续自由漫游。',
  },
]
