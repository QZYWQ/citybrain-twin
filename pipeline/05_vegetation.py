"""Step 5: plant trees where the data says trees are.

Sources: ESA WorldCover tree class (10 m), OSM forests/parks/tree rows/single trees, and street trees
along real roads. Trees are rejected on buildings, carriageways and water.

Output: data/veg/trees.bin  Float32 [x, y, z, height, crownRadius, seed] per tree (Scene Frame, Y-up)
"""
import numpy as np
import rasterio
import shapely
from scipy.ndimage import binary_erosion
from scipy.spatial import cKDTree
from shapely import STRtree, wkt

from common import DISTRICT, OUT, RAW, WORK, load_crop, read_json, to_scene, write_json
from road_profile import bridge_points, bridge_profile
from groundmodel import GroundModel

W, S, E, N = DISTRICT
RNG = np.random.default_rng(424242)
XA, YA = to_scene(W, S)
XB, YB = to_scene(E, N)
BOUND = (min(XA, XB) - 120, min(YA, YB) - 120, max(XA, XB) + 120, max(YA, YB) + 120)


def project_geom(g):
    return shapely.transform(g, lambda c: np.column_stack(to_scene(c[:, 0], c[:, 1])))


def worldcover_points():
    """Sample inside the tree class with jitter. 10 m pixels give roughly one tree per 9-11 m."""
    with rasterio.open(RAW / "worldcover" / "wc.tif") as src:
        arr = src.read(1)
        tr = src.transform
    mask = arr == 10
    rows, cols = np.nonzero(mask)
    lon, lat = rasterio.transform.xy(tr, rows, cols)
    x, y = to_scene(np.array(lon), np.array(lat))
    keep = (x > BOUND[0]) & (x < BOUND[2]) & (y > BOUND[1]) & (y < BOUND[3])
    x, y = x[keep], y[keep]
    # A pixel centre plus jitter; thin a little so canopies overlap without being a solid wall.
    jitter = RNG.uniform(-4.8, 4.8, (x.size, 2))
    px, py = x + jitter[:, 0], y + jitter[:, 1]
    k = RNG.random(x.size) < 0.86
    return np.column_stack([px[k], py[k]])


def polygon_points(geoms, spacing):
    out = []
    for g in geoms:
        if g.is_empty:
            continue
        x0, y0, x1, y1 = g.bounds
        n = int((x1 - x0) * (y1 - y0) / (spacing * spacing) * 1.2)
        if n < 1:
            continue
        pts = np.column_stack([RNG.uniform(x0, x1, n), RNG.uniform(y0, y1, n)])
        ok = shapely.contains_xy(g, pts[:, 0], pts[:, 1])
        out.append(pts[ok])
    return np.vstack(out) if out else np.zeros((0, 2))


def tree_hash(x, y, salt):
    """A stable uniform value in [0, 1) per position: the same tree draws the same value whatever is planted around it."""
    v = np.sin(np.asarray(x, float) * 12.9898 + np.asarray(y, float) * 78.233 + salt * 37.719) * 43758.5453123
    return v - np.floor(v)


def street_trees(sections):
    """Guangzhou's streets are heavily planted. Both kerbs of real roads, irregularly spaced.

    Each road is planted from its own stream, keyed by its OSM way, so cutting the District elsewhere never shifts the
    trees on a street that stays in it.
    """
    pts = []
    for s in sections:
        if s["cls"] > 5 or s["deck"] > 0 or s["tunnel"] or s["cls"] < 1:
            continue
        # Each road is planted from its own stream, keyed by its OSM way: roads are re-cut at the District's edge, so the
        # shared stream would re-deal every street tree in the city whenever the crop moves (T12).
        rng = np.random.default_rng(int(s["way"]))
        xy = np.array(s["xy"])
        if len(xy) < 2:
            continue
        seg = np.diff(xy, axis=0)
        ln = np.hypot(seg[:, 0], seg[:, 1])
        cum = np.r_[0, np.cumsum(ln)]
        L = cum[-1]
        if L < 25:
            continue
        spacing = {1: 11, 2: 9, 3: 9, 4: 10, 5: 12}[s["cls"]]
        for side in (-1, 1):
            d = 8 + rng.uniform(0, spacing)
            while d < L - 8:
                j = min(np.searchsorted(cum, d) - 1, len(seg) - 1)
                j = max(j, 0)
                t = (d - cum[j]) / max(ln[j], 1e-6)
                p = xy[j] + seg[j] * t
                n = np.array([-seg[j, 1], seg[j, 0]]) / max(ln[j], 1e-6)
                off = s["width"] / 2 + rng.uniform(1.1, 2.0)
                pts.append(p + n * side * off)
                d += spacing * rng.uniform(0.82, 1.22)
    return np.array(pts)


