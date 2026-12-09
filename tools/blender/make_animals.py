"""
AHOY animal models for Blender 5.3 (bpy): iguana, flamingo, hermit crab, pelican, fruit bat.

    blender -b -P tools/blender/make_animals.py [-- --preview DIR --blend FILE]

Writes packages/client/public/models/animals/animals.glb. world/animals.ts animates an animal as a few rigid parts
(body, head, tail, legs, wings, claws) that turn about a joint; this file supplies the SHAPE of each part.

Contract with the game:
  - per part a mesh named <species>_<n>, n = the part's index in SPECS[species].parts of world/animals.ts: the sculpted
    skin (ahoy_bl.Clay: lumps fused, smoothed and reduced by Blender; smooth normals). A part may also have
    <species>_<n>_d: crisp details with flat faces (eyes, spikes, wing membranes). The game merges the two;
  - each mesh is in the part's own space: the joint (JOINTS below = the `pos` of that part in animals.ts) is the origin;
  - body space: +Z forward, +X right, +Y up, feet on y = 0 (flyers: the body centre is the origin), metres;
  - real vertex colours (not tinted); faces seen from both sides (wings) are doubled, the game draws front faces only.
A species whose parts are not all here keeps its code-built shape.
"""
import bpy, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ahoy_bl import Builder, Clay, args, empty, export_glb, render_preview, repo_root, reset_scene, shade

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


class Part:
    """One rigid part: a sculpted clay skin (smooth) plus crisp details (flat faces: eyes, spikes, wing membranes)."""
    def __init__(self, i, joint):
        self.joint = joint
        self.clay = Clay(joint)
        self.d = Builder(500 + i)
        self.d.use('animal', 0.03)
        self.d.transform(lambda p, j=joint: (p[0] - j[0], p[1] - j[1], p[2] - j[2]))
        self.tris, self.smooth, self.voxel = 300, 3, None

    def budget(self, tris, smooth=3, voxel=None):
        self.tris, self.smooth, self.voxel = tris, smooth, voxel
        return self


def parts(species):
    return [Part(i, j) for i, (_, j) in enumerate(JOINTS[species])]


def iguana():
    body, head, tail, *legs = ps = parts('iguana')
    G, D, BELLY = '#6f9a3c', '#4f7a2c', '#b9c77a'
    body.clay.ball((0, 0.13, 0), (0.08, 0.062, 0.25), G, BELLY)
    body.clay.ball((0, 0.135, 0.13), (0.072, 0.06, 0.12), G, BELLY)           # shoulders
    body.clay.ball((0, 0.125, -0.15), (0.066, 0.054, 0.13), D, BELLY)         # hips
    body.budget(320)
    for k in range(7): body.d.cone(0, 0.178 - abs(k - 3) * 0.006, -0.2 + k * 0.065, 0.012, 0.05, 3, '#3f6a2a')
    head.clay.limb((0, 0.15, 0.22), (0, 0.165, 0.33), 0.052, 0.044, G)        # the neck
    head.clay.ball((0, 0.165, 0.36), (0.045, 0.038, 0.06), G, BELLY)
    head.clay.ball((0, 0.155, 0.41), (0.03, 0.024, 0.035), D, BELLY)          # the snout
    head.clay.ball((0, 0.105, 0.3), (0.011, 0.045, 0.04), '#c9d48a')          # the dewlap
    head.budget(260, smooth=2)
    for sx in (-1, 1): head.d.box(sx * 0.04, 0.172, 0.365, 0.012, 0.018, 0.018, '#1a1411')
    for k in range(2): head.d.cone(0, 0.195, 0.3 + k * 0.035, 0.01, 0.035, 3, '#3f6a2a')
    tail.clay.chain([(0, 0.12, -0.2), (0, 0.075, -0.5), (0.03, 0.04, -0.74), (0.08, 0.022, -0.95)], [0.052, 0.032, 0.018, 0.007], G)
    tail.budget(160, smooth=2)
    for p, (_, j) in zip(legs, JOINTS['iguana'][3:]):
        sx = 1 if j[0] > 0 else -1
        knee, ankle = (j[0] + sx * 0.07, 0.06, j[2] + 0.03), (j[0] + sx * 0.082, 0.02, j[2] + 0.05)
        p.clay.limb(j, knee, 0.03, 0.022, D)
        p.clay.limb(knee, ankle, 0.022, 0.016, G)
        p.clay.ball((j[0] + sx * 0.088, 0.013, j[2] + 0.075), (0.028, 0.013, 0.045), D)
        p.budget(110, smooth=2)
    return ps


