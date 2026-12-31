// Junction Box facts and simulated queues, shared by scene picking and the Cockpit.
import { signalState } from './traffic-sim.js'

const STOPPED = 1.0                         // m/s: slower than this, a car on an approach is queueing
const QUEUE_REACH = 300                     // m back from the box: a stopped car further away is held by something else

// The boxes a visitor would call a junction: three ways in or more, or a Signal. The sim also makes a box where a road bends.
export function junctionIds (net) {
  const ways = new Array(net.boxes.length).fill(0)
  const signal = new Array(net.boxes.length).fill(false)
  for (const l of net.links) {
    if (l.j1 < 0 || l.j1 === l.j0) continue
    ways[l.j1]++
    if (l.sig >= 0) signal[l.j1] = true
  }
  return net.boxes.map((_, i) => i).filter(i => signal[i] || ways[i] >= 3)
}

// What the road graph says about one Junction Box: the ways in, their road classes, and the Signal that runs it, if any.
export function junctionFacts (net, id) {
  const box = net.boxes[id]
  if (!box) return null
  const approaches = []
  net.links.forEach((l, k) => { if (l.j1 === id && l.j0 !== id) approaches.push(k) })
  const sig = approaches.map(k => net.links[k].sig).find(s => s >= 0) ?? -1
  return {
    id, x: box.x, y: box.y, z: box.z, r: box.r, approaches,
    classes: [...new Set(approaches.map(k => net.links[k].cls))].sort((a, b) => a - b),
    signal: sig >= 0 ? { ...net.signals[sig], index: sig } : null,
  }
}

// This moment in the traffic simulation at one Junction Box: what its two phases show, and the cars stopped on its ways in,
// in all and way by way. sim: { t, links, cars }. Phase 0 is the busiest approach's axis (pipeline/10_traffic.py).
export function junctionNow (sim, j) {
  const ways = new Map(j.approaches.map(k => [k, { link: k, phase: sim.links[k].phase, queued: 0, longest: 0 }]))
  for (const c of sim.cars) {
    const w = ways.get(c.link)
    if (!w || c.inBox || !c.placed || c.v > STOPPED) continue
    const back = sim.links[c.link].in - c.s            // to the car's middle (s), from where the link enters the box
    if (back < -2 || back > QUEUE_REACH) continue
    w.queued++
    w.longest = Math.max(w.longest, back + c.len / 2)
  }
  const byWay = [...ways.values()]
  return {
    lights: j.signal ? [0, 1].map(ph => signalState(j.signal, ph, sim.t)) : null,
    queued: byWay.reduce((s, w) => s + w.queued, 0),
    longest: Math.max(0, ...byWay.map(w => w.longest)),
    ways: byWay,
  }
}
