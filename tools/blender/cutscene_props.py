"""AHOY cutscene props, built and animated with Blender's Python API (tested on Blender 5.0, bpy module).

Run:  python tools/blender/cutscene_props.py --out packages/client/public/models/cutscene [--preview DIR]
Needs `pip install bpy` (Python 3.11).  Exports one animated GLB per prop (1 unit = 1 m, +Y up after glTF conversion):

  tide-key.glb   the brass tide-key on its cord.  Clips: sink (falls turning, 4 s), swing (cord sway, loops), pulse (the key hums)
  fenn-coin.glb  Fenn's gold coin.  Clips: spin (on its edge, loops), flip (tossed, falls flat)
  ledger.glb     Vess's ledger.  Clips: open (cover swings up and the pages fan), closed

--preview DIR also renders a still of each prop so the result can be checked by eye.
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
OUT = os.path.abspath(arg('--out', 'out'))
PREVIEW = arg('--preview')
os.makedirs(OUT, exist_ok=True)
FPS = 30

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = FPS
    return sc

def mat(name, color, metal=0.0, rough=0.5, emit=None, emit_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if emit:
        for k in ('Emission Color', 'Emission'):
            if k in b.inputs: b.inputs[k].default_value = (*emit, 1); break
        if 'Emission Strength' in b.inputs: b.inputs['Emission Strength'].default_value = emit_strength
    return m

BRASS = lambda: mat('Brass', (0.78, 0.55, 0.16), metal=1.0, rough=0.28, emit=(0.9, 0.55, 0.1), emit_strength=0.0)
GOLD = lambda: mat('Gold', (0.95, 0.72, 0.18), metal=1.0, rough=0.22)

def add(obj, material=None, parent=None, smooth=True):
    bpy.context.collection.objects.link(obj) if obj.name not in bpy.context.collection.objects else None
    if material: obj.data.materials.append(material)
    if parent: obj.parent = parent
    if smooth and obj.type == 'MESH':
        for p in obj.data.polygons: p.use_smooth = True
    return obj

def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    return bpy.data.objects.new(name, me)

def torus(name, major, minor, loc=(0, 0, 0), rot=(0, 0, 0), mseg=40, nseg=12):
    bm = bmesh.new()
    verts = [[None] * nseg for _ in range(mseg)]
    for i in range(mseg):
        a = 2 * math.pi * i / mseg
        for j in range(nseg):
            b = 2 * math.pi * j / nseg
            r = major + minor * math.cos(b)
            verts[i][j] = bm.verts.new((r * math.cos(a), r * math.sin(a), minor * math.sin(b)))
    for i in range(mseg):
        for j in range(nseg):
            bm.faces.new((verts[i][j], verts[(i + 1) % mseg][j], verts[(i + 1) % mseg][(j + 1) % nseg], verts[i][(j + 1) % nseg]))
    o = mesh_obj(name, bm); o.location = loc; o.rotation_euler = rot
    return o

def box(name, size, loc=(0, 0, 0)):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts: v.co.x *= size[0]; v.co.y *= size[1]; v.co.z *= size[2]
    o = mesh_obj(name, bm); o.location = loc
    return o

def cyl(name, r, h, loc=(0, 0, 0), rot=(0, 0, 0), seg=24):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=h)
    o = mesh_obj(name, bm); o.location = loc; o.rotation_euler = rot
    return o

def key_frames(obj, frames, prop='rotation_euler'):
    for f, v in frames:
        setattr(obj, prop, v)
        obj.keyframe_insert(prop, frame=f)

def set_interp(action_obj, interp='BEZIER'):
    ad = action_obj.animation_data
    if not ad or not ad.action: return
    # Blender 5 stores fcurves in layered actions; walk whatever structure exists.
    def curves(a):
        if hasattr(a, 'fcurves'):
            yield from a.fcurves
        for layer in getattr(a, 'layers', []):
            for strip in layer.strips:
                for bag in strip.channelbags:
                    yield from bag.fcurves
    for fc in curves(ad.action):
        for kp in fc.keyframe_points: kp.interpolation = interp

def push_clip(obj, name):
    """Park the object's current action as an NLA strip named `name`, so each clip exports as its own glTF animation."""
    ad = obj.animation_data
    if not ad or not ad.action: return
    act = ad.action; act.name = name
    tr = ad.nla_tracks.new(); tr.name = name
    start = int(act.frame_range[0])
    tr.strips.new(name, start, act)
    ad.action = None

