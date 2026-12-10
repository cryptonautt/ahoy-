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
LOD = [dict(sides=12, rings=4, detail=1, cards=26, clumps=1.0), dict(sides=6, rings=3, detail=1, cards=0, clumps=0.7), dict(sides=5, rings=2, detail=0, cards=0, clumps=0.45)]


TR = (9, 5, 3)         # trunk rings per tier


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
def crown(leaves, clumps, centre, radius, lod, rng, seed, base=(1.0, 1.0, 0.94), rough=0.4, flat_bottom=True, soft=0.65):
    """
    Leaf clumps = [(position, (rx, ry, rz))]. Every clump is a lumpy ellipsoid shaded by where it sits in the crown, with ambient
    occlusion from the clumps around it; at full detail leaf cards along the silhouette break the outline up.
    """
    L = LOD[lod]
    def ao(p):
        n = 0
        for (cp, cr) in clumps:
            d = math.sqrt(((p[0] - cp[0]) / cr[0]) ** 2 + ((p[1] - cp[1]) / cr[1]) ** 2 + ((p[2] - cp[2]) / cr[2]) ** 2)
            if d < 0.86: n += (0.86 - d)
        return clamp(1.0 - 0.7 * n, 0.25, 1.0)
    def tone(p, nrm):
        # a little warm/cool variety so a crown is not one flat green once multiplied by the tint
        k = 0.5 + 0.5 * fbm((p[0] * 5, p[1] * 5, p[2] * 5), 2, seed)
        return mix(base, (0.86, 1.0, 0.82), 0.45 * k)
    for ci, (cp, cr) in enumerate(clumps):
        jit = 0.88 + 0.12 * math.sin(ci * 12.9898 + seed * 78.233) * 1.0
        leaves.blob(cp, cr, shade(base, jit * (0.8 if L['cards'] else 1.0)), detail=L['detail'], rough=rough, seed=seed + ci * 0.37, freq=3.4, canopy=(centre, radius), ao=ao,
                    bright=(0.55, 1.0), flat_bottom=-cr[1] * 0.55 if flat_bottom else None, soft=soft, cols=tone)
    if L['cards']:
        for ci, (cp, cr) in enumerate(clumps):
            nc = max(6, int(L['cards'] * (cr[0] / 0.1) ** 2))
            for k in range(nc):
                # a point on the upper / outer shell of the clump (the underside stays bare and dark)
                th = rng.random() * TAU
                el = pick(rng, -0.35, 1.25)
                d = (math.cos(th) * math.cos(el), math.sin(el), math.sin(th) * math.cos(el))
                p = (cp[0] + d[0] * cr[0] * pick(rng, 0.9, 1.08), cp[1] + d[1] * cr[1] * pick(rng, 0.9, 1.08), cp[2] + d[2] * cr[2] * pick(rng, 0.9, 1.08))
                out = norm(sub(p, centre))
                nrm = norm(lerp(d, out, 0.6))
                tang = norm(cross(nrm, perp(nrm)))
                tang = rotate_about(tang, nrm, rng.random() * TAU)
                axis = norm(add(add(tang, mul(nrm, 0.3)), (0.0, 0.12, 0.0)))
                up_f = clamp(nrm[1] * 0.5 + 0.5)
                lit = (0.58 + 0.42 * smooth(up_f)) * pick(rng, 0.82, 1.0) * (0.6 + 0.4 * ao(p))
                tone_ = mix((1.0, 1.0, 0.92), (0.8, 1.0, 0.72), rng.random())
                sz = pick(rng, 0.7, 1.1)
                leaves.card(p, axis, nrm, 0.05 * sz, 0.07 * sz, shade(tone_, lit), bend=0.18, n=nrm, tip=shade(mix(tone_, (1.0, 1.0, 0.7), 0.5), min(1.0, lit * 1.15)))


