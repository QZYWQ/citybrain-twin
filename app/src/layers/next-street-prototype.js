// T11 sample block. Loaded by the entry flag, Guided Tour or cinematic Tour.
// The left frontage already locked in the T09 contract. designApproved stays false.

import { Box3, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three'
import { createRoadMaterial } from '../materials/ground.js'
import { RoadSurface } from '../engine/surface.js'
import { shared } from '../materials/building.js'
import {
  COMMERCE, SEDAN_BAY, commerceApron, flowerFall,
  glowStrength, inCommerce, petalFile, storefrontSpill, streetNight, wetStreetMaterial,
} from './street-commerce.js'
import { STREET_PLANTING, createTreePitMaterials, fitKapokBole, appendTreePit, installTreePits } from './street-planting.js'
import {
  SAMPLE, SHOPS, TREES, UPPERS, OMITTED, sampleLink, layoutLink, layoutVisualStreet, linkPoints,
  pose, yawAlong, yawFaceRoad, nearWalk, project, polyLength, touchesWalk,
} from './street-layout.js'
import { createMaterialCache, entranceHolder, loadTemplate, mergeStaticHolders, seat } from './street-batch.js'
import { planFurnitureOnWalk, planTreesOnWalk } from './street-patches.js'

export {
  SAMPLE, sampleLink, pointAt, polyLength, pavingRun, layoutSample, layoutLink, visualFacadeRefs, layoutVisualStreet, OMITTED,
} from './street-layout.js'
export { streetGlass } from './street-batch.js'
export { planTreesOnWalk }

const streetLoads = new WeakMap()
const previewLoads = new WeakMap()

export function loadNextStreetPrototype (engine, layers, { commercial = visualStreetRequested() } = {}) {
  if (!streetLoads.has(engine)) {
    const loading = prepareStreet(engine, layers, commercial).catch(err => {
      streetLoads.delete(engine)
      throw err
    })
    streetLoads.set(engine, loading)
  }
  return streetLoads.get(engine)
}

// A camera or comparison can show the commercial layer for one render without installing its walk surface.
export function loadStreetPreview (engine, layers) {
  if (!previewLoads.has(engine)) {
    previewLoads.set(engine, prepareStreet(engine, layers, true, true).catch(error => {
      previewLoads.delete(engine)
      throw error
    }))
  }
  return previewLoads.get(engine)
}

function visualStreetRequested () {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).get('visualSample') === '1'
}

