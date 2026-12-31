"""Step 4: the ground as classified vector meshes (ADR-0006), plus roads, bridges, water and quays.

Outputs in data/ground/:
  land.glb   POSITION, NORMAL, _CLASS (see LAND below)
  roads.glb  POSITION, NORMAL, _ROAD (lateral m, along m, half-width m, lane count), _META (class, oneway, dStart, dEnd)
  bridges.glb  deck sides and piers
  water.glb  POSITION, _SHORE (0 at the bank -> 1 in open water)
  quays.glb  vertical river walls
Also data-work/road_sections.json.gz: the road graph the Synthetic Network and traffic are generated from.
"""
import hashlib
import math
from collections import defaultdict

import mapbox_earcut as earcut
import numpy as np
import rasterio
import rasterio.features
import shapely
from rasterio.warp import transform as warp_tr
from shapely import STRtree, wkt
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union

from common import DISTRICT, OUT, RAW, WORK, GlbBuilder, load_crop, read_json, to_scene, write_json
from groundmodel import LAND_MIN, WATER_LEVEL, GroundModel
from local_frontage import adjust_frontage
from road_profile import bridge_points, bridge_profile, deck_offsets, densify, resolve_joins, section_nodes

W, S, E, N = DISTRICT
x0_, y0_ = to_scene(W, S)
x1_, y1_ = to_scene(E, N)
SCENE_BOX = load_crop()     # what gets built (ADR-0013)

LAND = {"base": 0, "grass": 1, "plaza": 2, "sidewalk": 3, "pitch": 4, "track": 5, "forest": 6, "bare": 7, "parking": 8, "promenade": 9}

PLATE_BOTTOM = -60.0      # where the side of the plate stops; the Far Field lies at this level

ROAD_CLASS = {
    "motorway": 0, "trunk": 1, "primary": 2, "secondary": 3, "tertiary": 4, "unclassified": 5, "residential": 5,
    "living_street": 6, "service": 6, "motorway_link": 2, "trunk_link": 2, "primary_link": 3, "secondary_link": 4,
    "tertiary_link": 5, "pedestrian": 7, "footway": 8, "path": 8, "steps": 8, "cycleway": 8, "track": 8, "_rail": 9,
}
DEFAULT_LANES = {"motorway": 3, "trunk": 3, "primary": 3, "secondary": 2, "tertiary": 2, "unclassified": 2, "residential": 2,
                 "living_street": 1, "service": 1, "motorway_link": 1, "trunk_link": 1, "primary_link": 1, "secondary_link": 1, "tertiary_link": 1}
NON_CAR = {"pedestrian", "footway", "path", "steps", "cycleway", "track", "_rail", "corridor", "bridleway", "construction", "proposed", "raceway", "platform"}
FIXED_WIDTH = {"pedestrian": 4.5, "footway": 2.2, "path": 1.8, "steps": 2.2, "cycleway": 2.4, "track": 3.0, "_rail": 4.6}
SIDEWALK = {"motorway": 0, "trunk": 2.2, "primary": 3.5, "secondary": 3.2, "tertiary": 2.8, "unclassified": 2.0, "residential": 1.8}


def project_geom(g):
    return shapely.transform(g, lambda c: np.column_stack(to_scene(c[:, 0], c[:, 1])))


def polys_of(g):
    if g.is_empty:
        return []
    if g.geom_type == "Polygon":
        return [g]
    if hasattr(g, "geoms"):
        out = []
        for p in g.geoms:
            out.extend(polys_of(p))
        return out
    return []


def clean(g, tol=0.4):
    g = g.simplify(tol, preserve_topology=True)
    return g if g.is_valid else g.buffer(0)


# ------------------------------------------------------------------- roads


def lanes_of(tags):
    h = tags["highway"]
    try:
        n = int(float(str(tags.get("lanes", "")).split(";")[0]))
    except ValueError:
        n = 0
    if n <= 0:
        n = DEFAULT_LANES.get(h, 1)
        if tags.get("oneway") not in ("yes", "1", "-1") and h in ("primary", "secondary", "tertiary", "trunk"):
            n *= 2
    return max(1, min(n, 10))