def bridge_canopy_conflicts(ground, sections, points, base, heights, radii):
    """Intersect the rendered crown envelope with the elevated vehicle space."""
    spans, profiles, widths = [], [], []
    for section in sections:
        if not section["deck"] or section["cls"] > 5 or section["tunnel"]:
            continue
        xy = bridge_points(section)
        if len(xy) < 2:
            continue
        y = bridge_profile(section, ground, xy)
        spans.extend(shapely.linestrings(np.stack([xy[:-1], xy[1:]], axis=1)))
        profiles.extend(zip(y[:-1], y[1:]))
        widths.extend([section["width"] / 2] * (len(xy) - 1))
    if not spans:
        return np.zeros(len(points), bool)
    widths = np.asarray(widths)
    heights_along = np.asarray(profiles)
    tree = STRtree(spans)
    query = shapely.points(points)
    crown_r = radii * 1.42 + 0.25
    ti, bi = tree.query(query, predicate="dwithin", distance=crown_r + widths.max())
    at = shapely.line_locate_point(np.asarray(spans)[bi], query[ti], normalized=True)
    horizontal = np.maximum(0, shapely.distance(np.asarray(spans)[bi], query[ti]) - widths[bi])
    surface = heights_along[bi, 0] + (heights_along[bi, 1] - heights_along[bi, 0]) * at
    center = base[ti] + 0.66 * heights[ti]
    vertical = np.maximum(0, np.maximum(surface - center, center - (surface + 4.5)))
    hit = ((horizontal / crown_r[ti]) ** 2 + (vertical / (0.46 * heights[ti])) ** 2 < 1)
    hit &= surface > base[ti] + 2
    conflicts = np.zeros(len(points), bool)
    conflicts[ti[hit]] = True
    return conflicts


