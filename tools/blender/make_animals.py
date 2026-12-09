"""
AHOY animal models for Blender 5.3 (bpy): iguana, flamingo, hermit crab, pelican, fruit bat.

    blender -b -P tools/blender/make_animals.py [-- --preview DIR --blend FILE]

Writes packages/client/public/models/animals/animals.glb. world/animals.ts animates an animal as a few rigid parts
(body, head, tail, legs, wings, claws) that turn about a joint; this file supplies the SHAPE of each part.

Contract with the game:
  - one mesh per part, named <species>_<n>, n = the part's index in SPECS[species].parts of world/animals.ts;
  - each mesh is in the part's own space: the joint (JOINTS below = the `pos` of that part in animals.ts) is the origin;
  - body space: +Z forward, +X right, +Y up, feet on y = 0 (flyers: the body centre is the origin), metres;
  - real vertex colours (not tinted); faces seen from both sides (wings) are doubled, the game draws front faces only.
A species whose parts are not all here keeps its code-built shape.
"""
import bpy, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ahoy_bl import Builder, args, empty, export_glb, render_preview, repo_root, reset_scene, shade

# The joints: (anim, (x, y, z)) per part, in the order of SPECS[species].parts in world/animals.ts.
JOINTS = {
    'iguana': [('body', (0, 0.13, 0)), ('head', (0, 0.15, 0.27)), ('tail', (0, 0.12, -0.25)),
               ('leg', (-0.1, 0.09, 0.15)), ('leg', (0.1, 0.09, 0.15)), ('leg', (-0.1, 0.09, -0.15)), ('leg', (0.1, 0.09, -0.15))],
    'flamingo': [('body', (0, 0.72, 0)), ('head', (0, 0.8, 0.17)), ('wing', (-0.11, 0.76, 0)), ('wing', (0.11, 0.76, 0)),
                 ('leg', (-0.05, 0.62, 0)), ('leg', (0.05, 0.62, 0))],
    'hermit_crab': [('body', (0, 0.06, 0)), ('claw', (-0.06, 0.05, 0.1)), ('claw', (0.06, 0.05, 0.1)),
                    ('leg', (-0.07, 0.05, 0.06)), ('leg', (0.07, 0.05, 0.06)), ('leg', (-0.07, 0.05, 0.0)), ('leg', (0.07, 0.05, 0.0))],
    'pelican': [('body', (0, 0, 0)), ('head', (0, 0.08, 0.26)), ('wing', (-0.09, 0.03, 0.02)), ('wing', (0.09, 0.03, 0.02))],
    'fruit_bat': [('body', (0, 0, 0)), ('head', (0, 0.02, 0.11)), ('wing', (-0.045, 0.02, 0)), ('wing', (0.045, 0.02, 0))],
}
HEIGHT = {'pelican': 1.0, 'fruit_bat': 0.8}   # where the flyers hang in the showcase


def norm(v):
    l = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / l for c in v)


def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def limb(b, p0, p1, w, c, d=None):
    """A square bar from p0 to p1."""
    ay = norm(tuple(p1[i] - p0[i] for i in range(3)))
    ax = norm(cross(ay, (0, 0, 1) if abs(ay[2]) < 0.9 else (1, 0, 0)))
    az = cross(ax, ay)
    ln = math.sqrt(sum((p1[i] - p0[i]) ** 2 for i in range(3)))
    b.obox(p0, ax, ay, az, w, ln, d or w, c)


def both(b, pts, c, under=None):
    """A flat polygon seen from both sides (darker underneath)."""
    b.poly(pts, c)
    b.poly(tuple(reversed(pts)), under or shade(c, 0.75))


def parts(species):
    """One Builder per part; shapes are written in body space and stored relative to the part's joint."""
    out = []
    for i, (_, j) in enumerate(JOINTS[species]):
        b = Builder(500 + i)
        b.use('animal', 0.035)
        b.transform(lambda p, j=j: (p[0] - j[0], p[1] - j[1], p[2] - j[2]))
        out.append(b)
    return out


