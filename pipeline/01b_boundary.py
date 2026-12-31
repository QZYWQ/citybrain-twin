"""Step 1b: the crop (ADR-0013). What this twin shows, and where it stops.

Tianhe and Haizhu district boundaries from OSM (public, ODbL), inside the Scene Frame's detailed rectangle, plus the Pearl
River across that rectangle so the water isn't cut along the middle of its channel. Corners are rounded.

Output: data-work/crop.json (WKT in the Scene Frame), data/features/boundary.json (for the app), data/ground/crop_sdf.png
"""
import numpy as np
import osmium
import rasterio.features
import shapely
from PIL import Image
from rasterio.transform import Affine
from scipy import ndimage as ndi
from shapely import wkb, wkt
from shapely.geometry import LineString, box
from shapely.ops import unary_union

from common import DISTRICT, OUT, RAW, WORK, read_json, to_scene, write_json

NAMES = ("天河区", "海珠区")
ROUND = 70.0                # corner radius, metres
SDF_HALF = 3800.0           # the distance field covers this half-size
SDF_SIZE = 1024
SDF_RANGE = 128.0           # metres either side of the edge that one byte covers


def district_polygons():
    factory = osmium.geom.WKBFactory()
    found = {}

    class Handler(osmium.SimpleHandler):
        def area(self, a):
            if a.from_way() or a.tags.get("boundary") != "administrative" or a.tags.get("admin_level") != "6":
                return
            name = a.tags.get("name")
            if name in NAMES:
                found[name] = (a.orig_id(), wkb.loads(factory.create_multipolygon(a), hex=True))

    Handler().apply_file(str(RAW / "osm" / "guangdong.osm.pbf"), locations=True, idx="flex_mem")
    missing = set(NAMES) - set(found)
    if missing:
        raise SystemExit(f"Boundary not found in the OSM extract: {missing}")
    return found


def project(g):
    return shapely.transform(g, lambda c: np.column_stack(to_scene(c[:, 0], c[:, 1])))


def main():
    found = district_polygons()
    W, S, E, N = DISTRICT
    xa, ya = to_scene(W, S)
    xb, yb = to_scene(E, N)
    rect = box(min(xa, xb), min(ya, yb), max(xa, xb), max(ya, yb))

    water = [project(wkt.loads(x["wkt"])) for x in read_json(WORK / "osm_water.json.gz")]
    water = unary_union([g if g.is_valid else g.buffer(0) for g in water]).intersection(rect)
    # Only the main channel: lakes that happen to be large stay outside if their district does.
    river = max(water.geoms, key=lambda p: p.area) if hasattr(water, "geoms") else water
    # An island in the channel is land, and OSM draws it as an interior ring of the water polygon. Left out, it becomes a
    # hole in the union below and — because the crop keeps a single ring — a bite out of the District: Ersha Island, which
    # lies between the two channels that Guangzhou Bridge crosses, was cut out exactly where the T12 field photo shows a
    # black band (ADR-0013: the main channel is part of the District; so is what stands in it).
    islands = [shapely.Polygon(ring) for ring in river.interiors] if river.geom_type == "Polygon" else []

    admin = unary_union([project(g) for _, g in found.values()]).intersection(rect)
    crop = unary_union([admin, river] + islands).intersection(rect)
    # Closing then opening: fills slivers between the bank and the boundary, then rounds what's left.
    crop = crop.buffer(ROUND).buffer(-2 * ROUND).buffer(ROUND).intersection(rect).simplify(2.0)
    if crop.geom_type != "Polygon":
        crop = max(crop.geoms, key=lambda p: p.area)
    crop = shapely.Polygon(crop.exterior)     # no interior holes: the plate is one piece of ground
    print(f"crop: {crop.area / 1e6:.2f} km2, {len(crop.exterior.coords)} vertices, bounds {[round(v) for v in crop.bounds]}")

    write_json(WORK / "crop.json", {"wkt": crop.wkt})
    write_json(OUT / "features" / "boundary.json", {
        "ring": [[round(x, 1), round(y, 1)] for x, y in crop.exterior.coords],
        "areaKm2": round(crop.area / 1e6, 2),
        "names": list(NAMES),
        "source": "OpenStreetMap " + ", ".join(f"relation {rid}" for rid, _ in found.values()),
        "note": "Administrative boundaries for display only. Not an official map.",
        "sdf": {"half": SDF_HALF, "range": SDF_RANGE},
    })

    # Signed distance to the edge, for clipping what isn't built to the crop: 0.5 at the edge, more inside.
    px = 2 * SDF_HALF / SDF_SIZE
    tr = Affine(px, 0, -SDF_HALF, 0, -px, SDF_HALF)
    # Roads/concrete alone use this field. Keep the plate and water boundary
    # unchanged while preserving the two real bridge connections across the island.
    bridge_crop = read_json(OUT / "ground" / "bridge-crop.json")
    render_crop = unary_union([crop] + [LineString(c["xy"]).buffer(c["width"] / 2 + 7)
                                      for c in bridge_crop["corridors"]])
    inside = rasterio.features.rasterize([render_crop], out_shape=(SDF_SIZE, SDF_SIZE), transform=tr, default_value=1, dtype=np.uint8).astype(bool)
    d = (ndi.distance_transform_edt(inside) - ndi.distance_transform_edt(~inside)) * px
    img = np.clip(d / (2 * SDF_RANGE) + 0.5, 0, 1)
    (OUT / "ground").mkdir(parents=True, exist_ok=True)
    Image.fromarray((img * 255 + 0.5).astype(np.uint8), "L").save(OUT / "ground" / "crop_sdf.png", optimize=True)


if __name__ == "__main__":
    main()
