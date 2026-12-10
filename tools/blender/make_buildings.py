"""
AHOY building models for Blender 5.3 (bpy).

    blender -b -P tools/blender/make_buildings.py [-- --preview DIR --blend FILE]

Writes packages/client/public/models/buildings/buildings.glb: one mesh per building kind of shared/src/settlements.ts
(houses in three variants per roof type), named  <kind>[_<roof>]_<n>.  world/settlements.ts scales each to the
building's footprint and wall height and merges it into the island's village mesh in place of its code-built boxes.

Contract with the game:
  - building-local frame: origin at the floor centre, +X across the front, +Z toward the door, +Y up, metres;
  - custom properties w, d, h on each object = the size the model was built at (the game scales by b.w/w, b.h/h, b.d/d);
  - the MATERIAL NAME of each part says what the game does with it:
        wall, roof, canvas, awning1, awning2   near-white vertex colours, multiplied by that building's colour
        solid                                  vertex colours used as they are
        window                                 goes to the window mesh (dark by day, glowing at night)
        chimney                                only on buildings that have a chimney (smoke rises from its top)
    and a suffix @1 / @2 = only at medium / high graphics detail (no suffix = always).
"""
import bpy, math, os, random, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism import gable_plaster, half_timber, plaster_walls, roof_slopes, rubble
from ahoy_bl import Builder, args, export_glb, hex3, mix, render_preview, repo_root, reset_scene, shade, TAU, WHITE

PLANK, PLANK_LIGHT, STONE, STONE_DARK, DOOR = '#6a4a30', '#8a6a46', '#8d887e', '#6e695f', '#4a3220'
TIMBER, IRON, ROPE = '#4f3826', '#2a2a2a', '#b9a27a'
SHUTTERS = ['#2f6d8f', '#3f7a4c', '#a8452f']


# ───────── shared parts ─────────
def stones(b, x, y, z, w, h, d, n, mat='solid@1', c0=STONE, c1=STONE_DARK):
    """A course of n stone blocks along X (front and back faces of a w x d footing)."""
    b.use(mat, 0.1)
    for i in range(n):
        bw = w / n
        cx = x - w / 2 + bw * (i + 0.5)
        c = mix(c0, c1, b.rng.random())
        for sz in (1, -1):
            b.box(cx, y, z + sz * (d / 2), bw * 0.94, h, 0.1, c)


def plinth(b, w, d, hgt=0.45):
    b.use('solid@1', 0.06)
    b.box(0, 0, 0, w + 0.14, hgt, d + 0.14, STONE_DARK)


def door(b, x, z, w=1.0, h=1.95, face=1, arch=False):
    """A plank door on the wall at depth z, facing +Z (face=1) or -Z."""
    zz = z + 0.04 * face
    b.use('solid', 0.05)
    b.box(x, 0.08, zz, w, h, 0.08, DOOR)
    b.use('solid@1', 0.05)
    b.box(x, 0.0, zz + 0.3 * face, w + 0.5, 0.14, 0.6, STONE)                       # step
    for sx in (-1, 1): b.box(x + sx * (w / 2 + 0.07), 0.08, zz + 0.02 * face, 0.14, h + 0.1, 0.12, TIMBER)
    b.box(x, h + 0.08, zz + 0.02 * face, w + 0.36, 0.16, 0.14, TIMBER)
    b.use('solid@2', 0.0)
    for k in (-1, 0, 1): b.box(x + k * w / 3, 0.12, zz + 0.045 * face, 0.03, h - 0.1, 0.02, shade(DOOR, 0.7))
    b.box(x + w * 0.3, 0.95, zz + 0.07 * face, 0.08, 0.08, 0.05, '#c9a23a')          # handle
    if arch:
        b.use('solid@1'); b.box(x, h + 0.24, zz, w * 0.6, 0.2, 0.1, STONE_DARK)


def window(b, x, y, z, w=0.75, h=0.8, shutter=None, face=1, box=False, detail=1):
    """A window on a wall facing +Z / -Z at depth z. Pane -> window mesh; frame, shutters and flower box -> solid."""
    zz = z + 0.04 * face
    b.use(f'window@{detail}', 0.0)
    b.box(x, y, zz, w, h, 0.06, WHITE)
    b.use(f'solid@{detail}', 0.04)
    b.box(x, y - 0.08, zz + 0.03 * face, w + 0.24, 0.08, 0.14, TIMBER)               # sill
    b.box(x, y + h, zz + 0.02 * face, w + 0.2, 0.08, 0.1, TIMBER)                     # lintel
    if shutter:
        for sx in (-1, 1): b.box(x + sx * (w / 2 + 0.2), y, zz, 0.34, h, 0.06, shutter)
    b.use('solid@2', 0.0)
    b.box(x, y, zz + 0.035 * face, 0.05, h, 0.03, TIMBER)
    b.box(x, y + h / 2 - 0.025, zz + 0.035 * face, w, 0.05, 0.03, TIMBER)
    if box:
        b.box(x, y - 0.3, zz + 0.14 * face, w + 0.1, 0.2, 0.22, PLANK)
        for k in range(4):
            b.cone(x - w / 2 + 0.12 + k * (w - 0.24) / 3, y - 0.1, zz + 0.14 * face, 0.09, 0.16, 4, ['#e8556a', '#f3d24a', '#f2efe6', '#e8556a'][k])


def side_window(b, x, y, z, w=0.7, h=0.75, face=1, detail=2):
    """A window on a side wall (facing +X / -X) at x."""
    xx = x + 0.04 * face
    b.use(f'window@{detail}', 0.0)
    b.box(xx, y, z, 0.06, h, w, WHITE)
    b.use(f'solid@{detail}', 0.04)
    b.box(xx + 0.03 * face, y - 0.08, z, 0.14, 0.08, w + 0.24, TIMBER)
    b.box(xx + 0.02 * face, y + h, z, 0.1, 0.08, w + 0.2, TIMBER)