def iguana():
    body, head, tail, *legs = parts('iguana')
    G, D, BELLY = '#6f9a3c', '#4f7a2c', '#b9c77a'
    body.blob(0, 0.13, 0, 0.085, 0.07, 0.27, G, detail=1, rough=0.05, c_top=D, c_bot=BELLY)
    for k in range(7): body.cone(0, 0.185 - abs(k - 3) * 0.006, -0.2 + k * 0.065, 0.012, 0.045, 3, '#3f6a2a')
    head.blob(0, 0.16, 0.33, 0.05, 0.045, 0.085, G, rough=0.04, c_top=D, c_bot=BELLY)
    head.box(0, 0.075, 0.29, 0.012, 0.07, 0.07, '#c9d48a')                               # the dewlap
    for sx in (-1, 1): head.box(sx * 0.042, 0.17, 0.35, 0.012, 0.02, 0.02, '#1a1411')
    for k in range(2): head.cone(0, 0.195, 0.3 + k * 0.035, 0.01, 0.035, 3, '#3f6a2a')
    limb(tail, (0, 0.12, -0.24), (0, 0.075, -0.5), 0.06, G)
    limb(tail, (0, 0.075, -0.5), (0.03, 0.035, -0.74), 0.04, D)
    limb(tail, (0.03, 0.035, -0.74), (0.08, 0.015, -0.95), 0.02, G)
    for b, (_, j) in zip(legs, JOINTS['iguana'][3:]):
        sx = 1 if j[0] > 0 else -1
        limb(b, j, (j[0] + sx * 0.07, 0.055, j[2] + 0.03), 0.04, D)
        limb(b, (j[0] + sx * 0.07, 0.055, j[2] + 0.03), (j[0] + sx * 0.08, 0.012, j[2] + 0.05), 0.03, G)
        b.box(j[0] + sx * 0.085, 0, j[2] + 0.07, 0.06, 0.018, 0.09, D)
    return [body, head, tail, *legs]


def flamingo():
    body, head, wl, wr, ll, lr = parts('flamingo')
    P, DP, PALE, LEG = '#f08a9c', '#e8708a', '#f7c0c8', '#e07a8c'
    body.blob(0, 0.72, 0, 0.12, 0.12, 0.2, P, detail=1, rough=0.05, c_top='#f4a0ae', c_bot=PALE)
    limb(body, (0, 0.74, -0.16), (0, 0.69, -0.33), 0.08, DP, 0.04)                       # tail feathers
    neck = [(0, 0.8, 0.16), (0, 0.95, 0.27), (0, 1.1, 0.22), (0, 1.22, 0.25)]
    for a, b in zip(neck, neck[1:]): limb(head, a, b, 0.042, P)
    head.blob(0, 1.25, 0.28, 0.045, 0.045, 0.06, P, rough=0.03, c_top='#f4a0ae', c_bot=PALE)
    limb(head, (0, 1.25, 0.32), (0, 1.2, 0.4), 0.036, '#f3d9c0')
    limb(head, (0, 1.2, 0.4), (0, 1.14, 0.41), 0.03, '#1f1a18')
    for sx in (-1, 1): head.box(sx * 0.04, 1.255, 0.3, 0.01, 0.016, 0.016, '#f3e36a')
    for b, sx in ((wl, -1), (wr, 1)):
        b.blob(sx * 0.115, 0.75, -0.03, 0.028, 0.09, 0.17, DP, rough=0.04, c_top=P, c_bot=DP)
        limb(b, (sx * 0.125, 0.7, -0.08), (sx * 0.125, 0.69, -0.24), 0.02, '#1f1a18', 0.05)   # black flight feathers
    for b, sx in ((ll, -1), (lr, 1)):
        limb(b, (sx * 0.05, 0.62, 0), (sx * 0.05, 0.33, 0.012), 0.022, LEG)
        b.blob(sx * 0.05, 0.33, 0.012, 0.02, 0.02, 0.02, DP, rough=0.0)                        # the knee
        limb(b, (sx * 0.05, 0.33, 0.012), (sx * 0.05, 0.015, 0), 0.02, LEG)
        b.box(sx * 0.05, 0, 0.03, 0.07, 0.015, 0.1, DP)
    return [body, head, wl, wr, ll, lr]


