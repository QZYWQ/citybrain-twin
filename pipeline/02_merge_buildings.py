"""Step 2: merge footprints, assign heights with provenance, classify function and façade style.

Output: data-work/buildings.json.gz (one row per Footprint), data-work/dtm.npz (bare-ground heights)

Height priority (recorded as Height Source):
  tagged   explicit height tag in OSM/Overture
  levels   floors × 3.3 m
  model    gradient-boosted model over CNBH-10m, footprint shape and nearby known heights,
           fitted on tagged/levels buildings; held-out error goes to height_calibration.json
  estimate rule from footprint size, only where CNBH has no building pixels

Copernicus DEM is NOT a height source: GLO-30 has tall buildings removed here (about 18 m at the
440 m IFC tower, correlation with known heights -0.24). It is used as terrain only.
"""
import re

import numpy as np
import rasterio
import shapely
from rasterio.transform import rowcol
from scipy import ndimage as ndi
from shapely import STRtree, wkb, wkt
from shapely.geometry import box

from common import OUT, DISTRICT, RAW, WORK, read_json, to_geo, to_scene, write_json

W, S, E, N = DISTRICT
FLOOR_M = 3.3
RNG = np.random.default_rng(20261104)

# These are replaced by Hero Models or are not real buildings above ground.
DROP_NAME = re.compile(r"^(广州塔|海心沙|体育中心南?|猎德|花城大道|华景路|黄埔大道|员村|潭村|冼村|大塔山|赤岗塔|客村|五羊邨|杨箕|珠江新城)$")
DROP_BUILDING_TAG = {"roof", "train_station", "transportation", "trn", "construction", "ruins", "carport", "canopy", "entrance", "collapsed", "hut", "kiosk"}
HERO_NAMES = {"广州塔"}
# Landmarks whose OSM values are clearly wrong for the silhouette. Approximate public figures, flagged "curated".
CURATED_HEIGHT = {"广州大剧院": 43.0, "广东省博物馆": 35.0, "广州图书馆": 50.0}

FUNC_ZH = {
    "residential": "住宅", "office": "办公", "commercial": "商业", "education": "教育",
    "public": "公共", "industrial": "工业", "village": "城中村", "other": "其他",
}

HERO_CANTON = shapely.Point(113.31912, 23.10887)

# Façade styles understood by the building shader.
STYLE = {"glass": 0, "stone": 1, "residential": 2, "village": 3, "brick": 4, "retail": 5, "industrial": 6}


def parse_len(v):
    if v is None:
        return None
    m = re.match(r"\s*([0-9.]+)", str(v))
    if not m:
        return None
    x = float(m.group(1))
    if "ft" in str(v):
        x *= 0.3048
    return x if x > 0 else None


def project(g):
    return shapely.transform(g, lambda c: np.column_stack(to_scene(c[:, 0], c[:, 1])))


def polys(g):
    if g.is_empty:
        return []
    if g.geom_type == "Polygon":
        return [g]
    if g.geom_type in ("MultiPolygon", "GeometryCollection"):
        return [p for p in g.geoms if p.geom_type == "Polygon"]
    return []


def load_footprints():
    window = box(W, S, E, N)
    rows, hero_parts = [], []
    for x in read_json(WORK / "osm_buildings.json.gz"):
        t = x["tags"]
        kind = t.get("building") or t.get("building:part")
        if kind in DROP_BUILDING_TAG or DROP_NAME.match(t.get("name", "")):
            continue
        if t.get("name") in HERO_NAMES:
            continue
        g = wkt.loads(x["wkt"])
        if not g.intersects(window):
            continue
        if g.distance(HERO_CANTON) < 0.0006:                          # OSM parts trace the tower itself
            if "building:part" in t and t.get("height"):
                hero_parts.append({"h": parse_len(t["height"]), "min_h": parse_len(t.get("min_height")) or 0.0,
                                   "ring": list(project(polys(g)[0]).exterior.coords)})
            continue
        for p in polys(g):
            rows.append({"src": "osm", "ref": x["osm"], "tags": t, "ll": p, "part": "building:part" in t})

    # Parts replace their parent outline (Simple 3D Buildings convention).
    parts = [r for r in rows if r["part"]]
    if parts:
        tree = STRtree([r["ll"] for r in parts])
        out = []
        for r in rows:
            if not r["part"]:
                idx = tree.query(r["ll"], predicate="intersects")
                cov = sum(r["ll"].intersection(parts[i]["ll"]).area for i in idx)
                if r["ll"].area and cov / r["ll"].area > 0.5:
                    continue
            out.append(r)
        rows = out

    import duckdb

    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial;")
    ov = con.execute(
        f"SELECT id, height, num_floors, class, subtype, src, ST_AsWKB(geometry) FROM '{RAW}/overture/buildings.parquet' "
        "WHERE src <> 'OpenStreetMap'"
    ).fetchall()
    tree = STRtree([r["ll"] for r in rows])
    added = 0
    for oid, h, nf, cls, sub, src, gb in ov:
        g = wkb.loads(bytes(gb))
        for p in polys(g):
            if not p.intersects(window) or not p.is_valid:
                continue
            idx = tree.query(p, predicate="intersects")
            ov_area = sum(p.intersection(rows[i]["ll"]).area for i in idx)
            if p.area and ov_area / p.area > 0.25:
                continue
            rows.append({
                "src": "ml", "ref": oid,
                "tags": {"height": h, "building:levels": nf, "_class": cls or sub},
                "ll": p, "part": False,
            })
            added += 1
    print(f"footprints: {len(rows)} (ML-derived added {added}); Canton Tower sections: {len(hero_parts)}")
    write_json(WORK / "hero_canton_parts.json", sorted(hero_parts, key=lambda x: x["min_h"]))
    return rows


