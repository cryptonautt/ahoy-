"""
Shared helpers for the AHOY Blender generators (make_island.py, make_trees.py, make_buildings.py).

Everything is authored in GAME coordinates: +X right, +Y up, +Z toward the viewer / the front door, metres.
A game point (x, y, z) becomes the Blender point (x, -z, y), which the glTF exporter (Y up) turns back into (x, y, z).
Colours are written as sRGB hex and stored as linear vertex colours (COLOR_0), the same as three's Color.set('#hex').

Written for Blender 5.3 (also runs on 4.2+).
"""
import bpy, math, os, random, sys

TAU = math.tau


def args():
    """Arguments after `--` as a dict of --name value pairs (flags without a value become True)."""
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    out, i = {}, 0
    while i < len(argv):
        if argv[i].startswith('--'):
            if i + 1 < len(argv) and not argv[i + 1].startswith('--'):
                out[argv[i][2:]] = argv[i + 1]; i += 2
            else:
                out[argv[i][2:]] = True; i += 1
        else:
            i += 1
    return out


def repo_root():
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


# ───────── colour ─────────
def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex3(h):
    """'#rrggbb' -> linear (r, g, b)."""
    h = h.lstrip('#')
    return tuple(srgb_to_lin(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4))


def col(c):
    return hex3(c) if isinstance(c, str) else tuple(c)


def mix(a, b, t):
    a, b = col(a), col(b)
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def shade(c, k):
    c = col(c)
    return tuple(max(0.0, min(1.0, v * k)) for v in c)


WHITE = (1.0, 1.0, 1.0)


