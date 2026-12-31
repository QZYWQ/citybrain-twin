"""Step 3: turn merged Footprints into OGC 3D Tiles 1.1 (glTF + EXT_mesh_features + EXT_structural_metadata).

Two levels of detail:
  1 km parents   LOD1: simplified walls and roofs, silhouette tiers kept
  500 m leaves   LOD0: parapets, roof equipment, pitched roofs

Vertex layout (Y-up, x=east, y=up, z=-north):
  POSITION, NORMAL
  TEXCOORD_0     u = bays along the wall (integer across each wall), v = metres above ground
  _FEATURE_ID_0  index into this tile's property table (the standard route, read by Cesium)
  _GID           index into the global building table (read by our shaders)
  _KIND          0 wall, 1 flat roof, 2 parapet, 3 roof equipment, 4 pitched roof
"""
from collections import defaultdict

import mapbox_earcut as earcut
import numpy as np
import shapely
from shapely import affinity
from shapely.geometry import Polygon

from common import OUT, WORK, GlbBuilder, enu_to_ecef_matrix, load_crop, property_table, read_json, write_json
from groundmodel import GroundModel

LEAF = 500.0
PARENT = 1000.0
FLOOR_BY_STYLE = {0: 4.0, 1: 3.9, 2: 3.1, 3: 3.0, 4: 4.2, 5: 4.6, 6: 7.0}
BAY_BY_STYLE = {0: 3.0, 1: 3.6, 2: 3.5, 3: 3.1, 4: 3.8, 5: 6.0, 6: 7.5}

TILE_CLASS = {
    "gid": {"type": "SCALAR", "componentType": "UINT32", "description": "Index in the global building table"},
    "name": {"type": "STRING"},
    "function": {"type": "STRING"},
    "height_m": {"type": "SCALAR", "componentType": "FLOAT32"},
    "height_source": {"type": "STRING"},
}

# Silhouettes for towers we know. Fractions of height -> scale of the footprint.
PROFILES = {
    "周大福金融中心（广州东塔）": [(0.0, 0.46, 1.0), (0.46, 0.72, 0.9), (0.72, 0.86, 0.8), (0.86, 0.95, 0.68), (0.95, 1.0, 0.52)],
    "广州国际金融中心(广州西塔)": [(0.0, 0.9, 1.0), (0.9, 0.96, 0.92), (0.96, 1.0, 0.78)],
}


class Mesh:
    __slots__ = ("pos", "nor", "uv", "kind", "idx", "n")

    def __init__(self):
        self.pos, self.nor, self.uv, self.kind, self.idx = [], [], [], [], []
        self.n = 0

    def add(self, pos, nor, uv, kind, tris):
        m = len(pos)
        self.pos.append(np.asarray(pos, np.float32))
        self.nor.append(np.tile(np.asarray(nor, np.float32), (m, 1)) if np.ndim(nor) == 1 else np.asarray(nor, np.float32))
        self.uv.append(np.asarray(uv, np.float32))
        self.kind.append(np.full(m, kind, np.float32))
        self.idx.append(np.asarray(tris, np.uint32).ravel() + self.n)
        self.n += m


def ccw(ring):
    r = np.asarray(ring, float)
    if r.shape[0] > 1 and np.allclose(r[0], r[-1]):
        r = r[:-1]
    x, y = r[:, 0], r[:, 1]
    area2 = np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y)
    return r if area2 > 0 else r[::-1], abs(area2) / 2


def enu(e, n, u):
    """Map coordinates -> glTF axes."""
    return np.column_stack([e, u, -np.asarray(n)])