def gable_roof(b, w, d, y, rise, over, courses, thick, ridge_x=False, mat='roof', wall_mat='wall', gable_col=WHITE, cap=True, real=False):
    """
    A pitched roof over a w x d box whose top is at y. Ridge along Z (gable faces the front) unless ridge_x.
    Each slope is `courses` overlapping strips (a stepped, shingled look). Gable ends are closed with the wall material.
    """
    if ridge_x:
        b.transform(lambda p: (p[2], p[1], -p[0]))
        span, length = d, w
    else:
        span, length = w, d
    hs, hl = span / 2 + over, length / 2 + over
    eave_y = y - rise * over / (span / 2)
    for side in (-1, 1):
        for i in range(courses):
            t0, t1 = i / courses, (i + 1) / courses
            x0, x1 = side * hs * (1 - t0), side * hs * (1 - t1)
            y0, y1 = eave_y + (y + rise - eave_y) * t0 + thick, eave_y + (y + rise - eave_y) * t1 + thick * 0.25
            k = 0.9 + 0.1 * ((i * 7 + (side + 1)) % 3) / 2
            c = shade(WHITE, k if side > 0 else k * 0.93)
            b.use(mat, 0.035)
            if side > 0: b.quad((x0, y0, hl), (x0, y0, -hl), (x1, y1, -hl), (x1, y1, hl), c)
            else: b.quad((x0, y0, -hl), (x0, y0, hl), (x1, y1, hl), (x1, y1, -hl), c)
            # the riser under the lower edge of this course
            yb = y0 - thick if i == 0 else eave_y + (y + rise - eave_y) * t0 + thick * 0.25
            cr = shade(WHITE, 0.62)
            if side > 0: b.quad((x0, yb, hl), (x0, yb, -hl), (x0, y0, -hl), (x0, y0, hl), cr)
            else: b.quad((x0, yb, -hl), (x0, yb, hl), (x0, y0, hl), (x0, y0, -hl), cr)
    # underside of the eaves (seen from below) and the roof's end faces
    b.use(mat, 0.0)
    for sz in (-1, 1):
        a, bb, c = (-hs, eave_y, sz * hl), (hs, eave_y, sz * hl), (0, y + rise + thick * 0.25, sz * hl)
        a2, b2, c2 = (-hs, eave_y + thick, sz * hl), (hs, eave_y + thick, sz * hl), c
        col_e = shade(WHITE, 0.55)
        if sz > 0:
            b.quad(a, (0, y + rise - thick * 0.6, sz * hl), c, a2, col_e); b.quad((0, y + rise - thick * 0.6, sz * hl), bb, b2, c, col_e)
        else:
            b.quad(a2, c, (0, y + rise - thick * 0.6, sz * hl), a, col_e); b.quad(c, b2, bb, (0, y + rise - thick * 0.6, sz * hl), col_e)
    b.quad((-hs, eave_y, -hl), (-hs, eave_y, hl), (-span / 2, y, hl), (-span / 2, y, -hl), shade(WHITE, 0.5))
    b.quad((hs, eave_y, hl), (hs, eave_y, -hl), (span / 2, y, -hl), (span / 2, y, hl), shade(WHITE, 0.5))
    # gable walls
    b.use(wall_mat, 0.03)
    b.tri((-span / 2, y, length / 2), (span / 2, y, length / 2), (0, y + rise, length / 2), gable_col)
    b.tri((span / 2, y, -length / 2), (-span / 2, y, -length / 2), (0, y + rise, -length / 2), gable_col)
    if cap:
        b.use(mat + '@1', 0.0)
        b.box(0, y + rise + thick * 0.25 - 0.04, 0, 0.3, 0.14, hl * 2 + 0.06, shade(WHITE, 0.7))
    if real:      # the high tier: thatch bundles or pan tiles over the slabs, and plastered gable ends (see realism.py)
        b.use(mat + '@2', 0.0)
        roof_slopes(b, hs, hl, eave_y, y, rise, 'thatch' if thick >= 0.15 else 'tile', courses, thick, seed=int(span * 10 + length))
        if wall_mat == 'wall': gable_plaster(b, span, length, y, rise)
    b.transform(None)


def timber_frame(b, w, d, h, front_braces=True):
    b.use('solid@1', 0.05)
    for sx in (-1, 1):
        for sz in (-1, 1): b.box(sx * w / 2, 0.0, sz * d / 2, 0.2, h, 0.2, TIMBER)
    for sz in (-1, 1): b.box(0, h - 0.2, sz * (d / 2 + 0.02), w, 0.2, 0.08, TIMBER)
    for sx in (-1, 1): b.box(sx * (w / 2 + 0.02), h - 0.2, 0, 0.08, 0.2, d, TIMBER)
    if front_braces:
        b.use('solid@2', 0.05)
        b.box(0, 1.0, d / 2 + 0.02, w, 0.12, 0.06, TIMBER)
        b.box(0, 1.0, -d / 2 - 0.02, w, 0.12, 0.06, TIMBER)


def chimney(b, cx, cz, y0, top):
    b.use('chimney@1', 0.08)
    b.box(cx, y0, cz, 0.72, top - y0, 0.72, STONE)
    b.box(cx, top, cz, 0.92, 0.14, 0.92, STONE_DARK)
    b.box(cx, top + 0.14, cz, 0.5, 0.16, 0.5, '#3a2f2a')


def barrel(b, x, z, mat='solid@1', y=0.0, r=0.4, h=0.85):
    b.use(mat, 0.05)
    b.cyl(x, y, z, r * 0.88, r, h * 0.5, 8, '#7a5230')
    b.cyl(x, y + h * 0.5, z, r, r * 0.88, h * 0.5, 8, '#7a5230', cap=True)
    b.use('solid@2', 0.0)
    b.cyl(x, y + h * 0.22, z, r * 0.97, r * 0.99, 0.07, 8, IRON)
    b.cyl(x, y + h * 0.72, z, r * 0.99, r * 0.95, 0.07, 8, IRON)


def crate(b, x, y, z, s, mat='solid@1'):
    b.use(mat, 0.06)
    b.box(x, y, z, s, s, s, '#a07a48', '#b08a54')
    b.use('solid@2', 0.0)
    for sx in (-1, 1): b.box(x + sx * s * 0.42, y, z + s / 2 + 0.01, s * 0.12, s, 0.03, '#7d5c34')
    b.box(x, y + s * 0.44, z + s / 2 + 0.01, s, s * 0.12, 0.03, '#7d5c34')


def rowboat(b, x, y, z, yaw, hull, mat='solid', length=3.8, beam=1.4):
    """A small boat: a tapered open hull with thwarts. yaw 0 = bow toward +Z."""
    c, s = math.cos(yaw), math.sin(yaw)
    b.transform(lambda p: (x + p[0] * c + p[2] * s, y + p[1], z - p[0] * s + p[2] * c))
    b.use(mat, 0.04)
    stations = [(-length / 2, 0.55, 0.0), (-length * 0.3, 0.95, -0.12), (0.1, 1.0, -0.15), (length * 0.32, 0.7, -0.08), (length / 2, 0.06, 0.12)]
    keel, port, star = [], [], []
    for zz, k, dy in stations:
        half = beam / 2 * k
        keel.append((0, dy, zz)); port.append((-half, 0.5, zz)); star.append((half, 0.5, zz))
    inner = shade(hull, 0.55)
    for i in range(len(stations) - 1):
        b.quad(keel[i], keel[i + 1], port[i + 1], port[i], hull)          # outer port
        b.quad(keel[i + 1], keel[i], star[i], star[i + 1], hull)          # outer starboard
        b.quad(port[i], port[i + 1], keel[i + 1], keel[i], inner)          # inner faces
        b.quad(star[i + 1], star[i], keel[i], keel[i + 1], inner)
    b.tri(port[0], keel[0], star[0], shade(hull, 0.8)); b.tri(star[0], keel[0], port[0], inner)   # transom
    b.use('solid@1', 0.0)
    for zz in (-length * 0.22, length * 0.12): b.box(0, 0.36, zz, beam * 0.86, 0.05, 0.26, PLANK_LIGHT)
    b.use('solid@2', 0.0)
    b.obox((0.25, 0.42, -0.3), (1, 0, 0), (0, 0.05, 1), (0, 1, 0), 0.07, 2.2, 0.04, '#c9b48a')     # an oar across the thwarts
    b.transform(None)


def lantern(b, x, y, z, detail=1):
    b.use(f'window@{detail}', 0.0)
    b.box(x, y, z, 0.2, 0.26, 0.2, WHITE)
    b.use(f'solid@{detail}', 0.0)
    b.box(x, y + 0.26, z, 0.26, 0.05, 0.26, IRON); b.box(x, y - 0.04, z, 0.24, 0.04, 0.24, IRON)