def limb(trunk, rng, p, d, ln, r, depth, spread, tips, lod, bark, seed, taper=0.64, up=0.25, ao=None, kids=2, extra=False, wander=0.14):
    """A branch that forks `depth` times; the tips are collected for the crown."""
    L = LOD[lod]
    steps = L['rings']
    pts = curve_points(p, d, ln, steps, rng, wander=wander, up_pull=up, seed=seed)
    radii = [r * (1 - (1 - taper) * i / steps) for i in range(steps + 1)]
    trunk.tube(pts, radii, L['sides'] if depth > 0 else max(5, L['sides'] - 2), bark, cap_end=True, ridge=0.2 if lod == 0 else 0.0, seed=seed, ao=ao)
    end = norm(sub(pts[-1], pts[-2]))
    if depth <= 0:
        tips.append((pts[-1], end, radii[-1]))
        return
    for k in range(kids):
        ax = norm(cross(end, perp(end)))
        ax = rotate_about(ax, end, rng.random() * TAU)
        child = rotate_about(end, ax, spread * pick(rng, 0.7, 1.25))
        limb(trunk, rng, pts[-1], child, ln * pick(rng, 0.62, 0.8), radii[-1] * (0.74 if k == 0 else 0.62), depth - 1, spread, tips, lod, bark, seed + k + 1, taper, up, ao, kids, extra, wander)
    if extra and depth >= 1 and lod == 0:
        m = pts[len(pts) // 2]
        ax = norm(cross(end, perp(end)))
        ax = rotate_about(ax, end, rng.random() * TAU)
        child = rotate_about(end, ax, spread * 1.2)
        limb(trunk, rng, m, child, ln * 0.55, radii[len(pts) // 2] * 0.5, 0, spread, tips, lod, bark, seed + 9, taper, up, ao, kids, False, wander)


def trunk_curve(base, top, bend, steps, seed, wander=0.02):
    """The trunk's centre line: a gentle S, leaning by `bend` at the top."""
    pts = []
    for i in range(steps + 1):
        t = i / steps
        x = base[0] + (top[0] - base[0]) * t + bend[0] * t * t + wander * math.sin(t * 5.0 + seed)
        z = base[2] + (top[2] - base[2]) * t + bend[1] * t * t + wander * math.cos(t * 4.3 + seed * 1.7)
        pts.append((x, base[1] + (top[1] - base[1]) * t, z))
    return pts


# ═════════════════════════ palms ═════════════════════════
def palm_frond(leaves, base, ang, ln, el, droop, lod, rng, width=0.0065, dry=False):
    """One pinnate frond: a drooping midrib with leaflets down both sides, each leaflet drooping and sweeping toward the tip."""
    L = (dict(segs=14, leaflet=True), dict(segs=7, leaflet=True), dict(segs=3, leaflet=False))[lod]
    segs = L['segs']
    out = (math.cos(ang), 0.0, math.sin(ang))
    pts = []
    for i in range(segs + 1):
        s = i / segs
        r = ln * s
        y = ln * (math.sin(el) * s - droop * s * s * 0.9)
        pts.append((base[0] + out[0] * r * math.cos(el * 0.6), base[1] + y, base[2] + out[2] * r * math.cos(el * 0.6)))
    up = (0.0, 1.0, 0.0)
    warm = (1.0, 0.8, 0.55) if dry else (1.0, 1.0, 0.92)
    if not L['leaflet']:
        # lowest detail: one wide drooping ribbon per frond
        leaves.ribbon(pts, [0.006] + [ln * 0.11 * math.sin(math.pi * (0.1 + 0.85 * i / segs)) for i in range(1, segs)] + [0.0], up, shade(warm, 0.8), warm, fold=0.15, double=0.0)
        return
    leaves.ribbon(pts, [0.006 * (1 - i / segs) + 0.0008 for i in range(segs)] + [0.0], up, shade(warm, 0.7), shade(warm, 0.95), fold=0.0)
    for i in range(1, segs):
        s = i / segs
        t = norm(sub(pts[i + 1], pts[i - 1]))
        side = norm(cross(t, up))
        # leaflet length: short at the base, longest at ~35%, short at the tip
        ll = ln * 0.3 * math.sin(math.pi * clamp(0.06 + 0.9 * s)) ** 0.8
        if dry: ll *= 0.7
        for sg in (1, -1):
            for sub_i in (0,):
                phi = 0.55 + 0.35 * s + rng.random() * 0.12                 # how far below the midrib plane it hangs
                fwd = 0.55 + 0.25 * s
                axis = norm(add(add(mul(side, sg * math.cos(phi)), (0.0, -math.sin(phi), 0.0)), mul(t, fwd)))
                p0 = add(pts[i], mul(t, (sub_i - 0.5) * (ln / segs) * 0.5))
                q = [p0, add(p0, add(mul(axis, ll * 0.55), (0, -ll * 0.05, 0))), add(p0, add(mul(axis, ll), (0, -ll * 0.3, 0)))]
                lit = 0.78 + 0.22 * (0.5 + 0.5 * axis[1] * -1) + rng.random() * 0.1
                leaves.ribbon(q, [width * 0.4, width, 0.0], up, shade(warm, lit * 0.78), shade(warm, min(1.0, lit * 1.05)), fold=0.0)


def palm(variant, lod):
    rng = random.Random(100 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    bend = ((0.05, 0.02), (0.17, -0.04), (0.28, 0.06))[variant]
    top_y = (0.9, 0.88, 0.84)[variant]
    steps = (16, 9, 5)[lod]
    sides = (9, 6, 5)[lod]
    pts = trunk_curve((0, 0, 0), (0, top_y, 0), bend, steps, variant, 0.012 * variant)
    radii = []
    for i in range(steps + 1):
        t = i / steps
        r = 0.046 * (1 - t) + 0.026 * t
        r *= 1.0 + 0.55 * max(0.0, 1.0 - t * 9.0) ** 2                 # the swollen, flared foot
        if lod == 0: r *= 1.0 + 0.045 * (1 if i % 2 else -1)           # leaf-scar rings
        radii.append(r)
    trunk.tube(pts, radii, sides, BARK_PALM, ridge=0.1 if lod == 0 else 0.0, ridge_scale=(3.0, 1.0), seed=variant, band=0.16 if lod == 0 else 0.0, cap_end=True)
    top = pts[-1]
    if lod <= 1:
        # coconuts and the dark fibrous crownshaft
        trunk.blob((top[0], top[1] - 0.012, top[2]), (0.034, 0.03, 0.034), '#5b6a36', detail=0, rough=0.12, seed=variant)
        for k in range(5 if lod == 0 else 3):
            a = k / 5 * TAU + variant * 0.8
            trunk.blob((top[0] + math.cos(a) * 0.034, top[1] - 0.04, top[2] + math.sin(a) * 0.034), 0.0165, ('#566332', '#5a4328')[k % 2], detail=0 if lod else 1, rough=0.08, seed=k)
    n = (13, 9, 7)[lod]
    lean = math.atan2(bend[0], 0.5)
    for k in range(n):
        a = k / n * TAU + rng.random() * 0.3
        young = k % 4 == 3
        ln = (0.4, 0.42, 0.44)[variant] * pick(rng, 0.86, 1.12) * (0.62 if young else 1.0)
        el = (1.15 if young else pick(rng, 0.32, 0.85))
        droop = (0.45 if young else pick(rng, 0.85, 1.45)) + 0.2 * lean * math.cos(a)
        palm_frond(leaves, top, a, ln, el, droop, lod, rng)
    if lod == 0:
        # two old, drying fronds hanging under the crown
        for k in range(2):
            palm_frond(leaves, (top[0], top[1] - 0.02, top[2]), 1.0 + k * 2.9 + variant, 0.26, -0.05, 0.7, lod, rng, dry=True)
    return trunk, leaves


def fan_palm(lod):
    """A traveller's palm: a straight, scarred trunk and one flat fan of long-stalked paddle leaves (banana-like, split along the veins)."""
    rng = random.Random(131)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    top_y = 0.56
    steps = (10, 6, 3)[lod]
    pts = [(0.012 * math.sin(i * 1.3), top_y * i / steps, 0.0) for i in range(steps + 1)]
    radii = [0.056 * (1 + 0.5 * max(0.0, 1 - i / steps * 7) ** 2) * (1 - 0.3 * i / steps) * (1.05 if (lod == 0 and i % 2) else 1.0) for i in range(steps + 1)]
    trunk.tube(pts, radii, (9, 6, 5)[lod], BARK_PALE, ridge=0.08 if lod == 0 else 0.0, ridge_scale=(3.0, 1.0), seed=5, band=0.14 if lod == 0 else 0.0)
    n = (11, 8, 5)[lod]
    top = pts[-1]
    for k in range(n):
        th = (k / (n - 1) - 0.5) * 2.6                        # angle from straight up within the fan's plane
        dx, dy = math.sin(th), math.cos(th)
        z = 0.02 * (1 if k % 2 else -1)
        ln = 0.46 * (1.0 - 0.1 * abs(th))
        segs = (7, 4, 3)[lod]
        spine = []
        for i in range(segs + 1):
            s = i / segs
            spine.append((top[0] + dx * ln * s * (1.0 + 0.1 * s), top[1] + dy * ln * s - 0.06 * s * s * abs(dx), z * (1 - s) + z * 0.3))
        # a thin stalk then a broad paddle with a midrib fold, narrowing to a point
        widths = [0.006 if s / segs < 0.42 else 0.0 for s in range(segs + 1)]
        for i in range(segs + 1):
            s = i / segs
            widths[i] = 0.006 if s < 0.42 else 0.075 * math.sin(math.pi * clamp((s - 0.38) / 0.62)) ** 0.7 + (0.002 if i == segs else 0.0)
        widths[-1] = 0.0
        lit = 0.84 + 0.16 * dy
        facing = norm((0.0, 0.25, 1.0))
        leaves.ribbon(spine, widths, facing, (lit * 0.85, lit * 0.95, lit * 0.7), (lit, lit, lit * 0.9), fold=0.28, double=0.55)
    return trunk, leaves


def twin_palm(lod):
    """Two coconut palms from one root: a tall one and a shorter one leaning the other way."""
    rng = random.Random(141)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    steps = (13, 8, 4)[lod]
    sides = (8, 6, 5)[lod]
    for si, (bend, top_y, r0) in enumerate((((0.2, 0.03), 0.86, 0.04), ((-0.22, -0.08), 0.6, 0.036))):
        pts = trunk_curve((0.01 * (1 if si == 0 else -1), 0, 0), (0.02 if si == 0 else -0.02, top_y, 0), bend, steps, si + 3, 0.01)
        radii = []
        for i in range(steps + 1):
            t = i / steps
            r = r0 * (1 - t) + 0.022 * t
            r *= 1.0 + 0.5 * max(0.0, 1.0 - t * 8.0) ** 2
            if lod == 0: r *= 1.0 + 0.04 * (1 if i % 2 else -1)
            radii.append(r)
        trunk.tube(pts, radii, sides, BARK_PALM, ridge=0.1 if lod == 0 else 0.0, ridge_scale=(3.0, 1.0), seed=si + 7, band=0.14 if lod == 0 else 0.0)
        top = pts[-1]
        if lod == 0:
            for k in range(3):
                a = k * 2.2 + top_y * 9
                trunk.blob((top[0] + math.cos(a) * 0.03, top[1] - 0.038, top[2] + math.sin(a) * 0.03), 0.015, '#566332', detail=0, rough=0.08, seed=k)
        n = (8, 6, 5)[lod]
        for k in range(n):
            a = k / n * TAU + rng.random() * 0.5
            palm_frond(leaves, top, a, 0.36 * pick(rng, 0.9, 1.1), pick(rng, 0.3, 0.85), pick(rng, 0.95, 1.35), lod, rng)
    return trunk, leaves


# ═════════════════════════ broadleaf ═════════════════════════
def broadleaf(variant, lod):
    """0: a round, full oak-like crown; 1: a flat umbrella tree with a leaning trunk; 2: two stems, a tall uneven crown."""
    rng = random.Random(200 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    L = LOD[lod]
    tips = []
    if variant == 0:
        centre, radius = (0.0, 0.68, 0.0), 0.36
        ao = crown_ao(centre, radius)
        pts = trunk_curve((0, 0, 0), (0.0, 0.36, 0.0), (0.02, 0.0), TR[lod], 1, 0.01)
        trunk.tube(pts, [0.074 * (1.0 + 0.7 * max(0.0, 1 - i / TR[lod] * 5) ** 2) * (1 - 0.52 * i / TR[lod]) for i in range(TR[lod] + 1)], L['sides'], BARK, flare=0.0, ridge=0.22 if lod == 0 else 0.0, seed=2, ao=ao, cap_end=True, ridge_scale=(4.0, 1.4))
        for k in range(3):
            a = k / 3 * TAU + 0.5
            limb(trunk, rng, pts[-1], norm((math.cos(a) * 0.65, 0.8, math.sin(a) * 0.65)), 0.26, 0.036, 1, 0.55, tips, lod, BARK, 10 + k, ao=ao, extra=True)
        spread = [((0, 0.7, 0), (0.3, 0.26, 0.3))]
        gen = (0.0, 0.7, 0.0)
        fill = [((0.0, 0.74, 0.0), (0.27, 0.23, 0.27)), ((0.2, 0.62, 0.08), (0.2, 0.17, 0.2)), ((-0.2, 0.64, -0.08), (0.2, 0.18, 0.2)), ((0.02, 0.62, 0.22), (0.19, 0.16, 0.19)), ((-0.04, 0.64, -0.22), (0.2, 0.17, 0.19)), ((0.0, 0.86, 0.0), (0.2, 0.14, 0.2))]
    elif variant == 1:
        centre, radius = (0.06, 0.8, 0.0), 0.4
        ao = crown_ao(centre, radius, 0.4)
        pts = trunk_curve((0, 0, 0), (0.05, 0.5, 0.0), (0.04, 0.02), TR[lod], 3, 0.012)
        trunk.tube(pts, [0.078 * (1.0 + 0.7 * max(0.0, 1 - i / (TR[lod]) * 5) ** 2) * (1 - 0.45 * i / (TR[lod])) for i in range(TR[lod] + 1)], L['sides'], BARK_PALE, ridge=0.2 if lod == 0 else 0.0, seed=4, ao=ao, ridge_scale=(4.0, 1.4))
        for k in range(3):
            a = k / 3 * TAU + 1.0
            limb(trunk, rng, pts[-1], norm((math.cos(a) * 1.0, 0.55, math.sin(a) * 1.0)), 0.3, 0.036, 1, 0.45, tips, lod, BARK_PALE, 20 + k, ao=ao, up=0.05, extra=False)
        fill = [((0.06, 0.82, 0.02), (0.36, 0.13, 0.32)), ((0.3, 0.77, -0.05), (0.2, 0.09, 0.18)), ((-0.2, 0.78, 0.1), (0.22, 0.1, 0.19)), ((0.05, 0.76, -0.27), (0.19, 0.09, 0.17)), ((0.1, 0.9, 0.04), (0.22, 0.07, 0.2))]
    else:
        centre, radius = (0.0, 0.66, 0.0), 0.36
        ao = crown_ao(centre, radius)
        for si, (bx, sc) in enumerate(((-0.08, 1.0), (0.12, 0.85))):
            pts = trunk_curve((0.015 * si, 0, 0), (bx, 0.3 * sc, 0.0), (bx * 0.4, 0.02), L['rings'], 5 + si, 0.01)
            trunk.tube(pts, [0.07 * (1.0 + 0.5 * max(0.0, 1 - i / L['rings'] * 4) ** 2) * (1 - 0.4 * i / L['rings']) * (1.0 if si == 0 else 0.7) for i in range(TR[lod])], L['sides'], BARK, ridge=0.2 if lod == 0 else 0.0, seed=6 + si, ao=ao, ridge_scale=(4.0, 1.4))
            limb(trunk, rng, pts[-1], norm((bx * 2.5, 1.0, 0.1 * si)), 0.28 * sc, 0.032, 1, 0.5, tips, lod, BARK, 30 + si, ao=ao, extra=True)
        fill = [((-0.1, 0.76, 0.03), (0.25, 0.23, 0.25)), ((0.16, 0.6, -0.05), (0.2, 0.18, 0.2)), ((0.0, 0.58, 0.18), (0.17, 0.14, 0.17)), ((-0.22, 0.56, -0.1), (0.16, 0.14, 0.17)), ((0.04, 0.88, -0.02), (0.17, 0.14, 0.17))]
    clumps = clumps_from(tips, fill, centre, rng, L['clumps'], variant)
    crown(leaves, clumps, centre, radius, lod, rng, 50 + variant)
    return trunk, leaves


def clumps_from(tips, fill, centre, rng, share, variant):
    """Crown clumps: a few small clumps round every branch tip (pushed outward) plus a hand-placed core, thinned for the lighter tiers."""
    out = []
    for ti, (p, d, r) in enumerate(tips):
        c0 = add(p, mul(d, 0.05))
        out.append((c0, (0.12, 0.1, 0.12)))
        for k in range(2):
            a = rng.random() * TAU
            off = (math.cos(a) * 0.09, pick(rng, -0.03, 0.06), math.sin(a) * 0.09)
            out.append((add(c0, off), (0.09, 0.075, 0.09)))
    out += [(c, (r[0] * 0.8, r[1] * 0.8, r[2] * 0.8)) for c, r in fill]
    if share < 1.0:
        keep = max(4, int(len(out) * share))
        core = out[len(out) - len(fill):]
        rest = out[:len(out) - len(fill)]
        rng.shuffle(rest)
        out = core[:max(2, keep // 3)] + rest[:max(2, keep - max(2, keep // 3))]
        out = [(c, (r[0] * 1.5, r[1] * 1.5, r[2] * 1.5)) for c, r in out]
    return out


def flame_tree(lod):
    """A flamboyant: a forked trunk, a wide flat crown and red blossom on top (blossom is in the untinted trunk mesh)."""
    rng = random.Random(231)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    L = LOD[lod]
    centre, radius = (0.0, 0.74, 0.0), 0.44
    ao = crown_ao(centre, radius, 0.4)
    steps = TR[lod]
    pts = trunk_curve((0, 0, 0), (0.01, 0.3, 0.0), (0.0, 0.0), steps, 8, 0.008)
    trunk.tube(pts, [0.08 * (1.0 + 0.7 * max(0.0, 1 - i / steps * 5) ** 2) * (1 - 0.4 * i / steps) for i in range(steps + 1)], L['sides'], BARK_PALE, ridge=0.2 if lod == 0 else 0.0, seed=9, ridge_scale=(4.0, 1.4))
    tips = []
    for sx, sz in ((1, 0.2), (-1, -0.3), (0.1, 1.0)):
        limb(trunk, rng, pts[-1], norm((sx * 0.8, 0.75, sz * 0.8)), 0.33, 0.034, 1, 0.5, tips, lod, BARK_PALE, 40 + int(sx * 3), ao=ao, up=0.0)
    fill = [((0.0, 0.76, 0.0), (0.42, 0.12, 0.36)), ((0.3, 0.7, 0.06), (0.22, 0.1, 0.2)), ((-0.29, 0.72, -0.08), (0.23, 0.1, 0.21)), ((0.02, 0.71, -0.28), (0.2, 0.09, 0.18))]
    clumps = []
    for p, d, r in tips: clumps.append((add(p, mul(d, 0.03)), (0.2, 0.09, 0.19)))
    clumps += fill
    if L['clumps'] < 1: clumps = [(c, tuple(v * 1.2 for v in r)) for c, r in (clumps[:3] + fill[:2])][: (6 if lod == 1 else 4)]
    crown(leaves, clumps, centre, radius, lod, rng, 55, soft=0.45)
    reds = ['#e2452b', '#f0672a', '#d83a3a', '#f08a3a']
    for k in range((16, 8, 4)[lod]):
        a, r = rng.random() * TAU, 0.06 + rng.random() * 0.32
        x, z = math.cos(a) * r, math.sin(a) * r * 0.85
        y = 0.76 + 0.115 * math.sqrt(max(0.0, 1 - (x / 0.42) ** 2 - (z / 0.36) ** 2))
        trunk.blob((x, y + 0.01, z), (0.04, 0.03, 0.04), reds[k % 4], detail=0 if lod else 1, rough=0.3, seed=k)
    return trunk, leaves


def mangrove(lod):
    """A mangrove: arching stilt roots (feet kept inside the solid trunk radius), a short trunk and a low, wide crown."""
    rng = random.Random(241)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    L = LOD[lod]
    hub = (0.0, 0.3, 0.0)
    n = (7, 5, 3)[lod]
    for k in range(n):
        a = k / n * TAU + 0.3 + rng.random() * 0.2
        r = 0.064 if k % 2 == 0 else 0.05
        c, s = math.cos(a), math.sin(a)
        foot = (c * r, -0.01, s * r)
        knee = (c * r * 1.7, 0.13 + rng.random() * 0.04, s * r * 1.7)
        mid = (c * r * 1.1, 0.24, s * r * 1.1)
        pts = [foot, (c * r * 1.3, 0.07, s * r * 1.3), knee, mid, (hub[0] + c * 0.02, hub[1], hub[2] + s * 0.02)]
        if lod == 2: pts = [foot, knee, (hub[0], hub[1], hub[2])]
        radii = [0.016 * (1.5 if i == 0 else 1.0) * (1 - 0.15 * i / len(pts)) for i in range(len(pts))]
        trunk.tube(pts, radii, 5 if lod else 6, BARK, ridge=0.2 if lod == 0 else 0.0, seed=k, ridge_scale=(4.0, 1.2))
    pts = [(0, 0.25, 0), (0.02, 0.34, 0.0), (0.03, 0.46, 0.01), (0.03, 0.6, 0.01)]
    trunk.tube(pts, [0.05, 0.044, 0.036, 0.03], L['sides'], BARK, ridge=0.2 if lod == 0 else 0.0, seed=12, ridge_scale=(4.0, 1.2))
    centre, radius = (0.0, 0.7, 0.0), 0.4
    fill = [((0.03, 0.74, 0.0), (0.36, 0.2, 0.34)), ((0.27, 0.62, 0.1), (0.2, 0.13, 0.2)), ((-0.26, 0.63, -0.06), (0.22, 0.14, 0.2)), ((0.0, 0.62, -0.26), (0.19, 0.12, 0.18)), ((0.0, 0.84, 0.05), (0.2, 0.1, 0.2))]
    if lod: fill = fill[:4 if lod == 1 else 3]
    crown(leaves, fill, centre, radius, lod, rng, 60, soft=0.5)
    return trunk, leaves


# ═════════════════════════ conifers ═════════════════════════
def pine(variant, lod):
    """Whorls of drooping, flattened needle branches round a straight trunk; irregular where the tree is old (variant 2)."""
    rng = random.Random(300 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    lean = (0.0, 0.0, 0.07)[variant]
    width = (0.2, 0.15, 0.19)[variant]
    steps = (8, 4, 3)[lod]
    pts = [(lean * (i / steps) ** 2 + 0.006 * math.sin(i * 2.1), 0.94 * i / steps, 0.006 * math.cos(i * 1.7)) for i in range(steps + 1)]
    radii = [0.05 * (1 + 0.6 * max(0.0, 1 - i / steps * 6) ** 2) * (1 - 0.82 * i / steps) + 0.004 for i in range(steps + 1)]
    trunk.tube(pts, radii, (8, 6, 5)[lod], BARK_PINE, ridge=0.22 if lod == 0 else 0.0, seed=20 + variant, ridge_scale=(4.0, 1.4))
    if lod == 2:
        # the lightest tier: three shaded skirts
        for i in range(3):
            t = i / 3
            yb = 0.16 + 0.68 * t
            r = width * (1 - t * 0.78)
            cx = lean * (yb / 0.92)
            ring_lo, ring_hi = [], []
            for k in range(6):
                a = k / 6 * TAU + i
                rr = r * (1.0 if k % 2 == 0 else 0.76)
                ring_lo.append(leaves.vert((cx + math.cos(a) * rr, yb - (0.0 if k % 2 else 0.03), math.sin(a) * rr), (0.5, 0.56, 0.52)))
            apex = leaves.vert((cx, min(1.0, yb + 0.34), 0.0), (1.0, 1.0, 0.94))
            hub = leaves.vert((cx, yb + 0.02, 0.0), (0.45, 0.5, 0.46))
            for k in range(6):
                j = (k + 1) % 6
                leaves.face(ring_lo[j], ring_lo[k], apex)
                leaves.face(ring_lo[k], ring_lo[j], hub)
        return trunk, leaves
    whorls = (16, 9)[lod]
    y0 = 0.14
    per = (7, 5)[lod]
    rings = (3, 3)[lod]
    # the dense inner foliage: a shaded, slightly ragged cone the branches grow out of
    core = [(lean * (y / 0.92) ** 2 + 0.0, y, 0.0) for y in (0.12, 0.3, 0.5, 0.7, 0.9)]
    leaves.tube(core, [width * 0.5, width * 0.4, width * 0.28, width * 0.17, 0.01], 8 if lod == 0 else 6, ((0.8, 0.88, 0.8), (0.42, 0.5, 0.44)), cap_end=True, light=(0.5, 0.85), ridge=0.3, ridge_scale=(3.0, 3.0), seed=variant)
    for i in range(whorls):
        t = i / (whorls - 1)
        y = y0 + (0.9 - y0) * t
        reach = width * (1 - t * 0.84) * (1.0 + (rng.random() - 0.5) * (0.3 if variant == 2 else 0.1)) * 1.1
        cx = lean * (y / 0.92) ** 2
        n = max(4, int(round(per * (1 - 0.4 * t))))
        a0 = rng.random() * TAU
        for k in range(n):
            a = a0 + (k + rng.random() * 0.35) / n * TAU
            c, s = math.cos(a), math.sin(a)
            ln = reach * pick(rng, 0.7, 1.15)
            droop = pick(rng, 0.25, 0.5) * (1 - 0.3 * t)
            bp = []
            for j in range(rings + 1):
                u = j / rings
                bp.append((cx + c * ln * u, y - 0.01 - droop * ln * u * u * 1.2 + (0.06 * ln if u > 0.9 else 0), s * ln * u))
            hw = [ln * w for w in (0.05, 0.34, 0.3, 0.01)]
            u0 = (-s, 0.0, c)
            leaves.tube(bp, hw, 4, ((1.0, 1.0, 0.95), (0.7, 0.78, 0.72)), cap_end=True, squash=0.28, u0=u0, light=(0.5, 1.0),
                        ao=lambda p, y=y, ln=ln: clamp(0.55 + 0.45 * smooth(math.hypot(p[0] - cx, p[2]) / max(ln, 1e-6)), 0.45, 1.0))
    # the leader: a short needled spike
    leaves.tube([(pts[-1][0], 0.86, pts[-1][2]), (pts[-1][0], 0.95, pts[-1][2]), (pts[-1][0], 1.0, pts[-1][2])], [0.03, 0.016, 0.003], 5, ((1.0, 1.0, 0.95), (0.75, 0.82, 0.76)), light=(0.6, 1.0))
    return trunk, leaves


def cypress(lod):
    """A tall, narrow cypress column: stacked, flame-shaped leaf masses with a darker interior."""
    rng = random.Random(331)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    trunk.tube([(0, 0, 0), (0, 0.1, 0), (0, 0.24, 0)], [0.05, 0.035, 0.028], (8, 6, 5)[lod], BARK_PINE, ridge=0.2 if lod == 0 else 0.0, seed=33, ridge_scale=(4.0, 1.4))
    n = (12, 7, 4)[lod]
    centre = (0.0, 0.5, 0.0)
    clumps = []
    for i in range(n):
        t = i / (n - 1)
        y = 0.16 + 0.76 * t
        prof = math.sin(math.pi * clamp(0.1 + 0.88 * (1 - t) ** 0.8 * (t ** 0.35 * 1.0))) if False else (0.35 + 0.65 * math.sin(math.pi * clamp(t * 0.85 + 0.12))) * (1 - 0.55 * t * t)
        rr = 0.105 * prof + 0.015
        for side in ((0,) if lod else (0, 1)):
            a = rng.random() * TAU
            off = rr * 0.35 * side
            clumps.append(((math.cos(a) * off + 0.01 * math.sin(y * 9), y, math.sin(a) * off), (rr * 1.05, 0.7 / n * 1.1 + 0.03, rr * 1.05)))
    crown(leaves, clumps, centre, 0.5, lod, rng, 70, base=(1.0, 1.0, 0.9), rough=0.22, flat_bottom=False, soft=0.55)
    return trunk, leaves


# ═════════════════════════ bushes ═════════════════════════
def bush(variant, lod):
    rng = random.Random(400 + variant)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    if variant == 0:      # a rounded flowering shrub
        centre, radius = (0, 0.28, 0), 0.5
        blobs = [((0, 0.3, 0), (0.46, 0.3, 0.44)), ((0.3, 0.2, 0.12), (0.28, 0.21, 0.28)), ((-0.28, 0.22, -0.1), (0.3, 0.22, 0.28)), ((0.0, 0.2, -0.3), (0.26, 0.19, 0.25)), ((-0.12, 0.2, 0.3), (0.24, 0.18, 0.24)), ((0.12, 0.44, 0.0), (0.24, 0.16, 0.24))]
        blobs = blobs[:(6, 4, 3)[lod]]
        crown(leaves, blobs, centre, radius, lod, rng, 80, rough=0.3, soft=0.4)
        for k in range((6, 3, 0)[lod]):
            a = rng.random() * TAU
            trunk.tube([(math.cos(a) * 0.05, 0, math.sin(a) * 0.05), (math.cos(a) * 0.08, 0.1, math.sin(a) * 0.08)], [0.014, 0.01], 5, BARK, cap_end=True)
        flowers = ['#f4f0e6', '#e86a8a', '#f3c84a']
        for k in range((16, 7, 3)[lod]):
            a, el = rng.random() * TAU, 0.3 + rng.random() * 0.9
            x, z = math.cos(a) * math.cos(el) * 0.47, math.sin(a) * math.cos(el) * 0.45
            y = 0.3 + math.sin(el) * 0.3
            trunk.blob((x, y, z), 0.03, flowers[k % 3], detail=0 if lod else 1, rough=0.25, seed=k)
    else:                 # a fern / spiky frond clump
        n = (11, 8, 6)[lod]
        for k in range(n):
            a = k / n * TAU + rng.random() * 0.4
            ln = 0.5 + rng.random() * 0.18
            el = 0.95 + rng.random() * 0.5 if k % 3 == 0 else 0.55 + rng.random() * 0.4
            palm_frond(leaves, (0, 0.02, 0), a, ln, el, pick(rng, 0.8, 1.2), 0 if lod == 0 else 1 if lod == 1 else 2, rng, width=0.006)
            # bushes are drawn single-sided: a second, darker pass for the underside
        trunk.tube([(0, 0, 0), (0, 0.06, 0), (0, 0.1, 0)], [0.07, 0.05, 0.045], 6 if lod == 0 else 5, BARK, ridge=0.15 if lod == 0 else 0.0, seed=3)
        if lod == 0:
            for k in range(3):
                a = k / 3 * TAU + 0.5
                trunk.blob((math.cos(a) * 0.1, 0.16, math.sin(a) * 0.1), (0.022, 0.07, 0.022), '#c8553a', detail=1, rough=0.1, seed=k)
    return trunk, leaves


def agave(lod):
    """An agave rosette: thick, folded, tapering blades and, at full detail, a tall flower spike."""
    rng = random.Random(431)
    trunk, leaves = Organic('trunk'), Organic('leaves')
    n = (13, 9, 6)[lod]
    segs = (6, 4, 3)[lod]
    for k in range(n):
        a = k / n * TAU * 2.3 + rng.random() * 0.2
        ring = k / n
        inner = ring > 0.6
        ln = (0.46 - 0.2 * ring) * pick(rng, 0.9, 1.1) if not inner else 0.3
        el = 1.25 - 0.9 * (1 - ring) if not inner else 1.35
        out = (math.cos(a), 0.0, math.sin(a))
        pts = []
        for i in range(segs + 1):
            s = i / segs
            r = ln * s * math.cos(el * 0.55)
            y = ln * (math.sin(el) * s - 0.38 * s * s)
            pts.append((out[0] * r, 0.03 + y, out[2] * r))
        widths = [0.028 + 0.06 * math.sin(math.pi * clamp(i / segs * 0.9 + 0.1)) * (1 - i / segs * 0.4) for i in range(segs + 1)]
        widths[-1] = 0.0
        # blades are single-sided: a lit front and a darker back, folded into a V
        leaves.ribbon(pts, widths, norm((out[0] * -0.7, 1.0, out[2] * -0.7)), (0.82, 0.96, 0.9), (0.95, 1.0, 0.95), fold=-0.45, double=0.7)
    trunk.tube([(0, 0, 0), (0, 0.05, 0), (0, 0.1, 0)], [0.08, 0.06, 0.05], 6 if lod == 0 else 5, ('#8a9866', '#5c6a3e'))
    if lod == 0:
        trunk.tube([(0, 0.1, 0), (0.01, 0.5, 0), (0.02, 0.88, 0)], [0.02, 0.012, 0.006], 5, ('#a2ac72', '#6a7845'), cap_end=True)
        for k in range(7):
            a = k * 2.2
            y = 0.6 + k * 0.045
            trunk.blob((math.cos(a) * 0.045 + 0.015, y, math.sin(a) * 0.045), (0.03, 0.04, 0.03), '#f0d24a', detail=0, rough=0.2, seed=k)
    return trunk, leaves


EXTRA = {'palm': [fan_palm, twin_palm], 'broadleaf': [flame_tree, mangrove], 'pine': [cypress], 'bush': [agave]}
KINDS = {'palm': (palm, 3), 'broadleaf': (broadleaf, 3), 'pine': (pine, 3), 'bush': (bush, 2)}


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