def build_dtm():
    """GLO-30 is close to bare earth here, so only canopy and noise need removing."""
    with rasterio.open(RAW / "dem" / "dem.tif") as src:
        dsm = src.read(1).astype(np.float32)
        tr = src.transform
    dsm[dsm < -100] = 0
    opened = ndi.grey_opening(dsm, size=5)
    dtm = ndi.gaussian_filter(opened, 3)
    np.savez_compressed(WORK / "dtm.npz", dtm=dtm, transform=np.array(tr)[:6])
    return dtm, tr


def sample_ground(rows, dtm, tr):
    for r in rows:
        c = r["ll"].representative_point()
        rw, cl = rowcol(tr, c.x, c.y)
        r["ground"] = float(dtm[min(max(rw, 0), dtm.shape[0] - 1), min(max(cl, 0), dtm.shape[1] - 1)])


def sample_cnbh(rows):
    """CNBH-10m percentiles inside each footprint's bounding box. NaN pixels mean 'no building'."""
    from rasterio.warp import transform as warp_tr

    with rasterio.open(RAW / "heights" / "cnbh_district.tif") as s:
        arr = s.read(1).astype(np.float32)
        crs, tr = s.crs, s.transform
    for r in rows:
        x0, y0, x1, y1 = r["ll"].bounds
        xs, ys = warp_tr("EPSG:4326", crs, [x0, x1], [y0, y1])
        r0, c0 = rowcol(tr, min(xs), max(ys))
        r1, c1 = rowcol(tr, max(xs), min(ys))
        sub = arr[max(0, r0): r1 + 1, max(0, c0): c1 + 1]
        vals = sub[~np.isnan(sub)] if sub.size else sub
        r["cnbh_p90"] = float(np.percentile(vals, 90)) if vals.size else np.nan
        r["cnbh_mean"] = float(vals.mean()) if vals.size else np.nan
        r["cnbh_frac"] = float(vals.size / sub.size) if sub.size else 0.0


def known_height(r):
    t = r["tags"]
    h = parse_len(t.get("height"))
    if h:
        return h
    lv = parse_len(t.get("building:levels"))
    return lv * FLOOR_M if lv and lv > 2 else None


