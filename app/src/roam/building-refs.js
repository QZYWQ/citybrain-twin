// Buildings are named, not numbered: footprint ids are list positions and move whenever the District is re-cut
// (T12 grew the crop by 1.6 km2 and shifted every id). data/ground/refs.json carries the OSM ref each one belongs to
// (pipeline/12_walk.py), so anything that means one particular building asks for it by ref.
let table = null

export function setBuildingRefs (refs) {
  table = refs || {}
}

export function refOf (ref) {
  if (!table) throw new Error('building refs not loaded: call setBuildingRefs() first')
  const id = table[ref]
  if (id == null) throw new Error('no building for ref ' + ref)
  return id
}

export const buildingRefsLoaded = () => table != null
