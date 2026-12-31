"""Step 10: what the traffic simulation runs on (ADR-0015). Rule-based and labelled as simulated: no traffic data is implied.

Real inputs: the road graph, its lane counts, and where OSM says the signals are. Junctions of two major roads that OSM has no
signal for get one by rule, and each controller records which it was.

Output: data/traffic/net.bin (Float32 x, y, z runs), data/traffic/net.json
  links: one per direction of travel. a = first point, n = points, lanes, lw = lane width, off = offset of the first lane from
         the centre line (to the right of travel), cls, v = free speed, stop = where to stop on red (m along), sig, phase, next,
         j0, j1 = the Junction Box at its start and end (-1 where the road simply carries on), out = where it leaves the box at
         its start, in = where it enters the box at its end (m along). A link with j0 == j1 lies inside one box.
  boxes: Junction Boxes. x, y, z = centre (scene), r = reach. Movements through a box are worked out by the sim (ADR-0022)
  signals: controllers. x, y, z, src, cycle, offset, split = green seconds per phase
  heads: one per signalled approach, for drawing. x, y, z, h = heading faced, arm, sig, phase
  walks: one per side of a road. a, n, cornerEnd, cornerStart, cross, sec
  crossings: a, b = points of a zebra, sig, phase = the phase whose cars it crosses, j = its box
  walks also carry j = [box at start, box at end], for the corners people cross on foot
"""
from collections import defaultdict

import numpy as np
import shapely
from scipy.spatial import cKDTree

from common import OUT, WORK, load_crop, read_json, write_json
from groundmodel import GroundModel
from road_profile import bridge_points, bridge_profile, section_nodes, stations_for
from streetnodes import street_nodes

SPEED = {0: 22.0, 1: 18.0, 2: 15.0, 3: 12.5, 4: 10.5, 5: 7.5}
SIDEWALK = {1: 2.2, 2: 3.5, 3: 3.2, 4: 2.8, 5: 2.0}
CLUSTER = 42.0              # junction nodes this close work as one junction
SIGNAL_REACH = 38.0         # how far an OSM signal may sit from the junction it controls
YELLOW = 3.0
ALL_RED = 2.0
BOX_MARGIN = 6.6            # from the edge of the crossing road to the stop line: room for the zebra in front of it
LANE_MIN = 2.9              # m: a bus is 2.5 m wide
LANE_CLEAR = 2.75           # lane centres closer than this can't both hold a bus: where two approaches meet, the box starts


def resample(xy, step):
    xy = np.asarray(xy, float)
    seg = np.hypot(*np.diff(xy, axis=0).T)
    keep = np.r_[True, seg > 1e-3]
    xy = xy[keep]
    if len(xy) < 2:
        return None, None
    cum = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
    L = cum[-1]
    if L < 2:
        return None, None
    n = max(2, int(L / step) + 1)
    d = np.linspace(0, L, n)
    return np.column_stack([np.interp(d, cum, xy[:, 0]), np.interp(d, cum, xy[:, 1])]), d


def road_height(s, gm, xy, d, forward):
    if not s["deck"]:
        return gm.h(xy[:, 0], xy[:, 1]) + 0.2
    points = bridge_points(s)
    heights = bridge_profile(s, gm, points)
    stations = stations_for(points if forward else points[::-1])
    return np.interp(d * (stations[-1] / d[-1]), stations, heights if forward else heights[::-1])


def normals(xy):
    t = np.gradient(xy, axis=0)
    t /= np.maximum(np.hypot(t[:, 0], t[:, 1])[:, None], 1e-6)
    return np.column_stack([t[:, 1], -t[:, 0]])          # to the right of travel, in map coordinates (x east, y north)


def heading(xy):
    v = xy[-1] - xy[-min(len(xy), 3)]
    return float(np.arctan2(v[1], v[0]))