# ───────── buildings ─────────
def house(variant, roof):
    w, d, h = 6.25, 5.2, 2.75
    b = Builder(1000 + variant * 7 + (0 if roof == 'thatch' else 3))
    courses, thick = (3, 0.2) if roof == 'thatch' else (6, 0.08)
    ridge_x = variant == 1
    rise = max(1.3, d * 0.4) if ridge_x else max(1.2, w * 0.34)
    b.use('wall', 0.03); b.box(0, 0, 0, w, h, d, WHITE, WHITE)
    plinth(b, w, d)
    timber_frame(b, w, d, h)
    rr = random.Random(77 + variant * 5 + (0 if roof == 'thatch' else 1))
    plaster_walls(b, w, d, h, seed=variant + (0 if roof == 'thatch' else 4)); half_timber(b, w, d, h, rr); rubble(b, w, d, 0.45, rr)
    gable_roof(b, w, d, h, rise, 0.45, courses, thick, ridge_x, real=True)
    door(b, 0, d / 2)
    sh = SHUTTERS[variant]
    for sx in (-1, 1): window(b, sx * w * 0.3, 1.1, d / 2, shutter=sh, box=variant == 1)
    side_window(b, w / 2, 1.15, 0, face=1); side_window(b, -w / 2, 1.15, 0, face=-1)
    window(b, 0, 1.2, -d / 2, face=-1, detail=2)
    # chimney: same place as the game's own (cx = 0.22 w, cz = -0.18 d), up through the roof
    code_rise = max(1.2, w * 0.34)                        # the game's own rise: its smoke starts at this chimney top
    chimney(b, w * 0.22, -d * 0.18, h - 0.2, h + code_rise * 0.35 + code_rise * 0.9 + 0.8)
    if not ridge_x:
        b.use('window@2'); b.box(0, h + rise * 0.3, d / 2 + 0.03, 0.5, 0.5, 0.05, WHITE)         # attic window
        b.use('solid@2', 0.03); b.box(0, h + rise * 0.3 - 0.07, d / 2 + 0.05, 0.7, 0.07, 0.08, TIMBER)
    if variant == 1:      # a little porch roof over the door
        b.use('solid@1', 0.04)
        for sx in (-1, 1): b.box(sx * 0.95, 0, d / 2 + 0.95, 0.14, 2.15, 0.14, TIMBER)
        b.use('roof@1', 0.04)
        b.quad((-1.25, 2.1, d / 2 + 1.2), (1.25, 2.1, d / 2 + 1.2), (1.25, 2.55, d / 2), (-1.25, 2.55, d / 2), shade(WHITE, 0.92))
        b.quad((-1.25, 2.55, d / 2), (1.25, 2.55, d / 2), (1.25, 2.1, d / 2 + 1.2), (-1.25, 2.1, d / 2 + 1.2), shade(WHITE, 0.5))
    if variant == 2:      # a wood store against the right wall
        b.use('solid@1', 0.05)
        for sz in (-1, 1): b.box(w / 2 + 0.75, 0, sz * 1.0, 0.12, 1.5, 0.12, TIMBER)
        b.quad((w / 2, 1.9, -1.25), (w / 2, 1.9, 1.25), (w / 2 + 0.95, 1.45, 1.25), (w / 2 + 0.95, 1.45, -1.25), PLANK)
        b.quad((w / 2 + 0.95, 1.45, -1.25), (w / 2 + 0.95, 1.45, 1.25), (w / 2, 1.9, 1.25), (w / 2, 1.9, -1.25), shade(PLANK, 0.6))
        b.use('solid@2', 0.12)
        for i in range(4):
            for j in range(3 - (i > 1)):
                b.box(w / 2 + 0.42, 0.02 + j * 0.3, -0.75 + i * 0.5, 0.7, 0.28, 0.45, '#9a744a', '#c7a878')
    if variant == 0:      # a bench and a barrel by the door
        barrel(b, w / 2 - 0.6, d / 2 + 0.5)
        b.use('solid@2', 0.04)
        b.box(-w * 0.3, 0.42, d / 2 + 0.45, 1.5, 0.07, 0.36, PLANK_LIGHT)
        for sx in (-1, 1): b.box(-w * 0.3 + sx * 0.6, 0, d / 2 + 0.45, 0.1, 0.42, 0.3, PLANK)
    return b, (w, d, h)


def tavern():
    w, d, h = 10.0, 7.5, 3.4
    b = Builder(2000)
    rise = max(1.2, w * 0.34)
    b.use('wall', 0.03); b.box(0, 0, 0, w, h, d, WHITE, WHITE)
    plinth(b, w, d, 0.5)
    timber_frame(b, w, d, h)
    b.use('solid@2', 0.05)
    for sx in (-1, 1):       # diagonal braces on the front
        b.obox((sx * w * 0.42, h * 0.45, d / 2 + 0.03), (0.7 * sx, 0.7, 0), (-0.7 * sx, 0.7, 0), (0, 0, 1), 0.12, 1.5, 0.06, TIMBER)
    rr = random.Random(2001)
    plaster_walls(b, w, d, h, y0=0.45, seed=9); rubble(b, w, d, 0.5, rr)
    gable_roof(b, w, d, h, rise, 0.5, 7, 0.09, real=True)
    door(b, 0, d / 2, w=1.3, h=2.1)
    for sx in (-1, 1): window(b, sx * w * 0.3, 1.2, d / 2, w=1.0, h=0.95, shutter=SHUTTERS[2])
    for sx in (-1, 1): window(b, sx * 1.1, h + 0.5, d / 2, w=0.7, h=0.8)          # upper windows in the gable
    for sz in (-1, 1):
        side_window(b, w / 2, 1.25, sz * d * 0.22, face=1); side_window(b, -w / 2, 1.25, sz * d * 0.22, face=-1)
    chimney(b, w * 0.22, -d * 0.18, h - 0.2, h + rise * 0.35 + rise * 0.9 + 0.8)
    # porch: a deck, posts, a lean-to roof, a rail
    b.use('solid', 0.05); b.box(0, 0, d / 2 + 1.4, w * 0.7, 0.28, 2.8, PLANK_LIGHT)
    for sx in (-1, -0.33, 0.33, 1): b.box(sx * w * 0.32, 0.28, d / 2 + 2.6, 0.2, 2.3, 0.2, PLANK)
    b.use('roof', 0.04)
    x0, x1, zf, zb = -w * 0.37, w * 0.37, d / 2 + 2.95, d / 2
    for i in range(3):
        t0, t1 = i / 3, (i + 1) / 3
        b.quad((x0, 2.5 + 0.6 * t0 + 0.06, zf - (zf - zb) * t0), (x1, 2.5 + 0.6 * t0 + 0.06, zf - (zf - zb) * t0),
               (x1, 2.5 + 0.6 * t1, zf - (zf - zb) * t1), (x0, 2.5 + 0.6 * t1, zf - (zf - zb) * t1), shade(WHITE, 0.9 + 0.05 * i))
    b.quad((x0, 2.5, zb), (x1, 2.5, zb), (x1, 2.5, zf), (x0, 2.5, zf), shade(WHITE, 0.5))
    b.use('solid@2', 0.04)
    for sx in (-1, 1):
        b.box(sx * w * 0.215, 1.1, d / 2 + 2.6, w * 0.2, 0.08, 0.1, PLANK)
        for k in range(4): b.box(sx * (w * 0.13 + k * w * 0.057), 0.28, d / 2 + 2.6, 0.06, 0.85, 0.06, PLANK_LIGHT)
    # the sign on a post, a lantern, barrels and a crate
    sx, sz = w / 2 + 0.55, d / 2 + 1.5
    b.use('solid', 0.04)
    b.box(sx, 0, sz, 0.16, 3.1, 0.16, PLANK); b.box(sx - 0.45, 2.85, sz, 1.0, 0.1, 0.1, PLANK)
    b.box(sx - 0.55, 1.95, sz, 0.9, 0.75, 0.08, '#7a4a24', '#8a5a2e')
    b.use('solid@1', 0.0)
    b.cyl(sx - 0.55, 2.12, sz + 0.05, 0.14, 0.16, 0.3, 6, '#d4a72c', cap=True)                # the mug on the sign
    b.box(sx - 0.36, 2.2, sz + 0.05, 0.08, 0.16, 0.04, '#d4a72c')
    lantern(b, -0.95, 2.0, d / 2 + 0.2)
    barrel(b, -w / 2 - 0.9, d / 2 - 0.2); barrel(b, -w / 2 - 0.9, d / 2 + 0.7)
    crate(b, w / 2 + 1.0, 0, d / 2 + 0.3, 0.8)
    b.use('solid@2', 0.04)
    b.box(-w * 0.2, 0.7, d / 2 + 1.6, 1.4, 0.07, 0.7, PLANK_LIGHT); b.box(-w * 0.2, 0.28, d / 2 + 1.6, 0.12, 0.42, 0.12, PLANK)   # a table
    for k in (-1, 1): b.box(-w * 0.2 + k * 0.95, 0.28, d / 2 + 1.6, 0.4, 0.4, 0.4, '#8a6238')
    return b, (w, d, h)


