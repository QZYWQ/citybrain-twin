"""Swap real pipe exports in for the Synthetic Network (ADR-0004).

Put exports in campus/, describe them in pipeline/pipes.config.json, then:

    python pipeline/ingest_pipes.py                 build, run the topology gate, write tiles and feature tables
    python pipeline/ingest_pipes.py --check-only    build and gate only; nothing on disk changes

The result has the same schema as the Synthetic Network and goes through the same gate, with the synthetic flag cleared.
Anything the gate needs that an export doesn't carry must be given as an explicit default in the config: nothing is guessed.
"""
import argparse
import json
import math
import os
import shutil
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely import wkt as shapely_wkt
from shapely.geometry import LineString, Point
from shapely.ops import substring

from common import OUT, ROOT, SCENE_PROJ, WORK, read_json, write_json

LAYERS = {"water", "storm", "sewage", "gas", "power", "telecom"}
NODE_KINDS = {"junction", "valve", "manhole", "hydrant", "outfall", "pump", "source"}
DEFAULT_SNAP_M = 0.05


def make_to_scene(src):
    """A function taking source x, y arrays to Scene Frame east, north.

    `crs` is any EPSG code or proj string. `helmert` handles a local independent system with no published definition:
    x' = dx + scale * (x cos t - y sin t), y' = dy + scale * (x sin t + y cos t), landing in `crs`.
    """
    crs = src.get("crs")
    if not crs:
        raise SystemExit(f"{src['path']}: give a crs (EPSG code or proj string)")
    tr = Transformer.from_crs(crs, SCENE_PROJ, always_xy=True)
    h = src.get("helmert")
    if not h:
        return tr.transform
    t = math.radians(h.get("theta_deg", 0.0))
    s = h.get("scale", 1.0)
    c, n = math.cos(t), math.sin(t)

    def apply(x, y):
        x, y = np.asarray(x), np.asarray(y)
        return tr.transform(h.get("dx", 0.0) + s * (c * x - n * y), h.get("dy", 0.0) + s * (n * x + c * y))
    return apply


def read_features(src, config_dir):
    path = (config_dir / src["path"]).resolve()
    if not path.exists():
        raise SystemExit(f"Export not found: {path}")
    kw = {"encoding": src["encoding"]} if src.get("encoding") else {}
    if src.get("layer_name"):
        kw["layer"] = src["layer_name"]
    return gpd.read_file(path, **kw)


def lines_of(geom):
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "LineString":
        return [geom]
    if geom.geom_type == "MultiLineString":
        return list(geom.geoms)
    return []


class Field:
    """One attribute: from a column if mapped, otherwise the config's default, otherwise missing."""

    def __init__(self, src, name):
        self.column = src.get("fields", {}).get(name)
        self.default = src.get("defaults", {}).get(name)

    def get(self, row):
        if self.column is not None and self.column in row and row[self.column] is not None:
            v = row[self.column]
            if not (isinstance(v, float) and math.isnan(v)):
                return v
        return self.default


def read_pipes(cfg, config_dir):
    """Every source polyline as a raw Pipe in the Scene Frame, with its attributes normalised."""
    raw = []
    for src in cfg["sources"]:
        gdf = read_features(src, config_dir)
        to_scene = make_to_scene(src)
        f = {k: Field(src, k) for k in ("id", "layer", "dn", "material", "year", "z0", "z1", "depth0", "depth1", "road", "condition", "flow")}
        layer_map = src.get("layer_map", {})
        fixed_layer = src.get("layer")
        dn_scale = src.get("dn_scale", 1.0)
        z_off = src.get("z_offset_m", 0.0)
        z_ref = src.get("z_ref", "center")
        for row in gdf.to_dict("records"):
            layer = fixed_layer or layer_map.get(str(f["layer"].get(row)), f["layer"].get(row))
            if layer not in LAYERS:
                raise SystemExit(f"{src['path']}: unknown Utility Layer {layer!r}. Give `layer`, or map it in `layer_map`.")
            for part in lines_of(row["geometry"]):
                xy = shapely.get_coordinates(part)
                east, north = to_scene(xy[:, 0], xy[:, 1])
                dn = f["dn"].get(row)
                raw.append({
                    "source_id": f["id"].get(row),
                    "layer": layer,
                    "coords": [(float(a), float(b)) for a, b in zip(east, north)],
                    "dn": int(round(float(dn) * dn_scale)) if dn is not None else 0,
                    "material": str(f["material"].get(row) or ""),
                    "year": int(f["year"].get(row) or 0),
                    "z0": _num(f["z0"].get(row), z_off),
                    "z1": _num(f["z1"].get(row), z_off),
                    "z_ref": z_ref,
                    "depth0": _num(f["depth0"].get(row)),
                    "depth1": _num(f["depth1"].get(row)),
                    "road": str(f["road"].get(row) or ""),
                    "condition": str(f["condition"].get(row) or "未知"),
                    "flow": int(f["flow"].get(row) or 1),
                })
    return raw


def _num(v, offset=0.0):
    return None if v is None else float(v) + offset


