// Height-Limit Analysis (CONTEXT.md): the buildings inside a drawn range that rise above one typed Height Limit, by how much,
// grouped by Provenance, and which synthetic ones are too close to the limit to call. Pure: no DOM, no three, no network.
//
// The height data is mixed: 991 of 21,240 buildings carry an open height (tagged, levels) and the rest are synthetic (model,
// estimate, curated). A synthetic height within its band's validation MAE of the limit is Uncertain — a label on the row,
// not a third outcome. See docs/adr/0033-height-limit-analysis-over-the-building-table.md.
import { HEIGHT_SRC_ZH } from './card-fields.js'

export const MAX_ROWS = 200
export const OPEN = '开放'
export const SYN = '合成'

// The calibration table's bands, left-closed and right-open, with the overall MAE for anything outside them (heights under 6 m).
export const BANDS = [
  ['6-30m', 6, 30],
  ['30-60m', 30, 60],
  ['60-120m', 60, 120],
  ['120-700m', 120, 700],
]

export const isOpenHeight = hSrc => hSrc === 'tagged' || hSrc === 'levels'
export const heightSourceZh = hSrc => HEIGHT_SRC_ZH[hSrc] ?? null

// The calibration band key a building's own height falls in, or null where the table has no band.
export function bandOf (h) {
  for (const [key, lo, hi] of BANDS) if (h >= lo && h < hi) return key
  return null
}

// The validation MAE for a height: its own band's, or the overall one where there is no band. Null when the table is missing.
export function maeFor (h, calibration) {
  const band = calibration?.by_band?.[bandOf(h)]
  if (band?.mae_m != null) return band.mae_m
  return calibration?.mae_m ?? null
}

// Same rule as the server's box query (server/network.mjs pointInPolygon), so a range built either way counts the same centres.
function pointInPolygon (x, y, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const validPolygon = poly => Array.isArray(poly) && poly.length >= 3 &&
  poly.every(p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))

function empty (reason, limit = null) {
  return {
    ok: false,
    reason,
    limit,
    inRange: 0,
    over: { count: 0, open: 0, synthetic: 0, maxOverrun: null, rows: [] },
    uncertainBelow: 0,
    heroInRange: false,
  }
}

// buildings: [{ id, name, x, y, g, h, hSrc }] — only what a range needs, as the server returns it.
// polygon: [[x, y], ...] in map coordinates, the same the box was drawn in.
// hero: { x, y } of the Canton Tower, which is a Hero Model and not in buildings.json.
export function analyzeHeightLimit ({ buildings = [], polygon = null, limit = null, calibration = null, buildingsOn = true, hero = null } = {}) {
  if (!buildingsOn) return empty('buildings-off', null)
  if (!validPolygon(polygon)) return empty('no-range', null)
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return empty('invalid-limit', null)

  const rows = []
  let inRange = 0
  let open = 0
  let synthetic = 0
  let uncertainBelow = 0

  for (const x of buildings) {
    if (!x || !Number.isFinite(x.x) || !Number.isFinite(x.y) || !pointInPolygon(x.x, x.y, polygon)) continue
    inRange++
    const isOpen = isOpenHeight(x.hSrc)
    const mae = maeFor(x.h, calibration)
    if (x.h > limit) {
      const overrun = x.h - limit
      if (isOpen) open++
      else synthetic++
      rows.push({
        id: x.id,
        name: x.name || '',
        x: x.x,
        y: x.y,
        h: x.h,
        hSrc: x.hSrc,
        heightSource: heightSourceZh(x.hSrc),
        g: x.g,
        overrun,
        uncertain: !isOpen && mae != null && overrun < mae,
        prov: isOpen ? OPEN : SYN,
      })
    } else if (!isOpen && mae != null && limit - x.h < mae) {
      // Not over the limit, but the data cannot rule it out either: counted apart, never drawn as a row (spec decision e).
      uncertainBelow++
    }
  }

  rows.sort((a, b) => b.overrun - a.overrun || a.id - b.id)

  return {
    ok: true,
    reason: null,
    limit,
    inRange,
    over: {
      count: rows.length,
      open,
      synthetic,
      maxOverrun: rows.length ? rows[0].overrun : null,
      rows,
    },
    uncertainBelow,
    heroInRange: !!hero && Number.isFinite(hero.x) && Number.isFinite(hero.y) && pointInPolygon(hero.x, hero.y, polygon),
  }
}
