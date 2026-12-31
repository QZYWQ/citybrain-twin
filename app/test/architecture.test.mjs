import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { babelParse, parse } from 'vue/compiler-sfc'
import test from 'node:test'

const root = fileURLToPath(new URL('../src/', import.meta.url))

function imports (source) {
  const result = []
  function visit (node) {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(visit); return }
    const specifier = node.source?.value ??
      (node.callee?.type === 'Import' ? node.arguments[0]?.value : undefined)
    if (typeof specifier === 'string' && specifier.startsWith('.')) result.push(specifier)
    for (const child of Object.values(node)) visit(child)
  }
  visit(babelParse(source, { sourceType: 'module' }).program)
  return result
}

const graph = new Map()
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name.startsWith('._') || !/\.(js|vue)$/.test(entry.name)) continue
  const file = join(entry.parentPath, entry.name)
  const text = readFileSync(file, 'utf8')
  const { script, scriptSetup } = file.endsWith('.vue') ? parse(text, { filename: file }).descriptor : {}
  const sources = file.endsWith('.vue') ? [script?.content, scriptSetup?.content].filter(Boolean) : [text]
  const edges = sources.flatMap(imports).map(specifier => relative(root, resolve(dirname(file), specifier)))
  graph.set(relative(root, file), [...new Set(edges)])
}

test('application modules have no import cycles', () => {
  const visited = new Set()
  const active = new Set()
  function visit (node) {
    assert.ok(!active.has(node), [...active, node].join(' → '))
    if (visited.has(node) || !graph.has(node)) return
    active.add(node)
    for (const target of graph.get(node)) visit(target)
    active.delete(node)
    visited.add(node)
  }
  for (const node of graph.keys()) visit(node)
})

test('application relative imports resolve', () => {
  const missing = [...graph].flatMap(([source, targets]) => targets
    .filter(target => !existsSync(join(root, target)))
    .map(target => source + ' → ' + target))
  assert.deepEqual(missing, [])
})

test('only UI and the application entry may depend on UI modules', () => {
  assert.ok(graph.has('twin.js') && graph.has('layers/viewshed.js') && graph.has('ui/App.vue'))
  const leaks = [...graph].flatMap(([source, targets]) => {
    if (source === 'main.js' || source.startsWith('ui/')) return []
    return targets.filter(target => target.startsWith('ui/')).map(target => source + ' → ' + target)
  })
  assert.deepEqual(leaks, [])
})