def flamingo():
    body, head, wl, wr, ll, lr = ps = parts('flamingo')
    P, DP, PALE, LEG = '#f08a9c', '#e8708a', '#f7c0c8', '#e07a8c'
    body.clay.ball((0, 0.72, 0), (0.112, 0.112, 0.2), P, PALE)
    body.clay.ball((0, 0.745, 0.1), (0.08, 0.085, 0.09), '#f4a0ae', PALE)     # the chest
    body.clay.limb((0, 0.74, -0.14), (0, 0.7, -0.32), 0.06, 0.018, DP)        # the tail
    body.budget(320)
    neck = [(0, 0.79, 0.15), (0, 0.95, 0.27), (0, 1.1, 0.225), (0, 1.22, 0.25)]
    head.clay.chain(neck, [0.03, 0.022, 0.02, 0.02], P)
    head.clay.ball((0, 1.25, 0.28), (0.04, 0.04, 0.052), P, PALE)
    head.clay.limb((0, 1.25, 0.32), (0, 1.2, 0.4), 0.022, 0.018, '#f3d9c0')
    head.clay.limb((0, 1.2, 0.4), (0, 1.145, 0.41), 0.018, 0.008, '#1f1a18')  # the black, bent tip of the bill
    head.budget(340, smooth=2)
    for sx in (-1, 1): head.d.box(sx * 0.036, 1.256, 0.3, 0.01, 0.014, 0.014, '#f3e36a')
    for p, sx in ((wl, -1), (wr, 1)):
        p.clay.ball((sx * 0.112, 0.75, -0.03), (0.03, 0.085, 0.17), DP)
        p.clay.limb((sx * 0.118, 0.715, -0.08), (sx * 0.118, 0.69, -0.26), 0.03, 0.01, '#1f1a18')   # black flight feathers
        p.budget(120)
    for p, sx in ((ll, -1), (lr, 1)):
        p.clay.limb((sx * 0.05, 0.62, 0), (sx * 0.05, 0.33, 0.012), 0.014, 0.011, LEG)
        p.clay.ball((sx * 0.05, 0.33, 0.012), 0.019, DP)                                     # the knee
        p.clay.limb((sx * 0.05, 0.33, 0.012), (sx * 0.05, 0.02, 0), 0.011, 0.01, LEG)
        p.clay.ball((sx * 0.05, 0.012, 0.03), (0.034, 0.012, 0.05), DP)
        p.budget(150, smooth=1)
    return ps


