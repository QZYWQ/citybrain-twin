<script setup>
import { computed } from 'vue'
import { FLOOR_PARTS } from '../../layers/floor-explorer.js'
const props = defineProps({ floors: { type: Array, required: true }, level: Number, parts: { type: Object, required: true }, film: Boolean })
const emit = defineEmits(['select', 'part', 'walk', 'restore', 'close'])
const current = computed(() => props.floors.find(f => f.level === props.level))
</script>

<template>
  <section class="floor-ui" aria-label="中文堂楼层拆解">
    <header class="feature-head feature-panel floor-top">
      <div><h2>中文堂 · 楼层拆解</h2><p><span class="feature-syn">合成</span> <span class="feature-rule"></span> 8 层结构分块</p></div>
      <button v-if="!film" class="btn feature-close" data-showcase-focus @click="emit('close')">退出拆解 <kbd>Esc</kbd></button>
    </header>
    <nav class="floor-rail feature-panel" aria-label="选择楼层">
      <button v-for="f in [...floors].reverse()" :key="f.level" :class="{ on: level === f.level }" :aria-pressed="level === f.level" @click="emit('select', f.level)">
        <span class="floor-rung"></span><span>F{{ f.level }}</span><span class="floor-elevation">+{{ (f.elevation - floors[0].elevation).toFixed(1) }}</span>
      </button>
    </nav>
    <aside class="floor-card feature-panel">
      <h3>楼层构件与空间</h3>
      <div class="floor-card-floor"><strong>{{ current ? `F${current.level}` : 'F1–F8' }}</strong><span class="feature-syn">合成</span></div>
      <p class="floor-use">{{ current?.use ?? '中文堂整楼' }}</p>
      <dl v-if="current"><dt>建筑面积 · 估算</dt><dd>{{ current.area.toLocaleString('zh-CN') }} m²</dd></dl>
      <fieldset v-if="!film">
        <legend>构件显隐</legend>
        <label v-for="(label, key) in FLOOR_PARTS" :key="key"><input type="checkbox" :checked="parts[key]" @change="emit('part', key, $event.target.checked)">{{ label }}</label>
      </fieldset>
      <div v-if="!film" class="floor-actions">
        <button v-if="current?.walk" class="btn btn-main" @click="emit('walk', current.level)">步入本层 <span aria-hidden="true">↗</span></button>
        <button class="btn" @click="emit('restore')">还原整楼</button>
      </div>
    </aside>
  </section>
</template>
