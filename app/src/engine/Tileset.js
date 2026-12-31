// Our own traversal of an explicit 3D Tiles 1.1 tileset (ADR-0001).
// Parents are always loaded, so there are never holes in the city, and capture can wait on idle()
// for a deterministic frame.
import { Group, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const loader = new GLTFLoader()
const tmp = new Vector3()

class Node {
  constructor (json, baseUrl) {
    const b = json.boundingVolume.box
    // tile boxes are ENU Z-up; the scene is Y-up
    this.center = new Vector3(b[0], b[2], -b[1])
    this.half = new Vector3(Math.abs(b[3]), Math.abs(b[11]), Math.abs(b[7]))
    this.error = json.geometricError
    this.uri = json.content ? baseUrl + json.content.uri : null
    this.children = (json.children || []).map(c => new Node(c, baseUrl))
    this.mesh = null
    this.state = this.uri ? 'empty' : 'none'
    this.lastUsed = 0
    this.preparedFrame = -Infinity
    this.promise = null
  }

  distance (p) {
    tmp.subVectors(p, this.center)
    const dx = Math.max(Math.abs(tmp.x) - this.half.x, 0)
    const dy = Math.max(Math.abs(tmp.y) - this.half.y, 0)
    const dz = Math.max(Math.abs(tmp.z) - this.half.z, 0)
    return Math.sqrt(dx * dx + dy * dy + dz * dz)
  }
}

export class Tileset {
  constructor ({ url, material, maxConcurrent = 4, sse = 42, maxResident = 7000000, castShadow = true, onMesh = null }) {
    this.url = url
    this.material = material
    this.group = new Group()
    this.sse = sse
    this.maxConcurrent = maxConcurrent
    this.maxResident = maxResident
    this.castShadow = castShadow
    this.onMesh = onMesh
    this.pending = 0
    this.queue = []
    this.frame = 0
    this.residentTris = 0
    this.visibleTris = 0
    this.errors = []
  }

  async load (onProgress) {
    const res = await fetch(this.url)
    if (!res.ok) throw new Error(`tileset ${this.url}: ${res.status}`)
    const json = await res.json()
    const base = this.url.slice(0, this.url.lastIndexOf('/') + 1)
    this.root = new Node(json.root, base)
    this.meta = json.extras || {}
    // Coarse level first: it's the city's floor, so a far view is never incomplete.
    const parents = this.root.children
    let done = 0
    const next = async () => {
      while (parents.length && done < parents.length) {
        const n = parents.find(p => p.state === 'empty')
        if (!n) return
        await this._fetch(n)
        done++
        onProgress?.(done / parents.length)
      }
    }
    await Promise.all(Array.from({ length: 6 }, next))
    return this
  }

  _fetch (node) {
    if (node.promise) return node.promise
    node.state = 'loading'
    this.pending++
    node.promise = loader.loadAsync(node.uri).then(gltf => {
      const mesh = gltf.scene.children[0]
      mesh.removeFromParent()
      mesh.material?.dispose?.()
      mesh.material = this.material
      mesh.castShadow = this.castShadow
      mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      mesh.updateMatrix()
      mesh.visible = false
      const idx = mesh.geometry.index
      node.tris = (idx ? idx.count : mesh.geometry.attributes.position.count) / 3
      this.residentTris += node.tris
      node.mesh = mesh
      node.state = 'ready'
      this.group.add(mesh)
      this.onMesh?.(mesh, node)
    }).catch(err => {
      node.state = 'failed'
      this.errors.push(`${node.uri}: ${err.message}`)
      console.error('tile failed', node.uri, err)
    }).finally(() => {
      this.pending--
      this._pump()
    })
    return node.promise
  }

  setCastShadow (on) {
    this.castShadow = on
    for (const m of this.group.children) m.castShadow = on
  }

  _pump () {
    while (this.pending < this.maxConcurrent && this.queue.length) {
      this.queue.sort((a, b) => a.priority - b.priority)
      const job = this.queue.shift()
      if (job.node.state !== 'empty') continue
      this._fetch(job.node)
    }
  }

  // Screen-space error decides refinement. A parent stays visible until all children are ready.
  update (camera, viewportHeight) {
    if (!this.root) return
    this.frame++
    const k = viewportHeight / (2 * Math.tan(camera.fov * Math.PI / 360))
    const camPos = camera.position
    this.visibleTris = 0
    this.queue.length = 0
    for (const parent of this.root.children) {
      const d = parent.distance(camPos)
      const sse = parent.error * k / Math.max(d, 1)
      const wantChildren = sse > this.sse
      let showChildren = false
      if (wantChildren && parent.children.length) {
        showChildren = parent.children.every(c => c.state === 'ready')
        // A failed coarse tile offers no fallback, so keep the available leaves after the requests settle.
        if (!parent.mesh && parent.state === 'failed') {
          showChildren = parent.children.every(c => c.state === 'ready' || c.state === 'failed')
        }
        for (const c of parent.children) {
          if (c.state === 'empty') this.queue.push({ node: c, priority: c.distance(camPos) })
        }
      }
      if (parent.mesh) {
        parent.mesh.visible = !showChildren
        if (parent.mesh.visible) { this.visibleTris += parent.tris; parent.lastUsed = this.frame }
      }
      for (const c of parent.children) {
        if (c.mesh) {
          c.mesh.visible = showChildren
          if (showChildren) { this.visibleTris += c.tris; c.lastUsed = this.frame }
        }
      }
    }
    this._pump()
    if (this.residentTris > this.maxResident) this._evict()
  }

  _evict () {
    const leaves = []
    for (const parent of this.root.children) {
      for (const child of parent.children) {
        if (child.mesh && !child.mesh.visible && !(child.preparedFrame >= this.frame - 1)) leaves.push(child)
      }
    }
    leaves.sort((a, b) => a.lastUsed - b.lastUsed)
    for (const n of leaves) {
      if (this.residentTris <= this.maxResident * 0.85) break
      this.group.remove(n.mesh)
      n.mesh.geometry.dispose()
      this.residentTris -= n.tris
      n.mesh = null
      n.promise = null
      n.state = 'empty'
    }
  }

  // Slice 5: every leaf tile whose box comes within radius of a scene point must be resident before a Viewshed depth map
  // is drawn, or a building that is not loaded would be counted as not blocking. Fetches what is missing, keeps the
  // nodes in use for this frame, and reports whether all of them are in. Parents stand in only where no leaf intersects.
  prepare (x, z, radius) {
    const p = new Vector3(x, 0, z)
    const meshes = []
    let total = 0
    let failed = 0
    const prepareNode = node => {
      total++
      node.lastUsed = this.frame
      node.preparedFrame = this.frame
      if (node.state === 'empty') this._fetch(node)
      if (node.state === 'ready') meshes.push(node.mesh)
      else if (node.state === 'failed' || node.state === 'none') failed++
    }
    for (const parent of this.root.children) {
      if (parent.distance(p) > radius) continue
      const kids = parent.children.filter(c => c.distance(p) <= radius)
      for (const node of kids.length ? kids : [parent]) prepareNode(node)
    }
    const ready = meshes.length === total
    const status = failed ? 'degraded' : ready ? 'ready' : 'loading'
    return { ready, total, meshes, status, failed }
  }

  get busy () {
    return this.pending > 0 || this.queue.length > 0
  }

  async idle () {
    while (this.busy) await new Promise(r => setTimeout(r, 20))
  }
}
