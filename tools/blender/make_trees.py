"""
AHOY tree models for Blender 5.3 (bpy), sculpted procedurally for a realistic look.

    blender -b -P tools/blender/make_trees.py [-- --preview DIR --blend FILE --out FILE]

Writes packages/client/public/models/trees/trees.glb: for every tree kind of shared/src/settlements.ts (palm, broadleaf,
pine, bush) several variants (the last ones of each kind are tree types of their own: fan palm, twin palm, flame
tree, mangrove, cypress, agave), each as two meshes named  <kind>_<n>_trunk  and  <kind>_<n>_leaves  (plus the same with
`_mid` / `_low` for the medium and low graphics tiers). world/forest.ts instances them in place of its code-built shapes.

How they are made (see organic.py): trunks and limbs are swept tubes with root flare, ridged bark relief and baked crevice
shadows; a broadleaf crown is lumpy leaf clumps whose normals lean toward the crown's centre (so they light as one soft mass), with
the shade of a real crown baked in (dark inside and underneath, bright on top and rims) and leaf cards along the silhouette; palm
fronds have real leaflets; pines are whorls of drooping needle branches.

Contract with the game (unchanged):
  - base of the trunk at the origin, +Y up, the whole tree is 1 unit tall: the game scales it by the tree's height h;
  - `leaves` carries near-white vertex colours (shading only): the game multiplies them by a per-tree green;
  - `trunk` carries its real colours (bark, coconuts, berries) and is not tinted;
  - the meshes carry smooth normals (the game keeps them); palm fronds are single-sided (the game draws palm leaves double-sided);
    everything else is closed or two-sided.
"""
import bpy, math, os, random, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ahoy_bl import Builder, args, export_glb, mix, render_preview, repo_root, reset_scene, shade, TAU
from organic import Organic, add, sub, mul, dot, cross, norm, length, lerp, clamp, smooth, perp, fbm, noise3, curve_points

BARK_PALM = ('#b09a7c', '#5c4c38')
BARK = ('#8a7058', '#3a2c20')
BARK_PINE = ('#86523a', '#2e1e16')
BARK_PALE = ('#a89c88', '#55493a')

# per level of detail: tube sides, rings per limb, clump icosphere detail, leaf cards per clump
LOD = [dict(sides=5, rings=2, detail=0, trunk_rings=4, limbs=3, tipc=1, fill=3), dict(sides=4, rings=1, detail=0, trunk_rings=3, limbs=2, tipc=1, fill=2), dict(sides=4, rings=1, detail=0, trunk_rings=2, limbs=1, tipc=0, fill=2)]


def pick(rng, a, b): return a + (b - a) * rng.random()


def rotate_about(v, axis, ang):
    """v rotated by ang about the unit vector axis (Rodrigues)."""
    c, s = math.cos(ang), math.sin(ang)
    return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)))


def crown_ao(centre, radius, strength=0.55):
    """0..1: dark deep inside a crown, 1 outside it (used to shade the bark and limbs under the leaves)."""
    def f(p):
        d = length(sub(p, centre)) / radius
        return 1.0 - strength * smooth(1.0 - d)
    return f


# ═════════════════════════ crowns ═════════════════════════
def crown(leaves, clumps, centre, radius, lod, rng, seed, base=(1.0, 1.0, 0.94), rough=0.45, flat_bottom=True, soft=0.7, fb=0.5):
    """
    Leaf clumps = [(position, (rx, ry, rz))]: lumpy ellipsoids whose normals lean toward the crown's centre, so a handful of
    them light as one soft, rounded mass. The shade of a real crown is baked in: dark deep inside and underneath, bright on top.
    """
    L = LOD[lod]
    def ao(p):
        n = 0.0
        for (cp, cr) in clumps:
            d = math.sqrt(((p[0] - cp[0]) / cr[0]) ** 2 + ((p[1] - cp[1]) / cr[1]) ** 2 + ((p[2] - cp[2]) / cr[2]) ** 2)
            if d < 0.86: n += (0.86 - d)
        return clamp(1.0 - 0.7 * n, 0.3, 1.0)
    def tone(p, nrm):
        k = 0.5 + 0.5 * fbm((p[0] * 5, p[1] * 5, p[2] * 5), 2, seed)
        return mix(base, (0.84, 1.0, 0.8), 0.5 * k)
    for ci, (cp, cr) in enumerate(clumps):
        jit = 0.9 + 0.1 * math.sin(ci * 12.9898 + seed * 78.233)
        leaves.blob(cp, cr, shade(base, jit), detail=L['detail'], rough=rough, seed=seed + ci * 0.37, freq=3.0, canopy=(centre, radius), ao=ao,
                    bright=(0.55, 1.05), flat_bottom=-cr[1] * fb if flat_bottom else None, soft=soft, cols=tone)


