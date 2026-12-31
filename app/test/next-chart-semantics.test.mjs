// What the city panel shows for floor area, and the shared bar-chart semantics (T03).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { presentShownFloorArea } from '../src/ui/floor-area.js'
import { SERIES, barOption, createProvView, watchHostSize, watchReducedMotion } from '../src/ui/chart-theme.js'

test('the shown set supplies the badge, and an unattributable area is not displayed', () => {
  const city = { floorAreaEstimate: 87707704, floorAreaProvenance: '合成', heightSources: { levels: 885 } }
  const levelsBox = { floorAreaEstimate: 1500000, floorAreaProvenance: '开放' }
  const openBox = presentShownFloorArea(levelsBox, city)
  assert.equal(openBox.showValue, true)
  assert.equal(openBox.prov, '开放')
  assert.equal(openBox.provClass, 'tag tag-open')
  assert.equal(openBox.text, '1.5')
  assert.equal(openBox.unit, 'km²')

  const cityOnly = presentShownFloorArea(null, city)
  assert.equal(cityOnly.prov, '合成')
  assert.equal(cityOnly.provClass, 'tag tag-syn')
  assert.equal(cityOnly.text, '87.7')
  assert.equal(cityOnly.unit, 'km²')
  assert.match(cityOnly.note, /基底面积×层数/)
  assert.match(cityOnly.note, /高度÷3\.3估算/)
  assert.equal(cityOnly.note.includes('楼高'), false)

  // 250000 m² is 25.0 万 m², below the 1 km² threshold.
  const small = presentShownFloorArea(null, { floorAreaEstimate: 250000, floorAreaProvenance: '合成' })
  assert.equal(small.showValue, true)
  assert.equal(small.text, '25.0')
  assert.equal(small.unit, '万 m²')
  assert.equal(small.provClass, 'tag tag-syn')

  const unknownBox = presentShownFloorArea(
    { floorAreaEstimate: 87707704, floorAreaProvenance: null, heightSources: { levels: 885, tagged: 106 } },
    city,
  )
  assert.equal(unknownBox.showValue, false)
  assert.equal(unknownBox.prov, null)
  assert.equal(unknownBox.text, null)
  assert.equal(unknownBox.mark, '—')
  assert.equal(JSON.stringify(unknownBox).includes('87.7'), false)
  assert.equal(JSON.stringify(unknownBox).includes('开放'), false)

  const empty = presentShownFloorArea({ floorAreaEstimate: 0, floorAreaProvenance: null }, city)
  assert.equal(empty.showValue, false)
  assert.equal(empty.prov, null)
  assert.equal(empty.mark, '—')
  assert.equal(JSON.stringify(empty).includes('0'), false)
})

test('bar colours keep the series, the selection and the dimmed bars distinct', () => {
  assert.equal(SERIES.default, '#9fd8ea')
  assert.equal(SERIES.active, '#e9fbff')
  assert.equal(SERIES.dim, 'rgba(159,216,234,0.32)')
  assert.equal(new Set([SERIES.default, SERIES.active, SERIES.dim]).size, 3)

  const idle = barOption({
    items: [{ key: 'a', label: '住宅', value: 12 }, { key: 'b', label: '办公', value: 7 }],
    unit: '栋',
    reduced: false,
  })
  assert.equal(idle.series[0].data[0].itemStyle.color, '#9fd8ea')
  assert.equal(idle.xAxis.axisLabel.color, '#a9b6bd')
  assert.equal(idle.yAxis.axisLabel.color, '#6f7d85')
  assert.equal(idle.tooltip.backgroundColor, 'rgba(8,13,18,0.94)')
  assert.equal(idle.animation, true)
  assert.equal(idle.animationDuration, 280)
  assert.equal(idle.animationDurationUpdate, 280)
  assert.deepEqual(idle.grid, { left: 38, right: 4, top: 8, bottom: 20 })
  assert.equal(idle.tooltip.formatter({ name: '住宅', value: 12 }), '住宅<br/><b>12</b> 栋')

  const picked = barOption({
    items: [{ key: 'a', label: '住宅', value: 12, active: true }, { key: 'b', label: '办公', value: 7 }],
    horizontal: true,
    color: '#3ea6ff',
    reduced: false,
  })
  assert.equal(picked.series[0].data[0].itemStyle.color, '#e9fbff')
  assert.equal(picked.series[0].data[1].itemStyle.color, 'rgba(159,216,234,0.32)')
  assert.notEqual(picked.series[0].data[1].itemStyle.color, '#3ea6ff')
  assert.deepEqual(picked.grid, { left: 50, right: 50, top: 2, bottom: 2 })

  const tinted = barOption({
    items: [{ key: 'a', label: '住宅', value: 12 }],
    color: '#3ea6ff',
    reduced: true,
  })
  assert.equal(tinted.series[0].data[0].itemStyle.color, '#3ea6ff')
  assert.equal(tinted.animation, false)
  assert.equal(tinted.animationDuration, 0)
  assert.equal(tinted.animationDurationUpdate, 0)
})

