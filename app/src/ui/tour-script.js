// World coordinates and timing for the six-act Tour.
import { keyedPath } from '../engine/path.js'

export const TOUR_DURATION = 164
export const CHAPTERS = Object.freeze([
  { start: 0, label: '天际线', place: 'skyline' },
  { start: 16, label: '烟火街', place: 'street' },
  { start: 58, label: '规划分析', place: 'skyline' },
  { start: 84, label: '室内监控', place: 'campus' },
  { start: 116, label: '夜景烟花', place: 'night' },
  { start: 138, label: '地下管网', place: 'campus' },
])
export const chapterAt = t => CHAPTERS.findLastIndex(chapter => t >= chapter.start)
export const SITE = { x: -2112, z: 1548 }
export const LINKAGE_BOX = [[-200, 800], [900, 800], [900, 1950], [-200, 1950]]

const FOLLOW_START = 27
const FOLLOW_END = 57
const WALKWAY = 10.8
const lerp = (a, b, k) => a + (b - a) * k
const clamp = t => Math.max(0, Math.min(1, t))
export const smooth = t => t * t * (3 - 2 * t)

// Integrate each smooth speed change so the travelled distance and the gait use the same clock.
const PACE = [[27, 1.45], [33, 1.6], [38, 3.5], [45, 3.48], [51, 3.35], [57, 3.17]]
function walkAt (t) {
  let station = 103
  for (let i = 1; i < PACE.length; i++) {
    const [a, from] = PACE[i - 1]; const [b, to] = PACE[i]
    const u = clamp((t - a) / (b - a))
    station += (b - a) * (from * u + (to - from) * u ** 3 * (1 - u / 2))
    if (t <= b) return { station, speed: lerp(from, to, smooth(u)) }
  }
  return { station, speed: PACE.at(-1)[1] }
}

function follow (t, ground, street) {
  const { station, speed } = walkAt(t)
  const actor = street.pose(station, WALKWAY)
  const feet = street.floorAt(actor.x, actor.z) ?? ground.heightAt(actor.x, actor.z)
  // Keep the lens and its sightline to the actor inside the clear walking strip.
  // The 9.8 m row of trunks is on the curb side of both.
  const side = .34 + .21 * Math.sin((t - FOLLOW_START) * .29)
  const back = 4.86 + .28 * Math.sin((t - FOLLOW_START) * .19)
  const position = (distance, lateral) => {
    const camera = street.pose(station - distance, lateral)
    const y = (street.floorAt(camera.x, camera.z) ?? ground.heightAt(camera.x, camera.z)) + 1.92
    return [camera.x, y, camera.z]
  }
  let p = position(back, WALKWAY + side)
  if (!street.cameraClear(...p) || ground.buildingAt(p[0], p[2]) != null) p = position(4.65, WALKWAY)
  const aim = street.pose(station + 2.05, WALKWAY + .52)
  return {
    p,
    q: [aim.x, feet + .94, aim.z],
    body: { x: actor.x, z: actor.z, feet, heading: Math.atan2(actor.tz, actor.tx), speed, gait: speed > 2.5 ? 'Run' : 'Walk', onStreet: true },
  }
}

export const VIEWSHED_SITE = { x: 1065, y: 469, height: 63, yaw: 311, hfov: 83, distance: 620 }
export const HEIGHT_BOX = [[310, 625], [1020, 625], [1020, 1260], [310, 1260]]
export const STREET_SWIPE = [19.6, 23.6]
export const RIVER_SWIPE = [119.6, 124]
export const WALL = [106.8, 113.8]
export const BOX = [64, 68.4]
export const HALL = [98.8, 102]
export const OFFICE = [102, 113.8]

const key = (t, pose) => ({ t, ...pose })
const UNDER = [
  { t: 138, p: [1220, 132, -270], q: [315, 145, 145] },
  { t: 141, p: [360, 620, 765], q: [-1840, 80, 1200] },
  { t: 145, p: [-1500, 510, 1650], q: [-2248, 15, 1365] },
  { t: 148, p: [-2340, 245, 1860], q: [SITE.x, 6, SITE.z] },
  { t: 151, p: [-2203, 94, 1582], q: [SITE.x, 14, SITE.z] },
  { t: 155, p: [-2155, 45, 1561], q: [SITE.x, 10, SITE.z] },
  { t: 160, p: [-2150, 43, 1558], q: [SITE.x, 9, SITE.z] },
  { t: 161.8, p: [-2282, 129, 1639], q: [-2162, 18, 1478] },
  { t: 164, p: [-2860, 515, 2020], q: [-1580, 48, 930] },
]

