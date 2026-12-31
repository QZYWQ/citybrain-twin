<script setup>
// The Guided Tour's sign: which leg, what to do, and 暂停 / 继续导览 / 跳过 / 结束. Two different 继续s live here and must not
// be confused: a confirm leg's 继续 says "I have looked at this one" (it moves the tour on), while 继续导览 says "start the
// tour moving again" after a pause. They are labelled apart and only one of them is ever on screen at a time.
import { confirmLeg, guided, pauseGuided, resumeGuided, skipLeg, stopGuided } from '../guided.js'
</script>

<template>
  <section v-if="guided.active || guided.finished" class="guided" aria-live="polite">
    <ol class="guided-steps" aria-label="导览进度">
      <li v-for="(t, i) in guided.titles" :key="i" :class="{ on: guided.active && i === guided.index, past: guided.finished || i < guided.index }" :title="t" />
    </ol>
    <template v-if="guided.active">
      <p class="guided-n">导览 {{ guided.index + 1 }} / {{ guided.titles.length }}</p>
      <h2>{{ guided.title }}</h2>
      <p class="guided-prompt">{{ guided.prompt }}</p>
      <div class="guided-actions">
        <button v-if="guided.paused" class="btn btn-main" data-guided="resume" @click="resumeGuided">继续导览</button>
        <button v-else class="btn" data-guided="pause" @click="pauseGuided">暂停</button>
        <button v-if="guided.confirm && !guided.paused" class="btn btn-main" data-guided="confirm" @click="confirmLeg">继续</button>
        <button class="btn" data-guided="skip" @click="skipLeg">跳过此段</button>
        <button class="link" data-guided="stop" @click="stopGuided">结束导览</button>
      </div>
      <p v-if="guided.paused" class="note" data-guided="paused">已暂停：镜头与这一段的计时都停在这里，timeout 不会把你推到下一段。</p>
    </template>
    <template v-else>
      <h2>导览结束</h2>
      <p class="guided-prompt">可以继续自由漫游：步行、空中，或单击建筑查看。</p>
      <div class="guided-actions"><button class="btn" data-guided="close" @click="stopGuided">关闭</button></div>
    </template>
  </section>
</template>
