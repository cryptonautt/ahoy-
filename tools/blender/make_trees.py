"""
AHOY tree models for Blender 5.3 (bpy).

    blender -b -P tools/blender/make_trees.py [-- --preview DIR --blend FILE]

Writes packages/client/public/models/trees/trees.glb: for every tree kind of shared/src/settlements.ts (palm, broadleaf,
pine, bush) several variants (the last ones of each kind are tree types of their own: fan palm, twin palm, flame
tree, mangrove, cypress, agave), each as two meshes named  <kind>_<n>_trunk  and  <kind>_<n>_leaves  (plus the same with
`_mid` / `_low` for the medium and low graphics tiers). world/forest.ts instances them in place of its code-built shapes.

Contract with the game:
  - base of the trunk at the origin, +Y up, the whole tree is 1 unit tall: the game scales it by the tree's height h;
  - `leaves` carries near-white vertex colours (shading only): the game multiplies them by a per-tree green;
  - `trunk` carries its real colours (bark, coconuts, berries) and is not tinted;
  - palm fronds are single-sided (the game draws palm leaves double-sided); everything else is closed or two-sided.
"""
import bpy, math, os, random, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ahoy_bl import Builder, args, export_glb, mix, render_preview, repo_root, reset_scene, shade, TAU

BARK_PALM = ('#9a7a52', '#7d603f')
BARK = ('#6f5238', '#5a412c')
BARK_PINE = ('#6a4a34', '#523828')


def tube(b, pts, radii, sides, c0, c1, cap=True, a0=0.0):
    """A tube through pts (rings stay horizontal), bands alternating between two bark colours."""
    rings = [b.ring(p[0], p[1], p[2], r, sides, a0 + i * 0.3) for i, (p, r) in enumerate(zip(pts, radii))]
    for i in range(len(rings) - 1):
        b.loft(rings[i], rings[i + 1], c0 if i % 2 == 0 else c1)
    if cap: b.cap(rings[-1], c1)
    return rings


def frond(b, base, ang, length, up, droop, width, segs, tilt=0.0, tip_col=(1.0, 0.93, 0.62), base_col=(1, 1, 1)):
    """One arched palm frond: a V-section strip from `base` outward along `ang`, drooping at the tip."""
    dx, dz = math.cos(ang), math.sin(ang)
    px, pz = -dz, dx
    spine, left, right = [], [], []
    for i in range(segs + 1):
        s = i / segs
        r = length * (s ** 0.92)
        y = base[1] + length * (up * s - droop * s * s) + tilt * s
        w = width * math.sin(math.pi * (0.12 + 0.88 * s)) * (1.0 if i < segs else 0.0)
        c = (base[0] + dx * r, y + 0.012 * (1 - s), base[2] + dz * r)
        spine.append(c)
        left.append((c[0] + px * w, y - w * 0.45, c[2] + pz * w))
        right.append((c[0] - px * w, y - w * 0.45, c[2] - pz * w))
    for i in range(segs):
        t = (i + 0.5) / segs
        cl = mix(base_col, tip_col, t ** 1.6)
        cr = shade(cl, 0.86)
        if i == segs - 1:
            b.tri(spine[i], left[i], spine[i + 1], cl)
            b.tri(right[i], spine[i], spine[i + 1], cr)
        else:
            b.quad(spine[i], left[i], left[i + 1], spine[i + 1], cl)
            b.quad(right[i], spine[i], spine[i + 1], right[i + 1], cr)


