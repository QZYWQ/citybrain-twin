"""Step 13: a navigation span under each bridge on the main channel, and where boats may pass (iteration 3, stop-line 4).

04_ground.py stands a pier every 34 m under every bridge, river or not, so the main channel was a row of piers 12-25 m apart:
no real bridge over the Pearl River is built like that, and boats sailed through them. This step clears the piers from the
middle MAIN_SPAN of the channel's width under each bridge (decks and the piers toward the banks stay), rewrites
data/ground/bridges.glb from the copy 04_ground.py made (kept in data-work/bridges.04.glb), and adds to river.json:
  bridges: one per bridge over the channel, in the channel's own terms: s0, s1 = metres along the centre line it spans,
           under = the lowest deck underside above the water, gaps = [[lo, hi], ...] lateral offsets clear of piers from the
           water up to the tallest boat, in sim/boats.js's sense: + is to the right of the west-to-east line, along (-tz, tx).
Run after 04_ground.py and 12_walk.py.
"""
import hashlib
import json
import struct

import numpy as np
import shapely

from common import OUT, WORK

MAIN_SPAN = 0.6         # share of the channel's width kept clear under a bridge
CELL = 1.0
TALLEST = 10.0          # m above the water: the barge's mast light is 9.2 m


def read_glb(path):
    b = path.read_bytes()
    n = struct.unpack("<I", b[12:16])[0]
    gltf = json.loads(b[20:20 + n])
    bin0 = 20 + n + 8

    def acc(i):
        a = gltf["accessors"][i]
        v = gltf["bufferViews"][a["bufferView"]]
        off = bin0 + v.get("byteOffset", 0) + a.get("byteOffset", 0)
        dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a["componentType"]]
        k = 3 if a["type"] == "VEC3" else 1
        return np.frombuffer(b, dt, a["count"] * k, off).reshape(-1, k) if k > 1 else np.frombuffer(b, dt, a["count"], off)

    p = gltf["meshes"][0]["primitives"][0]
    return acc(p["attributes"]["POSITION"]), acc(p["indices"]).reshape(-1, 3)


def write_glb(path, src, pos, nor, idx):
    """The same mesh with new indices: positions, normals, indices, as 04_ground.py wrote them."""
    b = src.read_bytes()
    n = struct.unpack("<I", b[12:16])[0]
    gltf = json.loads(b[20:20 + n])
    parts = [np.ascontiguousarray(pos, np.float32).tobytes(), np.ascontiguousarray(nor, np.float32).tobytes(),
             np.ascontiguousarray(idx, np.uint32).tobytes()]
    views, off = [], 0
    for i, p in enumerate(parts):
        views.append({"buffer": 0, "byteOffset": off, "byteLength": len(p), "target": 34963 if i == 2 else 34962})
        off += len(p) + (-len(p)) % 4
    prim = gltf["meshes"][0]["primitives"][0]
    order = [prim["attributes"]["POSITION"], prim["attributes"]["NORMAL"], prim["indices"]]
    for k, a in enumerate(order):
        gltf["accessors"][a]["bufferView"] = k
        gltf["accessors"][a].pop("byteOffset", None)
    gltf["accessors"][prim["indices"]]["count"] = int(idx.size)
    gltf["bufferViews"] = views
    gltf["buffers"] = [{"byteLength": off}]
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((-len(js)) % 4)
    binc = b"".join(p + b"\0" * ((-len(p)) % 4) for p in parts)
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binc))
    out += struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(binc), 0x004E4942) + binc
    path.write_bytes(out)


def channel_frame(line, xs, zs):
    """Nearest point of the channel's centre line: s along it, lateral offset, half-width there."""
    seg = np.diff(line[:, :2], axis=0)
    seglen = np.linalg.norm(seg, axis=1)
    cum = np.r_[0, np.cumsum(seglen)]
    tang = seg / np.maximum(seglen[:, None], 1e-9)
    segments = shapely.linestrings(np.stack([line[:-1, :2], line[1:, :2]], axis=1))
    tree = shapely.STRtree(segments)
    chosen = np.empty(len(xs), dtype=np.intp)
    for start in range(0, len(xs), 50_000):
        end = min(start + 50_000, len(xs))
        points = shapely.points(xs[start:end], zs[start:end])
        point_ids, segment_ids = tree.query_nearest(points)
        segment = np.full(end - start, len(seg), dtype=np.intp)
        np.minimum.at(segment, point_ids, segment_ids)
        chosen[start:end] = segment
    dx, dz = xs - line[chosen, 0], zs - line[chosen, 1]
    tx, tz = tang[chosen].T
    t = np.clip(dx * tx + dz * tz, 0, seglen[chosen])
    d = np.hypot(dx - tx * t, dz - tz * t)
    return d, cum[chosen] + t, dx * -tz + dz * tx, line[chosen, 2]


def read_glb_normals(path):
    b = path.read_bytes()
    n = struct.unpack("<I", b[12:16])[0]
    gltf = json.loads(b[20:20 + n])
    bin0 = 20 + n + 8
    a = gltf["accessors"][gltf["meshes"][0]["primitives"][0]["attributes"]["NORMAL"]]
    v = gltf["bufferViews"][a["bufferView"]]
    off = bin0 + v.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.frombuffer(b, np.float32, a["count"] * 3, off).reshape(-1, 3), None


def smooth_channel(line):
    """Use the same channel stations as the boat simulation."""
    for _ in range(3):
        out = np.empty((2 * len(line), line.shape[1]))
        out[0], out[-1] = line[0], line[-1]
        out[1:-1:2] = 0.75 * line[:-1] + 0.25 * line[1:]
        out[2:-1:2] = 0.25 * line[:-1] + 0.75 * line[1:]
        line = out
    return line


