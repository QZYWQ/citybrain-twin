<script setup>
// Viewshed Analysis's panel (slice 5, ADR-0034): the Observer, height, heading, horizontal view and distance, the blockers
// it counts, and the two colours. Changing a parameter redraws the depth map; moving the main camera does not.
import { computed } from 'vue'
import { DISTANCE_MAX, DISTANCE_MIN, HFOV_MAX, HFOV_MIN, OBSERVER_HEIGHT_MAX, OBSERVER_HEIGHT_MIN } from '../../analysis/viewshed.js'
import { closeViewshed, setViewshedParam } from '../viewshed-tool.js'
import { store } from '../store.js'

const v = computed(() => store.viewshed)

function onNumber (key, e) {
  const t = e.target.value.trim()
  if (t === '' || t === '-') return
  setViewshedParam(key, Number(t))
}
function onRange (key, e) { setViewshedParam(key, Number(e.target.value)) }
</script>

<template>
  <aside v-if="v.active" :inert="store.tour.playing ? true : undefined" class="height-panel viewshed-panel" data-viewshed>
    <header class="height-head">
      <h2>可视域分析<span class="tag tag-syn" data-vs-synth>合成</span></h2>
      <button class="close" aria-label="关闭可视域分析" @click="closeViewshed">×</button>
    </header>

    <p class="hl-disclaimer" data-vs-disclaimer>遮挡物是建筑和地面（含广州塔）。树、车辆、行人、桥和街道设施不挡视线；楼高大多是模型估算，结果不是合规结论。</p>

    <p v-if="!v.observer" class="note" data-vs-place>在地面单击放置观察点。</p>
    <template v-else>
      <div class="vs-grid">
        <label>高度<input type="number" :min="OBSERVER_HEIGHT_MIN" :max="OBSERVER_HEIGHT_MAX" step="1" :value="v.height" data-vs-height @input="onNumber('height', $event)"><span>m</span></label>
        <label>朝向<input type="number" min="0" max="359" step="1" :value="v.yaw" data-vs-yaw @input="onNumber('yaw', $event)"><span>°</span></label>
        <label>水平视角<input type="range" :min="HFOV_MIN" :max="HFOV_MAX" step="1" :value="v.hfov" data-vs-hfov @input="onRange('hfov', $event)"><span>{{ v.hfov }}°</span></label>
        <label>距离<input type="range" :min="DISTANCE_MIN" :max="DISTANCE_MAX" step="10" :value="v.distance" data-vs-distance @input="onRange('distance', $event)"><span>{{ v.distance }} m</span></label>
      </div>
      <p class="note" data-vs-fixed>竖直视角 50° 固定；视角外、距离外不着色。观察点或参数变化才重画深度图。</p>

      <p v-if="!store.scene.buildings" class="note" data-vs-buildings>建筑已关闭。打开图层里的「场景底板 · 建筑」后重算。</p>
      <p v-else-if="v.failed" class="note" data-vs-degraded>部分建筑瓦片未能载入，无法计算可视域。</p>
      <p v-else-if="v.loading" class="note" data-vs-loading>正在载入范围内的楼…</p>
      <div v-else-if="v.ready" class="vs-legend" data-vs-legend>
        <span class="vs-vis"><i />可见</span>
        <span class="vs-hid"><i />不可见</span>
      </div>
    </template>
  </aside>
</template>