def limb(trunk, rng, p, d, ln, r, tips, lod, bark, seed, taper=0.6, up=0.25, ao=None, wander=0.12):
    """One branch (a short tube); its tip is collected for the crown."""
    L = LOD[lod]
    steps = L['rings']
    pts = curve_points(p, d, ln, steps, rng, wander=wander, up_pull=up, seed=seed)
    radii = [r * (1 - (1 - taper) * i / steps) for i in range(steps + 1)]
    trunk.tube(pts, radii, max(4, L['sides'] - 1), bark, cap_end=True, ridge=0.0, seed=seed, ao=ao)
    end = norm(sub(pts[-1], pts[-2]))
    tips.append((pts[-1], end, radii[-1]))


def trunk_curve(base, top, bend, steps, seed, wander=0.02):
    """The trunk's centre line: a gentle S, leaning by `bend` at the top."""
    pts = []
    for i in range(steps + 1):
        t = i / steps
        k = min(1.0, t * 4.0)                      # the wander starts after the foot: the base stays on the origin
        x = base[0] + (top[0] - base[0]) * t + bend[0] * t * t + wander * math.sin(t * 5.0 + seed) * k
        z = base[2] + (top[2] - base[2]) * t + bend[1] * t * t + wander * math.cos(t * 4.3 + seed * 1.7) * k
        pts.append((x, base[1] + (top[1] - base[1]) * t, z))
    return pts


def foot_radii(n, r0, r1, flare=0.55, power=6.0):
    """Trunk radii from foot to top: a flared root swelling that dies away over the first sixth."""
    out = []
    for i in range(n + 1):
        t = i / n
        out.append((r0 * (1 - t) + r1 * t) * (1.0 + flare * max(0.0, 1.0 - t * power) ** 2))
    return out


# ═════════════════════════ palms ═════════════════════════
def palm_frond(leaves, base, ang, ln, el, droop, lod, rng, dry=False, notch=0.5, up=None):
    """
    One drooping frond: a ribbon along an arching midrib whose edges are notched like the gaps between leaflets, folded along the rib,
    paler toward the tip. Few triangles, the leaflet look comes from the zigzag edge and the fold.
    """
    segs = (7, 5, 3)[lod]
    out = (math.cos(ang), 0.0, math.sin(ang))
    pts = []
    for i in range(segs + 1):
        s = i / segs
        r = ln * s
        y = ln * ((math.sin(el) if up is None else up) * s - droop * s * s * 0.9)
        pts.append((base[0] + out[0] * r * math.cos(el * 0.6), base[1] + y, base[2] + out[2] * r * math.cos(el * 0.6)))
    warm = (1.0, 0.8, 0.55) if dry else (1.0, 1.0, 0.92)
    wmax = ln * (0.11 if lod == 0 else 0.1)
    widths = []
    for i in range(segs + 1):
        s = i / segs
        w = wmax * math.sin(math.pi * clamp(0.08 + 0.9 * s)) ** 0.8
        if lod < 2 and 0 < i < segs and i % 2 == 1: w *= notch                       # the notches between leaflets
        widths.append(w if i < segs else 0.0)
    leaves.ribbon(pts, widths, (0.0, 1.0, 0.0), shade(warm, 0.7), shade(warm, 1.0), fold=0.0)