def main():
    river_path = OUT / "ground" / "river.json"
    river = json.loads(river_path.read_text())
    level = river["waterLevel"]
    line = smooth_channel(np.array(river["line"], float))
    glb = OUT / "ground" / "bridges.glb"
    original = WORK / "bridges.04.glb"
    metadata = json.loads((WORK / "bridges.04.json").read_text())
    input_hash = hashlib.sha256(original.read_bytes()).hexdigest()
    if metadata["sha256"] != input_hash:
        raise ValueError("step 04 bridge fingerprint differs from its source record")
    active_hash = hashlib.sha256(glb.read_bytes()).hexdigest()
    previous = river.get("bridgeSource", {})
    if active_hash != input_hash and (previous.get("step04Sha256"), previous.get("meshSha256")) != (input_hash, active_hash):
        raise ValueError("release bridge is neither the step 04 source nor its recorded derivation")
    pos, tri = read_glb(original)
    nor, _ = read_glb_normals(original)

    # Remove whole generated piers in the project's main navigation strip.
    # The recorded index ranges keep all deck triangles intact, even low decks.
    piers = np.asarray(metadata["piers"], float)
    drop = np.zeros(len(tri), bool)
    if piers.size:
        d, _, off, half = channel_frame(line, piers[:, 0], piers[:, 1])
        mid = (d < half) & (np.abs(off) < MAIN_SPAN * half)
        for first, stop in piers[mid, 2:].astype(int):
            if not 0 <= first < stop <= len(tri):
                raise ValueError("invalid step 04 pier range")
            drop[first:stop] = True
    tri = tri[~drop]
    write_glb(glb, original, pos, nor, tri)
    print(f"navigation spans: {int(drop.sum())} pier triangles cleared from the middle {MAIN_SPAN:.0%} of the channel")

    # Triangles farther than the largest channel half-width plus their own
    # radius cannot contribute to a bridge crossing.
    xz = pos[tri][:, :, (0, 2)]
    centers = xz.mean(axis=1)
    radii = np.linalg.norm(xz - centers[:, None, :], axis=2).max(axis=1)
    river_axis = shapely.LineString(line[:, :2])
    distance = shapely.distance(shapely.points(centers), river_axis)
    near_channel = distance <= line[:, 2].max() + 2 + radii
    # Sample the remaining triangles at half-metre spacing.
    pts = []
    for a, b, c in tri[near_channel]:
        A, B, C = pos[a], pos[b], pos[c]
        e1 = np.hypot(*(B - A)[[0, 2]]); e2 = np.hypot(*(C - A)[[0, 2]])
        nu, nv = max(1, int(np.ceil(e1 / 0.5))), max(1, int(np.ceil(e2 / 0.5)))
        u, v = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1))
        keep = (u + v) <= 1.0001
        u, v = u[keep], v[keep]
        P = A + np.outer(u, B - A) + np.outer(v, C - A)
        flat = abs((B[0] - A[0]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[0] - A[0])) > 0.05
        lo = P[:, 1] if flat else np.full(len(P), min(A[1], B[1], C[1]))
        hi = P[:, 1] if flat else np.full(len(P), max(A[1], B[1], C[1]))
        pts.append(np.column_stack([P[:, 0], P[:, 2], lo, hi]))
    pts = np.vstack(pts)

    best_d, best_s, best_off, best_half = channel_frame(line, pts[:, 0], pts[:, 1])
    on = best_d <= best_half + 2
    s, off, lo, hi, half = best_s[on], best_off[on], pts[on, 2], pts[on, 3], best_half[on]

    # Bridges: runs of s with bridge points over the water.
    order = np.argsort(s)
    s, off, lo, hi, half = s[order], off[order], lo[order], hi[order], half[order]
    bridges = []
    start = 0
    for i in range(1, len(s) + 1):
        if i == len(s) or s[i] - s[i - 1] > 15:
            S, O, L, H, HF = s[start:i], off[start:i], lo[start:i], hi[start:i], half[start:i]
            start = i
            if S[-1] - S[0] < 3 and len(S) < 50:
                continue
            # In the water column a boat sweeps: anything below TALLEST above the water is an obstacle to pass round.
            block = L < level + TALLEST
            hw = float(HF.min())
            edges = np.arange(-hw, hw + CELL, CELL)
            blocked = np.zeros(len(edges), bool)
            for o in O[block]:
                k = int(round((o + hw) / CELL))
                blocked[max(0, k - 1):k + 2] = True
            gaps, run = [], None
            for k, bl in enumerate(blocked):
                if not bl and run is None:
                    run = edges[k]
                if (bl or k == len(blocked) - 1) and run is not None:
                    end = edges[k - 1] if bl else edges[k]
                    if end - run >= 12:
                        gaps.append([round(float(run), 1), round(float(end), 1)])
                    run = None
            under = float(L[~block].min() - level) if (~block).any() else None
            bridges.append({
                "s0": round(float(S.min()), 1), "s1": round(float(S.max()), 1), "half": round(hw, 1),
                "under": None if under is None else round(under, 1), "gaps": gaps,
            })
    river["bridges"] = bridges
    river["bridgeSource"] = {
        "step04Sha256": input_hash, "meshSha256": hashlib.sha256(glb.read_bytes()).hexdigest(),
        "stationing": "smoothed channel centerline, three iterations",
    }
    river_path.write_text(json.dumps(river))
    for b in bridges:
        print(f"bridge at s {b['s0']:.0f}-{b['s1']:.0f}: deck underside {b['under']} m, gaps {b['gaps']}")


if __name__ == "__main__":
    main()