# ───────── a small coloured-polygon accumulator ─────────
class Builder:
    """Collects flat coloured polygons (game coordinates) grouped by material name."""

    def __init__(self, seed=1):
        self.verts = []
        self.faces = []      # (indices, colour, material)
        self.mat = 'solid'
        self.rng = random.Random(seed)
        self.jit = 0.0       # per-face brightness jitter (0 = none)
        self._m = None       # optional transform (function p -> p)
        self.vn = {}         # vertex index -> explicit (smooth) normal, for vertices made by smesh()

    # -- state --
    def use(self, mat, jit=None):
        self.mat = mat
        if jit is not None: self.jit = jit
        return self

    def transform(self, fn):
        """Set (or clear with None) a point transform applied to everything added afterwards."""
        self._m = fn
        return self

    # -- raw --
    def _c(self, c):
        c = col(c)
        if self.jit:
            k = 1.0 + (self.rng.random() - 0.5) * 2 * self.jit
            c = tuple(max(0.0, min(1.0, v * k)) for v in c)
        return c

    def poly(self, pts, c):
        """A polygon, counter-clockwise seen from its front (outside)."""
        base = len(self.verts)
        for p in pts:
            self.verts.append(self._m(p) if self._m else tuple(p))
        self.faces.append((tuple(range(base, base + len(pts))), self._c(c), self.mat))
        return self

    def tri(self, a, b, c, colr): return self.poly((a, b, c), colr)
    def quad(self, a, b, c, d, colr): return self.poly((a, b, c, d), colr)

    def quad2(self, a, b, c, d, colr):
        """A quad visible from both sides."""
        self.poly((a, b, c, d), colr)
        return self.poly((d, c, b, a), colr)

    # -- primitives (x, z = centre; y = bottom, like the game's Mesher) --
    def box(self, x, y, z, w, h, d, c, top=None, bottom=False):
        x0, x1, y0, y1, z0, z1 = x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2
        self.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), c)   # front +Z
        self.quad((x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0), c)   # back
        self.quad((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), c)   # right +X
        self.quad((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), c)   # left
        self.quad((x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0), top if top is not None else c)
        if bottom: self.quad((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), c)
        return self

    def obox(self, p, ax, ay, az, w, h, d, c, top=None):
        """An oriented box: base centre p, unit axes ax (width), ay (height), az (depth)."""
        def pt(u, v, t): return tuple(p[i] + ax[i] * u + ay[i] * v + az[i] * t for i in range(3))
        w2, d2 = w / 2, d / 2
        self.quad(pt(-w2, 0, d2), pt(w2, 0, d2), pt(w2, h, d2), pt(-w2, h, d2), c)
        self.quad(pt(w2, 0, -d2), pt(-w2, 0, -d2), pt(-w2, h, -d2), pt(w2, h, -d2), c)
        self.quad(pt(w2, 0, d2), pt(w2, 0, -d2), pt(w2, h, -d2), pt(w2, h, d2), c)
        self.quad(pt(-w2, 0, -d2), pt(-w2, 0, d2), pt(-w2, h, d2), pt(-w2, h, -d2), c)
        self.quad(pt(-w2, h, d2), pt(w2, h, d2), pt(w2, h, -d2), pt(-w2, h, -d2), top if top is not None else c)
        self.quad(pt(-w2, 0, -d2), pt(w2, 0, -d2), pt(w2, 0, d2), pt(-w2, 0, d2), c)
        return self

    def ring(self, x, y, z, r, seg, a0=0.0):
        return [(x + math.cos(a0 + i / seg * TAU) * r, y, z + math.sin(a0 + i / seg * TAU) * r) for i in range(seg)]

    def loft(self, ra, rb, c, c2=None):
        """Side faces between two rings of the same length (ra below rb), facing outward."""
        n = len(ra)
        for i in range(n):
            j = (i + 1) % n
            self.quad(ra[j], ra[i], rb[i], rb[j], c2 if (c2 is not None and i % 2) else c)
        return self

    def cap(self, r, c, up=True):
        return self.poly(list(reversed(r)) if up else r, c)

    def cyl(self, x, y, z, r0, r1, h, seg, c, cap=False, c2=None, a0=0.0):
        a, b = self.ring(x, y, z, r0, seg, a0), self.ring(x, y + h, z, r1, seg, a0)
        self.loft(a, b, c, c2)
        if cap and r1 > 1e-4: self.cap(b, c)
        return self

    def cone(self, x, y, z, r, h, seg, c, c2=None, a0=0.0):
        a = self.ring(x, y, z, r, seg, a0)
        for i in range(seg):
            j = (i + 1) % seg
            self.tri(a[j], a[i], (x, y + h, z), c2 if (c2 is not None and i % 2) else c)
        return self

    def blob(self, x, y, z, rx, ry, rz, c, detail=0, rough=0.18, c_top=None, c_bot=None, flat_bottom=None):
        """A lumpy icosphere (rocks, canopies). Colour runs from c_bot (underside) to c_top (top) by face height."""
        vs, fs = _ico(detail)
        rnd = self.rng
        pv = []
        for (vx, vy, vz) in vs:
            k = 1.0 + (rnd.random() - 0.5) * 2 * rough
            px, py, pz = vx * rx * k, vy * ry * k, vz * rz * k
            if flat_bottom is not None and py < flat_bottom: py = flat_bottom
            pv.append((x + px, y + py, z + pz))
        for (a, b, cc) in fs:
            cy = ((pv[a][1] + pv[b][1] + pv[cc][1]) / 3 - y) / max(1e-6, ry)
            t = max(0.0, min(1.0, cy * 0.5 + 0.5))
            colr = c
            if c_top is not None or c_bot is not None:
                colr = mix(c_bot if c_bot is not None else c, c_top if c_top is not None else c, t)
            self.tri(pv[a], pv[b], pv[cc], colr)
        return self

    def smesh(self, verts, faces, vcols, normals):
        """
        A SMOOTH patch of shared vertices: positions, faces (index lists into `verts`), one colour and one unit normal per vertex.
        The glTF export keeps the normals, so a thatch roof or plastered wall lights as one soft surface instead of facets.
        """
        base = len(self.verts)
        for i, p in enumerate(verts):
            q = tuple(p)
            n = normals[i]
            if self._m:
                q = self._m(q)
                n2 = self._m((p[0] + n[0], p[1] + n[1], p[2] + n[2]))
                z0 = self._m((p[0], p[1], p[2]))
                n = (n2[0] - z0[0], n2[1] - z0[1], n2[2] - z0[2])
            self.verts.append(q)
            self.vn[base + i] = n
        for f in faces:
            self.faces.append((tuple(base + i for i in f), tuple(col(vcols[i]) for i in f), self.mat))
        return self

    # -- output --
    def triangles(self):
        return sum(len(f[0]) - 2 for f in self.faces)

    def to_object(self, name, smooth=False, parent=None, props=None):
        """Create a Blender mesh object (welding is left to the exporter; faces stay flat unless smooth)."""
        mesh = bpy.data.meshes.new(name)
        mats = []
        for f in self.faces:
            if f[2] not in mats: mats.append(f[2])
        mesh.from_pydata([(v[0], -v[2], v[1]) for v in self.verts], [], [f[0] for f in self.faces])
        for m in mats: mesh.materials.append(material(m))
        attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        data = attr.data
        li = 0
        for pi, f in enumerate(self.faces):
            mesh.polygons[pi].material_index = mats.index(f[2])
            mesh.polygons[pi].use_smooth = smooth or bool(self.vn)
            per = isinstance(f[1][0], tuple)       # one colour per corner (smooth patches) or one for the face
            for k in range(len(f[0])):
                cc = f[1][k] if per else f[1]
                data[li].color = (cc[0], cc[1], cc[2], 1.0); li += 1
        try:
            mesh.color_attributes.active_color = attr
            mesh.color_attributes.render_color_index = 0
        except Exception:
            pass
        mesh.update()
        if self.vn:
            # smooth patches keep their own normals; every other vertex belongs to one flat face and gets that face's normal
            nrm = [None] * len(self.verts)
            for k, n in self.vn.items(): nrm[k] = n
            for f in self.faces:
                if all(nrm[i] is not None for i in f[0]): continue
                ax = ay = az = 0.0
                for i in range(len(f[0])):
                    p, q = self.verts[f[0][i]], self.verts[f[0][(i + 1) % len(f[0])]]
                    ax += (p[1] - q[1]) * (p[2] + q[2]); ay += (p[2] - q[2]) * (p[0] + q[0]); az += (p[0] - q[0]) * (p[1] + q[1])
                l = math.sqrt(ax * ax + ay * ay + az * az) or 1.0
                for i in f[0]:
                    if nrm[i] is None: nrm[i] = (ax / l, ay / l, az / l)
            nrm = [n if n is not None else (0.0, 1.0, 0.0) for n in nrm]
            try:
                mesh.normals_split_custom_set_from_vertices([(n[0], -n[2], n[1]) for n in nrm])
            except Exception as e:
                print('custom normals not set:', e)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if parent is not None: obj.parent = parent
        for k, v in (props or {}).items(): obj[k] = v
        return obj