def export(root, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.context.scene.objects: o.select_set(True)
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_animations=True,
                              export_animation_mode='NLA_TRACKS', export_apply=True, export_yup=True)
    print('wrote', path, os.path.getsize(path), 'bytes')

# ───────────────────────── tide-key ─────────────────────────
def build_key():
    sc = reset()
    root = bpy.data.objects.new('TideKey', None); bpy.context.collection.objects.link(root)
    brass = BRASS()
    # Key lies along +Z (shaft), bow (ring) on top. Overall ~0.24 m long: a hand-sized key.
    bow = add(torus('Bow', 0.032, 0.0085, loc=(0, 0, 0.115), rot=(math.pi / 2, 0, 0)), brass, root)
    inner = add(torus('BowInner', 0.0135, 0.005, loc=(0, 0, 0.115), rot=(math.pi / 2, 0, 0), mseg=24, nseg=8), brass, root)
    collar = add(cyl('Collar', 0.012, 0.014, loc=(0, 0, 0.073)), brass, root)
    shaft = add(cyl('Shaft', 0.0085, 0.15, loc=(0, 0, 0.0)), brass, root)
    # The bit: three teeth, cut like a lock the Crown once had; one is a tide-wave notch.
    for i, (z, w) in enumerate(((-0.058, 0.040), (-0.036, 0.028), (-0.014, 0.036))):
        add(box(f'Tooth{i}', (0.018, w, 0.014), loc=(0, w / 2 + 0.006, z)), brass, root)
    # Wave carving: a little ring groove on the collar.
    add(torus('Groove', 0.0125, 0.0035, loc=(0, 0, 0.05), mseg=24, nseg=6), brass, root)
    # Cord: a loop through the bow, hanging up.
    cord = add(torus('Cord', 0.09, 0.0028, loc=(0, 0, 0.215), rot=(math.pi / 2, 0, 0), mseg=36, nseg=6),
               mat('Cord', (0.22, 0.14, 0.08), rough=0.9), root)
    # Glow inside the bow: emissive disc, driven by the "pulse" clip (emission strength baked via scale of a halo).
    halo = add(cyl('Halo', 0.03, 0.002, loc=(0, 0, 0.115), rot=(math.pi / 2, 0, 0), seg=32),
               mat('Halo', (1.0, 0.8, 0.35), emit=(1.0, 0.7, 0.2), emit_strength=3.0), root)
    halo.scale = (0.001, 0.001, 0.001)
    # Clips ------------------------------------------------------------
    sc.frame_start = 1
    # sink: tumbles slowly downward through water, 4 s
    root.location = (0, 0, 0)
    key_frames(root, [(1, (0, 0, 0)), (120, (math.radians(70), math.radians(210), math.radians(35)))])
    key_frames(root, [(1, (0, 0, 0.9)), (120, (0.06, 0.04, -0.9))], 'location')
    set_interp(root, 'BEZIER'); push_clip(root, 'sink')
    # swing: pendulum sway on the cord, loops over 2 s
    root.location = (0, 0, 0)
    key_frames(root, [(1, (0, 0, math.radians(-8))), (30, (0, 0, math.radians(8))), (60, (0, 0, math.radians(-8)))])
    key_frames(root, [(1, (0, 0, 0)), (60, (0, 0, 0))], 'location')
    set_interp(root, 'BEZIER'); push_clip(root, 'swing')
    # pulse: the key hums: scale beats twice and the halo opens
    key_frames(root, [(1, (0, 0, 0)), (60, (0, 0, 0))])
    key_frames(root, [(1, (1, 1, 1)), (12, (1.1, 1.1, 1.1)), (24, (1, 1, 1)), (36, (1.1, 1.1, 1.1)), (48, (1, 1, 1)), (60, (1, 1, 1))], 'scale')
    set_interp(root, 'BEZIER'); push_clip(root, 'pulse')
    key_frames(halo, [(1, (0.001,) * 3), (12, (1.4,) * 3), (24, (0.001,) * 3), (36, (1.4,) * 3), (48, (0.001,) * 3)], 'scale')
    push_clip(halo, 'pulse')
    root.scale = (1, 1, 1); root.rotation_euler = (0, 0, 0); root.location = (0, 0, 0)
    return root