def hermit_crab():
    body, cl, cr, *legs = ps = parts('hermit_crab')
    SHELL, BAND, C = '#e8dcc0', '#b8703f', '#d9764a'
    body.clay.ball((0, 0.105, -0.03), (0.088, 0.078, 0.088), SHELL)
    body.clay.ball((0.012, 0.165, -0.05), (0.055, 0.04, 0.055), BAND)                        # the whorls of the shell
    body.clay.ball((0.02, 0.2, -0.06), (0.032, 0.028, 0.032), SHELL)
    body.clay.ball((0.024, 0.225, -0.066), 0.014, BAND)
    body.clay.ball((0, 0.05, 0.07), (0.046, 0.03, 0.046), C)                                 # the crab in the doorway
    body.budget(340, smooth=2)
    for sx in (-1, 1):
        body.d.box(sx * 0.025, 0.075, 0.1, 0.008, 0.045, 0.008, C)
        body.d.box(sx * 0.025, 0.118, 0.1, 0.016, 0.016, 0.016, '#1a1411')
    cl.clay.ball((-0.075, 0.05, 0.145), (0.04, 0.03, 0.055), shade(C, 1.1))                  # the big left claw
    cl.clay.ball((-0.06, 0.042, 0.2), (0.02, 0.016, 0.03), shade(C, 0.72))
    cl.budget(110, smooth=2)
    cr.clay.ball((0.07, 0.045, 0.135), (0.026, 0.022, 0.04), shade(C, 1.1))
    cr.clay.ball((0.062, 0.04, 0.175), (0.014, 0.012, 0.022), shade(C, 0.72))
    cr.budget(90, smooth=2)
    for p, (_, j) in zip(legs, JOINTS['hermit_crab'][3:]):
        sx = 1 if j[0] > 0 else -1
        mid = (j[0] + sx * 0.05, 0.06, j[2] + 0.02)
        p.clay.limb(j, mid, 0.01, 0.008, C)
        p.clay.limb(mid, (j[0] + sx * 0.075, 0.008, j[2] + 0.035), 0.008, 0.004, shade(C, 0.8))
        p.budget(60, smooth=1)
    return ps


def pelican():
    body, head, wl, wr = ps = parts('pelican')
    B, DARK, W, BILL = '#8a7a68', '#3d3630', '#f3efe2', '#e0a43a'
    body.clay.ball((0, 0, 0), (0.108, 0.1, 0.26), B, '#e9e2d2')
    body.clay.ball((0, 0.012, 0.14), (0.09, 0.09, 0.1), '#7a6c5c', '#e9e2d2')
    body.clay.limb((0, 0.0, -0.2), (0, -0.01, -0.4), 0.065, 0.02, DARK)                      # the tail
    body.budget(320)
    for sx in (-1, 1): body.d.box(sx * 0.04, -0.11, -0.12, 0.035, 0.02, 0.09, '#5a5048')    # feet tucked back
    head.clay.limb((0, 0.03, 0.2), (0, 0.12, 0.3), 0.048, 0.042, W)
    head.clay.ball((0, 0.14, 0.33), (0.054, 0.054, 0.068), W)
    head.clay.ball((0, 0.17, 0.31), (0.035, 0.025, 0.04), '#e8d48a')                         # the yellow crown
    head.clay.limb((0, 0.145, 0.38), (0, 0.085, 0.7), 0.024, 0.012, BILL)
    head.clay.ball((0, 0.075, 0.5), (0.02, 0.046, 0.13), '#c9783a')                          # the pouch
    head.budget(340, smooth=2)
    for sx in (-1, 1): head.d.box(sx * 0.05, 0.15, 0.35, 0.01, 0.018, 0.018, '#1a1411')
    for p, sx in ((wl, -1), (wr, 1)):
        y = 0.03
        p.clay.limb((sx * 0.09, y, 0.12), (sx * 0.42, y + 0.02, 0.115), 0.026, 0.02, '#6e6052')   # the arm of the wing
        p.clay.limb((sx * 0.42, y + 0.02, 0.115), (sx * 0.62, y + 0.01, 0.07), 0.02, 0.01, '#6e6052')
        p.budget(90, smooth=2)
        inner = [(sx * 0.09, y, 0.13), (sx * 0.42, y + 0.02, 0.12), (sx * 0.45, y + 0.02, -0.13), (sx * 0.09, y, -0.12)]
        outer = [(sx * 0.42, y + 0.02, 0.12), (sx * 0.62, y + 0.01, 0.07), (sx * 0.6, y + 0.01, -0.12), (sx * 0.45, y + 0.02, -0.13)]
        tip = [(sx * 0.62, y + 0.01, 0.07), (sx * 0.74, y, -0.04), (sx * 0.6, y + 0.01, -0.12)]
        for pts, c in ((inner, B), (outer, '#6e6052'), (tip, DARK)):
            both(p.d, pts if sx < 0 else tuple(reversed(pts)), c, '#d9d2c2' if c != DARK else DARK)
    return ps


