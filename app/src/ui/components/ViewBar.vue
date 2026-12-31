<script setup>
// What the current way of moving does, and how to get out of it. Shown for Walk Mode, Aerial Mode and Building Inspect.
import { computed } from 'vue'
import { store } from '../store.js'
import { autoOrbit, enterInterior, interiorOf, leaveAerial, leaveInspect, leaveWalk, pauseAerial, view, walkXray } from '../views.js'
import { guided } from '../guided.js'

const room = computed(() => view.inspect ? interiorOf(view.inspect.id) : null)
const title = computed(() => store.card?.type === 'building' ? (store.card.name || `建筑 #${store.card.id}`) : (view.inspect?.id === -1 ? '广州塔' : '建筑'))
</script>

<template>
  <div v-if="view.mode !== 'map'" class="viewbar" :class="`vb-${view.mode}`" role="toolbar" :aria-label="view.mode">
    <template v-if="view.mode === 'walk'">
      <b class="vb-name">步行</b>
      <span class="vb-hint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 行走 · <kbd>Shift</kbd> 跑 · 拖动转向 · <kbd>V</kbd> 切换视角 · 双击建筑环绕查看</span>
      <span v-if="view.xray" class="tag tag-syn">{{ store.synthetic ? '合成管网' : '导入管网' }} · 深度 ×{{ store.depthScale }} 示意</span>
      <button class="btn" :class="{ 'btn-on': view.xray }" @click="walkXray()">透视</button>
      <button v-if="!guided.active" class="btn" @click="leaveWalk()">退出 <kbd>Esc</kbd></button>
    </template>

    <template v-else-if="view.mode === 'aerial'">
      <b class="vb-name">{{ view.aerial.name }}</b>
      <span class="vb-progress"><i :style="{ width: (view.aerial.progress * 100).toFixed(1) + '%' }" /></span>
      <span class="vb-hint">拖动环视 · 滚轮远近</span>
      <!-- During a Guided Tour the panel owns 暂停 / 继续导览: a second, independent 继续 here would start the craft while
           the tour's clock stayed stopped, which is exactly the confusion the two 继续s must not cause. -->
      <button v-if="!guided.active" class="btn" data-aerial="pause" @click="pauseAerial()">{{ view.aerial.paused ? '继续' : '暂停' }}</button>
      <button v-if="!guided.active" class="btn" @click="leaveAerial()">退出 <kbd>Esc</kbd></button>
    </template>

    <template v-else-if="view.mode === 'inspect'">
      <b class="vb-name">{{ title }}</b>
      <span class="vb-hint">拖动环绕 · 滚轮推近 · <kbd>Q</kbd><kbd>E</kbd> 上下</span>
      <button class="btn" :class="{ 'btn-on': view.inspect?.auto }" @click="autoOrbit()">自动环绕</button>
      <button v-if="room" class="btn btn-main" @click="enterInterior(view.inspect.id)">进入{{ room.def.sub }}</button>
      <button v-if="!guided.active" class="btn" @click="leaveInspect()">返回 <kbd>Esc</kbd></button>
    </template>
  </div>
  <p v-if="view.notice" class="vb-notice" :class="{ 'vb-notice-low': view.mode === 'map' }" role="status">{{ view.notice }}</p>
  <p v-if="view.lift" class="vb-lift" role="status">{{ view.lift }}</p>
</template>
