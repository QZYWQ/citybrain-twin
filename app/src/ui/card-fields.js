// What a Feature Card shows (CONTEXT.md, Feature Card and Provenance). Every field is { key, zh, value, unit, prov, via, num }:
// prov is one of exactly three origins, via names where the value came from when that says more than the origin, num marks
// a figure. A value with no data, or one that can't be given an origin, is left out: never shown blank, never guessed.
// Pure: the store and the traffic sim hand in the facts.

export const OPEN = '开放'
export const SYN = '合成'
export const SIM = '模拟'

const present = v => v != null && v !== '' && !(typeof v === 'number' && !Number.isFinite(v))
const field = (key, zh, value, prov, { unit = '', via = '', num = typeof value === 'number' } = {}) => ({ key, zh, value, prov, unit, via, num })
const keep = list => list.filter(f => f && f.prov && present(f.value))

// ---- Buildings

const FUNC_ZH = { residential: '住宅', office: '办公', commercial: '商业', education: '教育', public: '公共', industrial: '工业', village: '城中村', other: '其他' }
// The Height Source (CONTEXT.md). Only a height OSM gives, as a height or as a floor count, is open.
export const HEIGHT_SRC_ZH = { tagged: 'OSM 标注高度', levels: 'OSM 层数 × 3.3 m', curated: '人工校订（约值）', model: '模型估算', estimate: '规则估算' }
const FOOTPRINT_ZH = { osm: 'OpenStreetMap', ml: 'Overture' }
// osm: OSM's own tags say it. inferred: from the land use round it. rule: the data build's name-and-height rules made it office.
const FUNC_PROV = { osm: OPEN, inferred: SYN, rule: SYN }
const FUNC_VIA = { osm: 'OSM 标注', inferred: '由所在用地推断', rule: '按名称和高度判定为办公' }

export function buildingFields (b) {
  const heightVia = HEIGHT_SRC_ZH[b.hSrc]
  const open = b.hSrc === 'tagged' || b.hSrc === 'levels'
  return keep([
    field('func', '功能', FUNC_ZH[b.func] ?? b.func, FUNC_PROV[b.funcSrc], { via: FUNC_VIA[b.funcSrc] }),
    field('zone', '所在校园', b.zone, OPEN, { via: 'OSM 校园范围' }),
    // A height always goes with its Height Source; without one it can't be given an origin.
    heightVia && field('h', '高度', b.h, open ? OPEN : SYN, { unit: 'm', via: heightVia }),
    // Floors are the height over 3.3 m, which is OSM's own count only where the height came from that count.
    heightVia && field('floors', '层数', b.floors, b.hSrc === 'levels' ? OPEN : SYN, { unit: '层', via: b.hSrc === 'levels' ? 'OSM 层数' : '按高度 ÷ 3.3 m 估算' }),
    field('area', '基底面积', present(b.area) ? Math.round(b.area).toLocaleString('en-US') : null, OPEN, { unit: 'm²', via: '由开放轮廓量得', num: true }),
    field('src', '轮廓来源', FOOTPRINT_ZH[b.src], OPEN),
  ])
}

// ---- Pipes

export const NODE_ZH = { junction: '连接点', valve: '阀门', hydrant: '消火栓', manhole: '检查井', outfall: '排放口', pump: '泵站', source: '源点', service: '接户点', tap: '用户接口' }
const nodeZh = k => NODE_ZH[k] ?? k

// Every attribute of a Synthetic Network's Pipe was made by rule. An imported network's values are none of the three origins
// until someone says what they are, so nothing is claimed for them.
export function pipeFields (p) {
  const prov = p.synthetic ? SYN : null
  const depth = present(p.depth0) && present(p.depth1) ? (p.depth0 === p.depth1 ? String(p.depth0) : `${p.depth0} – ${p.depth1}`) : null
  return keep([
    field('material', '材质', p.material, prov),
    field('depth', '埋深', depth, prov, { unit: 'm', num: true }),
    field('length', '长度', p.length, prov, { unit: 'm' }),
    field('year', '建设年份', p.year, prov),
    field('condition', '状态', p.condition, prov),
    field('nodes', '起止节点', p.fromKind && p.toKind ? `${nodeZh(p.fromKind)} → ${nodeZh(p.toKind)}` : null, prov),
    field('road', '所在道路', p.road, prov, { via: '管线按规则沿此路生成' }),
    field('campus', '所在范围', p.campus ? '校园' : null, prov),
  ])
}

