<script setup>
// The Feature Card (CONTEXT.md): the one picked building, Pipe, Junction Box, Simulated Sensor or Street Camera. Every value
// carries its Provenance; what the fields are and where each comes from is ui/card-fields.js.
import { computed, ref, watch } from 'vue'
import { excavateAt, goToStreetCamera, runIsolation, store, twin } from '../store.js'
import { OPEN, SIM, SYN, buildingFields, junctionFields, pipeFields, sensorFields, streetCameraFields } from '../card-fields.js'

const TAG = { [OPEN]: 'tag tag-open', [SYN]: 'tag tag-syn', [SIM]: 'tag tag-sim' }
const c = computed(() => store.card)
const iso = computed(() => store.isolation)
const colourOf = key => store.layers.find(l => l.key === key)?.color

const fields = computed(() => {
  const x = c.value
  if (x?.type === 'building') return buildingFields(x)
  if (x?.type === 'pipe') return pipeFields(x)
  if (x?.type === 'junction') return junctionFields(x, x.now, store.traffic)
  if (x?.type === 'sensor') return sensorFields(x, store.sensorKinds.find(k => k.key === x.kind), store.readings)
  if (x?.type === 'street-camera') return streetCameraFields(x)
  return []
})

// A Street Camera's picture is the layer's own canvas, with 模拟 drawn into it (layers/street-cameras.js).
const picture = ref(null)
watch([picture, () => c.value?.id], ([el]) => {
  if (el && c.value?.type === 'street-camera' && twin.streetCameras) el.replaceChildren(twin.streetCameras.canvas)
}, { flush: 'post' })

const emit = defineEmits(['close'])
const canIsolate = computed(() => c.value?.type === 'pipe' && (c.value.layer === 'water' || c.value.layer === 'gas'))

function excavateHere () {
  const p = c.value
  const m = p.coords[Math.floor(p.coords.length / 2)]
  // Cut square to the pipe, so that it crosses the whole pit.
  const a = p.coords[0]; const b = p.coords[p.coords.length - 1]
  const angle = Math.atan2(-(b[1] - a[1]), b[0] - a[0])
  excavateAt(m[0], m[1], { hx: 12, hz: 9, angle: angle + Math.PI / 2 })
}
function frameBuilding () {
  const b = c.value
  twin.rig.flyTo([b.x - b.h * 0.9 - 90, b.g + b.h * 0.8 + 50, -b.y + b.h * 0.9 + 90], [b.x, b.g + b.h * 0.4, -b.y], 1.8)
}
</script>

<template>
  <aside v-if="c || iso" class="card" :data-type="c?.type">
    <header class="card-head">
      <div v-if="c?.type === 'building'">
        <h2>{{ c.name || `建筑 #${c.id}` }}<span v-if="c.name" :class="TAG[OPEN]">{{ OPEN }}</span></h2>
        <p v-if="c.name" class="muted">建筑 #{{ c.id }}</p>
      </div>
      <div v-else-if="c?.type === 'pipe'">
        <h2><i class="dot" :style="{ background: colourOf(c.layer) }" />{{ c.layerZh }} DN{{ c.dn }}<span v-if="c.synthetic" :class="TAG[SYN]">{{ SYN }}</span></h2>
        <p class="muted">管段 #{{ c.id }}</p>
      </div>
      <div v-else-if="c?.type === 'junction'">
        <h2>路口 #{{ c.id }}</h2>
      </div>
      <div v-else-if="c?.type === 'sensor'">
        <h2><i class="dot" :style="{ background: colourOf(c.layer) }" />{{ c.kindZh }}<small>{{ c.id }}</small></h2>
        <p class="muted">模拟传感点，不代表真实设备</p>
      </div>
      <div v-else-if="c?.type === 'street-camera'">
        <h2>{{ c.zh }}<small>{{ c.id }}</small></h2>
        <p class="muted">街面模拟监控点，不代表真实设备，没有真实画面</p>
      </div>
      <div v-else-if="iso">
        <h2>爆管分析</h2>
      </div>
      <button class="close" aria-label="关闭" @click="emit('close')">×</button>
    </header>

    <template v-if="c?.type === 'street-camera'">
      <div ref="picture" class="cam-picture-box" data-cam-picture />
      <p class="cam-status">{{ c.live ? '画面随演示时间每 0.5 秒刷新' : '视角离开此处，画面暂停；点「前往」恢复' }}</p>
    </template>

    <dl v-if="fields.length" class="attrs fields">
      <div v-for="f in fields" :key="f.key" :data-key="f.key">
        <dt>{{ f.zh }}</dt>
        <dd :class="{ txt: !f.num }">{{ f.value }}<small v-if="f.unit">{{ f.unit }}</small></dd>
        <span :class="TAG[f.prov]">{{ f.prov }}</span>
        <p v-if="f.via" class="via">{{ f.via }}</p>
      </div>
    </dl>

    <div v-if="c?.type === 'building'" class="actions">
      <button class="btn" @click="frameBuilding">定位</button>
    </div>
    <div v-if="c?.type === 'street-camera'" class="actions">
      <button class="btn" @click="goToStreetCamera(c.id)">前往</button>
    </div>
    <div v-if="c?.type === 'pipe' && !iso" class="actions">
      <button v-if="canIsolate" class="btn btn-main" @click="runIsolation(c.id)">爆管分析</button>
      <button class="btn" @click="excavateHere">开挖此处</button>
    </div>

    <template v-if="iso">
      <p v-if="!iso.supported" class="note">{{ iso.reason }}</p>
      <template v-else>
        <div class="alarm"><b>!</b>假设管段 #{{ iso.pipe }} 破裂<span v-if="store.synthetic" class="tag tag-syn">合成</span></div>
        <dl class="attrs">
          <div><dt>需关闭阀门</dt><dd>{{ iso.valves.length }}<small>处</small></dd></div>
          <div><dt>停水管段</dt><dd>{{ iso.isolatedPipes.length }}<small>段 / {{ iso.isolatedKm }} km</small></dd></div>
          <div v-if="iso.secondaryPipes.length"><dt>连带失压</dt><dd>{{ iso.secondaryPipes.length }}<small>段</small></dd></div>
          <div><dt>受影响建筑</dt><dd>{{ iso.affectedBuildings.length }}<small>栋</small></dd></div>
        </dl>
        <ul class="valves">
          <li v-for="v in iso.valves.slice(0, 8)" :key="v.id"><span>V-{{ v.id }}</span><span class="muted">({{ v.x.toFixed(0) }}, {{ v.y.toFixed(0) }})</span></li>
        </ul>
        <div class="actions"><button class="btn" @click="excavateHere">开挖此处</button></div>
      </template>
    </template>
  </aside>
</template>