def longhouse():
    w, d, h = 15.0, 7.0, 3.2
    b = Builder(3000)
    rise = max(1.3, d * 0.38)
    # log walls: horizontal courses in alternating tones
    b.use('wall', 0.04)
    n = 6
    for i in range(n):
        k = 1.0 if i % 2 == 0 else 0.9
        b.box(0, i * h / n, 0, w + (0.06 if i % 2 else 0), h / n, d + (0.06 if i % 2 else 0), shade(WHITE, k), shade(WHITE, k))
    plinth(b, w, d, 0.4)
    b.use('solid@1', 0.05)
    for sx in (-1, -0.34, 0.34, 1):
        for sz in (-1, 1): b.box(sx * w / 2 * 0.985, 0, sz * (d / 2 + 0.03), 0.3, h, 0.14, TIMBER)
    gable_roof(b, w, d, h, rise, 0.6, 4, 0.22, ridge_x=True, real=True)
    # crossed gable boards at both ends
    b.use('solid@1', 0.04)
    for sx in (-1, 1):
        for k in (-1, 1):
            b.obox((sx * (w / 2 + 0.62), h + rise - 0.7, 0), (0, 0.78, 0.62 * k), (0, 0.62, -0.78 * k), (1, 0, 0), 0.16, 1.9, 0.08, TIMBER)
    door(b, 0, d / 2, w=1.4, h=2.1)
    for k in (-1, 1): window(b, k * w * 0.3, 1.2, d / 2, w=0.9, h=0.7)
    window(b, 0, 1.2, -d / 2, face=-1, w=0.9, h=0.7, detail=2)
    chimney(b, w * 0.28, -d * 0.1, h - 0.2, h + rise * 0.35 + rise * 0.9 + 0.8)
    b.use('solid@2', 0.0)
    for k, c in ((-1, '#b8352c'), (1, '#2e6da4')):          # round shields by the door
        b.cyl(k * 1.6, 1.55, d / 2 + 0.06, 0.42, 0.42, 0.0001, 8, c)
        ring = b.ring(0, 0, 0, 0.42, 8)
        b.poly([(k * 1.6 + p[0], 1.55 + p[2], d / 2 + 0.07) for p in ring], c)
        b.box(k * 1.6, 1.47, d / 2 + 0.08, 0.16, 0.16, 0.05, '#c9a23a')
    b.use('solid@1', 0.12)
    for i in range(5):                                       # a wood pile at the left end
        for j in range(3 - (i % 2)):
            b.box(-w / 2 - 0.55, 0.02 + j * 0.3, -1.2 + i * 0.5, 0.85, 0.28, 0.45, '#9a744a', '#c7a878')
    return b, (w, d, h)


def storehouse():
    w, d, h = 6.5, 5.0, 3.0
    b = Builder(4000)
    rise = max(1.2, w * 0.34)
    b.use('wall', 0.03); b.box(0, 0, 0, w, h, d, WHITE, WHITE)
    b.use('wall@1', 0.05)                                    # board-and-batten walls
    for i in range(9):
        x = -w / 2 + (i + 0.5) * w / 9
        for sz in (-1, 1): b.box(x, 0.05, sz * (d / 2 + 0.03), 0.1, h - 0.05, 0.05, shade(WHITE, 0.82))
    for i in range(7):
        z = -d / 2 + (i + 0.5) * d / 7
        for sx in (-1, 1): b.box(sx * (w / 2 + 0.03), 0.05, z, 0.05, h - 0.05, 0.1, shade(WHITE, 0.82))
    plinth(b, w, d, 0.35)
    gable_roof(b, w, d, h, rise, 0.4, 5, 0.07)
    # a wide double door with cross braces, and a loft door under a hoist
    b.use('solid', 0.05); b.box(0, 0.06, d / 2 + 0.04, 2.3, 2.3, 0.08, DOOR)
    b.use('solid@1', 0.04)
    b.box(0, 0.06, d / 2 + 0.07, 0.06, 2.3, 0.05, shade(DOOR, 0.6))
    for sx in (-1, 1):
        b.obox((sx * 0.58, 1.2, d / 2 + 0.09), (0.7, 0.7 * sx, 0), (-0.7 * sx, 0.7, 0), (0, 0, 1), 0.1, 1.35, 0.04, shade(DOOR, 1.4))
        b.obox((sx * 0.58, 1.2, d / 2 + 0.09), (0.7, -0.7 * sx, 0), (0.7 * sx, 0.7, 0), (0, 0, 1), 0.1, 1.35, 0.04, shade(DOOR, 1.4))
    b.box(0, 2.36, d / 2 + 0.05, 2.7, 0.18, 0.12, TIMBER)
    b.use('solid@1', 0.04)
    b.box(0, h + 0.25, d / 2 + 0.04, 0.9, 0.95, 0.06, DOOR)
    b.use('solid@2', 0.0)
    b.box(0, h + rise * 0.72, d / 2 + 0.55, 0.14, 0.14, 1.2, TIMBER)                 # hoist beam
    b.box(0, h + rise * 0.72 - 1.3, d / 2 + 1.0, 0.03, 1.3, 0.03, ROPE)
    b.box(0, h + rise * 0.72 - 1.45, d / 2 + 1.0, 0.12, 0.15, 0.06, IRON)
    crate(b, -w / 2 + 0.8, 0, d / 2 + 0.7, 0.9); crate(b, -w / 2 + 1.8, 0, d / 2 + 0.6, 0.7); crate(b, -w / 2 + 1.3, 0.9, d / 2 + 0.65, 0.7)
    barrel(b, w / 2 - 0.8, d / 2 + 0.7)
    b.use('solid@2', 0.06)
    for k in range(3): b.blob(w / 2 - 1.9 + k * 0.42, 0.22, d / 2 + 0.75 + (k % 2) * 0.3, 0.3, 0.24, 0.26, '#c9b48a', rough=0.12)   # sacks
    return b, (w, d, h)


def boat_shed():
    w, d, h = 7.5, 4.2, 2.6
    b = Builder(5000)
    b.use('wall', 0.03)
    # three walls and an open front (the dark inside shows through the doorway)
    b.box(0, 0, -d / 2 + 0.1, w, h, 0.2, WHITE)
    for sx in (-1, 1): b.box(sx * (w / 2 - 0.1), 0, 0, 0.2, h, d, WHITE)
    for sx in (-1, 1): b.box(sx * w * 0.39, 0, d / 2 - 0.1, w * 0.22, h, 0.2, WHITE)
    b.box(0, h - 0.35, d / 2 - 0.1, w * 0.56, 0.35, 0.2, WHITE)
    b.use('solid', 0.0)
    b.box(0, 0, 0, w - 0.4, 0.06, d - 0.4, '#3a2c20'); b.box(0, 0.06, -d / 2 + 0.26, w - 0.4, h - 0.1, 0.06, '#2a1f17')
    b.use('wall@1', 0.05)
    for i in range(10):
        x = -w / 2 + (i + 0.5) * w / 10
        b.box(x, 0.05, -d / 2 - 0.02, 0.1, h - 0.05, 0.05, shade(WHITE, 0.82))
    # a single-pitch plank roof, high at the front
    b.use('roof', 0.05)
    n = 6
    for i in range(n):
        x0, x1 = -w / 2 - 0.35 + i * (w + 0.7) / n, -w / 2 - 0.35 + (i + 1) * (w + 0.7) / n
        k = shade(WHITE, 0.92 if i % 2 else 1.0)
        b.quad((x0, h + 1.0, d / 2 + 0.35), (x1, h + 1.0, d / 2 + 0.35), (x1, h + 0.05, -d / 2 - 0.35), (x0, h + 0.05, -d / 2 - 0.35), k)
    b.quad((-w / 2 - 0.35, h + 0.05, -d / 2 - 0.35), (w / 2 + 0.35, h + 0.05, -d / 2 - 0.35), (w / 2 + 0.35, h + 1.0, d / 2 + 0.35), (-w / 2 - 0.35, h + 1.0, d / 2 + 0.35), shade(WHITE, 0.5))
    b.use('wall', 0.03)
    for sx in (-1, 1):       # the triangular side walls under the roof
        pts = [(sx * (w / 2 - 0.1), h, -d / 2), (sx * (w / 2 - 0.1), h, d / 2), (sx * (w / 2 - 0.1), h + 0.95, d / 2)]
        b.tri(*(pts if sx < 0 else reversed(pts)), WHITE); b.tri(*(reversed(pts) if sx < 0 else pts), shade(WHITE, 0.6))
    b.box(0, h, d / 2 - 0.1, w, 0.95, 0.2, WHITE)
    # a boat inside on trestles and one drawn up beside the shed
    rowboat(b, 0, 0.35, 0.2, 0, '#3f6a8a', mat='solid@1', length=3.4)
    rowboat(b, w / 2 + 1.0, 0.0, 0.4, 0.15, '#7a4a2a', mat='solid@1')
    b.use('solid@2', 0.0)
    for k in range(2): b.obox((-w / 2 - 0.15 - k * 0.14, 0, d / 2 - 0.5 - k * 0.2), (1, 0, 0), (0.12, 1, 0), (0, 0, 1), 0.06, 2.6, 0.05, '#c9b48a')   # oars
    b.cyl(-w * 0.39, 1.5, d / 2 + 0.06, 0.2, 0.2, 0.16, 8, '#d94f3a', cap=True); b.cyl(w * 0.39, 1.3, d / 2 + 0.06, 0.2, 0.2, 0.16, 8, '#f0e6d2', cap=True)  # buoys
    return b, (w, d, h)


