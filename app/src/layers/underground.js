// Seeing below ground. Two views onto the one Utility Network (ADR-0014):
//  - X-ray lens: a circle of the city turns to glass, with depth stretched so that the layers separate from far above
//  - Excavation and Cross-Section: a real cut through real soil, at true depth, with the Pipes in their real materials
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, ShaderMaterial, Vector2, Vector4,
} from 'three'
import { Tileset } from '../engine/Tileset.js'
import { createPipeMaterial, LAYER_META, makePipeState, pipeUniforms } from '../materials/pipe.js'
import { cutUniforms, shared } from '../materials/building.js'
import { CROP_GLSL, cropUniforms } from '../materials/crop.js'
import { STRATA_GLSL } from '../materials/strata.glsl.js'
import { hashGLSL } from '../materials/shared.glsl.js'
import { BelowView } from './below-view.js'
import { PLATE_BOTTOM } from './plate.js'
import { dimensionGeometry, endRings, shellGeometry, wallHoles, worksGeometry } from './pit.js'

export const DEFAULT_EXAGGERATION = 4
const NEAR_FAR = 320          // m above the ground: from here up the X-ray view is the diagram
const NEAR_CLOSE = 90         // and from here down, true depth and lit pipe
const MAX_HOLES = 24

const GHOST_VERT = /* glsl */`
  varying vec3 vW; varying vec3 vN;
  void main () {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const GHOST_BUILDING_VERT = /* glsl */`
  attribute float _gid;
  uniform sampler2D uState; uniform float uTexW;
  varying vec3 vW; varying vec3 vN; flat varying vec4 vS;
  void main () {
    int gid = int(_gid + 0.5); int w = int(uTexW);
    vS = texelFetch(uState, ivec2(gid % w, gid / w), 0);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`
const GHOST_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uLens; uniform vec3 uTint; uniform float uStrength;
  varying vec3 vW; varying vec3 vN; flat varying vec4 vS;
  void main () {
    float d = length(vW.xz - uLens.xy);
    if (d > uLens.z) discard;
    vec3 V = normalize(cameraPosition - vW);
    float rim = pow(1.0 - abs(dot(V, normalize(vN))), 2.6);
    float scan = 0.82 + 0.18 * smoothstep(0.42, 0.5, abs(fract(vW.y / 3.2) - 0.5));
    vec3 col = uTint * (0.0035 + rim * 0.075) * scan * uStrength * (1.0 - 0.72 * vS.g);
    col += vec3(1.0, 0.5, 0.16) * (0.05 + rim * 0.3) * scan * vS.r;
    gl_FragColor = vec4(col, 1.0);
  }
`

// The ground within the lens: faint glass, with the road network still legible on it.
const GLASS_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uLens; uniform float uTime;
  varying vec3 vW; varying vec3 vN;
  void main () {
    float d = length(vW.xz - uLens.xy);
    if (d > uLens.z) discard;
    float edge = smoothstep(uLens.z - 16.0, uLens.z, d);
    vec3 c = vec3(0.3, 0.75, 1.0) * 0.0025;
    gl_FragColor = vec4(c + vec3(0.4, 0.85, 1.0) * edge * edge * 0.14, 1.0);
  }
`

// The floor under the X-ray view: dark, with a metric grid, and only under the District.
const VOID_FRAG = /* glsl */`
  precision highp float;
  ${CROP_GLSL}
  varying vec3 vW; varying vec3 vN;
  void main () {
    if (cropInside(vW) < 0.0) discard;
    vec2 g = abs(fract(vW.xz / 50.0) - 0.5);
    float w = max(fwidth(vW.x), fwidth(vW.z)) / 50.0;
    float line = 1.0 - smoothstep(0.0, 1.5 * w, 0.5 - max(g.x, g.y));
    gl_FragColor = vec4(vec3(0.0045, 0.0085, 0.013) + vec3(0.003, 0.0075, 0.011) * line, 1.0);
  }
`

// A road seen through the glass, so each Pipe can be related to the street above it.
const ROAD_GHOST_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uLens;
  varying vec3 vW; varying vec3 vN;
  void main () {
    if (length(vW.xz - uLens.xy) > uLens.z) discard;
    gl_FragColor = vec4(vec3(0.24, 0.36, 0.42) * 0.028, 1.0);
  }
`

// The soil of a cut, lit by the same sun as everything else. A Cross-Section's wall has holes where Pipes pass through it.
function createCutMaterial () {
  const uniforms = {
    uGround: { value: 8 },
    uHoles: { value: Array.from({ length: MAX_HOLES }, () => new Vector4()) },
    uHoleCount: { value: 0 },
    uWallN: { value: new Vector2(0, 1) },      // scene x, z: out of the wall
    uWallO: { value: new Vector2() },          // a point on the wall
  }
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0, envMapIntensity: 0.55, side: DoubleSide })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCutW; varying vec3 vCutN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCutW = (modelMatrix * vec4(position, 1.0)).xyz; vCutN = normal;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uGround, uHoleCount; uniform vec4 uHoles[${MAX_HOLES}]; uniform vec2 uWallN, uWallO;
        varying vec3 vCutW; varying vec3 vCutN;
        ${hashGLSL}
        ${STRATA_GLSL}
      `)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        float cutDepth = uGround - vCutW.y;
        bool cutFloor = vCutN.y > 0.5;
        vec2 cutP = cutFloor ? vCutW.xz : vec2(vCutW.x + vCutW.z, vCutW.y);
        vec3 cutC = cutFloor
          ? mix(vec3(0.17, 0.15, 0.12), vec3(0.09, 0.075, 0.06), fbm(cutP * 1.3)) * (0.75 + 0.5 * fbm(cutP * 2.5))
          : strata(cutDepth, cutP, 1.0);
        float holeShade = 0.0;
        vec2 fromWall = vCutW.xz - uWallO;
        if (uHoleCount > 0.5 && !cutFloor && abs(dot(fromWall, uWallN)) < 0.02) {
          float a = dot(fromWall, vec2(-uWallN.y, uWallN.x));
          for (int i = 0; i < int(uHoleCount); i++) {
            vec4 h = uHoles[i];
            float e = length(vec2((a - h.x) / h.z, (vCutW.y - h.y) / h.w));
            if (e < 1.0) discard;
            // Packed sand round each Pipe, and the shadow it throws on the face.
            holeShade = max(holeShade, smoothstep(1.0 + 0.5 / max(h.w, 0.1), 1.0, e));
          }
        }
        cutC = mix(cutC, vec3(0.36, 0.31, 0.22) * 0.7, holeShade);
        diffuseColor.rgb = cutC;
      `)
      // Rough to the touch: the relief catches the sun, as a real cut face does.
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
        {
          float h = fbm(cutP * 2.7) * 0.6;
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 r1 = cross(py, normal), r2 = cross(normal, px);
          float det = dot(px, r1);
          vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          // Only close to: from further off the relief is under a pixel, and turns into speckle.
          normal = normalize(abs(det) * normal - grad * 0.55 * (1.0 - smoothstep(10.0, 34.0, length(vViewPosition))));
        }
      `)
      // Work lights: nothing down there is ever fully dark, and the walls stay legible at night.
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += cutC * (0.07 + 0.12 * uNightCut);')
    s.fragmentShader = s.fragmentShader.replace('uniform float uGround,', 'uniform float uNightCut; uniform float uGround,')
    s.uniforms.uNightCut = shared.uNight
  }
  m.cutUniforms = uniforms
  return m
}

export class Underground {
  constructor (engine, city, tween) {
    this.engine = engine
    this.city = city
    this.view = new BelowView({
      lens: (x, z, r) => this.setLens(x, z, r),
      floor: on => { cutUniforms.uLensFloor.value = on ? 1 : 0 },
      cut: spec => { this.setPit(spec); engine.shadowDirty = true },
      fill: () => this.clearPit(),
      look: name => this._look(name),
      tween,
    })
    this.tween = tween
    this.depthScale = DEFAULT_EXAGGERATION
    // The X-ray view eases toward the real thing as the camera comes down (iteration 3): depth stretch toward true scale,
    // glowing lines toward lit pipe. near is 0 from NEAR_FAR up and 1 from NEAR_CLOSE down, above the ground.
    this.stretch = DEFAULT_EXAGGERATION
    this.look = 'xray'
    this.near = 0
    this.group = new Group()
    this.group.visible = false
    this.material = createPipeMaterial()
    engine.scene.add(this.group)
    this.lensTarget = 0
    this.lensCenter = new Vector2()
    this.ghosts = []
    this.mode = 'off'
    this.ghostOn = false
  }

  async load (pipeCount, nodeCount) {
    this.pipeCount = pipeCount
    this.state = makePipeState(pipeCount + nodeCount + 100)
    this.tiles = new Tileset({ url: 'data/tiles/utilities/tileset.json', material: this.material, sse: 30, castShadow: false, maxResident: 2600000 })
    this.tiles.group.visible = false
    await this.tiles.load()
    this.group.add(this.tiles.group)
    this._buildVoid()
    this._buildGhost()
    this._buildPit()
    return this
  }

  _buildVoid () {
    const m = new ShaderMaterial({ vertexShader: GHOST_VERT, fragmentShader: VOID_FRAG, uniforms: { ...cropUniforms } })
    this.void = new Mesh(new PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2), m)
    this.void.position.y = PLATE_BOTTOM + 2
    this.void.frustumCulled = false
    this.void.visible = false
    this.group.add(this.void)
  }

  _buildGhost () {
    // A second pass of the visible surface, additive, drawn only inside the lens.
    const uniforms = { uLens: cutUniforms.uLens, uTint: { value: new Color(0.42, 0.84, 1.0) }, uStrength: { value: 0.5 }, uState: shared.uState, uTexW: shared.uTexW }
    this.ghostMat = new ShaderMaterial({ vertexShader: GHOST_BUILDING_VERT, fragmentShader: GHOST_FRAG, uniforms, transparent: true, depthWrite: false, depthTest: true, blending: AdditiveBlending, side: DoubleSide })
    this.glassMat = new ShaderMaterial({ vertexShader: GHOST_VERT, fragmentShader: GLASS_FRAG, uniforms: { uLens: cutUniforms.uLens, uTime: shared.uTime }, transparent: true, depthWrite: false, blending: AdditiveBlending })
    const land = new Mesh(this.city.land.geometry, this.glassMat)
    land.frustumCulled = false
    land.renderOrder = 10
    land.visible = false
    this.landGhost = land
    this.group.add(land)
    const roadMat = new ShaderMaterial({ vertexShader: GHOST_VERT, fragmentShader: ROAD_GHOST_FRAG, uniforms: { uLens: cutUniforms.uLens }, transparent: true, depthWrite: false, blending: AdditiveBlending })
    this.roadGhost = new Mesh(this.city.roads.geometry, roadMat)
    this.roadGhost.frustumCulled = false
    this.roadGhost.renderOrder = 11
    this.roadGhost.visible = false
    this.group.add(this.roadGhost)
  }

  // One pass over visible building tiles per frame, so only what's on screen is drawn twice.
  syncGhosts () {
    const src = this.city.buildings.group.children
    while (this.ghosts.length < src.length) {
      const g = new Mesh(undefined, this.ghostMat)
      g.frustumCulled = true
      g.renderOrder = 20
      g.matrixAutoUpdate = false
      this.ghosts.push(g)
      this.group.add(g)
    }
    // Buildings switched off have no glass to draw either.
    const on = this.ghostOn && this.city.buildings.group.visible
    for (let i = 0; i < this.ghosts.length; i++) {
      const g = this.ghosts[i]
      const s = src[i]
      if (s && on && s.visible) {
        g.geometry = s.geometry
        g.visible = true
      } else {
        g.visible = false
      }
    }
  }

  _buildPit () {
    this.pit = new Group()
    this.pit.visible = false
    this.soil = createCutMaterial()
    this.pitMesh = new Mesh(new BufferGeometry(), this.soil)
    this.pitMesh.frustumCulled = false
    this.pitMesh.castShadow = true
    this.pitMesh.receiveShadow = true
    this.pit.add(this.pitMesh)
    const solid = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05, envMapIntensity: 0.6, side: DoubleSide })
    this.works = new Mesh(new BufferGeometry(), solid)
    this.works.frustumCulled = false
    this.works.castShadow = true
    this.works.receiveShadow = true
    this.pit.add(this.works)
    this.rings = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, envMapIntensity: 0.6, side: DoubleSide }))
    this.rings.frustumCulled = false
    this.pit.add(this.rings)
    // Dimension marks take one bright colour and ignore the light: they're drawing, not objects.
    this.dims = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: new Color(0.6, 1.1, 1.25) }))
    this.dims.frustumCulled = false
    this.pit.add(this.dims)
    this.group.add(this.pit)
  }

  // An Excavation is an oriented box: centre, half-extents, heading. A Cross-Section is one open toward the viewer, whose far
  // wall stands on the section plane, with every Pipe cut a little in front of that wall.
  setPit (spec) {
    const { x, z, hx, hz, angle = 0, depth = 9, ground = 8, section = null } = spec
    setGeometry(this.pitMesh.geometry, shellGeometry({ x, z, hx, hz, angle, depth, ground }))
    setGeometry(this.works.geometry, worksGeometry({ ...spec, angle, depth, ground }))
    const u = this.soil.cutUniforms
    u.uGround.value = ground

    const hits = section?.hits ?? []
    const holes = section ? wallHoles(hits, { ...section, ground }, MAX_HOLES) : []
    u.uHoleCount.value = holes.length
    holes.forEach((h, i) => u.uHoles.value[i].set(...h))
    const colors = Object.fromEntries(LAYER_META.map(l => [l.key, new Color(l.color).convertSRGBToLinear().toArray()]))
    if (section) {
      u.uWallN.value.set(section.nx, section.nz)
      u.uWallO.value.set(section.px, section.pz)
      setGeometry(this.rings.geometry, endRings(hits, section, k => colors[k]))
      setGeometry(this.dims.geometry, dimensionGeometry(hits, { ...section, ground }))
      pipeUniforms.uClipN.value.set(section.nx, 0, section.nz)
      pipeUniforms.uClipD.value = section.px * section.nx + section.pz * section.nz + section.stub
      pipeUniforms.uClipOn.value = 1
    } else {
      pipeUniforms.uClipOn.value = 0
    }
    this.rings.visible = this.dims.visible = !!section

    const c = cutUniforms
    c.uPitC.value.set(x, z)
    c.uPitH.value.set(hx, hz)
    c.uPitA.value = angle
    c.uPitOn.value = 1
    this.pit.visible = true
    this.tiles.group.visible = true
    this.group.visible = true
    this.tiles.setCastShadow(true)
    this.pitInfo = { x, z, hx, hz, angle, depth, ground }
    this.onCut?.(this.pitInfo)
  }

  clearPit () {
    cutUniforms.uPitOn.value = 0
    pipeUniforms.uClipOn.value = 0
    this.pit.visible = false
    this.pitInfo = null
    this.tiles.setCastShadow(false)
    this.onCut?.(null)
    if (this.mode === 'off') {
      this.tiles.group.visible = false
      this.group.visible = false
    }
  }

  // The two ways of looking at the Pipes. A cut is always at true depth.
  _look (name) {
    this.look = name
    if (name === 'cut') {
      this._stretchTo(1, false)     // at once: everything drawn for a cut is at true depth
      this._apply()
      return
    }
    this._stretchTo(this.depthScale, true)
  }

  // What the Pipes look like right now: a cut is real; the X-ray view is a diagram from high up and the real thing close to,
  // except Walk Mode's window, which keeps its look and its stretch.
  _apply () {
    const u = pipeUniforms
    if (this.look === 'cut') {
      u.uGlow.value = 0
      u.uReal.value = 1
      u.uExagg.value = 1
      return
    }
    const n = cutUniforms.uLensFloor.value > 0.5 ? 0 : this.near
    u.uGlow.value = 1.05 * (1 - 0.75 * n)
    u.uReal.value = 0.6 * n
    u.uExagg.value = 1 + (this.stretch - 1) * (1 - n)
  }

  // How many times over depth is drawn in the X-ray view.
  setDepthScale (k) {
    this.depthScale = k
    if (this.look !== 'cut') this._stretchTo(k, true)
  }

  // Only the newest change runs. An older one still in flight would stretch the Pipes after a cut had asked for true depth.
  _stretchTo (k, animate) {
    const token = (this._stretch = {})
    const from = this.stretch
    if (!animate) { this.stretch = k; return }
    this.tween(0.9, f => { if (this._stretch === token) { this.stretch = from + (k - from) * f; this._apply() } })
  }

  // Where something at elevation y is drawn right now, given the ground above it.
  displayY (y, ground) {
    return ground - (ground - y) * pipeUniforms.uExagg.value
  }

  // Lens opens from a point and grows.
  setLens (x, z, radius) {
    cutUniforms.uLens.value.set(x, z, radius)
    const active = radius > 0.5
    // A floor lens keeps the buildings solid, so there's nothing to draw as glass.
    this.ghostOn = active && cutUniforms.uLensFloor.value < 0.5
    this.void.visible = active
    this.landGhost.visible = active
    this.roadGhost.visible = active
    this.mode = active ? 'lens' : 'off'
    this.tiles.group.visible = active || !!this.pitInfo
    this.group.visible = active || !!this.pitInfo
  }

  // The Selection, as the Utility Network shows it: chosen Pipes lit, the rest dimmed, null for no Selection.
  select (pipeIds) {
    const pd = this.state.image.data
    pd.fill(0)
    if (pipeIds) {
      const dim = pipeIds.length > 0 ? 240 : 0
      for (let i = 1; i < pd.length; i += 4) pd[i] = dim
      for (const id of pipeIds) { pd[id * 4] = 255; pd[id * 4 + 1] = 0 }
    }
    this.state.needsUpdate = true
  }

  // A failed Pipe and the Nodes that have to shut, marked on top of the Selection. No arguments clears it.
  alarm (pipeIds = [], nodeIds = []) {
    const pd = this.state.image.data
    for (let i = 2; i < pd.length; i += 4) pd[i] = 0
    for (const id of pipeIds) pd[id * 4 + 2] = 255
    for (const id of nodeIds) {
      const gid = this.pipeCount + id          // Nodes follow the Pipes in the feature ids (09_utility_tiles.py)
      pd[gid * 4] = 255; pd[gid * 4 + 1] = 0; pd[gid * 4 + 2] = 0
    }
    this.state.needsUpdate = true
  }

  setLayerVisible (i, on) {
    pipeUniforms.uLayerVis.value[i] = on ? 1 : 0
  }

  update (camera, viewportH) {
    // How close the camera is, above the ground under it, eased so a flight down doesn't jump between looks.
    const g = this.engine.ground?.heightAt(camera.position.x, camera.position.z) ?? 0
    const h = camera.position.y - g
    const want = 1 - Math.min(1, Math.max(0, (h - NEAR_CLOSE) / (NEAR_FAR - NEAR_CLOSE)))
    const target = want * want * (3 - 2 * want)
    this.near += (target - this.near) * 0.12
    if (Math.abs(target - this.near) < 1e-3) this.near = target
    this._apply()
    // Nothing below ground is drawn or fetched until something opens it.
    if (this.tiles.group.visible) this.tiles.update(camera, viewportH)
    pipeUniforms.uPxScale.value = 2 * Math.tan(camera.fov * Math.PI / 360) / viewportH
    this.syncGhosts()
  }
}

function setGeometry (g, { pos, nor, col, idx }) {
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3))
  if (col) g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3))
  g.setIndex(idx)
  g.computeBoundingSphere()
}