def wall_strip(mesh, ring, z0, z1, ground, bay, outward=True, kind=0):
    """Vertical walls for one ring. Integer bay counts per wall so windows never straddle a corner."""
    r = ring if outward else ring[::-1]
    a, b = r, np.roll(r, -1, axis=0)
    d = b - a
    length = np.hypot(d[:, 0], d[:, 1])
    keep = length > 1e-3
    a, b, d, length = a[keep], b[keep], d[keep], length[keep]
    k = len(a)
    if k == 0:
        return
    nx, ny = d[:, 1] / length, -d[:, 0] / length
    bays = np.where(length >= bay * 0.7, np.maximum(np.round(length / bay), 1), 0)
    pos = np.zeros((k * 4, 3), np.float32)
    nor = np.zeros((k * 4, 3), np.float32)
    uv = np.zeros((k * 4, 2), np.float32)
    pos[0::4] = enu(a[:, 0], a[:, 1], np.full(k, z0))
    pos[1::4] = enu(b[:, 0], b[:, 1], np.full(k, z0))
    pos[2::4] = enu(b[:, 0], b[:, 1], np.full(k, z1))
    pos[3::4] = enu(a[:, 0], a[:, 1], np.full(k, z1))
    nn = enu(nx, ny, np.zeros(k))
    for i in range(4):
        nor[i::4] = nn
    uv[0::4, 0] = 0
    uv[1::4, 0] = bays
    uv[2::4, 0] = bays
    uv[3::4, 0] = 0
    uv[0::4, 1] = z0 - ground
    uv[1::4, 1] = z0 - ground
    uv[2::4, 1] = z1 - ground
    uv[3::4, 1] = z1 - ground
    base = np.arange(k) * 4
    tris = np.column_stack([base, base + 1, base + 2, base, base + 2, base + 3])
    mesh.add(pos, nor, uv, kind, tris)


def cap(mesh, outer, holes, z, kind, up=True, ground=0.0):
    """Horizontal polygon at height z, with holes."""
    rings = [outer] + holes
    verts = np.vstack(rings)
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    idx = earcut.triangulate_float64(verts, ends).astype(np.uint32)
    if idx.size == 0:
        return
    tris = idx.reshape(-1, 3)
    a, b, c = verts[tris[:, 0]], verts[tris[:, 1]], verts[tris[:, 2]]
    cross = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    flip = cross < 0 if up else cross > 0
    tris[flip] = tris[flip][:, [0, 2, 1]]
    pos = enu(verts[:, 0], verts[:, 1], np.full(len(verts), z))
    nor = (0, 1, 0) if up else (0, -1, 0)
    uv = np.column_stack([verts[:, 0], np.full(len(verts), z - ground)])
    mesh.add(pos, nor, uv, kind, tris)


def poly_rings(p: Polygon):
    outer, _ = ccw(p.exterior.coords)
    holes = []
    for i in p.interiors:
        r, _ = ccw(i.coords)
        holes.append(r[::-1])
    return outer, holes


def prism(mesh, p: Polygon, z0, z1, ground, bay, kind_wall=0, kind_roof=1):
    outer, holes = poly_rings(p)
    wall_strip(mesh, outer, z0, z1, ground, bay, kind=kind_wall)
    for h in holes:
        wall_strip(mesh, h, z0, z1, ground, bay, kind=kind_wall)
    cap(mesh, outer, holes, z1, kind_roof, ground=ground)


def parapet(mesh, p: Polygon, z_roof, ground, bay, height=1.1):
    """Parapet wall with a recessed roof inside. Adds real depth to rooflines in close views."""
    inset = p.buffer(-0.45, join_style="mitre")
    if inset.is_empty or inset.geom_type != "Polygon" or inset.area < 0.35 * p.area:
        return False
    outer, holes = poly_rings(p)
    ins_outer, _ = poly_rings(inset)
    wall_strip(mesh, outer, z_roof - 1, z_roof + height, ground, bay)
    for h in holes:
        wall_strip(mesh, h, z_roof - 1, z_roof + height, ground, bay)
    cap(mesh, outer, [ins_outer[::-1]] + holes, z_roof + height, 2, ground=ground)
    wall_strip(mesh, ins_outer, z_roof, z_roof + height, ground, 99, outward=False, kind=2)
    cap(mesh, ins_outer, [], z_roof, 1, ground=ground)
    return True


