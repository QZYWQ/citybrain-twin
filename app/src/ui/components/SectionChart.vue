<script setup>
// Cross-Section at true scale: drawn in metres, so a DN1200 main really is that much bigger than a DN100.
import { computed } from 'vue'
import { clearExcavation, showPipe, store } from '../store.js'

const sec = computed(() => store.section)
const colorOf = k => store.layers.find(l => l.key === k)?.color || '#fff'

const view = computed(() => {
  const s = sec.value
  if (!s) return null
  const W = 720; const H = 150; const padL = 44; const padB = 22; const padT = 16
  const maxD = Math.max(5, ...s.hits.map(h => h.depth + h.dn / 1000 + 0.6))
  const sx = (W - padL - 8) / Math.max(s.length, 1)
  const sy = (H - padT - padB) / maxD
  // One scale for both axes when the line is short; otherwise circles get a readable minimum and say so.
  const unit = Math.min(sx, sy)
  const ticks = []
  for (let d = 0; d <= maxD; d += maxD > 8 ? 2 : 1) ticks.push({ d, y: padT + d * sy })
  const xticks = []
  const step = s.length > 200 ? 50 : s.length > 80 ? 20 : 10
  for (let a = 0; a <= s.length; a += step) xticks.push({ a, x: padL + a * sx })
  const circles = s.hits.map((h) => ({
    ...h,
    cx: padL + h.at * sx,
    cy: padT + (h.depth + h.dn / 2000) * sy,
    r: Math.max(h.dn / 2000 * unit, 3),
    color: colorOf(h.layer),
    scaled: h.dn / 2000 * unit >= 3,
  }))
  return { W, H, padL, padT, padB, ticks, xticks, circles, sy, sx }
})
const issues = computed(() => sec.value?.clearanceIssues?.filter(i => view.value.circles.some(c => c.pipe === i.a) && view.value.circles.some(c => c.pipe === i.b)) || [])
</script>

<template>
  <section v-if="sec" class="sectionbox">
    <header class="block-head">
      <h3>横断面<span v-if="store.synthetic" class="tag tag-syn">合成</span></h3>
      <span class="hint">长 {{ sec.length.toFixed(0) }} m · {{ sec.hits.length }} 条管线<span v-if="issues.length"> · <b class="warn">⚠ {{ issues.length }} 处净距不足</b></span></span>
      <button class="link" @click="clearExcavation">关闭并回填</button>
    </header>
    <svg v-if="view" :viewBox="`0 0 ${view.W} ${view.H}`" role="img" aria-label="沿所画直线的管线横断面">
      <line :x1="view.padL" :x2="view.W - 8" :y1="view.padT" :y2="view.padT" class="ground" />
      <text :x="view.padL + 4" :y="view.padT - 5" class="axis">地面</text>
      <g v-for="t in view.ticks" :key="t.d">
        <line v-if="t.d > 0" :x1="view.padL" :x2="view.W - 8" :y1="t.y" :y2="t.y" class="grid" />
        <text :x="view.padL - 6" :y="t.y + 3" text-anchor="end" class="axis">{{ t.d }} m</text>
      </g>
      <text v-for="t in view.xticks" :key="t.a" :x="t.x" :y="view.H - 6" text-anchor="middle" class="axis">{{ t.a }}</text>
      <g v-for="c in view.circles" :key="`${c.pipe}-${c.at}`" class="pipe" role="button" tabindex="0" :aria-label="`${c.layerZh} DN${c.dn}，${c.material}，埋深 ${c.depth} m，选择`" @click="showPipe(c.pipe)" @keydown.enter.prevent="showPipe(c.pipe)" @keydown.space.prevent="showPipe(c.pipe)">
        <circle :cx="c.cx" :cy="c.cy" :r="c.r" :fill="c.color" fill-opacity="0.35" :stroke="c.color" stroke-width="1.4" />
        <title>{{ c.layerZh }} DN{{ c.dn }}，{{ c.material }}，埋深 {{ c.depth }} m</title>
      </g>
    </svg>
    <ul class="legend legend-row">
      <li v-for="l in store.layers.filter(x => sec.hits.some(h => h.layer === x.key))" :key="l.key"><i :style="{ background: l.color }" />{{ l.zh }}</li>
    </ul>
  </section>
</template>