def market_stall():
    w, d, h = 3.2, 2.2, 2.2
    b = Builder(6000)
    b.use('solid', 0.05)
    for sx in (-1, 1):
        for sz in (-1, 1): b.box(sx * (w / 2 - 0.1), 0, sz * (d / 2 - 0.1), 0.12, h, 0.12, PLANK)
    b.box(0, 0, d / 2 - 0.45, w - 0.2, 0.9, 0.7, PLANK_LIGHT, '#a98458')
    # striped awning with a scalloped front edge
    stripes, zf, zb = 6, d / 2 + 0.4, -d / 2 - 0.05
    for i in range(stripes):
        xa, xb = -w / 2 - 0.15 + i * (w + 0.3) / stripes, -w / 2 - 0.15 + (i + 1) * (w + 0.3) / stripes
        b.use('awning2' if i % 2 else 'awning1', 0.03)
        b.quad((xa, h - 0.45, zf), (xb, h - 0.45, zf), (xb, h + 0.05, zb), (xa, h + 0.05, zb), WHITE)
        b.quad((xa, h + 0.05, zb), (xb, h + 0.05, zb), (xb, h - 0.45, zf), (xa, h - 0.45, zf), shade(WHITE, 0.6))
        b.tri((xa, h - 0.45, zf), ((xa + xb) / 2, h - 0.75, zf + 0.02), (xb, h - 0.45, zf), shade(WHITE, 0.9))
        b.tri((xb, h - 0.45, zf), ((xa + xb) / 2, h - 0.75, zf + 0.02), (xa, h - 0.45, zf), shade(WHITE, 0.6))
    b.use('solid@1', 0.0)
    goods = ['#d94f3a', '#e8b73a', '#5b9b4a', '#e8dcc0', '#8a5a9a']
    for i in range(5):                                       # baskets of goods on the counter
        x = -w / 2 + 0.5 + i * ((w - 1) / 4)
        b.box(x, 0.9, d / 2 - 0.45, 0.42, 0.12, 0.42, '#9a7a4a')
        for k in range(3): b.cone(x - 0.11 + k * 0.11, 1.02, d / 2 - 0.5 + (k % 2) * 0.1, 0.085, 0.13, 4, goods[i], a0=k)
    b.use('solid@2', 0.0)
    b.box(0, 0.2, -d / 2 + 0.4, w - 0.6, 0.5, 0.5, '#a07a48', '#b08a54')
    for k in range(3): b.box(-0.6 + k * 0.6, h - 0.75, 0.0, 0.03, 0.3, 0.03, ROPE)
    for k, c in enumerate(('#c9d2d8', '#d94f3a', '#e8b73a')): b.box(-0.6 + k * 0.6, h - 1.05, 0.0, 0.12, 0.3, 0.06, c)
    lantern(b, w / 2 - 0.3, h - 0.75, d / 2 - 0.2, 2)
    return b, (w, d, h)


def watchtower():
    w, d, h = 3.4, 3.4, 9.0
    b = Builder(7000)
    top = h - 2.6
    b.use('solid', 0.05)
    for sx in (-1, 1):
        for sz in (-1, 1):       # legs, splayed a little at the foot
            b.obox((sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05)), (1, 0, 0), (-sx * 0.035, 1, -sz * 0.035), (0, 0, 1), 0.34, top, 0.34, PLANK)
    b.use('solid@1', 0.05)
    for y in (2.2, 4.8):
        for sz in (-1, 1): b.box(0, y, sz * (d / 2 - 0.25), w - 0.5, 0.16, 0.16, PLANK_LIGHT)
        for sx in (-1, 1): b.box(sx * (w / 2 - 0.25), y, 0, 0.16, 0.16, d - 0.5, PLANK_LIGHT)
    b.use('solid@2', 0.05)
    for sz in (-1, 1):           # X braces front and back
        for k in (-1, 1):
            b.obox((0, 3.5, sz * (d / 2 - 0.25)), (0.75, 0.66 * k, 0), (-0.66 * k, 0.75, 0), (0, 0, 1), 0.1, 0.0001, 0.06, PLANK_LIGHT)
            b.obox((-k * 1.25, 2.4, sz * (d / 2 - 0.25)), (0, 0, 1), (k * 0.72, 0.69, 0), (1, 0, 0), 0.06, 3.4, 0.1, PLANK_LIGHT)
    b.use('solid', 0.05)
    b.box(0, top, 0, w + 0.9, 0.26, d + 0.9, PLANK_LIGHT)
    for sx in (-1, 1):
        for sz in (-1, 1): b.box(sx * (w / 2 - 0.1), top + 0.26, sz * (d / 2 - 0.1), 0.14, 1.9, 0.14, PLANK)
    b.use('solid@1', 0.05)
    e = (w + 0.9) / 2
    for rx, rz, rw, rd in ((0, e, w + 0.9, 0.1), (0, -e, w + 0.9, 0.1), (e, 0, 0.1, d + 0.9), (-e, 0, 0.1, d + 0.9)):
        b.box(rx, top + 0.26, rz, rw, 0.3, rd, PLANK); b.box(rx, top + 1.1, rz, rw, 0.12, rd, PLANK)
    b.use('solid@2', 0.05)
    for k in range(-2, 3):
        for sz in (-1, 1): b.box(k * 0.85, top + 0.5, sz * e, 0.08, 0.6, 0.06, PLANK_LIGHT)
        for sx in (-1, 1): b.box(sx * e, top + 0.5, k * 0.85, 0.06, 0.6, 0.08, PLANK_LIGHT)
    # a tiled pyramid roof in two tiers
    b.use('roof', 0.05)
    rw = w + 1.5
    for y0, s0, s1, hh in ((top + 2.1, rw, rw * 0.5, 0.6), (top + 2.62, rw * 0.58, 0.0, 0.75)):
        a = [(-s0 / 2, y0, s0 / 2), (s0 / 2, y0, s0 / 2), (s0 / 2, y0, -s0 / 2), (-s0 / 2, y0, -s0 / 2)]
        c = [(-s1 / 2, y0 + hh, s1 / 2), (s1 / 2, y0 + hh, s1 / 2), (s1 / 2, y0 + hh, -s1 / 2), (-s1 / 2, y0 + hh, -s1 / 2)]
        for i in range(4):
            j = (i + 1) % 4
            k = shade(WHITE, (1.0, 0.86, 0.78, 0.92)[i])
            if s1 > 0: b.quad(a[i], a[j], c[j], c[i], k)
            else: b.tri(a[i], a[j], (0, y0 + hh, 0), k)
        b.quad(a[3], a[2], a[1], a[0], shade(WHITE, 0.5))
    b.use('solid@2', 0.0)
    for sx in (-0.35, 0.35): b.box(sx, 0, d / 2 + 0.2, 0.08, top, 0.08, PLANK)          # the ladder
    y = 0.35
    while y < top:
        b.box(0, y, d / 2 + 0.2, 0.7, 0.06, 0.06, PLANK_LIGHT); y += 0.5
    b.cyl(0.9, top + 0.26, -0.9, 0.3, 0.36, 0.5, 6, IRON, cap=True)                      # a signal brazier
    for k in range(3): b.box(0.9 + math.cos(k * 2.1) * 0.25, top + 0.02, -0.9 + math.sin(k * 2.1) * 0.25, 0.06, 0.26, 0.06, IRON)
    return b, (w, d, h)


