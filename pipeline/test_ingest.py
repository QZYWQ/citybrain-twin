"""Round-trip test of the swap-in path (ADR-0004).

Exports the Synthetic Network the way a surveyor's system would: GBK shapefiles with Chinese field names, in a local
independent coordinate system with an unpublished shift, rotation and scale. Then re-ingests it and checks that the
geometry, attributes and graph all come back.

    python pipeline/test_ingest.py [workdir]
"""
import importlib.util
import json
import math
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
from pyproj import Transformer
from shapely.geometry import LineString, Point

sys.path.insert(0, str(Path(__file__).parent))
from common import SCENE_PROJ, WORK, read_json  # noqa: E402
from ingest_pipes import build  # noqa: E402

LOCAL = {"dx": 412345.678, "dy": 2543210.123, "theta_deg": 1.37, "scale": 1.00002}   # local -> EPSG:4547
LAYER_ZH = {"water": "给水", "storm": "雨水", "sewage": "污水", "gas": "燃气", "power": "电力", "telecom": "通信"}
KIND_ZH = {"valve": "阀门", "manhole": "检查井", "hydrant": "消火栓", "outfall": "出水口", "source": "水源"}

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  ' + str(detail) if detail != '' else ''}")
    if not ok:
        failures.append(name)


def to_local(east, north):
    """Scene Frame to the local system: the inverse of what the config declares."""
    tr = Transformer.from_crs(SCENE_PROJ, "EPSG:4547", always_xy=True)
    x, y = tr.transform(np.asarray(east), np.asarray(north))
    t = math.radians(LOCAL["theta_deg"])
    c, s = math.cos(t), math.sin(t)
    dx, dy = (x - LOCAL["dx"]) / LOCAL["scale"], (y - LOCAL["dy"]) / LOCAL["scale"]
    return c * dx + s * dy, -s * dx + c * dy


def export(net, out):
    """One GBK shapefile per Utility Layer, and one of points."""
    pipes = [p for p in net["pipes"] if not p.get("service")]
    node_ids = {n for p in pipes for n in (p["from"], p["to"])}
    nodes = {n["id"]: n for n in net["nodes"] if n["id"] in node_ids}
    by_layer = defaultdict(list)
    for p in pipes:
        by_layer[p["layer"]].append(p)
    files = []
    for layer, ps in by_layer.items():
        geoms, rows = [], []
        for p in ps:
            c = np.array(p["coords"])
            x, y = to_local(c[:, 0], c[:, 1])
            geoms.append(LineString(np.column_stack([x, y])))
            rows.append({"管线编号": p["id"], "管径": p["dn"], "材质": p["material"], "建设年代": p["year"], "起点高程": p["z0"], "终点高程": p["z1"], "所在道路": p["road"], "状况": p["condition"], "流向": p["flow"]})
        f = out / f"{LAYER_ZH[layer]}.shp"
        gpd.GeoDataFrame(rows, geometry=geoms).to_file(f, encoding="GBK")
        files.append((layer, f))
    geoms, rows = [], []
    for n in nodes.values():
        if n["kind"] not in KIND_ZH:
            continue
        x, y = to_local(np.array([n["x"]]), np.array([n["y"]]))
        geoms.append(Point(float(x[0]), float(y[0])))
        rows.append({"管类": LAYER_ZH[n["layer"]], "点类型": KIND_ZH[n["kind"]]})
    pf = out / "管点.shp"
    gpd.GeoDataFrame(rows, geometry=geoms).to_file(pf, encoding="GBK")
    return pipes, nodes, files, pf


