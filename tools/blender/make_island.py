"""
AHOY island generator for Blender 4.x (bpy).

    blender -b -P tools/blender/make_island.py -- --island saltborn_cay --out packages/client/public/models/islands
    blender -b -P tools/blender/make_island.py -- --island all

!!! UNTESTED !!!  This script was written in an environment where Blender could not run (Blender's Python module needs
X11 system libraries that were not available). It follows the Blender 4.x API from documentation. Expect to fix small API
differences on first run. The game works without it: the client builds the same islands procedurally, and only swaps in
<out>/<island>.glb when that file exists.

What it makes: a vertex-coloured terrain (sand / grass / rock) whose height field is a line-for-line port of
packages/shared/src/islands.ts (same hash, noise, shoreline wobble and dunes), so the silhouette and beach match the
server's rules, plus palms, rocks and a few reeds, exported as <id>.glb with the island centre at the origin.

Axes: game X = Blender X, game Z = -Blender Y, up = Blender Z (the glTF exporter maps Blender Z-up to glTF Y-up and
Blender Y to glTF -Z). So game (x, z) == glTF (x, z) after export.
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector

M = 0xFFFFFFFF
OPEN_DEPTH = 34.0
FLOOR = -3.5
REACH = 2.1
STEP = 2.0  # metres between terrain vertices (lower = nicer, heavier)

ISLANDS = {
    'saltborn_cay': dict(radius=95, peak=14, seed=11),
    'sleepers_isle': dict(radius=80, peak=12, seed=23),
    'lone_palm': dict(radius=55, peak=9, seed=37),
    'rumour_rock': dict(radius=70, peak=22, seed=41),
    'crescent_bay': dict(radius=85, peak=11, seed=59),
}
# World positions are needed because the shared noise is sampled in WORLD coordinates (dunes), not island-local ones.
WORLD = {
    'saltborn_cay': (-380, -120), 'sleepers_isle': (-430, 470), 'lone_palm': (560, 420),
    'rumour_rock': (50, 710), 'crescent_bay': (620, -260),
}


# ───────── port of shared/src/islands.ts ─────────
def imul(a, b): return (a * b) & M

def hash01(x, z, s):
    h = imul(int(x) & M, 374761393) ^ imul(int(z) & M, 668265263) ^ imul(int(s) & M, 2147483647)
    h = imul(h ^ (h >> 13), 1274126177)
    return ((h ^ (h >> 16)) & M) / 4294967296.0

def noise2(x, z, seed):
    ix, iz = math.floor(x), math.floor(z)
    fx, fz = x - ix, z - iz
    u, v = fx * fx * (3 - 2 * fx), fz * fz * (3 - 2 * fz)
    a, b = hash01(ix, iz, seed), hash01(ix + 1, iz, seed)
    c, d = hash01(ix, iz + 1, seed), hash01(ix + 1, iz + 1, seed)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v

def shore_radius(isl, angle):
    return isl['radius'] * (1 + 0.44 * (noise2(math.cos(angle) * 2.2 + 5, math.sin(angle) * 2.2 + 5, isl['seed']) - 0.5))

def smooth(a, b, v):
    t = max(0.0, min(1.0, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)

def ground_y(isl, wx, wz):
    """Height at WORLD (wx, wz) for one island (the shared groundY also maxes over all islands; one is enough here)."""
    dx, dz = wx - isl['x'], wz - isl['z']
    r = math.hypot(dx, dz) / shore_radius(isl, math.atan2(dz, dx))
    if r < 1:
        dunes = 0.85 + 0.3 * noise2(wx / 24, wz / 24, isl['seed'] + 7)
        return isl['peak'] * math.pow(1 - r * r, 1.25) * dunes
    shelf = smooth(0, 1, (r - 1) / 1.8)
    ripple = (noise2(wx / 14, wz / 14, isl['seed'] + 3) - 0.5) * 1.2 * shelf
    return -(1.2 + (OPEN_DEPTH - 1.2) * shelf) + ripple


# ───────── colours (port of terrainColor in islands.ts) ─────────
def lerp3(a, b, t): return tuple(a[i] + (b[i] - a[i]) * max(0.0, min(1.0, t)) for i in range(3))
def hex3(h): return tuple(int(h[i:i + 2], 16) / 255.0 for i in (1, 3, 5))
SAND_WET, SAND, GRASS_LOW, GRASS_HIGH = hex3('#b9a57b'), hex3('#e6d3a1'), hex3('#6f9a45'), hex3('#4a7a38')
ROCK, ROCK_DARK, SEABED = hex3('#847b70'), hex3('#5d564e'), hex3('#9fb88f')

def terrain_color(y, peak, slope, noise):
    if y < 0: return lerp3(SEABED, SAND_WET, 1 + y / 2.5)
    if slope > 0.62 or y > peak * 0.78: return lerp3(ROCK, ROCK_DARK, min(1.0, noise * 1.2) * 0.6)
    if y < 0.55: return lerp3(SAND_WET, SAND, y / 0.55)
    if y < 1.7: return lerp3(SAND, GRASS_LOW, (y - 1.0) / 0.7)
    t = max(0.0, min(1.0, y / (peak * 0.7)))
    c = lerp3(lerp3(GRASS_LOW, GRASS_HIGH, t), ROCK, max(0.0, min(0.7, (slope - 0.35) * 2)))
    return tuple(min(1.0, v * (0.9 + noise * 0.2)) for v in c)


# ───────── builders ─────────
def material(name, rgba, rough=1.0, vertex_colors=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = rough
    if vertex_colors:
        attr = m.node_tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Col'
        m.node_tree.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = rgba
    return m

def build_terrain(isl):
    half = isl['radius'] * 1.22 * REACH
    n = max(8, math.ceil(half * 2 / STEP))
    size = half * 2 / n
    bm = bmesh.new()
    verts, heights = [], []
    for iz in range(n + 1):
        row = []
        for ix in range(n + 1):
            lx, lz = -half + ix * size, -half + iz * size
            y = ground_y(isl, isl['x'] + lx, isl['z'] + lz)
            heights.append(y)
            row.append(bm.verts.new((lx, -lz, max(FLOOR, y))))  # Blender y = -game z
        verts.append(row)
    for iz in range(n):
        for ix in range(n):
            idx = [iz * (n + 1) + ix, iz * (n + 1) + ix + 1, (iz + 1) * (n + 1) + ix + 1, (iz + 1) * (n + 1) + ix]
            if all(heights[i] < FLOOR for i in idx): continue
            try: bm.faces.new((verts[iz][ix], verts[iz][ix + 1], verts[iz + 1][ix + 1], verts[iz + 1][ix]))
            except ValueError: pass
    bm.normal_update()
    layer = bm.loops.layers.color.new('Col')
    for f in bm.faces:
        for loop in f.loops:
            v = loop.vert
            ix, iz = round((v.co.x + half) / size), round((-v.co.y + half) / size)
            y = heights[iz * (n + 1) + ix]
            slope = min(1.0, (1.0 - abs(v.normal.z)) * 1.6)
            c = terrain_color(y, isl['peak'], slope, noise2((isl['x'] + v.co.x) / 9, (isl['z'] - v.co.y) / 9, isl['seed'] + 31))
            loop[layer] = (c[0], c[1], c[2], 1.0)
    mesh = bpy.data.meshes.new('Terrain')
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new('Terrain', mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(material('Terrain', None, 1.0, vertex_colors=True))
    for p in mesh.polygons: p.use_smooth = True
    return obj

def palm_spots(isl, count=14):
    out = []
    for i in range(count * 6):
        if len(out) >= count: break
        a = hash01(i, 1, isl['seed']) * math.pi * 2
        r = 0.25 + 0.6 * hash01(i, 2, isl['seed'])
        sr = shore_radius(isl, a)
        wx, wz = isl['x'] + math.cos(a) * sr * r, isl['z'] + math.sin(a) * sr * r
        g = ground_y(isl, wx, wz)
        if g < 0.8 or g > isl['peak'] * 0.6: continue
        out.append((wx - isl['x'], wz - isl['z'], g, 5 + hash01(i, 3, isl['seed']) * 4))
    return out

def build_palms(isl):
    wood, leaf = material('Wood', (0.48, 0.35, 0.23, 1)), material('Frond', (0.25, 0.54, 0.24, 1), 0.9)
    objs = []
    for k, (lx, lz, g, h) in enumerate(palm_spots(isl)):
        # trunk
        bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.32, radius2=0.14, depth=h, location=(lx, -lz, g + h / 2))
        t = bpy.context.active_object; t.name = f'PalmTrunk{k}'; t.data.materials.append(wood)
        objs.append(t)
        # fronds: 7 drooping blades
        bm = bmesh.new()
        for j in range(7):
            a = j / 7 * math.tau
            ca, sa = math.cos(a), math.sin(a)
            base = bm.verts.new((0, 0, 0))
            mid_l = bm.verts.new((ca * 1.4 - sa * 0.45, sa * 1.4 + ca * 0.45, 0.35))
            mid_r = bm.verts.new((ca * 1.4 + sa * 0.45, sa * 1.4 - ca * 0.45, 0.35))
            tip = bm.verts.new((ca * 2.6, sa * 2.6, -0.55))
            bm.faces.new((base, mid_l, mid_r)); bm.faces.new((mid_l, tip, mid_r))
        mesh = bpy.data.meshes.new(f'Fronds{k}'); bm.to_mesh(mesh); bm.free()
        f = bpy.data.objects.new(f'PalmFronds{k}', mesh)
        f.location = (lx, -lz, g + h); f.rotation_euler[2] = hash01(k, 9, isl['seed']) * math.tau
        mesh.materials.append(leaf)
        bpy.context.collection.objects.link(f); objs.append(f)
    return objs

def build_rocks(isl):
    mat = material('Rock', (0.49, 0.46, 0.42, 1))
    for i in range(70):
        if i >= 16: break
        a = noise2(i * 3.7, 1.3, isl['seed']) * math.tau * 3 % math.tau
        r = 0.55 + noise2(i * 1.9, 7.7, isl['seed']) * 0.5
        sr = shore_radius(isl, a)
        lx, lz = math.cos(a) * sr * r, math.sin(a) * sr * r
        g = ground_y(isl, isl['x'] + lx, isl['z'] + lz)
        if g < 0.1 or g > isl['peak'] * 0.95: continue
        s = 0.6 + noise2(i, 4.1, isl['seed']) * 1.8
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1, location=(lx, -lz, g + s * 0.2))
        o = bpy.context.active_object; o.scale = (s, s, s * 0.7); o.data.materials.append(mat)
        o.rotation_euler = (lx * 0.37, lz * 0.61, 0)

def make(island_id, out_dir):
    isl = dict(ISLANDS[island_id]); isl['x'], isl['z'] = WORLD[island_id]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build_terrain(isl)
    build_palms(isl)
    build_rocks(isl)
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'{island_id}.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True)
    print('wrote', path, 'with Blender', bpy.app.version_string)

def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    def arg(name, default):
        return argv[argv.index(name) + 1] if name in argv else default
    which = arg('--island', 'all')
    out = arg('--out', os.path.join(os.getcwd(), 'packages', 'client', 'public', 'models', 'islands'))
    ids = list(ISLANDS) if which == 'all' else [which]
    for i in ids:
        if i not in ISLANDS: raise SystemExit(f'unknown island {i}; choose from {", ".join(ISLANDS)} or all')
        make(i, out)

if __name__ == '__main__':
    main()
