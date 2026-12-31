"""Step 7: Canton Tower as a Hero Model, derived from its real geometry.

OSM traces the tower in stacked elliptical sections. We fit those sections for the true centre, axes and
twist, and rebuild the actual structure on them: 24 straight inclined columns between two rotated ellipses,
ring beams, an inner core, enclosed floor zones and the antenna mast.
"""
import math

import numpy as np

from common import OUT, WORK, GlbBuilder, read_json, write_json
from groundmodel import GroundModel

COLUMNS = 24
RINGS = 46
BODY_TOP = 454.0
MAST_TOP = 604.0
# Enclosed floor zones (m). Between them the lattice is open air.
ZONES = [(84, 116), (147, 170), (200, 228), (275, 306), (334, 372), (405, 450)]


def fit_ellipse(ring):
    p = np.asarray(ring, float)[:-1]
    c = p.mean(axis=0)
    q = p - c
    w, v = np.linalg.eigh(np.cov(q.T))
    major, minor = v[:, 1], v[:, 0]
    a = np.percentile(np.abs(q @ major), 98)
    b = np.percentile(np.abs(q @ minor), 98)
    return c, a, b, math.atan2(major[1], major[0])


class M:
    def __init__(self):
        self.p, self.n, self.h, self.k, self.i = [], [], [], [], []
        self.c = 0

    def add(self, pos, nor, kind, idx, aux=None):
        pos = np.asarray(pos, np.float32)
        self.p.append(pos)
        self.n.append(np.asarray(nor, np.float32))
        self.h.append(pos[:, 1].copy() if aux is None else np.asarray(aux, np.float32))
        self.k.append(np.full(len(pos), kind, np.float32))
        self.i.append(np.asarray(idx, np.uint32).ravel() + self.c)
        self.c += len(pos)


