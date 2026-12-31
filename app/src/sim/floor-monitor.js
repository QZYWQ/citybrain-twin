// The Floor Monitor of 中文堂's Office Floor (ADR-0027): how many Occupants are on it and where, and its environment, all
// simulated from the demo clock (CONTEXT.md: Provenance 模拟). Pure and deterministic: the same demo time gives the same
// floor. Nothing here comes from a device or stands for real people.

export const PEAK = 12              // Occupants on the floor at the busiest hour: a few that look like people, not a crowd
const WALK = 1.1                    // m/s, an Occupant walking an aisle

// Share of PEAK on the floor at an hour of the day: a working day with a lunch dip, nearly nobody at night.
const DAY = [[0, 0.02], [7, 0.03], [8, 0.2], [9, 0.65], [10, 0.85], [11.5, 0.85], [12, 0.45], [13.5, 0.5], [14, 0.8],
  [17.5, 0.75], [18.5, 0.35], [20, 0.12], [22, 0.03], [24, 0.02]]
export function occupancy (hour) {
  const h = ((hour % 24) + 24) % 24
  for (let i = 1; i < DAY.length; i++) {
    const [h1, o1] = DAY[i]
    if (h > h1) continue
    const [h0, o0] = DAY[i - 1]
    return o0 + (o1 - o0) * (h - h0) / (h1 - h0)
  }
  return DAY[0][1]
}

// A fixed nudge per quarter hour, between -0.6 and 0.6 people: the count moves as the clock does, the same each time.
function nudge (hour) {
  const q = Math.floor(hour * 4)
  const x = Math.sin(q * 12.9898 + 78.233) * 43758.5453
  return (x - Math.floor(x) - 0.5) * 1.2
}

const meetingAt = h => (h >= 9.5 && h < 11.5) || (h >= 14.5 && h < 17)
const lightsAt = h => h >= 7 && h < 21

// Everything the Floor Monitor shows at a demo hour, t being the demo's running seconds for the readings' small drift.
export function floorState (hour, t = 0) {
  const occ = occupancy(hour)
  const people = peopleAt(hour)
  const walking = people >= 9 ? 2 : people >= 4 ? 1 : 0
  const meeting = meetingAt(hour) && people >= 5 ? 2 : 0
  const offices = Math.min(3, Math.floor((people - walking - meeting) * 0.25))
  const open = people - walking - meeting - offices
  const day = []
  for (let h = 7; h <= 21; h++) day.push(Math.round(PEAK * occupancy(h)))
  return {
    hour,
    people,
    zones: { open, meeting, offices, walking },
    env: {
      temp: Math.round((24.2 + 1.1 * occ + 0.5 * Math.sin((hour - 9) / 24 * 2 * Math.PI) + 0.1 * Math.sin(t * 0.21)) * 10) / 10,
      humidity: Math.round(56 + 4 * Math.cos((hour - 5) / 24 * 2 * Math.PI) - 3 * occ + Math.sin(t * 0.13)),
      co2: Math.round(430 + 36 * people + 6 * Math.sin(t * 0.17)),
      lux: lightsAt(hour) ? Math.round(520 + 12 * Math.sin(t * 0.11)) : 30,
    },
    day,
  }
}

// A fixed shuffle, so the few Occupants spread over the floor rather than filling it from one corner.
function spread (list, salt) {
  const key = i => { const x = Math.sin((i + 1) * 91.345 + salt * 47.853) * 24634.6345; return x - Math.floor(x) }
  return list.map((s, i) => [key(i), s]).sort((a, b) => a[0] - b[0]).map(p => p[1])
}

// How many Occupants the Floor Monitor counts at an hour, without the rest of floorState.
export function peopleAt (hour) { return Math.max(0, Math.min(PEAK, Math.round(PEAK * occupancy(hour) + nudge(hour)))) }

// Which of the floor's spots the Occupants take for the Floor Monitor's zones: walkers on the aisle paths, the rest standing
// at spots in their zone. As many come back as the zones add up to, as far as the floor has room for them. avoid: where the
// visitor stands (u, v), so nobody is put down on them; a spot within a metre goes to the next in line.
export function placeOccupants (layout, zones, avoid = null) {
  const out = []
  const clear = s => !avoid || Math.hypot(s.u - avoid[0], s.v - avoid[1]) >= 1
  const take = (spots, n, zone, salt) => {
    for (const s of spread(spots, salt).filter(clear).slice(0, n)) out.push({ u: s.u, v: s.v, face: s.face, walk: null, zone })
  }
  take(layout.spots.open, zones.open, 'open', 1)
  take(layout.spots.meeting, zones.meeting, 'meeting', 2)
  take(layout.spots.office, zones.offices, 'office', 3)
  for (let i = 0; i < Math.min(zones.walking, layout.paths.length); i++) {
    const p = layout.paths[i]
    out.push({ u: p.a[0], v: p.a[1], face: [0, 0], walk: p, zone: 'walking', offset: i * 7.3 })
  }
  return out
}

// Where a walker is t seconds along, going back and forth on its path, and which way it faces.
export function walkerAt (path, t, offset = 0) {
  const du = path.b[0] - path.a[0]; const dv = path.b[1] - path.a[1]
  const len = Math.hypot(du, dv)
  const s = (t * WALK + offset) % (2 * len)
  const back = s > len
  const d = back ? 2 * len - s : s
  return { u: path.a[0] + du * d / len, v: path.a[1] + dv * d / len, face: back ? [-du / len, -dv / len] : [du / len, dv / len] }
}