def palm(variant, lod):
    rng = random.Random(100 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    bend = ((0.05, 0.02), (0.17, -0.04), (0.28, 0.06))[variant]
    top_y = (0.9, 0.88, 0.84)[variant]
    steps = (6, 4, 3)[lod]
    sides = (6, 5, 4)[lod]
    pts = trunk_curve((0, 0, 0), (0, top_y, 0), bend, steps, variant, 0.012 * variant)
    radii = foot_radii(steps, 0.044, 0.026, 0.5, 5.0)
    if lod == 0: radii = [r * (1.0 + 0.05 * (1 if i % 2 else -1)) for i, r in enumerate(radii)]      # leaf-scar rings
    trunk.tube(pts, radii, sides, BARK_PALM, ridge=0.0, band=0.18 if lod == 0 else 0.0, cap_end=True)
    top = pts[-1]
    if lod == 0:
        for k in range(2):
            a = k * 3.1 + variant
            trunk.blob((top[0] + math.cos(a) * 0.03, top[1] - 0.04, top[2] + math.sin(a) * 0.03), 0.017, ('#566332', '#5a4328')[k], detail=0, rough=0.08, seed=k)
    n = (8, 7, 5)[lod]
    lean = math.atan2(bend[0], 0.5)
    for k in range(n):
        a = k / n * TAU + rng.random() * 0.3
        young = k % 4 == 3
        ln = (0.4, 0.42, 0.44)[variant] * pick(rng, 0.86, 1.12) * (0.62 if young else 1.0)
        el = (1.1 if young else pick(rng, 0.32, 0.85))
        droop = (0.45 if young else pick(rng, 0.85, 1.4)) + 0.2 * lean * math.cos(a)
        palm_frond(leaves, top, a, ln, el, droop, lod, rng)
    return trunk, leaves


def fan_palm(lod):
    """A traveller's palm: a straight, scarred trunk and one flat fan of long-stalked paddle leaves."""
    trunk, leaves = Organic('trunk'), Organic('leaves')
    top_y = 0.56
    steps = (6, 4, 2)[lod]
    pts = [(0.01 * math.sin(i * 1.3), top_y * i / steps, 0.0) for i in range(steps + 1)]
    trunk.tube(pts, foot_radii(steps, 0.054, 0.038, 0.45, 5.0), (6, 5, 4)[lod], BARK_PALE, band=0.14 if lod == 0 else 0.0)
    n = (9, 7, 5)[lod]
    top = pts[-1]
    for k in range(n):
        th = (k / (n - 1) - 0.5) * 2.6
        dx, dy = math.sin(th), math.cos(th)
        z = 0.02 * (1 if k % 2 else -1)
        ln = 0.46 * (1.0 - 0.1 * abs(th))
        segs = (4, 3, 2)[lod]
        spine = [(top[0] + dx * ln * (i / segs) * (1.0 + 0.1 * i / segs), top[1] + dy * ln * (i / segs) - 0.06 * (i / segs) ** 2 * abs(dx), z * (1 - i / segs) + z * 0.3) for i in range(segs + 1)]
        widths = [0.006 if i / segs < 0.45 else 0.07 * math.sin(math.pi * clamp((i / segs - 0.4) / 0.6)) ** 0.7 for i in range(segs + 1)]
        widths[-1] = 0.0
        lit = 0.84 + 0.16 * dy
        leaves.ribbon(spine, widths, norm((0.0, 0.25, 1.0)), (lit * 0.85, lit * 0.95, lit * 0.7), (lit, lit, lit * 0.9), fold=0.28, double=0.55 if lod == 0 else 0.0)
    return trunk, leaves


def twin_palm(lod):
    """Two coconut palms from one root: a tall one and a shorter one leaning the other way."""
    rng = random.Random(141)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    steps = (6, 4, 2)[lod]
    sides = (6, 5, 4)[lod]
    for si, (bend, top_y, r0) in enumerate((((0.2, 0.03), 0.86, 0.036), ((-0.22, -0.08), 0.6, 0.032))):
        pts = trunk_curve((0.008 * (1 if si == 0 else -1), 0, 0), (0.02 if si == 0 else -0.02, top_y, 0), bend, steps, si + 3, 0.01)
        trunk.tube(pts, foot_radii(steps, r0, 0.022, 0.4, 5.0), sides, BARK_PALM, band=0.14 if lod == 0 else 0.0)
        top = pts[-1]
        n = (6, 5, 4)[lod]
        for k in range(n):
            a = k / n * TAU + rng.random() * 0.5
            palm_frond(leaves, top, a, 0.36 * pick(rng, 0.9, 1.1), pick(rng, 0.3, 0.85), pick(rng, 0.95, 1.35), min(lod + (1 if lod == 0 else 0), 2), rng)
    return trunk, leaves


# ═════════════════════════ broadleaf ═════════════════════════
def broadleaf(variant, lod):
    """0: a round, full oak-like crown; 1: a flat umbrella tree with a leaning trunk; 2: two stems, a tall uneven crown."""
    rng = random.Random(200 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    L = LOD[lod]
    tips = []
    TRr = L['trunk_rings']
    if variant == 0:
        centre, radius = (0.0, 0.68, 0.0), 0.36
        ao = crown_ao(centre, radius)
        pts = trunk_curve((0, 0, 0), (0.0, 0.38, 0.0), (0.02, 0.0), TRr, 1, 0.01)
        trunk.tube(pts, foot_radii(TRr, 0.05, 0.04, 0.55, 4.0), L['sides'], BARK, ridge=0.0, ao=ao, cap_end=True)
        for k in range(L['limbs']):
            a = k / L['limbs'] * TAU + 0.5
            limb(trunk, rng, pts[-1], norm((math.cos(a) * 0.6, 0.85, math.sin(a) * 0.6)), 0.24, 0.032, tips, lod, BARK, 10 + k, ao=ao)
        fill = [((0.0, 0.76, 0.0), (0.27, 0.23, 0.27)), ((0.2, 0.62, 0.08), (0.2, 0.17, 0.2)), ((-0.2, 0.64, -0.08), (0.2, 0.18, 0.2)), ((0.0, 0.84, 0.0), (0.2, 0.14, 0.2))]
    elif variant == 1:
        centre, radius = (0.06, 0.8, 0.0), 0.4
        ao = crown_ao(centre, radius, 0.4)
        pts = trunk_curve((0, 0, 0), (0.05, 0.5, 0.0), (0.04, 0.02), TRr, 3, 0.012)
        trunk.tube(pts, foot_radii(TRr, 0.052, 0.036, 0.55, 4.0), L['sides'], BARK_PALE, ridge=0.0, ao=ao)
        for k in range(L['limbs']):
            a = k / L['limbs'] * TAU + 1.0
            limb(trunk, rng, pts[-1], norm((math.cos(a), 0.55, math.sin(a))), 0.3, 0.03, tips, lod, BARK_PALE, 20 + k, ao=ao, up=0.05)
        fill = [((0.06, 0.82, 0.02), (0.36, 0.13, 0.32)), ((0.3, 0.77, -0.05), (0.2, 0.09, 0.18)), ((-0.2, 0.78, 0.1), (0.22, 0.1, 0.19)), ((0.05, 0.76, -0.27), (0.19, 0.09, 0.17))]
    else:
        centre, radius = (0.0, 0.66, 0.0), 0.36
        ao = crown_ao(centre, radius)
        for si, (bx, sc) in enumerate(((-0.08, 1.0), (0.12, 0.85))):
            pts = trunk_curve((0.015 * si, 0.015, 0), (bx, 0.3 * sc, 0.0), (bx * 0.4, 0.02), max(2, TRr - 1), 5 + si, 0.01)
            trunk.tube(pts, foot_radii(len(pts) - 1, 0.045 if si == 0 else 0.032, 0.03, 0.5, 4.0), L['sides'], BARK, ridge=0.0, ao=ao)
            limb(trunk, rng, pts[-1], norm((bx * 2.5, 1.0, 0.1 * si)), 0.28 * sc, 0.028, tips, lod, BARK, 30 + si, ao=ao)
        fill = [((-0.1, 0.76, 0.03), (0.25, 0.23, 0.25)), ((0.16, 0.6, -0.05), (0.2, 0.18, 0.2)), ((0.0, 0.58, 0.18), (0.17, 0.14, 0.17)), ((-0.22, 0.56, -0.1), (0.16, 0.14, 0.17))]
    clumps = [(add(p, mul(d, 0.04)), (0.13, 0.11, 0.13)) for (p, d, r) in tips][:L['tipc']] + fill[:L['fill']]
    crown(leaves, clumps, centre, radius, lod, rng, 50 + variant)
    return trunk, leaves


def flame_tree(lod):
    """A flamboyant: a forked trunk, a wide flat crown and red blossom on top (blossom is in the untinted trunk mesh)."""
    rng = random.Random(231)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    L = LOD[lod]
    centre, radius = (0.0, 0.74, 0.0), 0.44
    ao = crown_ao(centre, radius, 0.4)
    TRr = L['trunk_rings']
    pts = trunk_curve((0, 0, 0), (0.01, 0.3, 0.0), (0.0, 0.0), TRr, 8, 0.008)
    trunk.tube(pts, foot_radii(TRr, 0.05, 0.036, 0.55, 4.0), L['sides'], BARK_PALE)
    tips = []
    for sx, sz in ((1, 0.2), (-1, -0.3), (0.1, 1.0))[:L['limbs']]:
        limb(trunk, rng, pts[-1], norm((sx * 0.8, 0.85, sz * 0.8)), 0.36, 0.03, tips, lod, BARK_PALE, 40 + int(sx * 3), ao=ao, up=0.0)
    dy = 0.08
    fill = [((0.0, 0.76 + dy, 0.0), (0.42, 0.12, 0.36)), ((0.3, 0.7 + dy, 0.06), (0.22, 0.1, 0.2)), ((-0.29, 0.72 + dy, -0.08), (0.23, 0.1, 0.21))]
    clumps = fill[:L['fill']]
    crown(leaves, clumps, (centre[0], centre[1] + dy, centre[2]), radius, lod, rng, 55, soft=0.45)
    reds = ['#e2452b', '#f0672a', '#d83a3a']
    for k in range((4, 2, 1)[lod]):
        a, r = rng.random() * TAU, 0.08 + rng.random() * 0.25
        x, z = math.cos(a) * r, math.sin(a) * r * 0.85
        y = 0.76 + dy + 0.115 * math.sqrt(max(0.0, 1 - (x / 0.42) ** 2 - (z / 0.36) ** 2))
        trunk.blob((x, y + 0.01, z), (0.05, 0.035, 0.05), reds[k % 3], detail=0, rough=0.3, seed=k)
    return trunk, leaves


def mangrove(lod):
    """A mangrove: arching stilt roots (feet kept inside the solid trunk radius), a short trunk and a low, wide crown."""
    rng = random.Random(241)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    L = LOD[lod]
    hub = (0.0, 0.3, 0.0)
    n = (5, 4, 3)[lod]
    for k in range(n):
        a = k / n * TAU + 0.3 + rng.random() * 0.2
        r = 0.052 if k % 2 == 0 else 0.042
        c, s = math.cos(a), math.sin(a)
        foot = (c * r, 0.012, s * r)
        knee = (c * r * 1.8, 0.14, s * r * 1.8)
        pts = [foot, knee, (hub[0] + c * 0.02, hub[1], hub[2] + s * 0.02)] if lod else [foot, (c * r * 1.4, 0.07, s * r * 1.4), knee, (hub[0] + c * 0.02, hub[1], hub[2] + s * 0.02)]
        trunk.tube(pts, [0.017] * len(pts), 4, BARK, cap_end=True)
    pts = [(0, 0.25, 0), (0.02, 0.42, 0.0), (0.03, 0.66, 0.01)]
    trunk.tube(pts, [0.05, 0.04, 0.03], max(4, L['sides'] - 1), BARK)
    dy = 0.08
    centre, radius = (0.0, 0.7 + dy, 0.0), 0.4
    fill = [((0.03, 0.74 + dy, 0.0), (0.36, 0.2, 0.34)), ((0.27, 0.62 + dy, 0.1), (0.2, 0.13, 0.2)), ((-0.26, 0.63 + dy, -0.06), (0.22, 0.14, 0.2)), ((0.0, 0.62 + dy, -0.26), (0.19, 0.12, 0.18))]
    crown(leaves, fill[:max(2, L['fill'])], centre, radius, lod, rng, 60, soft=0.5)
    return trunk, leaves


# ═════════════════════════ conifers ═════════════════════════
def pine(variant, lod):
    """Tiers of drooping, ragged skirts round a straight trunk, smooth-shaded so each reads as a soft, layered bough."""
    rng = random.Random(300 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    lean = (0.0, 0.0, 0.07)[variant]
    width = (0.2, 0.15, 0.19)[variant]
    steps = (4, 3, 2)[lod]
    pts = [(lean * (i / steps) ** 2, 0.9 * i / steps, 0.0) for i in range(steps + 1)]
    trunk.tube(pts, foot_radii(steps, 0.042, 0.012, 0.5, 4.0), (6, 5, 4)[lod], BARK_PINE, cap_end=True)
    tiers = ((6, 7, 5)[variant], (4, 5, 4)[variant], (3, 3, 3)[variant])[lod]
    sides = (8, 6, 5)[lod]
    y0 = 0.14
    for i in range(tiers):
        t = i / tiers
        yb = y0 + (0.88 - y0) * t
        th = (1.02 - y0) / tiers * 1.55
        r = width * (1 - t * 0.8) * (1.0 + (rng.random() - 0.5) * (0.25 if variant == 2 else 0.08))
        cx = lean * (yb / 0.9) ** 2
        a0 = rng.random()
        ring_hi, ring_lo = [], []
        for k in range(sides):
            a = a0 + k / sides * TAU
            rr = r * (1.0 if k % 2 == 0 else 0.7)
            ca, sa = math.cos(a), math.sin(a)
            lit = 0.8 + 0.2 * (0.5 + 0.5 * math.cos(a - 0.8))
            tip = (cx + ca * rr, yb - (0.0 if k % 2 else 0.035), sa * rr)
            nrm = norm((ca, 0.55, sa))
            ring_hi.append(leaves.vert(tip, shade((1.0, 1.0, 0.95), lit * (0.62 + 0.38 * (1 - t * 0.3))), nrm))
            ring_lo.append(leaves.vert(tip, (0.42, 0.48, 0.44), norm((ca, -0.4, sa))))
        apex = leaves.vert((cx, min(1.0, yb + th), 0.0), (1.0, 1.0, 0.92), (0.0, 1.0, 0.0))
        hub = leaves.vert((cx, yb + 0.02, 0.0), (0.4, 0.46, 0.42), (0.0, -1.0, 0.0))
        for k in range(sides):
            j = (k + 1) % sides
            leaves.face(ring_hi[j], ring_hi[k], apex)
            leaves.face(ring_lo[k], ring_lo[j], hub)
    return trunk, leaves


def cypress(lod):
    """A tall, narrow cypress column: a few stacked, flame-shaped leaf masses."""
    rng = random.Random(331)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    trunk.tube([(0, 0, 0), (0, 0.1, 0), (0, 0.22, 0)], [0.044, 0.034, 0.028], (6, 5, 4)[lod], BARK_PINE, cap_end=True)
    n = (6, 4, 3)[lod]
    centre = (0.0, 0.5, 0.0)
    clumps = []
    for i in range(n):
        t = i / (n - 1)
        y = 0.17 + 0.62 * t
        prof = (0.35 + 0.65 * math.sin(math.pi * clamp(t * 0.85 + 0.12))) * (1 - 0.55 * t * t)
        rr = 0.105 * prof + 0.015
        ry = 0.62 / n * 1.1 + 0.03
        clumps.append(((0.008 * math.sin(y * 9), max(y, ry * 0.95), 0.0), (rr * 1.05, ry, rr * 1.05)))
    crown(leaves, clumps, centre, 0.5, lod, rng, 70, base=(1.0, 1.0, 0.9), rough=0.3, flat_bottom=False, soft=0.6)
    return trunk, leaves


# ═════════════════════════ bushes ═════════════════════════
def bush(variant, lod):
    rng = random.Random(400 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    if variant == 0:      # a rounded flowering shrub
        centre, radius = (0, 0.28, 0), 0.5
        blobs = [((0, 0.3, 0), (0.46, 0.3, 0.44)), ((0.3, 0.2, 0.12), (0.28, 0.21, 0.28)), ((-0.28, 0.22, -0.1), (0.3, 0.22, 0.28)), ((0.0, 0.2, -0.3), (0.26, 0.19, 0.25))]
        crown(leaves, blobs[:(4, 3, 2)[lod]], centre, radius, lod, rng, 80, rough=0.4, soft=0.4, fb=0.9)
        flowers = ['#f4f0e6', '#e86a8a', '#f3c84a']
        for k in range((3, 2, 1)[lod]):
            a, el = rng.random() * TAU, 0.3 + rng.random() * 0.9
            x, z = math.cos(a) * math.cos(el) * 0.47, math.sin(a) * math.cos(el) * 0.45
            trunk.blob((x, 0.3 + math.sin(el) * 0.3, z), 0.035, flowers[k % 3], detail=0, rough=0.25, seed=k)
    else:                 # a fern / spiky frond clump
        n = (7, 6, 5)[lod]
        for k in range(n):
            a = k / n * TAU + rng.random() * 0.4
            ln = 0.5 + rng.random() * 0.18
            el = 0.95 + rng.random() * 0.5 if k % 3 == 0 else 0.55 + rng.random() * 0.4
            palm_frond(leaves, (0, 0.02, 0), a, ln, 0.9, pick(rng, 0.95, 1.15), 2, rng, up=1.6 if k % 3 == 0 else 1.25)
        trunk.tube([(0, 0, 0), (0, 0.06, 0), (0, 0.1, 0)], [0.06, 0.05, 0.045], (6, 5, 4)[lod], BARK)
        if lod == 0:
            for k in range(2):
                a = k * 3.1 + 0.5
                trunk.blob((math.cos(a) * 0.1, 0.15, math.sin(a) * 0.1), (0.025, 0.07, 0.025), '#c8553a', detail=0, rough=0.1, seed=k)
    return trunk, leaves


def agave(lod):
    """An agave rosette: thick, folded, tapering blades and, at full detail, a flower spike."""
    rng = random.Random(431)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    n = (7, 5, 4)[lod]
    segs = (2, 2, 2)[lod]
    for k in range(n):
        a = k / n * TAU * 2.3 + rng.random() * 0.2
        ring = k / n
        inner = ring > 0.6
        ln = (0.34 - 0.1 * ring) * pick(rng, 0.9, 1.1) if not inner else 0.24
        upv = 1.5 if not inner else 2.4
        out = (math.cos(a), 0.0, math.sin(a))
        pts = []
        for i in range(segs + 1):
            s = i / segs
            r = ln * s * (0.75 if not inner else 0.4)
            pts.append((out[0] * r, 0.03 + ln * (upv * s - 0.45 * s * s), out[2] * r))
        widths = [0.03 + 0.06 * math.sin(math.pi * clamp(i / segs * 0.9 + 0.1)) * (1 - i / segs * 0.4) for i in range(segs + 1)]
        widths[-1] = 0.0
        leaves.ribbon(pts, widths, norm((out[0] * -0.7, 1.0, out[2] * -0.7)), (0.82, 0.96, 0.9), (0.95, 1.0, 0.95), fold=-0.45, double=0.7)
    trunk.tube([(0, 0, 0), (0, 0.05, 0), (0, 0.1, 0)], [0.07, 0.055, 0.045], (6, 5, 4)[lod], ('#8a9866', '#5c6a3e'))
    if lod == 0:
        trunk.tube([(0, 0.1, 0), (0.01, 0.5, 0), (0.02, 0.86, 0)], [0.018, 0.011, 0.006], 4, ('#a2ac72', '#6a7845'), cap_end=True)
        for k in range(2):
            a = k * 2.2
            trunk.blob((math.cos(a) * 0.04 + 0.015, 0.7 + k * 0.1, math.sin(a) * 0.04), (0.03, 0.04, 0.03), '#f0d24a', detail=0, rough=0.2, seed=k)
    return trunk, leaves


EXTRA = {'palm': [fan_palm, twin_palm], 'broadleaf': [flame_tree, mangrove], 'pine': [cypress], 'bush': [agave]}
KINDS = {'palm': (palm, 3), 'broadleaf': (broadleaf, 3), 'pine': (pine, 3), 'bush': (bush, 2)}


def fit_height(trunk, leaves):
    """The game scales a tree by its height h and the contract says the model is 1 unit tall: scale down anything that pokes above 1."""
    top = max(p[1] for o in (trunk, leaves) for p in o.v)
    if top > 0.995:
        k = 0.995 / top
        for o in (trunk, leaves): o.v = [(p[0] * k, p[1] * k, p[2] * k) for p in o.v]


def main():
    a = args()
    root = repo_root()
    out = a.get('out', os.path.join(root, 'packages', 'client', 'public', 'models', 'trees', 'trees.glb'))
    only = a.get('only')                 # e.g. --only palm_0,broadleaf_1 : build just those (for quick previews; do not write to the game file)
    reset_scene()
    made = []
    for kind, (fn, n) in KINDS.items():
        for v in range(n + len(EXTRA[kind])):
            if only and f'{kind}_{v}' not in only.split(','): continue
            for lod in (0, 1, 2):
                low = lod > 0
                trunk, leaves = fn(v, lod) if v < n else EXTRA[kind][v - n](lod)
                fit_height(trunk, leaves)
                suffix = ('', '_mid', '_low')[lod]
                made.append((kind, v, low, trunk.to_object(f'{kind}_{v}_trunk{suffix}'), leaves.to_object(f'{kind}_{v}_leaves{suffix}'), trunk.triangles(), leaves.triangles()))
                print(f"TREE {kind}_{v}{suffix}: trunk {trunk.triangles()} tris, leaves {leaves.triangles()} tris")
    size = export_glb(out)
    print(f"TREES wrote {out} ({size / 1024:.0f} KiB)")
    if a.get('preview') or a.get('blend'):
        # lay the full-detail models out in a row at a typical in-game height, tinted green, to look at
        import bpy
        from ahoy_bl import hex3
        tints = {'palm': '#3f8a3a', 'broadleaf': '#3d7d33', 'pine': '#2f6b3a', 'bush': '#4f9440'}
        heights = {'palm': 7.5, 'broadleaf': 8.0, 'pine': 9.0, 'bush': 1.6}
        x = 0.0
        for kind, v, low, t, l, _, _ in made:
            if low:
                for o in (t, l): o.hide_render = True; o.hide_viewport = True
                continue
            h = heights[kind]
            for o in (t, l):
                o.scale = (h, h, h); o.location = (x, 0, 0)
            g = hex3(tints[kind])
            for cd in l.data.color_attributes['Col'].data:
                cd.color = (cd.color[0] * g[0], cd.color[1] * g[1], cd.color[2] * g[2], 1.0)
            x += 7.0 if kind != 'bush' else 3.5
        ground = Builder(); ground.use('ground'); ground.box(x / 2 - 3, -0.2, 0, x + 12, 0.2, 26, '#8fb060')
        ground.to_object('Ground')
        if a.get('blend'):
            os.makedirs(os.path.dirname(a['blend']), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=a['blend'])
        if a.get('preview'):
            os.makedirs(a['preview'], exist_ok=True)
            if only:
                render_preview(os.path.join(a['preview'], 'closeup.png'), target=(x / 2 - 3.5, 4.2, 0), dist=max(30, x * 1.25), elev=6, azim=0, res=(2000, 800))
            else:
                render_preview(os.path.join(a['preview'], 'trees.png'), target=(x / 2 - 3, 4.2, 0), dist=58 * max(1.0, x / 72), elev=10, azim=0, res=(2600, 700))
                render_preview(os.path.join(a['preview'], 'trees_a.png'), target=(10, 4.5, 0), dist=30, elev=12, azim=20, res=(1600, 900))
                render_preview(os.path.join(a['preview'], 'trees_b.png'), target=(48, 4.5, 0), dist=34, elev=12, azim=-15, res=(1600, 900))


if __name__ == '__main__':
    main()
