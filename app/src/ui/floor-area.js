// How the city panel presents a floor-area total it has already been given.
// The number and its provenance come from the shown set (city overview or the current box). This module does not
// recompute area, and it does not look at heightSources: a tagged or modelled height is not a floor-count origin.

export const FLOOR_AREA_NOTE = '面积按基底面积×层数汇总；非 OSM 层数项按高度÷3.3估算。'

const PROV_CLASS = { 开放: 'tag tag-open', 合成: 'tag tag-syn' }

export function presentShownFloorArea (boxStats, cityStats) {
  return presentFloorArea(boxStats == null ? cityStats : boxStats)
}

function presentFloorArea (stats) {
  const prov = stats?.floorAreaProvenance
  const provClass = PROV_CLASS[prov]
  const value = stats?.floorAreaEstimate
  if (!provClass || typeof value !== 'number' || !Number.isFinite(value)) {
    return { showValue: false, prov: null, provClass: null, text: null, unit: null, note: null, mark: '—' }
  }
  const large = value >= 1e6
  return {
    showValue: true,
    prov,
    provClass,
    text: (value / (large ? 1e6 : 1e4)).toFixed(1),
    unit: large ? 'km²' : '万 m²',
    note: FLOOR_AREA_NOTE,
  }
}