def rect_axes(p: Polygon):
    """Minimum rotated rectangle as ordered corners, long axis first. None if the footprint isn't rectangle-like."""
    mrr = p.minimum_rotated_rectangle
    if mrr.geom_type != "Polygon" or p.area / max(mrr.area, 1e-6) < 0.8:
        return None
    c, _ = ccw(mrr.exterior.coords)
    if len(c) != 4:
        return None
    if np.hypot(*(c[1] - c[0])) < np.hypot(*(c[2] - c[1])):
        c = np.roll(c, -1, axis=0)
    return c


def pitched_roof(mesh, corners, z, hip=True, overhang=0.45, rise_ratio=0.42):
    """Hipped or gabled roof over a rectangle. Each facet gets its own flat normal."""
    a, b, c, d = corners
    long_v = (b - a) / np.hypot(*(b - a))
    short_v = (d - a) / np.hypot(*(d - a))
    w, l = np.hypot(*(d - a)), np.hypot(*(b - a))
    A = a - long_v * overhang - short_v * overhang
    B = b + long_v * overhang - short_v * overhang
    C = c + long_v * overhang + short_v * overhang
    D = d - long_v * overhang + short_v * overhang
    rise = (w / 2 + overhang) * rise_ratio
    mid0, mid1 = (A + D) / 2, (B + C) / 2
    inset = (w / 2 + overhang) if hip and l > w * 1.15 else (0 if not hip else l / 2 - 0.01)
    R0, R1 = mid0 + long_v * inset, mid1 - long_v * inset
    zr = z + rise
    z_e = z - 0.05

    def tri(p0, p1, p2):
        v0, v1, v2 = np.array(p0), np.array(p1), np.array(p2)
        n = np.cross(v1 - v0, v2 - v0)
        n = n / max(np.linalg.norm(n), 1e-9)
        if n[1] < -1e-6:
            v1, v2 = v2, v1
            n = -n
        verts = np.vstack([v0, v1, v2])
        uv = np.column_stack([verts[:, 0], verts[:, 2]])
        mesh.add(verts, n, uv, 4, [0, 1, 2])

    P = lambda e, u: enu([e[0]], [e[1]], [u])[0]
    pA, pB, pC, pD = P(A, z_e), P(B, z_e), P(C, z_e), P(D, z_e)
    p0, p1 = P(R0, zr), P(R1, zr)
    tri(pA, pB, p1), tri(pA, p1, p0)
    tri(pC, pD, p0), tri(pC, p0, p1)
    tri(pB, pC, p1)
    tri(pD, pA, p0)
    if not hip:
        return
    return


def roof_equipment(mesh, p: Polygon, z, rng, style, area):
    """Stair huts, tanks and plant rooms. Rejection-sampled inside the footprint."""
    x0, y0, x1, y1 = p.bounds
    target = 1 + int(min(area, 2400) / 450) if style != 3 else 1 + int(rng.integers(0, 3))
    placed = 0
    for _ in range(target * 4):
        if placed >= target:
            break
        cx, cy = rng.uniform(x0, x1), rng.uniform(y0, y1)
        w, d, h = rng.uniform(1.6, 5.5), rng.uniform(1.6, 5.5), rng.uniform(1.4, 3.6)
        if style == 3:
            w, d, h = rng.uniform(1.2, 3.0), rng.uniform(1.2, 3.0), rng.uniform(1.0, 2.8)
        box = shapely.box(cx - w / 2, cy - d / 2, cx + w / 2, cy + d / 2)
        if not p.buffer(-0.5).contains(box):
            continue
        ang = rng.uniform(0, 8) if style == 3 else 0
        b = affinity.rotate(box, ang)
        outer, _ = ccw(b.exterior.coords)
        wall_strip(mesh, outer, z, z + h, z - 999, 99, kind=3)
        cap(mesh, outer, [], z + h, 3, ground=z)
        placed += 1


