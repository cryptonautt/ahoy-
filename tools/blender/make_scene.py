"""
AHOY island scene for Blender 5.3 (bpy): one island with its buildings and trees where the game puts them.
For looking at and editing the whole picture in Blender; the game does not load this file (it loads the separate
island, tree and building models and places them itself).

    npx tsx tools/blender/export_world_data.ts
    blender -b -P tools/blender/make_scene.py -- --island saltborn_cay [--blend DIR] [--preview DIR]

Collections: Island (Terrain, Rocks, Decor), Buildings (one object per building), Trees (a trunk and a leaf object per tree),
Animals (the Blender-made species, each an empty with its parts).
Objects of the same model share one mesh, so an edit to one house or tree shows on all of its copies.
"""
import bpy, json, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ahoy_bl import args, empty, hex3, render_preview, repo_root, reset_scene
import make_animals as ma
import make_buildings as mb
import make_island as mi
import make_trees as mt

GREENS = {'palm': '#3f8a3a', 'broadleaf': '#3d7d33', 'pine': '#2f6b3a', 'bush': '#4f9440'}


def collection(name):
    c = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(c)
    return c


def move(obj, coll):
    for c in list(obj.users_collection): c.objects.unlink(obj)
    coll.objects.link(obj)


def tint(mesh, pick):
    """Multiply the vertex colours of each face by pick(material slot name) (None = leave)."""
    cols = mesh.color_attributes['Col'].data
    for poly in mesh.polygons:
        t = pick(mesh.materials[poly.material_index].name.split('@')[0].split('.')[0])
        if t is None: continue
        g = hex3(t)
        for li in poly.loop_indices:
            c = cols[li].color
            cols[li].color = (c[0] * g[0], c[1] * g[1], c[2] * g[2], 1.0)


def building_tint(name):
    plank = name.startswith(('storehouse', 'boat_shed'))
    roof = '#c4a04f' if 'thatch' in name or name.startswith(('hut', 'longhouse')) else '#6a4a30' if plank else mb.TINTS['roof']
    wall = '#8a6a46' if plank else ['#d9c8a4', '#e4d6b8', '#cdb48a'][len(name) % 3]
    return lambda mat: roof if mat == 'roof' else wall if mat == 'wall' else '#ffd27a' if mat == 'window' else mb.TINTS.get(mat)


def instance(name, mesh, coll, loc, yaw, scale):
    o = bpy.data.objects.new(name, mesh)
    coll.objects.link(o)
    o.location, o.rotation_euler, o.scale = loc, (0, 0, yaw), scale
    return o


def make(isl_data, blend=None, preview=None, quality='high'):
    reset_scene()
    isl = mi.Island(isl_data)
    c_isl, c_bld, c_tree = collection('Island'), collection('Buildings'), collection('Trees')
    terrain, _ = mi.build_terrain(isl, quality)
    rocks, counts, rng = mi.build_rocks(isl, quality)
    decor = mi.build_decor(isl, quality, counts, rng)
    move(terrain, c_isl)
    if rocks.faces: move(rocks.to_object('Rocks'), c_isl)
    if decor.faces: move(decor.to_object('Decor'), c_isl)

    # buildings: game (x, y, z) -> Blender (x, -z, y); a turn about the game's Y is the same turn about Blender's Z
    lib = {}
    for name, b, (w, d, h) in mb.models():
        o = b.to_object(name)
        tint(o.data, building_tint(name))
        lib.setdefault(name.rsplit('_', 1)[0], []).append((o.data, w, d, h))
        bpy.data.objects.remove(o)
    for b in isl_data['buildings']:
        key = f"house_{'tile' if b['roof'] == 'tile' else 'thatch'}" if b['kind'] == 'house' else b['kind']
        models = lib.get(key)
        if not models: continue
        mesh, w, d, h = models[min(len(models) - 1, int(b['pick'] * len(models)))]
        dock = b['kind'] == 'dock'
        instance(b['id'], mesh, c_bld, (b['x'], -b['z'], 0 if dock else b['floorY']), b['yaw'], (b['w'] / w, b['d'] / d, 1 if dock else b['h'] / h))

    # trees: 1 unit tall models scaled by the tree's height, 0.1 m into the ground as in the game
    tlib = {}
    for kind, (fn, n) in mt.KINDS.items():
        for v in range(n + len(mt.EXTRA[kind])):
            trunk, leaves = fn(v, 0) if v < n else mt.EXTRA[kind][v - n](0)
            to, lo = trunk.to_object(f'{kind}_{v}_trunk'), leaves.to_object(f'{kind}_{v}_leaves')
            tint(lo.data, lambda mat, k=kind: GREENS[k])
            tlib.setdefault(kind, []).append((to.data, lo.data))
            bpy.data.objects.remove(to); bpy.data.objects.remove(lo)
    for i, t in enumerate(isl_data['trees']):
        models = tlib[t['kind']]
        tm, lm = models[min(len(models) - 1, int(t['pick'] * len(models)))]
        loc, s = (t['x'], -t['z'], t['y'] - 0.1), (t['h'],) * 3
        trunk = instance(f"tree{i:03d}_{tm.name.rsplit('_', 1)[0]}", tm, c_tree, loc, t['yaw'], s)
        leaf = bpy.data.objects.new(trunk.name + '_leaves', lm)
        c_tree.objects.link(leaf)
        leaf.parent = trunk                       # move the trunk and the crown follows
    # animals: the Blender-made species, put together at their joints, where the game has them at world time 0
    c_ani = collection('Animals')
    n_ani = 0
    for an in isl_data.get('animals', []):
        if an['species'] not in ma.MODELS: continue
        e = empty(an['id'].split('.')[-1], location=(an['x'], an['y'], an['z']))
        e.rotation_euler = (0, 0, an['heading'])
        move(e, c_ani)
        for o, _ in ma.build(an['species'], parent=e): move(o, c_ani)
        n_ani += 1
    print(f"SCENE {isl.id}: {n_ani} animals")
    print(f"SCENE {isl.id}: {len(c_bld.objects)} buildings, {len(isl_data['trees'])} trees")
    if blend:
        os.makedirs(blend, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(blend, f"{isl.id}.scene.blend"))
    if preview:
        os.makedirs(preview, exist_ok=True)
        r = isl.radius
        v = next((s for s in isl_data['settlements'] if s['kind'] == 'village'), isl_data['settlements'][0])
        render_preview(os.path.join(preview, f"{isl.id}.scene.far.png"), target=(0, 0, 0), dist=r * 3.0, elev=30, azim=30, res=(1600, 900))
        render_preview(os.path.join(preview, f"{isl.id}.scene.village.png"), target=(v['x'], 4, v['z']), dist=75, elev=22, azim=40, res=(1600, 900))


def main():
    a = args()
    root = repo_root()
    data = json.load(open(a.get('data', os.path.join(root, 'tools', 'blender', '.data', 'world.json'))))
    want = a.get('island', 'saltborn_cay')
    for isl in data['islands']:
        if want in ('all', isl['id']): make(isl, a.get('blend'), a.get('preview'), a.get('quality', 'high'))


if __name__ == '__main__':
    main()