def fruit_bat():
    body, head, wl, wr = ps = parts('fruit_bat')
    FUR, LIGHT, SKIN = '#5a4032', '#8a6a45', '#3a2a22'
    body.clay.ball((0, 0, 0), (0.05, 0.055, 0.1), FUR, LIGHT)
    body.clay.ball((0, 0.012, 0.06), (0.056, 0.05, 0.05), '#a8703a')                         # the russet collar
    body.budget(260, smooth=2)
    for sx in (-1, 1): body.d.box(sx * 0.02, -0.06, -0.1, 0.012, 0.03, 0.03, SKIN)
    head.clay.ball((0, 0.03, 0.14), (0.04, 0.04, 0.05), '#7a5638')
    head.clay.limb((0, 0.022, 0.16), (0, 0.014, 0.205), 0.022, 0.012, FUR)                   # a fox's snout
    for sx in (-1, 1): head.clay.limb((sx * 0.026, 0.055, 0.125), (sx * 0.036, 0.108, 0.12), 0.015, 0.004, SKIN)   # ears
    head.budget(260, smooth=1)
    head.d.box(0, 0.012, 0.212, 0.012, 0.01, 0.008, '#1a1411')
    for sx in (-1, 1): head.d.box(sx * 0.031, 0.036, 0.172, 0.008, 0.012, 0.012, '#1a1411')
    for p, sx in ((wl, -1), (wr, 1)):
        y = 0.02
        S, W, T = (sx * 0.045, y, 0.04), (sx * 0.22, y + 0.02, 0.1), (sx * 0.45, y, 0.02)
        F1, F2, H = (sx * 0.36, y, -0.1), (sx * 0.22, y, -0.13), (sx * 0.045, y, -0.09)
        M1, M2, M3 = (sx * 0.4, y, -0.03), (sx * 0.29, y, -0.09), (sx * 0.13, y, -0.08)    # the scalloped trailing edge
        for tri in ((S, W, M3), (S, M3, H), (W, F2, M3), (W, M2, F2), (W, F1, M2), (W, M1, F1), (W, T, M1)):
            both(p.d, tri if sx < 0 else tuple(reversed(tri)), SKIN, shade(SKIN, 0.8))
        p.clay.limb(S, W, 0.011, 0.008, FUR)                                                 # arm and finger bones
        p.clay.limb(W, T, 0.008, 0.004, FUR)
        p.clay.limb(W, F1, 0.005, 0.003, FUR)
        p.clay.limb(W, F2, 0.005, 0.003, FUR)
        p.budget(110, smooth=1, voxel=0.0025)
    return ps


MODELS = {'iguana': iguana, 'flamingo': flamingo, 'hermit_crab': hermit_crab, 'pelican': pelican, 'fruit_bat': fruit_bat}


def build(species, parent=None):
    """Create the objects of one animal: per part a sculpted skin <species>_<n> and, if it has any, crisp details
    <species>_<n>_d. With a parent, each sits at its joint (an assembled animal). Returns (objects, triangles)."""
    objs, tris = [], 0
    for i, p in enumerate(MODELS[species]()):
        made = []
        if p.clay.els:
            made.append(p.clay.to_object(f'{species}_{i}', p.tris, p.smooth, p.voxel))
            tris += p.clay.count
        if p.d.faces:
            made.append(p.d.to_object(f'{species}_{i}_d' if p.clay.els else f'{species}_{i}'))
            tris += p.d.triangles()
        for o in made:
            if parent is not None:
                o.parent = parent
                o.location = (p.joint[0], -p.joint[2], p.joint[1])
            objs.append(o)
    return objs, tris


def main():
    a = args()
    root = repo_root()
    out = a.get('out', os.path.join(root, 'packages', 'client', 'public', 'models', 'animals', 'animals.glb'))
    reset_scene()
    for sp in MODELS:
        made, tris = build(sp)
        print(f"ANIMAL {sp}: {len(JOINTS[sp])} parts, {tris} tris")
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
