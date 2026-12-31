<script setup>
import { computed } from 'vue'
import Bars from './Bars.vue'
import { presentShownFloorArea } from '../floor-area.js'
import { selectBuildings, store } from '../store.js'

const SRC_ZH = { tagged: 'OSM 标注', levels: 'OSM 层数', curated: '人工校订', model: '模型估算', estimate: '规则估算' }
const SRC_COLOR = { model: '#7c8c96', estimate: '#4f5c64', levels: '#9fd8ea', tagged: '#e9fbff', curated: '#ffd8a0' }
const base = computed(() => store.overview?.buildings)
const boxStats = computed(() => store.selection?.kind === 'buildings' && store.selection.source === 'box' ? store.selection.stats : null)
const shown = computed(() => boxStats.value || base.value)
const area = computed(() => presentShownFloorArea(boxStats.value, base.value))
const match = computed(() => store.selection?.match)

const funcItems = computed(() => (shown.value?.byFunction || []).map(f => ({
  key: f.key, label: f.zh, value: f.count, active: match.value === `f:${f.key}`,
})))
const heightItems = computed(() => (shown.value?.byHeight || []).map(h => ({
  key: `${h.lo}-${h.hi}`, lo: h.lo, hi: h.hi, label: h.hi >= 1000 ? `${h.lo}+` : `${h.lo}-${h.hi}`, value: h.count, active: match.value === `h:${h.lo}`,
})))
const sources = computed(() => {
  const s = base.value?.heightSources || {}
  const total = Object.values(s).reduce((a, b) => a + b, 0) || 1
  return Object.entries(s).map(([k, v]) => ({ k, zh: SRC_ZH[k] || k, v, pct: v / total * 100 })).sort((a, b) => b.v - a.v)
})

function pickFunc (i) { selectBuildings({ func: i.key }, `${i.label} · ${i.value.toLocaleString()} 栋`, `f:${i.key}`) }
function pickHeight (i) { selectBuildings({ hmin: i.lo, hmax: i.hi }, `高度 ${i.label} m · ${i.value.toLocaleString()} 栋`, `h:${i.lo}`) }
</script>

<template>
  <div v-if="base && !store.scene.buildings" class="panel-body">
    <p class="note">建筑已关闭。打开图层里的「场景底板 · 建筑」后，这里显示建筑统计。</p>
  </div>
  <div v-else-if="base" class="panel-body">
    <div class="kpis">
      <div class="kpi">
        <div class="kpi-num">{{ shown.count.toLocaleString() }}</div>
        <div class="kpi-lab">{{ boxStats ? '框内建筑（栋）' : '建筑（栋）' }}</div>
      </div>
      <div class="kpi">
        <div v-if="area.showValue" class="kpi-num">{{ area.text }}<small>{{ area.unit }}</small></div>
        <div v-else class="kpi-num">{{ area.mark }}</div>
        <div class="kpi-lab">建筑面积<span v-if="area.showValue" :class="area.provClass">{{ area.prov }}</span></div>
      </div>
    </div>
    <p v-if="area.note" class="note">{{ area.note }}</p>
    <Bars title="建筑功能" :items="funcItems" unit="栋" horizontal :height="172" note="点击条形在场景中高亮。部分功能由用地类型推断。" @pick="pickFunc" />
    <Bars title="高度分布（m）" :items="heightItems" unit="栋" :height="112" @pick="pickHeight" />
    <section class="block">
      <header class="block-head"><h3>高度从哪来</h3></header>
      <div class="stack" role="img" aria-label="建筑高度来源的占比">
        <i v-for="s in sources" :key="s.k" :style="{ width: Math.max(s.pct, 0.6) + '%', background: SRC_COLOR[s.k] }" :title="`${s.zh} ${s.v.toLocaleString()} 栋`" />
      </div>
      <ul class="legend">
        <li v-for="s in sources" :key="s.k"><i :style="{ background: SRC_COLOR[s.k] }" />{{ s.zh }}<b>{{ s.pct < 1 ? s.pct.toFixed(1) : s.pct.toFixed(0) }}%</b></li>
      </ul>
      <p v-if="store.heightModel" class="note">模型留出验证：中位误差 {{ store.heightModel.median_abs_err_m }} m，平均误差 {{ store.heightModel.mae_m }} m（n={{ store.heightModel.n_validation.toLocaleString() }}）</p>
    </section>
  </div>
</template>
