// T04 public UI behaviour: layout boundaries, reduced-motion URL entry, keyboard rows.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { parse as parseTpl, compile as compileTpl } from '@vue/compiler-dom'
import * as Vue from 'vue'
import { store } from '../src/ui/store.js'
import { PLACES } from '../src/ui/places.js'
import { applyBoot, bootEffects, closeRoamDock, dockOpensOnBoot, urlAutoStart } from '../src/ui/motion.js'

test('an ordinary visit keeps the roam dock closed at every viewport width', () => {
  assert.equal(dockOpensOnBoot(1100), false)
  assert.equal(dockOpensOnBoot(1101), false)
  assert.equal(dockOpensOnBoot(1279), false)
  assert.equal(dockOpensOnBoot(1280), false)
  assert.equal(dockOpensOnBoot(1920), false)
})

test('the ordinary HUD starts with the readout and both panels collapsed, and their buttons expose expansion', () => {
  const ctx = shellCtx()
  ctx.panelOpen = store.panelOpen
  ctx.store.layerTree = store.layerTree
  ctx.placeShown = true
  ctx.place = 'skyline'
  ctx.PLACES = PLACES
  for (const width of [430, 1920]) {
    ctx.uiWidth = width
    const home = renderShell(ctx).tree
    assert.equal(findClass(home, 'side'), null)
    assert.ok(findClass(home, 'place-card'))
    assert.equal(findClass(home, 'place-name').props['data-place'], 'skyline')
    assert.equal(findText(home, '数据面板').props['aria-expanded'], false)
    assert.equal(findText(home, '图层').props['aria-expanded'], false)
  }

  ctx.panelOpen = true
  ctx.store.layerTree = true
  ctx.treeShown = true
  ctx.place = 'street'
  const expanded = renderShell(ctx).tree
  assert.ok(findClass(expanded, 'side'))
  assert.equal(findClass(expanded, 'place-name').props['data-place'], 'street')
  assert.equal(findText(expanded, '图层').props['aria-expanded'], true)
})

test('a tour or guided address keeps the dock shut, and a reduced roam address opens it so the visitor can continue', () => {
  assert.equal(dockOpensOnBoot(1920, { tour: true }), false)
  assert.equal(dockOpensOnBoot(1920, { guided: true }), false)
  assert.equal(dockOpensOnBoot(1920, { roam: true, reduced: false }), false)
  assert.equal(dockOpensOnBoot(1440, { roam: true, reduced: true }), true)
  assert.equal(dockOpensOnBoot(1100, { roam: true, reduced: true }), true)
})

test('a reduced-motion address enters the tour, roam, or guided paused, and an explicit continue runs', () => {
  assert.equal(urlAutoStart({ kind: 'tour', reduced: true, explicit: false }), 'paused')
  assert.equal(urlAutoStart({ kind: 'roam', reduced: true, explicit: false }), 'paused')
  assert.equal(urlAutoStart({ kind: 'guided', reduced: true, explicit: false }), 'paused')
  assert.equal(urlAutoStart({ kind: 'guided', reduced: true, explicit: true }), 'run')
  assert.equal(urlAutoStart({ kind: 'tour', reduced: false, explicit: false }), 'run')
  assert.equal(urlAutoStart({ kind: 'aerial', reduced: true, explicit: false }), null)
})

test('reduced URL entry holds the tour and the guided, and pauses a roam after arming it', () => {
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1440, tour: true, reduced: true })), ['holdTour'])
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1440, guided: true, reduced: true })), ['holdGuided'])
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1440, roam: true, reduced: true })), ['playRoute', 'pauseRoute'])
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1440, tour: true, reduced: false })), ['playTour'])
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1440, roam: true, reduced: false })), ['playRoute'])
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1440, guided: true, reduced: false })), ['startGuided'])
  assert.deepEqual(bootEffects(applyBoot({ innerWidth: 1280 })), [])
})

test('boot asks the layout plan for the dock and the three existing addresses', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8')
  assert.equal(src.includes('innerWidth > 1100'), false)
  assert.equal(src.includes('applyBoot('), true)
  assert.equal(src.includes('bootEffects('), true)
  assert.equal(/has\(\s*['"]aerial['"]\s*\)/.test(src), false)
})

test('closing the roam dock stops a moving route and then shuts the dock', () => {
  const flying = { state: 'flying', open: true }
  const flyingCalls = []
  closeRoamDock(flying, {
    stopRoute () { flyingCalls.push('stop'); flying.state = 'idle' },
    drawRoute () { flyingCalls.push('draw') },
  })
  assert.deepEqual(flyingCalls, ['stop'])
  assert.equal(flying.open, false)

  const paused = { state: 'paused', open: true }
  const pausedCalls = []
  closeRoamDock(paused, {
    stopRoute () { pausedCalls.push('stop'); paused.state = 'idle' },
    drawRoute () { pausedCalls.push('draw') },
  })
  assert.deepEqual(pausedCalls, ['stop'])
  assert.equal(paused.open, false)

  const idle = { state: 'idle', open: true }
  const idleCalls = []
  closeRoamDock(idle, {
    stopRoute () { idleCalls.push('stop') },
    drawRoute () { idleCalls.push('draw') },
  })
  assert.deepEqual(idleCalls, ['draw'])
  assert.equal(idle.open, false)

  const dock = readFileSync(new URL('../src/ui/components/RoamDock.vue', import.meta.url), 'utf8')
  assert.equal(dock.includes('closeRoamDock('), true)
})

test('the tree-open card offset applies from 1101, and 1100 keeps the card on the left edge', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const shifted = rules.filter(r => hasSelector(r, '.hud.tree-open .card') && decl(r, 'left') === '262px')
  assert.equal(shifted.length, 1)
  assert.equal(shifted[0].media, '@media (min-width: 1101px)')
  const narrow = rules.find(r => r.media?.includes('max-width: 1100px') && hasSelector(r, '.card') && decl(r, 'left') === '8px')
  assert.ok(narrow)
})

test('at 1100 the story panel is centered and that rule comes after the wide story position', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const wide = rules.find(r => r.media == null && hasSelector(r, '.story') && decl(r, 'left') === 'auto')
  const narrow = rules.filter(r => r.media?.includes('max-width: 1100px') && hasSelector(r, '.story') && decl(r, 'left') === '50%')
  assert.equal(narrow.length, 1)
  assert.equal(narrow[0].index > wide.index, true)
  assert.equal(decl(narrow[0], 'right'), 'auto')
  assert.equal(decl(narrow[0], 'bottom'), '74px')
  assert.equal(decl(narrow[0], 'transform'), 'translateX(-50%)')
  assert.equal(decl(narrow[0], 'width'), 'min(460px, calc(100vw - 32px))')
})

