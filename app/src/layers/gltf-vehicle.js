// Vehicles from open-licence glTF models, for those near the camera (ADR-0026). The file is turned into the same kind of
// geometry the street's own vehicles are built as (layers/traffic.js): nose to +x, wheels on y = 0, a colour and a part
// per vertex (0 body, tinted per instance; 1 glass; 2 headlight; 3 tail light; 4 own colour, matte; 5 shadow on the road),
// so it is drawn by the same instanced vehicle material, lights at night and all.
import { BufferAttribute, BufferGeometry, Color, Vector2, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

// Within this many metres of the camera a car is drawn from its glTF; once it is, it stays so until 5 m further.
export const NEAR_CAR = 40
const NEAR_HOLD = 5

export function carNearNow (distance, wasNear, range = NEAR_CAR) {
  return distance < (wasNear ? range + NEAR_HOLD : range)
}

// Which part a material is, by its name. A textured surface keeps the colours of its texture; anything else not named as
// one of the others is body, painted per instance.
function partOf (name = '', textured = false) {
  if (/window|glass/i.test(name)) return 1
  if (/head\s*light|headlamp/i.test(name)) return 2
  if (/tail|brake|rear\s*light/i.test(name)) return 3
  if (textured || /black|grey|gray|tyre|tire|rubber|chrome|trim/i.test(name)) return 4
  return 0
}

// Reads a texture's colour at (u, v), linear. Only where there is a canvas to read it with (the browser); else null.
function sampler (tex) {
  const img = tex?.image
  if (!img || typeof document === 'undefined') return null
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  const out = new Color()
  return (u, v) => {
    u -= Math.floor(u); v -= Math.floor(v)
    const x = Math.min(c.width - 1, Math.floor(u * c.width)); const y = Math.min(c.height - 1, Math.floor((tex.flipY ? 1 - v : v) * c.height))
    const i = (y * c.width + x) * 4
    return out.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255).convertSRGBToLinear().toArray()
  }
}

// fit 'length': scaled evenly to the kind's length (the sedan). fit 'inside': scaled evenly to fit inside the kind's length
// and width, whichever is tighter (the bus and truck files are cut to the Far Vehicles' proportions, ADR-0031).
export function vehicleFromGltf (root, { length, width, fit = 'length' }) {
  root.updateMatrixWorld(true)
  const pos = []; const nor = []; const col = []; const part = []
  const n = new Vector3(); const uv = new Vector2(); const tri = [new Vector3(), new Vector3(), new Vector3()]
  root.traverse(o => {
    if (!o.isMesh) return
    const g = o.geometry; const P = g.attributes.position; const N = g.attributes.normal; const UV = g.attributes.uv
    const m = o.material
    const read = UV && sampler(m?.map)
    const p = partOf(m?.name, !!m?.map)
    const base = m?.color ? m.color.toArray() : [1, 1, 1]
    const nm = o.normalMatrix.getNormalMatrix(o.matrixWorld)
    const count = g.index ? g.index.count : P.count
    const at = j => (g.index ? g.index.getX(j) : j)
    for (let j = 0; j + 2 < count; j += 3) {
      for (let k = 0; k < 3; k++) tri[k].fromBufferAttribute(P, at(j + k)).applyMatrix4(o.matrixWorld)
      // Without normals in the file, each face is flat.
      const flat = N ? null : new Vector3().subVectors(tri[1], tri[0]).cross(new Vector3().subVectors(tri[2], tri[0])).normalize()
      // One colour a face: from the texture under its middle (atlases are swatches), times the material's own.
      let c = base
      if (p === 2) c = [1, 1, 1]                 // headlights are white, as the street's own; the material tints them at night
      else if (read) {
        uv.set(0, 0)
        for (let k = 0; k < 3; k++) uv.x += UV.getX(at(j + k)) / 3, uv.y += UV.getY(at(j + k)) / 3
        const t = read(uv.x, uv.y)
        c = [t[0] * base[0], t[1] * base[1], t[2] * base[2]]
      }
      for (let k = 0; k < 3; k++) {
        if (flat) n.copy(flat); else n.fromBufferAttribute(N, at(j + k)).applyMatrix3(nm).normalize()
        pos.push(tri[k].x, tri[k].y, tri[k].z); nor.push(n.x, n.y, n.z); col.push(...c); part.push(p)
      }
    }
  })
  // Nose to +x, to the nearest quarter turn (models are built along an axis): from the tail lights to the headlights.
  const mid = want => {
    let x = 0; let z = 0; let k = 0
    for (let i = 0; i < part.length; i++) if (part[i] === want) { x += pos[i * 3]; z += pos[i * 3 + 2]; k++ }
    return k ? [x / k, z / k] : null
  }
  const head = mid(2); const tail = mid(3)
  const dir = head && tail ? [head[0] - tail[0], head[1] - tail[1]] : [1, 0]
  const turn = -Math.round(Math.atan2(dir[1], dir[0]) / (Math.PI / 2)) * (Math.PI / 2)
  const ct = Math.cos(turn); const st = Math.sin(turn)
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i]; const z = pos[i + 2]
    pos[i] = x * ct - z * st; pos[i + 2] = x * st + z * ct
    const nx = nor[i]; const nz = nor[i + 2]
    nor[i] = nx * ct - nz * st; nor[i + 2] = nx * st + nz * ct
  }
  // To the sim's size for this kind, centred, wheels on the road.
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let z0 = Infinity; let z1 = -Infinity
  for (let i = 0; i < pos.length; i += 3) {
    x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1])
    z0 = Math.min(z0, pos[i + 2]); z1 = Math.max(z1, pos[i + 2])
  }
  const s = fit === 'inside' ? Math.min(length / (x1 - x0), width / (z1 - z0)) : length / (x1 - x0)
  const cx = (x0 + x1) / 2; const cz = (z0 + z1) / 2
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - cx) * s; pos[i + 1] = (pos[i + 1] - y0) * s; pos[i + 2] = (pos[i + 2] - cz) * s
  }
  // A shadow on the road under it, as the street's own have.
  const L = (x1 - x0) * s / 2; const W = (z1 - z0) * s / 2
  for (const [x, z] of [[-L, W], [L, W], [L, -W], [-L, W], [L, -W], [-L, -W]]) { pos.push(x, 0.035, z); nor.push(0, 1, 0); col.push(0, 0, 0); part.push(5) }
  return vehicleGeometry(pos, nor, col, part)
}

