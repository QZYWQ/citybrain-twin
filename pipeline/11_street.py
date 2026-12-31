"""Step 11: street furniture and ground detail (ADR-0016). Pack C.

Positions come from the real road graph, and bus stops and subway entrances from OSM. What stands where along a kerb is by rule,
so nobody should read an individual lamp or bench as surveyed. Manhole covers sit over the Synthetic Network's manholes and are
as synthetic as it is.

Output: data/street/items.bin (Float32 x, y, z, yaw, scale), data/street/items.json (ranges per kind)
        data/ground/street_lines.glb (kerbs and tactile paving: POSITION, NORMAL, _PART)
"""
import numpy as np
import shapely
from shapely import STRtree, wkt

from common import OUT, WORK, GlbBuilder, load_crop, read_json, to_scene, write_json
from groundmodel import GroundModel
from streetnodes import street_nodes

RNG = np.random.default_rng(1111)
SIDEWALK = {1: 2.2, 2: 3.5, 3: 3.2, 4: 2.8, 5: 2.0}
KINDS = ["lamp", "hedge", "bin", "bench", "busstop", "bike", "subway", "parked", "cover"]


def cut_distance(s, at_node, n):
    others = [o for o in at_node.get(n, []) if o is not s]
    return max((o["width"] / 2 for o in others), default=0.0) + (1.5 if others else 0.0)


def along(line, step, start, stop):
    """Distances along a line, every step, between start and stop. Anchored at zero so they fall where the road's light pools do."""
    first = np.ceil(start / step) * step
    return np.arange(first, stop, step)


def point_and_yaw(line, d, offset):
    """Map position offset to the right of travel, with the scene yaw of travel."""
    p = line.interpolate(d)
    q = line.interpolate(min(d + 0.5, line.length))
    if q.distance(p) < 1e-6:
        q = p
        p = line.interpolate(max(d - 0.5, 0))
    dx, dy = q.x - p.x, q.y - p.y
    ln = max(np.hypot(dx, dy), 1e-6)
    base = line.interpolate(d)
    return base.x + dy / ln * offset, base.y - dx / ln * offset, float(np.arctan2(-dy, dx))


