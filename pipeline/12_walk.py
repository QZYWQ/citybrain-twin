"""Step 12: what the Ground query needs at runtime (ADR-0017), in one small binary.

  ground/walk.json   layout: grid origin, cell size and counts, and where each section starts
  ground/river.json  the Pearl River's main channel: centre and half-width every 50 m, scene [x, z, half] (for boats)
  ground/walk.bin    little-endian, sections in this order:
    Uint16  height[nx * ny]     ground height in centimetres, from the same ground model every layer uses
    Uint8   walk[nx * ny]       1 where a person can stand: land inside the crop, not water
    (pad to 4 bytes)
    Uint32  start[n + 1]        where each Footprint's vertices begin in xy
    Float32 gh[n * 2]           ground and roof height of each Footprint (m)
    Int32   id[n]               building id (-1 for the Hero Model)
    Float32 xy[v * 2]           Footprint vertices in map coordinates (east, north), ring not closed

Grid node (i, j) is at map (x0 + i * cell, y0 + j * cell). Heights are bilinear between nodes.
"""
import json
import math

import numpy as np
import rasterio.features
import shapely
from rasterio.transform import Affine
from shapely import wkt
from shapely.geometry import LineString
from shapely.ops import unary_union

from common import OUT, WORK, load_crop, read_json, to_scene
from groundmodel import GroundModel

CELL = 8.0
HERO_SIDES = 16


def project_geom(g):
    return shapely.transform(g, lambda c: np.column_stack(to_scene(c[:, 0], c[:, 1])))


def river_line(crop):
    """Centre and half-width of the main channel, cut across every 50 m of easting, lightly smoothed."""
    river = shapely.from_wkt(read_json(WORK / "water_river.wkt.json")["wkt"])
    x0, _, x1, _ = river.bounds
    rows = []
    for x in np.arange(math.ceil(x0 / 50) * 50 + 50, x1 - 50, 50.0):
        cut = LineString([(x, -5000), (x, 5000)]).intersection(river)
        parts = [g for g in getattr(cut, "geoms", [cut]) if not g.is_empty and g.length > 0]
        if not parts:
            continue
        seg = max(parts, key=lambda g: g.length)
        ys = [c[1] for c in seg.coords]
        rows.append([float(x), (min(ys) + max(ys)) / 2, (max(ys) - min(ys)) / 2])
    a = np.array(rows)
    k = np.ones(5) / 5
    for c in (1, 2):
        a[2:-2, c] = np.convolve(a[:, c], k, mode="valid")
    return [[round(x, 1), round(-y, 1), round(h, 1)] for x, y, h in a]


def main():
    crop = load_crop()
    x_min, y_min, x_max, y_max = crop.bounds
    x0 = math.floor(x_min / CELL) * CELL - CELL
    y0 = math.floor(y_min / CELL) * CELL - CELL
    nx = int(math.ceil((x_max - x0) / CELL)) + 2
    ny = int(math.ceil((y_max - y0) / CELL)) + 2

    gm = GroundModel()
    xs = x0 + np.arange(nx) * CELL
    ys = y0 + np.arange(ny) * CELL
    gx, gy = np.meshgrid(xs, ys)
    h = gm.h(gx.ravel(), gy.ravel()).reshape(ny, nx)
    height = np.clip(np.round(h * 100), 0, 65534).astype("<u2")

    # Walkable: inside the crop and not in water. Rasterised at node positions (a cell centred on each node).
    water = unary_union([project_geom(wkt.loads(r["wkt"])) for r in read_json(WORK / "osm_water.json.gz")]).buffer(0)
    land = crop.difference(water)
    tr = Affine(CELL, 0, x0 - CELL / 2, 0, CELL, y0 - CELL / 2)       # row j grows north, as the grid does
    walk = rasterio.features.rasterize([(land, 1)], out_shape=(ny, nx), transform=tr, fill=0, all_touched=False).astype("u1")

    buildings = json.loads((OUT / "features" / "buildings.json").read_text())
    rings, gh, ids = [], [], []
    for b in buildings:
        r = b["ring"][:-1] if b["ring"][0] == b["ring"][-1] else b["ring"]
        if len(r) < 3:
            continue
        rings.append(r)
        gh.append((b["g"], b["g"] + b["h"]))
        ids.append(b["id"])
    # The Hero Model replaces a generated building, so it isn't in the table. A circle as wide as its base keeps
    # anything that flies or walks near it at a safe distance; the tower narrows above, so this is conservative.
    hero = json.loads((OUT / "ground" / "hero.json").read_text())
    hx, hz = hero["x"], hero["z"]
    rings.append([[hx + 40 * math.cos(a), -hz + 40 * math.sin(a)] for a in np.linspace(0, 2 * math.pi, HERO_SIDES, endpoint=False)])
    gh.append((hero["ground"], hero["ground"] + hero["height"]))
    ids.append(-1)

    start = np.zeros(len(rings) + 1, "<u4")
    start[1:] = np.cumsum([len(r) for r in rings])
    xy = np.array([p for r in rings for p in r], "<f4").ravel()

    out = OUT / "ground"
    parts = [height.tobytes(), walk.tobytes()]
    pad = (-sum(len(p) for p in parts)) % 4
    parts.append(b"\0" * pad)
    offsets = {}
    at = sum(len(p) for p in parts)
    for name, arr in (("start", start), ("gh", np.array(gh, "<f4").ravel()), ("id", np.array(ids, "<i4")), ("xy", xy)):
        offsets[name] = at
        parts.append(arr.tobytes())
        at += arr.nbytes
    (out / "walk.bin").write_bytes(b"".join(parts))
    meta = {"cell": CELL, "nx": nx, "ny": ny, "x0": x0, "y0": y0, "heightScale": 0.01, "count": len(rings),
            "verts": int(start[-1]), "offsets": offsets, "maxRoof": float(max(t for _, t in gh)),
            "note": "Ground height from the shared ground model; walkable = crop minus water (OSM)."}
    (out / "walk.json").write_text(json.dumps(meta))
    # Footprint ids are list positions, and growing the crop renumbers them. Name the buildings that anything asks for by
    # name: the OSM ref from features/buildings.json against the id the Ground uses (T12).
    refs = {}
    for b in buildings:
        if b.get("ref") and b["ref"] not in refs:
            refs[b["ref"]] = b["id"]
    (out / "refs.json").write_text(json.dumps({"refs": refs, "note": "OSM building ref -> footprint id in walk.bin."}))
    line = river_line(crop)
    (out / "river.json").write_text(json.dumps({"line": line, "waterLevel": 0.6, "note": "Main channel of the Pearl River from OSM water, centre and half-width; scene x, z, half (m)."}))
    print(f"walk grid {nx} x {ny} at {CELL} m, walkable {walk.mean():.1%}, footprints {len(rings)}, {at / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