def palm(variant, lod):
    """lod 0 = full (high graphics), 1 = mid (medium), 2 = low."""
    rng = random.Random(100 + variant)
    trunk, leaves = Builder(110 + variant), Builder(120 + variant)
    bend = (0.05, 0.17, 0.3)[variant]
    top_y = (0.9, 0.88, 0.84)[variant]
    segs, sides = ((5, 6), (4, 5), (3, 5))[lod]
    pts, radii = [], []
    for i in range(segs + 1):
        t = i / segs
        pts.append((bend * t * t, top_y * t, 0.02 * math.sin(t * 3.0) * variant))
        r = 0.05 * (1 - t) + 0.027 * t
        if i == 0: r *= 1.45                        # root flare
        elif lod == 0 and i % 2: r *= 1.1           # ringed bark
        radii.append(r)
    trunk.use('trunk', 0.06)
    tube(trunk, pts, radii, sides, BARK_PALM[0], BARK_PALM[1])
    top = pts[-1]
    # coconuts
    if lod == 0:
        for k in range(3):
            a = k / 3 * TAU + variant
            trunk.cone(top[0] + math.cos(a) * 0.035, top[1] - 0.045, top[2] + math.sin(a) * 0.035, 0.026, 0.05, 4, '#4a3220', c2='#6a4a2c')
    # the crown
    leaves.use('leaves', 0.05)
    n = (8, 7, 6)[lod]
    fsegs = (4, 3, 3)[lod]
    lean = math.atan2(bend, 0.5)
    for k in range(n):
        a = k / n * TAU + rng.random() * 0.35
        length = (0.4, 0.42, 0.44)[variant] * (0.88 + rng.random() * 0.24)
        up = 0.42 + rng.random() * 0.3
        droop = 0.9 + rng.random() * 0.45
        # fronds on the leaning side hang a little lower
        tilt = -0.06 * math.cos(a) * (lean * 2.0)
        frond(leaves, top, a, length, up, droop, 0.062 + rng.random() * 0.02, fsegs, tilt)
    if lod == 0:
        # two old fronds hanging under the crown and the bud: short upright fronds in the middle
        a = 0.9 + rng.random() * 0.6 + variant
        frond(leaves, (top[0], top[1] - 0.01, top[2]), a, 0.3, -0.1, 0.75, 0.05, 2, 0.0, tip_col=(1.0, 0.72, 0.4), base_col=(1.0, 0.86, 0.6))
        for k in range(2):
            a = k / 2 * TAU + 0.3
            frond(leaves, top, a, 0.2, 1.3, 0.9, 0.035, 2, 0.0, tip_col=(1.0, 1.0, 0.8))
    return trunk, leaves


def broadleaf(variant, lod):
    rng = random.Random(200 + variant)
    trunk, leaves = Builder(210 + variant), Builder(220 + variant)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    low = lod == 2
    sides = 6 if lod == 0 else 5
    top_c, bot_c = (1.0, 1.0, 0.92), (0.56, 0.62, 0.6)
    if variant == 0:      # a round, full crown
        pts = [(0, 0, 0), (0.005, 0.05, 0), (0.015, 0.25, 0.01), (0.0, 0.48, 0.0)]
        tube(trunk, pts, [0.075, 0.05, 0.042, 0.03], sides, BARK[0], BARK[1])
        blobs = [(0, 0.7, 0, 0.3, 0.27, 0.3, 1), (0.2, 0.6, 0.06, 0.2, 0.17, 0.2, 0), (-0.19, 0.62, -0.08, 0.2, 0.18, 0.21, 0),
                 (0.02, 0.6, 0.21, 0.19, 0.16, 0.19, 0), (-0.03, 0.63, -0.22, 0.2, 0.17, 0.19, 0)]
        branches = [((0.0, 0.4, 0.0), (0.17, 0.56, 0.05)), ((0.0, 0.42, 0.0), (-0.16, 0.58, -0.07))]
    elif variant == 1:    # a flat-topped umbrella tree
        pts = [(0, 0, 0), (0.0, 0.05, 0), (0.03, 0.3, 0.0), (0.06, 0.62, 0.02)]
        tube(trunk, pts, [0.07, 0.045, 0.036, 0.026], sides, BARK[0], BARK[1])
        blobs = [(0.06, 0.84, 0.02, 0.36, 0.15, 0.34, 1), (0.3, 0.76, -0.05, 0.2, 0.1, 0.19, 0), (-0.2, 0.78, 0.1, 0.22, 0.11, 0.2, 0),
                 (0.05, 0.74, -0.27, 0.19, 0.1, 0.18, 0)]
        branches = [((0.05, 0.55, 0.02), (0.27, 0.74, -0.04)), ((0.05, 0.55, 0.02), (-0.18, 0.75, 0.09)), ((0.05, 0.58, 0.02), (0.05, 0.72, -0.24))]
    else:                 # two trunks, a tall uneven crown
        tube(trunk, [(0, 0, 0), (0.0, 0.05, 0), (-0.04, 0.3, 0.02), (-0.1, 0.55, 0.03)], [0.07, 0.045, 0.034, 0.024], sides, BARK[0], BARK[1])
        tube(trunk, [(0.02, 0.1, 0), (0.08, 0.3, -0.02), (0.15, 0.53, -0.05)], [0.035, 0.03, 0.02], sides, BARK[1], BARK[0])
        blobs = [(-0.1, 0.76, 0.03, 0.25, 0.23, 0.25, 1), (0.16, 0.6, -0.05, 0.2, 0.18, 0.2, 0), (0.0, 0.58, 0.18, 0.17, 0.14, 0.17, 0),
                 (-0.22, 0.56, -0.1, 0.16, 0.14, 0.17, 0)]
        branches = []
    if lod == 0:
        for a, c in branches:
            ax = tuple(c[i] - a[i] for i in range(3))
            ln = math.sqrt(sum(v * v for v in ax))
            ay = tuple(v / ln for v in ax)
            trunk.obox(a, (ay[1], -ay[0], 0), ay, (0, 0, 1), 0.03, ln, 0.03, BARK[1])
    for i, (x, y, z, rx, ry, rz, det) in enumerate((blobs, blobs[:4], blobs[:3])[lod]):
        leaves.blob(x, y, z, rx, ry, rz, (1, 1, 1), detail=det if lod == 0 else 0, rough=0.16, c_top=top_c, c_bot=bot_c, flat_bottom=-ry * 0.55)
    return trunk, leaves


