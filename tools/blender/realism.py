"""
High-detail ('@2') realism layers for the AHOY building generator: plastered walls, thatch and pan-tile roofs, rubble footings and
half-timber studs. Everything here is added ON TOP of the existing low-poly shell (which stays for the low / medium tiers), slightly
proud of it, so the lighter tiers keep their cost and look and only the high tier pays for the extra triangles.

Surfaces are smooth patches (Builder.smesh): shared vertices with their own normals and colours. The light a texture would carry is
baked into the colours: damp and dirt at the foot of a wall, drip streaks under the eaves, streaky thatch, tile-by-tile variation.
Colours of walls and roofs are near-white (the game multiplies them by the building's colour).
"""
import math, random

from ahoy_bl import mix, shade, hex3, WHITE, TAU
from organic import add, sub, mul, cross, dot, norm, clamp, smooth, fbm, lerp


def param_patch(b, f, nu, nv, colour, ref=None):
    """
    A smooth patch over s, t in [0, 1]: f(s, t) -> point, colour(s, t) -> rgb. Normals come from the surface itself and point to the side
    `ref(p)` (an outward direction) says is the front; the winding follows.
    """
    P = [[f(i / nu, j / nv) for j in range(nv + 1)] for i in range(nu + 1)]
    N = [[None] * (nv + 1) for _ in range(nu + 1)]
    for i in range(nu + 1):
        for j in range(nv + 1):
            du = sub(P[min(nu, i + 1)][j], P[max(0, i - 1)][j])
            dv = sub(P[i][min(nv, j + 1)], P[i][max(0, j - 1)])
            N[i][j] = norm(cross(du, dv))
    flip = False
    if ref is not None:
        mid = P[nu // 2][nv // 2]
        flip = dot(N[nu // 2][nv // 2], ref(mid)) < 0
    verts, norms, cols = [], [], []
    for i in range(nu + 1):
        for j in range(nv + 1):
            verts.append(P[i][j])
            norms.append(mul(N[i][j], -1.0) if flip else N[i][j])
            cols.append(colour(i / nu, j / nv))
    faces = []
    idx = lambda i, j: i * (nv + 1) + j
    for i in range(nu):
        for j in range(nv):
            q = (idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1))
            faces.append(tuple(reversed(q)) if flip else q)
    b.smesh(verts, faces, cols, norms)


def plane_patch(b, o, u, v, nu, nv, lift, disp, colour):
    """A (nearly) flat patch spanned by u and v from o, facing along u x v, `lift` proud of the plane plus disp(s, t)."""
    n = norm(cross(u, v))
    f = lambda s, t: add(add(add(o, mul(u, s)), mul(v, t)), mul(n, lift + disp(s, t)))
    param_patch(b, f, nu, nv, colour, ref=lambda p: n)


# ───────── walls ─────────
def plaster_walls(b, w, d, h, y0=0.4, seed=1, grime=1.0):
    """Lime-plastered daub walls: slightly uneven, mottled, damp and dirty near the ground, streaked under the eaves."""
    b.use('wall@2', 0.0)
    top = h - 0.02
    H = top - y0
    walls = (((-w / 2, y0, d / 2), (w, 0, 0), 14, w), ((w / 2, y0, -d / 2), (-w, 0, 0), 14, w),
             ((w / 2, y0, d / 2), (0, 0, -d), 11, d), ((-w / 2, y0, -d / 2), (0, 0, d), 11, d))
    for wi, (o, u, nu, ln) in enumerate(walls):
        n = norm(cross(u, (0, H, 0)))
        o2 = add(o, mul(n, 0.0))
        sd = seed * 7 + wi * 3

        def disp(s, t, sd=sd):
            return 0.012 * fbm((s * ln * 0.9, t * 2.0, sd), 3, sd) + 0.008 * fbm((s * ln * 3, t * 8, sd + 1), 2, sd)

        def colour(s, t, sd=sd, ln=ln):
            blot = 0.5 + 0.5 * fbm((s * ln * 0.7, t * 2.5, sd + 5), 3, sd)                     # lime wash mottling
            k = 0.86 + 0.14 * blot
            y = t * H + y0
            k *= 1.0 - grime * 0.34 * smooth(1.0 - (y - y0) / 0.9)                              # damp and splash at the foot
            streak = 0.5 + 0.5 * fbm((s * ln * 6.0, 0.3, sd + 9), 2, sd)                        # rain streaks running down from the eaves
            k *= 1.0 - grime * 0.22 * streak * smooth((y - (h - 1.0)) / 0.9)
            return (k, k * 0.985, k * 0.95)
        plane_patch(b, o2, u, (0, H, 0), nu, 6, 0.015, disp, colour)


def half_timber(b, w, d, h, rng):
    """Vertical studs and short braces between the posts and beams, each a slightly different, weathered wood."""
    b.use('solid@2', 0.04)
    xs = [-w * 0.465, -w * 0.13, w * 0.13, w * 0.465] if w > 8 else [-w * 0.465, -w * 0.13, w * 0.13, w * 0.465]
    for sz in (1, -1):
        zz = sz * (d / 2 + 0.045)
        for x in xs:
            hh = (h - 0.2) - 0.42
            c = mix('#4f3826', '#3a2a1c', rng.random())
            b.box(x + (rng.random() - 0.5) * 0.02, 0.42, zz, 0.15, hh, 0.07, c)
    for sx in (1, -1):
        xx = sx * (w / 2 + 0.045)
        for k in (-1, 1):
            b.box(xx, 0.42, k * d * 0.3, 0.07, (h - 0.2) - 0.42, 0.15, mix('#4f3826', '#3a2a1c', rng.random()))


def rubble(b, w, d, hgt, rng):
    """A footing of rough fieldstones round the foot of the walls."""
    b.use('solid@2', 0.0)
    pal = ['#8d887e', '#7a766c', '#9a9488', '#6e695f', '#8a7f6a', '#a39c8c']
    def stone(x, z, face_x):
        rx, rz = rng.uniform(0.22, 0.34), 0.2
        ry = rng.uniform(0.13, 0.2)
        c = pal[rng.randrange(len(pal))]
        rr, ss = (rz, rx) if face_x else (rx, rz)
        b.blob(x, ry * 0.55, z, rr, ry, ss, c, detail=0, rough=0.3, c_top=mix(c, '#d0c8b4', 0.25), c_bot=shade(c, 0.6))
    for sz in (1, -1):
        n = int(w / 0.55)
        for i in range(n):
            stone(-w / 2 + (i + 0.5) * w / n, sz * (d / 2 + 0.1), False)
    for sx in (1, -1):
        n = int(d / 0.55)
        for i in range(n):
            stone(sx * (w / 2 + 0.1), -d / 2 + (i + 0.5) * d / n, True)


# ───────── roofs ─────────
def R_course(rise):
    """How many thatch bundles up a slope: about one per 0.3 m."""
    return max(6.0, rise / 0.2)


def roof_slopes(b, hs, hl, eave_y, y, rise, kind, courses, thick, seed=1):
    """
    Thatch or pan-tile roofing over both slopes of a roof whose ridge runs along Z (the caller rotates for ridge_x), drawn as smooth
    patches proud of the stepped low-poly slabs. hs / hl = half span / half length (with the overhang); eave_y = the eave's height.
    """
    thatch = kind == 'thatch'
    if thatch: courses = max(courses, int(round(R_course(rise))))
    R = y + rise - eave_y
    for side in (1, -1):
        sd = seed * 11 + side
        if side > 0:
            o, u, v = (hs, eave_y, hl), (0, 0, -2 * hl), (-hs, R, 0)
        else:
            o, u, v = (-hs, eave_y, -hl), (0, 0, 2 * hl), (hs, R, 0)
        per = 3
        nv = courses * per
        nu = 14 if thatch else 18
        L = 2 * hl
        ncol = 9
        rng = random.Random(sd)
        tile_k = {}

        def disp(s, t, sd=sd, nv=nv):
            tt = t * courses
            fr = tt - math.floor(tt)
            if thatch:
                bundle = 0.11 * (1.0 - fr) ** 1.9                                              # each course is a bundle, thick at its lower lip
                shag = 0.03 * fbm((s * L * 1.3, t * 12, sd), 3, sd)
                edge = 0.05 * smooth(1.0 - s * 14) + 0.05 * smooth(1.0 - (1 - s) * 14)           # the ends roll under
                return bundle + shag - edge + 0.04 * smooth(1.0 - t * 8) * 0.0
            lip = 0.03 * (1.0 - fr) ** 2.2
            pan = 0.014 * abs(math.sin(math.pi * s * ncol)) - 0.01
            return lip + pan + 0.004 * fbm((s * 20, t * 20, sd), 2, sd)

        def colour(s, t, sd=sd, rng=rng):
            tt = t * courses
            ci = int(math.floor(min(tt, courses - 1e-6)))
            fr = tt - math.floor(tt)
            if thatch:
                streak = 0.5 + 0.5 * fbm((s * L * 2.2, t * 3.0, sd + 3), 3, sd)                 # long straw streaks running down the slope
                k = 0.74 + 0.26 * streak
                k *= 0.5 + 0.5 * smooth(fr * 1.3)                                               # the shadow under each bundle's lip
                k *= 0.86 + 0.14 * (0.5 + 0.5 * fbm((s * 5, t * 5, sd + 7), 2, sd))
                return (k, k * 0.98, k * 0.9)
            col_i = int(s * ncol)
            key = (ci, col_i)
            if key not in tile_k: tile_k[key] = 0.78 + 0.22 * rng.random()
            k = tile_k[key] * (0.72 + 0.28 * smooth(fr * 1.5))
            k *= 0.92 + 0.08 * fbm((s * 9, t * 9, sd), 2, sd)
            return (k, k * 0.97, k * 0.94)

        lift = thick + (0.045 if thatch else 0.03)
        n0 = norm(cross(u, v))
        f = lambda s, t, o=o, u=u, v=v, n0=n0, disp=disp: add(add(add(o, mul(u, s)), mul(v, t)), mul(n0, lift + disp(s, t)))
        param_patch(b, f, nu, nv, colour, ref=lambda p: n0)
    # the ridge: a rolled thatch bundle, or ridge tiles
    ry, rr = y + rise + thick * 0.25, (0.17 if thatch else 0.11)
    def ridge(s, t):
        th = math.pi * t
        return (-math.cos(th) * rr * (1.25 if thatch else 1.0), ry + 0.04 + math.sin(th) * rr * 0.85 + (0.012 * fbm((s * 20, t, 1.0), 2, 1.0) if thatch else 0.0), hl - s * 2 * hl)
    def ridge_col(s, t):
        k = (0.8 + 0.2 * (0.5 + 0.5 * fbm((s * 30, t * 2, 2.0), 2, 2.0))) if thatch else 0.84
        return (k, k * 0.98, k * 0.92)
    param_patch(b, ridge, 18 if thatch else 12, 5, ridge_col, ref=lambda p: (p[0], p[1] - ry, 0.0))


def gable_plaster(b, span, length, y, rise, seed=2):
    """The gable end walls: plastered like the rest, narrowing to the ridge."""
    b.use('wall@2', 0.0)
    for sz in (1, -1):
        z = sz * (length / 2 + 0.015)
        sd = seed * 13 + sz

        def f(s, t, z=z, sd=sd):
            half = span / 2 * (1.0 - t * 0.985)
            return ((s - 0.5) * 2 * half, y + t * rise, z + 0.012 * fbm((s * 3, t * 3, sd), 2, sd))

        def colour(s, t, sd=sd):
            k = 0.86 + 0.14 * (0.5 + 0.5 * fbm((s * 3, t * 3, sd + 4), 3, sd))
            return (k, k * 0.985, k * 0.95)
        param_patch(b, f, 8, 4, colour, ref=lambda p, sz=sz: (0.0, 0.0, sz))
