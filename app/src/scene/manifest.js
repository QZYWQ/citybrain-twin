import { ParkFlora } from '../layers/park-flora.js'
// Every layer of the scene, in load and update order. See assembly.js for what an entry is.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { loadCity } from '../layers/city.js'
import { HeightLimit } from '../layers/height-limit.js'
import { Viewshed } from '../layers/viewshed.js'
import { loadPlate } from '../layers/plate.js'
import { loadCrop } from '../materials/crop.js'
import { Trees } from '../layers/trees.js'
import { Traffic } from '../layers/traffic.js'
import { Street } from '../layers/street.js'
import { Underground } from '../layers/underground.js'
import { Water } from '../layers/water.js'
import { NightSky } from '../layers/nightsky.js'
import { Weather } from '../engine/Weather.js'
import { RouteLine } from '../layers/route-line.js'
import { createHeroMaterial } from '../materials/hero.js'
import { Ground } from '../engine/ground.js'
import { setBuildingRefs } from '../roam/building-refs.js'
import { TourCraft } from '../layers/craft.js'
import { Signs } from '../layers/signs.js'
import { Boats } from '../layers/boats.js'
import { InteriorsLayer } from '../layers/interiors.js'
import { Protagonist } from '../layers/protagonist.js'
import { Sensors } from '../layers/sensors.js'
import { StreetCameras } from '../layers/street-cameras.js'