def pine(variant, lod):
    rng = random.Random(300 + variant)
    trunk, leaves = Builder(310 + variant), Builder(320 + variant)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    lean = (0.0, 0.0, 0.07)[variant]
    width = (0.2, 0.15, 0.19)[variant]
    tiers = ((5, 6, 4)[variant], 4, 3)[lod]
    sides = (8, 6, 6)[lod]
    tube(trunk, [(0, 0, 0), (0, 0.04, 0), (lean * 0.4, 0.4, 0), (lean, 0.92, 0)], [0.05, 0.032, 0.024, 0.006], 5, BARK_PINE[0], BARK_PINE[1], cap=False)
    y0 = 0.16
    for i in range(tiers):
        t = i / tiers
        yb = y0 + (0.84 - y0) * t
        th = (1.0 - y0) / tiers * 1.55
        r = width * (1 - t * 0.78) * (1.0 + (rng.random() - 0.5) * (0.25 if variant == 2 else 0.08))
        cx = lean * (yb / 0.92) + (rng.random() - 0.5) * (0.03 if variant == 2 else 0.0)
        a0 = rng.random()
        # a jagged skirt: alternate long and short points, the short ones lifted
        ring = []
        for k in range(sides):
            a = a0 + k / sides * TAU
            rr = r * (1.0 if k % 2 == 0 else 0.74)
            ring.append((cx + math.cos(a) * rr, yb - (0.0 if k % 2 else 0.03), math.sin(a) * rr))
        apex = (cx, min(1.0, yb + th), 0.0)
        hub = (cx, yb + 0.02, 0.0)
        for k in range(sides):
            j = (k + 1) % sides
            lit = 0.86 + 0.14 * (0.5 + 0.5 * math.cos(a0 + (k + 0.5) / sides * TAU - 0.8))
            leaves.tri(ring[j], ring[k], apex, (lit, lit, lit * 0.95))
            leaves.tri(ring[k], ring[j], hub, (0.5, 0.56, 0.55))          # shaded underside
    return trunk, leaves


def bush(variant, lod):
    rng = random.Random(400 + variant)
    trunk, leaves = Builder(410 + variant), Builder(420 + variant)
    trunk.use('trunk', 0.0)
    leaves.use('leaves', 0.05)
    top_c, bot_c = (1.0, 1.0, 0.9), (0.55, 0.62, 0.58)
    if variant == 0:      # a rounded flowering shrub
        blobs = [(0, 0.3, 0, 0.5, 0.33, 0.48), (0.3, 0.2, 0.12, 0.3, 0.22, 0.3), (-0.28, 0.22, -0.1, 0.32, 0.24, 0.3), (0.0, 0.2, -0.3, 0.28, 0.2, 0.27)]
        for x, y, z, rx, ry, rz in (blobs, blobs[:3], blobs[:2])[lod]:
            leaves.blob(x, y, z, rx, ry, rz, (1, 1, 1), rough=0.2, c_top=top_c, c_bot=bot_c, flat_bottom=-ry * 0.8)
        flowers = ['#f2efe6', '#e86a8a', '#f3c84a']
        for k in range((9, 5, 3)[lod]):
            a, el = rng.random() * TAU, 0.35 + rng.random() * 0.8
            x, z = math.cos(a) * math.cos(el) * 0.46, math.sin(a) * math.cos(el) * 0.44
            y = 0.3 + math.sin(el) * 0.3
            trunk.cone(x, y, z, 0.045, 0.05, 4, flowers[k % 3], a0=rng.random())
    else:                 # a spiky fern clump
        n = (7, 6, 5)[lod]
        for k in range(n):
            a = k / n * TAU + rng.random() * 0.4
            ln = 0.48 + rng.random() * 0.18
            up = 1.6 + rng.random() * 0.5
            b0 = len(leaves.faces)
            frond(leaves, (0, 0.02, 0), a, ln, up, 0.95, 0.07, 3, tip_col=(1.0, 0.96, 0.7))
            # fronds are single-sided: add the back faces, a little darker (bushes are drawn single-sided)
            for idx, c, m in list(leaves.faces[b0:]):
                leaves.faces.append((tuple(reversed(idx)), shade(c, 0.7), m))
        trunk.cyl(0, 0, 0, 0.07, 0.05, 0.1, 5, BARK[0], cap=True)
        if lod == 0:
            for k in range(3):
                a = k / 3 * TAU + 0.5
                trunk.cone(math.cos(a) * 0.1, 0.1, math.sin(a) * 0.1, 0.03, 0.22, 4, '#c8553a')
    return trunk, leaves


