"""Step 1: cut the District out of the Guangdong OSM extract into plain GeoJSON-like layers.

Input : data-raw/osm/guangdong.osm.pbf
Output: data-work/osm_{buildings,roads,water,landuse,trees,pois}.json.gz
"""
import json

import osmium
import shapely
from shapely import wkb
from shapely.geometry import box

from common import DISTRICT, RAW, WORK, write_json

PAD = 0.012  # keep a margin so polygons and roads run past the District edge
W, S, E, N = DISTRICT
BB = (W - PAD, S - PAD, E + PAD, N + PAD)
CLIP = box(*BB)

ROAD_KEYS = {
    "highway", "name", "lanes", "oneway", "bridge", "tunnel", "layer", "width", "surface", "maxspeed", "ref",
}
BLD_KEYS = {
    "building", "building:part", "height", "min_height", "building:levels", "building:min_level",
    "roof:shape", "roof:height", "roof:levels", "roof:colour", "building:colour", "building:material",
    "name", "amenity", "shop", "office", "tourism", "historic", "man_made", "leisure", "start_date",
}

factory = osmium.geom.WKBFactory()


def in_bb(lon, lat):
    return BB[0] <= lon <= BB[2] and BB[1] <= lat <= BB[3]


class Handler(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.buildings, self.roads, self.water, self.landuse, self.trees, self.pois, self.barriers = [], [], [], [], [], [], []
        self.waterways = []

    def node(self, n):
        if not n.location.valid() or not in_bb(n.location.lon, n.location.lat):
            return
        t = dict(n.tags)
        if t.get("natural") == "tree":
            self.trees.append({"lon": n.location.lon, "lat": n.location.lat, "species": t.get("species", "")})
        elif t.get("highway") in ("traffic_signals", "crossing", "bus_stop", "street_lamp"):
            self.pois.append({"kind": t["highway"], "lon": n.location.lon, "lat": n.location.lat})
        elif "place" in t and "name" in t:
            self.pois.append({"kind": "place:" + t["place"], "name": t["name"], "lon": n.location.lon, "lat": n.location.lat})

    def way(self, w):
        t = dict(w.tags)
        if not any(k in t for k in ("highway", "railway", "waterway", "natural", "barrier")):
            return
        try:
            coords = [(n.lon, n.lat) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if not any(in_bb(*c) for c in coords) or len(coords) < 2:
            return
        if "highway" in t:
            self.roads.append({
                "id": w.id,
                "nodes": [n.ref for n in w.nodes],
                "coords": coords,
                "tags": {k: v for k, v in t.items() if k in ROAD_KEYS},
            })
        elif "railway" in t and t["railway"] in ("rail", "subway", "light_rail"):
            self.roads.append({
                "id": w.id,
                "nodes": [n.ref for n in w.nodes],
                "coords": coords,
                "tags": {"highway": "_rail", "tunnel": t.get("tunnel", ""), "bridge": t.get("bridge", ""), "layer": t.get("layer", "")},
            })
        elif "waterway" in t:
            self.waterways.append({"coords": coords, "kind": t["waterway"], "name": t.get("name", "")})
        elif t.get("natural") == "tree_row":
            self.landuse.append({"kind": "tree_row", "coords": coords})

    def area(self, a):
        t = dict(a.tags)
        is_b = "building" in t or "building:part" in t
        is_w = t.get("natural") == "water" or t.get("landuse") in ("reservoir", "basin") or t.get("waterway") in ("riverbank", "dock")
        lu_key = None
        for k in ("landuse", "leisure", "natural", "amenity", "aeroway", "man_made"):
            if k in t:
                lu_key = k
                break
        if not (is_b or is_w or lu_key):
            return
        try:
            g = wkb.loads(factory.create_multipolygon(a), hex=True)
        except Exception:
            return
        x0, y0, x1, y1 = g.bounds
        if x1 < BB[0] or x0 > BB[2] or y1 < BB[1] or y0 > BB[3]:
            return
        if not g.is_valid:
            g = shapely.make_valid(g)
        if is_b:
            self.buildings.append({
                "osm": f"{'r' if not a.from_way() else 'w'}{a.orig_id()}",
                "tags": {k: v for k, v in t.items() if k in BLD_KEYS},
                "wkt": g.wkt,
            })
        if is_w:
            self.water.append({"name": t.get("name", ""), "wkt": g.intersection(CLIP).wkt})
        elif lu_key and not is_b:
            kind = t[lu_key]
            self.landuse.append({"key": lu_key, "kind": kind, "name": t.get("name", ""), "sport": t.get("sport", ""), "wkt": g.intersection(CLIP).wkt})


def main():
    WORK.mkdir(exist_ok=True)
    h = Handler()
    h.apply_file(str(RAW / "osm" / "guangdong.osm.pbf"), locations=True, idx="flex_mem")
    for name, rows in (
        ("buildings", h.buildings), ("roads", h.roads), ("water", h.water), ("landuse", h.landuse),
        ("trees", h.trees), ("pois", h.pois), ("waterways", h.waterways),
    ):
        write_json(WORK / f"osm_{name}.json.gz", rows, gz=True)
        print(f"{name:10s} {len(rows)}")


if __name__ == "__main__":
    main()