def main():
    gm = GroundModel()
    crop = load_crop()
    inner = crop.buffer(-2.0)
    sections = read_json(WORK / "road_sections.json.gz")
    at_node = {}
    for s in sections:
        if s["cls"] <= 6:
            at_node.setdefault(s["nodes"][0], []).append(s)
            at_node.setdefault(s["nodes"][1], []).append(s)

    blds = read_json(OUT / "features" / "buildings.json")
    btree = STRtree([shapely.Polygon(b["ring"]) for b in blds])
    roads = [s for s in sections if s["cls"] <= 5 and not s["tunnel"] and s["deck"] <= 0 and len(s["xy"]) >= 2]
    road_lines = [shapely.LineString(s["xy"]) for s in roads]
    road_tree = STRtree(road_lines)

    items = {k: [] for k in KINDS}

    def add(kind, x, y, yaw, scale=1.0, lift=0.0):
        if not shapely.contains_xy(inner, x, y):
            return False
        if len(btree.query(shapely.Point(x, y), predicate="within")):
            return False
        items[kind].append((x, float(gm.h(x, y)[0]) + lift, -y, yaw, scale))
        return True

    # ---- Along each road
    P, N, K, I = [], [], [], []
    n_v = 0

    def strip(a, b, ya, yb, nor, part):
        nonlocal n_v
        k = len(a)
        pos = np.zeros((k * 2, 3), np.float32)
        pos[0::2] = np.column_stack([a[:, 0], ya, -a[:, 1]])
        pos[1::2] = np.column_stack([b[:, 0], yb, -b[:, 1]])
        P.append(pos)
        N.append(np.tile(np.array(nor, np.float32), (k * 2, 1)) if np.ndim(nor) == 1 else np.repeat(np.asarray(nor, np.float32), 2, axis=0))
        K.append(np.full(k * 2, part, np.float32))
        base = np.arange(k - 1) * 2 + n_v
        I.append(np.column_stack([base, base + 2, base + 3, base, base + 3, base + 1]).astype(np.uint32).ravel())
        n_v += k * 2

    for s, line in zip(roads, road_lines):
        if not inner.intersects(line):
            continue
        L = line.length
        w = s["width"] / 2
        sw = SIDEWALK.get(s["cls"], 0)
        c0 = cut_distance(s, at_node, s["nodes"][0])
        c1 = cut_distance(s, at_node, s["nodes"][1])
        a, b = c0 + 1, L - c1 - 1
        if b - a < 6:
            continue

        # Lamps every 32 m on proper roads, alternating sides on small ones, where the road surface paints their pools.
        if s["cls"] <= 4:
            for i, d in enumerate(along(line, 32.0, a + 4, b - 4)):
                for side in (1, -1):
                    if s["cls"] >= 4 and (i % 2 == 0) != (side == 1):
                        continue
                    x, y, yaw = point_and_yaw(line, d, side * (w + 0.45))
                    add("lamp", x, y, yaw + (0 if side == 1 else np.pi))

        for side in (1, -1):
            if sw >= 2.8:
                # Clipped hedge between the kerb and the walkway, in runs, with gaps at crossings.
                for d in along(line, 22.0, a + 12, b - 16):
                    x, y, yaw = point_and_yaw(line, d + 7, side * (w + 0.62))
                    add("hedge", x, y, yaw)
            if sw >= 2.0:
                for d in along(line, 74.0, a + 8 + RNG.random() * 30, b - 6):
                    x, y, yaw = point_and_yaw(line, d, side * (w + 0.4))
                    add("bin", x, y, yaw)
            if sw >= 2.8:
                for d in along(line, 118.0, a + 20 + RNG.random() * 70, b - 10):
                    if RNG.random() < 0.3:
                        continue
                    x, y, yaw = point_and_yaw(line, d, side * (w + sw - 0.25))
                    add("bench", x, y, yaw + (np.pi if side == 1 else 0))
                # Shared bikes, parked in rows at the back of the sidewalk.
                for d in along(line, 160.0, a + 30 + RNG.random() * 110, b - 10):
                    n = int(RNG.integers(4, 11))
                    for j in range(n):
                        x, y, yaw = point_and_yaw(line, d + j * 0.62, side * (w + sw - 0.55))
                        add("bike", x, y, yaw + np.pi / 2 + RNG.normal(0, 0.08))

        # Kerbs and tactile paving, from the junction cut-backs inward.
        ds = np.linspace(a, b, max(2, int((b - a) / 18) + 1))
        pts = shapely.line_interpolate_point(line, ds)
        xy = np.column_stack([shapely.get_x(pts), shapely.get_y(pts)])
        t = np.gradient(xy, axis=0)
        t /= np.maximum(np.hypot(t[:, 0], t[:, 1])[:, None], 1e-6)
        rn = np.column_stack([t[:, 1], -t[:, 0]])
        g = gm.h(xy[:, 0], xy[:, 1])
        for side in (1, -1):
            o = rn * side
            inner_edge = xy + o * w
            outer_edge = xy + o * (w + 0.16)
            strip(inner_edge, inner_edge, g + 0.17, g + 0.3, np.column_stack([-o[:, 0], np.zeros(len(o)), o[:, 1]]), 0)
            strip(inner_edge, outer_edge, g + 0.3, g + 0.3, [0, 1, 0], 0)
            strip(outer_edge, outer_edge, g + 0.3, g + 0.03, np.column_stack([o[:, 0], np.zeros(len(o)), -o[:, 1]]), 0)
            if sw >= 2.8:
                ta = xy + o * (w + sw * 0.62)
                tb = xy + o * (w + sw * 0.62 + 0.3)
                strip(ta, tb, g + 0.035, g + 0.035, [0, 1, 0], 1)

    # ---- Bus stops and subway entrances: real places, set to face the nearest road
    osm = street_nodes()

    def snap(x, y, back):
        i = road_tree.nearest(shapely.Point(x, y))
        line = road_lines[i]
        d = line.project(shapely.Point(x, y))
        px, py, yaw = point_and_yaw(line, d, 0)
        side = 1 if ((x - px) * (line.interpolate(min(d + 0.5, line.length)).y - py) - (y - py) * (line.interpolate(min(d + 0.5, line.length)).x - px)) > 0 else -1
        off = roads[i]["width"] / 2 + back
        sx, sy, yaw = point_and_yaw(line, d, side * off)
        return sx, sy, yaw + (0 if side == 1 else np.pi), shapely.Point(x, y).distance(line)

    for x, y in osm["bus_stop"]:
        sx, sy, yaw, dist = snap(x, y, 1.5)
        if dist < 45 and add("busstop", sx, sy, yaw):
            for j in range(3):
                add("bike", sx + 4 + j * 0.62, sy + 1.2, yaw + np.pi / 2)
    for x, y in osm["subway_entrance"]:
        sx, sy, yaw, dist = snap(x, y, 4.0)
        if dist < 60:
            ok = add("subway", sx, sy, yaw)
            # Bikes gather at every subway entrance.
            if ok:
                for j in range(int(RNG.integers(8, 18))):
                    add("bike", sx - 6 - j * 0.62, sy - 2, yaw + np.pi / 2 + RNG.normal(0, 0.1))

    # A sidewalk row for one carriageway lands inside the parallel carriageway when the two
    # centerlines are closer than width/2 + sidewalk. Drop any bike that sits on asphalt.
    def on_asphalt(x, north):
        p = shapely.Point(x, north)
        idx = road_tree.query(p.buffer(30))
        for i in np.atleast_1d(idx):
            if road_lines[int(i)].distance(p) < roads[int(i)]["width"] / 2 - 0.15:
                return True
        return False

    kept = []
    for x, h, z, yaw, scale in items["bike"]:
        p = shapely.Point(x, -z)
        nearest = int(road_tree.nearest(p))
        edge = roads[nearest]["width"] / 2 + SIDEWALK.get(roads[nearest]["cls"], 0) + 0.4
        if not on_asphalt(x, -z) and road_lines[nearest].distance(p) < edge:
            kept.append((x, h, z, yaw, scale))
    items["bike"] = kept

    # ---- Parked cars in OSM car parks
    lu = read_json(WORK / "osm_landuse.json.gz")
    for x in lu:
        if x.get("kind") != "parking" or "wkt" not in x:
            continue
        g = shapely.transform(wkt.loads(x["wkt"]), lambda c: np.column_stack(to_scene(c[:, 0], c[:, 1])))
        if not inner.intersects(g):
            continue
        rect = g.minimum_rotated_rectangle
        if rect.geom_type != "Polygon":
            continue
        c = np.array(rect.exterior.coords)
        e0, e1 = c[1] - c[0], c[2] - c[1]
        u, v = (e0, e1) if np.hypot(*e0) >= np.hypot(*e1) else (e1, e0)
        lu_, lv = np.hypot(*u), np.hypot(*v)
        u, v = u / max(lu_, 1e-6), v / max(lv, 1e-6)
        yaw = float(np.arctan2(-v[1], v[0]))
        placed = 0
        for a in np.arange(1.5, lu_ - 1, 2.7):
            for b in np.arange(3.0, lv - 2, 11.0):
                if placed >= 70 or RNG.random() < 0.3:
                    continue
                px, py = c[0] + u * a + v * b
                if g.contains(shapely.Point(px, py)) and add("parked", px, py, yaw + (np.pi if RNG.random() < 0.5 else 0), float(RNG.random())):
                    placed += 1

    # ---- Manhole covers over the Synthetic Network's manholes
    net = read_json(OUT / "features" / "network.json")
    for row in net["nodes"]:
        _, kind, _, x, y, ground, _, _ = row
        if kind == "manhole":
            items["cover"].append((x, ground + 0.235, -y, float(RNG.random() * 6.28), 1.0))

    # ---- Write
    out = OUT / "street"
    out.mkdir(parents=True, exist_ok=True)
    rows, ranges, at = [], {}, 0
    for k in KINDS:
        arr = np.array(items[k], np.float32).reshape(-1, 5)
        rows.append(arr)
        ranges[k] = [at, len(arr)]
        at += len(arr)
    (out / "items.bin").write_bytes(np.vstack(rows).astype(np.float32).tobytes())
    write_json(out / "items.json", {"stride": 5, "ranges": ranges, "note": "Placed by rule along real roads. Bus stops and subway entrances are from OSM."})

    gb = GlbBuilder()
    mat = gb.material("kerb", color=(0.55, 0.55, 0.52, 1))
    gb.mesh("street_lines", {"POSITION": np.vstack(P), "NORMAL": np.vstack(N), "_PART": np.concatenate(K)}, np.concatenate(I), mat)
    gb.write(OUT / "ground" / "street_lines.glb")
    print({k: v[1] for k, v in ranges.items()}, "kerb verts", n_v)


if __name__ == "__main__":
    main()