export const LAYERS = [
  {
    id: 'boundary',
    label: '正在载入行政边界',
    weight: 1,
    load: () => loadCrop(),
  },
  {
    // Ground height, walls and clearance for Walk Mode and the near plane (ADR-0017, ADR-0018). Not drawn.
    // Its footprint ids are list positions, so the buildings the scene means by name are resolved here, once (T12).
    id: 'ground',
    label: '正在载入地面高程',
    weight: 2,
    load: async ({ engine }) => {
      engine.ground = await Ground.load()
      setBuildingRefs(await (await fetch('data/ground/refs.json')).json().then(j => j.refs))
      return engine.ground
    },
  },
  {
    id: 'city',
    label: '正在载入建筑与地面',
    weight: 40,
    load: ({ engine }, report) => loadCity(engine, (k, p) => report(k === 'buildings' ? p * 0.8 : 1)),
    // Switched off (the Scene Base Theme), buildings neither draw nor stream tiles.
    update: (city, f) => {
      city.landmarks.visible = city.buildings.group.visible
      if (city.buildings.group.visible) city.buildings.update(f.camera, f.viewportH)
    },
    // Quay walls are reflected: their dark wet foot doubled in the water is what draws the bank's edge from afar.
    unreflected: city => [city.roads],
  },
  {
    // Height-Limit Analysis (slice 4, ADR-0033): the red above the typed height and the control plane. Nothing is drawn
    // until the tool has a result, so it costs a group and one branch a frame while closed.
    id: 'heightLimit',
    label: '正在准备控高分析',
    weight: 0,
    load: ({ engine, layers }) => new HeightLimit(engine, layers.city),
    update: hl => hl.update(),
    unreflected: hl => [hl.group],
  },
  {
    id: 'plate',
    label: '正在载入底板',
    weight: 2,
    load: ({ engine }) => loadPlate(engine),
    unreflected: plate => [plate.side],
  },
  {
    id: 'water',
    label: '正在载入河流',
    weight: 5,
    load: async ({ engine }) => {
      const water = await new Water(engine, { level: 0.6 }).load('data/ground/water.glb')
      water.setSize(innerWidth * engine.pixelRatio, innerHeight * engine.pixelRatio)
      engine.onResize = (w, h) => water.setSize(w, h)
      engine.preRender.push(() => water.render(engine.renderer, engine.scene, engine.camera))
      return water
    },
    update: water => water.update(),
  },
  {
    id: 'trees',
    label: '正在载入植被',
    weight: 8,
    load: ({ engine, layers }, report) => new Trees(engine).load('data/veg/trees.bin', report, engine.bridgeSurface ?? layers.city.bridges.geometry),
    update: (trees, f) => trees.group.visible && trees.update(f.eyes),
    unreflected: trees => [trees.group],
  },
  {
    id: 'parkFlora',
    label: '正在载入公园花境',
    weight: 1,
    load: ({ engine, layers }) => new ParkFlora(engine, {
      land: layers.city.land.geometry,
      bridges: engine.bridgeSurface ?? layers.city.bridges.geometry,
      water: layers.water,
      isVisible: () => layers.trees?.group.visible ?? true,
    }),
    update: (flora, f) => flora.update(f.camera),
  },
  {
    id: 'under',
    label: '正在载入地下管网',
    weight: 20,
    load: async ({ engine, layers, tween }) => {
      const under = new Underground(engine, layers.city, tween)
      const report = await (await fetch('data/features/network_report.json')).json()
      return under.load(report.pipes, report.nodes)
    },
    update: (under, f) => under.update(f.camera, f.viewportH),
    unreflected: under => [under.group],
  },
  {
    // Simulated Sensors on the Utility Network, drawn with it (CONTEXT.md). Their places come from the server's rule.
    id: 'sensors',
    label: '正在放置模拟传感点',
    weight: 1,
    optional: true,
    load: ({ engine, layers }) => new Sensors(engine, layers.under).load(),
    update: (sensors, f) => sensors.update(f.camera, f.t),
    unreflected: sensors => [sensors.group],
  },
  {
    id: 'hero',
    label: '正在载入广州塔',
    weight: 4,
    load: async ({ engine }) => {
      const mesh = (await new GLTFLoader().loadAsync('data/ground/canton_tower.glb')).scene.children[0]
      mesh.removeFromParent()
      mesh.material = createHeroMaterial()
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      engine.scene.add(mesh)
      return mesh
    },
  },
  {
    // Viewshed Analysis (slice 5, ADR-0034): the Observer's depth map and the visible/hidden pass over the main frame.
    // Nothing is drawn until the tool has an Observer, so it costs one group and one branch a frame while closed.
    id: 'viewshed',
    label: '正在准备可视域分析',
    weight: 0,
    load: ({ engine, layers }) => new Viewshed(engine, layers.city, layers.hero),
    update: v => v.update(),
    unreflected: v => [v.group],
  },
  {
    id: 'traffic',
    label: '正在载入交通',
    weight: 8,
    load: ({ engine, profile }) => new Traffic(engine, profile).load(),
    update: (traffic, f) => traffic.update(f),
    unreflected: traffic => [traffic.group],
  },
  {
    id: 'street',
    label: '正在载入街道设施',
    weight: 4,
    optional: true,
    load: ({ engine, profile }) => new Street(engine, profile).load(),
    update: (street, f) => street.group.visible && street.update(f.eyes),
    unreflected: street => [street.group],
  },
  {
    // Halls and lobbies a visitor can walk into (ADR-0023), and 中文堂's Office Floor and lift (ADR-0027). Needs the Ground,
    // loaded first.
    id: 'interiors',
    label: '正在准备室内',
    weight: 1,
    optional: true,
    load: async ({ engine, layers }) => new InteriorsLayer(engine).load(layers.traffic?.vat),
    update: (interiors, f) => interiors.update(f),
  },
  {
    // The one person a visitor walks as in Third-Person View (ADR-0030). Hidden unless someone is.
    id: 'protagonist',
    label: '正在准备主角',
    weight: 1,
    load: ({ engine, layers }) => new Protagonist(engine, layers.city.roads.geometry).load(),
    update: (protagonist, f) => {
      const actor = f.visitor.protagonist ?? protagonist
      if (actor !== protagonist && protagonist.group.visible) protagonist.update({ visitor: {} })
      actor.update(f.visitor.holdPose ? { ...f, dt: 0 } : f)
    },
    unreflected: protagonist => [protagonist.group],
  },
  {
    // Cruise boats, water buses and barges on the main channel. Simulated, like the traffic.
    id: 'boats',
    label: '正在载入江上船只',
    weight: 2,
    optional: true,
    load: ({ engine }) => new Boats(engine).load(),
    update: (boats, f) => boats.update(f.dt, f.t),
  },
  {
    // Aerial Mode's air taxi (ADR-0020). Hidden until a flight starts.
    id: 'craft',
    label: '正在准备观光飞行器',
    weight: 1,
    load: async ({ engine }) => new TourCraft(engine),
    update: (craft, f) => craft.update(f.dt, f.t),
  },
  {
    // A Guided Tour's goal ring on the ground.
    id: 'signs',
    label: '正在准备导览',
    weight: 0,
    load: async ({ engine }) => new Signs(engine),
    update: (signs, f) => signs.update(f.t, f.camera),
    unreflected: signs => [signs.group],
  },
  {
    id: 'routeLine',
    label: '正在准备漫游',
    weight: 0,
    load: async ({ engine }) => new RouteLine(engine),
    unreflected: line => [line.group],
  },
  {
    id: 'nightSky',
    label: '正在点亮夜空',
    weight: 1,
    load: async ({ engine }) => new NightSky(engine),
    update: (sky, f) => sky.update(f.camera),
  },
  {
    id: 'weather',
    label: '正在准备天气',
    weight: 1,
    load: async ({ engine }) => {
      const weather = new Weather(engine)
      engine.addWeather(weather)
      return weather
    },
    update: (weather, f) => weather.update(f.dt, f.t),
  },
  ...(typeof location !== 'undefined' && new URLSearchParams(location.search).get('nextStreet') === '1'
    ? [{
        id: 'nextStreet',
        label: '正在放入猎德样块',
        weight: 2,
        optional: true,
        load: async ({ engine, layers }) => {
          const { loadNextStreetPrototype } = await import('../layers/next-street-prototype.js')
          return loadNextStreetPrototype(engine, layers)
        },
        update: (layer, frame) => layer.update(frame),
      }]
    : []),
  {
    // Street Cameras on two streets (ADR-0032): their poles, and the picked one's picture while its street has people in it.
    // Last, after everything that moves, so the picture is of this frame.
    id: 'streetCameras',
    label: '正在放置街面监控点',
    weight: 1,
    optional: true,
    load: async ({ engine }) => new StreetCameras(engine).load(engine.ground),
    update: (cams, f) => cams.update(f),
    unreflected: cams => [cams.group],
  },
]
