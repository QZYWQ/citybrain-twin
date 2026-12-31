// Stage runtime assets from the read-only library.
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { COMMERCE_ASSETS } from '../app/src/layers/street-commerce.js'

const [source, output] = process.argv.slice(2)
if (!source || !output) throw new Error('Expected LIBRARY STAGED_STREET_DIRECTORY')
await mkdir(output, { recursive: true })
const categories = {
  SM_Shop: '04-street-life', SM_Prop: '04-street-life', SM_Veh: '03-vehicles',
  SM_Furn: '05-street-furniture', SM_Decal: '07-atmosphere', SM_Tree: '01-trees',
  SIM_KapokFall: '01-trees',
}
const fingerprint = async file => {
  const data = await readFile(file)
  return { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
}
const entries = await Promise.all([...COMMERCE_ASSETS].map(async name => {
  const key = Object.keys(categories).find(prefix => name.startsWith(prefix))
  const original = join(categories[key], 'export/glb', name)
  const input = join(source, original)
  const destination = join(output, name)
  await copyFile(input, destination)
  return { original, source: await fingerprint(input), runtime: await fingerprint(destination) }
}))
console.log(JSON.stringify(entries, null, 2))