def road_width(tags):
    h = tags["highway"]
    if h in FIXED_WIDTH:
        return FIXED_WIDTH[h]
    try:
        w = float(str(tags.get("width", "")).split()[0])
        if 2 < w < 60:
            return w
    except (ValueError, IndexError):
        pass
    lane_w = 3.4 if h in ("motorway", "trunk", "primary") else 3.15 if h in ("secondary", "tertiary") else 2.9
    return lanes_of(tags) * lane_w + (1.0 if lanes_of(tags) > 1 else 0.4)


def split_sections(roads):
    """Cut ways at shared car-road nodes so that each section runs junction to junction."""
    usage = defaultdict(int)
    for r in roads:
        if r["tags"]["highway"] in NON_CAR:
            continue
        for n in r["nodes"]:
            usage[n] += 1
    out = []
    for r in roads:
        nodes, coords = r["nodes"], r["coords"]
        cuts = [0]
        if r["tags"]["highway"] not in NON_CAR:
            for i in range(1, len(nodes) - 1):
                if usage[nodes[i]] > 1:
                    cuts.append(i)
        cuts.append(len(nodes) - 1)
        for a, b in zip(cuts[:-1], cuts[1:]):
            if b > a:
                out.append({"way": r["id"], "tags": r["tags"], "nodes": nodes[a: b + 1], "coords": coords[a: b + 1]})
    return out


def resolve_levels(sections, river):
    """Set nominal deck levels and resolve the shared height of each connected end."""
    for s in sections:
        t = s["tags"]
        is_b = t.get("bridge") not in (None, "", "no")
        is_t = t.get("tunnel") not in (None, "", "no")
        try:
            layer = int(float(str(t.get("layer", "1" if is_b else "0")).split(";")[0]))
        except ValueError:
            layer = 1 if is_b else 0
        lvl = 0.0
        if is_b:
            lvl = 7.0 * max(1, layer)
            line = LineString(s["xy"])
            if river is not None and line.intersects(river):
                lvl = max(lvl, 16.0)
        s["deck"], s["is_tunnel"], s["layer"] = lvl, is_t, max(1, layer) if is_b else layer
    resolve_joins(sections)


def ribbon(s, gm, r_builder, b_builder, piers):
    pts = bridge_points(s) if s["deck"] else densify(s["xy"])
    if len(pts) < 2:
        return
    seg = np.diff(pts, axis=0)
    seglen = np.hypot(seg[:, 0], seg[:, 1])
    keep = np.r_[True, seglen > 0.01]
    pts = pts[keep]
    if len(pts) < 2:
        return
    seg = np.diff(pts, axis=0)
    seglen = np.hypot(seg[:, 0], seg[:, 1])
    along = np.r_[0, np.cumsum(seglen)]
    L = along[-1]
    if L < 0.5:
        return
    nrm = np.column_stack([-seg[:, 1], seg[:, 0]]) / seglen[:, None]
    vn = np.zeros_like(pts)
    vn[0], vn[-1] = nrm[0], nrm[-1]
    if len(pts) > 2:
        mid = nrm[:-1] + nrm[1:]
        ln = np.maximum(np.hypot(mid[:, 0], mid[:, 1]), 1e-6)
        mid /= ln[:, None]
        cos_half = np.clip((mid * nrm[1:]).sum(1), 0.5, 1)         # miter, limited
        vn[1:-1] = mid / cos_half[:, None]
    hw = s["width"] / 2
    z_off = deck_offsets(s, along)
    g = gm.h(pts[:, 0], pts[:, 1])
    z = bridge_profile(s, gm, pts) if s["deck"] else g + 0.14 + (9 - s["cls"]) * 0.012

    left, right = pts + vn * hw, pts - vn * hw
    n = len(pts)
    pos = np.zeros((n * 2, 3), np.float32)
    pos[0::2] = np.column_stack([left[:, 0], z, -left[:, 1]])
    pos[1::2] = np.column_stack([right[:, 0], z, -right[:, 1]])
    nor = np.tile(np.array([0, 1, 0], np.float32), (n * 2, 1))
    road = np.zeros((n * 2, 4), np.float32)
    road[0::2, 0], road[1::2, 0] = -hw, hw
    road[:, 1] = np.repeat(along, 2)
    road[:, 2] = hw
    road[:, 3] = s["lanes"]
    meta = np.zeros((n * 2, 4), np.float32)
    meta[:, 0] = s["cls"]
    meta[:, 1] = s["direction"]
    meta[:, 2] = np.repeat(along - s["cut0"], 2)
    meta[:, 3] = np.repeat(L - along - s["cut1"], 2)
    base = np.arange(n - 1) * 2
    tris = np.column_stack([base, base + 1, base + 3, base, base + 3, base + 2])
    r_builder.add(s["cls"], pos, nor, road, meta, tris)

    if (z_off > 2.0).any():                                     # deck edge beams and piers
        side = np.zeros((n * 4, 3), np.float32)
        snor = np.zeros((n * 4, 3), np.float32)
        beam = 1.5
        side[0::4] = np.column_stack([left[:, 0], z - 0.02, -left[:, 1]])
        side[1::4] = np.column_stack([left[:, 0], z - beam, -left[:, 1]])
        side[2::4] = np.column_stack([right[:, 0], z - 0.02, -right[:, 1]])
        side[3::4] = np.column_stack([right[:, 0], z - beam, -right[:, 1]])
        nl = np.column_stack([vn[:, 0], np.zeros(n), -vn[:, 1]])
        snor[0::4], snor[1::4] = nl, nl
        snor[2::4], snor[3::4] = -nl, -nl
        i = np.arange(n - 1) * 4
        t = np.vstack([
            np.column_stack([i, i + 1, i + 5, i, i + 5, i + 4]),
            np.column_stack([i + 2, i + 6, i + 7, i + 2, i + 7, i + 3]),
            np.column_stack([i + 1, i + 3, i + 7, i + 1, i + 7, i + 5]),
        ])
        b_builder.add(side, snor, t)
        spacing = 34.0
        for d in np.arange(spacing / 2, L, spacing):
            j = min(int(np.searchsorted(along, d)), n - 1)
            if z_off[j] > 3.0:
                piers.append((pts[j, 0], pts[j, 1], float(z[j] - beam), hw, math.atan2(vn[j, 1], vn[j, 0]), float(g[j])))