def read_points(cfg, config_dir):
    """Valves, manholes and so on: (layer, kind, east, north)."""
    pts = []
    for src in cfg.get("points", []):
        gdf = read_features(src, config_dir)
        to_scene = make_to_scene(src)
        fl = Field(src, "layer")
        fk = Field(src, "kind")
        layer_map = src.get("layer_map", {})
        kind_map = src.get("kind_map", {})
        for row in gdf.to_dict("records"):
            g = row["geometry"]
            if g is None or g.is_empty:
                continue
            layer = src.get("layer") or layer_map.get(str(fl.get(row)), fl.get(row))
            kind = kind_map.get(str(fk.get(row)), fk.get(row))
            if kind not in NODE_KINDS:
                continue                        # a point type the twin has no meaning for
            e, n = to_scene(np.array([g.x]), np.array([g.y]))
            pts.append((layer, kind, float(e[0]), float(n[0])))
    return pts


def split_at_points(raw, pts, snap):
    """A valve can sit part-way along a polyline, and isolation can only stop flow at a Node, so the Pipe is split there."""
    by_layer = defaultdict(list)
    for i, p in enumerate(raw):
        by_layer[p["layer"]].append(i)
    cuts = defaultdict(list)
    placed = []
    for layer, idx in by_layer.items():
        lines = [LineString(raw[i]["coords"]) for i in idx]
        tree = shapely.STRtree(lines)
        layer_pts = [q for q in pts if q[0] == layer]
        if not layer_pts:
            continue
        # A point already at the end of a line is that Node, even if some other line happens to pass just as close.
        ends = cKDTree([c for i in idx for c in (raw[i]["coords"][0], raw[i]["coords"][-1])])
        dist_to_end, _ = ends.query([(q[2], q[3]) for q in layer_pts])
        layer_pts = [q for q, d in zip(layer_pts, dist_to_end) if d > snap]
        if not layer_pts:
            continue
        geoms = [Point(q[2], q[3]) for q in layer_pts]
        near, dist = tree.query_nearest(geoms, max_distance=snap, return_distance=True, all_matches=False)
        for pi, li, d in zip(near[0], near[1], dist):
            line = lines[li]
            at = line.project(geoms[pi])
            placed.append(layer_pts[pi])
            if at > snap and at < line.length - snap:
                cuts[idx[li]].append(at)
    out = []
    for i, p in enumerate(raw):
        positions = sorted(set(cuts.get(i, [])))
        if not positions:
            out.append(p)
            continue
        line = LineString(p["coords"])
        total = line.length
        marks = [0.0] + positions + [total]
        for a, b in zip(marks[:-1], marks[1:]):
            part = dict(p)
            part["coords"] = list(substring(line, a, b).coords)
            for key in ("z0", "z1", "depth0", "depth1"):
                part[key] = None
            f0, f1 = a / total, b / total
            if p["z0"] is not None and p["z1"] is not None:
                part["z0"] = p["z0"] + (p["z1"] - p["z0"]) * f0
                part["z1"] = p["z0"] + (p["z1"] - p["z0"]) * f1
            if p["depth0"] is not None and p["depth1"] is not None:
                part["depth0"] = p["depth0"] + (p["depth1"] - p["depth0"]) * f0
                part["depth1"] = p["depth0"] + (p["depth1"] - p["depth0"]) * f1
            out.append(part)
    return out, placed