test('1100 stacks the chrome in one column and hides the bottom bar', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const at = (selector, prop) => {
    const hits = rules.filter(r => r.media?.includes('max-width: 1100px') && hasSelector(r, selector) && decl(r, prop) !== undefined)
    assert.equal(hits.length, 1, `${selector} ${prop}`)
    return decl(hits[0], prop)
  }
  assert.equal(at('.bottom', 'display'), 'none')
  assert.equal(at('.tools', 'top'), '96px')
  assert.equal(at('.tree', 'top'), '136px')
  assert.equal(at('.tree', 'max-height'), '34vh')
  assert.equal(at('.side', 'bottom'), '64px')
  assert.equal(at('.side', 'max-height'), '40vh')
  assert.equal(at('.side.short', 'bottom'), '64px')
  assert.equal(at('.credit', 'left'), '8px')
  assert.equal(at('.credit', 'right'), '8px')
  assert.equal(at('.credit', 'bottom'), '8px')
  assert.equal(at('.credit', 'max-width'), 'none')
  assert.equal(at('.credit', 'text-align'), 'left')
  assert.equal(at('.card', 'top'), '200px')
  assert.equal(at('.card', 'left'), '8px')
  assert.equal(at('.card', 'right'), '8px')
  assert.equal(at('.card', 'width'), 'auto')
  assert.equal(at('.hud .card', 'width'), 'auto')
  assert.equal(at('.height-panel', 'top'), '136px')
  assert.equal(at('.height-panel', 'max-height'), '60vh')
  assert.equal(at('.height-panel', 'right'), '8px')
  assert.equal(at('.hud .viewshed-panel', 'right'), '8px')
  assert.equal(at('.sectionbox', 'left'), '8px')
  assert.equal(at('.sectionbox', 'right'), '8px')
  assert.equal(at('.sectionbox', 'width'), 'auto')
  assert.equal(at('.sectionbox', 'bottom'), '64px')
  assert.equal(at('.sectionbox', 'max-height'), '40vh')
  assert.equal(at('.sectionbox', 'overflow'), 'auto')
  assert.equal(at('.dock', 'top'), '136px')
  assert.equal(at('.dock', 'bottom'), 'auto')
  assert.equal(at('.viewbar', 'top'), '136px')
  assert.equal(at('.viewbar', 'left'), '8px')
  assert.equal(at('.viewbar', 'right'), '8px')
  assert.equal(at('.viewbar', 'transform'), 'none')
})

test('1101 to 1279 tightens the HUD with room for the playback and panel buttons', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const band = rules.filter(r => r.media === '@media (min-width: 1101px) and (max-width: 1279px)')
  const at = (selector, prop) => {
    const hits = band.filter(r => hasSelector(r, selector) && decl(r, prop) !== undefined)
    assert.equal(hits.length, 1, `${selector} ${prop}`)
    return decl(hits[0], prop)
  }
  assert.equal(at('.top', 'gap'), '14px')
  assert.equal(at('.brand', 'max-width'), '240px')
  assert.equal(at('.brand p', 'line-height'), '1.35')
  assert.equal(at('.modes button', 'padding'), '6px 10px')
  assert.equal(at('.modes button', 'white-space'), 'nowrap')
  assert.ok(band.every(rule => !hasSelector(rule, '.env') || decl(rule, 'margin-right') === undefined))
  assert.equal(at('.env', 'gap'), '10px')
  assert.equal(at('.clock input', 'width'), '96px')
  assert.equal(at('.seg button', 'padding'), '3px 8px')
  assert.equal(at('.tool-hint', 'display'), 'none')
  assert.equal(at('.tools', 'top'), '65px')
  assert.equal(at('.viewbar.vb-walk', 'left'), 'auto')
  assert.equal(at('.viewbar.vb-walk', 'right'), '358px')
  assert.equal(at('.viewbar.vb-walk', 'transform'), 'none')
  assert.equal(at('.viewbar.vb-aerial', 'right'), '358px')
  assert.equal(at('.viewbar.vb-inspect', 'right'), '358px')
  assert.equal(at('.vb-hint', 'display'), 'none')
  assert.equal(at('.play .btn', 'padding-inline'), '9px')
})

test('an open story or guided panel removes the roam dock from the layout', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const hiding = rules.filter(r => r.media == null && decl(r, 'display') === 'none' && hasSelector(r, '.hud:has(.story) .dock') && hasSelector(r, '.hud:has(.guided) .dock'))
  assert.equal(hiding.length, 1)
  const story = rules.find(r => r.media == null && hasSelector(r, '.story') && decl(r, 'left') === 'auto')
  assert.equal(hiding[0].index > story.index, true)
})

test('reduced motion cuts animation and transition on every element', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const blocks = rules.filter(r => r.media?.includes('prefers-reduced-motion: reduce'))
  const star = blocks.find(r => hasSelector(r, '*') && hasSelector(r, '*::before') && hasSelector(r, '*::after'))
  assert.ok(star)
  assert.equal(decl(star, 'animation-duration'), '.01ms !important')
  assert.equal(decl(star, 'animation-iteration-count'), '1 !important')
  assert.equal(decl(star, 'transition-duration'), '.01ms !important')
  assert.equal(decl(star, 'scroll-behavior'), 'auto !important')
  const hud = blocks.find(r => hasSelector(r, '.hud') && hasSelector(r, '.labels'))
  assert.equal(decl(hud, 'transition'), 'none')
  assert.equal(blocks.some(r => r.selector.includes('.selbar') && decl(r, 'animation') === 'none'), false)
})