def lighthouse():
    w, d, h = 4.4, 4.4, 15.0
    b = Builder(8000)
    seg, r0, r1 = 10, w * 0.55, w * 0.36
    # a stone base in two courses
    b.use('solid', 0.1)
    b.cyl(0, 0, 0, r0 + 0.7, r0 + 0.55, 0.65, seg, STONE_DARK, cap=True, c2=STONE)
    b.cyl(0, 0.65, 0, r0 + 0.45, r0 + 0.2, 0.65, seg, STONE, cap=True, c2=STONE_DARK, a0=0.3)
    # the banded tower: each band in two tones so the facets read
    bands = 4
    b.use('solid', 0.03)
    for i in range(bands):
        y0, y1 = 1.3 + (i / bands) * (h - 1.3), 1.3 + ((i + 1) / bands) * (h - 1.3)
        ra, rb = r0 + (r1 - r0) * (y0 / h), r0 + (r1 - r0) * (y1 / h)
        c = '#b8352c' if i % 2 else '#efe9dc'
        b.cyl(0, y0, 0, ra, rb, y1 - y0, seg, c, c2=shade(c, 0.93))
    b.use('solid@1', 0.0)
    for i in range(1, bands):                                # a thin dark ring at each band joint
        y = 1.3 + (i / bands) * (h - 1.3)
        rr = r0 + (r1 - r0) * (y / h)
        b.cyl(0, y - 0.06, 0, rr + 0.05, rr + 0.05, 0.12, seg, '#3a3432')
    # gallery, rail, lamp room, roof
    b.use('solid', 0.04)
    b.cyl(0, h - 0.35, 0, r1, r1 + 0.9, 0.35, seg, STONE_DARK)
    b.cyl(0, h, 0, r1 + 0.9, r1 + 0.9, 0.3, seg, STONE_DARK, cap=True)
    b.use('solid@1', 0.0)
    for i in range(seg):
        a = i / seg * TAU
        b.box(math.cos(a) * (r1 + 0.82), h + 0.3, math.sin(a) * (r1 + 0.82), 0.07, 0.95, 0.07, IRON)
    b.cyl(0, h + 1.2, 0, r1 + 0.86, r1 + 0.86, 0.07, seg, IRON)
    b.use('window', 0.0)
    b.cyl(0, h + 0.3, 0, 1.0, 1.0, 1.8, 8, WHITE, cap=True)
    b.use('solid', 0.0)
    for i in range(8):
        a = (i + 0.5) / 8 * TAU
        b.box(math.cos(a) * 1.02, h + 0.3, math.sin(a) * 1.02, 0.1, 1.8, 0.1, IRON)
    b.cyl(0, h + 0.3, 0, 1.12, 1.12, 0.14, 8, IRON); b.cyl(0, h + 2.0, 0, 1.2, 1.2, 0.12, 8, IRON, cap=True)
    b.use('solid', 0.04)
    b.cone(0, h + 2.1, 0, 1.6, 1.5, 8, '#b8352c', c2='#a02c25')
    b.use('solid@1', 0.0)
    b.cyl(0, h + 3.55, 0, 0.05, 0.05, 0.6, 4, IRON); b.blob(0, h + 3.6, 0, 0.16, 0.16, 0.16, '#c9a23a', rough=0.0)
    # door and small windows up the tower
    b.use('solid', 0.04); b.box(0, 0.05, r0 + 0.42, 0.9, 1.8, 0.1, DOOR)
    b.use('solid@1', 0.05)
    b.box(0, 1.85, r0 + 0.42, 1.2, 0.2, 0.16, STONE_DARK)
    for sx in (-1, 1): b.box(sx * 0.55, 0.05, r0 + 0.42, 0.16, 1.8, 0.16, STONE_DARK)
    b.box(0, 0, r0 + 1.0, 1.6, 0.3, 1.0, STONE); b.box(0, 0, r0 + 1.55, 1.6, 0.15, 0.5, STONE_DARK)
    for i, y in enumerate((4.6, 8.2, 11.6)):
        a = (0.25, 0.6, 0.1)[i] * TAU
        rr = r0 + (r1 - r0) * (y / h)
        b.use('window@1'); b.box(math.cos(a) * (rr - 0.16), y, math.sin(a) * (rr - 0.16), 0.42, 0.7, 0.42, WHITE)
    return b, (w, d, h)


