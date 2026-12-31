// Static R-tree, bulk-loaded with Sort-Tile-Recursive. Read-only data, so no insert or delete paths.
const NODE = 16

export class RTree {
  // boxes: Float64Array [minx, miny, maxx, maxy] * n, ids implied by position
  constructor (boxes) {
    const n = boxes.length / 4
    this.count = n
    this.levels = []
    let ids = Array.from({ length: n }, (_, i) => i)
    let level = this._pack(ids, i => [boxes[i * 4], boxes[i * 4 + 1], boxes[i * 4 + 2], boxes[i * 4 + 3]], true)
    this.levels.push(level)
    while (level.length > 1) {
      const up = level
      ids = up.map((_, i) => i)
      level = this._pack(ids, i => up[i].box, false)
      this.levels.push(level)
    }
    this.root = level[0]
  }

  _pack (ids, boxOf, isLeaf) {
    const cx = i => { const b = boxOf(i); return (b[0] + b[2]) / 2 }
    const cy = i => { const b = boxOf(i); return (b[1] + b[3]) / 2 }
    const sorted = ids.slice().sort((a, b) => cx(a) - cx(b))
    const pages = Math.ceil(sorted.length / NODE)
    const slices = Math.ceil(Math.sqrt(pages))
    const perSlice = slices * NODE
    const nodes = []
    for (let s = 0; s < sorted.length; s += perSlice) {
      const slice = sorted.slice(s, s + perSlice).sort((a, b) => cy(a) - cy(b))
      for (let j = 0; j < slice.length; j += NODE) {
        const members = slice.slice(j, j + NODE)
        const box = [Infinity, Infinity, -Infinity, -Infinity]
        for (const m of members) {
          const b = boxOf(m)
          if (b[0] < box[0]) box[0] = b[0]
          if (b[1] < box[1]) box[1] = b[1]
          if (b[2] > box[2]) box[2] = b[2]
          if (b[3] > box[3]) box[3] = b[3]
        }
        nodes.push({ box, members, boxes: isLeaf ? members.map(m => boxOf(m)) : null, leaf: isLeaf })
      }
    }
    return nodes
  }

  // Calls fn(id) for each item whose box overlaps [minx, miny, maxx, maxy].
  search (minx, miny, maxx, maxy, fn) {
    const stack = [{ node: this.root, depth: this.levels.length - 1 }]
    while (stack.length) {
      const { node, depth } = stack.pop()
      if (node.box[0] > maxx || node.box[2] < minx || node.box[1] > maxy || node.box[3] < miny) continue
      if (node.leaf) {
        for (let k = 0; k < node.members.length; k++) {
          const b = node.boxes[k]
          if (b[0] <= maxx && b[2] >= minx && b[1] <= maxy && b[3] >= miny) fn(node.members[k])
        }
      } else {
        const lower = this.levels[depth - 1]
        for (const m of node.members) stack.push({ node: lower[m], depth: depth - 1 })
      }
    }
  }
}