test('the bookmark name keeps the signal focus ring and its bottom line', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const edit = rules.find(r => r.media == null && hasSelector(r, '.bm-edit:hover') && hasSelector(r, '.bm-edit:focus'))
  assert.ok(edit)
  assert.equal(decl(edit, 'border-bottom-color'), 'var(--line)')
  assert.equal(edit.body.includes('outline'), false)
  const ring = rules.find(r => r.media == null && hasSelector(r, 'button:focus-visible') && hasSelector(r, 'input:focus-visible') && hasSelector(r, '[tabindex]:focus-visible'))
  assert.equal(decl(ring, 'outline'), '1.5px solid var(--signal)')
  assert.equal(decl(ring, 'outline-offset'), '2px')
})

test('a focused bar row shows a signal ring and does not change the row height', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const row = rules.find(r => r.media == null && hasSelector(r, '.datatable tr:focus-visible'))
  assert.ok(row)
  assert.equal(decl(row, 'outline'), '1.5px solid var(--signal)')
  assert.equal(decl(row, 'outline-offset'), '-2px')
  assert.equal(decl(row, 'background'), 'rgba(127, 227, 255, .08)')
  assert.equal(row.body.includes('height'), false)
  assert.equal(row.body.includes('padding'), false)
  const cells = rules.find(r => r.media == null && hasSelector(r, '.datatable tr:focus-visible td'))
  assert.equal(decl(cells, 'color'), 'var(--signal)')
})

test('a focused section pipe uses a white stroke and not the signal ring', () => {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const mark = rules.find(r => r.media == null && hasSelector(r, '.sectionbox .pipe:focus-visible'))
  assert.equal(decl(mark, 'outline'), 'none')
  const circle = rules.find(r => r.media == null && hasSelector(r, '.sectionbox .pipe:focus-visible circle'))
  assert.equal(decl(circle, 'stroke'), '#fff')
  assert.equal(decl(circle, 'stroke-width'), '2.4')
  assert.equal(decl(circle, 'filter'), 'drop-shadow(0 0 2px #000)')
  const ring = rules.find(r => r.media == null && hasSelector(r, 'button:focus-visible'))
  assert.equal(decl(ring, 'outline'), '1.5px solid var(--signal)')
})

test('a bar table row is reached with Tab and chosen with Enter or Space', () => {
  const [row] = templateTags(readFileSync(new URL('../src/ui/components/Bars.vue', import.meta.url), 'utf8'), 'tr')
  assert.ok(row)
  assert.equal(attr(row, 'tabindex'), '0')
  assert.equal(row.props.some(p => p.type === 6 && p.name === 'role'), false)
  assert.equal(bound(row, 'aria-label'), '`${i.label}，${i.value} ${unit}，选择`')
  assert.match(handler(row, 'keydown', ['enter', 'prevent']), /emit\('pick', i\)/)
  assert.match(handler(row, 'keydown', ['space', 'prevent']), /emit\('pick', i\)/)
})

test('a narrow screen has 更多 and it opens a bottom action sheet', () => {
  const wide = renderShell({ uiWidth: 1101 })
  assert.equal(findText(wide.tree, '更多'), null)
  const shell = renderShell({ uiWidth: 1100 })
  const more = findText(shell.tree, '更多')
  assert.ok(more)
  assert.equal(more.props['aria-haspopup'], 'dialog')
  more.props.onClick()
  const opened = renderShell(shell.ctx)
  const sheet = findRole(opened.tree, 'dialog')
  assert.ok(sheet)
  assert.equal(sheet.props['aria-modal'], 'true')
  assert.equal(sheet.props['aria-label'], '更多入口')
  assert.match(sheet.props.class, /more-sheet/)
  assert.equal(styleText(sheet.props), '')
  const css = readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8')
  assert.match(css, /\.more-sheet\s*\{[^}]*position:\s*absolute;[^}]*bottom:\s*0;/)
  const labels = buttonTexts(sheet)
  assert.ok(labels.includes('步行'))
  assert.ok(labels.includes('导览'))
  assert.ok(labels.includes('业务故事'))
  assert.equal(labels.some(label => /aerial/i.test(label)), false)
  assert.equal(aerialHref(sheet), false)
  assert.equal(urlAutoStart({ kind: 'aerial', reduced: true, explicit: false }), null)
  assert.equal(urlAutoStart({ kind: 'aerial', reduced: false, explicit: true }), null)
})

test('the more sheet sits outside the HUD, and only the HUD is inert', () => {
  const shell = renderShell({ uiWidth: 1100, moreOpen: true })
  const hud = findClass(shell.tree, 'hud')
  const sheet = findRole(shell.tree, 'dialog')
  assert.ok(hud)
  assert.ok(sheet)
  assert.equal(enclosedBy(shell.tree, sheet, node => classNames(node.props).includes('hud')), false)
  assert.equal(enclosedBy(shell.tree, sheet, node => truthyInert(node.props)), false)
  assert.equal(truthyInert(hud.props), true)
  assert.equal(truthyInert(sheet.props), false)
})

test('Escape closes one layer and focus returns to the opener, otherwise 更多 or 查询', async () => {
  const logic = await appLogic()
  const state = {
    moreOpen: true,
    tour: true,
    story: true,
    roam: true,
    guided: true,
    height: true,
    viewshed: true,
    selection: true,
    away: true,
    tool: 'box',
    panels: true,
  }
  const order = []
  for (;;) {
    const step = logic.escapeOne(state)
    assert.equal(typeof step.action === 'string' || step.action === null, true)
    if (!step.action) break
    order.push(step.action)
    clearLayer(state, step.action)
  }
  assert.deepEqual(order, [
    'close-more',
    'stop-tour',
    'stop-story',
    'stop-route',
    'stop-guided',
    'close-height',
    'close-viewshed',
    'clear-selection',
    'back',
    'tool-inspect',
    'close-panels',
  ])
  assert.equal(logic.escapeOne({
    moreOpen: false,
    tour: false,
    story: false,
    roam: false,
    guided: true,
    height: false,
    viewshed: false,
    selection: true,
    away: true,
    tool: 'height',
  }).action, 'stop-guided')

  const seen = []
  const shell = renderShell({
    uiWidth: 1100,
    moreOpen: true,
    escapeLayers: {
      moreOpen: true,
      tour: true,
      story: false,
      roam: false,
      guided: true,
      height: false,
      viewshed: false,
      selection: true,
      away: false,
      tool: 'inspect',
    },
    escapeOne: logic.escapeOne,
    takeEscape: (step) => seen.push(step.action),
  })
  const sheet = findRole(shell.tree, 'dialog')
  const press = () => sheet.props.onKeydown({ key: 'Escape', preventDefault () {}, stopPropagation () {} })
  press()
  shell.ctx.escapeLayers.moreOpen = false
  press()
  assert.deepEqual(seen, ['close-more', 'stop-tour'])

  const opener = { name: '导览' }
  const more = { name: '更多' }
  const query = { name: '查询' }
  const chosen = []
  const mark = (el) => Object.assign(el, { focus () { chosen.push(el.name) } })
  mark(opener); mark(more); mark(query)
  logic.focusRestore({ opener, openerVisible: true, more, moreVisible: true, query, queryVisible: true }).focus()
  logic.focusRestore({ opener, openerVisible: false, more, moreVisible: true, query, queryVisible: true }).focus()
  logic.focusRestore({ opener, openerVisible: false, more, moreVisible: false, query, queryVisible: true }).focus()
  assert.deepEqual(chosen, ['导览', '更多', '查询'])
})

