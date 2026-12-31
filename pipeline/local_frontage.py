"""The one browser-reproduced T07 frontage correction, in Scene Frame metres.

Synthetic route adjustment around buildings 3078 / 3035; not a general collider.
The upstream OSM geometry remains in data-work/osm_roads.json.gz.
"""

def adjust_frontage(xy, spec):
    def smooth(t):
        t = max(0.0, min(1.0, t))
        return t * t * (3 - 2 * t)

    def target_z(x):
        points = spec["target"]
        if x <= points[0][0]:
            return points[0][1]
        for a, b in zip(points[:-1], points[1:]):
            if x <= b[0]:
                return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])
        return points[-1][1]

    out = []
    x0, x1, x2, x3 = spec["x"]
    for x, north in xy:
        z = -north
        nearest = None
        if x0 <= x <= x3:
            for a, b in zip(spec["centre"][:-1], spec["centre"][1:]):
                if not min(a[0], b[0]) <= x <= max(a[0], b[0]) or abs(b[0] - a[0]) < 0.001:
                    continue
                t = (x - a[0]) / (b[0] - a[0])
                cz = a[1] + (b[1] - a[1]) * t
                d = abs(z - cz)
                if nearest is None or d < nearest[0]:
                    nearest = (d, cz)
        if nearest is not None and nearest[0] <= 8:
            z += max(0, target_z(x) - nearest[1]) * smooth((x - x0) / (x1 - x0)) * smooth((x3 - x) / (x3 - x2))
        out.append((x, -z))
    return out