function vehicleGeometry (pos, nor, col, part) {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3))
  g.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1))
  return g
}

// The top of a vehicle's roof and where along it the roof's middle is: for setting a taxi's sign on a glTF sedan.
export function roofOf (g) {
  const P = g.attributes.position; const part = g.attributes.aPart
  let top = -Infinity
  for (let i = 0; i < P.count; i++) if (part.getX(i) < 4.5) top = Math.max(top, P.getY(i))
  let x = 0; let k = 0
  for (let i = 0; i < P.count; i++) if (part.getX(i) < 4.5 && P.getY(i) > top - 0.06) { x += P.getX(i); k++ }
  return { top, x: x / k }
}

// How far forward a vehicle's own surface (body and glass, never mirrors or lamps) comes at this height: for a glTF bus's route
// board. Read from where the triangles cross the height, since a sloping front may have no vertex near it.
export function frontAt (g, y) {
  const P = g.attributes.position; const part = g.attributes.aPart
  let front = -Infinity
  for (let i = 0; i + 2 < P.count; i += 3) {
    if (part.getX(i) > 1.5) continue
    for (const [a, b] of [[i, i + 1], [i + 1, i + 2], [i + 2, i]]) {
      const ya = P.getY(a); const yb = P.getY(b)
      if (ya === yb || (ya - y) * (yb - y) > 0) continue
      front = Math.max(front, P.getX(a) + (P.getX(b) - P.getX(a)) * (y - ya) / (yb - ya))
    }
  }
  return front
}

// One vehicle geometry with another's parts added (both with position, normal, colour and part per vertex).
export function withParts (g, extra) {
  const e = extra.index ? extra.toNonIndexed() : extra
  const cat = k => [...g.attributes[k].array, ...e.attributes[k].array]
  return vehicleGeometry(cat('position'), cat('normal'), cat('color'), cat('aPart'))
}

export async function loadGltfVehicle (url, size) {
  const gltf = await new GLTFLoader().loadAsync(url)
  return vehicleFromGltf(gltf.scene, size)
}
