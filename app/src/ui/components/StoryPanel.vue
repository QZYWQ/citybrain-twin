<script setup>
// The Business Stories' panel (ui/stories.js): which story, which step, what that step found, and 上一步 / 下一步. Every step
// can also be reached by clicking in the scene what the step before lit up; the panel follows.
import { computed } from 'vue'
import { STORIES } from '../story-steps.js'
import { goto, next, prev, startStory, stopStory, story } from '../stories.js'

const def = computed(() => story.key && STORIES[story.key])
const step = computed(() => def.value?.steps[story.index])
const info = computed(() => story.info)
const iso = computed(() => story.key === 'burst' && info.value.iso?.supported ? info.value.iso : null)
const LIGHT_CLASS = { 红: 'red', 黄: 'yellow', 绿: 'green' }
</script>

<template>
  <section v-if="story.choosing" class="guided story" aria-label="业务故事">
    <header class="story-head">
      <h2>业务故事</h2>
      <button class="close" aria-label="关闭" @click="stopStory">×</button>
    </header>
    <p class="guided-prompt">一步步走完一个事件：点这里的「下一步」，或在场景里点上一步亮起的东西。</p>
    <div class="story-pick">
      <button v-for="(s, k) in STORIES" :key="k" class="story-choice" @click="startStory(k)"><b>{{ s.zh }}</b><small>{{ s.blurb }}</small></button>
    </div>
  </section>

  <section v-else-if="story.key" class="guided story" aria-live="polite" :data-story="story.key" :data-step="step?.key">
    <ol class="story-steps" aria-label="故事进度">
      <li v-for="(s, i) in def.steps" :key="s.key">
        <button :class="{ on: i === story.index, past: i < story.index }" :title="s.zh" :aria-label="`第 ${i + 1} 步：${s.zh}`" :disabled="story.busy" @click="goto(i)" />
      </li>
    </ol>
    <p class="guided-n">{{ def.zh }} · {{ story.index + 1 }} / {{ def.steps.length }}</p>
    <h2>{{ step.zh }}</h2>
    <p class="guided-prompt">{{ step.prompt }}</p>

    <template v-if="story.key === 'burst' && info.pipe">
      <dl class="story-info">
        <template v-if="story.index <= 1">
          <div><dt>告警</dt><dd>{{ info.pipe.layerZh }}管段 #{{ info.pipe.id }} 压力骤降</dd><span class="tag tag-sim">模拟</span></div>
          <div v-if="story.index === 1"><dt>爆点</dt><dd>{{ info.pipe.layerZh }} DN{{ info.pipe.dn }} · 按规则取管段中部</dd><span class="tag tag-syn">合成</span></div>
        </template>
        <template v-else-if="iso">
          <div><dt>需关闭阀门</dt><dd>{{ iso.valves.length }} 处</dd><span class="tag tag-syn">合成</span></div>
          <template v-if="story.index >= 3">
            <div><dt>停水管段</dt><dd>{{ iso.isolatedPipes.length }} 段 / {{ iso.isolatedKm }} km</dd><span class="tag tag-syn">合成</span></div>
            <div v-if="iso.secondaryPipes.length"><dt>连带失压</dt><dd>{{ iso.secondaryPipes.length }} 段</dd><span class="tag tag-syn">合成</span></div>
            <div><dt>受影响建筑</dt><dd>{{ iso.affectedBuildings.length }} 栋</dd><span class="tag tag-syn">合成</span></div>
          </template>
          <div v-if="story.index === 4 && info.focusName" class="story-focus"><dt>场景里点中</dt><dd>{{ info.focusName }}，在停水范围内</dd><span class="tag tag-syn">合成</span></div>
        </template>
        <p v-else class="note">{{ info.iso?.reason }}</p>
      </dl>
      <ul v-if="iso && story.index >= 2" class="story-chips" aria-label="要关的阀门">
        <li v-for="v in iso.valves.slice(0, 12)" :key="v.id" :class="{ on: v.id === info.valve }">V-{{ v.id }}</li>
      </ul>
    </template>

    <template v-else-if="story.key === 'junction'">
      <template v-if="story.index === 0">
        <ul v-if="info.top.length" class="story-list" aria-label="此刻排队最多的路口">
          <li v-for="t in info.top" :key="t.id">
            <button @click="goto(1, { index: 1, focus: t.id })"><span>路口 #{{ t.id }}</span><span class="muted">排队 {{ t.queued }} 辆 · 最长 {{ Math.round(t.longest) }} m</span><span class="tag tag-sim">模拟</span></button>
          </li>
        </ul>
        <p v-else class="note">此刻仿真里没有路口在排队。</p>
      </template>
      <dl v-else-if="story.index === 1 && info.now" class="story-info">
        <div><dt>路口</dt><dd>#{{ info.id }}</dd><span /></div>
        <div><dt>排队车辆</dt><dd>{{ info.now.queued }} 辆</dd><span class="tag tag-sim">模拟</span></div>
        <div v-if="info.now.queued"><dt>最长排队</dt><dd>{{ Math.round(info.now.longest) }} m</dd><span class="tag tag-sim">模拟</span></div>
      </dl>
      <template v-else-if="story.index === 2 && info.now">
        <table class="story-ways">
          <thead><tr><th>进口</th><th v-if="info.facts.signal">相位</th><th v-if="info.facts.signal">此刻</th><th>排队</th></tr></thead>
          <tbody>
            <tr v-for="w in info.ways" :key="w.link">
              <td>{{ w.side }}进口</td>
              <td v-if="info.facts.signal">{{ w.phase }}</td>
              <td v-if="info.facts.signal"><i class="lamp" :class="LIGHT_CLASS[w.light]" />{{ w.light }}</td>
              <td>{{ w.queued }} 辆</td>
            </tr>
          </tbody>
        </table>
        <p class="story-src">
          <template v-if="info.facts.signal">配时 周期 {{ info.facts.signal.cycle }} s · 绿灯 {{ info.facts.signal.split[0] }} / {{ info.facts.signal.split[1] }} s <span class="tag tag-syn">合成</span>　</template>
          灯色、排队 <span class="tag tag-sim">模拟</span>
        </p>
      </template>
    </template>

    <div class="guided-actions">
      <button class="btn" :disabled="story.index === 0 || story.busy" @click="prev">上一步</button>
      <button class="btn btn-main" :disabled="story.index === def.steps.length - 1 || story.busy" @click="next">下一步</button>
      <button class="link" @click="stopStory">结束故事</button>
    </div>
  </section>
</template>
