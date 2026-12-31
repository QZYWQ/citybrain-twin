// How the scene is put together. A layer is one entry in a list (see manifest.js): adding one means adding an entry,
// not editing the boot sequence, the frame loop and the reflection list. Knows nothing about Three or about any layer.
//
// entry: {
//   id, label            how other layers find it, and what the loading screen says
//   weight               its share of the loading bar
//   load(ctx, report)    returns the layer; ctx.layers holds everything loaded before it; report(0..1) is optional
//   update(layer, frame) optional; runs every frame, in list order
//   unreflected(layer)   optional; objects the river's mirror pass skips
//   optional             a failed load is reported and skipped rather than stopping the boot
// }

export async function assemble (entries, ctx, onProgress = () => {}) {
  const total = entries.reduce((s, e) => s + (e.weight ?? 1), 0) || 1
  const layers = {}
  const skipped = []
  let done = 0
  for (const entry of entries) {
    const w = entry.weight ?? 1
    const at = done
    onProgress(entry.label, at / total)
    try {
      layers[entry.id] = await entry.load({ ...ctx, layers }, p => onProgress(entry.label, (at + Math.min(1, p) * w) / total))
    } catch (err) {
      if (!entry.optional) throw new Error(`${entry.label}：${err.message}`, { cause: err })
      skipped.push({ id: entry.id, reason: err.message })
      console.warn(`layer ${entry.id} skipped:`, err)
    }
    done += w
    onProgress(entry.label, done / total)
  }
  const live = entries.filter(e => layers[e.id] !== undefined)
  return {
    layers,
    skipped,
    update (frame) {
      for (const e of live) e.update?.(layers[e.id], frame)
    },
    unreflected () {
      return live.flatMap(e => e.unreflected?.(layers[e.id]) ?? [])
    },
  }
}
