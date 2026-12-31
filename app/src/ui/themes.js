// The four Themes (CONTEXT.md) and what switching their items does to the Selection. No state here: the store holds it.

export const THEMES = [
  {
    key: 'scene',
    zh: '场景底板',
    note: '地面、道路和水面一直显示',
    items: [{ key: 'buildings', zh: '建筑' }, { key: 'trees', zh: '植被' }, { key: 'street', zh: '街道设施' }],
  },
  { key: 'utilities', zh: '管网专业' },             // its items are the Utility Layers
  {
    key: 'traffic',
    zh: '交通',
    items: [{ key: 'cars', zh: '车辆' }, { key: 'people', zh: '行人' }, { key: 'signals', zh: '信号灯' }, { key: 'boats', zh: '船只' }],
  },
  { key: 'sensors', zh: '模拟传感' },               // its items are the sensor kinds, as the server lists them, and the Street Cameras
]

// A Theme is on when all its items are, off when none are, part-on otherwise.
export function themeState (items) {
  const n = items.filter(i => i.on).length
  return n === 0 ? 'off' : n === items.length ? 'on' : 'part'
}

// Switching a Theme itself: anything on goes off; all off comes back on.
export const themeTarget = items => themeState(items) === 'off'

// What a visibility change does to the Selection: whatever is hidden leaves it (CONTEXT.md, "filter" vs "selection").
// shown: { buildings, layer(key), sensor(kind), streetCameras }. 'requery' means asking again with only what's visible. A
// Junction Box stays: the roads are always drawn, and its card drops whatever Traffic item is hidden.
export function pruneAction (sel, shown) {
  if (!sel) return 'keep'
  if (sel.kind === 'buildings') return shown.buildings ? 'keep' : 'clear'
  if (sel.kind === 'sensors') return shown.sensor(sel.sensorKind) ? 'keep' : 'clear'
  if (sel.kind === 'streetCameras') return shown.streetCameras ? 'keep' : 'clear'
  if (sel.kind !== 'pipes') return 'keep'
  if (sel.source === 'box' || sel.source === 'chart') return 'requery'
  return sel.layer && !shown.layer(sel.layer) ? 'clear' : 'keep'
}

// After asking again: a box keeps its place even with nothing visible left in it, so showing a layer again refills it;
// a chart pick with nothing left is gone.
export const keepAfterRequery = (sel, count) => sel.source === 'box' || count > 0