def fan_palm(lod):
    """A traveller's palm: a straight trunk and one flat fan of paddle leaves."""
    trunk, leaves = Builder(131), Builder(132)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    segs, sides = ((4, 6), (3, 5), (2, 5))[lod]
    top_y = 0.56
    pts = [(0.0, top_y * i / segs, 0.0) for i in range(segs + 1)]
    radii = [0.06 * (1.4 if i == 0 else 1.0) - 0.02 * i / segs for i in range(segs + 1)]
    tube(trunk, pts, radii, sides, BARK_PALM[0], BARK_PALM[1])
    n = (9, 7, 5)[lod]
    for k in range(n):
        th = (k / (n - 1) - 0.5) * 2.5                       # angle from straight up, in the fan's plane
        dx, dy = math.sin(th), math.cos(th)
        px, py = dy, -dx
        ln = 0.44 * (1.0 - 0.12 * abs(th))
        z = 0.018 * (1 if k % 2 else -1)
        base = (dx * 0.02, top_y - 0.02 + dy * 0.02, z)
        def at(s, w): return (base[0] + dx * ln * s + px * w, base[1] + dy * ln * s + py * w - 0.05 * s * s * abs(dx), z)
        lit = 0.86 + 0.14 * dy
        c0, c1 = (lit, lit, lit * 0.92), (lit, lit * 0.97, lit * 0.7)
        leaves.quad(at(0.0, 0.008), at(0.0, -0.008), at(0.42, -0.012), at(0.42, 0.012), (0.8, 0.86, 0.6))   # the stalk
        leaves.quad(at(0.42, 0.012), at(0.42, -0.012), at(0.62, -0.085), at(0.62, 0.085), c0)                # the paddle
        if lod == 0:
            leaves.quad(at(0.62, 0.085), at(0.62, -0.085), at(0.86, -0.07), at(0.86, 0.07), c0)
            leaves.tri(at(0.86, 0.07), at(0.86, -0.07), at(1.0, 0.0), c1)
        else:
            leaves.tri(at(0.62, 0.085), at(0.62, -0.085), at(1.0, 0.0), c1)
    return trunk, leaves


def twin_palm(lod):
    """Two coconut palms from one root: a tall one and a shorter one leaning the other way."""
    rng = random.Random(141)
    trunk, leaves = Builder(141), Builder(142)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    segs, sides = ((4, 5), (3, 5), (2, 5))[lod]
    n = (5, 4, 3)[lod]
    fsegs = (4, 3, 3)[lod]
    for bend_x, bend_z, top_y, r0 in ((0.2, 0.03, 0.86, 0.046), (-0.22, -0.08, 0.6, 0.04)):
        pts, radii = [], []
        for i in range(segs + 1):
            t = i / segs
            pts.append((bend_x * t * t + (0.02 if bend_x > 0 else -0.02), top_y * t, bend_z * t * t))
            radii.append((r0 * (1 - t) + 0.024 * t) * (1.4 if i == 0 else 1.0))
        tube(trunk, pts, radii, sides, BARK_PALM[0], BARK_PALM[1])
        top = pts[-1]
        if lod == 0:
            for k in range(2):
                a = k * 2.4 + top_y * 9
                trunk.cone(top[0] + math.cos(a) * 0.032, top[1] - 0.045, top[2] + math.sin(a) * 0.032, 0.024, 0.046, 4, '#4a3220', c2='#6a4a2c')
        for k in range(n):
            a = k / n * TAU + rng.random() * 0.5
            frond(leaves, top, a, 0.36 * (0.9 + rng.random() * 0.2), 0.45 + rng.random() * 0.3, 0.95 + rng.random() * 0.4, 0.06, fsegs)
    return trunk, leaves


