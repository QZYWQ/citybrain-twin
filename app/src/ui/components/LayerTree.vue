<script setup>
// The layer tree: the four Themes (CONTEXT.md, ui/themes.js) and their items. Every switch changes the 3D scene and the
// panels together, and whatever it hides leaves the Selection (store.js, pruneSelection).
import { computed, reactive } from 'vue'
import { THEMES, themeState, themeTarget } from '../themes.js'
import { setLayers, setSceneItem, setSensorKind, setStreetCameras, setTrafficItem, store, twin } from '../store.js'
import { leaveInspect, view } from '../views.js'

const emit = defineEmits(['close'])
const unfolded = reactive({})
const colourOf = key => store.layers.find(l => l.key === key)?.color
const fmt = v => (v >= 100 ? Math.round(v).toLocaleString() : Number.isInteger(v) ? String(v) : v.toFixed(1))

const tree = computed(() => THEMES.map(t => {
  let items
  if (t.key === 'utilities') {
    items = store.layers.map((l, i) => ({ key: l.key, zh: l.zh, on: l.on, color: l.color, val: store.pipeTotals?.byLayer?.[i]?.length, unit: 'km', set: on => setLayers([i], on) }))
  } else if (t.key === 'sensors') {
    items = store.sensorKinds.map(k => ({ key: k.key, zh: k.zh, on: k.on, color: colourOf(k.layer), val: k.count, unit: '个', set: on => setSensorKind(k.key, on) }))
    const cams = twin?.streetCameras?.list.length
    if (cams) items.push({ key: 'streetCameras', zh: '街面监控', on: store.streetCameras, val: cams, unit: '个', set: on => setStreetCameras(on) })
  } else if (t.key === 'scene') {
    items = t.items.map(i => ({ ...i, on: store.scene[i.key], val: i.key === 'buildings' ? store.overview?.buildings?.count : null, unit: '栋', set: on => setScene(i.key, on) }))
  } else {
    items = t.items.map(i => ({ ...i, on: store.traffic[i.key], set: on => setTrafficItem(i.key, on) }))
  }
  return { ...t, items, state: themeState(items), shown: items.filter(i => i.on).length }
}))

function setScene (key, on) {
  // Building Inspect holds one building; with buildings switched off there's nothing left for it to hold.
  if (key === 'buildings' && !on && view.mode === 'inspect') leaveInspect()
  setSceneItem(key, on)
}

function switchTheme (t) {
  const on = themeTarget(t.items)
  if (t.key === 'utilities') return setLayers(t.items.map((_, i) => i), on)
  for (const i of t.items) if (i.on !== on) i.set(on)
}
</script>

<template>
  <aside class="tree" :class="{ folded: !store.layerTree }" aria-label="图层">
    <header class="tree-head">
      <button class="tree-toggle" :aria-expanded="store.layerTree" @click="emit('close')"><i class="chev" />图层</button>
      <span v-if="store.layerTree" class="hint">开关同时作用于三维和面板</span>
    </header>
    <ul v-if="store.layerTree" class="themes">
      <li v-for="t in tree" :key="t.key" class="theme" :class="`theme-${t.state}`">
        <div class="theme-row">
          <button class="fold" :aria-expanded="!!unfolded[t.key]" :aria-label="`${unfolded[t.key] ? '收起' : '展开'}${t.zh}`" @click="unfolded[t.key] = !unfolded[t.key]"><i class="chev" /></button>
          <button class="theme-name" @click="unfolded[t.key] = !unfolded[t.key]">
            {{ t.zh }}<span v-if="t.key === 'utilities' && store.synthetic" class="tag tag-syn">合成</span>
          </button>
          <span v-if="t.state === 'part'" class="count">{{ t.shown }}/{{ t.items.length }}</span>
          <button class="sw" role="checkbox" :aria-checked="t.state === 'part' ? 'mixed' : String(t.state === 'on')" :aria-label="`显示${t.zh}`" @click="switchTheme(t)"><i /></button>
        </div>
        <ul v-if="unfolded[t.key]" class="theme-items">
          <li v-for="i in t.items" :key="i.key" :class="{ off: !i.on }">
            <i v-if="i.color" class="dot" :style="{ background: i.color }" />
            <span class="name">{{ i.zh }}</span>
            <span v-if="i.val != null" class="val">{{ fmt(i.val) }}<small>{{ i.unit }}</small></span>
            <button class="sw" role="switch" :aria-checked="String(i.on)" :aria-label="`显示${i.zh}`" :style="i.color ? { '--c': i.color } : null" @click="i.set(!i.on)"><i /></button>
          </li>
          <li v-if="t.note" class="theme-note">{{ t.note }}</li>
        </ul>
      </li>
    </ul>
  </aside>
</template>