test('a scene pick records 查询, and a chart pick records the row', async () => {
  const logic = await appLogic()
  const query = { name: '查询' }
  const more = { name: '更多' }
  const row = { name: '住宅' }
  assert.equal(logic.openerAfterPick({ source: 'click', query, entry: null, current: more }), query)
  assert.equal(logic.openerAfterPick({ source: 'chart', query, entry: row, current: more }), row)
  assert.equal(logic.openerAfterPick({ source: 'chart', query, entry: null, current: more }), query)
  assert.equal(logic.openerAfterPick({ source: 'box', query, entry: null, current: more }), more)
  const order = []
  const items = ['关闭', '步行', '播放演示'].map(name => ({ name, focus () { order.push(name) } }))
  const event = { key: 'Tab', shiftKey: false, active: items[2], preventDefault () { order.push('prevent') } }
  assert.equal(logic.trapTab(event, items), true)
  assert.deepEqual(order, ['prevent', '关闭'])
})

test('at 1100, opening 导览 or 故事 from 更多 closes the dock, the analysis, and the section', async () => {
  const logic = await appLogic()
  const guided = logic.narrowOpening(1100, 'guided', { dock: true, analysis: true, section: true })
  assert.equal(guided.open, 'guided')
  assert.deepEqual(guided.closed, ['dock', 'analysis', 'section'])
  assert.equal(guided.dock, false)
  assert.equal(guided.analysis, false)
  assert.equal(guided.section, false)

  const story = logic.narrowOpening(1100, 'story', { dock: true, analysis: true, section: true })
  assert.equal(story.open, 'story')
  assert.deepEqual(story.closed, ['dock', 'analysis', 'section'])
  assert.equal(story.dock, false)
  assert.equal(story.analysis, false)
  assert.equal(story.section, false)

  const wide = logic.narrowOpening(1101, 'guided', { dock: true, analysis: true, section: true })
  assert.equal(wide.open, 'guided')
  assert.deepEqual(wide.closed, [])
  assert.equal(wide.dock, true)
  assert.equal(wide.analysis, true)
  assert.equal(wide.section, true)

  const setup = parseSfc(readFileSync(new URL('../src/ui/App.vue', import.meta.url), 'utf8'), { filename: 'App.vue' }).descriptor.scriptSetup.content
  assert.match(setup, /function toggleGuided[\s\S]*?closeForNarrow\('guided'\)/)
  assert.match(setup, /function toggleStory[\s\S]*?closeForNarrow\('story'\)/)
  assert.match(setup, /function closeForNarrow[\s\S]*?narrowOpening\(/)
})

test('the more sheet closes itself, puts two actions in each column, and keeps fps read-only', () => {
  const shell = renderShell(sheetAt(42))
  const sheet = findRole(shell.tree, 'dialog')
  assert.ok(sheet)
  const close = findNamedButton(sheet, '关闭')
  assert.ok(close)
  const seen = []
  shell.ctx.takeEscape = (step) => {
    seen.push(step?.action)
    if (step?.action === 'close-more') shell.ctx.moreOpen = false
  }
  close.props.onClick()
  assert.deepEqual(seen, ['close-more'])
  assert.equal(findRole(renderShell(shell.ctx).tree, 'dialog'), null)

  const columns = actionColumns(sheet)
  assert.equal(columns.length, 3)
  assert.deepEqual(columns.map(col => buttonTexts(col)), [
    ['步行', '空中'],
    ['导览', '漫游'],
    ['业务故事', '播放演示'],
  ])

  const readout = findReadout(sheet)
  assert.ok(readout)
  assert.notEqual(readout.type, 'button')
  assert.equal(readout.props?.onClick, undefined)
  assert.match(nodeText(readout), /42/)
  assert.match(nodeText(readout), /H 隐藏界面/)
  assert.equal(buttonTexts(sheet).some(label => label.includes('隐藏')), false)
  const sequence = []
  walkNodes(sheet, (node) => {
    if (node.type === 'button') sequence.push(nodeText(node).trim())
    if (node === readout) sequence.push('READOUT')
  })
  assert.equal(sequence.at(-1), 'READOUT')
})

test('Escape while flying stops the route and then closes the dock', async () => {
  const logic = await appLogic()
  const roam = { state: 'flying', open: true }
  const seen = []
  logic.escapeRoam(roam, {
    stopRoute () {
      seen.push(roam.open ? 'stop-while-open' : 'stop-after-close')
      roam.state = 'idle'
    },
  })
  assert.deepEqual(seen, ['stop-while-open'])
  assert.equal(roam.state, 'idle')
  assert.equal(roam.open, false)

  const setup = parseSfc(readFileSync(new URL('../src/ui/App.vue', import.meta.url), 'utf8'), { filename: 'App.vue' }).descriptor.scriptSetup.content
  assert.match(setup, /action === 'stop-route'\) escapeRoam\(roam/)
})

test('at 1100 an open card stays visible and the tree, side panel, and dock leave the layout', async () => {
  const faces = [
    ['card', ['card']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['dock', ['dock']],
  ]
  const narrow = await taskFaces(1100, 'card', faces)
  assert.equal(narrow.card, 'visible')
  expectYielded(narrow.tree, 'tree')
  expectYielded(narrow.side, 'side')
  expectYielded(narrow.dock, 'dock')

  const wide = await taskFaces(1101, 'card', faces)
  assert.equal(wide.card, 'visible')
  assert.equal(wide.tree, 'visible')
  assert.equal(wide.side, 'visible')
  assert.equal(wide.dock, 'visible')
})

test('at 1100 an open analysis stays visible and the tree, side panel, dock, and card leave the layout', async () => {
  const faces = [
    ['analysis', ['height-panel']],
    ['viewshed', ['height-panel', 'viewshed-panel']],
    ['card', ['card']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['dock', ['dock']],
  ]
  const narrow = await taskFaces(1100, 'analysis', faces)
  assert.equal(narrow.analysis, 'visible')
  assert.equal(narrow.viewshed, 'visible')
  expectYielded(narrow.tree, 'tree')
  expectYielded(narrow.side, 'side')
  expectYielded(narrow.dock, 'dock')
  expectYielded(narrow.card, 'card')

  const wide = await taskFaces(1101, 'analysis', faces)
  assert.equal(wide.analysis, 'visible')
  assert.equal(wide.viewshed, 'visible')
  assert.equal(wide.card, 'visible')
  assert.equal(wide.tree, 'visible')
  assert.equal(wide.side, 'visible')
  assert.equal(wide.dock, 'visible')
})

test('at 1100 an open story or guided tour stays visible and the tree, side panel, and dock leave the layout', async () => {
  const storyFaces = [
    ['story', ['guided', 'story']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['dock', ['dock']],
  ]
  const story = await taskFaces(1100, 'story', storyFaces)
  assert.equal(story.story, 'visible')
  expectYielded(story.tree, 'tree')
  expectYielded(story.side, 'side')
  expectYielded(story.dock, 'dock')
  const storyWide = await taskFaces(1101, 'story', storyFaces)
  assert.equal(storyWide.story, 'visible')
  assert.equal(storyWide.tree, 'visible')
  assert.equal(storyWide.side, 'visible')
  expectYielded(storyWide.dock, 'dock')

  const guidedFaces = [
    ['guided', ['guided']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['dock', ['dock']],
  ]
  const guided = await taskFaces(1100, 'guided', guidedFaces)
  assert.equal(guided.guided, 'visible')
  expectYielded(guided.tree, 'tree')
  expectYielded(guided.side, 'side')
  expectYielded(guided.dock, 'dock')
  const guidedWide = await taskFaces(1101, 'guided', guidedFaces)
  assert.equal(guidedWide.guided, 'visible')
  assert.equal(guidedWide.tree, 'visible')
  assert.equal(guidedWide.side, 'visible')
  expectYielded(guidedWide.dock, 'dock')
})

test('at 1100 an open story or guided tour yields the card', async () => {
  const logic = await appLogic()
  const story = await taskFaces(1100, 'story', [
    ['story', ['guided', 'story']],
    ['card', ['card']],
  ])
  assert.equal(story.story, 'visible')
  expectYielded(story.card, 'card')
  const storyPlan = logic.narrowOpening(1100, 'card', {
    story: true,
    guided: false,
    section: false,
    selection: true,
    dock: false,
    analysis: false,
  })
  assert.equal(storyPlan.open, 'story')
  const storyAfterPick = await taskFaces(1100, storyPlan.open, [
    ['story', ['guided', 'story']],
    ['card', ['card']],
  ])
  assert.equal(storyAfterPick.story, 'visible')
  expectYielded(storyAfterPick.card, 'card')

  const guided = await taskFaces(1100, 'guided', [
    ['guided', ['guided']],
    ['card', ['card']],
  ])
  assert.equal(guided.guided, 'visible')
  expectYielded(guided.card, 'card')
  const guidedPlan = logic.narrowOpening(1100, 'card', {
    story: false,
    guided: true,
    section: false,
    selection: true,
    dock: false,
    analysis: false,
  })
  assert.equal(guidedPlan.open, 'guided')
  const guidedAfterPick = await taskFaces(1100, guidedPlan.open, [
    ['guided', ['guided']],
    ['card', ['card']],
  ])
  assert.equal(guidedAfterPick.guided, 'visible')
  expectYielded(guidedAfterPick.card, 'card')

  const wide = await taskFaces(1101, 'story', [
    ['story', ['guided', 'story']],
    ['card', ['card']],
  ])
  assert.equal(wide.story, 'visible')
  assert.equal(wide.card, 'visible')
})

test('at 1100 an open section stays visible and the side panel, dock, and card leave the layout', async () => {
  const faces = [
    ['section', ['sectionbox']],
    ['card', ['card']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['dock', ['dock']],
  ]
  const narrow = await taskFaces(1100, 'section', faces)
  assert.equal(narrow.section, 'visible')
  assert.equal(narrow.tree, 'visible')
  expectYielded(narrow.side, 'side')
  expectYielded(narrow.dock, 'dock')
  expectYielded(narrow.card, 'card')

  const wide = await taskFaces(1101, 'section', faces)
  assert.equal(wide.section, 'visible')
  assert.equal(wide.tree, 'visible')
  assert.equal(wide.side, 'visible')
  assert.equal(wide.dock, 'visible')
  assert.equal(wide.card, 'visible')
})

test('at 1100 a selection while the section stays yields the card', async () => {
  const logic = await appLogic()
  const plan = logic.narrowOpening(1100, 'card', {
    story: false,
    guided: false,
    section: true,
    selection: true,
    dock: false,
    analysis: false,
  })
  const faces = await taskFaces(1100, plan.open, [
    ['section', ['sectionbox']],
    ['card', ['card']],
    ['tree', ['tree']],
  ])
  assert.equal(faces.section, 'visible')
  expectYielded(faces.card, 'card')
  assert.equal(faces.tree, 'visible')
  assert.equal(plan.open, 'section')
  assert.equal(plan.section, true)

  const wide = logic.narrowOpening(1101, 'card', {
    section: true,
    selection: true,
    dock: false,
    analysis: false,
  })
  assert.equal(wide.open, 'card')
  const wideFaces = await taskFaces(1101, wide.open, [
    ['section', ['sectionbox']],
    ['card', ['card']],
  ])
  assert.equal(wideFaces.section, 'visible')
  assert.equal(wideFaces.card, 'visible')

  const setup = parseSfc(readFileSync(new URL('../src/ui/App.vue', import.meta.url), 'utf8'), { filename: 'App.vue' }).descriptor.scriptSetup.content
  assert.match(setup, /function syncNarrow[\s\S]*?narrowOpening\(uiWidth\.value,/)
})

test('at 1100 an open dock stays visible and the tree, side panel, card, analysis, and section leave the layout', async () => {
  const faces = [
    ['dock', ['dock']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['card', ['card']],
    ['analysis', ['height-panel']],
    ['viewshed', ['height-panel', 'viewshed-panel']],
    ['section', ['sectionbox']],
  ]
  const narrow = await taskFaces(1100, 'dock', faces)
  assert.equal(narrow.dock, 'visible')
  expectYielded(narrow.tree, 'tree')
  expectYielded(narrow.side, 'side')
  expectYielded(narrow.card, 'card')
  expectYielded(narrow.analysis, 'analysis')
  expectYielded(narrow.viewshed, 'viewshed')
  expectYielded(narrow.section, 'section')

  const wide = await taskFaces(1101, 'dock', faces)
  assert.equal(wide.dock, 'visible')
  assert.equal(wide.tree, 'visible')
  assert.equal(wide.side, 'visible')
  assert.equal(wide.card, 'visible')
  assert.equal(wide.analysis, 'visible')
  assert.equal(wide.viewshed, 'visible')
  assert.equal(wide.section, 'visible')
})

test('at 1100, opening the dock from 更多 clears the selection and closes analysis before the dock is the one task', async () => {
  const logic = await appLogic()
  const plan = logic.narrowOpening(1100, 'dock', {
    fromMore: true,
    dock: false,
    analysis: true,
    section: true,
    selection: true,
  })
  assert.equal(plan.open, 'dock')
  assert.equal(plan.selection, false)
  assert.equal(plan.analysis, false)
  assert.equal(plan.dock, true)
  const faces = await taskFaces(1100, plan.open, [
    ['dock', ['dock']],
    ['tree', ['tree']],
    ['side', ['side']],
    ['card', ['card']],
    ['analysis', ['height-panel']],
    ['section', ['sectionbox']],
  ])
  assert.equal(faces.dock, 'visible')
  expectYielded(faces.tree, 'tree')
  expectYielded(faces.side, 'side')
  expectYielded(faces.card, 'card')
  expectYielded(faces.analysis, 'analysis')
  expectYielded(faces.section, 'section')

  const wide = logic.narrowOpening(1101, 'dock', {
    fromMore: true,
    dock: false,
    analysis: true,
    section: true,
    selection: true,
  })
  assert.equal(wide.analysis, true)
  assert.notEqual(wide.selection, false)
  const direct = logic.narrowOpening(1100, 'dock', {
    fromMore: false,
    dock: false,
    analysis: true,
    section: true,
    selection: true,
  })
  assert.equal(direct.analysis, true)
  assert.notEqual(direct.selection, false)

  const setup = parseSfc(readFileSync(new URL('../src/ui/App.vue', import.meta.url), 'utf8'), { filename: 'App.vue' }).descriptor.scriptSetup.content
  assert.match(setup, /function fromSheet[\s\S]*?run\(e, 'more'\)/)
  assert.match(setup, /function toggleRoam[\s\S]*?narrowOpening\(uiWidth\.value, 'dock'/)
})

test('a section pipe is reached with Tab and chosen with Enter or Space', () => {
  const pipe = templateTags(readFileSync(new URL('../src/ui/components/SectionChart.vue', import.meta.url), 'utf8'), 'g')
    .find(el => attr(el, 'class') === 'pipe')
  assert.ok(pipe)
  assert.equal(attr(pipe, 'role'), 'button')
  assert.equal(attr(pipe, 'tabindex'), '0')
  assert.equal(bound(pipe, 'aria-label'), '`${c.layerZh} DN${c.dn}，${c.material}，埋深 ${c.depth} m，选择`')
  assert.match(handler(pipe, 'keydown', ['enter', 'prevent']), /showPipe\(c\.pipe\)/)
  assert.match(handler(pipe, 'keydown', ['space', 'prevent']), /showPipe\(c\.pipe\)/)
})

const GLOBALS = new Set(['String', 'Number', 'Boolean', 'Object', 'Array', 'Math', 'JSON', 'undefined', 'NaN', 'Infinity', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'Date', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Error', 'Symbol', 'BigInt'])

function renderShell (overrides = {}) {
  const src = readFileSync(new URL('../src/ui/App.vue', import.meta.url), 'utf8')
  const parsed = parseSfc(src, { filename: 'App.vue' })
  assert.equal(parsed.errors.length, 0)
  const { code } = compileTpl(parsed.descriptor.template.content, { mode: 'function' })
  const render = new Function('Vue', code)(Vue)
  const ctx = Object.assign(shellCtx(), overrides.ctx || overrides)
  const proxy = new Proxy(ctx, {
    has (target, key) {
      return typeof key === 'string' && !key.startsWith('_') && !GLOBALS.has(key)
    },
    get (target, key) {
      if (key in target) return target[key]
      if (typeof key === 'symbol') return undefined
      return () => {}
    },
    set (target, key, value) {
      target[key] = value
      return true
    },
  })
  const warn = console.warn
  console.warn = () => {}
  let tree
  try { tree = render(proxy) }
  finally { console.warn = warn }
  return { ctx, tree }
}

function shellCtx () {
  return {
    store: {
      ready: true,
      hideUi: false,
      mode: 'city',
      tool: 'inspect',
      hour: 12,
      weather: 'clear',
      labels: [],
      tour: { playing: false, caption: '', sub: '', t: 0, duration: 1, big: false, top: false },
      layerTree: false,
      perf: false,
      scene: { buildings: true },
      synthetic: false,
      stats: { fps: 0 },
      section: null,
      sectionDraft: null,
      selection: null,
      layers: [],
    },
    treeShown: false,
    roam: { open: false, state: 'idle', progress: 0 },
    guided: { active: false },
    story: { key: null, choosing: false },
    view: { mode: 'map' },
    panelOpen: true,
    placeShown: false,
    uiWidth: 1280,
    moreOpen: false,
    TOOLS: [
      { k: 'inspect', zh: '查询' },
      { k: 'box', zh: '框选' },
      { k: 'height', zh: '控高' },
      { k: 'viewshed', zh: '可视域' },
    ],
    WEATHER: [{ k: 'clear', zh: '晴' }],
    hourText: '12:00',
    hint: '',
    selLabel: '',
    queryMs: null,
    dragRect: null,
    pitOutline: null,
    boxStyle: null,
    LAMP: {},
    labelEls: [],
  }
}

function walkNodes (node, visit, parent = null) {
  if (node == null || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walkNodes(child, visit, parent)
    return
  }
  visit(node, parent)
  const children = node.type === Vue.Transition ? node.children?.default?.() : node.children
  if (typeof children === 'string' || typeof children === 'number') return
  if (Array.isArray(children)) {
    for (const child of children) walkNodes(child, visit, node)
  } else if (children && typeof children === 'object') walkNodes(children, visit, node)
}

function findText (tree, text) {
  let found = null
  walkNodes(tree, (node) => {
    if (found) return
    if (node.children === text) found = node
  })
  return found
}

function findRole (tree, role) {
  let found = null
  walkNodes(tree, (node) => {
    if (!found && node.props?.role === role) found = node
  })
  return found
}

function sheetAt (fps) {
  const ctx = shellCtx()
  ctx.uiWidth = 1100
  ctx.moreOpen = true
  ctx.store.stats.fps = fps
  return ctx
}

function nodeText (node) {
  const kids = node?.children
  if (typeof kids === 'string' || typeof kids === 'number') return String(kids)
  if (Array.isArray(kids)) return kids.map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : nodeText(child)).join('')
  if (kids && typeof kids === 'object') return nodeText(kids)
  return ''
}

function findNamedButton (root, name) {
  let found = null
  walkNodes(root, (node) => {
    if (found || node.type !== 'button') return
    if (nodeText(node).trim() === name || node.props?.['aria-label'] === name) found = node
  })
  return found
}

function elementKids (node) {
  const kids = Array.isArray(node.children) ? node.children : []
  return kids.filter(child => child && typeof child === 'object' && typeof child.type === 'string')
}

function actionColumns (sheet) {
  const found = []
  walkNodes(sheet, (node) => {
    if (node.type !== 'div') return
    const kids = elementKids(node)
    if (kids.length === 2 && kids.every(el => el.type === 'button')) found.push(node)
  })
  return found
}

function findReadout (sheet) {
  const hits = []
  walkNodes(sheet, (node) => {
    if (typeof node.type !== 'string' || node.type === 'button') return
    if (nodeText(node).includes('H 隐藏界面')) hits.push(node)
  })
  return hits.find(node => !hits.some(other => other !== node && enclosedBy(sheet, other, item => item === node))) || null
}

function buttonTexts (root) {
  const labels = []
  walkNodes(root, (node) => {
    if (node.type === 'button' && typeof node.children === 'string') labels.push(node.children)
  })
  return labels
}

function styleText (props) {
  const style = props?.style
  if (style == null) return ''
  if (typeof style === 'string') return style
  return Object.entries(style).map(([key, value]) => `${key}:${value}`).join(';')
}

function classNames (props) {
  const value = props?.class
  if (value == null) return []
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean)
  if (Array.isArray(value)) return value.flatMap(item => classNames({ class: item }))
  if (typeof value === 'object') return Object.keys(value).filter(key => value[key])
  return []
}

function findClass (tree, name) {
  let found = null
  walkNodes(tree, (node) => {
    if (!found && classNames(node.props).includes(name)) found = node
  })
  return found
}

function truthyInert (props) {
  const value = props?.inert
  return value === '' || value === true || value === 'true'
}

function enclosedBy (tree, target, pred) {
  const parents = new Map()
  walkNodes(tree, (node, parent) => { if (parent) parents.set(node, parent) })
  let cursor = parents.get(target) || null
  while (cursor) {
    if (pred(cursor)) return true
    cursor = parents.get(cursor) || null
  }
  return false
}

function aerialHref (root) {
  let hit = false
  walkNodes(root, (node) => {
    for (const value of Object.values(node.props || {})) {
      if (typeof value === 'string' && (/[?&]aerial(?:=|&|$)/.test(value) || value.includes('aerial=1'))) hit = true
    }
  })
  return hit
}

async function appLogic () {
  const src = readFileSync(new URL('../src/ui/App.vue', import.meta.url), 'utf8')
  const parsed = parseSfc(src, { filename: 'App.vue' })
  assert.equal(parsed.errors.length, 0)
  const content = parsed.descriptor.script?.content
  assert.equal(typeof content, 'string')
  const href = `data:text/javascript;charset=utf-8,${encodeURIComponent(content)}`
  return import(href)
}

function clearLayer (state, action) {
  if (action === 'close-more') state.moreOpen = false
  else if (action === 'stop-tour') state.tour = false
  else if (action === 'stop-story') state.story = false
  else if (action === 'stop-route') state.roam = false
  else if (action === 'stop-guided') state.guided = false
  else if (action === 'close-height') state.height = false
  else if (action === 'close-viewshed') state.viewshed = false
  else if (action === 'clear-selection') state.selection = false
  else if (action === 'back') state.away = false
  else if (action === 'tool-inspect') state.tool = 'inspect'
  else if (action === 'close-panels') state.panels = false
}

function templateTags (source, tag) {
  const parsed = parseSfc(source, { filename: 'component.vue' })
  assert.equal(parsed.errors.length, 0)
  const ast = parseTpl(parsed.descriptor.template.content)
  const found = []
  const walk = (node) => {
    if (node.type === 1 && node.tag === tag) found.push(node)
    for (const child of node.children || []) walk(child)
  }
  walk(ast)
  return found
}

function attr (el, name) {
  const prop = el.props.find(p => p.type === 6 && p.name === name)
  return prop?.value?.content
}

function bound (el, name) {
  const prop = el.props.find(p => p.type === 7 && p.name === 'bind' && p.arg?.content === name)
  return prop?.exp?.content
}

function handler (el, event, modifiers) {
  const names = (prop) => (prop.modifiers || []).map(m => typeof m === 'string' ? m : m.content)
  const prop = el.props.find(p => p.type === 7 && p.name === 'on' && p.arg?.content === event && modifiers.every(m => names(p).includes(m)))
  return prop?.exp?.content || ''
}

function cssRules (css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  function matchBrace (text, open) {
    let depth = 0
    for (let i = open; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}') {
        depth--
        if (depth === 0) return i
      }
    }
    throw new Error('unbalanced css')
  }
  function walk (text, media, from) {
    let i = 0
    while (i < text.length) {
      while (i < text.length && /\s/.test(text[i])) i++
      if (i >= text.length) break
      if (text.startsWith('@media', i)) {
        const open = text.indexOf('{', i)
        const query = text.slice(i, open).replace(/\s+/g, ' ').trim()
        const close = matchBrace(text, open)
        walk(text.slice(open + 1, close), query, from + open + 1)
        i = close + 1
        continue
      }
      if (text[i] === '@') {
        const open = text.indexOf('{', i)
        const close = matchBrace(text, open)
        i = close + 1
        continue
      }
      const open = text.indexOf('{', i)
      if (open < 0) break
      const selector = text.slice(i, open).replace(/\s+/g, ' ').trim()
      const close = matchBrace(text, open)
      rules.push({ media, selector, body: text.slice(open + 1, close), index: from + open })
      i = close + 1
    }
  }
  walk(clean, null, 0)
  return rules
}

function hasSelector (rule, name) {
  return rule.selector.split(',').map(s => s.trim()).includes(name)
}

function expectYielded (state, name) {
  assert.ok(state === 'none' || state === 'inert', `${name} is ${state}`)
}

async function taskFaces (width, opened, faces) {
  const logic = await appLogic()
  const narrowTask = typeof logic.narrowTask === 'function' ? logic.narrowTask : () => null
  const shell = renderShell({ uiWidth: width, openedTask: opened, narrowTask })
  const hud = findClass(shell.tree, 'hud')
  assert.ok(hud)
  const painted = paintFaces(width, classNames(hud.props), faces)
  for (const [key, classes] of faces) {
    const node = classes.map(name => findClass(shell.tree, name)).find(Boolean)
    if (!node) continue
    if (truthyInert(node.props)) painted[key] = 'inert'
    else if (/display\s*:\s*none/.test(styleText(node.props).replace(/\s+/g, ''))) painted[key] = 'none'
  }
  return painted
}

function paintFaces (width, hudClasses, faces) {
  const rules = cssRules(readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8'))
  const hud = { classes: hudClasses, parent: null }
  const nodes = faces.map(([key, classes]) => ({ key, classes, parent: hud, display: 'visible', spec: -1, rank: -1 }))
  const all = [hud, ...nodes]
  for (const rule of rules) {
    if (!mediaMatches(rule.media, width)) continue
    const display = decl(rule, 'display')
    if (!display) continue
    const spec = selectorSpecificity(rule.selector)
    for (const part of rule.selector.split(',')) {
      for (const node of nodes) {
        if (!chainMatches(part.trim(), node, all)) continue
        if (spec < node.spec || (spec === node.spec && rule.index < node.rank)) continue
        node.spec = spec
        node.rank = rule.index
        node.display = display.replace(/\s*!important\s*$/, '') === 'none' ? 'none' : 'visible'
      }
    }
  }
  return Object.fromEntries(nodes.map(node => [node.key, node.display]))
}

function mediaMatches (media, width) {
  if (!media) return true
  if (media.includes('prefers-reduced-motion')) return false
  const max = /max-width:\s*(\d+)px/.exec(media)
  const min = /min-width:\s*(\d+)px/.exec(media)
  if (max && width > Number(max[1])) return false
  if (min && width < Number(min[1])) return false
  return true
}

function selectorSpecificity (selector) {
  const classes = selector.match(/\.[A-Za-z0-9_-]+/g) || []
  const tags = selector.split(/[\s>+~]+/).filter(part => /^[a-zA-Z]/.test(part))
  return classes.length * 10 + tags.length
}

function chainMatches (selector, el, all) {
  const compounds = splitCompounds(selector)
  if (!compounds.length || !compoundMatches(compounds.at(-1), el, all)) return false
  let node = el.parent
  for (let i = compounds.length - 2; i >= 0; i--) {
    while (node && !compoundMatches(compounds[i], node, all)) node = node.parent
    if (!node) return false
    node = node.parent
  }
  return true
}

function splitCompounds (selector) {
  const parts = []
  let buf = ''
  let depth = 0
  for (const ch of selector) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (depth === 0 && /\s/.test(ch)) {
      if (buf.trim()) parts.push(buf.trim())
      buf = ''
    } else buf += ch
  }
  if (buf.trim()) parts.push(buf.trim())
  return parts
}

function compoundMatches (compound, el, all) {
  if (compound.includes('::') || compound.includes(':not(')) return false
  const hasCalls = [...compound.matchAll(/:has\(([^)]+)\)/g)].map(match => match[1])
  const own = compound.replace(/:has\([^)]*\)/g, '')
  const classes = [...own.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(match => match[1])
  if (!classes.every(name => el.classes.includes(name))) return false
  for (const inner of hasCalls) {
    const wanted = [...inner.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(match => match[1])
    const below = descendants(el, all)
    if (!wanted.every(name => below.some(item => item.classes.includes(name)))) return false
  }
  return classes.length > 0 || hasCalls.length > 0
}

function descendants (el, all) {
  return all.filter(item => {
    let parent = item.parent
    while (parent) {
      if (parent === el) return true
      parent = parent.parent
    }
    return false
  })
}

function decl (rule, prop) {
  for (const part of rule.body.split(';')) {
    const cut = part.indexOf(':')
    if (cut < 0) continue
    if (part.slice(0, cut).trim() === prop) return part.slice(cut + 1).trim().replace(/\s+/g, ' ')
  }
  return undefined
}
