<script setup>
import { computed } from 'vue'
import Bars from './Bars.vue'
import { clearExcavation, selectPipes, setDepthScale, setLayer, store } from '../store.js'
import { READINGS } from '../card-fields.js'

const boxStats = computed(() => store.selection?.kind === 'pipes' && store.selection.source === 'box' ? store.selection.stats : null)
// The figures describe what can be seen: a box, or else only the Utility Layers switched on. Each layer's row keeps its own
// length while it's off, so switching it back on is a known quantity.
const shown = computed(() => boxStats.value || store.pipeVisible || store.pipeTotals)
const rowStats = computed(() => boxStats.value || store.pipeTotals)
const someHidden = computed(() => store.layers.some(l => !l.on))
const match = computed(() => store.selection?.match)
const maxLayer = computed(() => Math.max(...(rowStats.value?.byLayer || []).map(l => l.length), 1))

const layerRows = computed(() => store.layers.map((l, i) => {
  const s = rowStats.value?.byLayer?.[i] || { length: 0, count: 0 }
  return { ...l, i, length: s.length, count: s.count, active: match.value === `l:${l.key}` }
}))
const dnItems = computed(() => (shown.value?.byDn || []).map(b => ({
  key: `${b.lo}`, lo: b.lo, hi: b.hi, label: b.hi >= 3000 ? `${b.lo}+` : `≤${b.hi}`, value: b.length, active: match.value === `d:${b.lo}`,
})))
const matItems = computed(() => (shown.value?.byMaterial || []).slice(0, 6).map(m => ({
  key: m.key, label: m.key, value: m.length, active: match.value === `m:${m.key}`,
})))
const readings = computed(() => store.readings)
// One row per sensor kind (server/network.mjs, SENSOR_KINDS), shown while that kind is switched on in 模拟传感. Units and
// figures as a sensor's card gives them (card-fields.js).
const READING_ROWS = [
  { key: 'waterPressureMPa', zh: '给水压力' },
  { key: 'stormFillPct', zh: '雨水充满度' },
  { key: 'sewerFlowM3h', zh: '污水流量' },
  { key: 'gasPressureKPa', zh: '燃气压力' },
].map(r => ({ ...r, ...READINGS[r.key] }))
const readingRows = computed(() => READING_ROWS.filter(r => store.sensorKinds.find(k => k.reading === r.key)?.on ?? true))
const showSpark = computed(() => readingRows.value.some(r => r.key === 'waterPressureMPa'))

function pickLayer (r) { selectPipes({ layers: [r.key] }, `${r.zh} · ${r.length} km`, `l:${r.key}`, r.zh) }
function pickDn (i) { selectPipes({ dnMin: i.lo, dnMax: i.hi }, `管径 ${i.label} · ${i.value} km`, `d:${i.lo}`, `管径 ${i.label}`) }
function pickMat (i) { selectPipes({ material: i.key }, `${i.key} · ${i.value} km`, `m:${i.key}`, i.key) }

const spark = computed(() => {
  const h = store.readingHistory
  if (h.length < 2) return ''
  const a = Math.min(...h); const b = Math.max(...h)
  return h.map((v, i) => `${(i / 59 * 100).toFixed(1)},${(16 - (v - a) / Math.max(b - a, 1e-3) * 14).toFixed(1)}`).join(' ')
})
</script>

<template>
  <div v-if="shown" class="panel-body">
    <div class="kpis">
      <div class="kpi">
        <div class="kpi-num">{{ shown.lengthKm.toLocaleString(undefined, { maximumFractionDigits: 1 }) }}<small>km</small></div>
        <div class="kpi-lab">{{ boxStats ? '框内管线' : someHidden ? '显示中的管线' : '管线总长' }}<span v-if="store.synthetic" class="tag tag-syn">合成</span></div>
      </div>
      <div class="kpi">
        <div class="kpi-num">{{ shown.count.toLocaleString() }}</div>
        <div class="kpi-lab">管段<span v-if="store.synthetic" class="tag tag-syn">合成</span></div>
      </div>
    </div>

    <section class="block">
      <header class="block-head"><h3>管线分层</h3><span class="hint">开关控制显示，点行选中</span></header>
      <ul class="layers">
        <li v-for="r in layerRows" :key="r.key" :class="{ off: !r.on, active: r.active }">
          <button class="sw" role="switch" :aria-checked="r.on" :aria-label="`显示${r.zh}`" :style="{ '--c': r.color }" @click="setLayer(r.i, !r.on)"><i /></button>
          <button class="row" :disabled="!r.on" @click="pickLayer(r)">
            <span class="name">{{ r.zh }}</span>
            <span class="track"><i :style="{ width: (r.length / maxLayer * 100) + '%', background: r.color }" /></span>
            <span class="val">{{ r.length.toFixed(1) }}<small>km</small></span>
          </button>
        </li>
      </ul>
      <div class="depthscale" title="只影响 X 光视图，让分层看得清。开挖和断面始终是真实比例。">
        <span>埋深放大</span>
        <div class="seg" role="group" aria-label="埋深放大倍数">
          <button v-for="k in [1, 2, 4, 8]" :key="k" :class="{ on: store.depthScale === k }" @click="setDepthScale(k)">{{ k }}×</button>
        </div>
        <small>仅 X 光视图</small>
      </div>
    </section>

    <Bars title="管径（DN，mm）" :prov="store.synthetic ? '合成' : ''" :items="dnItems" unit="km" :height="104" @pick="pickDn" />
    <Bars title="材质" :prov="store.synthetic ? '合成' : ''" :items="matItems" unit="km" horizontal :height="136" @pick="pickMat" />

    <section v-if="readings && readingRows.length" class="block">
      <header class="block-head"><h3>运行读数</h3><span class="tag tag-sim">模拟</span></header>
      <dl class="readings">
        <div v-for="r in readingRows" :key="r.key"><dt>{{ r.zh }}</dt><dd>{{ r.fmt(readings[r.key]) }}<small>{{ r.unit }}</small></dd></div>
      </dl>
      <svg v-if="spark && showSpark" class="spark" viewBox="0 0 100 18" preserveAspectRatio="none" role="img" aria-label="给水压力的最近读数">
        <polyline :points="spark" fill="none" stroke="#3ea6ff" stroke-width="1" vector-effect="non-scaling-stroke" />
      </svg>
    </section>

    <section v-if="store.excavation" class="block">
      <header class="block-head">
        <h3>{{ store.excavation.section ? '断面开挖' : '开挖' }}</h3>
        <button class="link" @click="clearExcavation">回填</button>
      </header>
      <p class="note">
        {{ store.excavation.section ? `长 ${(store.excavation.hx * 2).toFixed(0)} m，穿过 ${store.excavation.count} 条管线` : `${(store.excavation.hx * 2).toFixed(0)} × ${(store.excavation.hz * 2).toFixed(0)} m，深 ${store.excavation.depth.toFixed(1)} m，范围内 ${store.excavation.count} 条管线。土层为示意。` }}
      </p>
    </section>
  </div>
</template>
