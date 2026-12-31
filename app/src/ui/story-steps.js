// The two Business Stories (CONTEXT.md) as steps, and what a click in the 3D scene does to them. Each step can be shown from
// the story panel (panel to 3D) or reached by clicking in the scene what the step before lit up (3D to panel). Pure: the
// runner is ui/stories.js.
import { junctionNow } from '../sim/junctions.js'

export const STORIES = {
  burst: {
    zh: '爆管处置',
    blurb: '告警 → 定位爆点 → 关阀 → 停水范围和受影响的楼 → 处置面板',
    steps: [
      { key: 'alarm', zh: '告警', prompt: '地下管网里闪红的是告警管段。点它，或点「下一步」定位爆点。' },
      { key: 'locate', zh: '定位爆点', prompt: '爆点在这根管段中部。点场景里的「爆管点」，或点「下一步」查要关的阀门。' },
      { key: 'valves', zh: '关阀', prompt: '沿管网拓扑找出要关的阀门。点场景里任一「关阀」标签，或点「下一步」看停水范围。' },
      { key: 'outage', zh: '停水范围和受影响的楼', prompt: '亮起的是停水管段和受影响的楼。点任一亮起的管段或楼，或点「下一步」到处置面板。' },
      { key: 'response', zh: '处置面板', prompt: '要关的阀门、停水范围和受影响的楼汇总在左侧卡片。管网是合成的，结果只作演示。' },
    ],
  },
  junction: {
    zh: '路口拥堵',
    blurb: '交通图层 → 拥堵路口 → 路口箱和信号状态 → 卡片',
    steps: [
      { key: 'traffic', zh: '交通图层', prompt: '交通图层已打开，圈出的是画面附近此刻仿真里排队最多的路口。点一个圈，或在下面选一个。' },
      { key: 'jam', zh: '拥堵路口', prompt: '面板写着这个路口此刻的排队。点场景里的这个路口，或点「下一步」看路口箱和信号。' },
      { key: 'box', zh: '路口箱和信号状态', prompt: '圈出的是路口箱，每条进口道标了此刻的灯色和排队。点这个路口，或点「下一步」看卡片。' },
      { key: 'card', zh: '卡片', prompt: '路口卡片在左侧，每个字段标了开放、合成或模拟。' },
    ],
  },
}

// What a click in the scene does during a story: { index, focus } for the step it leads to, or null when what was clicked
// isn't one of the things the current step lit up.
// pick: { type: 'pipe' | 'building' | 'alarm' | 'burst' | 'valve' | 'junction', id }
// ctx, burst: { pipe, valves: Set, outage: Set, affected: Set }; junction: { top: Set, junction }
export function stepAfterPick (key, index, pick, ctx) {
  if (!pick) return null
  if (key === 'burst') {
    const failed = (pick.type === 'pipe' && pick.id === ctx.pipe) || pick.type === 'alarm'
    if (index === 0 && failed) return { index: 1, focus: ctx.pipe }
    if (index === 1 && (pick.type === 'burst' || failed)) return { index: 2, focus: null }
    if (index >= 2 && pick.type === 'valve' && ctx.valves.has(pick.id)) return { index: Math.max(index, 3), focus: pick.id }
    const out = (pick.type === 'pipe' && ctx.outage.has(pick.id)) || (pick.type === 'building' && ctx.affected.has(pick.id))
    if (index >= 3 && out) return { index: 4, focus: pick }
    return null
  }
  if (key === 'junction' && pick.type === 'junction') {
    if (index === 0) return ctx.top.has(pick.id) ? { index: 1, focus: pick.id } : null
    if ((index === 1 || index === 2) && pick.id === ctx.junction) return { index: index + 1, focus: pick.id }
  }
  return null
}

// The junctions backed up most at this moment in the traffic simulation (CONTEXT.md, Congestion): by cars queued, then by
// the longest queue. Only those with someone queued. facts: junctionFacts of every junction to rank.
export function rankCongestion (sim, facts, n = 5) {
  return facts.map(j => ({ id: j.id, ...junctionNow(sim, j) }))
    .filter(r => r.queued > 0)
    .sort((a, b) => b.queued - a.queued || b.longest - a.longest)
    .slice(0, n)
}

// Which side of a junction an approach comes in from, by the way its cars travel at the stop line. Scene axes: x east, z south.
const SIDES = ['北', '东', '南', '西']
export function approachSide (dx, dz) {
  const travel = Math.atan2(dx, -dz)                     // clockwise from north
  const from = travel + Math.PI
  return SIDES[((Math.round(from / (Math.PI / 2)) % 4) + 4) % 4]
}
