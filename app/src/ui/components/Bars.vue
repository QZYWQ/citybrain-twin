<script setup>
// Bars for one measure. Click a bar and it becomes the Selection. The table view is the same data without the chart.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { init, use } from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { barOption, provBadge, watchHostSize, watchReducedMotion } from '../chart-theme.js'

use([BarChart, GridComponent, TooltipComponent, CanvasRenderer])

const props = defineProps({
  title: String,
  prov: { type: String, default: '' },
  items: Array,                  // { key, label, value, active }
  unit: { type: String, default: '' },
  horizontal: Boolean,
  height: { type: Number, default: 118 },
  color: { type: String, default: '' },
  note: String,
})
const emit = defineEmits(['pick'])
const el = ref(null)
const table = ref(false)
const reduced = ref(false)
const badge = computed(() => provBadge(props.prov, { dev: import.meta.env.DEV }))
let chart = null
let stopSize = () => {}
let stopMotion = () => {}

function render () {
  if (!chart || !props.items) return
  chart.setOption(barOption({
    items: props.items,
    horizontal: props.horizontal,
    color: props.color,
    unit: props.unit,
    reduced: reduced.value,
  }), true)
}

onMounted(() => {
  chart = init(el.value, null, { renderer: 'canvas' })
  // The whole row or column is the target, because a bar for a rare class can be two pixels wide.
  const zr = chart.getZr()
  const itemAt = (e) => {
    const p = [e.offsetX, e.offsetY]
    if (!props.items?.length || !chart.containPixel('grid', p)) return null
    const i = chart.convertFromPixel(props.horizontal ? { yAxisIndex: 0 } : { xAxisIndex: 0 }, props.horizontal ? p[1] : p[0])
    return props.items[i] ?? null
  }
  zr.on('click', (e) => { const item = itemAt(e); if (item) emit('pick', item) })
  zr.on('mousemove', (e) => zr.setCursorStyle(itemAt(e) ? 'pointer' : 'default'))
  stopMotion = watchReducedMotion(q => window.matchMedia(q), (on) => {
    reduced.value = on
    render()
  })
  const resizeChart = () => {
    const w = el.value?.clientWidth
    const h = el.value?.clientHeight
    if (w > 0 && h > 0) chart?.resize({ width: w, height: h })
  }
  stopSize = watchHostSize(el.value, resizeChart, { ResizeObserver, requestAnimationFrame, cancelAnimationFrame })
  render()
  requestAnimationFrame(resizeChart)
})
onBeforeUnmount(() => {
  stopMotion()
  stopSize()
  chart?.dispose()
})
watch(() => props.items, render, { deep: true })
watch(table, (t) => { if (!t) requestAnimationFrame(() => chart?.resize()) })
</script>

<template>
  <section class="block">
    <header class="block-head">
      <h3>{{ title }}<span v-if="badge" :class="badge.className">{{ badge.text }}</span></h3>
      <button class="link" :aria-pressed="table" @click="table = !table">{{ table ? '图' : '表' }}</button>
    </header>
    <div v-show="!table" ref="el" :style="{ height: height + 'px' }" role="img" :aria-label="title" />
    <table v-if="table" class="datatable">
      <tbody>
        <tr v-for="i in items" :key="i.key" :class="{ on: i.active }" tabindex="0" :aria-label="`${i.label}，${i.value} ${unit}，选择`" @click="emit('pick', i)" @keydown.enter.prevent="emit('pick', i)" @keydown.space.prevent="emit('pick', i)">
          <td>{{ i.label }}</td><td class="num">{{ i.value.toLocaleString() }} {{ unit }}</td>
        </tr>
      </tbody>
    </table>
    <p v-if="note" class="note">{{ note }}</p>
  </section>
</template>