def tiers(b):
    """(start_frac, end_frac, scale) stack. Known towers get real silhouettes, tall ones a varied crown."""
    if b["name"] in PROFILES:
        return PROFILES[b["name"]]
    if b["h"] < 90 or b["part"] or b["style"] not in (0, 1):
        return [(0.0, 1.0, 1.0)]
    r = (b["seed"] % 100) / 100
    if r < 0.42:
        return [(0.0, 1.0, 1.0)]
    if r < 0.72:
        return [(0.0, 0.84, 1.0), (0.84, 1.0, 0.82)]
    return [(0.0, 0.72, 1.0), (0.72, 0.91, 0.88), (0.91, 1.0, 0.68)]


def emit_building(b, gm, lod, rng):
    """Geometry for one building at one LOD. Returns a Mesh, or None if degenerate."""
    mesh = Mesh()
    rings = b["rings"]
    try:
        p = Polygon(rings[0], rings[1:])
    except Exception:
        return None
    if not p.is_valid:
        p = p.buffer(0)
    if p.geom_type != "Polygon" or p.area < 5:
        return None
    if lod == 1:
        q = p.simplify(2.2, preserve_topology=True)
        if q.is_valid and q.geom_type == "Polygon" and q.area > 0.75 * p.area:
            p = q
    style, h, ground = b["style"], b["h"], b["ground"]
    bay = BAY_BY_STYLE[style]
    z_base = ground - 1.5 if b["min_h"] <= 0 else ground + b["min_h"]
    z_top = ground + h
    if z_top - z_base < 1:
        return None

    pitched = (style == 4 and h < 24) or (b["roof"] in ("hipped", "hip", "gabled", "pyramidal") and h < 30)
    corners = rect_axes(p) if pitched else None
    if corners is not None:
        rect = Polygon(corners)
        outer, _ = ccw(rect.exterior.coords)
        wall_strip(mesh, outer, z_base, z_top, ground, bay)
        pitched_roof(mesh, corners, z_top, hip=(b["seed"] % 3 != 0))
        return mesh

    stack = tiers(b)
    for i, (f0, f1, scale) in enumerate(stack):
        z0 = z_base if i == 0 else ground + h * f0
        z1 = ground + h * f1
        tier = p if scale == 1.0 else affinity.scale(p, scale, scale, origin="centroid")
        if not tier.is_valid or tier.geom_type != "Polygon":
            continue
        last = i == len(stack) - 1
        if last and lod == 0 and h >= 6:
            outer, holes = poly_rings(tier)
            wall_strip(mesh, outer, z0, z1 - 1, ground, bay)
            for hh in holes:
                wall_strip(mesh, hh, z0, z1 - 1, ground, bay)
            if not parapet(mesh, tier, z1 - 1, ground, bay, height=1.0 + (0.6 if style in (0, 1) else 0)):
                cap(mesh, outer, holes, z1 - 1, 1, ground=ground)
            if tier.area > 25:
                roof_equipment(mesh, tier, z1 - 1, rng, style, tier.area)
        else:
            prism(mesh, tier, z0, z1, ground, bay)
    if h > 170 and lod <= 1 and b["seed"] % 2 == 0:                 # masts on very tall towers
        c = p.centroid
        s = 1.6
        outer, _ = ccw(shapely.box(c.x - s, c.y - s, c.x + s, c.y + s).exterior.coords)
        wall_strip(mesh, outer, z_top, z_top + h * 0.09, ground, 99, kind=3)
        cap(mesh, outer, [], z_top + h * 0.09, 3, ground=ground)
    return mesh