class RoadMesh:
    def __init__(self):
        self.pos, self.nor, self.road, self.meta, self.idx = [], [], [], [], []
        self.n = 0

    def add(self, cls, pos, nor, road, meta, tris):
        self.pos.append(pos), self.nor.append(nor), self.road.append(road), self.meta.append(meta)
        self.idx.append(tris.ravel() + self.n)
        self.n += len(pos)


class SimpleMesh:
    def __init__(self):
        self.pos, self.nor, self.idx = [], [], []
        self.n = 0

    def add(self, pos, nor, tris):
        self.pos.append(pos), self.nor.append(nor)
        self.idx.append(np.asarray(tris, np.uint32).ravel() + self.n)
        self.n += len(pos)


def add_pier(mesh, gm, px, py, top, hw, ang, ground):
    """A single hammerhead pier: column plus crossbeam."""
    def cuboid(cx, cy, z0, z1, a, b):
        c, s = math.cos(ang), math.sin(ang)
        corners = [(-a, -b), (a, -b), (a, b), (-a, b)]
        xy = [(cx + u * c - v * s, cy + u * s + v * c) for u, v in corners]
        for i in range(4):
            p, q = xy[i], xy[(i + 1) % 4]
            pos = np.array([[p[0], z0, -p[1]], [q[0], z0, -q[1]], [q[0], z1, -q[1]], [p[0], z1, -p[1]]], np.float32)
            n = np.array([q[1] - p[1], 0, q[0] - p[0]], np.float32)
            n /= max(np.linalg.norm(n), 1e-6)
            mesh.add(pos, np.tile(n, (4, 1)), [0, 1, 2, 0, 2, 3])
    r = min(1.0 + hw * 0.08, 1.8)
    cuboid(px, py, ground - 2, top - 1.2, r * 0.9, r * 0.9)
    cuboid(px, py, top - 1.2, top - 0.1, hw * 0.85, 1.0)


# ------------------------------------------------------------------- land


def worldcover_polygons(window):
    with rasterio.open(RAW / "worldcover" / "wc.tif") as src:
        arr = src.read(1)
        tr = src.transform
    out = {}
    for name, codes in (("forest", (10,)), ("grass", (20, 30, 40)), ("bare", (60,))):
        mask = np.isin(arr, codes)
        shapes = [shapely.geometry.shape(g) for g, v in rasterio.features.shapes(mask.astype(np.uint8), mask=mask, transform=tr) if v == 1]
        if not shapes:
            continue
        merged = unary_union(shapes)
        g = project_geom(merged).intersection(window)
        out[name] = clean(g.buffer(5.5).buffer(-7.5).buffer(2.0), 1.2)
    return out