def build_nodes(raw, pts, snap, ground):
    """Line ends within the snap distance become one Node. Point features then give those Nodes their kind."""
    nodes = {}
    pipe_ends = []
    for layer in sorted({p["layer"] for p in raw}):
        idx = [i for i, p in enumerate(raw) if p["layer"] == layer]
        ends = np.array([c for i in idx for c in (raw[i]["coords"][0], raw[i]["coords"][-1])])
        parent = list(range(len(ends)))

        def find(a):
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a
        for a, b in cKDTree(ends).query_pairs(snap):
            parent[find(a)] = find(b)
        cluster = {}
        for j in range(len(ends)):
            r = find(j)
            if r not in cluster:
                nid = len(nodes)
                nodes[nid] = {"id": nid, "kind": "junction", "layer": layer, "x": round(float(ends[r][0]), 2), "y": round(float(ends[r][1]), 2), "z": None}
                cluster[r] = nid
            pipe_ends.append((idx[j // 2], j % 2, cluster[r]))
        layer_ids = [n for n in nodes.values() if n["layer"] == layer]
        tree = cKDTree([(n["x"], n["y"]) for n in layer_ids])
        for q in pts:
            if q[0] != layer:
                continue
            d, k = tree.query((q[2], q[3]))
            if d <= max(snap, 0.02):
                layer_ids[k]["kind"] = q[1]
    for i, end, nid in pipe_ends:
        raw[i]["from" if end == 0 else "to"] = nid
    ids = list(nodes)
    h = ground(np.array([nodes[k]["x"] for k in ids]), np.array([nodes[k]["y"] for k in ids]))
    for k, v in zip(ids, h):
        nodes[k]["ground"] = round(float(v), 2)
    return nodes


def resolve_depths(raw, nodes):
    """Elevations win, then depths from the surface. A Pipe with neither stays missing, so the gate stops the build."""
    for p in raw:
        r = p["dn"] / 2000
        off = {"center": 0.0, "invert": r, "crown": -r}[p.pop("z_ref")]
        g0, g1 = nodes[p["from"]]["ground"], nodes[p["to"]]["ground"]
        z0, z1 = p.pop("z0"), p.pop("z1")
        d0, d1 = p.pop("depth0"), p.pop("depth1")
        p["z0"] = round(z0 + off, 3) if z0 is not None else round(g0 - d0 - r, 3) if d0 is not None else None
        p["z1"] = round(z1 + off, 3) if z1 is not None else round(g1 - d1 - r, 3) if d1 is not None else None
        for nid, z in ((p["from"], p["z0"]), (p["to"], p["z1"])):
            if z is not None and (nodes[nid]["z"] is None or nodes[nid]["z"] > z):
                nodes[nid]["z"] = z


def service_map(pipes):
    """Which water Pipe serves each building: the nearest, as for the Synthetic Network. Isolation Analysis reads this."""
    blds = read_json(OUT / "features" / "buildings.json")
    water = [p for p in pipes if p["layer"] == "water"]
    out = np.full(len(blds), -1, np.int32)
    if water:
        tree = shapely.STRtree([LineString(p["coords"]) for p in water])
        pts = shapely.points([b["x"] for b in blds], [b["y"] for b in blds])
        near = tree.query_nearest(pts, all_matches=False)
        out[near[0]] = np.array([water[j]["id"] for j in near[1]])
    return out.tolist()


def ground_model():
    from groundmodel import GroundModel
    return GroundModel().h


def build(cfg, config_dir, ground=None, campus=None, services=True):
    """Exports in, one Utility Network out. Pure: writes nothing."""
    snap = cfg.get("snap_m", DEFAULT_SNAP_M)
    raw = read_pipes(cfg, config_dir)
    if not raw:
        raise SystemExit("No polylines found in the configured sources.")
    pts = read_points(cfg, config_dir)
    raw, _ = split_at_points(raw, pts, snap)
    nodes = build_nodes(raw, pts, snap, ground or ground_model())
    resolve_depths(raw, nodes)
    if campus is None:
        existing = OUT / "features" / "network.json"
        campus = read_json(existing)["campus"] if existing.exists() else None
    poly = shapely_wkt.loads(campus["wkt"]) if campus else None
    pipes = []
    for i, p in enumerate(raw):
        c = p["coords"]
        length = LineString(c).length
        mid = LineString(c).interpolate(0.5, normalized=True)
        pipes.append({
            "id": i, "layer": p["layer"], "from": p["from"], "to": p["to"], "dn": p["dn"], "material": p["material"], "year": p["year"],
            "length": round(length, 2), "flow": p["flow"], "road": p["road"], "campus": bool(poly and poly.contains(mid)),
            "coords": [[round(x, 2), round(y, 2)] for x, y in c],
            "z0": p["z0"], "z1": p["z1"], "condition": p["condition"], "service": False, "source_id": p["source_id"],
        })
    return {
        "synthetic": False,
        "note": cfg.get("note", "Imported from real pipe exports. See the data owner before any engineering use."),
        "campus": campus,
        "nodes": list(nodes.values()),
        "pipes": pipes,
        "buildingService": service_map(pipes) if services else [],
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=str(Path(__file__).parent / "pipes.config.json"))
    ap.add_argument("--check-only", action="store_true", help="build and run the gate; change nothing on disk")
    args = ap.parse_args()
    path = Path(args.config)
    cfg = json.loads(path.read_text(encoding="utf-8"))
    if not cfg.get("sources"):
        raise SystemExit(f"No sources in {path}. See pipes.config.example.json.")
    net = build(cfg, ROOT)

    import importlib.util
    spec = importlib.util.spec_from_file_location("utility_tiles", Path(__file__).parent / "09_utility_tiles.py")
    tiles = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tiles)
    report, hard = tiles.check_topology(net)
    print(json.dumps({k: report[k] for k in ("pipes", "nodes", "hard_violations", "soft_warnings", "connectivity")}, ensure_ascii=False, indent=1))
    if hard:
        for kind, ids in hard.items():
            print(f"  {kind}: first ids {ids[:8]}")
        raise SystemExit("Topology gate failed, so nothing was written. Fix the exports or the config.")
    if args.check_only:
        print("Gate passed. Nothing written (--check-only).")
        return
    current = WORK / "network.json.gz"
    keep = WORK / "network.synthetic.json.gz"
    if current.exists() and not keep.exists() and read_json(current).get("synthetic"):
        shutil.copy(current, keep)           # the way back
        print("Synthetic Network kept at", keep)
    write_json(current, net, gz=True)
    subprocess.run([sys.executable, "-W", "ignore", str(Path(__file__).parent / "09_utility_tiles.py")], check=True, env=os.environ)
    print("Done. Restart the server. FAILED_PIPE and SITE in app/src/ui/tour.js need a Pipe from this network, then rebuild the bundle.")


if __name__ == "__main__":
    main()
