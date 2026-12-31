<script setup>
// Height-Limit Analysis's panel (slice 4, ADR-0033): the one typed Height Limit, the count by Provenance, the largest
// Overrun, and the over-limit buildings. Clicking a row is the same as clicking that building in the scene.
import { computed } from 'vue'
import { MAX_ROWS } from '../height-limit.js'
import { closeHeightLimit, setHeightLimitValue } from '../height-limit-tool.js'
import { showBuilding, store } from '../store.js'

const TAG = { 开放: 'tag tag-open', 合成: 'tag tag-syn' }
const h = computed(() => store.heightLimit)
const r = computed(() => h.value.result)
const rows = computed(() => (r.value?.ok ? r.value.over.rows.slice(0, MAX_ROWS) : []))
const rest = computed(() => (r.value?.ok ? Math.max(0, r.value.over.count - MAX_ROWS) : 0))
const limitText = computed(() => (h.value.limit == null ? '' : String(h.value.limit)))
const fmt = v => String(Math.round(v * 10) / 10)
const nameOf = x => x.name || `建筑 #${x.id}`

function onLimit (e) {
  const t = e.target.value.trim()
  setHeightLimitValue(t === '' ? null : Number(t))
}
</script>

<template>
  <aside v-if="h.active" :inert="store.tour.playing ? true : undefined" class="height-panel" data-height-limit>
    <header class="height-head">
      <h2>控高分析<span class="tag tag-syn" data-hl-synth>合成</span></h2>
      <button class="close" aria-label="关闭控高分析" @click="closeHeightLimit">×</button>
    </header>

    <p class="hl-input">
      <label for="hl-limit">控高值</label>
      <input id="hl-limit" type="number" min="0" step="1" inputmode="decimal" :value="limitText" aria-label="控高值" data-hl-limit @input="onLimit" @keydown.escape="closeHeightLimit">
      <span class="unit">m</span><span class="hl-enter">输入</span>
    </p>
    <p class="hl-disclaimer" data-hl-disclaimer>控高值是演示输入，不是规划条件，结果不是合规结论。</p>

    <p v-if="!h.range" class="note">在地面拖出矩形，再输入控高值。</p>
    <p v-else-if="h.loading" class="note">正在查询范围内的楼…</p>
    <p v-else-if="!store.scene.buildings || r?.reason === 'buildings-off'" class="note">建筑已关闭。打开图层里的「场景底板 · 建筑」后重算。</p>
    <p v-else-if="h.failed" class="note">查询范围内的楼失败，请重试。</p>
    <p v-else-if="!r || r.reason === 'invalid-limit'" class="note">控高值需为大于 0 的有限数。</p>

    <template v-else-if="r.ok">
      <div class="kpis hl-kpis">
        <div class="kpi">
          <div class="kpi-num" data-hl-count>{{ r.over.count.toLocaleString() }}</div>
          <div class="kpi-lab">超限（栋）</div>
        </div>
        <div class="kpi">
          <div class="kpi-num" data-hl-max>{{ r.over.maxOverrun == null ? '—' : fmt(r.over.maxOverrun) }}<small v-if="r.over.maxOverrun != null">m</small></div>
          <div class="kpi-lab">最大超限量</div>
        </div>
      </div>
      <p class="hl-groups">
        <span>开放 <b data-hl-open>{{ r.over.open.toLocaleString() }}</b> 栋</span>
        <span>合成 <b data-hl-synth-count>{{ r.over.synthetic.toLocaleString() }}</b> 栋</span>
      </p>
      <p v-if="r.uncertainBelow" class="note" data-hl-below>另有 {{ r.uncertainBelow.toLocaleString() }} 栋未超限但不确定</p>
      <p v-if="r.heroInRange" class="note" data-hl-tower>广州塔是单独模型，楼表里没有它的楼高，未参与判定。</p>
      <p v-if="!r.over.count" class="note">范围内没有超出控高值的楼。</p>

      <ul v-if="rows.length" class="hl-rows">
        <li v-for="x in rows" :key="x.id">
          <button :data-hl-row="x.id" :data-hl-uncertain="x.uncertain ? '1' : '0'" :aria-label="`${nameOf(x)}，高 ${fmt(x.h)} 米，超 ${fmt(x.overrun)} 米`" @click="showBuilding(x.id)">
            <span class="hl-name">{{ nameOf(x) }}</span>
            <span class="hl-over">超 {{ fmt(x.overrun) }}<small>m</small></span>
            <span class="hl-h">{{ fmt(x.h) }}<small>m</small></span>
            <span class="hl-src">{{ x.heightSource }}</span>
            <span :class="TAG[x.prov]">{{ x.prov }}</span>
            <span v-if="x.uncertain" class="tag" title="与控高值的差小于该高度段的验证误差，不计入超限" aria-label="不确定，与控高值的差小于该高度段的验证误差，不计入超限">不确定</span>
          </button>
        </li>
      </ul>
      <p v-if="rest" class="note" data-hl-rest>其余 {{ rest.toLocaleString() }} 栋未列出</p>
    </template>
  </aside>
</template>