def main():
    workdir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.mkdtemp(prefix="ingest_"))
    workdir.mkdir(parents=True, exist_ok=True)
    src = WORK / "network.synthetic.json.gz"
    net = read_json(src if src.exists() else WORK / "network.json.gz")
    check("starting from the Synthetic Network", net["synthetic"] is True)
    pipes, nodes, files, pf = export(net, workdir)
    print(f"exported {len(pipes)} Pipes, {len(nodes)} Nodes to {workdir}")

    layer_zh_to_key = {v: k for k, v in LAYER_ZH.items()}
    cfg = {
        "snap_m": 0.03,
        "sources": [{
            "path": str(f), "encoding": "GBK", "layer": layer, "crs": "EPSG:4547", "helmert": LOCAL,
            "fields": {"id": "管线编号", "dn": "管径", "material": "材质", "year": "建设年代", "z0": "起点高程", "z1": "终点高程", "road": "所在道路", "condition": "状况", "flow": "流向"},
        } for layer, f in files],
        "points": [{
            "path": str(pf), "encoding": "GBK", "crs": "EPSG:4547", "helmert": LOCAL,
            "layer_map": layer_zh_to_key, "kind_map": {v: k for k, v in KIND_ZH.items()},
            "fields": {"layer": "管类", "kind": "点类型"},
        }],
    }
    grounds = {(n["x"], n["y"]): n["ground"] for n in net["nodes"]}
    tree_keys = np.array(list(grounds.keys()))
    tree_vals = np.array(list(grounds.values()))
    from scipy.spatial import cKDTree
    tree = cKDTree(tree_keys)

    def ground(x, y):
        return tree_vals[tree.query(np.column_stack([x, y]))[1]]

    back = build(cfg, Path("/"), ground=ground, campus=net["campus"], services=False)
    check("synthetic flag cleared", back["synthetic"] is False)
    check("every Pipe comes back", len(back["pipes"]) == len(pipes), f"{len(back['pipes'])} of {len(pipes)}")

    orig = {p["id"]: p for p in pipes}
    worst = 0.0
    bad_attr = 0
    bad_z = 0
    node_map = {}
    node_conflict = 0
    for new in back["pipes"]:
        o = orig[int(new["source_id"])]
        c0, c1 = np.array(o["coords"]), np.array(new["coords"])
        if c0.shape == c1.shape:
            worst = max(worst, float(np.abs(c0 - c1).max()))
        else:
            worst = max(worst, 1e9)
        if (o["layer"], o["dn"], o["material"], o["year"], o["road"], o["condition"], o["flow"]) != (new["layer"], new["dn"], new["material"], new["year"], new["road"], new["condition"], new["flow"]):
            bad_attr += 1
        if abs(o["z0"] - new["z0"]) > 0.001 or abs(o["z1"] - new["z1"]) > 0.001:
            bad_z += 1
        for a, b in ((o["from"], new["from"]), (o["to"], new["to"])):
            if node_map.setdefault(a, b) != b:
                node_conflict += 1
    check("geometry survives the CRS round trip", worst <= 0.02, f"worst coordinate error {worst:.4f} m")
    check("attributes survive GBK shapefiles", bad_attr == 0, f"{bad_attr} Pipes differ")
    check("depths survive", bad_z == 0, f"{bad_z} Pipes differ")
    merged = len(node_map) - len(set(node_map.values()))
    check("graph is the same: no Node split apart", node_conflict == 0, f"{node_conflict} conflicts")
    # An export has only coordinates to say what connects, so line ends in the same place must become one Node.
    # That is only right if the Nodes merged really were in the same place, so check each one.
    groups = defaultdict(list)
    for a, b in node_map.items():
        groups[b].append(a)
    spread = 0.0
    for members in groups.values():
        if len(members) > 1:
            xy = np.array([(nodes[m]["x"], nodes[m]["y"]) for m in members])
            spread = max(spread, float(np.linalg.norm(xy - xy[0], axis=1).max()))
    check("Nodes merged only where the original Nodes coincide", spread <= cfg["snap_m"], f"{merged} merged of {len(node_map)}, furthest apart {spread:.3f} m")

    new_nodes = {n["id"]: n for n in back["nodes"]}
    kinds_o = defaultdict(int)
    kinds_n = defaultdict(int)
    for n in nodes.values():
        if n["kind"] in KIND_ZH:
            kinds_o[n["kind"]] += 1
    for n in new_nodes.values():
        if n["kind"] in KIND_ZH:
            kinds_n[n["kind"]] += 1
    lost = sum(kinds_o[k] - kinds_n[k] for k in KIND_ZH)
    check("Node kinds come back, less only those merged", lost <= merged and all(kinds_o[k] >= kinds_n[k] for k in KIND_ZH), f"{dict(kinds_n)} vs {dict(kinds_o)}")

    # The same gate the Synthetic Network goes through.
    spec = importlib.util.spec_from_file_location("utility_tiles", Path(__file__).parent / "09_utility_tiles.py")
    tiles = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tiles)
    report, hard = tiles.check_topology(back)
    check("topology gate passes", not hard, json.dumps(report["hard_violations"]))
    print("connectivity", json.dumps({k: v["components"] for k, v in report["connectivity"].items()}))

    # A valve part-way along a line must split it: otherwise isolation has nowhere to stop.
    line = LineString([(0, 0), (100, 0)])
    single = workdir / "split"
    single.mkdir(exist_ok=True)
    tr = Transformer.from_crs(SCENE_PROJ, "EPSG:4547", always_xy=True)
    x, y = tr.transform(np.array([-2000.0, -1900.0]), np.array([-1500.0, -1500.0]))
    gpd.GeoDataFrame([{"管径": 200, "材质": "球墨铸铁", "起点埋深": 1.2, "终点埋深": 1.2}], geometry=[LineString(np.column_stack([x, y]))]).to_file(single / "line.shp", encoding="GBK")
    mx, my = tr.transform(np.array([-1960.0]), np.array([-1500.0]))
    gpd.GeoDataFrame([{"点类型": "阀门"}], geometry=[Point(float(mx[0]), float(my[0]))]).to_file(single / "pt.shp", encoding="GBK")
    one = build({
        "sources": [{"path": str(single / "line.shp"), "encoding": "GBK", "layer": "water", "crs": "EPSG:4547", "fields": {"dn": "管径", "material": "材质", "depth0": "起点埋深", "depth1": "终点埋深"}}],
        "points": [{"path": str(single / "pt.shp"), "encoding": "GBK", "layer": "water", "crs": "EPSG:4547", "kind_map": {"阀门": "valve"}, "fields": {"kind": "点类型"}}],
    }, Path("/"), ground=lambda a, b: np.full(len(a), 20.0), campus=net["campus"], services=False)
    lens = sorted(p["length"] for p in one["pipes"])
    check("a valve mid-line splits the Pipe at that point", len(one["pipes"]) == 2 and abs(lens[0] - 40) < 0.1 and abs(lens[1] - 60) < 0.1, lens)
    check("that valve becomes an inline Node", sum(n["kind"] == "valve" for n in one["nodes"]) == 1)
    z = one["pipes"][0]["z0"]
    check("depth from the surface gives the pipe centre", abs(z - (20 - 1.2 - 0.1)) < 0.01, z)

    # Missing depth is refused, not guessed.
    two = build({"sources": [{"path": str(single / "line.shp"), "encoding": "GBK", "layer": "water", "crs": "EPSG:4547", "fields": {"dn": "管径", "material": "材质"}}]}, Path("/"), ground=lambda a, b: np.full(len(a), 20.0), campus=net["campus"], services=False)
    _, hard2 = tiles.check_topology(two)
    check("an export with no depth fails the gate", "missing_depth" in hard2, list(hard2))

    print(f"{len(failures)} failed" if failures else "all passed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