# ───────────────────────── fenn-coin ─────────────────────────
def build_coin():
    sc = reset()
    root = bpy.data.objects.new('FennCoin', None); bpy.context.collection.objects.link(root)
    gold = GOLD()
    # Disc standing on its edge (axis along X), 6 cm wide, 5 mm thick; raised rim and a crown-ish emblem.
    body = add(cyl('Coin', 0.03, 0.005, rot=(0, math.pi / 2, 0), seg=48), gold, root)
    for side in (1, -1):
        rim = add(torus('Rim', 0.026, 0.0016, loc=(side * 0.0027, 0, 0), rot=(0, math.pi / 2, 0), mseg=48, nseg=8), gold, root)
        # crown emblem: three small spikes
        for k in (-1, 0, 1):
            add(box('Spike', (0.0012, 0.004, 0.012 - abs(k) * 0.003), loc=(side * 0.0030, k * 0.007, -0.002 + (0.006 - abs(k) * 0.0015))), gold, root)
    sc.frame_start = 1
    # spin: 1.5 turns per second around vertical, standing on its edge, loops over 1 s (30 frames = 360°)
    key_frames(root, [(1, (0, 0, 0)), (31, (0, 0, math.radians(360)))])
    key_frames(root, [(1, (0, 0, 0.032)), (31, (0, 0, 0.032))], 'location')
    set_interp(root, 'LINEAR'); push_clip(root, 'spin')
    # flip: tossed up 0.4 m turning on X, falls flat on the table, rattles (2 s)
    key_frames(root, [(1, (0, 0, 0)), (24, (math.radians(720), 0, 0)), (40, (math.radians(1080), 0, 0)), (46, (math.radians(1080 + 70), 0, 0)),
                      (52, (math.radians(1080 + 88), 0, 0)), (60, (math.radians(1080 + 90), 0, 0))])
    key_frames(root, [(1, (0, 0, 0.032)), (14, (0, 0, 0.42)), (28, (0, 0, 0.05)), (34, (0, 0, 0.12)), (40, (0, 0, 0.012)), (60, (0, 0, 0.0025))], 'location')
    set_interp(root, 'BEZIER'); push_clip(root, 'flip')
    root.rotation_euler = (0, 0, 0)
    return root