def hermit_crab():
    body, cl, cr, *legs = parts('hermit_crab')
    SHELL, BAND, C = '#e8dcc0', '#b8703f', '#d9764a'
    body.blob(0, 0.105, -0.03, 0.09, 0.08, 0.09, SHELL, detail=1, rough=0.04, c_top=BAND, c_bot=SHELL)
    body.cone(0.015, 0.16, -0.055, 0.055, 0.06, 6, BAND, c2=SHELL)                       # the spire
    body.cyl(0, 0.03, 0.035, 0.06, 0.05, 0.03, 6, shade(SHELL, 0.8))                     # the lip of the opening
    body.box(0, 0.03, 0.07, 0.085, 0.045, 0.07, C, top=shade(C, 1.15))
    for sx in (-1, 1):
        body.box(sx * 0.025, 0.075, 0.1, 0.008, 0.045, 0.008, C)
        body.box(sx * 0.025, 0.118, 0.1, 0.016, 0.016, 0.016, '#1a1411')
    cl.blob(-0.075, 0.05, 0.145, 0.04, 0.032, 0.055, shade(C, 1.1), rough=0.03)          # the big left claw
    cl.box(-0.06, 0.03, 0.19, 0.025, 0.02, 0.04, shade(C, 0.75))
    cr.blob(0.07, 0.045, 0.135, 0.026, 0.022, 0.04, shade(C, 1.1), rough=0.03)
    cr.box(0.062, 0.032, 0.17, 0.018, 0.015, 0.03, shade(C, 0.75))
    for b, (_, j) in zip(legs, JOINTS['hermit_crab'][3:]):
        sx = 1 if j[0] > 0 else -1
        limb(b, j, (j[0] + sx * 0.05, 0.06, j[2] + 0.02), 0.016, C)
        limb(b, (j[0] + sx * 0.05, 0.06, j[2] + 0.02), (j[0] + sx * 0.075, 0.004, j[2] + 0.035), 0.012, shade(C, 0.8))
    return [body, cl, cr, *legs]


def pelican():
    body, head, wl, wr = parts('pelican')
    B, DARK, W, BILL = '#8a7a68', '#3d3630', '#f3efe2', '#e0a43a'
    body.blob(0, 0, 0, 0.11, 0.1, 0.27, B, detail=1, rough=0.05, c_top='#7a6c5c', c_bot='#e9e2d2')
    limb(body, (0, 0.0, -0.24), (0, -0.01, -0.4), 0.13, DARK, 0.03)                      # the tail
    for sx in (-1, 1): body.box(sx * 0.04, -0.11, -0.12, 0.035, 0.02, 0.09, '#5a5048')   # feet tucked back
    limb(head, (0, 0.03, 0.2), (0, 0.12, 0.3), 0.075, W)
    head.blob(0, 0.14, 0.33, 0.055, 0.055, 0.07, W, rough=0.03, c_top='#e8d48a', c_bot=W)
    limb(head, (0, 0.145, 0.38), (0, 0.085, 0.7), 0.04, BILL, 0.03)
    limb(head, (0, 0.105, 0.4), (0, 0.04, 0.64), 0.035, '#c9783a', 0.07)                 # the pouch
    for sx in (-1, 1): head.box(sx * 0.05, 0.15, 0.35, 0.01, 0.018, 0.018, '#1a1411')
    for b, sx in ((wl, -1), (wr, 1)):
        y = 0.03
        inner = [(sx * 0.09, y, 0.15), (sx * 0.42, y + 0.02, 0.13), (sx * 0.45, y + 0.02, -0.13), (sx * 0.09, y, -0.12)]
        outer = [(sx * 0.42, y + 0.02, 0.13), (sx * 0.62, y + 0.01, 0.08), (sx * 0.6, y + 0.01, -0.12), (sx * 0.45, y + 0.02, -0.13)]
        tip = [(sx * 0.62, y + 0.01, 0.08), (sx * 0.74, y, -0.04), (sx * 0.6, y + 0.01, -0.12)]
        for pts, c in ((inner, B), (outer, '#6e6052'), (tip, DARK)):
            both(b, pts if sx < 0 else tuple(reversed(pts)), c, '#d9d2c2' if c != DARK else DARK)
        limb(b, (sx * 0.09, y, 0.13), (sx * 0.6, y + 0.01, 0.09), 0.03, '#6e6052', 0.04)       # the leading edge
    return [body, head, wl, wr]