// ---- Junction Boxes

// OSM's road classes as the road graph keeps them (pipeline/04_ground.py ROAD_CLASS); link roads are folded into a class.
const ROAD_ZH = ['高速公路', '快速路', '主干路', '次干路', '支路', '街巷']
const LIGHT_ZH = ['红', '黄', '绿']           // SIGNAL.RED, YELLOW, GREEN

// shown: the Traffic Theme's items. A hidden item's values leave the card as they leave every panel; the roads themselves
// are always drawn, so the box can stay picked.
export function junctionFields (j, now, shown = { signals: true, cars: true }) {
  const sig = shown.signals ? j.signal : null
  const sigProv = sig && { osm: OPEN, rule: SYN }[sig.src]
  return keep([
    field('roads', '相交道路', j.classes.map(c => ROAD_ZH[c]).filter(Boolean).join('、'), OPEN, { via: 'OSM 道路等级，匝道已并进相近一级' }),
    field('ways', '进口道', j.approaches.length || null, SYN, { unit: '条', via: '按路口范围规则划定' }),
    sig && field('signal', '信号灯', '有', sigProv, { via: sig.src === 'osm' ? 'OSM 标注' : 'OSM 未标，按规则补设' }),
    sig && field('timing', '信号配时', `周期 ${sig.cycle} s · 绿灯 ${sig.split[0]} / ${sig.split[1]} s`, SYN),
    sig && now?.lights && field('lights', '此刻灯色', `主方向${LIGHT_ZH[now.lights[0]]} · 次方向${LIGHT_ZH[now.lights[1]]}`, SIM),
    shown.cars && now && field('queued', '排队车辆', now.queued, SIM, { unit: '辆' }),
    shown.cars && now?.queued > 0 && field('longest', '最长排队', Math.round(now.longest), SIM, { unit: 'm' }),
  ])
}

// ---- Simulated Sensors

// The reading each sensor kind gives, as simulated() in server/network.mjs names it.
export const READINGS = {
  waterPressureMPa: { unit: 'MPa', fmt: v => v.toFixed(3) },
  stormFillPct: { unit: '%', fmt: v => v.toFixed(1) },
  sewerFlowM3h: { unit: 'm³/h', fmt: v => v.toLocaleString('en-US') },
  gasPressureKPa: { unit: 'kPa', fmt: v => v.toFixed(1) },
}

// kind: the sensor's kind as the server lists it; readings: the latest simulated readings, one per kind.
export function sensorFields (s, kind, readings) {
  const r = READINGS[kind?.reading]
  const v = readings?.[kind?.reading]
  return keep([
    r && present(v) && field('reading', '读数', r.fmt(v), SIM, { unit: r.unit, via: `同类 ${kind.count} 个点共用一条模拟曲线`, num: true }),
    field('place', '布点', '按规则选在校园干管节点', SYN),
    field('node', '所在节点', s.nodeKind ? `${nodeZh(s.nodeKind)} #${s.node}` : null, SYN),
    field('dn', '所接干管', present(s.dn) ? `DN${s.dn}` : null, SYN),
  ])
}

// ---- Street Cameras

const COMPASS = ['东', '东北', '北', '西北', '西', '西南', '南', '东南']

// c: one of layers/street-cameras.js STREET_CAMERAS. Nothing on it is open data: the twin chose the spot and draws the picture.
export function streetCameraFields (c) {
  const north = -(c.aim[2] - c.pole[1]); const east = c.aim[0] - c.pole[0]
  const facing = COMPASS[((Math.round(Math.atan2(north, east) / (Math.PI / 4)) % 8) + 8) % 8]
  const hfov = Math.round(2 * Math.atan(Math.tan(c.vfov / 2 * Math.PI / 180) * 16 / 9) * 180 / Math.PI)
  return keep([
    field('picture', '画面', '孪生实时渲染，非实拍', SIM, { via: '本系统三维模型按演示时间绘制，不代表真实设备' }),
    field('place', '点位', c.place, SYN, { via: '演示选点：路边空地，避开车道、建筑和树冠' }),
    field('lens', '镜头', `高 ${c.lensH} m · 朝${facing} · 水平视角 ${hfov}°`, SYN),
  ])
}