export function createTourCamera (ground, {
  street = ground.sampleStreet, streetSwipe, riverSwipe = { p: [1660, 185, 700], q: [400, 157, -104] },
  floor = { p: [-2310, 86, 1360], q: [-2248, 20, 1290] }, hall, office,
} = {}) {
  const first = follow(FOLLOW_START, ground, street)
  const last = follow(FOLLOW_END, ground, street)
  const swipe = streetSwipe ?? { p: [first.p[0] + 24, 18, first.p[2] - 15], q: first.q }
  const skyline = keyedPath([
    { t: 0, p: [2140, 820, 1420], q: [455, 200, -465] },
    { t: 5.8, p: [1550, 405, 930], q: [435, 185, -535] },
    { t: 10.8, p: [1080, 94, 210], q: [430, 210, -865] },
    { t: 14.2, p: [870, 38, 127], q: [455, 185, -980] },
    { t: 16, p: [890, 75, -120], q: [930, 75, -680] },
  ])
  const intoSwipe = keyedPath([key(16, skyline(16)), key(STREET_SWIPE[0], swipe)])
  const intoWalk = keyedPath([
    key(STREET_SWIPE[1], swipe),
    { t: 25.25, p: [first.p[0] - 2, 22, first.p[2]], q: [first.q[0] - 3, 6, first.q[2] + 2] },
    key(FOLLOW_START, first),
  ])
  const planning = keyedPath([
    key(FOLLOW_END, last),
    { t: 58.9, p: [last.p[0], 94, last.p[2]], q: [800, 39, -800] },
    { t: 62.4, p: [1240, 620, 590], q: [430, 95, -1125] },
    { t: 67.8, p: [1070, 560, 500], q: [365, 65, -1170] },
    { t: 73.3, p: [1305, 488, 246], q: [490, 115, -915] },
    { t: 78.6, p: [1330, 338, -216], q: [785, 19, -765] },
    { t: 82.8, p: [1280, 319, -238], q: [790, 16, -740] },
    { t: 84, p: [1170, 349, -150], q: [810, 40, -550] },
  ])
  const intoFloors = keyedPath([
    key(84, planning(84)),
    { t: 86.3, p: [-660, 560, 1150], q: [floor.q[0] + 200, 75, floor.q[2] - 75] },
    key(89.5, floor),
  ])
  const hallApproach = keyedPath([key(97.65, floor), key(HALL[0], hall?.door ?? floor)])
  const intoHall = keyedPath([key(HALL[0], hall?.door ?? floor), key(HALL[1], hall?.inside ?? floor)])
  const throughOffice = office && keyedPath([key(OFFICE[0], office.entry), key(OFFICE[1], office.screen)])
  const intoRiver = keyedPath([
    key(114, floor),
    { t: 116.6, p: [-720, 380, 1380], q: [400, 163, 50] },
    key(RIVER_SWIPE[0], riverSwipe),
  ])
  const river = keyedPath([
    key(RIVER_SWIPE[1], riverSwipe),
    { t: 127.3, p: [1660, 97, -325], q: [455, 149, 86] },
    { t: 133.3, p: [1510, 94, -330], q: [405, 150, 90] },
    UNDER[0],
  ])
  const under = keyedPath(UNDER)
  return t => {
    if (t < 16) return skyline(t)
    if (t < STREET_SWIPE[0]) return intoSwipe(t)
    if (t < STREET_SWIPE[1]) return swipe
    if (t < FOLLOW_START) return intoWalk(t)
    if (t <= FOLLOW_END) return follow(t, ground, street)
    if (t < 84) return planning(t)
    if (t < 89.5) return intoFloors(t)
    if (t < 97.65) return floor
    if (t < HALL[0]) return hallApproach(t)
    if (t < OFFICE[0]) return { ...intoHall(t), interior: !!hall }
    if (t < OFFICE[1]) return throughOffice ? { ...throughOffice(t), interior: true } : floor
    if (t < RIVER_SWIPE[0]) return intoRiver(t)
    if (t < RIVER_SWIPE[1]) return riverSwipe
    if (t < 138) return river(t)
    return under(t)
  }
}

const HOURS = [
  [0, 16.3], [27, 16.78], [43, 18.12], [48, 18.75], [57.3, 18.75], [61.4, 16.85], [119.6, 16 + 1 / 3], [124, 16 + 1 / 3], [124.001, 20.5], [138, 20.5], [145, 34.1], [164, 34.1],
]

export function hourAt (t) {
  for (let i = 1; i < HOURS.length; i++) {
    const [a, from] = HOURS[i - 1]; const [b, to] = HOURS[i]
    if (t <= b) return lerp(from, to, smooth(clamp((t - a) / (b - a))))
  }
  return HOURS.at(-1)[1]
}
