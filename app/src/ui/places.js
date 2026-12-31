export const PLACES = Object.freeze({
  skyline: { name: '珠江新城', sub: 'CBD 天际线' },
  street: { name: '猎德西浦大街', sub: '烟火商业示范街 · 合成' },
  bridge: { name: '广州大桥', sub: '珠江桥岸' },
  tower: { name: '广州塔', sub: '珠江南岸' },
  night: { name: '广州塔', sub: '珠江夜景' },
  campus: { name: '中山大学南校园', sub: '海珠 · 康乐园' },
  underground: { name: '地下管网', sub: '中山大学南校园 · 综合管廊' },
})

export function placeAt ({ x, z, altitude, hour, underground, chapter, commercial }) {
  if (chapter) return chapter
  if (underground) return 'underground'
  if (commercial && altitude < 170 && Math.hypot(x - 1150, z + 696) < 128) return 'street'
  if (altitude < 270 && Math.abs(x + 480) < 125 && Math.abs(z) < 480) return 'bridge'
  if (Math.hypot(x + 2248, z - 1290) < 675) return 'campus'
  if (Math.hypot(x - 423.6, z - 219.8) < 310) return hour >= 18.75 || hour < 6 ? 'night' : 'tower'
  return 'skyline'
}
