<script setup>
import { computed, ref } from 'vue'
import { closeRoamDock } from '../motion.js'
import {
  addBookmark, addWaypoint, allBookmarks, clearRoute, drawRoute, exportRoute, goToBookmark, goToWaypoint, importRoute, moveWaypoint, pauseRoute, playRoute,
  removeBookmark, removeWaypoint, renameBookmark, resetRoute, roam, setSpeed, stopRoute,
} from '../roam.js'

const bookmarks = computed(() => allBookmarks())
const fileInput = ref(null)
const current = ref(null)

function thumbOf (b) { return b.thumb || `assets/bookmarks/${b.id}.jpg` }
function jump (b) {
  current.value = b.id
  goToBookmark(b)
}
function setTab (t) {
  roam.tab = t
  drawRoute()
}
function close () {
  closeRoamDock(roam, { stopRoute, drawRoute })
}
function rename (b, e) {
  renameBookmark(b.id, e.target.value)
  e.target.blur()
}
async function onFile (e) {
  const f = e.target.files?.[0]
  if (f) importRoute(await f.text())
  e.target.value = ''
}
const flying = computed(() => roam.state === 'flying')
const playLabel = computed(() => flying.value ? '暂停' : roam.state === 'paused' ? '继续' : '开始巡航')
function toggle () { flying.value ? pauseRoute() : playRoute() }
</script>

<template>
  <section class="dock" aria-label="漫游">
    <header class="dock-head">
      <div class="seg" role="tablist">
        <button role="tab" :aria-selected="roam.tab === 'bookmarks'" :class="{ on: roam.tab === 'bookmarks' }" @click="setTab('bookmarks')">视角书签</button>
        <button role="tab" :aria-selected="roam.tab === 'route'" :class="{ on: roam.tab === 'route' }" @click="setTab('route')">巡航路线</button>
      </div>
      <label class="speed">
        <span>速度</span>
        <input type="range" min="10" max="400" step="5" :value="roam.speed" aria-label="巡航速度" @input="setSpeed(+$event.target.value)">
        <b class="speed-num">{{ roam.speed }}<small>m/s</small></b>
      </label>
      <span class="dock-hint">W A S D 飞行 · Q E 升降 · Shift 加速</span>
      <span v-if="roam.message" class="dock-msg" role="status">{{ roam.message }}</span>
      <button class="close" aria-label="收起漫游面板" @click="close">×</button>
    </header>

    <div v-if="roam.tab === 'bookmarks'" class="strip">
      <button class="bm bm-add" aria-label="保存当前视角" @click="addBookmark()">
        <span class="bm-plus" aria-hidden="true">+</span>
        <span class="bm-name">保存当前视角</span>
      </button>
      <article v-for="b in bookmarks" :key="b.id" class="bm" :class="{ on: current === b.id }">
        <button class="bm-go" :aria-label="`前往 ${b.name}`" @click="jump(b)"><img :src="thumbOf(b)" alt="" loading="lazy"></button>
        <span v-if="b.id.startsWith('p-')" class="bm-name">{{ b.name }}</span>
        <input v-else class="bm-name bm-edit" :value="b.name" aria-label="书签名称" maxlength="24" @change="rename(b, $event)" @keydown.enter="rename(b, $event)">
        <button v-if="!b.id.startsWith('p-')" class="bm-del" :aria-label="`删除 ${b.name}`" @click="removeBookmark(b.id)">×</button>
      </article>
    </div>

    <div v-else class="route">
      <div class="route-main">
        <button class="btn btn-main route-play" @click="toggle">{{ playLabel }}</button>
        <button class="btn" :disabled="roam.state === 'idle'" @click="stopRoute">停止</button>
        <button class="btn" @click="addWaypoint">记录当前视角</button>
        <label class="check"><input v-model="roam.loop" type="checkbox" @change="drawRoute">循环</label>
        <span class="route-spacer" />
        <button class="link" @click="resetRoute">恢复默认</button>
        <button class="link" @click="clearRoute">清空</button>
        <button class="link" @click="exportRoute">导出</button>
        <button class="link" @click="fileInput.click()">导入</button>
        <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="onFile">
      </div>
      <ol class="wps">
        <li v-for="(w, i) in roam.waypoints" :key="i" class="wp">
          <button class="wp-go" :aria-label="`前往航点 ${i + 1}`" @click="goToWaypoint(i)"><b>{{ i + 1 }}</b><span>{{ w.name || `高度 ${Math.round(w.p[1])} m` }}</span></button>
          <label class="wp-dwell" title="到达后停留的秒数">停留<input v-model.number="w.dwell" type="number" min="0" max="120" step="1" :aria-label="`航点 ${i + 1} 停留秒数`">s</label>
          <div class="wp-tools">
            <button :aria-label="`航点 ${i + 1} 前移`" :disabled="i === 0" @click="moveWaypoint(i, -1)">‹</button>
            <button :aria-label="`航点 ${i + 1} 后移`" :disabled="i === roam.waypoints.length - 1" @click="moveWaypoint(i, 1)">›</button>
            <button :aria-label="`删除航点 ${i + 1}`" @click="removeWaypoint(i)">×</button>
          </div>
        </li>
        <li v-if="roam.waypoints.length === 0" class="wp-empty">移动到想去的地方，点“记录当前视角”。至少两个航点。</li>
      </ol>
    </div>
  </section>
</template>