def flame_tree(lod):
    """A flamboyant: a forked trunk, a wide flat crown and red blossom on top (blossom is in the untinted trunk mesh)."""
    rng = random.Random(231)
    trunk, leaves = Builder(231), Builder(232)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    sides = 6 if lod == 0 else 5
    tube(trunk, [(0, 0, 0), (0.0, 0.05, 0), (0.01, 0.3, 0.0)], [0.075, 0.048, 0.04], sides, BARK[0], BARK[1])
    tube(trunk, [(0.01, 0.28, 0.0), (0.14, 0.46, 0.03), (0.26, 0.62, 0.04)], [0.034, 0.028, 0.018], 5, BARK[1], BARK[0])
    tube(trunk, [(0.01, 0.28, 0.0), (-0.12, 0.47, -0.04), (-0.24, 0.64, -0.06)], [0.034, 0.028, 0.018], 5, BARK[0], BARK[1])
    top_c, bot_c = (1.0, 1.0, 0.9), (0.56, 0.62, 0.58)
    blobs = [(0.0, 0.76, 0.0, 0.42, 0.13, 0.36, 1), (0.3, 0.7, 0.06, 0.22, 0.1, 0.2, 0), (-0.29, 0.72, -0.08, 0.23, 0.1, 0.21, 0), (0.02, 0.71, -0.28, 0.2, 0.09, 0.18, 0)]
    for x, y, z, rx, ry, rz, det in (blobs, blobs[:3], blobs[:3])[lod]:
        leaves.blob(x, y, z, rx, ry, rz, (1, 1, 1), detail=det if lod == 0 else 0, rough=0.14, c_top=top_c, c_bot=bot_c, flat_bottom=-ry * 0.55)
    reds = ['#e2452b', '#f0672a', '#d83a3a']
    for k in range((9, 6, 4)[lod]):
        a, r = rng.random() * TAU, 0.08 + rng.random() * 0.3
        x, z = math.cos(a) * r, math.sin(a) * r * 0.85
        y = 0.76 + 0.115 * math.sqrt(max(0.0, 1 - (x / 0.42) ** 2 - (z / 0.36) ** 2))
        trunk.cone(x, y, z, 0.055, 0.04, 4, reds[k % 3], a0=rng.random())
    return trunk, leaves


def mangrove(lod):
    """A mangrove: stilt roots (kept inside the solid trunk radius), a short trunk and a low, wide crown."""
    trunk, leaves = Builder(241), Builder(242)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    hub = (0.0, 0.3, 0.0)
    n = (6, 5, 3)[lod]
    for k in range(n):
        a = k / n * TAU + 0.3
        r = 0.066 if k % 2 == 0 else 0.05          # inside the server's solid trunk radius: nobody walks through a root
        foot = (math.cos(a) * r, 0.0, math.sin(a) * r)
        knee = (math.cos(a) * r * 1.5, 0.15, math.sin(a) * r * 1.5)
        for p, q, w in (((foot, knee, 0.022), (knee, hub, 0.026)) if lod == 0 and k % 2 == 0 else ((foot, hub, 0.024),)):
            ax = tuple(q[i] - p[i] for i in range(3))
            ln = math.sqrt(sum(v * v for v in ax))
            ay = tuple(v / ln for v in ax)
            trunk.obox(p, (math.sin(a), 0, -math.cos(a)), ay, (0, 0, 1), w, ln, w, BARK[k % 2])
    tube(trunk, [(0, 0.27, 0), (0.02, 0.42, 0.0), (0.03, 0.58, 0.01)], [0.05, 0.04, 0.03], 5, BARK[0], BARK[1])
    top_c, bot_c = (1.0, 1.0, 0.9), (0.52, 0.6, 0.56)
    blobs = [(0.03, 0.74, 0.0, 0.36, 0.2, 0.34, 1), (0.27, 0.62, 0.1, 0.2, 0.13, 0.2, 0), (-0.26, 0.63, -0.06, 0.22, 0.14, 0.2, 0), (0.0, 0.62, -0.26, 0.19, 0.12, 0.18, 0)]
    for x, y, z, rx, ry, rz, det in (blobs, blobs[:3], blobs[:3])[lod]:
        leaves.blob(x, y, z, rx, ry, rz, (1, 1, 1), detail=det if lod == 0 else 0, rough=0.16, c_top=top_c, c_bot=bot_c, flat_bottom=-ry * 0.5)
    return trunk, leaves