def empty(name, parent=None, props=None, location=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    o.location = (location[0], -location[2], location[1])
    bpy.context.scene.collection.objects.link(o)
    if parent is not None: o.parent = parent
    for k, v in (props or {}).items(): o[k] = v
    return o


_MATS = {}
def material(name):
    """A vertex-coloured Principled material; the NAME carries the meaning for the game (wall, roof, window, solid@1 …)."""
    if name in _MATS and _MATS[name].name in bpy.data.materials: return _MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.95
    for key in ('Specular IOR Level', 'Specular'):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = 0.1
            break
    attr = nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Col'
    nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    if name.startswith('window'):
        for key in ('Emission Color', 'Emission'):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = (1.0, 0.72, 0.35, 1.0)
                break
        if 'Emission Strength' in bsdf.inputs: bsdf.inputs['Emission Strength'].default_value = 0.6
    _MATS[name] = m
    return m


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MATS.clear()


def export_glb(path, selected=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if selected is not None:
        for o in bpy.context.scene.objects: o.select_set(False)
        for o in selected: o.select_set(True)
    kw = dict(filepath=path, export_format='GLB', export_apply=True, export_yup=True, export_extras=True,
              use_selection=selected is not None, export_animations=False, export_skins=False, export_cameras=False,
              export_lights=False)
    props = bpy.ops.export_scene.gltf.get_rna_type().properties
    if 'export_vertex_color' in props: kw['export_vertex_color'] = 'ACTIVE'
    if 'export_all_vertex_colors' in props: kw['export_all_vertex_colors'] = False
    if 'export_active_vertex_color_when_no_material' in props: kw['export_active_vertex_color_when_no_material'] = True
    bpy.ops.export_scene.gltf(**kw)
    return os.path.getsize(path)


# ───────── icosphere ─────────
_ICO = {}
def _ico(detail):
    if detail in _ICO: return _ICO[detail]
    t = (1 + 5 ** 0.5) / 2
    vs = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
    fs = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
          (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    def norm(v):
        l = math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2); return (v[0] / l, v[1] / l, v[2] / l)
    vs = [norm(v) for v in vs]
    for _ in range(detail):
        cache, nf = {}, []
        def mid(a, b):
            k = (min(a, b), max(a, b))
            if k not in cache:
                vs.append(norm(tuple((vs[a][i] + vs[b][i]) / 2 for i in range(3)))); cache[k] = len(vs) - 1
            return cache[k]
        for (a, b, c) in fs:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            nf += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
        fs = nf
    # glTF / game front faces are counter-clockwise seen from outside in a right-handed Y-up frame.
    _ICO[detail] = (vs, fs)
    return _ICO[detail]


# ───────── preview render (to look at the result without opening Blender) ─────────
def render_preview(path, target=(0, 0, 0), dist=30.0, elev=28.0, azim=35.0, res=(1400, 900), ortho=None, sky='#9fd0ea'):
    """Render the scene with the Workbench engine showing vertex colours. Angles in degrees, target in game coords."""
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new('PreviewCam')
    cam = bpy.data.objects.new('PreviewCam', cam_data)
    scene.collection.objects.link(cam)
    t = (target[0], -target[2], target[1])
    e, a = math.radians(elev), math.radians(azim)
    cam.location = (t[0] + dist * math.cos(e) * math.sin(a), t[1] - dist * math.cos(e) * math.cos(a), t[2] + dist * math.sin(e))
    tgt = bpy.data.objects.new('PreviewTarget', None); tgt.location = t
    scene.collection.objects.link(tgt)
    c = cam.constraints.new('TRACK_TO'); c.target = tgt; c.track_axis = 'TRACK_NEGATIVE_Z'; c.up_axis = 'UP_Y'
    cam_data.clip_end = 5000
    if ortho: cam_data.type = 'ORTHO'; cam_data.ortho_scale = ortho
    scene.camera = cam
    world = bpy.data.worlds.new('W'); scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (*hex3(sky), 1.0); bg.inputs[1].default_value = 1.0
    sun_data = bpy.data.lights.new('PreviewSun', 'SUN'); sun_data.energy = 3.2; sun_data.angle = math.radians(6)
    sun = bpy.data.objects.new('PreviewSun', sun_data)
    sun.rotation_euler = (math.radians(52), 0, math.radians(azim + 55))
    scene.collection.objects.link(sun)
    done = False
    if os.environ.get('AHOY_PREVIEW') == 'fast':
        # Workbench: no shadows but seconds instead of minutes on a machine without a GPU. Shows the vertex colours and normals.
        scene.render.engine = 'BLENDER_WORKBENCH'
        sh = scene.display.shading
        sh.light = 'STUDIO'; sh.color_type = 'VERTEX'; sh.show_cavity = False; sh.show_shadows = False
        try: scene.display.render_aa = '8'
        except Exception: pass
        scene.render.film_transparent = False
        scene.render.resolution_x, scene.render.resolution_y = res
        scene.view_settings.view_transform = 'Standard'
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(cam); bpy.data.objects.remove(tgt); bpy.data.objects.remove(sun)
        return
    for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            scene.render.engine = engine; done = True; break
        except Exception:
            pass
    if not done: scene.render.engine = 'BLENDER_WORKBENCH'
    try: scene.eevee.taa_render_samples = 24
    except Exception: pass
    scene.render.film_transparent = False
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.view_settings.view_transform = 'Standard'
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam); bpy.data.objects.remove(tgt); bpy.data.objects.remove(sun)


# ───────── clay: sculpted, smooth forms ─────────
class Clay:
    """
    A sculpted form: balls and tapered limbs (game coordinates) that are fused into ONE smooth skin, like lumps of clay
    pressed together. Blender does the fusing (voxel remesh), the smoothing and the reduction to a triangle budget; the
    colour of each lump is painted onto the skin and blends softly into its neighbours.
    """

    def __init__(self, origin=(0, 0, 0)):
        self.o = origin          # subtracted from every point (a part's joint)
        self.els = []

    def ball(self, c, r, colr, bot=None):
        """An ellipsoid at c with radii r (a number or (rx, ry, rz)); `bot` = the colour of its underside."""
        r = (r, r, r) if isinstance(r, (int, float)) else tuple(r)
        self.els.append(('b', tuple(c), r, col(colr), col(bot) if bot is not None else None))
        return self

    def limb(self, p0, p1, r0, r1, colr):
        """A round limb from p0 (radius r0) to p1 (radius r1)."""
        self.els.append(('l', tuple(p0), tuple(p1), r0, r1, col(colr)))
        return self

    def chain(self, pts, radii, colr):
        for i in range(len(pts) - 1): self.limb(pts[i], pts[i + 1], radii[i], radii[i + 1], colr)
        return self

    def _colour(self, p):
        """The paint at game point p: the nearest lumps, blended over about a centimetre."""
        tot, acc = 0.0, [0.0, 0.0, 0.0]
        for e in self.els:
            if e[0] == 'b':
                _, c, r, c0, bot = e
                q = [(p[i] - c[i]) / r[i] for i in range(3)]
                d = (math.sqrt(sum(v * v for v in q)) - 1.0) * min(r)
                cc = c0
                if bot is not None:
                    u = max(0.0, min(1.0, (q[1] + 0.7) / 0.8))
                    u = u * u * (3 - 2 * u)
                    cc = tuple(bot[i] + (c0[i] - bot[i]) * u for i in range(3))
            else:
                _, a, b, r0, r1, cc = e
                ab = [b[i] - a[i] for i in range(3)]
                l2 = sum(v * v for v in ab) or 1e-9
                t = max(0.0, min(1.0, sum((p[i] - a[i]) * ab[i] for i in range(3)) / l2))
                d = math.sqrt(sum((p[i] - a[i] - ab[i] * t) ** 2 for i in range(3))) - (r0 + (r1 - r0) * t)
            w = math.exp(-max(d, 0.0) / 0.008)
            tot += w
            for i in range(3): acc[i] += cc[i] * w
        return tuple(v / tot for v in acc) if tot > 1e-12 else self.els[0][3]

    def to_object(self, name, tris=300, smooth=3, voxel=None, parent=None):
        import bmesh
        from mathutils import Matrix, Vector
        g2b = lambda p: Vector((p[0], -p[2], p[1]))
        bm = bmesh.new()
        thin = 1e9
        for e in self.els:
            if e[0] == 'b':
                _, c, r, _, _ = e
                thin = min(thin, min(r))
                bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=12, radius=1.0, matrix=Matrix.Translation(g2b(c)) @ Matrix.Diagonal((r[0], r[2], r[1], 1.0)))
            else:
                _, a, b, r0, r1, _ = e
                a, b = g2b(a), g2b(b)
                d = b - a
                thin = min(thin, max(min(r0, r1), max(r0, r1) * 0.5))
                rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
                bmesh.ops.create_cone(bm, cap_ends=True, segments=14, radius1=r0, radius2=r1, depth=d.length, matrix=Matrix.Translation((a + b) / 2) @ rot)
                for q, r in ((a, r0), (b, r1)):
                    bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=8, radius=r, matrix=Matrix.Translation(q))
        raw = bpy.data.meshes.new(name + '_raw')
        bm.to_mesh(raw); bm.free()
        obj = bpy.data.objects.new(name, raw)
        bpy.context.scene.collection.objects.link(obj)
        rm = obj.modifiers.new('fuse', 'REMESH')
        rm.mode = 'VOXEL'
        rm.voxel_size = voxel or max(0.0025, min(0.012, thin * 0.45))
        if smooth:
            sm = obj.modifiers.new('smooth', 'SMOOTH')
            sm.factor, sm.iterations = 0.5, smooth
        def evaluated():
            bpy.context.view_layer.update()
            return bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        full = evaluated()
        n = sum(len(pl.vertices) - 2 for pl in full.polygons)
        bpy.data.meshes.remove(full)
        dc = obj.modifiers.new('reduce', 'DECIMATE')
        dc.ratio = max(0.01, min(1.0, tris / max(1, n)))
        tri = obj.modifiers.new('tri', 'TRIANGULATE')
        mesh = evaluated()
        mesh.name = name
        obj.modifiers.clear()
        obj.data = mesh
        bpy.data.meshes.remove(raw)
        o = g2b(self.o)
        vcol = []
        for v in mesh.vertices:
            vcol.append(self._colour((v.co.x, v.co.z, -v.co.y)))
            v.co = v.co - o
        attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        for lp in mesh.loops:
            c = vcol[lp.vertex_index]
            attr.data[lp.index].color = (c[0], c[1], c[2], 1.0)
        try:
            mesh.color_attributes.active_color = attr
            mesh.color_attributes.render_color_index = 0
        except Exception:
            pass
        for pl in mesh.polygons: pl.use_smooth = True
        mesh.materials.append(material('animal'))
        mesh.update()
        if parent is not None: obj.parent = parent
        self.count = len(mesh.polygons)
        return obj