# ───────────────────────── ledger ─────────────────────────
def build_ledger():
    sc = reset()
    root = bpy.data.objects.new('Ledger', None); bpy.context.collection.objects.link(root)
    leather = mat('Leather', (0.28, 0.07, 0.06), rough=0.55)
    paper = mat('Paper', (0.86, 0.78, 0.6), rough=0.9)
    gilt = GOLD()
    W, H, T = 0.22, 0.30, 0.045            # width, height (along Y), thickness
    back = add(box('BackCover', (W, H, 0.008), loc=(W / 2, 0, 0.004)), leather, root)
    spine = add(box('Spine', (0.012, H, T + 0.012), loc=(0, 0, T / 2 + 0.002)), leather, root)
    pages = add(box('Pages', (W - 0.016, H - 0.014, T - 0.006), loc=(W / 2 + 0.004, 0, T / 2 + 0.004)), paper, root)
    # Front cover hinged at the spine: pivot empty at the spine top edge.
    hinge = bpy.data.objects.new('CoverHinge', None); hinge.location = (0.0, 0, T + 0.008)
    bpy.context.collection.objects.link(hinge); hinge.parent = root
    cover = add(box('FrontCover', (W, H, 0.008), loc=(W / 2, 0, 0.004)), leather, hinge)
    # Gilt crest on the cover: the Crown (a ring with three points) and a corner trim.
    add(torus('Crest', 0.034, 0.0028, loc=(W / 2, 0, 0.0095), mseg=36, nseg=6), gilt, hinge)
    for k in (-1, 0, 1):
        add(box('CrestPoint', (0.008, 0.008, 0.002), loc=(W / 2 + k * 0.026, 0.045 - abs(k) * 0.006, 0.0095)), gilt, hinge)
    add(box('Strap', (0.03, H * 0.8, 0.003), loc=(W - 0.015, 0, 0.0095)), gilt, hinge)
    # A few loose pages that fan open.
    leaves = []
    for i in range(4):
        piv = bpy.data.objects.new(f'LeafHinge{i}', None); piv.location = (0.004, 0, T + 0.002 - i * 0.004)
        bpy.context.collection.objects.link(piv); piv.parent = root
        add(box(f'Leaf{i}', (W - 0.02, H - 0.018, 0.0012), loc=((W - 0.02) / 2 + 0.006, 0, 0.001)), paper, piv)
        leaves.append(piv)
    sc.frame_start = 1
    # closed: a still pose so the page has an idle clip
    key_frames(hinge, [(1, (0, 0, 0)), (30, (0, 0, 0))]); push_clip(hinge, 'closed')
    # open: cover swings back 170 degrees, then the leaves flutter over, 2 s
    key_frames(hinge, [(1, (0, 0, 0)), (24, (0, math.radians(-100), 0)), (48, (0, math.radians(-172), 0))])
    set_interp(hinge, 'BEZIER'); push_clip(hinge, 'open')
    for i, piv in enumerate(leaves):
        s = 30 + i * 6
        key_frames(piv, [(1, (0, 0, 0)), (s, (0, 0, 0)), (s + 12, (0, math.radians(-165 + i * 8), 0)), (60, (0, math.radians(-165 + i * 8), 0))])
        set_interp(piv, 'BEZIER'); push_clip(piv, 'open')
    return root

# ───────────────────────── preview + run ─────────────────────────
def preview(name, cam_loc, look, frame, power=60):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items.keys() else 'BLENDER_EEVEE_NEXT'
    try: sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.device = 'CPU'
    except Exception: pass
    w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs['Color'].default_value = (0.04, 0.09, 0.11, 1); bg.inputs['Strength'].default_value = 0.8
    bpy.ops.object.light_add(type='AREA', location=(cam_loc[0] + 0.3, cam_loc[1] - 0.2, cam_loc[2] + 0.4))
    L = bpy.context.active_object; L.data.energy = power; L.data.size = 0.6
    bpy.ops.object.light_add(type='AREA', location=(-cam_loc[0], cam_loc[1], cam_loc[2]))
    bpy.context.active_object.data.energy = power * 0.4; bpy.context.active_object.data.color = (0.5, 0.8, 1.0)
    bpy.ops.object.camera_add(location=cam_loc)
    cam = bpy.context.active_object; sc.camera = cam
    d = Vector(look) - Vector(cam_loc); cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 70
    sc.render.resolution_x, sc.render.resolution_y = 640, 480
    sc.frame_set(frame)
    sc.render.filepath = os.path.join(PREVIEW, name + '.png')
    bpy.ops.render.render(write_still=True)

def pose_clip(root, clip, frame):
    """For previews: activate one NLA clip's pose by assigning its action at `frame`."""
    for o in [root] + list(root.children_recursive):
        ad = o.animation_data
        if not ad: continue
        for tr in ad.nla_tracks: tr.mute = tr.name != clip
    bpy.context.scene.frame_set(frame)

for name, builder, cam, look, clip, frame in (
    ('tide-key', build_key, (0.45, -0.55, 0.28), (0, 0, 0.1), 'swing', 15),
    ('fenn-coin', build_coin, (0.18, -0.22, 0.1), (0, 0, 0.03), 'spin', 5),
    ('ledger', build_ledger, (0.5, -0.6, 0.55), (0.11, 0, 0.03), 'closed', 1),
):
    root = builder()
    # Pre-export sanity: every prop must stay small and keep its clips.
    clips = sorted({tr.name for o in [root] + list(root.children_recursive) if o.animation_data for tr in o.animation_data.nla_tracks})
    print(name, 'clips:', clips)
    export(root, name)
    if PREVIEW:
        os.makedirs(PREVIEW, exist_ok=True)
        pose_clip(root, clip, frame)
        preview(name, cam, look, frame, 18 if name == 'ledger' else 60)
