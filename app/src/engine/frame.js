// The Scene Frame (ADR-0003): x east, y up, z south, metres, anchored at a fixed geographic origin.
import { Matrix4, Vector3 } from 'three'
import { Ellipsoid, Geodetic, radians } from '@takram/three-geospatial'

export const ORIGIN = { lon: 113.315, lat: 23.111, h: 0 }

// Maps scene coordinates to ECEF, which the atmosphere model works in.
export function worldToECEF () {
  const geo = new Geodetic(radians(ORIGIN.lon), radians(ORIGIN.lat), ORIGIN.h)
  const pos = geo.toECEF()
  const m = new Matrix4()
  const east = new Vector3()
  const north = new Vector3()
  const up = new Vector3()
  Ellipsoid.WGS84.getEastNorthUpVectors(pos, east, north, up)
  // scene x -> east, scene y -> up, scene z -> -north
  m.makeBasis(east, up, north.clone().negate())
  m.setPosition(pos)
  return m
}

// Inverse of the pipeline's transverse Mercator, good to centimetres at District scale.
const R = 6378137
const cosLat = Math.cos(ORIGIN.lat * Math.PI / 180)
export function sceneToGeo (x, z) {
  return {
    lon: ORIGIN.lon + (x / (R * cosLat)) * 180 / Math.PI,
    lat: ORIGIN.lat + (-z / R) * 180 / Math.PI,
  }
}