test('a bar source badge accepts only the three provenance words', () => {
  const resolve = createProvView()
  assert.deepEqual(resolve('开放'), { text: '开放', className: 'tag tag-open' })
  assert.deepEqual(resolve('合成'), { text: '合成', className: 'tag tag-syn' })
  assert.deepEqual(resolve('模拟'), { text: '模拟', className: 'tag tag-sim' })
  assert.equal(resolve(''), null)
  assert.equal(resolve(undefined), null)
  const warnings = []
  const warn = (message) => warnings.push(message)
  assert.equal(resolve('估算', { dev: true, warn }), null)
  assert.equal(resolve('不确定', { dev: true, warn }), null)
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].includes('估算'), true)
  assert.equal(warnings[0].includes('不确定'), false)
})

test('a burst of host sizes becomes one resize, and release drops a late frame', () => {
  let callback = null
  let observed = 0
  let disconnected = false
  class ResizeObserver {
    constructor (fn) { callback = fn }
    observe () { observed++ }
    disconnect () { disconnected = true }
  }
  const queued = []
  const host = { clientWidth: 0, clientHeight: 112 }
  let resizes = 0
  const stop = watchHostSize(host, () => { resizes++ }, {
    ResizeObserver,
    requestAnimationFrame: (fn) => { queued.push(fn); return queued.length },
    cancelAnimationFrame () {},
  })
  assert.equal(observed, 1)
  callback()
  assert.equal(queued.length, 0)
  host.clientWidth = 290
  callback()
  callback()
  assert.ok(queued.length >= 1)
  for (const fn of queued) fn()
  assert.equal(resizes, 1)
  stop()
  assert.equal(disconnected, true)
  for (const fn of queued) fn()
  assert.equal(resizes, 1)
})

test('a window resize measures the host again after the viewport changes', () => {
  let callback = null
  class ResizeObserver {
    constructor (fn) { callback = fn }
    observe () {}
    disconnect () {}
  }
  const queued = []
  const host = { clientWidth: 279, clientHeight: 112 }
  let resizes = 0
  const previousAdd = globalThis.addEventListener
  const previousRemove = globalThis.removeEventListener
  const listeners = new Map()
  globalThis.addEventListener = (name, fn) => listeners.set(name, fn)
  globalThis.removeEventListener = (name) => listeners.delete(name)
  const stop = watchHostSize(host, () => { resizes++ }, {
    ResizeObserver,
    requestAnimationFrame: (fn) => { queued.push(fn); return queued.length },
    cancelAnimationFrame () {},
  })
  host.clientWidth = 300
  listeners.get('resize')()
  for (const fn of queued) fn()
  assert.equal(resizes, 1)
  assert.equal(typeof callback, 'function')
  stop()
  assert.equal(listeners.has('resize'), false)
  globalThis.addEventListener = previousAdd
  globalThis.removeEventListener = previousRemove
})

test('reduced motion is read now and again when the preference changes', () => {
  const listeners = new Map()
  const query = {
    matches: false,
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
  }
  const seen = []
  const stop = watchReducedMotion(() => query, (reduced) => seen.push(reduced))
  assert.deepEqual(seen, [false])
  query.matches = true
  listeners.get('change')()
  assert.deepEqual(seen, [false, true])
  query.matches = false
  listeners.get('change')()
  assert.deepEqual(seen, [false, true, false])
  const restored = barOption({
    items: [{ key: 'a', label: '住宅', value: 12 }],
    reduced: false,
  })
  assert.equal(restored.animation, true)
  assert.equal(restored.animationDuration, 280)
  assert.equal(restored.animationDurationUpdate, 280)
  stop()
  assert.equal(listeners.has('change'), false)
})