def main():
    gm = GroundModel()
    crop = load_crop()
    inner = crop.buffer(-3.0)
    sections = read_json(WORK / "road_sections.json.gz")

    # Every road that touches a junction counts for how far its markings stop short, exactly as 04_ground.py paints them.
    at_node = defaultdict(list)
    for s in sections:
        if s["cls"] <= 6:
            at_node[section_nodes(s)[0]].append(s)
            at_node[section_nodes(s)[1]].append(s)

    def cut(s, n):
        others = [o for o in at_node.get(n, []) if o is not s]
        return max((o["width"] / 2 for o in others), default=0.0) + (1.5 if others else 0.0)

    usable = [s for s in sections if s["cls"] <= 5 and not s["tunnel"] and len(s["xy"]) >= 2 and inner.contains(shapely.LineString(s["xy"]))]
    node_xy, node_height = {}, {}
    for s in usable:
        node_xy[section_nodes(s)[0]] = s["xy"][0]
        node_xy[section_nodes(s)[1]] = s["xy"][-1]

        for n, position, lift in zip(section_nodes(s), (s["xy"][0], s["xy"][-1]), (s["z0"], s["z1"])):
            node_height[n] = float(gm.h(*position)[0]) + lift

    # ---- Links
    pts, links, link_pts = [], [], []
    n_pts = 0
    for i, s in enumerate(usable):
        lanes_total = max(1, s["lanes"])
        direction = s.get("direction", int(s["oneway"]))
        for forward in (True, False):
            if direction and forward != (direction > 0):
                continue
            raw = s["xy"] if forward else s["xy"][::-1]
            xy, d = resample(raw, 4.0)          # fine enough that a sharp bend keeps its shape: cars ride the real road
            if xy is None:
                continue
            z = road_height(s, gm, xy, d, forward)
            p = np.column_stack([xy[:, 0], z, -xy[:, 1]]).astype(np.float32)
            lanes = lanes_total if s["oneway"] else max(1, lanes_total // 2)
            # OSM's lane count and the drawn width don't always agree. Lanes are what fits the width, at least LANE_MIN each,
            # so two vehicles side by side never touch.
            per_dir = s["width"] / lanes_total * lanes
            lanes = max(1, min(lanes, int(per_dir / LANE_MIN)))
            lw = per_dir / lanes
            off = -(lanes - 1) / 2 * lw if s["oneway"] else lw / 2
            start, end = (section_nodes(s)[0], section_nodes(s)[1]) if forward else (section_nodes(s)[1], section_nodes(s)[0])
            n0, n1 = s["nodes"] if forward else s["nodes"][::-1]
            link_pts.append(p)
            links.append({
                # A link is its OSM way between its two nodes, wherever the crop puts it in the list (T12).
                "way": s["way"], "n0": n0, "n1": n1,
                "a": n_pts, "n": len(p), "len": round(float(d[-1]), 2), "lanes": lanes, "lw": round(lw, 2), "off": round(off, 2),
                "cls": s["cls"], "v": SPEED[s["cls"]], "from": start, "to": end, "sec": i, "stop": None, "sig": -1, "phase": 0,
                "cut": round(cut(s, end), 2), "cut0": round(cut(s, start), 2), "head": heading(xy), "next": [],
            })
            pts.append(p)
            n_pts += len(p)
    out_of = defaultdict(list)
    for k, l in enumerate(links):
        out_of[l["from"]].append(k)
    for k, l in enumerate(links):
        options = out_of.get(l["to"], [])
        forward_opts = [o for o in options if links[o]["sec"] != l["sec"]]
        # A dead end wide enough turns round; anywhere else, nobody makes a U-turn. A narrow one is the end of the line: a car
        # there gives up and reappears elsewhere, out of sight (a lorry turning in a lane would swing over the sidewalk).
        wide = usable[l["sec"]]["width"] >= 9.0
        l["next"] = forward_opts or ([o for o in options] if wide else [])

    # ---- Junction Boxes (ADR-0022): every node where the road doesn't simply carry on, with nodes joined by a link too short to
    # hold a bus between stop lines merged into one box. Cars are admitted to a box only on a path that conflicts with nobody in it.
    secs_at = defaultdict(list)
    for s in usable:
        secs_at[section_nodes(s)[0]].append(s)
        secs_at[section_nodes(s)[1]].append(s)

    def per_dir(s):
        return max(1, s["lanes"]) if s["oneway"] else max(1, max(1, s["lanes"]) // 2)

    def end_dir(s, n):
        xy = np.asarray(s["xy"], float)
        v = xy[1] - xy[0] if section_nodes(s)[0] == n else xy[-2] - xy[-1]          # pointing away from n
        return v / max(np.hypot(*v), 1e-6)

    def is_box(n):
        ss = secs_at[n]
        if len(ss) != 2:
            return True
        a, b = ss
        # A road that bends here (over 12°) is a box too: lanes either side of a bend don't line up, and a long vehicle cuts it.
        bent = float(np.dot(end_dir(a, n), end_dir(b, n))) > -np.cos(np.radians(12))
        return a["oneway"] != b["oneway"] or per_dir(a) != per_dir(b) or bent

    def lane_samples(k):
        l = links[k]
        p = link_pts[k]
        seg = np.hypot(*np.diff(p[:, [0, 2]], axis=0).T)
        cum = np.r_[0, np.cumsum(seg)]
        d = np.linspace(0, cum[-1], max(2, int(cum[-1] / 3.0) + 1))
        x = np.interp(d, cum, p[:, 0]); z = np.interp(d, cum, p[:, 2])
        tx, tz = np.gradient(x), np.gradient(z)
        n = np.maximum(np.hypot(tx, tz), 1e-6)
        rx, rz = -tz / n, tx / n                     # to the right of travel, scene x, z
        lat = l["off"] + np.arange(l["lanes"]) * l["lw"]
        return d, x[:, None] + rx[:, None] * lat, z[:, None] + rz[:, None] * lat

    samples = {}
    trees = {}

    def lane_tree(k):
        if k not in trees:
            if k not in samples:
                samples[k] = lane_samples(k)
            _, X, Z = samples[k]
            trees[k] = cKDTree(np.column_stack([X.ravel(), Z.ravel()]))
        return trees[k]

    all_lanes, all_owner, all_s = [], [], []
    for k in range(len(links)):
        samples[k] = lane_samples(k)
        d, X, Z = samples[k]
        all_lanes.append(np.column_stack([X.ravel(), Z.ravel()]))
        all_owner.append(np.full(X.size, k))
        all_s.append(np.repeat(d, X.shape[1]))
    all_lanes = np.vstack(all_lanes); all_owner = np.concatenate(all_owner); all_s = np.concatenate(all_s)
    global_tree = cKDTree(all_lanes)

    forced, joins = set(), set()
    for rnd in range(10):
        box_nodes = [n for n in secs_at if is_box(n) or n in forced]
        bidx = {n: i for i, n in enumerate(box_nodes)}
        bparent = list(range(len(box_nodes)))

        def bfind(a):
            while bparent[a] != a:
                bparent[a] = bparent[bparent[a]]
                a = bparent[a]
            return a

        for l in links:
            a, b = l["from"], l["to"]
            if a in bidx and b in bidx and l["len"] < l["cut0"] + l["cut"] + 2 * BOX_MARGIN + 14.0:
                bparent[bfind(bidx[a])] = bfind(bidx[b])
        for a, b in joins:
            if a in bidx and b in bidx:
                bparent[bfind(bidx[a])] = bfind(bidx[b])
        roots = {}
        for i in range(len(box_nodes)):
            roots.setdefault(bfind(i), []).append(box_nodes[i])
        box_of = {}
        members_of = []
        for members in roots.values():
            for n in members:
                box_of[n] = len(members_of)
            members_of.append(members)
        for l in links:
            l["j0"] = box_of.get(l["from"], -1)
            l["j1"] = box_of.get(l["to"], -1)
            inside = l["j0"] >= 0 and l["j0"] == l["j1"]
            l["out"] = 0.0 if l["j0"] < 0 or inside else round(min(l["cut0"] + BOX_MARGIN, l["len"] * 0.5), 2)
            l["in"] = l["len"] if l["j1"] < 0 or inside else round(max(l["len"] - l["cut"] - BOX_MARGIN, l["out"] + 1.0, l["len"] * 0.5), 2)

        # Roads meeting at a shallow angle (slip roads, merges, forks) touch long before the node. The box reaches back along an
        # approach to where its lanes first come within LANE_CLEAR of another road's lanes at the same box, and forward along an
        # exit to where they last do, so nobody waits or drives outside the box beside someone they could touch.
        at_box = defaultdict(list)
        for k, l in enumerate(links):
            for j in {l["j0"], l["j1"]}:
                if j >= 0:
                    at_box[j].append(k)
        grow = 0
        for j, ks in at_box.items():
            for k in ks:
                l = links[k]
                if l["j0"] == l["j1"]:
                    continue
                if k not in samples:
                    samples[k] = lane_samples(k)
                d, X, Z = samples[k]
                lane_pts = np.column_stack([X.ravel(), Z.ravel()])
                close = np.zeros(len(d), bool)
                for o in ks:
                    if o == k or links[o]["sec"] == l["sec"]:
                        continue
                    dist, _ = lane_tree(o).query(lane_pts)
                    close |= (dist.reshape(X.shape) < LANE_CLEAR).any(axis=1)
                if not close.any():
                    continue
                if l["j1"] == j:
                    l["in"] = round(min(l["in"], max(float(d[close].min()) - 2.0, 1.0)), 2)
                if l["j0"] == j:
                    l["out"] = round(max(l["out"], min(float(d[close].max()) + 2.0, l["len"] - 1.0)), 2)
        # Where an approach can't hold a waiting bus before its stop line, the box takes in the node behind it, and the road
        # behind becomes the approach. Likewise past an exit. Repeat until every approach and exit has room.
        for l in links:
            if l["j0"] >= 0 and l["j0"] == l["j1"]:
                continue
            room = l["in"] - l["out"]
            if l["j1"] >= 0 and l["j0"] != l["j1"] and room < 14.0:
                forced.update((l["from"], l["to"]))
                joins.add((l["from"], l["to"]))
                grow += 1
            elif l["j0"] >= 0 and l["j1"] < 0 and room < 14.0:
                forced.update((l["from"], l["to"]))
                joins.add((l["from"], l["to"]))
                grow += 1
        if not grow:
            break
        print(f"box growth round {rnd}: {grow} links absorbed")

    # Two one-way roads drawn on top of each other (a divided road mapped as two ways a metre or two apart) would run their
    # traffic head-on through each other. Where opposite-way lanes touch on open road, each road gives up its inside lane,
    # keeping its kerb where it is, until the lanes are LANE_MIN apart; a road down to one lane moves it over by up to 1.5 m.
    # Roads at different heights (a flyover) don't touch.
    def ys(k):
        p = link_pts[k]
        seg = np.hypot(*np.diff(p[:, [0, 2]], axis=0).T)
        cum = np.r_[0, np.cumsum(seg)]
        return np.interp(samples[k][0], cum, p[:, 1])

    moved_by = defaultdict(float)
    for rnd in range(8):
        shift = defaultdict(float)
        for k, l in enumerate(links):
            if l["j0"] >= 0 and l["j0"] == l["j1"]:
                continue
            d, X, Z = samples[k]
            keep = (d > l["out"] + 1) & (d < l["in"] - 1)
            if not keep.any():
                continue
            yk = np.repeat(ys(k)[keep], X.shape[1])
            pts_k = np.column_stack([X[keep].ravel(), Z[keep].ravel()])
            for i, hits in enumerate(global_tree.query_ball_point(pts_k, LANE_MIN)):
                for h in hits:
                    o = int(all_owner[h])
                    if o == k or links[o]["sec"] == l["sec"] or o in l["next"] or k in links[o]["next"]:
                        continue
                    if np.cos(links[o]["head"] - l["head"]) > -0.5:
                        continue
                    oy = np.interp(all_s[h], samples[o][0], ys(o))
                    if abs(oy - yk[i]) > 2.5:
                        continue
                    gap = float(np.hypot(*(pts_k[i] - all_lanes[h])))
                    shift[k] = max(shift[k], (LANE_MIN - gap) / 2 + 0.05)
        if not shift:
            break
        shift = {k: v for k, v in shift.items() if links[k]["lanes"] > 1 or moved_by[k] < 1.5}
        if not shift:
            break
        for k, v in shift.items():
            l = links[k]
            if l["lanes"] > 1:
                l["lanes"] -= 1
                l["off"] = round(l["off"] + l["lw"], 2)
            else:
                v = min(v, 1.5 - moved_by[k])
                moved_by[k] += v
                l["off"] = round(l["off"] + v, 2)
            samples[k] = lane_samples(k)
        all_lanes = np.vstack([np.column_stack([samples[k][1].ravel(), samples[k][2].ravel()]) for k in range(len(links))])
        all_owner = np.concatenate([np.full(samples[k][1].size, k) for k in range(len(links))])
        all_s = np.concatenate([np.repeat(samples[k][0], samples[k][1].shape[1]) for k in range(len(links))])
        global_tree = cKDTree(all_lanes)
        print(f"head-on lanes moved apart, round {rnd}: {len(shift)} links")

    # Report: lanes of two roads that touch on open road, outside any box (data where two carriageways are drawn too close).
    touch = set()
    for k, l in enumerate(links):
        if l["j0"] >= 0 and l["j0"] == l["j1"]:
            continue
        d, X, Z = samples[k]
        keep = (d > l["out"] + 1) & (d < l["in"] - 1)
        if not keep.any():
            continue
        yk = np.repeat(ys(k)[keep], X.shape[1])
        for i, hits in enumerate(global_tree.query_ball_point(np.column_stack([X[keep].ravel(), Z[keep].ravel()]), LANE_CLEAR)):
            for h in hits:
                o = int(all_owner[h])
                if o != k and links[o]["sec"] != l["sec"] and o not in l["next"] and k not in links[o]["next"]:
                    if abs(np.interp(all_s[h], samples[o][0], ys(o)) - yk[i]) <= 2.5:
                        touch.add((min(k, o), max(k, o)))
    anti = sum(1 for a, b in touch if np.cos(links[a]["head"] - links[b]["head"]) < -0.5)
    print(f"link pairs whose lanes touch on open road at the same height: {len(touch)} ({anti} head-on)")

    boxes = []
    for members in members_of:
        xy = np.array([node_xy[n] for n in members])
        c = xy.mean(axis=0)
        reach = float(np.max(np.hypot(*(xy - c).T))) if len(xy) > 1 else 0.0
        z0 = float(np.mean([node_height[n] for n in members]))
        boxes.append({"x": round(float(c[0]), 2), "y": round(z0, 2), "z": round(float(-c[1]), 2), "r": round(reach + 20.0, 1)})
    for l in links:
        if l["j0"] >= 0 and l["j0"] == l["j1"]:
            l["in"], l["out"] = l["len"], 0.0

    # ---- Junctions, clustered: a dual carriageway crossing is several OSM nodes, and one set of lights
    deg = defaultdict(set)
    for s in usable:
        deg[section_nodes(s)[0]].add(s["way"])
        deg[section_nodes(s)[1]].add(s["way"])
    junctions = [n for n, ways in deg.items() if len(ways) >= 2]
    jxy = np.array([node_xy[n] for n in junctions])
    tree = cKDTree(jxy)
    parent = list(range(len(junctions)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b in tree.query_pairs(CLUSTER):
        if abs(node_height[junctions[a]] - node_height[junctions[b]]) <= 2.5:
            parent[find(a)] = find(b)
    clusters = defaultdict(list)
    for i in range(len(junctions)):
        clusters[find(i)].append(i)

    # OSM signals mark a junction; a junction of two major roads gets one by rule if OSM has none.
    osm = street_nodes()
    sig_pts = np.array([to for to in osm["traffic_signals"]]) if osm["traffic_signals"] else np.zeros((0, 2))
    has_osm = np.zeros(len(junctions), bool)
    if len(sig_pts):
        near = tree.query_ball_point(sig_pts, SIGNAL_REACH)
        for lst in near:
            for j in lst:
                has_osm[j] = True

    signals, heads, crossings = [], [], []
    rng = np.random.default_rng(1010)

    arrivals = defaultdict(list)
    for k, l in enumerate(links):
        arrivals[l["to"]].append(k)

    for members in clusters.values():
        nodes = [junctions[i] for i in members]
        inside = set(nodes)
        incoming = [k for n in nodes for k in arrivals.get(n, []) if links[k]["from"] not in inside]
        if len(incoming) < 3:
            continue
        osm_here = any(has_osm[i] for i in members)
        major = sum(1 for k in incoming if links[k]["cls"] <= 3)
        if not osm_here and major < 3:
            continue
        # Two phases, by axis, taken from the busiest approach.
        lead = max(incoming, key=lambda k: (links[k]["lanes"], -links[k]["cls"]))
        axis = links[lead]["head"]
        phases = {k: 0 if abs(np.cos(links[k]["head"] - axis)) >= 0.707 else 1 for k in incoming}
        if len(set(phases.values())) < 2:
            continue
        sid = len(signals)
        c = jxy[members].mean(axis=0)
        z0 = float(np.mean([node_height[n] for n in nodes]))
        green_main = 26.0 if links[lead]["cls"] <= 3 else 20.0
        green_side = 16.0
        cycle = green_main + green_side + 2 * (YELLOW + ALL_RED)
        signals.append({
            "x": round(float(c[0]), 1), "y": round(float(c[1]), 1), "z": round(z0, 2), "src": "osm" if osm_here else "rule",
            "cycle": cycle, "offset": round(float(rng.random() * cycle), 1), "split": [green_main, green_side],
        })
        for k, ph in phases.items():
            l = links[k]
            l["sig"], l["phase"] = sid, ph
            l["stop"] = l["in"]
            # Mast on the right of the approach, arm reaching over its lanes.
            p = link_pts[k]
            f = l["stop"] / max(l["len"], 1e-6) * (len(p) - 1)
            i0 = min(int(f), len(p) - 2)
            q = p[i0] + (p[i0 + 1] - p[i0]) * (f - i0)
            right = np.array([np.sin(l["head"]), np.cos(l["head"])])        # scene x, z, to the right of travel
            edge = l["off"] + (l["lanes"] - 0.5) * l["lw"] + 1.0
            base = [float(q[0] + right[0] * edge), float(q[2] + right[1] * edge)]
            heads.append({
                "x": round(base[0], 2), "y": round(float(q[1] - 0.2), 2), "z": round(base[1], 2), "h": round(float(l["head"]), 3),
                "arm": round(float(l["lanes"] * l["lw"]), 2), "sig": sid, "phase": ph,
            })

    # ---- Sidewalks and zebras
    walk_pts, walks = [], []
    n_w = 0
    building_tree = shapely.STRtree([shapely.Polygon(b["ring"]) for b in read_json(OUT / "features" / "buildings.json")])
    # Carriageways, so a sidewalk drawn on the median side of a divided road (which is someone else's lanes) is left out.
    carriage = [(k, shapely.LineString(s["xy"]).buffer(s["width"] / 2 + 1.2, cap_style="flat")) for k, s in enumerate(sections)
                if s["cls"] <= 6 and not s.get("tunnel") and len(s["xy"]) >= 2]
    carriage_tree = shapely.STRtree([g for _, g in carriage])
    carriage_sec = [id(sections[k]) for k, _ in carriage]
    walk_lines = []
    by_end = defaultdict(list)                 # junction node -> (walk, end)
    sec_walks = defaultdict(dict)
    for i, s in enumerate(usable):
        sw = SIDEWALK.get(s["cls"], 0)
        if not sw or s["deck"] > 0:
            continue
        xy, d = resample(s["xy"], 4.0)
        if xy is None or d[-1] < 12:
            continue
        nrm = normals(xy)
        for side in (1, -1):
            wxy = xy + nrm * side * (s["width"] / 2 + sw / 2)
            line = shapely.LineString(wxy)
            if not inner.contains(line):
                continue
            hit = building_tree.query(shapely.points(wxy), predicate="within")
            if len(hit[0]) > len(wxy) * 0.2:
                continue                          # OSM footprints sometimes overlap the sidewalk: nobody walks through a wall
            z = gm.h(wxy[:, 0], wxy[:, 1]) + 0.04
            p = np.column_stack([wxy[:, 0], z, -wxy[:, 1]]).astype(np.float32)
            w = len(walks)
            # People turn the corner where the sidewalk meets the crossing road's, not out in the middle of the junction.
            # Set back from the junction, so a waiting person stands clear of where vehicles turn the corner.
            t0, t1 = (c + 2.0 if c > 0 else (6.0 if len(at_node[n]) == 1 else 0.0)
                      for c, n in ((cut(s, section_nodes(s)[0]), section_nodes(s)[0]), (cut(s, section_nodes(s)[1]), section_nodes(s)[1])))
            if t0 + t1 > d[-1] - 4:
                continue
            # Nobody walks within reach of someone else's lanes: trim the ends back to where the sidewalk is clear of them, and
            # leave out a sidewalk that runs over another road part way along.
            pi, gi = carriage_tree.query(shapely.points(wxy), predicate="within")
            hit = np.zeros(len(wxy), bool)
            for a, g in zip(pi, gi):
                if carriage_sec[g] != id(s):
                    hit[a] = True
            # Its own road too, on the inside of a sharp bend, where a line kept a fixed distance off the centre crosses it.
            own = shapely.LineString(s["xy"]).buffer(s["width"] / 2 + 0.3, cap_style="flat")
            hit |= shapely.contains_xy(own, wxy[:, 0], wxy[:, 1])
            mid = d[-1] / 2
            if hit[d < mid].any():
                t0 = max(t0, float(d[(d < mid) & hit].max()) + 4.0)
            if hit[d >= mid].any():
                t1 = max(t1, d[-1] - float(d[(d >= mid) & hit].min()) + 4.0)
            if t0 + t1 > d[-1] - 15:                # too short to walk along: people only turned round on it
                continue
            inner_pts = shapely.points(wxy[(d >= t0) & (d <= d[-1] - t1)])
            # Two roads side by side can put their sidewalks on top of each other: the first one drawn stays.
            if walk_lines:
                near = shapely.STRtree(walk_lines).query(inner_pts, predicate="dwithin", distance=1.0)
                if len(set(near[0].tolist())) > 0.25 * len(inner_pts):
                    continue
            walk_lines.append(shapely.LineString(wxy))
            walks.append({"way": s["way"], "n0": s["nodes"][0], "n1": s["nodes"][1], "a": n_pts + n_w, "n": len(p), "len": round(float(d[-1]), 2), "sec": i, "side": side, "cornerEnd": -1, "cornerStart": -1, "cross": [-1, -1],
                          "j": [box_of.get(section_nodes(s)[0], -1), box_of.get(section_nodes(s)[1], -1)], "t": [round(t0, 2), round(float(d[-1]) - t1, 2)]})
            walk_pts.append(p)
            n_w += len(p)
            sec_walks[i][side] = w
            by_end[section_nodes(s)[0]].append((w, 0))
            by_end[section_nodes(s)[1]].append((w, 1))
    wp = np.vstack(walk_pts) if walk_pts else np.zeros((0, 3), np.float32)

    def end_of(w, e):
        a = walks[w]["a"] - n_pts
        pts = wp[a:a + walks[w]["n"]]
        seg = np.hypot(pts[1:, 0] - pts[:-1, 0], pts[1:, 2] - pts[:-1, 2])
        cum = np.r_[0, np.cumsum(seg)]
        at = walks[w]["t"][e]
        return np.array([np.interp(at, cum, pts[:, i]) for i in range(3)], np.float32)

    # Turning the corner: from a walk's end to the nearest other walk's end at the same junction, if it's really that corner.
    for n, ends in by_end.items():
        for w, e in ends:
            p = end_of(w, e)
            best, bd = None, 24.0
            for w2, e2 in ends:
                if walks[w2]["sec"] == walks[w]["sec"]:
                    continue
                q = end_of(w2, e2)
                dd = float(np.hypot(p[0] - q[0], p[2] - q[2]))
                if dd < bd:
                    best, bd = (w2, e2), dd
            if best:
                walks[w]["cornerEnd" if e == 1 else "cornerStart"] = [best[0], best[1]]

    # A corner that crosses a road outside the box there (the lanes queueing at a stop line, or a road that isn't part of the
    # box) isn't a corner but a crossing nobody controls: people turn back instead.
    def lane_owner_near(p, q):
        n = max(2, int(np.hypot(q[0] - p[0], q[2] - p[2]) / 0.5) + 1)
        seg = np.column_stack([np.linspace(p[0], q[0], n), np.linspace(p[2], q[2], n)])
        return {(int(all_owner[h]), float(all_s[h])) for hits in global_tree.query_ball_point(seg, 2.4) for h in hits}

    dropped = 0
    for w in range(len(walks)):
        for e, key in ((1, "cornerEnd"), (0, "cornerStart")):
            c = walks[w][key]
            if not isinstance(c, list):
                continue
            j = walks[w]["j"][e]
            bad = False
            for o, at in lane_owner_near(end_of(w, e), end_of(c[0], c[1])):
                lo = links[o]
                inside = j >= 0 and ((lo["j0"] == j and lo["j1"] == j) or (lo["j1"] == j and at >= lo["in"] - 1) or (lo["j0"] == j and at <= lo["out"] + 1))
                if not inside:
                    bad = True
                    break
            if bad:
                walks[w][key] = -1
                dropped += 1
    print(f"corners dropped for crossing a road outside its box: {dropped}")

    # A zebra crosses a road at a signalled approach, just inside its stop line, and joins the two sidewalks.
    for k, l in enumerate(links):
        if l["sig"] < 0:
            continue
        s = usable[l["sec"]]
        walks_here = sec_walks.get(l["sec"], {})
        if len(walks_here) < 2:
            continue
        forward = l["from"] == section_nodes(s)[0]
        along = l["len"] - l["cut"] - 2.7 if forward else l["cut"] + 2.7
        if not 0 < along < l["len"]:
            continue
        ends = []
        for side, w in walks_here.items():
            a = walks[w]["a"] - n_pts
            f = along / max(walks[w]["len"], 1e-6) * (walks[w]["n"] - 1)
            f = min(max(f, 0), walks[w]["n"] - 1.001)
            i0 = int(f)
            q = wp[a + i0] + (wp[a + i0 + 1] - wp[a + i0]) * (f - i0)
            ends.append((w, along, q + np.array([0, 0.2, 0], np.float32)))   # the road stands a little above the ground
        cid = len(crossings)
        crossings.append({
            "a": [round(float(v), 2) for v in ends[0][2]], "b": [round(float(v), 2) for v in ends[1][2]],
            "wa": ends[0][0], "wb": ends[1][0], "at": round(along, 2), "sig": l["sig"], "phase": l["phase"], "j": l["j1"],
        })
        # Which end of the walk this zebra is near.
        e = 1 if forward else 0
        walks[ends[0][0]]["cross"][e] = cid
        walks[ends[1][0]]["cross"][e] = cid

    (OUT / "traffic").mkdir(parents=True, exist_ok=True)
    allp = np.vstack(pts + [wp]).astype(np.float32)
    (OUT / "traffic" / "net.bin").write_bytes(allp.tobytes())
    for l in links:
        del l["from"], l["to"], l["cut"], l["cut0"], l["sec"], l["head"]
    write_json(OUT / "traffic" / "net.json", {
        "note": "Simulated traffic on the real road graph. No traffic data is implied.",
        "links": links, "signals": signals, "heads": heads, "walks": walks, "crossings": crossings, "boxes": boxes,
    })
    sizes = np.bincount([box_of[n] for n in box_nodes])
    print(f"boxes {len(boxes)} (largest {int(sizes.max())} nodes, {int((sizes > 4).sum())} over 4)")
    print(f"links {len(links)}, points {len(allp)}, signals {len(signals)} ({sum(1 for s in signals if s['src'] == 'osm')} from OSM), "
          f"heads {len(heads)}, walks {len(walks)}, crossings {len(crossings)}")


if __name__ == "__main__":
    main()
