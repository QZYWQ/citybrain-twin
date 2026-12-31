// Loads the surface of the District: buildings, ground, roads, bridges, quays.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoadSurface } from '../engine/surface.js'
import { Tileset } from '../engine/Tileset.js'
import { createBuildingMaterial, makeFeatureTextures, markTowerTiers, shared } from '../materials/building.js'
import { createConcreteMaterial, createLandMaterial, createRoadMaterial } from '../materials/ground.js'
import { removeHaixinRemnants } from './haixin-deck.js'
import { axisLandmarks } from './axis-landmarks.js'

const loader = new GLTFLoader()

async function mesh (url, material, { cast = false, receive = true } = {}) {
  const g = await loader.loadAsync(url)
  const m = g.scene.children[0]
  m.removeFromParent()
  m.material = material
  m.castShadow = cast
  m.receiveShadow = receive
  m.matrixAutoUpdate = false
  m.updateMatrix()
  return m
}

export async function loadCity (engine, onProgress = () => {}) {
  const base = 'data/'
  const styleRes = await fetch(base + 'features/buildings_style.bin')
  const styleBytes = new Uint8Array(await styleRes.arrayBuffer())
  const tex = makeFeatureTextures(styleBytes)

  const buildingMat = createBuildingMaterial()
  // Each Tower's top tier is read from its tile as the tile arrives (ADR-0028).
  const buildings = new Tileset({ url: base + 'tiles/buildings/tileset.json', material: buildingMat, sse: 40, onMesh: m => markTowerTiers(m.geometry) })
  await buildings.load(p => onProgress('buildings', p))
  engine.scene.add(buildings.group)

  const [land, roads, bridges, quays] = await Promise.all([
    mesh(base + 'ground/land.glb', createLandMaterial()),
    mesh(base + 'ground/roads.glb', createRoadMaterial()),
    mesh(base + 'ground/bridges.glb', createConcreteMaterial(), { cast: true }),
    mesh(base + 'ground/quays.glb', createConcreteMaterial([0.5, 0.49, 0.45], { quay: true })),
  ])
  removeHaixinRemnants(bridges.geometry, 'bridges')
  removeHaixinRemnants(roads.geometry, 'roads')
  land.renderOrder = -10
  engine.roadSurface = new RoadSurface(roads.geometry)
  engine.bridgeSurface = new RoadSurface(bridges.geometry)
  const landmarks = axisLandmarks()
  engine.scene.add(landmarks, land, roads, bridges, quays)
  onProgress('ground', 1)

  return { landmarks, buildings, land, roads, bridges, quays, tex, buildingMat, shared }
}