def tube(mesh, a, b, r, sides=6, kind=0, aux=0.0):
    """Tube between two points (Y-up). aux carries a per-element value for animated lighting."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    L = np.linalg.norm(d)
    if L < 1e-3:
        return
    d /= L
    up = np.array([0, 1, 0.0]) if abs(d[1]) < 0.95 else np.array([1, 0, 0.0])
    s = np.cross(d, up); s /= np.linalg.norm(s)
    t = np.cross(s, d)
    th = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    rim = np.outer(np.cos(th), s) + np.outer(np.sin(th), t)
    pos = np.vstack([a + rim * r, b + rim * r])
    nor = np.vstack([rim, rim])
    j = np.arange(sides)
    k = (j + 1) % sides
    idx = np.column_stack([j, k, k + sides, j, k + sides, j + sides])
    mesh.add(pos, nor, kind, idx, aux=np.full(len(pos), aux))


def lathe(mesh, cx, cz, profile, angle0, twist_fn, kind, segs=40):
    """Elliptical surface of revolution. profile: list of (y, a, b)."""
    rows = len(profile)
    pos, nor = [], []
    for y, a, b in profile:
        ang = angle0 + twist_fn(y)
        ca, sa = math.cos(ang), math.sin(ang)
        for s in range(segs):
            t = s / segs * 2 * math.pi
            ex, ez = a * math.cos(t), b * math.sin(t)
            x, z = ex * ca - ez * sa, ex * sa + ez * ca
            pos.append((cx + x, y, cz + z))
            nx, nz = math.cos(t) / max(a, 0.1), math.sin(t) / max(b, 0.1)
            wx, wz = nx * ca - nz * sa, nx * sa + nz * ca
            ll = math.hypot(wx, wz) or 1
            nor.append((wx / ll, 0, wz / ll))
    idx = []
    for r in range(rows - 1):
        for s in range(segs):
            s2 = (s + 1) % segs
            a0, b0 = r * segs + s, r * segs + s2
            a1, b1 = (r + 1) * segs + s, (r + 1) * segs + s2
            idx += [a0, a1, b1, a0, b1, b0]
    mesh.add(pos, nor, kind, idx)


def main():
    gm = GroundModel()
    parts = read_json(WORK / "hero_canton_parts.json")
    fits = []
    for x in parts:
        if len(x["ring"]) > 6 and x["h"] and x["h"] <= BODY_TOP + 1:
            c, a, b, ang = fit_ellipse(x["ring"])
            fits.append({"z": (x["min_h"] + x["h"]) / 2, "c": c, "a": a, "b": b, "ang": ang})
    fits.sort(key=lambda f: f["z"])
    print(f"fitted {len(fits)} sections; a/b at base {fits[0]['a']:.1f}/{fits[0]['b']:.1f}, narrowest {min(f['a'] for f in fits):.1f}, top {fits[-1]['a']:.1f}/{fits[-1]['b']:.1f}")
    # Centre of the structure, in map coordinates, from its widest sections.
    cen = np.mean([f["c"] for f in fits], axis=0)
    cx, cz = float(cen[0]), float(-cen[1])
    ground = float(gm.h(cen[0], cen[1])[0])

    # Two controlling ellipses, from the OSM base and top sections. Straight columns between them form the
    # waist on their own; the twist between the ellipses is what sets its size, so fit it to the sections.
    ang0 = -fits[0]["ang"]
    a0, b0 = fits[0]["a"], fits[0]["b"]
    a1, b1 = fits[-1]["a"], fits[-1]["b"]

    def waist_error(tw):
        err = 0.0
        for fi in fits:
            f = fi["z"] / BODY_TOP
            r = []
            for i in range(COLUMNS):
                t = i / COLUMNS * 2 * math.pi
                xb, zb = a0 * math.cos(t), b0 * math.sin(t)
                xt, zt = a1 * math.cos(t + tw), b1 * math.sin(t + tw)
                r.append(math.hypot(xb * (1 - f) + xt * f, zb * (1 - f) + zt * f))
            err += (max(r) - fi["a"]) ** 2
        return err

    twist = min(np.radians(np.arange(40, 170, 1.0)), key=waist_error)
    print(f"fitted twist between base and top: {math.degrees(twist):.0f} deg")
    H = BODY_TOP
    y0 = ground

    def col_point(i, f):
        t0 = i / COLUMNS * 2 * math.pi
        xb, zb = a0 * math.cos(t0), b0 * math.sin(t0)
        cb, sb = math.cos(ang0), math.sin(ang0)
        pb = np.array([xb * cb - zb * sb, zb * cb + xb * sb])
        xt, zt = a1 * math.cos(t0), b1 * math.sin(t0)
        ct, st = math.cos(ang0 + twist), math.sin(ang0 + twist)
        pt = np.array([xt * ct - zt * st, zt * ct + xt * st])
        p = pb + (pt - pb) * f
        return np.array([cx + p[0], y0 + H * f, cz + p[1]])

    m = M()
    # Columns.
    for i in range(COLUMNS):
        segs = 18
        for s in range(segs):
            tube(m, col_point(i, s / segs), col_point(i, (s + 1) / segs), 1.15, sides=6, kind=0, aux=y0 + H * s / segs)
    # Ring beams: the same straight-line surface sampled at each level.
    for r in range(1, RINGS + 1):
        f = r / RINGS
        k = 48
        ring_pts = []
        for s in range(k):
            ci = s / k * COLUMNS
            lo = int(ci) % COLUMNS
            hi = (lo + 1) % COLUMNS
            ring_pts.append(col_point(lo, f) * (1 - (ci % 1)) + col_point(hi, f) * (ci % 1))
        for s in range(k):
            tube(m, ring_pts[s], ring_pts[(s + 1) % k], 0.62, sides=4, kind=0, aux=y0 + H * f)
    # Diagonals, against the twist of the columns: this reads as the tower's famous waisted weave.
    for i in range(COLUMNS):
        segs = 12
        for s in range(segs):
            f0, f1 = s / segs, (s + 1) / segs
            tube(m, col_point(i, f0), col_point((i + 2) % COLUMNS, f1), 0.45, sides=4, kind=0, aux=y0 + H * f0)

    # The waist: where the straight lines come closest.
    def env(f):
        pts = np.array([col_point(i, f)[[0, 2]] for i in range(COLUMNS)]) - np.array([cx, cz])
        q = np.cov(pts.T)
        w, v = np.linalg.eigh(q)
        return math.sqrt(2 * w[1]), math.sqrt(2 * w[0]), math.atan2(v[1, 1], v[0, 1])

    # Inner core, full height.
    core = [(y0 + z, 8.5, 7.0) for z in np.linspace(0, BODY_TOP, 16)]
    lathe(m, cx, cz, core, ang0, lambda y: 0, kind=1, segs=20)

    # Enclosed floor zones sit inside the lattice and follow its waist.
    for z0, z1 in ZONES:
        prof = []
        for z in np.linspace(z0, z1, 7):
            a, b, _ = env(z / H)
            prof.append((y0 + z, a * 0.84, b * 0.84))
        _, _, ang_z = env((z0 + z1) / 2 / H)
        lathe(m, cx, cz, prof, ang_z, lambda y: 0, kind=2, segs=36)
        for z in (z0, z1):                                       # slab caps
            a, b, _ = env(z / H)
            lathe(m, cx, cz, [(y0 + z, 0.1, 0.1), (y0 + z + 0.02, a * 0.84, b * 0.84)], ang_z, lambda y: 0, kind=1, segs=36)

    # Mast: two telescoping sections, with a Ferris-wheel ring around the very top of the body.
    mast = [(y0 + BODY_TOP, 7.5, 7.5), (y0 + BODY_TOP + 12, 6.2, 6.2), (y0 + BODY_TOP + 12, 3.2, 3.2),
            (y0 + 540, 2.5, 2.5), (y0 + 540, 1.5, 1.5), (y0 + 590, 0.9, 0.9), (y0 + MAST_TOP, 0.28, 0.28)]
    lathe(m, cx, cz, mast, 0, lambda y: 0, kind=3, segs=14)
    a_top, b_top, ang_top = env(1.0)
    k = 48
    wheel = []
    for s in range(k):
        t = s / k * 2 * math.pi
        ex, ez = (a_top + 1.8) * math.cos(t), (b_top + 1.8) * math.sin(t)
        c_, s_ = math.cos(ang_top), math.sin(ang_top)
        wheel.append(np.array([cx + ex * c_ - ez * s_, y0 + BODY_TOP - 6, cz + ez * c_ + ex * s_]))
    for s in range(k):
        tube(m, wheel[s], wheel[(s + 1) % k], 0.9, sides=4, kind=3, aux=y0 + BODY_TOP)

    # Podium at the foot.
    podium = [(y0 - 1, 62, 52), (y0 + 12, 60, 50), (y0 + 12, 44, 36), (y0 + 16, 40, 33), (y0 + 16, 0.1, 0.1)]
    lathe(m, cx, cz, podium, ang0, lambda y: 0, kind=1, segs=40)

    gb = GlbBuilder()
    mat = gb.material("canton_tower", color=(0.8, 0.82, 0.85, 1), roughness=0.45, metallic=0.4)
    P = np.vstack(m.p)
    gb.mesh("canton_tower", {
        "POSITION": P, "NORMAL": np.vstack(m.n),
        "_HEIGHT": np.concatenate(m.h) - y0, "_KIND": np.concatenate(m.k),
    }, np.concatenate(m.i), mat)
    gb.write(OUT / "ground" / "canton_tower.glb")
    write_json(OUT / "ground" / "hero.json", {
        "name": "广州塔", "x": round(cx, 2), "z": round(cz, 2), "ground": round(ground, 2),
        "height": MAST_TOP, "bodyHeight": BODY_TOP, "tris": int(sum(len(i) for i in m.i) // 3),
        "note": "Hero Model fitted to OSM sections; dimensions are published figures.",
    })
    print(f"canton tower at x={cx:.1f} z={cz:.1f} ground={ground:.1f}: {sum(len(i) for i in m.i) // 3} tris")


if __name__ == "__main__":
    main()