def write_tile(path, cell_rows, gid_offset, meshes):
    """Merge one tile's buildings into a single primitive, with feature IDs and a property table."""
    pos = np.concatenate([np.concatenate(m.pos) for m in meshes])
    nor = np.concatenate([np.concatenate(m.nor) for m in meshes])
    uv = np.concatenate([np.concatenate(m.uv) for m in meshes])
    kind = np.concatenate([np.concatenate(m.kind) for m in meshes])
    fid, gid = [], []
    idx, base = [], 0
    for local, (m, b) in enumerate(zip(meshes, cell_rows)):
        fid.append(np.full(m.n, local, np.float32))
        gid.append(np.full(m.n, b["gid"], np.float32))
        idx.append(np.concatenate(m.idx) + base)
        base += m.n
    gb = GlbBuilder()
    mat = gb.material("building", color=(0.72, 0.72, 0.74, 1), roughness=0.8)
    prim_ext = {"EXT_mesh_features": {"featureIds": [{"featureCount": len(meshes), "attribute": 0, "propertyTable": 0}]}}
    gb.mesh(
        "buildings",
        {
            "POSITION": pos, "NORMAL": nor, "TEXCOORD_0": uv,
            "_FEATURE_ID_0": np.concatenate(fid), "_GID": np.concatenate(gid), "_KIND": kind,
        },
        np.concatenate(idx), mat, prim_ext=prim_ext,
    )
    property_table(gb, "building", TILE_CLASS, {
        "gid": [b["gid"] for b in cell_rows],
        "name": [b["name"] for b in cell_rows],
        "function": [b["func"] for b in cell_rows],
        "height_m": [b["h"] for b in cell_rows],
        "height_source": [b["h_src"] for b in cell_rows],
    })
    gb.write(path)
    return pos, len(np.concatenate(idx)) // 3


def tile_box(pos):
    """3D Tiles box in tile (ENU, Z-up) coordinates, from Y-up positions."""
    mn, mx = pos.min(axis=0), pos.max(axis=0)
    e0, e1 = float(mn[0]), float(mx[0])
    u0, u1 = float(mn[1]), float(mx[1])
    n0, n1 = float(-mx[2]), float(-mn[2])
    return [
        (e0 + e1) / 2, (n0 + n1) / 2, (u0 + u1) / 2,
        (e1 - e0) / 2 + 0.01, 0, 0,
        0, (n1 - n0) / 2 + 0.01, 0,
        0, 0, (u1 - u0) / 2 + 0.01,
    ]


def merge_boxes(boxes):
    lo = np.array([[b[0] - b[3], b[1] - b[7], b[2] - b[11]] for b in boxes]).min(axis=0)
    hi = np.array([[b[0] + b[3], b[1] + b[7], b[2] + b[11]] for b in boxes]).max(axis=0)
    c, r = (lo + hi) / 2, (hi - lo) / 2
    return [c[0], c[1], c[2], r[0], 0, 0, 0, r[1], 0, 0, 0, r[2]]


