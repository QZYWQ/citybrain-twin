"""Shared geometry and vertical connectivity for rendered and simulated roads."""

from collections import defaultdict
import heapq
import math

import numpy as np


RAMP_GRADE = 0.055


def densify(xy, max_seg=28.0):
    out = [xy[0]]
    for p, q in zip(xy[:-1], xy[1:]):
        length = math.hypot(q[0] - p[0], q[1] - p[1])
        count = int(length // max_seg) + 1
        for i in range(1, count):
            fraction = i / count
            out.append((p[0] + (q[0] - p[0]) * fraction, p[1] + (q[1] - p[1]) * fraction))
        out.append(q)
    return np.asarray(out)


def section_nodes(section):
    return section.get("joins", section["nodes"])


def same_approach(deck, road):
    a, ia = deck
    b, ib = road
    ta, tb = a["tags"], b["tags"]
    if any(ta.get(k) and ta.get(k) == tb.get(k) for k in ("name", "ref")):
        return True
    if ta["highway"] != tb["highway"]:
        return False
    pa, qa = (a["xy"][0:2] if not ia else a["xy"][-1:-3:-1])
    pb, qb = (b["xy"][0:2] if not ib else b["xy"][-1:-3:-1])
    va, vb = np.subtract(qa, pa), np.subtract(qb, pb)
    return float(np.dot(va, vb)) < -0.92 * np.linalg.norm(va) * np.linalg.norm(vb)


def resolve_joins(sections):
    ends = defaultdict(list)
    for section in sections:
        section["joins"] = [None, None]
        for end, node in enumerate((section["nodes"][0], section["nodes"][-1])):
            ends[node].append((section, end))

    caps, edges = {}, defaultdict(list)
    for endpoints in ends.values():
        groups = defaultdict(list)
        elevated = any(s["deck"] for s, _ in endpoints)
        for section, end in endpoints:
            layer = section["layer"] if elevated else 0
            group = (section["is_tunnel"], layer, bool(section["deck"]))
            groups[group].append((section, end))

        driving = {
            group: [(s, end) for s, end in members if s["lanes"] and s["cls"] <= 6 and not s["is_tunnel"]]
            for group, members in groups.items()
        }
        bridges = [group for group, arms in driving.items() if group[2] and arms]
        ground = (False, 0, False)
        if len(bridges) == 1 and not driving.get(ground):
            same_layer = (False, bridges[0][1], False)
            if driving.get(same_layer):
                ground = same_layer
        ground_arms = driving.get(ground, [])
        joined = []
        if len(bridges) == 1 and ground_arms:
            bridge_arms = driving[bridges[0]]
            # A terminating bridge joins the ordinary road at its actual OSM
            # endpoint. A bridge continuing through a shared node needs a
            # matching road arm before the ground can anchor that endpoint.
            if len(bridge_arms) == 1 or any(
                same_approach(deck, road) for deck in bridge_arms for road in ground_arms
            ):
                joined = [ground, bridges[0]]
        elif len(bridges) == 2 and not ground_arms:
            arms = [arm for group in bridges for arm in driving[group]]
            # Adjacent layer tags can change along a ramp. Keep other mixed
            # junctions separate unless the source gives a single continuation.
            if len(arms) == 2 or len(arms) == 3 and all(s["tags"]["highway"].endswith("_link") for s, _ in arms):
                joined = bridges
        for group in joined[1:]:
            groups[joined[0]].extend(groups.pop(group))

        for group in groups.values():
            index = len(caps)
            cap = max(s["deck"] for s, _ in group)
            if any(not s["deck"] for s, _ in group):
                cap = 0.0
            caps[index] = cap
            for section, end in group:
                section["joins"][end] = index

    # Bound each endpoint by every connected approach, starting at the existing
    # ground anchors and each span's nominal deck. The same height then serves
    # all arms of the group, without a short span independently clipping its tip.
    for section in sections:
        if not section["deck"]:
            continue
        a, b = section["joins"]
        length = sum(math.dist(p, q) for p, q in zip(section["xy"][:-1], section["xy"][1:]))
        rise = RAMP_GRADE * length
        edges[a].append((b, rise))
        edges[b].append((a, rise))
    queue = [(cap, node) for node, cap in caps.items()]
    heapq.heapify(queue)
    while queue:
        height, node = heapq.heappop(queue)
        if height != caps[node]:
            continue
        for target, rise in edges[node]:
            if height + rise < caps[target]:
                caps[target] = height + rise
                heapq.heappush(queue, (caps[target], target))
    for section in sections:
        a, b = section["joins"]
        section["z0"], section["z1"] = caps[a], caps[b]

    # Off-network service bridges have no vehicle grade constraint in the
    # simulation. Preserve their existing grade separation where an entire
    # bridge group is outside the simulated carriageway network.
    elevated_at = defaultdict(list)
    nominal_at = defaultdict(float)
    grade_at = set()
    bridge_sections = {}
    for i, section in enumerate(sections):
        nodes = (section["nodes"][0], section["nodes"][-1])
        if section["deck"]:
            bridge_sections[i] = section
            for join, node in zip(section["joins"], nodes):
                elevated_at[join].append(i)
                nominal_at[node] = max(nominal_at[node], section["deck"])
        elif not section["is_tunnel"]:
            grade_at.update(nodes)

    unchecked = set(bridge_sections)
    while unchecked:
        first = unchecked.pop()
        component, frontier = [first], [first]
        while frontier:
            section = bridge_sections[frontier.pop()]
            for join in section["joins"]:
                for neighbor in elevated_at[join]:
                    if neighbor in unchecked:
                        unchecked.remove(neighbor)
                        frontier.append(neighbor)
                        component.append(neighbor)
        if any(bridge_sections[i]["cls"] <= 5 for i in component):
            continue
        for i in component:
            section = bridge_sections[i]
            nodes = section["nodes"]
            section["off_network_bridge"] = True
            section["z0"], section["z1"] = [
                0.0 if node in grade_at else nominal_at[node] for node in (nodes[0], nodes[-1])
            ]


def deck_offsets(section, stations):
    if not section["deck"]:
        return np.zeros_like(stations)
    z0, z1 = section["z0"], section["z1"]
    length = stations[-1]
    cap = section["deck"] if section.get("off_network_bridge") else max(section["deck"], z0, z1)
    return np.minimum(cap, np.minimum(z0 + RAMP_GRADE * stations, z1 + RAMP_GRADE * (length - stations)))


def stations_for(points):
    return np.r_[0, np.cumsum(np.hypot(*np.diff(points, axis=0).T))]


def bridge_points(section):
    spacing = 28.0 if section.get("off_network_bridge") else 8.0
    points = densify(section["xy"], spacing)
    return points[np.r_[True, np.hypot(*np.diff(points, axis=0).T) > 0.01]]


def bridge_profile(section, ground, points):
    stations = stations_for(points)
    lift = 0.14 + (9 - section["cls"]) * 0.012 if section.get("off_network_bridge") else 0.2
    return ground.h(points[:, 0], points[:, 1]) + lift + deck_offsets(section, stations)
