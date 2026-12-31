import {
  BufferGeometry, CanvasTexture, SRGBColorSpace, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh,
  MeshLambertMaterial, Object3D,
} from 'three'
import { RoadSurface } from '../engine/surface.js'
import { shared } from '../materials/building.js'

// Short, curved beds along the edges of existing groves. x, z, heading, length.
export const BEDS = [
  [-368, -87, -.35, 32], [-417, -115, -.38, 28], [-308, -115, -.4, 29],
  [388, -909, 1.48, 30], [472, -879, 1.46, 25],
  [-2136, 1517, 1.49, 18],
]

// A leaf and a cluster of overlapping bracts share one alpha-tested atlas.
function floraAtlas () {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  function petal (x, y, angle, width, length, leaf) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.scale(width, length)
    const gradient = ctx.createLinearGradient(0, 0, .2, -1)
    gradient.addColorStop(0, leaf ? '#738562' : '#a63760')
    gradient.addColorStop(.63, leaf ? '#cddfb2' : '#ffb9db')
    gradient.addColorStop(1, '#fff7d9')
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(-1, -.28, -.98, -.86, 0, -1)
    ctx.bezierCurveTo(.94, -.96, 1, -.4, 0, 0)
    ctx.fill()
    ctx.strokeStyle = '#fffbd376'
    ctx.lineWidth = .025
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.quadraticCurveTo(.07, -.4, 0, -.93)
    ctx.stroke()
    ctx.restore()
  }
  petal(64, 127, 0, 78, 124, true)
  for (const [x, y, r] of [[168, 75, 30], [218, 76, 31], [195, 39, 34], [190, 92, 27]]) {
    for (let i = 0; i < 3; i++) petal(x, y, x + i * 2.094, r * .75, r, false)
    ctx.fillStyle = '#fff6bc'
    ctx.beginPath()
    ctx.arc(x, y, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return map
}

function plant (shrub) {
  const positions = [], colors = [], uv = [], index = []
  function card (base, tip, angle, width, color, flower = false) {
    const start = positions.length / 3
    const { r, g, b } = new Color(color)
    for (const [point, top] of [[base, 0], [tip, 1]]) {
      const ao = top ? 1 : flower ? .64 : .36
      for (const side of [-1, 1]) {
        positions.push(point[0] - Math.sin(angle) * width * side, point[1],
          point[2] + Math.cos(angle) * width * side)
        colors.push(r * ao, g * ao, b * ao)
        uv.push((flower ? .75 : .25) + side * .247, top)
      }
    }
    index.push(start, start + 1, start + 2, start + 2, start + 1, start + 3)
  }
  for (let i = 0; i < (shrub ? 88 : 18); i++) {
    const a = i * 2.39996, u = Math.cos(a), v = Math.sin(a)
    const f = (i * .61803) % 1
    const radius = shrub ? .47 * Math.sqrt(f) : .24 * f
    const x = radius * u, z = radius * v
    const y = (shrub ? .83 - .42*f : .42 - .19*f) + .08 * Math.sin(i*7)
    card([x*.4, -.035, z*.4], [x, y, z], a, shrub ? .148 : .032, i%3 ? '#79a844' : '#b6ca60')
    if (shrub && i%3 && Math.sin(i*3.7) > -.67) {
      const size = .095 + .025 * Math.cos(i*5)
      for (const turn of [0, Math.PI / 2]) {
        card([x, y-.075, z], [x + u*.08, y + size, z + v*.08], a + turn, size,
          i%5 ? '#f07da9' : '#ffc2b2', true)
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

export class ParkFlora {
  constructor (engine, { land: landInput, bridges: bridgesInput, water, isVisible } = {}) {
    this.group = new Group()
    this.group.name = 'park-flora'
    this._isVisible = isVisible ?? (() => true)
    this._releaseReflection = water?.excludeFromReflection?.(this.group) ?? null
    const land = typeof landInput?.at === 'function' ? landInput : new RoadSurface(landInput)
    const bridgesSource = bridgesInput ?? engine.bridgeSurface
    const bridges = bridgesSource
      ? (typeof bridgesSource.at === 'function' ? bridgesSource : new RoadSurface(bridgesSource))
      : null
    this.forms = [plant(false), plant(true)]
    this.material = new MeshLambertMaterial({ map: floraAtlas(), alphaTest: .29, vertexColors: true, side: DoubleSide })
    this.material.onBeforeCompile = shader => {
      shader.uniforms.floraTime = shared.uTime
      shader.vertexShader = 'uniform float floraTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */`
        #include <begin_vertex>
        vec3 base = instanceMatrix[3].xyz;
        transformed.x += position.y * .12 * sin(floraTime*2.8 + dot(base.xz, vec2(1.3,.7)));
        transformed *= 1. - smoothstep(145., 195., distance(cameraPosition, base));
      `)
    }
    const obj = new Object3D()
    for (const [cx, cz, angle, length] of BEDS) {
      const rows = [[], []]
      for (let row = -4; row <= 4; row++) {
        const shrub = Math.abs(row) <= 1
        for (let t = -length/2; t < length/2; t += shrub ? .65 : .26) {
          const phase = t*17 + row*5
          if (!shrub && Math.abs(row) === 4 && Math.cos(phase * 1.3) > .54) continue
          const side = row*.39 + Math.sin(t*.32) + .14*Math.sin(phase)
          const along = t + .17*Math.cos(phase)
          const x = cx + Math.cos(angle)*along - Math.sin(angle)*side
          const z = cz + Math.sin(angle)*along + Math.cos(angle)*side
          const y = land.at(x,z)
          if (y == null || y < 1 || !engine.ground.walkable(x,z) || engine.ground.clearance(x,y,z,2) < 1.5) continue
          if ([[0,0],[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz]) =>
            engine.roadSurface.at(x+dx,z+dz) != null || bridges?.at(x+dx,z+dz) != null)) continue
          obj.position.set(x,y,z)
          obj.rotation.y = phase
          obj.scale.setScalar(.86 + .22*Math.sin(phase*1.7) + .17*Math.cos(t*.8))
          obj.updateMatrix()
          rows[+shrub].push([obj.matrix.clone(), new Color(shrub && Math.sin(t*.64) > .2 ? '#ffeda4' : '#ffffff')])
        }
      }
      rows.forEach((items, kind) => {
        if (!items.length) return
        const mesh = new InstancedMesh(this.forms[kind], this.material, items.length)
        items.forEach(([matrix, color], i) => {
          mesh.setMatrixAt(i, matrix)
          mesh.setColorAt(i, color)
        })
        mesh.castShadow = false
        mesh.visible = false
        mesh.computeBoundingSphere()
        mesh.boundingSphere.radius += .2
        this.group.add(mesh)
      })
    }
    engine.scene.add(this.group)
  }

  update (camera) {
    this.group.visible = this._isVisible()
    for (const mesh of this.group.children) {
      mesh.visible = mesh.boundingSphere.distanceToPoint(camera.position) < 195
    }
  }

  dispose () {
    this._releaseReflection?.()
    this._releaseReflection = null
    this.group.removeFromParent()
    for (const mesh of this.group.children) mesh.dispose()
    this.forms.forEach(g => g.dispose())
    this.material.map?.dispose()
    this.material.dispose()
  }
}