def cypress(lod):
    """A tall, narrow cypress column."""
    trunk, leaves = Builder(331), Builder(332)
    trunk.use('trunk', 0.06)
    leaves.use('leaves', 0.05)
    tube(trunk, [(0, 0, 0), (0, 0.04, 0), (0, 0.2, 0)], [0.045, 0.03, 0.026], 5, BARK_PINE[0], BARK_PINE[1], cap=False)
    sides = (7, 6, 5)[lod]
    profile = ([(0.1, 0.05), (0.2, 0.105), (0.38, 0.12), (0.58, 0.105), (0.78, 0.07), (0.93, 0.03)],
               [(0.1, 0.05), (0.24, 0.115), (0.55, 0.105), (0.82, 0.06)],
               [(0.1, 0.06), (0.3, 0.115), (0.7, 0.08)])[lod]
    rings = [leaves.ring(0.012 * math.sin(y * 9), y, 0.0, r, sides, i * 0.45) for i, (y, r) in enumerate(profile)]
    for i in range(len(rings) - 1):
        lit = 0.74 + 0.26 * (i + 1) / len(rings)
        leaves.loft(rings[i], rings[i + 1], (lit, lit, lit * 0.94))
    leaves.cap(rings[0], (0.5, 0.56, 0.55))
    top = rings[-1]
    apex = leaves.ring(0.0, 1.0, 0.0, 0.002, sides, 0.0)
    leaves.loft(top, apex, (1.0, 1.0, 0.9))
    return trunk, leaves


def agave(lod):
    """An agave rosette: thick upright blades and, at full detail, a tall flower spike."""
    rng = random.Random(431)
    trunk, leaves = Builder(431), Builder(432)
    trunk.use('trunk', 0.0)
    leaves.use('leaves', 0.05)
    n = (9, 7, 6)[lod]
    for k in range(n):
        a = k / n * TAU + rng.random() * 0.3
        inner = k % 3 == 0
        b0 = len(leaves.faces)
        frond(leaves, (0, 0.03, 0), a, 0.34 if inner else 0.5, 2.3 if inner else 1.25, 0.45, 0.085, 2, tip_col=(0.86, 0.96, 0.9), base_col=(0.92, 1.0, 0.95))
        for idx, c, m in list(leaves.faces[b0:]):
            leaves.faces.append((tuple(reversed(idx)), shade(c, 0.72), m))
    trunk.cyl(0, 0, 0, 0.08, 0.06, 0.1, 5, '#7c8a5c', cap=True)
    if lod == 0:
        trunk.cyl(0, 0.1, 0, 0.018, 0.01, 0.8, 4, '#9aa56a', cap=True)
        for k in range(5):
            a = k * 2.2
            trunk.cone(math.cos(a) * 0.05, 0.62 + k * 0.06, math.sin(a) * 0.05, 0.035, 0.05, 4, '#f0d24a')
    return trunk, leaves


EXTRA = {'palm': [fan_palm, twin_palm], 'broadleaf': [flame_tree, mangrove], 'pine': [cypress], 'bush': [agave]}
KINDS = {'palm': (palm, 3), 'broadleaf': (broadleaf, 3), 'pine': (pine, 3), 'bush': (bush, 2)}


def main():
    a = args()
    root = repo_root()
    out = a.get('out', os.path.join(root, 'packages', 'client', 'public', 'models', 'trees', 'trees.glb'))
    reset_scene()
    made = []
    for kind, (fn, n) in KINDS.items():
        for v in range(n + len(EXTRA[kind])):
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
            render_preview(os.path.join(a['preview'], 'trees.png'), target=(x / 2 - 3, 4.2, 0), dist=58 * max(1.0, x / 72), elev=10, azim=0, res=(2600, 700))
            render_preview(os.path.join(a['preview'], 'trees_a.png'), target=(10, 4.5, 0), dist=30, elev=12, azim=20, res=(1600, 900))
            render_preview(os.path.join(a['preview'], 'trees_b.png'), target=(48, 4.5, 0), dist=34, elev=12, azim=-15, res=(1600, 900))


if __name__ == '__main__':
    main()