def main():
    gm = GroundModel()
    sections = read_json(WORK / "road_sections.json.gz")
    lu = read_json(WORK / "osm_landuse.json.gz")

    parks, woods, campus = [], [], []
    for x in lu:
        if "wkt" not in x:
            continue
        k = x["kind"]
        if k in ("forest", "wood"):
            woods.append(project_geom(wkt.loads(x["wkt"])))
        elif k in ("park", "garden", "recreation_ground", "village_green", "cemetery", "grave_yard"):
            parks.append(project_geom(wkt.loads(x["wkt"])))
        elif k in ("university", "college", "school"):
            campus.append(project_geom(wkt.loads(x["wkt"])))

    single = read_json(WORK / "osm_trees.json.gz")
    node_pts = np.array([to_scene(t["lon"], t["lat"]) for t in single]) if single else np.zeros((0, 2))
    row_pts = []
    for x in lu:
        if x.get("kind") == "tree_row":
            ln = shapely.LineString(x["coords"])
            ln = project_geom(ln)
            for d in np.arange(4, ln.length, 8.5):
                p = ln.interpolate(d)
                row_pts.append((p.x, p.y))
    row_pts = np.array(row_pts) if row_pts else np.zeros((0, 2))

    groups = {
        "worldcover": worldcover_points(),
        "woods": polygon_points(woods, 8),
        "parks": polygon_points(parks, 15),
        "campus": polygon_points(campus, 30),
        "street": street_trees(sections),
        "rows": row_pts,
        "nodes": node_pts,
    }
    for k, v in groups.items():
        print(f"  candidates {k:11s} {len(v)}")
    source = np.concatenate([np.full(len(v), i) for i, v in enumerate(groups.values())])
    pts = np.vstack(list(groups.values()))
    inb = (pts[:, 0] > BOUND[0]) & (pts[:, 0] < BOUND[2]) & (pts[:, 1] > BOUND[1]) & (pts[:, 1] < BOUND[3])
    pts, source = pts[inb], source[inb]

    # Reject on buildings, roads and water.
    blds = read_json(WORK / "buildings.json.gz")
    polys = [shapely.Polygon(b["rings"][0]) for b in blds]
    polys = [p if p.is_valid else p.buffer(0) for p in polys]
    tree = STRtree(polys)
    keep = np.ones(len(pts), bool)
    q = shapely.points(pts[:, 0], pts[:, 1])
    hit, _ = tree.query(q, predicate="dwithin", distance=1.8)
    keep[np.unique(hit)] = False
    print("  on buildings:", (~keep).sum())

    road_lines, road_w = [], []
    for s in sections:
        if s["cls"] <= 7 and not s["tunnel"] and s["deck"] == 0:
            road_lines.append(shapely.LineString(s["xy"]))
            road_w.append(s["width"] / 2 + 0.3)
    road_polys = shapely.buffer(np.array(road_lines), np.array(road_w), cap_style="flat")
    rtree = STRtree(road_polys)
    hit, _ = rtree.query(q, predicate="intersects")
    n0 = (~keep).sum()
    keep[np.unique(hit)] = False
    print("  on roads:", (~keep).sum() - n0)

    water_rows = read_json(WORK / "osm_water.json.gz")
    wp = [project_geom(wkt.loads(x["wkt"])) for x in water_rows]
    wp = [g.buffer(0) for g in wp if not g.is_empty]
    wtree = STRtree(wp)
    hit, _ = wtree.query(q, predicate="dwithin", distance=2.0)
    n0 = (~keep).sum()
    keep[np.unique(hit)] = False
    print("  on water:", (~keep).sum() - n0)

    pts, source = pts[keep], source[keep]

    # Thin overlaps: keep the first of any pair closer than ~3.5 m (street and node trees win).
    order = np.argsort(-source)
    pts, source = pts[order], source[order]
    kd = cKDTree(pts)
    pairs = kd.query_pairs(3.5, output_type="ndarray")
    drop = np.zeros(len(pts), bool)
    for a, b in pairs:
        if not drop[a] and not drop[b]:
            drop[max(a, b)] = True
    pts, source = pts[~drop], source[~drop]

    inside = shapely.contains_xy(load_crop(), pts[:, 0], pts[:, 1])
    pts, source = pts[inside], source[inside]

    # Where each tree stands is drawn above, before the crop is applied, so the crop has never decided it. What a tree looks
    # like is drawn here instead — from its own position, not from how many trees came before it. Before this, growing the
    # District re-drew every tree in the city, because these draws ran over a list whose length the crop had changed (T12).
    n = len(pts)
    is_street = source == list(groups).index("street")
    u1, u2, u3, u4 = (tree_hash(pts[:, 0], pts[:, 1], salt) for salt in (1, 2, 3, 4))
    h = np.where(is_street, 8 + u2 * 7, 9 + u1 * 10) * (0.86 + 0.28 * u3)     # 9-19 m, street trees 8-15 m
    r = h * (0.26 + u4 * 0.12)
    seed = u2
    z = gm.h(pts[:, 0], pts[:, 1])
    conflicts = bridge_canopy_conflicts(gm, sections, pts, z, h, r)
    keep = ~conflicts
    source = source[keep]
    arr = np.column_stack([pts[:, 0], z, -pts[:, 1], h, r, seed])[keep].astype(np.float32)
    n = len(arr)
    print("  bridge canopy conflicts:", int(conflicts.sum()))

    (OUT / "veg").mkdir(parents=True, exist_ok=True)
    (OUT / "veg" / "trees.bin").write_bytes(arr.tobytes())
    write_json(OUT / "veg" / "meta.json", {"count": int(n), "stride": 6, "sources": {k: int((source == i).sum()) for i, k in enumerate(groups)}})
    print("trees:", n, {k: int((source == i).sum()) for i, k in enumerate(groups)})


if __name__ == "__main__":
    main()