def triangulate_cells(geom, gm, cell=120.0):
    """Clip to a grid so heights follow the terrain, then earcut. Returns (positions, indices)."""
    geom = geom if geom.is_valid else geom.buffer(0)
    minx, miny, maxx, maxy = geom.bounds
    pos_all, idx_all, n = [], [], 0
    parts = polys_of(geom)
    if not parts:
        return None, None
    tree = STRtree(parts)
    xs = np.arange(math.floor(minx / cell) * cell, maxx + cell, cell)
    ys = np.arange(math.floor(miny / cell) * cell, maxy + cell, cell)
    for x in xs:
        for y in ys:
            c = box(x, y, x + cell, y + cell)
            for i in tree.query(c, predicate="intersects"):
                part = parts[i]
                piece = c if part.contains(c) else part.intersection(c)
                for p in polys_of(piece):
                    if p.area < 0.05:
                        continue
                    ext = np.array(p.exterior.coords)[:-1]
                    holes = [np.array(r.coords)[:-1] for r in p.interiors]
                    verts = np.vstack([ext] + holes) if holes else ext
                    ends = np.cumsum([len(ext)] + [len(h) for h in holes]).astype(np.uint32)
                    idx = earcut.triangulate_float64(verts, ends).astype(np.uint32)
                    if idx.size == 0:
                        continue
                    tris = idx.reshape(-1, 3)
                    a, b, c2 = verts[tris[:, 0]], verts[tris[:, 1]], verts[tris[:, 2]]
                    cr = (b[:, 0] - a[:, 0]) * (c2[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c2[:, 0] - a[:, 0])
                    tris[cr < 0] = tris[cr < 0][:, [0, 2, 1]]
                    z = gm.h(verts[:, 0], verts[:, 1])
                    pos_all.append(np.column_stack([verts[:, 0], z, -verts[:, 1]]).astype(np.float32))
                    idx_all.append(tris.ravel() + n)
                    n += len(verts)
    if not pos_all:
        return None, None
    return np.vstack(pos_all), np.concatenate(idx_all).astype(np.uint32)


def main():
    gm = GroundModel()
    out = OUT / "ground"
    out.mkdir(parents=True, exist_ok=True)

    # ---- water
    water_rows = read_json(WORK / "osm_water.json.gz")
    water_parts = []
    for x in water_rows:
        g = project_geom(wkt.loads(x["wkt"]))
        water_parts.extend(polys_of(g))
    water_all = unary_union(water_parts).intersection(SCENE_BOX)
    water_all = water_all if water_all.is_valid else water_all.buffer(0)
    pw = polys_of(water_all)
    river = unary_union([p for p in pw if p.area > 200000]) if any(p.area > 200000 for p in pw) else None
    ponds = [p for p in pw if p.area <= 200000 and p.area > 25]
    print("water: river", None if river is None else round(river.area), "ponds", len(ponds))

    # ---- road sections
    raw = read_json(WORK / "osm_roads.json.gz")
    sections = []
    for s in split_sections(raw):
        t = s["tags"]
        h = t["highway"]
        if h not in ROAD_CLASS or t.get("tunnel") not in (None, "", "no") and h == "_rail":
            continue
        s["xy"] = list(zip(*to_scene(*zip(*s["coords"]))))
        s["cls"] = ROAD_CLASS[h]
        s["width"] = road_width(t)
        s["lanes"] = lanes_of(t) if h not in NON_CAR else 0
        oneway = t.get("oneway")
        s["direction"] = -1 if oneway == "-1" else int(oneway in ("yes", "1"))
        s["oneway"] = s["direction"] != 0
        sections.append(s)
    # Apply the browser-reproduced local detour before writing roads and the traffic source.
    frontage = read_json(OUT / "traffic" / "t07-frontage.json")
    for s in sections:
        if s["way"] == frontage["way"]:
            s["xy"] = adjust_frontage(densify(s["xy"], 4.0), frontage)
    # keep what touches the scene
    sbox = SCENE_BOX.buffer(30)
    # Retain Guangzhou Bridge's island connections even where the administrative
    # plate excludes Ersha Island. The render crop includes only these road corridors.
    bridge_crop = read_json(OUT / "ground" / "bridge-crop.json")
    bridge_ways = {c["way"] for c in bridge_crop["corridors"]}
    sections = [s for s in sections if s["way"] in bridge_ways or LineString(s["xy"]).intersects(sbox)]
    resolve_levels(sections, river)
    # Junction cut-backs: how far from each section end markings stop.
    node_sections = defaultdict(list)
    for s in sections:
        if s["cls"] <= 6:
            node_sections[section_nodes(s)[0]].append(s)
            node_sections[section_nodes(s)[-1]].append(s)
    for s in sections:
        def cut(n):
            others = [o for o in node_sections.get(n, []) if o is not s]
            return max((o["width"] / 2 for o in others), default=0.0) + (1.5 if others else 0.0)
        s["cut0"], s["cut1"] = cut(section_nodes(s)[0]), cut(section_nodes(s)[-1])

    roads, bridges, piers = RoadMesh(), SimpleMesh(), []
    for s in sections:
        if s["is_tunnel"]:
            continue
        ribbon(s, gm, roads, bridges, piers)
    pier_ranges = []
    triangle = sum(idx.size for idx in bridges.idx) // 3
    for pier in piers:
        first = triangle
        before = len(bridges.idx)
        add_pier(bridges, gm, *pier)
        triangle += sum(idx.size for idx in bridges.idx[before:]) // 3
        pier_ranges.append([pier[0], -pier[1], first, triangle])

    # Junction discs hide corners where ribbons meet at an angle.
    discs = []
    for n, lst in node_sections.items():
        if len(lst) >= 2 and all(o["deck"] == 0 and not o["is_tunnel"] for o in lst):
            s0 = lst[0]
            pt = s0["xy"][0] if section_nodes(s0)[0] == n else s0["xy"][-1]
            discs.append((pt, max(o["width"] for o in lst) / 2, min(o["cls"] for o in lst)))
    for (x, y), r, cls in discs:
        k = 14
        th = np.linspace(0, 2 * np.pi, k, endpoint=False)
        ring = np.column_stack([x + r * np.cos(th), y + r * np.sin(th)])
        g = gm.h(ring[:, 0], ring[:, 1])
        pos = np.column_stack([ring[:, 0], g + 0.135, -ring[:, 1]]).astype(np.float32)
        nor = np.tile(np.array([0, 1, 0], np.float32), (k, 1))
        road = np.zeros((k, 4), np.float32)
        road[:, 0] = 99.0                                       # outside any lane: plain asphalt
        road[:, 2] = r
        meta = np.zeros((k, 4), np.float32)
        meta[:, 0] = cls
        meta[:, 2] = -1
        meta[:, 3] = -1
        tris = np.column_stack([np.zeros(k - 2, int), np.arange(2, k), np.arange(1, k - 1)])
        roads.add(cls, pos, nor, road, meta, tris)

    gb = GlbBuilder()
    mat = gb.material("road")
    gb.mesh("roads", {
        "POSITION": np.vstack(roads.pos), "NORMAL": np.vstack(roads.nor),
        "_ROAD": np.vstack(roads.road), "_META": np.vstack(roads.meta),
    }, np.concatenate(roads.idx), mat)
    gb.write(out / "roads.glb")

    gb = GlbBuilder()
    mat = gb.material("bridge", color=(0.55, 0.55, 0.55, 1))
    gb.mesh("bridges", {"POSITION": np.vstack(bridges.pos), "NORMAL": np.vstack(bridges.nor)}, np.concatenate(bridges.idx), mat)
    gb.write(out / "bridges.glb")
    deck_input = (out / "bridges.glb").read_bytes()
    (WORK / "bridges.04.glb").write_bytes(deck_input)
    write_json(WORK / "bridges.04.json", {
        "sha256": hashlib.sha256(deck_input).hexdigest(), "piers": pier_ranges,
    })
    print(f"roads: {len(sections)} sections, {len(discs)} junction discs, {len(piers)} piers")

    # Road graph for traffic and the Synthetic Network.
    write_json(WORK / "road_sections.json.gz", [
        {
            "way": s["way"], "nodes": [s["nodes"][0], s["nodes"][-1]], "xy": [[round(x, 2), round(y, 2)] for x, y in s["xy"]],
            "cls": s["cls"], "highway": s["tags"]["highway"], "name": s["tags"].get("name", ""),
            "width": round(s["width"], 2), "lanes": s["lanes"], "oneway": s["oneway"], "direction": s["direction"],
            "deck": s["deck"], "layer": s["layer"], "joins": s["joins"], "off_network_bridge": s.get("off_network_bridge", False), "tunnel": s["is_tunnel"], "z0": s["z0"], "z1": s["z1"],
        } for s in sections
    ], gz=True)

    # ---- land classes, painted lowest priority first; later classes cut earlier ones
    land_box = SCENE_BOX
    wc = worldcover_polygons(land_box)
    lu = read_json(WORK / "osm_landuse.json.gz")
    layers = defaultdict(list)
    for name, g in wc.items():
        layers[name].append(g)
    KIND_TO_CLASS = {
        "park": "grass", "garden": "grass", "grass": "grass", "meadow": "grass", "village_green": "grass", "golf_course": "grass",
        "recreation_ground": "grass", "grassland": "grass", "flowerbed": "grass", "cemetery": "grass", "grave_yard": "grass", "scrub": "forest",
        "forest": "forest", "wood": "forest", "nature_reserve": "forest", "farmland": "grass",
        "pitch": "pitch", "track": "track", "parking": "parking", "marketplace": "plaza", "square": "plaza",
        "construction": "bare", "brownfield": "bare", "sand": "bare", "stadium": "plaza",
    }
    pitch_meta = []
    for x in lu:
        if "wkt" not in x:
            continue
        cls = KIND_TO_CLASS.get(x["kind"])
        if not cls:
            continue
        g = project_geom(wkt.loads(x["wkt"])).intersection(land_box)
        if g.is_empty:
            continue
        ps = polys_of(g if g.is_valid else g.buffer(0))
        layers[cls].extend(ps)
        if cls == "pitch":
            for p in ps:
                pitch_meta.append((x.get("sport", ""), p))

    # Pedestrian areas and sidewalks follow roads.
    sidewalk_lines = defaultdict(list)
    for s in sections:
        h = s["tags"]["highway"]
        if s["deck"] > 0 or s["is_tunnel"]:
            continue
        sw = SIDEWALK.get(h, 0)
        if sw:
            sidewalk_lines[(s["width"], sw)].append(LineString(s["xy"]))
    ring_polys = []
    for (w_, sw), lines in sidewalk_lines.items():
        ml = shapely.MultiLineString(lines)
        ring_polys.append(ml.buffer(w_ / 2 + sw, cap_style="flat", join_style="mitre", mitre_limit=2))
    sidewalk = unary_union(ring_polys)

    river_margin = river.buffer(16, join_style="mitre").difference(river) if river is not None else None
    land = land_box.difference(water_all.buffer(0))

    order = ["bare", "forest", "grass", "parking", "plaza", "pitch", "track"]
    painted = {}
    remaining = land
    # Highest priority first: each class takes what's left.
    class_stack = []
    if river_margin is not None:
        class_stack.append(("promenade", river_margin))
    class_stack.append(("sidewalk", sidewalk))
    for k in reversed(order):
        if layers[k]:
            class_stack.append((k, clean(unary_union([p.buffer(0) for p in layers[k]]), 0.5)))
    for k, g in class_stack:
        take = remaining.intersection(g)
        if take.is_empty:
            continue
        painted[k] = take
        remaining = remaining.difference(take)
        remaining = remaining if remaining.is_valid else remaining.buffer(0)
    painted["base"] = remaining

    gb = GlbBuilder()
    mat = gb.material("land", color=(0.5, 0.5, 0.48, 1))
    P, C, I, n = [], [], [], 0
    for k, g in painted.items():
        pos, idx = triangulate_cells(clean(g, 0.3), gm)
        if pos is None:
            continue
        P.append(pos)
        C.append(np.full(len(pos), LAND[k], np.float32))
        I.append(idx + n)
        n += len(pos)
        print(f"  land {k:10s} area {g.area / 1e6:6.2f} km2, {len(idx) // 3} tris")
    P, C, I = np.vstack(P), np.concatenate(C), np.concatenate(I)
    gb.mesh("land", {"POSITION": P, "NORMAL": np.tile(np.array([0, 1, 0], np.float32), (len(P), 1)), "_CLASS": C}, I, mat)
    gb.write(out / "land.glb")

    # ---- water surface. Open water gets a distance-from-bank attribute for tint and foam.
    gb = GlbBuilder()
    mat = gb.material("water", color=(0.1, 0.2, 0.22, 1), roughness=0.05)
    P_, S_, I_, n = [], [], [], 0
    shore = shapely.boundary(water_all)
    for g, level_fn in ((river, lambda p: WATER_LEVEL), (unary_union(ponds) if ponds else None, None)):
        if g is None or g.is_empty:
            continue
        pos, idx = triangulate_cells(clean(g, 0.3), gm, cell=90.0)
        if pos is None:
            continue
        if level_fn is not None:
            pos[:, 1] = WATER_LEVEL
        else:
            pos[:, 1] = pos[:, 1] - 0.35                         # ponds sit just under the ground around them
        d = shapely.distance(shapely.points(pos[:, 0], -pos[:, 2]), shore)
        P_.append(pos)
        S_.append(np.clip(d / 90.0, 0, 1).astype(np.float32))
        I_.append(idx + n)
        n += len(pos)
    P_, S_, I_ = np.vstack(P_), np.concatenate(S_), np.concatenate(I_)
    gb.mesh("water", {"POSITION": P_, "_SHORE": S_}, I_, mat)
    gb.write(out / "water.glb")

    # ---- quays along the river. Real banks here are vertical stone.
    q = SimpleMesh()
    if river is not None:
        for p in polys_of(river):
            for ring in [p.exterior] + list(p.interiors):
                c = np.array(ring.coords)
                d = np.hypot(*np.diff(c, axis=0).T)
                dense = densify([tuple(v) for v in c], 40.0)
                g = gm.h(dense[:, 0], dense[:, 1]) + 0.3
                k = len(dense)
                pos = np.zeros((k * 2, 3), np.float32)
                pos[0::2] = np.column_stack([dense[:, 0], g, -dense[:, 1]])
                pos[1::2] = np.column_stack([dense[:, 0], np.full(k, WATER_LEVEL - 3.5), -dense[:, 1]])
                seg = np.diff(dense, axis=0)
                sl = np.maximum(np.hypot(seg[:, 0], seg[:, 1]), 1e-6)
                nv = np.column_stack([seg[:, 1] / sl, np.zeros(k - 1), seg[:, 0] / sl])
                nv = np.vstack([nv, nv[-1]])
                nor = np.repeat(nv, 2, axis=0).astype(np.float32)
                base = np.arange(k - 1) * 2
                tris = np.column_stack([base, base + 1, base + 3, base, base + 3, base + 2])
                q.add(pos, nor, tris)
    if q.n:
        gb = GlbBuilder()
        mat = gb.material("quay", color=(0.42, 0.42, 0.40, 1))
        gb.mesh("quays", {"POSITION": np.vstack(q.pos), "NORMAL": np.vstack(q.nor)}, np.concatenate(q.idx), mat)
        gb.write(out / "quays.glb")

    # ---- the side of the plate: a wall around the crop, so the District reads as one cut block of ground
    ring = densify(list(SCENE_BOX.exterior.coords), 30.0)
    k = len(ring)
    top = np.maximum(gm.h(ring[:, 0], ring[:, 1]) - 0.02, WATER_LEVEL)
    pos = np.zeros((k * 2, 3), np.float32)
    pos[0::2] = np.column_stack([ring[:, 0], np.full(k, PLATE_BOTTOM), -ring[:, 1]])
    pos[1::2] = np.column_stack([ring[:, 0], top, -ring[:, 1]])
    seg = np.diff(ring, axis=0)
    sl = np.maximum(np.hypot(seg[:, 0], seg[:, 1]), 1e-6)
    sign = 1.0 if SCENE_BOX.exterior.is_ccw else -1.0
    nv = np.column_stack([seg[:, 1] / sl, np.zeros(k - 1), seg[:, 0] / sl]) * sign
    nv = np.vstack([nv, nv[-1]])
    base = np.arange(k - 1) * 2
    gb = GlbBuilder()
    mat = gb.material("plate", color=(0.3, 0.27, 0.22, 1))
    gb.mesh("plate", {
        "POSITION": pos, "NORMAL": np.repeat(nv, 2, axis=0).astype(np.float32),
        "_TOP": np.repeat(top, 2).astype(np.float32),
    }, np.column_stack([base, base + 2, base + 3, base, base + 3, base + 1]).astype(np.uint32).ravel(), mat)
    gb.write(out / "plate.glb")

    write_json(WORK / "water_river.wkt.json", {"wkt": river.wkt if river is not None else ""})
    write_json(OUT / "ground" / "meta.json", {"waterLevel": WATER_LEVEL, "landMin": LAND_MIN})


if __name__ == "__main__":
    main()
