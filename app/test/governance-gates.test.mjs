import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { MeshPhysicalMaterial } from 'three'
import { createMaterialCache } from '../src/layers/street-batch.js'

const src = new URL('../src/', import.meta.url)
const street = new URL('../public/assets/street/', import.meta.url)

test('only Water manages reflection exclusions and flora uses the tree visibility API', () => {
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.(?:[cm]?[jt]s|vue)$/.test(file)) continue
    const code = readFileSync(new URL(file, src), 'utf8')
    if (file !== 'layers/water.js') {
      assert.doesNotMatch(code, /\.\s*hideInReflection\s*\??\.\s*(push|splice)\s*\(/, file)
    }
    if (file === 'layers/park-flora.js') assert.doesNotMatch(code, /\btrees\s*\??\.\s*group\b/, file)
    // Dynamic assignments are unsafe too. Only literal zero disables the extra render pass.
    assert.doesNotMatch(code, /\btransmission\b['"]?\s*(?::|=(?!=))\s*(?!\s*0(?:\.0+)?\s*(?:[,;}\n]|$))/, file)
  }
})

test('only the two street vehicles may carry glass converted before rendering', () => {
  const files = readdirSync(street).filter(name => name.endsWith('.glb')).map(name => new URL(name, street))
  files.push(new URL('../../data/protagonist/protagonist-game-v1.glb', import.meta.url))
  const reuse = createMaterialCache()
  for (const file of files) {
    const bytes = readFileSync(file)
    const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
    for (const material of doc.materials ?? []) {
      const transmission = material.extensions?.KHR_materials_transmission?.transmissionFactor ?? 0
      if (!transmission) continue
      assert.match(file.pathname, /\/SM_Veh_(Taxi|Sedan)\.glb$/)
      const source = new MeshPhysicalMaterial({ transmission })
      assert.equal(reuse(source).transmission, 0, file.pathname)
      assert.equal(source.transmission, transmission)
    }
  }
})
