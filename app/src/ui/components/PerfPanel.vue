<script setup>
// ?perf: the numbers behind "snappy" (stop-line 9), refreshed twice a second. Real-GPU frame rates are read here, on
// the machine that runs it; none were measured on the build VM, which renders in software.
import { onBeforeUnmount, onMounted, reactive } from 'vue'
import { twin } from '../store.js'

const s = reactive({ fps: 0, frame: 0, tick: 0, submit: 0, calls: 0, tris: 0, gpu: null, gpuTimer: false, tiles: 0, pipes: 0, longCount: 0, longWorst: 0, switches: [], near: 0 })
let un = null
let last = 0
onMounted(() => {
  un = twin.onFrame(() => {
    const now = performance.now()
    if (now - last < 500) return
    last = now
    const p = twin.perf
    const b = twin.city.buildings
    const lt = p.recentLongTasks(now)
    Object.assign(s, {
      fps: twin.fpsSmooth || 0,
      frame: (twin.frameTimeSmooth || 0) * 1000,
      tick: p.tickMs,
      submit: p.submitMs,
      calls: p.calls,
      tris: p.tris,
      gpu: p.gpuMs,
      gpuTimer: p.gpuTimer,
      tiles: b.pending + b.queue.length,
      pipes: twin.under.tiles.pending + twin.under.tiles.queue.length,
      longCount: lt.count,
      longWorst: lt.worst,
      switches: p.switches.slice(-3).reverse(),
      near: twin.engine.camera.near,
    })
  })
})
onBeforeUnmount(() => un?.())
const f1 = v => v.toFixed(1)
</script>

<template>
  <section class="perf" aria-label="性能">
    <h3>性能 <small>?perf</small></h3>
    <dl>
      <div><dt>帧率</dt><dd>{{ s.fps < 10 ? f1(s.fps) : Math.round(s.fps) }}<small> fps · {{ f1(s.frame) }} ms</small></dd></div>
      <div><dt>场景更新</dt><dd>{{ f1(s.tick) }}<small> ms CPU</small></dd></div>
      <div><dt>提交绘制</dt><dd>{{ f1(s.submit) }}<small> ms CPU</small></dd></div>
      <div><dt>GPU</dt><dd>{{ s.gpu != null ? f1(s.gpu) : '—' }}<small> {{ s.gpuTimer ? 'ms' : '浏览器无计时扩展' }}</small></dd></div>
      <div><dt>绘制调用</dt><dd>{{ s.calls.toLocaleString() }}</dd></div>
      <div><dt>三角形</dt><dd>{{ (s.tris / 1e6).toFixed(2) }}<small> M</small></dd></div>
      <div><dt>加载中瓦片</dt><dd>{{ s.tiles + s.pipes }}</dd></div>
      <div><dt>长任务 10 s</dt><dd>{{ s.longCount }}<small v-if="s.longCount"> · 最长 {{ Math.round(s.longWorst) }} ms</small></dd></div>
      <div><dt>近裁剪面</dt><dd>{{ s.near < 10 ? s.near.toFixed(2) : Math.round(s.near) }}<small> m</small></dd></div>
      <div v-for="([label, ms], i) in s.switches" :key="i"><dt>{{ label }}</dt><dd>{{ f1(ms) }}<small> ms 同步</small></dd></div>
    </dl>
  </section>
</template>