def dock():
    w, d, h, deck = 3.2, 18.0, 0.4, 0.7
    b = Builder(9000)
    # the deck: planks across, in alternating tones
    b.use('solid', 0.07)
    n = 12
    for i in range(n):
        z = -d / 2 + (i + 0.5) * d / n
        b.box(0, deck - 0.2, z, w, 0.2, d / n * 0.97, PLANK_LIGHT if i % 2 else '#9a7a52')
    b.use('solid@1', 0.05)
    for sx in (-1, 1): b.box(sx * (w / 2 - 0.1), deck - 0.32, 0, 0.16, 0.14, d, PLANK)
    posts = max(3, int(d // 3))
    for i in range(posts + 1):
        z = -d / 2 + (i / posts) * d
        for sx in (-1, 1):
            b.use('solid', 0.06); b.cyl(sx * (w / 2 + 0.08), -2.6, z, 0.2, 0.17, 3.6 + deck, 6, PLANK, cap=True)
            b.use('solid@2', 0.0); b.cyl(sx * (w / 2 + 0.08), deck + 0.55, z, 0.2, 0.2, 0.22, 6, ROPE)
    b.use('solid@2', 0.0)
    for i in range(posts):                                   # rope between the pile heads on one side
        z0, z1 = -d / 2 + (i / posts) * d, -d / 2 + ((i + 1) / posts) * d
        b.obox((-w / 2 - 0.08, deck + 0.6, (z0 + z1) / 2), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.04, 0.04, (z1 - z0), ROPE)
    b.use('solid', 0.0); b.cyl(0, deck, d / 2 - 0.3, 0.2, 0.2, 0.5, 6, PLANK, cap=True)
    # two rowboats moored at the game's own places
    rowboat(b, w / 2 + 1.5, -0.3, d * 0.3, 0.0, '#3f6a8a')
    rowboat(b, -(w / 2 + 1.5), -0.3, d * 0.12, 0.0, '#7a4a2a')
    # cargo on the pier head and a lamp post
    crate(b, 0.8, deck, d / 2 - 1.6, 0.7); crate(b, -0.7, deck, d / 2 - 2.6, 0.6)
    barrel(b, -0.9, d / 2 - 1.3, y=deck, r=0.34, h=0.75)
    b.use('solid@1', 0.04); b.box(w / 2 - 0.2, deck, -d / 2 + 0.6, 0.12, 2.4, 0.12, PLANK); b.box(w / 2 - 0.5, deck + 2.3, -d / 2 + 0.6, 0.6, 0.08, 0.08, PLANK)
    lantern(b, w / 2 - 0.72, deck + 1.95, -d / 2 + 0.6)
    b.use('solid@2', 0.0)
    for sx in (-0.28, 0.28): b.box(-w / 2 - 0.1 + 0.0, -1.2, d * 0.32 + sx, 0.07, deck + 1.2, 0.07, PLANK)       # a ladder down to the water
    for k in range(5): b.box(-w / 2 - 0.1, -1.0 + k * 0.4, d * 0.32, 0.07, 0.06, 0.6, PLANK_LIGHT)
    return b, (w, d, h)


def well():
    w, d, h = 2.2, 2.2, 1.1
    b = Builder(10000)
    seg = 10
    b.use('solid', 0.12)
    b.cyl(0, 0, 0, 1.18, 1.1, 0.5, seg, STONE, c2=STONE_DARK)
    b.cyl(0, 0.5, 0, 1.1, 1.05, 0.5, seg, STONE_DARK, c2=STONE, a0=0.3)
    ro, ri = b.ring(0, 1.0, 0, 1.05, seg, 0.3), b.ring(0, 1.0, 0, 0.78, seg, 0.3)
    for i in range(seg):
        j = (i + 1) % seg
        b.quad(ro[j], ro[i], ri[i], ri[j], STONE)
    b.use('solid', 0.0)
    b.cyl(0, 0.2, 0, 0.78, 0.78, 0.8, seg, '#4a4640', a0=0.3)       # the inside (outward faces are hidden by the wall)
    b.cap(b.ring(0, 0.82, 0, 0.78, seg, 0.3), '#2f5f7a')
    b.use('solid', 0.05)
    for sx in (-1, 1): b.box(sx * 0.95, 0, 0, 0.14, 2.3, 0.14, PLANK)
    gable_roof(b, 2.2, 1.5, 2.3, 0.7, 0.15, 3, 0.05, ridge_x=True, wall_mat='solid', gable_col=hex3(PLANK))
    b.use('solid@1', 0.0)
    b.obox((-0.9, 1.72, 0), (0, 1, 0), (1, 0, 0), (0, 0, 1), 0.1, 1.8, 0.1, PLANK_LIGHT)     # windlass
    b.box(1.02, 1.5, 0.2, 0.05, 0.3, 0.05, IRON); b.box(1.02, 1.45, 0.32, 0.05, 0.05, 0.3, IRON)
    b.box(0.15, 1.05, 0, 0.03, 0.66, 0.03, ROPE)
    b.cyl(0.15, 0.82, 0, 0.14, 0.17, 0.26, 6, '#7a5230', cap=True)
    return b, (w, d, h)


def hut():
    w, d, h = 3.6, 3.4, 2.2
    b = Builder(11000)
    r, seg, wh = w / 2, 8, h * 0.72
    b.use('wall', 0.04)
    b.cyl(0, 0, 0, r, r * 0.97, wh, seg, WHITE, c2=shade(WHITE, 0.92), a0=TAU / 16)
    b.use('solid@1', 0.08)
    b.cyl(0, 0, 0, r + 0.08, r + 0.04, 0.3, seg, STONE_DARK, c2=STONE, a0=TAU / 16)
    # a thatched cone in two skirts with a top knot
    b.use('roof', 0.05)
    b.cone(0, wh - 0.12, 0, r + 0.6, 0.95, seg, WHITE, c2=shade(WHITE, 0.9), a0=TAU / 16)
    b.cone(0, wh + 0.3, 0, r * 0.74, 1.2, seg, shade(WHITE, 0.95), c2=shade(WHITE, 0.85), a0=0.0)
    b.cap(list(reversed(b.ring(0, wh - 0.12, 0, r + 0.6, seg, TAU / 16))), shade(WHITE, 0.5))
    b.use('roof@1', 0.0)
    b.cyl(0, wh + 1.38, 0, 0.14, 0.1, 0.28, 5, shade(WHITE, 0.7), cap=True)
    b.use('solid', 0.05)
    b.box(0, 0, r * 0.93, 0.8, 1.6, 0.1, DOOR)
    b.use('solid@1', 0.05)
    for sx in (-1, 1): b.box(sx * 0.47, 0, r * 0.93, 0.12, 1.7, 0.14, TIMBER)
    b.box(0, 1.6, r * 0.93, 1.06, 0.12, 0.14, TIMBER)
    b.use('window@1'); b.box(r * 0.93, 0.95, 0, 0.08, 0.45, 0.45, WHITE)
    b.use('solid@2', 0.0)
    b.box(-1.0, 0, r + 0.35, 0.5, 0.35, 0.4, '#9a7a4a'); b.blob(-1.0, 0.45, r + 0.35, 0.2, 0.14, 0.17, '#c9b48a', rough=0.1)   # a basket
    for k in range(3): b.box(1.0 + k * 0.12, 0, r + 0.1 + k * 0.05, 0.05, 1.5 + k * 0.1, 0.05, PLANK_LIGHT)                 # poles
    return b, (w, d, h)


def tent():
    w, d, h = 3.2, 3.6, 1.8
    b = Builder(12000)
    hw, hd = w / 2, d / 2
    b.use('canvas', 0.04)
    # the two sides, each in two panels that sag a little
    for sx in (-1, 1):
        for i in range(2):
            z0, z1 = -hd + i * hd, -hd + (i + 1) * hd
            mid = (sx * hw * 0.52, h * 0.47, 0)
            p = [(sx * hw, 0, z0), (sx * hw, 0, z1), (0, h, z1), (0, h, z0)]
            k = shade(WHITE, (1.0 if sx > 0 else 0.86) * (1.0 if i else 0.95))
            b.quad(*(p if sx > 0 else list(reversed(p))), k)
            b.quad(*(list(reversed(p)) if sx > 0 else p), shade(WHITE, 0.45))
    # back wall closed, front with two flaps tied open
    b.tri((hw, 0, -hd), (-hw, 0, -hd), (0, h, -hd), shade(WHITE, 0.8))
    b.tri((-hw, 0, -hd), (hw, 0, -hd), (0, h, -hd), shade(WHITE, 0.45))
    for sx in (-1, 1):
        p = [(sx * hw, 0, hd), (sx * hw * 0.42, 0, hd + 0.25), (0, h, hd)]
        b.tri(*(p if sx < 0 else reversed(p)), shade(WHITE, 0.92)); b.tri(*(reversed(p) if sx < 0 else p), shade(WHITE, 0.5))
    b.use('solid', 0.0)
    b.quad((-hw * 0.9, 0.02, -hd * 0.95), (-hw * 0.9, 0.02, hd * 0.95), (hw * 0.9, 0.02, hd * 0.95), (hw * 0.9, 0.02, -hd * 0.95), '#5a4a34')
    b.use('solid@1', 0.04)
    b.box(0, h - 0.04, 0, 0.08, 0.08, d + 0.5, PLANK)
    for sz in (-1, 1): b.box(0, 0, sz * (hd + 0.2), 0.09, h + 0.12, 0.09, PLANK)
    b.use('solid@2', 0.0)
    for sx in (-1, 1):
        for sz in (-1, 1):
            b.box(sx * (hw + 0.55), 0, sz * hd * 0.8, 0.07, 0.22, 0.07, PLANK)
            b.obox((sx * hw * 0.6, h * 0.62, sz * hd * 0.8), (0, 0, 1), (sx * 0.62, -0.78, 0), (0.78 * sx, 0.62 * sx, 0), 0.03, 1.55, 0.03, ROPE)
    b.box(0.25, 0.03, 0.2, 0.7, 0.14, 1.8, '#a8452f', '#b9553c')                           # a bedroll
    b.cyl(0.25, 0.03, -0.9, 0.2, 0.2, 0.0001, 6, '#e8dcc0')
    return b, (w, d, h)


def fishing_rack():
    w, d, h = 4.0, 1.4, 2.0
    b = Builder(13000)
    b.use('solid', 0.05)
    for sx in (-1, 1):
        for k in (-1, 1):        # A-frame legs
            b.obox((sx * w / 2, 0, k * 0.45), (1, 0, 0), (0, 0.975, -k * 0.22), (0, 0.22 * k, 0.975), 0.14, h + 0.1, 0.14, PLANK)
    b.box(0, h - 0.25, 0, w + 0.5, 0.1, 0.1, PLANK_LIGHT)
    b.use('solid@1', 0.0)
    for i in range(7):           # fish hung by the tail
        x = -w / 2 + 0.4 + i * ((w - 0.8) / 6)
        c = '#aab4bd' if i % 2 else '#c9d2d8'
        b.box(x, h - 0.4, 0, 0.02, 0.15, 0.02, ROPE)
        b.quad2((x, h - 0.5, -0.1), (x, h - 0.72, -0.13), (x, h - 0.98, 0.0), (x, h - 0.72, 0.13), c)
        b.tri((x, h - 0.43, -0.09), (x, h - 0.5, 0), (x, h - 0.43, 0.09), shade(c, 0.75)); b.tri((x, h - 0.43, 0.09), (x, h - 0.5, 0), (x, h - 0.43, -0.09), shade(c, 0.75))
    b.cyl(w / 2 + 0.6, 0, 0.3, 0.3, 0.36, 0.4, 7, '#9a7a4a', cap=True)                     # a basket
    b.use('solid@2', 0.0)
    b.quad2((-w / 2, h - 0.3, -0.35), (w / 2, h - 0.3, -0.35), (w / 2 + 0.2, 0.25, -0.75), (-w / 2 - 0.2, 0.25, -0.75), '#8a7a55')   # a drying net
    for k in range(4): b.cone(-w / 2 + 0.3 + k * 1.1, 0.14, -0.78, 0.11, 0.2, 4, '#d94f3a' if k % 2 else '#e8dcc0')  # floats
    return b, (w, d, h)


def campfire():
    w, d, h = 1.6, 1.6, 0.4
    b = Builder(14000)
    b.use('solid', 0.1)
    for i in range(6):
        a = i / 6 * TAU
        b.blob(math.cos(a) * 0.7, 0.1, math.sin(a) * 0.7, 0.24, 0.15, 0.19, STONE_DARK, rough=0.22, c_top=STONE, c_bot=STONE_DARK)
    for k in range(4):           # logs leaning together over the embers
        a = k / 4 * TAU + 0.4
        b.obox((math.cos(a) * 0.42, 0.02, math.sin(a) * 0.42), (-math.sin(a), 0, math.cos(a)), (-math.cos(a) * 0.62, 0.78, -math.sin(a) * 0.62),
               (math.cos(a) * 0.78, 0.62, math.sin(a) * 0.78), 0.13, 0.6, 0.13, '#3a2a1c', '#5a4028')
    b.cyl(0, 0.0, 0, 0.5, 0.5, 0.05, 8, '#2a1c12', cap=True)
    b.use('solid@1', 0.06)
    for k in (-1, 1):            # log seats
        b.obox((k * 1.5, 0.18, 0.2), (0, 1, 0), (0.15, 0, 1), (1, 0, 0), 0.36, 1.3, 0.36, '#6a4a30', '#8a6a46')
    b.use('solid@2', 0.0)
    for k in range(3):           # a cooking tripod and pot
        a = k / 3 * TAU + 0.2
        b.obox((math.cos(a) * 0.62, 0, math.sin(a) * 0.62), (-math.sin(a), 0, math.cos(a)), (-math.cos(a) * 0.38, 0.925, -math.sin(a) * 0.38),
               (math.cos(a) * 0.925, 0.38, math.sin(a) * 0.925), 0.05, 1.7, 0.05, IRON)
    b.box(0, 1.0, 0, 0.02, 0.55, 0.02, IRON)
    b.cyl(0, 0.75, 0, 0.16, 0.22, 0.26, 7, IRON, cap=True)
    return b, (w, d, h)


def models():
    out = []
    for roof in ('thatch', 'tile'):
        for v in range(3): out.append((f'house_{roof}_{v}', *house(v, roof)))
    for name, fn in (('tavern_0', tavern), ('longhouse_0', longhouse), ('storehouse_0', storehouse), ('boat_shed_0', boat_shed),
                     ('market_stall_0', market_stall), ('watchtower_0', watchtower), ('lighthouse_0', lighthouse), ('dock_0', dock),
                     ('well_0', well), ('hut_0', hut), ('tent_0', tent), ('fishing_rack_0', fishing_rack), ('campfire_0', campfire)):
        out.append((name, *fn()))
    return out


TINTS = {'wall': '#d9c8a4', 'roof': '#b4503a', 'canvas': '#d8c9a0', 'awning1': '#c0392b', 'awning2': '#f0e6d2'}


def main():
    a = args()
    root = repo_root()
    out = a.get('out', os.path.join(root, 'packages', 'client', 'public', 'models', 'buildings', 'buildings.glb'))
    reset_scene()
    objs = []
    for name, b, (w, d, h) in models():
        by = {}
        for f in b.faces:
            det = int(f[2].split('@')[1]) if '@' in f[2] else 0
            by[det] = by.get(det, 0) + len(f[0]) - 2
        objs.append((name, b.to_object(name, props={'w': w, 'd': d, 'h': h}), w, d))
        print(f"BUILDING {name}: low {by.get(0, 0)} tris, medium {by.get(0, 0) + by.get(1, 0)}, high {sum(by.values())}")
    size = export_glb(out)
    print(f"BUILDINGS wrote {out} ({size / 1024:.0f} KiB)")
    if a.get('preview') or a.get('blend'):
        # tint the colourable parts the way the game does, and lay the set out as a small street to look at
        x, row, z = 0.0, 0, 0.0
        for name, o, w, d in objs:
            roof = '#c4a04f' if 'thatch' in name or name.startswith(('hut', 'longhouse')) else '#6a4a30' if name.startswith(('storehouse', 'boat_shed')) else TINTS['roof']
            wall = '#8a6a46' if name.startswith(('storehouse', 'boat_shed')) else ['#d9c8a4', '#e4d6b8', '#cdb48a'][len(name) % 3]
            cols = o.data.color_attributes['Col'].data
            for poly in o.data.polygons:
                mat = o.data.materials[poly.material_index].name.split('@')[0].split('.')[0]
                t = roof if mat == 'roof' else wall if mat == 'wall' else TINTS.get(mat)
                if mat == 'window': t = '#ffd27a'
                if t is None: continue
                g = hex3(t)
                for li in poly.loop_indices:
                    c = cols[li].color
                    cols[li].color = (c[0] * g[0], c[1] * g[1], c[2] * g[2], 1.0)
            if x + w > 62: x, z, row = 0.0, z + 24.0, row + 1
            o.location = (x + w / 2 + 2, z, 0)
            x += w + 5.5
        ground = Builder(); ground.use('ground'); ground.box(32, -0.2, -18, 84, 0.2, 70, '#b6a070')
        ground.to_object('Ground')
        if a.get('blend'):
            os.makedirs(os.path.dirname(a['blend']), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=a['blend'])
        if a.get('preview'):
            os.makedirs(a['preview'], exist_ok=True)
            render_preview(os.path.join(a['preview'], 'buildings_row1.png'), target=(30, 3, 0), dist=46, elev=14, azim=8, res=(2200, 900))
            render_preview(os.path.join(a['preview'], 'buildings_row2.png'), target=(30, 3, -24), dist=46, elev=14, azim=8, res=(2200, 900))
            render_preview(os.path.join(a['preview'], 'buildings_row3.png'), target=(26, 3, -48), dist=46, elev=14, azim=8, res=(2200, 900))
            render_preview(os.path.join(a['preview'], 'buildings_house.png'), target=(8, 2.5, 0), dist=20, elev=14, azim=28, res=(1600, 900))


if __name__ == '__main__':
    main()