def fruit_bat():
    body, head, wl, wr = parts('fruit_bat')
    FUR, LIGHT, SKIN = '#5a4032', '#8a6a45', '#3a2a22'
    body.blob(0, 0, 0, 0.05, 0.055, 0.1, FUR, rough=0.05, c_top=FUR, c_bot=LIGHT)
    body.blob(0, 0.01, 0.06, 0.055, 0.05, 0.05, '#a8703a', rough=0.05)                   # the russet collar
    for sx in (-1, 1): body.box(sx * 0.02, -0.06, -0.1, 0.012, 0.03, 0.03, SKIN)
    head.blob(0, 0.03, 0.14, 0.04, 0.04, 0.05, '#7a5638', rough=0.03)
    head.box(0, 0.005, 0.18, 0.03, 0.028, 0.04, FUR)                                     # a fox's snout
    head.box(0, 0.012, 0.2, 0.014, 0.012, 0.01, '#1a1411')
    for sx in (-1, 1):
        head.cone(sx * 0.028, 0.06, 0.125, 0.016, 0.05, 3, SKIN)
        head.box(sx * 0.03, 0.035, 0.17, 0.008, 0.012, 0.012, '#1a1411')
    for b, sx in ((wl, -1), (wr, 1)):
        y = 0.02
        S, W, T = (sx * 0.045, y, 0.04), (sx * 0.22, y + 0.02, 0.1), (sx * 0.45, y, 0.02)
        F1, F2, H = (sx * 0.36, y, -0.1), (sx * 0.22, y, -0.13), (sx * 0.045, y, -0.09)
        M1, M2 = (sx * 0.4, y, -0.03), (sx * 0.29, y, -0.09)                             # the scalloped trailing edge
        M3 = (sx * 0.13, y, -0.08)
        for tri in ((S, W, M3), (S, M3, H), (W, F2, M3), (W, M2, F2), (W, F1, M2), (W, M1, F1), (W, T, M1)):
            both(b, tri if sx < 0 else tuple(reversed(tri)), SKIN, shade(SKIN, 0.8))
        limb(b, S, W, 0.014, FUR)
        limb(b, W, T, 0.01, FUR)
        limb(b, W, F1, 0.006, FUR)
        limb(b, W, F2, 0.006, FUR)
    return [body, head, wl, wr]


MODELS = {'iguana': iguana, 'flamingo': flamingo, 'hermit_crab': hermit_crab, 'pelican': pelican, 'fruit_bat': fruit_bat}


def build(species, parent=None, at=(0, 0, 0), scale=1.0):
    """Create the part objects of one animal. With a parent, each part sits at its joint (an assembled animal)."""
    objs = []
    for i, b in enumerate(MODELS[species]()):
        o = b.to_object(f'{species}_{i}')
        if parent is not None:
            j = JOINTS[species][i][1]
            o.parent = parent
            o.location = (j[0], -j[2], j[1])
        objs.append((o, b.triangles()))
    return objs


def main():
    a = args()
    root = repo_root()
    out = a.get('out', os.path.join(root, 'packages', 'client', 'public', 'models', 'animals', 'animals.glb'))
    reset_scene()
    for sp in MODELS:
        made = build(sp)
        print(f"ANIMAL {sp}: {len(made)} parts, {sum(t for _, t in made)} tris")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    size = export_glb(out)
    print(f"ANIMALS wrote {out} ({size / 1024:.0f} KiB)")
    if a.get('preview') or a.get('blend'):
        # put each animal together at its joints and stand them in a row to look at
        reset_scene()
        x = 0.0
        for sp in MODELS:
            e = empty(sp, location=(x, HEIGHT.get(sp, 0.0), 0))
            build(sp, parent=e)
            x += 1.5
        ground = Builder(); ground.use('ground'); ground.box(x / 2 - 0.75, -0.1, 0, x + 3, 0.1, 6, '#e3d3a0')
        ground.to_object('Ground')
        if a.get('blend'):
            os.makedirs(os.path.dirname(a['blend']), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=a['blend'])
        if a.get('preview'):
            os.makedirs(a['preview'], exist_ok=True)
            render_preview(os.path.join(a['preview'], 'animals.png'), target=(x / 2 - 0.75, 0.6, 0), dist=7.5, elev=12, azim=25, res=(2200, 800))
            render_preview(os.path.join(a['preview'], 'animals_b.png'), target=(x / 2 - 0.75, 0.6, 0), dist=7.5, elev=30, azim=-35, res=(2200, 800))


if __name__ == '__main__':
    main()