def fit_height_model(rows):
    """Fit on buildings with evidence; report error on buildings the model never saw."""
    from scipy.spatial import cKDTree
    from sklearn.ensemble import HistGradientBoostingRegressor
    from sklearn.model_selection import GroupKFold

    for r in rows:
        q = project(r["ll"])
        r["area_m2"] = q.area
        r["compact"] = 4 * np.pi * q.area / max(q.length ** 2, 1e-6)
        c = q.representative_point()
        r["xy"] = (c.x, c.y)
    known = [(i, known_height(r)) for i, r in enumerate(rows) if not r["part"]]
    known = [(i, h) for i, h in known if h and h >= 6 and rows[i]["area_m2"] >= 80]
    kxy = np.array([rows[i]["xy"] for i, _ in known])
    kh = np.array([h for _, h in known])
    tree = cKDTree(kxy)

    def features(idx, exclude_self):
        out = np.zeros((len(idx), 7))
        for j, i in enumerate(idx):
            r = rows[i]
            d, nb = tree.query(r["xy"], k=9, distance_upper_bound=450)
            nb = nb[np.isfinite(d)]
            d = d[np.isfinite(d)]
            if exclude_self and len(d) and d[0] < 1e-6:           # a building must not vote for itself
                nb, d = nb[1:], d[1:]
            near = kh[nb]
            out[j] = (
                r["cnbh_p90"], r["cnbh_mean"], np.log1p(r["area_m2"]), r["compact"],
                np.median(near) if len(near) else np.nan,
                near.max() if len(near) else np.nan,
                r["cnbh_frac"],
            )
        return out

    idx = np.array([i for i, _ in known])
    X = features(idx, True)
    y = np.log(kh)
    # Group folds by 400 m cell so that close neighbours can't leak between train and test.
    groups = (kxy[:, 0] // 400).astype(int) * 100003 + (kxy[:, 1] // 400).astype(int)
    pred = np.zeros_like(y)
    for tr_i, te_i in GroupKFold(5).split(X, y, groups):
        m = HistGradientBoostingRegressor(max_depth=4, learning_rate=0.06, max_iter=260, random_state=7)
        m.fit(X[tr_i], y[tr_i])
        pred[te_i] = m.predict(X[te_i])
    ph, th = np.exp(pred), kh
    raw = np.nan_to_num(X[:, 0], nan=0.0)
    bands = {}
    for lo, hi in ((6, 30), (30, 60), (60, 120), (120, 700)):
        s_ = (th >= lo) & (th < hi)
        bands[f"{lo}-{hi}m"] = {"n": int(s_.sum()), "mae_m": round(float(np.abs(ph[s_] - th[s_]).mean()), 1)}
    report = {
        "n_validation": int(len(th)),
        "method": "5-fold spatially grouped cross-validation",
        "mae_m": round(float(np.abs(ph - th).mean()), 1),
        "median_abs_err_m": round(float(np.median(np.abs(ph - th))), 1),
        "spearman": round(float(np.corrcoef(ph.argsort().argsort(), th.argsort().argsort())[0, 1]), 3),
        "by_band": bands,
        "baseline_raw_cnbh_mae_m": round(float(np.abs(raw - th).mean()), 1),
    }
    print("height model, held-out:", report)
    final = HistGradientBoostingRegressor(max_depth=4, learning_rate=0.06, max_iter=260, random_state=7).fit(X, y)
    return final, features, report


def landuse_lookup():
    rows = read_json(WORK / "osm_landuse.json.gz")
    zones = []
    for x in rows:
        if "wkt" not in x:
            continue
        k = x["kind"]
        if k in ("residential", "commercial", "retail", "industrial", "university", "school", "college", "hospital", "military", "construction"):
            g = wkt.loads(x["wkt"])
            if g.is_empty:
                continue
            zones.append((k, x.get("name", ""), g))
    tree = STRtree([z[2] for z in zones])
    return zones, tree


def classify(r, zones, tree, centroid, h, area):
    t = r["tags"]
    b = str(t.get("building") or t.get("building:part") or "")
    amen = t.get("amenity", "")
    names = t.get("name", "")
    idx = tree.query(centroid, predicate="within")
    zone_kinds = {zones[i][0] for i in idx}
    zone_name = next((zones[i][1] for i in idx if zones[i][0] == "university"), "")

    declared = None
    if amen in ("university", "school", "college", "kindergarten") or b in ("university", "school", "college"):
        declared = "education"
    elif amen in ("hospital", "library", "theatre", "townhall", "public_building", "arts_centre", "clinic", "museum") or b in ("public", "civic", "government", "hospital", "stadium", "museum", "sports_hall") or t.get("tourism") == "museum":
        declared = "public"
    elif b in ("residential", "apartments", "house", "dormitory", "detached", "terrace"):
        declared = "residential"
    elif b in ("office",) or "office" in t:
        declared = "office"
    elif b in ("commercial", "retail", "hotel", "supermarket", "mall") or "shop" in t or t.get("tourism") == "hotel":
        declared = "commercial"
    elif b in ("industrial", "warehouse", "factory", "service"):
        declared = "industrial"
    # Two rules of this build's own make an office of what OSM doesn't call one: they're "rule", not "osm" (CONTEXT.md,
    # Provenance). Data built before this said "osm" for them; pipeline/02b_func_rule_ids.py lists those.
    if declared == "commercial" and b == "commercial" and h > 40:
        return "office", "rule", zone_name
    if re.search("大厦|中心|广场|金融|写字楼|总部", names) and h > 30 and declared in (None, "commercial"):
        return "office", "rule", zone_name
    if declared:
        return declared, "osm", zone_name

    if "university" in zone_kinds or "school" in zone_kinds or "college" in zone_kinds:
        return "education", "inferred", zone_name
    if "hospital" in zone_kinds:
        return "public", "inferred", zone_name
    if "industrial" in zone_kinds:
        return "industrial", "inferred", zone_name
    if "commercial" in zone_kinds or "retail" in zone_kinds:
        return ("office" if h > 30 else "commercial"), "inferred", zone_name
    if "residential" in zone_kinds:
        return "residential", "inferred", zone_name
    if area < 260 and h < 32:
        return "village", "inferred", zone_name
    if h > 60:
        return ("office" if area > 1100 else "residential"), "inferred", zone_name
    if area > 3500 and h < 22:
        return "industrial", "inferred", zone_name
    return "residential", "inferred", zone_name


def estimate_height(area, zone_kinds):
    """Last-resort rule, only for footprints with no height evidence."""
    if area < 45:
        return float(RNG.uniform(3.5, 7))
    if area < 260:                                                     # dense low-rise (urban village scale)
        return float(RNG.choice([9.9, 13.2, 16.5, 19.8, 23.1], p=[0.08, 0.17, 0.3, 0.3, 0.15]))
    if area < 900:
        return float(RNG.uniform(16, 34))
    if area < 3500:
        return float(RNG.uniform(14, 30))
    return float(RNG.uniform(10, 20))


def main():
    rows = load_footprints()
    dtm, tr = build_dtm()
    sample_ground(rows, dtm, tr)
    sample_cnbh(rows)
    model, features, calib = fit_height_model(rows)
    has_cnbh = [i for i, r in enumerate(rows) if not np.isnan(r["cnbh_p90"]) and not r["part"]]
    for i, h in zip(has_cnbh, np.exp(model.predict(features(has_cnbh, False)))):
        rows[i]["model_h"] = float(h)
    zones, ztree = landuse_lookup()

    # A dropped footprint is simply absent; sliver-sized ones add noise, not detail.
    out, counts = [], {}
    for r in rows:
        p = project(r["ll"])
        p = p.simplify(0.25, preserve_topology=True)
        if not p.is_valid:
            p = p.buffer(0)
        for q in polys(p):
            area = q.area
            if area < 12:
                continue
            ring_c = q.representative_point()
            lon, lat = to_geo(ring_c.x, ring_c.y)
            cen_ll = shapely.Point(lon, lat)
            t = r["tags"]
            h = parse_len(t.get("height"))
            src = "tagged"
            if t.get("name") in CURATED_HEIGHT:
                h, src = CURATED_HEIGHT[t["name"]], "curated"
            if h is None:
                lv = parse_len(t.get("building:levels"))
                if lv:
                    h, src = max(lv, 1) * FLOOR_M, "levels"
            if h is None and "model_h" in r:
                h, src = max(r["model_h"], 4.0), "model"
            if h is None:
                idx = ztree.query(cen_ll, predicate="within")
                h = estimate_height(area, {zones[i][0] for i in idx})
                src = "estimate"
            h = float(np.clip(h, 3, 620))
            minh = parse_len(t.get("min_height")) or 0.0
            func, func_src, zone_name = classify(r, zones, ztree, cen_ll, h, area)
            counts[src] = counts.get(src, 0) + 1
            ground = r["ground"]

            # Façade style
            z_uni = "大学" in zone_name or "学院" in zone_name
            if func == "education" and z_uni and h < 22:
                style = "brick"
            elif func == "village":
                style = "village"
            elif func == "industrial":
                style = "industrial"
            elif func in ("office",) and h > 28:
                style = "glass" if h > 55 or RNG.random() < 0.6 else "stone"
            elif func in ("commercial",):
                style = "retail" if h < 28 else "glass"
            elif func in ("public", "education"):
                style = "stone" if RNG.random() < 0.8 else "glass"
            else:
                style = "residential"

            out.append({
                "ref": r["ref"], "src": r["src"], "name": t.get("name", ""),
                "h": round(h, 1), "min_h": round(minh, 1), "h_src": src,
                "floors": max(1, int(round((h - minh) / FLOOR_M))),
                "ground": round(ground, 2),
                "func": func, "func_src": func_src, "zone": zone_name,
                "style": STYLE[style], "seed": int(RNG.integers(0, 65535)),
                "area": round(area, 1),
                "roof": t.get("roof:shape", ""), "part": bool(r["part"]),
                "rings": [list(q.exterior.coords)] + [list(i.coords) for i in q.interiors],
            })
    print("height sources:", counts)
    funcs = {}
    for b_ in out:
        funcs[b_["func"]] = funcs.get(b_["func"], 0) + 1
    print("functions:", funcs)
    hs = np.array([b_["h"] for b_ in out])
    print("height pcts 50/90/99/max", np.percentile(hs, [50, 90, 99]).round(1), hs.max())
    write_json(WORK / "buildings.json.gz", out, gz=True)
    write_json(WORK / "height_calibration.json", calib)
    write_json(OUT / "features/height_calibration.json", calib)   # the server reports this next to the model's numbers


if __name__ == "__main__":
    main()
