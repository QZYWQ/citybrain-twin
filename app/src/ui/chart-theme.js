// ECharts canvas values mirrored from style.css. style.css stays the visual source; this file adds no new colour.
// SERIES.default is the idle bar, SERIES.active the selected bar, SERIES.dim the other bars while one is selected.

export const INK = { 1: '#eef3f5', 2: '#a9b6bd', 3: '#75838b' }
export const LINE = 'rgba(190,215,225,0.2)'
export const SPLIT = 'rgba(190,215,225,0.08)'
export const TOOLTIP = { bg: 'rgba(8,13,18,0.94)', border: 'rgba(190,215,225,0.2)', text: '#eef3f5' }
export const FONT_NUM = 'IBM Plex Mono, monospace'
export const ANIM_MS = 280
export const SERIES = { default: '#9fd8ea', active: '#e9fbff', dim: 'rgba(159,216,234,0.32)' }

const PROV_CLASS = { 开放: 'tag tag-open', 合成: 'tag tag-syn', 模拟: 'tag tag-sim' }

export function barOption ({ items = [], horizontal = false, color = '', unit = '', reduced = false } = {}) {
  const anyActive = items.some(i => i.active)
  const idle = color || SERIES.default
  const data = items.map(i => ({
    value: i.value,
    itemStyle: {
      color: i.active ? SERIES.active : anyActive ? SERIES.dim : (i.color || idle),
      borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
    },
  }))
  const animate = !reduced
  const catAxis = {
    type: 'category',
    data: items.map(i => i.label),
    inverse: horizontal,
    axisLine: { lineStyle: { color: LINE } },
    axisTick: { show: false },
    axisLabel: { color: INK[2], fontSize: 11, margin: 6 },
  }
  const valAxis = {
    type: 'value',
    splitLine: { lineStyle: { color: SPLIT } },
    axisLabel: { show: !horizontal, color: '#6f7d85', fontSize: 10, fontFamily: FONT_NUM },
  }
  return {
    animation: animate,
    animationDuration: animate ? ANIM_MS : 0,
    animationDurationUpdate: animate ? ANIM_MS : 0,
    grid: horizontal
      ? { left: 50, right: 50, top: 2, bottom: 2 }
      : { left: 38, right: 4, top: 8, bottom: 20 },
    tooltip: {
      trigger: 'item',
      backgroundColor: TOOLTIP.bg,
      borderColor: TOOLTIP.border,
      borderWidth: 1,
      textStyle: { color: TOOLTIP.text, fontSize: 12 },
      formatter: p => `${p.name}<br/><b>${p.value.toLocaleString()}</b> ${unit}`,
    },
    xAxis: horizontal ? valAxis : catAxis,
    yAxis: horizontal ? catAxis : valAxis,
    series: [{
      type: 'bar',
      data,
      barMaxWidth: horizontal ? 12 : 20,
      barCategoryGap: '26%',
      label: horizontal
        ? { show: true, position: 'right', color: INK[2], fontSize: 10, fontFamily: FONT_NUM, formatter: p => p.value.toLocaleString() }
        : { show: false },
      emphasis: { itemStyle: { color: SERIES.active } },
    }],
  }
}

export function createProvView () {
  let warned = false
  return (prov, { dev = false, warn = console.warn } = {}) => {
    if (prov == null || prov === '') return null
    const className = PROV_CLASS[prov]
    if (!className) {
      if (dev && !warned) {
        warned = true
        warn(`来源只接受开放、合成、模拟，已忽略「${prov}」`)
      }
      return null
    }
    return { text: prov, className }
  }
}

// One warning for the whole cockpit, not one per chart.
export const provBadge = createProvView()

export function watchHostSize (host, onSize, { ResizeObserver, requestAnimationFrame, cancelAnimationFrame }) {
  let frame = 0
  let generation = 0
  const schedule = () => {
    if (!(host.clientWidth > 0) || !(host.clientHeight > 0)) return
    const mine = ++generation
    if (frame) cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      if (mine !== generation) return
      onSize()
    })
  }
  const observer = new ResizeObserver(schedule)
  observer.observe(host)
  const listen = typeof globalThis.addEventListener === 'function'
  if (listen) globalThis.addEventListener('resize', schedule)
  return () => {
    generation++
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    observer.disconnect()
    if (listen) globalThis.removeEventListener('resize', schedule)
  }
}

export function watchReducedMotion (matchMedia, onChange) {
  const query = matchMedia('(prefers-reduced-motion: reduce)')
  const apply = () => onChange(!!query.matches)
  query.addEventListener('change', apply)
  apply()
  return () => query.removeEventListener('change', apply)
}
