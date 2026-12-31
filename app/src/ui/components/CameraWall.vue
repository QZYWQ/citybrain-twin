<script setup>
import { nextTick, ref, watch } from 'vue'

const props = defineProps({ feeds: { type: Array, required: true }, ready: Boolean, pending: Boolean, error: String, film: Boolean })
const emit = defineEmits(['close', 'visit'])
const detail = ref(null)
const closer = ref(null)

function install (el, feed) {
  if (el && feed.canvas.parentNode !== el) el.replaceChildren(feed.canvas)
}

watch(detail, () => nextTick(() => closer.value?.focus()))
</script>

<template>
  <div class="camera-wall-shade" @click.self="emit('close')">
    <section class="camera-wall feature-panel" :role="film ? 'region' : 'dialog'" :aria-modal="film ? undefined : true" aria-labelledby="camera-wall-title">
      <header class="feature-head">
        <div>
          <h2 id="camera-wall-title">路况监控</h2>
          <p>城市运行态势 <span class="feature-rule"></span> <span class="feature-sim">模拟 · 非实拍</span></p>
        </div>
        <button v-if="detail" type="button" class="btn" @click="detail = null">返回四宫格</button>
        <button v-if="!film" ref="closer" type="button" class="btn feature-close" data-showcase-focus @click="emit('close')">关闭监控 <kbd>Esc</kbd></button>
      </header>
      <p v-if="!ready" class="feature-wait" role="status">{{ error || (pending ? '载入街区场景…' : '同步四路实时画面…') }}</p>
      <div v-else class="camera-wall-grid" :class="{ 'camera-wall-detail': detail }">
        <article v-for="feed in detail ? feeds.filter(x => x.def.id === detail) : feeds" :key="feed.def.id" class="camera-wall-tile">
          <button type="button" class="camera-wall-video" :aria-label="`放大 ${feed.def.id} ${feed.def.zh}`" @click="detail = detail ? null : feed.def.id">
            <span :ref="el => install(el, feed)" class="camera-wall-canvas" />
          </button>
          <footer>
            <span><i></i>{{ feed.def.place }}</span>
            <button v-if="!film" type="button" class="btn" @click="emit('visit', feed.def.id)">前往 <span aria-hidden="true">↗</span></button>
          </footer>
        </article>
      </div>
    </section>
  </div>
</template>