async function prepareStreet (engine, layers, visualSample, preview = false) {
  const netResponse = await fetch('data/traffic/net.json')
  if (!netResponse.ok) throw new Error('Street network: ' + netResponse.status)
  const net = await netResponse.json()
  const binResponse = await fetch('data/traffic/net.bin')
  if (!binResponse.ok) throw new Error('Street coordinates: ' + binResponse.status)
  const buf = await binResponse.arrayBuffer()
  const linkIndex = sampleLink(net)
  const link = net.links[linkIndex]
  const pts = linkPoints(new Float32Array(buf), link)
  const length = polyLength(pts)
  const roadLift = 0.14 + (9 - link.cls) * 0.012
  const rows = visualSample ? layoutVisualStreet(pts, engine.ground) : layoutLink(pts)
  const commerce = rows.some(row => row.synthetic)
  const at = (station, lateral) => pose(pts, station, lateral)
  if (visualSample) {
    // Fetch each template once. Geometry installation still waits for the entire set.
    const files = new Set(rows.filter(row => !row.entrance).map(row => row.file))
    if (rows.some(row => row.shrub)) files.add(STREET_PLANTING.shrub)
    if (rows.some(row => row.kapok)) files.add(petalFile)
    await Promise.all([...files].map(file => loadTemplate(file, true)))
  }
  const patches = []
  const surfaces = []
  const shopBoxes = []
  const plantingObstacles = []
  const group = new Group()
  group.name = 'next-street-prototype'
  // Recess the kerb outside the existing 6.8 m carriageway. The taxi bay does not consume a through lane.
  const bay = [], bayIndex = []
  const bays = [[SAMPLE.startM, SAMPLE.endM], ...(commerce ? [[SEDAN_BAY.start, SEDAN_BAY.end]] : [])]
  for (const [start, end] of bays) {
    const steps = Math.ceil((end - start) / .2)
    const first = bay.length / 3
    for (let i = 0; i <= steps; i++) {
      const s = start + (end - start) * i / steps
      for (const lateral of [6.8, SAMPLE.curbM - 0.275]) {
        const p = at(s, lateral)
        bay.push(p.x, engine.ground.heightAt(p.x, p.z) + roadLift, p.z)
      }
      if (i) {
        const a = first + (i - 1) * 2
        bayIndex.push(a, a + 3, a + 1, a, a + 2, a + 3)
      }
    }
  }
  const bayGeometry = new BufferGeometry()
  bayGeometry.setAttribute('position', new Float32BufferAttribute(bay, 3)); bayGeometry.setIndex(bayIndex); bayGeometry.computeVertexNormals()
  const roadAttrs = [], metaAttrs = []
  for (let i = 0; i < bay.length / 3; i++) { roadAttrs.push(60, 0, 1.1625, 1); metaAttrs.push(4, 1, -1, -1) }
  bayGeometry.setAttribute('_road', new Float32BufferAttribute(roadAttrs, 4)); bayGeometry.setAttribute('_meta', new Float32BufferAttribute(metaAttrs, 4))
  const paint = [], paintIndex = []
  for (const station of [59, 65, 71, 77, 83, 91, ...(commerce ? [176.1, 183.0] : [])]) {
    const first = paint.length / 3
    for (const [ds, lateral] of [[-0.04, 6.95], [0.04, 6.95], [0.04, 9], [-0.04, 9]]) {
      const p = pose(pts, station + ds, lateral)
      paint.push(p.x, engine.ground.heightAt(p.x, p.z) + roadLift + 0.006, p.z)
    }
    paintIndex.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }
  const paintGeometry = new BufferGeometry(); paintGeometry.setAttribute('position', new Float32BufferAttribute(paint, 3)); paintGeometry.setIndex(paintIndex)
  const bayPaint = new Mesh(paintGeometry, new MeshBasicMaterial({ color: '#d4d2c5' })); bayPaint.name = 'parking-space-marks'
  const bayMesh = new Mesh(bayGeometry, createRoadMaterial()); bayMesh.name = 'taxi-parking-bay'; bayMesh.receiveShadow = true
  // Add after the asset holders, so placed[] indices continue to address those holders.
  // Existing kerbs in the recessed area must not protrude through the new bay or sidewalk.
  const lines = layers?.street?.lines?.geometry
  if (lines?.index) {
    const keep = [], idx = lines.index, pos = lines.getAttribute('position')
    for (let i = 0; i < idx.count; i += 3) {
      const ids = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)]
      if (ids.some(j => touchesWalk(pts, pos.getX(j), pos.getZ(j), 0.25))) continue
      keep.push(...ids)
    }
    const filtered = new idx.constructor(new idx.array.constructor(keep), 1)
    patches.push({ apply: () => lines.setIndex(filtered), undo: () => lines.setIndex(idx) })
  }
  const placed = []
  const uppers = new Set(UPPERS)
  const seatedY = new Map()
  const wetMaterials = new Map()
  const emitterMaterials = new Map()
  const kapokSites = []
  const matteFoliage = new Map()
  const reuseMaterial = createMaterialCache()
  let drive = null
  const entryMaterials = visualSample && Object.fromEntries(Object.entries({
    glass: ['#414f51', 0.51], metal: ['#353a3c', 0.54], stone: ['#9b9283', 0.89],
    timber: ['#666052', 0.85], service: ['#686d65', 0.85], pavers: ['#857e71', 0.93],
  }).map(([kind, [color, roughness]]) => [kind, new MeshStandardMaterial({ color, roughness })]))
  const pits = new Map()
  const pitMaterials = visualSample && createTreePitMaterials()
  const floorAt = (x, z) => {
    let top = null
    for (const surface of surfaces) {
      const y = surface.at(x, z)
      if (y !== null) top = Math.max(top ?? -Infinity, y)
    }
    return top
  }
  const pavingY = (x, z) => floorAt(x, z) ?? engine.ground.heightAt(x, z) + roadLift + .17
  for (const row of rows) {
    if (row.pit) {
      const plant = await loadTemplate(row.file, visualSample)
      const trunk = plant.scene.clone(true)
      trunk.rotation.y = row.rotation + row.station * 0.11
      if (row.kapok) fitKapokBole(trunk, row)
      const holder = new Group()
      const y = pavingY(row.x, row.z)
      holder.position.set(row.x, y, row.z)
      holder.rotation.y = yawAlong(row.tx, row.tz)
      holder.updateMatrix()
      appendTreePit(pits, row, pitMaterials, holder.matrix)
      // Sink the scanned root plate beneath the grate and the soil.
      trunk.position.y = -STREET_PLANTING.rootDepth
      holder.add(trunk)
      if (row.kapok) kapokSites.push({ x: row.x, y, z: row.z })
      if (row.shrub) {
        const template = (await loadTemplate(STREET_PLANTING.shrub, visualSample)).scene
        for (const side of [-1, 1]) {
          const bush = template.clone(true)
          bush.position.set(side * .87, .009, row.pit.offset)
          bush.rotation.y = side < 0 ? Math.PI : .08
          bush.traverse(mesh => {
            if (mesh.isMesh) { mesh.castShadow = false; mesh.receiveShadow = true }
          })
          holder.add(bush)
        }
      }
      trunk.traverse(mesh => {
        if (!mesh.isMesh) return
        mesh.receiveShadow = true
        const source = mesh.material
        if (source.alphaTest > 0 || /M_LeafKapok|M_FlowerKapok|Clipped evergreen/.test(source.name)) {
          if (!matteFoliage.has(source)) {
            const matte = source.clone()
            matte.roughness = .97
            matte.envMapIntensity = .5
            matte.onBeforeCompile = shader => {
              shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `
                #include <lights_fragment_end>
                reflectedLight.directSpecular *= 0.12;
                reflectedLight.indirectSpecular *= 0.24;
              `)
            }
            matteFoliage.set(source, matte)
          }
          mesh.material = matteFoliage.get(source)
        }
        // Alpha-tested foliage still casts the shape of each leaf.
        mesh.castShadow = !/M_FlowerKapok/.test(source.name)
      })
      group.add(holder)
      holder.updateMatrixWorld(true)
      plantingObstacles.push({
        inverse: holder.matrixWorld.clone().invert(), pit: row.pit, radius: row.trunkRadius, clearance: STREET_PLANTING.clearHeight,
      })
      placed.push({ ...row, groundY: y })
      continue
    }
    if (row.entrance) {
      const holder = entranceHolder(row, entryMaterials, engine.ground)
      group.add(holder)
      holder.updateMatrixWorld(true)
      placed.push(row)
      continue
    }
    const gltf = await loadTemplate(row.file, visualSample)
    const root = gltf.scene.clone(true)
    if (TREES.includes(row.file)) root.scale.setScalar(row.scale ?? 0.15)
    if (row.file.includes('Planter')) root.scale.setScalar(0.7)
    const box = row.synthetic && (row.structure || row.suspended) ? new Box3().setFromObject(root) : seat(root)
    if (row.suspended) root.position.y -= box.min.y
    if (!row.synthetic) {
      if (uppers.has(row.file)) root.position.y += seatedY.get(row.station) ?? 3.97
      else seatedY.set(row.station, box.max.y)
    }
    const wheels = []
    const lamps = new Map()
    root.traverse(o => {
      if (!o.isMesh) return
      // The authored sugar-water pot sits on the shop plinth. In the full
      // street its exterior position seats directly on the apron.
      if (row.structure === 'ground' && o.name.startsWith('SM_Shop_Dessert_Plant_')) o.position.y -= .14
      o.material = reuseMaterial(o.material)
      const decal = row.file.includes('Decal')
      o.castShadow = !decal && !row.suspended && !o.material.transparent
      o.receiveShadow = !row.suspended
      if (decal && (visualSample || row.file === 'SM_Decal_WetPatch_01.glb')) {
        const original = o.material
        if (!wetMaterials.has(original)) {
          wetMaterials.set(original, wetStreetMaterial(original, row.file.includes('WetPatch')))
        }
        o.material = wetMaterials.get(original)
      }
      if (visualSample && row.file !== 'SM_Veh_Taxi.glb') {
        const pane = row.structure === 'ground' && o.material.name === 'M_GZ_Glass'
        const parked = row.file.startsWith('SM_Veh_')
        const strength = pane ? .31 : glowStrength(o.material)
        if (strength) {
          if (!emitterMaterials.has(o.material)) {
            const material = o.material.clone()
            if (pane) material.emissive.set('#d48c47')
            material.emissiveIntensity = parked || pane ? 0 : /Sign|Blade/i.test(material.name) ? .24 : .05
            emitterMaterials.set(o.material, { material, strength: parked ? 0 : strength, daytime: material.emissiveIntensity })
          }
          o.material = emitterMaterials.get(o.material).material
        }
      }
      // The transparent lenses are not the emitters: the GLB's projector and
      // internal light meshes carry emissive strengths up to 20 even at noon.
      if (row.file === 'SM_Veh_Taxi.glb' && (o.material.emissive?.getHex() || /taxi_roof_lamp/.test(o.name))) {
        if (!lamps.has(o.material)) {
          const lamp = o.material.clone()
          if (!lamp.emissive.getHex()) lamp.emissive.set('#ffd2a8')
          lamps.set(o.material, lamp)
        }
        o.material = lamps.get(o.material)
      }
    })
    for (const name of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']) {
      const node = root.getObjectByName(name)
      if (node) {
        root.updateMatrixWorld(true)
        const axis = new Vector3(1, 0, 0).transformDirection(root.matrixWorld)
          .applyQuaternion(node.getWorldQuaternion(new Quaternion()).invert())
        wheels.push({ node, axis })
      }
    }
    const holder = new Group()
    holder.add(root)
    const onRoad = row.file.includes('Curb') || row.file === 'SM_Veh_Taxi.glb' || row.extra === 'parkedCar'
    const onTop = row.file.includes('Tactile') || row.file.includes('Decal') || SHOPS.includes(row.file) || uppers.has(row.file) || TREES.includes(row.file) || row.file.includes('Furn')
    const y = row.synthetic && !onRoad
      ? pavingY(row.x, row.z) + (row.elevation ?? (row.extra === 'wet' ? .006 : 0))
      : engine.ground.heightAt(row.x, row.z) + roadLift + (onRoad ? 0 : 0.02 + (onTop ? 0.15 : 0))
    holder.position.set(row.x, y, row.z)
    holder.rotation.y = (row.aim === 'faceRoad' ? yawFaceRoad(row.lx, row.lz) : yawAlong(row.tx, row.tz)) + (row.turn ?? 0)
    if (row.file.includes('Paving')) {
      // Bake the selected GLB's vertices onto the link; shared edges meet even through the bend.
      root.updateMatrixWorld(true)
      // The pitch this module is placed at over its own 4 m of geometry. It is 1 for a tile laid at its own length and
      // 0.91525 for the sample's 10 tiles over 36.61 m; either way neighbouring modules share an edge exactly.
      const stretch = row.stretch ?? 1
      root.traverse(o => {
        if (!o.isMesh) return
        const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld)
        const attr = geometry.getAttribute('position')
        for (let i = 0; i < attr.count; i++) {
          const tactile = row.file.includes('Tactile')
          const along = tactile ? attr.getZ(i) : attr.getX(i)
          const across = tactile ? -attr.getX(i) : attr.getZ(i)
          // A run's first and last modules must not fight over the shared station with the module next to them, or
          // the two tiles z-fight where they meet. Half a millimetre apart is enough and cannot be seen.
          const station = row.station + along * stretch
          const p = pose(pts, station, row.lateral - across)
          // Lower the last 1.6 m of paving to the terrain at each handoff.
          const taper = Math.max(0, Math.min(1, station / 1.6, (length - station) / 1.6))
          const lift = y - engine.ground.heightAt(row.x, row.z) + attr.getY(i)
          attr.setXYZ(i, p.x, engine.ground.heightAt(p.x, p.z) + lift * taper, p.z)
        }
        geometry.computeVertexNormals(); geometry.computeBoundingSphere()
        o.geometry = geometry
        o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1)
      })
      root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); root.scale.set(1, 1, 1)
      holder.position.set(0, 0, 0); holder.rotation.set(0, 0, 0)
    }
    if (row.file === 'SM_Veh_Taxi.glb' || row.extra === 'parkedCar') holder.rotation.y = Math.atan2(row.tx, row.tz)
    group.add(holder)
    holder.updateMatrixWorld(true)
    if (row.file.includes('Sidewalk')) root.traverse(o => {
      if (o.isMesh) surfaces.push(new RoadSurface(o.geometry.clone().applyMatrix4(o.matrixWorld), 4))
    })
    if (row.structure || SHOPS.includes(row.file) || uppers.has(row.file)) {
      // Keep the box in the frontage's axes. A world AABB on this diagonal street
      // reaches into the clear walking band and retracts the camera inside the body.
      const inverse = holder.matrixWorld.clone().invert()
      const bounds = new Box3()
      root.traverse(o => {
        if (!o.isMesh) return
        o.geometry.computeBoundingBox()
        bounds.union(o.geometry.boundingBox.clone().applyMatrix4(inverse.clone().multiply(o.matrixWorld)))
      })
      shopBoxes.push({ bounds: bounds.expandByScalar(row.synthetic ? .07 : .25), inverse })
    }
    if (row.file === 'SM_Veh_Taxi.glb') {
      // Bake in each pivot's local coordinates, keeping the four independent spins.
      for (const { node } of wheels) {
        holder.attach(node)
        mergeStaticHolders(node, new Set())
      }
      mergeStaticHolders(holder, new Set(wheels.map(w => w.node)))
      drive = { holder, wheels, lamps: [...lamps.values()], station: row.station, dir: 1 }
    }
    placed.push({
      file: row.file,
      station: row.station,
      lateral: row.lateral,
      x: row.x,
      z: row.z,
      groundY: y,
      buildingAt: engine.ground.buildingAt(row.x, row.z),
      ...(row.buildingRef && { buildingRef: row.buildingRef, visualDoor: row.visualDoor }),
      ...(row.synthetic && { synthetic: true, structure: row.structure, pitch: row.pitch, extra: row.extra }),
    })
  }
  if (commerce) {
    group.add(commerceApron(at, pavingY), storefrontSpill(rows, at, pavingY))
  }
  const staticDraws = mergeStaticHolders(group, new Set(drive ? [drive.holder] : []))
  if (pits.size) installTreePits(group, pits)
  const petals = kapokSites.length && flowerFall((await loadTemplate(petalFile, visualSample)).scene, kapokSites)
  if (petals) group.add(petals.mesh)
  group.add(bayMesh, bayPaint)
  const clearedTrees = planTreesOnWalk(layers?.trees, pts, engine.ground, patches, commerce)
  const clearedFurniture = planFurnitureOnWalk(layers?.street, pts, patches, commerce)
  // The prototype's clear band ends with its last tile.
  const ground = engine.ground
  const previousStreet = ground.sampleStreet
  const sampleStreet = {
    // City pedestrians follow the underlying walk network, which crosses the sample's parking bays.
    hidesPedestrian (x, z) {
      if (!commerce || !nearWalk(pts, x, z)) return false
      const { station, lateral } = project(pts, x, z)
      return station >= 55 && station <= 195 && lateral >= 6.6 && lateral <= 18.5
    },
    project (x, z) {
      const { station, lateral } = project(pts, x, z)
      return { station, lateral }
    },
    pose: (station, lateral = SAMPLE.sidewalkM) => pose(pts, station, lateral),
    contains (x, z) {
      const p = project(pts, x, z)
      const wider = commerce && inCommerce(p.station)
      return p.station >= 0 && p.station <= length && p.lateral >= SAMPLE.sidewalkM - .8 &&
        p.lateral <= (wider ? COMMERCE.clearOuter + .08 : SAMPLE.sidewalkM + .8)
    },
    step (x, z, tx, tz) {
      if (!this.contains(x, z)) return null
      const p = project(pts, tx, tz)
      if (p.station < 0 || p.station > length) return null
      const wider = commerce && inCommerce(p.station)
      const taper = wider ? Math.min(1, (p.station - COMMERCE.start) / 2, (COMMERCE.end - p.station) / 2) : 0
      const inner = SAMPLE.sidewalkM - .5 + (COMMERCE.clearInner - (SAMPLE.sidewalkM - .5)) * taper
      const outer = SAMPLE.sidewalkM + .5 + (COMMERCE.clearOuter - (SAMPLE.sidewalkM + .5)) * taper
      const lateral = Math.max(inner, Math.min(outer, p.lateral))
      // The projection uses the sampled walking curve. Correct only the lateral offset in
      // that same segment; recomputing an exact pose here can erase small forward steps at bends.
      const shift = lateral - p.lateral
      return { ...pose(pts, p.station, lateral), x: tx + p.lx * shift, z: tz + p.lz * shift }
    },
    floorAt,
    cameraClear (x, y, z) {
      const point = new Vector3(x, y, z)
      if (shopBoxes.some(b => b.bounds.containsPoint(point.clone().applyMatrix4(b.inverse)))) return false
      return !plantingObstacles.some(({ inverse, pit, radius, clearance }) => {
        const p = point.clone().applyMatrix4(inverse)
        if (p.y > clearance + 0.02 || p.y < -0.02) return false
        if (Math.hypot(p.x, p.z) <= radius + 0.06) return true
        return p.y <= pit.rise && Math.abs(p.x) <= pit.length / 2 && Math.abs(p.z - pit.offset) <= pit.width / 2
      })
    },
  }
  const applied = []
  let releaseReflection
  let installed = false
  const undo = () => {
    installed = false
    group.removeFromParent()
    releaseReflection?.()
    if (ground.sampleStreet === sampleStreet) {
      if (previousStreet === undefined) delete ground.sampleStreet
      else ground.sampleStreet = previousStreet
    }
    for (const patch of applied.reverse()) patch.undo()
    applied.length = 0
  }
  try {
    if (!preview) for (const patch of patches) {
      applied.push(patch)
      patch.apply()
    }
    if (!preview) ground.sampleStreet = sampleStreet
    else group.visible = false
    engine.scene.add(group)
    releaseReflection = layers?.water?.excludeFromReflection?.(group)
    installed = true
  } catch (err) {
    undo()
    throw err
  }
  return {
    get enabled () { return installed },
    designApproved: false,
    dispose () {
      if (!installed) return
      undo()
      if (preview) previewLoads.delete(engine)
      else streetLoads.delete(engine)
    },
    group,
    walkSurface: sampleStreet,
    pose: at,
    activatePreview (other) {
      if (!preview) return () => {}
      const surface = ground.sampleStreet
      const resume = other?.suspend()
      const release = () => {
        group.visible = false
        if (surface === undefined) delete ground.sampleStreet
        else ground.sampleStreet = surface
        for (const patch of applied.reverse()) patch.undo()
        applied.length = 0
        resume?.()
      }
      try {
        for (const patch of patches) {
          applied.push(patch)
          patch.apply()
        }
        group.visible = true
        ground.sampleStreet = sampleStreet
      } catch (error) {
        release()
        throw error
      }
      return release
    },
    suspend () {
      const visible = group.visible
      group.visible = false
      for (let i = applied.length - 1; i >= 0; i--) applied[i].undo()
      return () => {
        for (const patch of applied) patch.apply()
        group.visible = visible
      }
    },
    withOriginal (draw) {
      const visible = group.visible
      group.visible = false
      for (let i = applied.length - 1; i >= 0; i--) applied[i].undo()
      try { return draw() } finally {
        for (const patch of applied) patch.apply()
        group.visible = visible
      }
    },
    withPreview (draw) {
      const visible = group.visible
      group.visible = true
      const temporary = preview && !applied.length
      if (temporary) for (const patch of patches) patch.apply()
      try { return draw() } finally {
        if (temporary) for (let i = patches.length - 1; i >= 0; i--) patches[i].undo()
        group.visible = visible
      }
    },
    placed,
    omitted: OMITTED,
    link: linkIndex,
    polylineM: polyLength(pts),
    clearedTrees,
    clearedFurniture,
    staticDraws,
    roadLift,
    taxi: drive,
    commercial: commerce ? { ...COMMERCE, provenance: 'synthetic', flowerFall: !!petals } : null,
    update (frame) {
      if (!installed) return
      const dt = frame?.dt || 0
      const night = streetNight(shared.uNight.value)
      petals && petals.update(dt)
      for (const { material, strength, daytime } of emitterMaterials.values()) {
        material.emissiveIntensity = daytime + night * strength
      }
      if (!drive) return
      const speed = 2.5
      const previousStation = drive.station
      drive.station += drive.dir * speed * dt
      if (drive.station > 88) { drive.station = 88; drive.dir = -1 }
      if (drive.station < 62) { drive.station = 62; drive.dir = 1 }
      const p = pose(pts, drive.station, SAMPLE.taxiM)
      drive.holder.position.set(p.x, engine.ground.heightAt(p.x, p.z) + roadLift, p.z)
      drive.holder.rotation.y = Math.atan2(p.tx, p.tz)
      const spin = (drive.station - previousStation) / 0.334
      for (const w of drive.wheels) w.node.rotateOnAxis(w.axis, spin)
      for (const m of drive.lamps) m.emissiveIntensity = 2.5 * night
    },
  }
}
