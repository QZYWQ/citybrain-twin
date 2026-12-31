<script setup>
import { computed } from 'vue'
import { COMPARISONS } from '../../layers/swipe-comparison.js'

const props = defineProps({ mode: String, ratio: Number, pending: Boolean, ready: Boolean, error: String, film: Boolean })
const emit = defineEmits(['mode', 'ratio', 'close'])
const current = computed(() => COMPARISONS[props.mode])
const percent = computed(() => Math.round(props.ratio * 100))
function drag (event) {
  if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId)
  else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
  emit('ratio', event.clientX / window.innerWidth)
}
function keys (event) {
  const steps = { ArrowLeft: -.015, ArrowRight: .015, PageDown: -.10, PageUp: .10 }
  if (event.key === 'Home' || event.key === 'End') emit('ratio', event.key === 'Home' ? .05 : .95)
  else if (steps[event.key]) emit('ratio', props.ratio + steps[event.key])
  else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <section class="swipe-ui" aria-label="卷帘对比">
    <header class="swipe-controls feature-panel">
      <h2 v-if="film">{{ current.title }}</h2>
      <nav v-else class="seg" aria-label="对比组">
        <button v-for="(option, key) in COMPARISONS" :key="key" :class="{ on: mode === key }" :aria-pressed="mode === key" @click="emit('mode', key)">{{ option.title }}</button>
      </nav>
      <button v-if="!film" class="btn feature-close" data-showcase-focus @click="emit('close')">退出对比 <kbd>Esc</kbd></button>
    </header>
    <p v-if="pending || error" class="swipe-status feature-panel" role="status">{{ error || '定位对比场景…' }}</p>
    <template v-if="ready && !pending">
      <div class="swipe-label swipe-left feature-panel">{{ current.left }} <span v-if="mode === 'river'" class="feature-open">开放地表</span></div>
      <div class="swipe-label swipe-right feature-panel">{{ current.right }} <span v-if="current.detail" class="feature-sim">{{ current.detail }}</span></div>
      <div class="swipe-axis" :style="{ left: `${ratio * 100}%` }">
        <div class="swipe-handle" role="slider" tabindex="0" aria-label="卷帘分屏位置" aria-valuemin="5" aria-valuemax="95" :aria-valuenow="percent"
          @pointerdown="drag" @pointermove="drag" @keydown="keys">
          <span aria-hidden="true">‹</span><span aria-hidden="true">›</span>
        </div>
        <output class="swipe-number">{{ percent }}<span>%</span></output>
      </div>
    </template>
  </section>
</template>