def main():
    rows = read_json(WORK / "buildings.json.gz")
    # Whole buildings only: one cut by the edge would show its hollow inside.
    crop = load_crop()
    total = len(rows)
    rows = [b for b in rows if crop.contains(shapely.Polygon(b["rings"][0]))]
    print(f"crop keeps {len(rows)} of {total} buildings")
    gm = GroundModel()
    out_dir = OUT / "tiles" / "buildings"

    for b in rows:
        c = shapely.Polygon(b["rings"][0]).representative_point()
        b["cx"], b["cy"] = c.x, c.y
        b["ground"] = float(gm.h(c.x, c.y)[0])
        b["pcell"] = (int(c.x // PARENT), int(c.y // PARENT))
        b["lcell"] = (int(c.x // LEAF), int(c.y // LEAF))
    # GIDs run in tile order so a tile's features are contiguous. They are positions, not names: growing the District
    # renumbers them, so anything that means one particular building looks it up by "ref" instead (T12).
    rows.sort(key=lambda b: (b["pcell"], b["lcell"], -b["h"]))
    for i, b in enumerate(rows):
        b["gid"] = i

    parents = defaultdict(list)
    for b in rows:
        parents[b["pcell"]].append(b)

    rng = np.random.default_rng(99)
    children_json, totals = [], {"lod0_tris": 0, "lod1_tris": 0, "tiles": 0}
    for (px, py), prow in sorted(parents.items()):
        p_meshes, p_rows = [], []
        for b in prow:
            m = emit_building(b, gm, 1, rng)
            if m is not None:
                p_meshes.append(m), p_rows.append(b)
        if not p_rows:
            continue
        rel = f"p_{px}_{py}.glb"
        pos, tris = write_tile(out_dir / rel, p_rows, 0, p_meshes)
        p_box = tile_box(pos)
        totals["lod1_tris"] += tris

        leaves = defaultdict(list)
        for b in prow:
            leaves[b["lcell"]].append(b)
        kid_json = []
        for (lx, ly), lrow in sorted(leaves.items()):
            l_meshes, l_rows = [], []
            for b in lrow:
                m = emit_building(b, gm, 0, rng)
                if m is not None:
                    l_meshes.append(m), l_rows.append(b)
            if not l_rows:
                continue
            lrel = f"l_{lx}_{ly}.glb"
            lpos, ltris = write_tile(out_dir / lrel, l_rows, 0, l_meshes)
            totals["lod0_tris"] += ltris
            totals["tiles"] += 1
            kid_json.append({
                "boundingVolume": {"box": tile_box(lpos)},
                "geometricError": 0.0,
                "content": {"uri": lrel},
            })
        totals["tiles"] += 1
        children_json.append({
            "boundingVolume": {"box": merge_boxes([p_box] + [k["boundingVolume"]["box"] for k in kid_json])},
            "geometricError": 32.0,
            "refine": "REPLACE",
            "content": {"uri": rel},
            "children": kid_json,
        })

    tileset = {
        "asset": {"version": "1.1", "generator": "citybrain-twin pipeline", "tilesetVersion": "1"},
        "extras": {"syntheticFlag": False, "note": "Surface layer: OSM + open footprints. Heights carry a height_source property."},
        "geometricError": 512.0,
        "root": {
            "transform": enu_to_ecef_matrix(),
            "boundingVolume": {"box": merge_boxes([c["boundingVolume"]["box"] for c in children_json])},
            "geometricError": 256.0,
            "refine": "REPLACE",
            "children": children_json,
        },
    }
    write_json(out_dir / "tileset.json", tileset)

    # Global feature table: for picking, statistics and the per-building GPU texture.
    out_rows = []
    # Two RGBA texels per building for the GPU: style, floor height, seed; height, function, unused.
    feat = np.zeros((len(rows), 8), np.uint8)
    func_ids = {"residential": 0, "office": 1, "commercial": 2, "education": 3, "public": 4, "industrial": 5, "village": 6, "other": 7}
    for b in rows:
        i = b["gid"]
        feat[i] = (
            b["style"],
            int(min(255, FLOOR_BY_STYLE[b["style"]] * 16)),
            b["seed"] & 255,
            (b["seed"] >> 8) & 255,
            int(min(255, b["h"] / 4)),
            func_ids.get(b["func"], 7),
            0,
            255,
        )
        out_rows.append({
            "id": i, "ref": b.get("ref", ""), "name": b["name"], "func": b["func"], "funcSrc": b["func_src"],
            "h": b["h"], "hSrc": b["h_src"], "floors": b["floors"], "area": b["area"],
            "x": round(b["cx"], 1), "y": round(b["cy"], 1), "g": round(b["ground"], 1),
            "zone": b["zone"], "src": b["src"],
            "ring": [[round(x, 1), round(y, 1)] for x, y in b["rings"][0]],
        })
    write_json(OUT / "features" / "buildings.json", out_rows)
    (OUT / "features").mkdir(parents=True, exist_ok=True)
    (OUT / "features" / "buildings_style.bin").write_bytes(feat.tobytes())
    print({**totals, "buildings": len(rows)})


if __name__ == "__main__":
    main()
