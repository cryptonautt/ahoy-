"""
Organic modelling helpers for the AHOY tree and building generators (Blender 5.3 / bpy).

Where ahoy_bl.Builder collects FLAT coloured polygons, `Organic` collects SMOOTH ones: every vertex carries its own colour and
normal, so a trunk reads as one round bark surface and a canopy as soft, lit leaf masses. The sculpting is procedural: swept tubes
with root flare and ridged-bark displacement, lumpy leaf clumps displaced by layered noise, leaf cards along the silhouette.
Light that a texture would carry is baked into the vertex colours (crevices and the inside of a crown are dark, rims are bright),
because the game has no textures for these models: it reads POSITION, NORMAL and COLOR_0.

Everything is authored in GAME coordinates (+Y up) exactly like ahoy_bl: a game point (x, y, z) becomes the Blender point (x, -z, y).
"""
import bpy, math, random
from mathutils import Vector, noise as bn

from ahoy_bl import material, col, mix, shade, _ico, TAU


# ───────── small vector helpers (tuples in, tuples out) ─────────
def add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def mul(a, k): return (a[0] * k, a[1] * k, a[2] * k)
def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def length(a): return math.sqrt(dot(a, a))
def norm(a):
    l = length(a)
    return (a[0] / l, a[1] / l, a[2] / l) if l > 1e-12 else (0.0, 1.0, 0.0)
def lerp(a, b, t): return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)
def clamp(v, lo=0.0, hi=1.0): return max(lo, min(hi, v))
def smooth(t):
    t = clamp(t)
    return t * t * (3 - 2 * t)


def perp(d):
    """Any unit vector perpendicular to d."""
    a = (1.0, 0.0, 0.0) if abs(d[0]) < 0.9 else (0.0, 0.0, 1.0)
    return norm(cross(a, d))


def noise3(p, seed=0.0):
    """Perlin-style noise in [-1, 1] at a game point."""
    return bn.noise(Vector((p[0] + seed * 17.3, p[1] + seed * 5.1, p[2] + seed * 9.7)))


def fbm(p, octaves=3, seed=0.0, lac=2.1, gain=0.5):
    """Fractal noise, roughly [-1, 1]."""
    tot, amp, f, norm_ = 0.0, 1.0, 1.0, 0.0
    for _ in range(octaves):
        tot += amp * noise3((p[0] * f, p[1] * f, p[2] * f), seed)
        norm_ += amp
        amp *= gain
        f *= lac
    return tot / norm_


# ───────── the smooth mesh accumulator ─────────
class Organic:
    """Vertices with colour (and optionally a normal), faces of 3 or 4 vertices, one material. Same output interface as Builder."""

    def __init__(self, mat='trunk'):
        self.mat = mat
        self.v, self.c, self.n, self.f = [], [], [], []

    def vert(self, p, colr, n=None):
        self.v.append((float(p[0]), float(p[1]), float(p[2])))
        self.c.append(col(colr))
        self.n.append(n)
        return len(self.v) - 1

    def face(self, *idx):
        self.f.append(tuple(idx))
        return self

    def triangles(self):
        return sum(len(f) - 2 for f in self.f)

    def merge(self, other):
        base = len(self.v)
        self.v += other.v; self.c += other.c; self.n += other.n
        self.f += [tuple(i + base for i in f) for f in other.f]
        return self

    # -- normals --
    def _normals(self):
        acc = [[0.0, 0.0, 0.0] for _ in self.v]
        for f in self.f:
            for k in range(1, len(f) - 1):
                a, b, c = self.v[f[0]], self.v[f[k]], self.v[f[k + 1]]
                fn = cross(sub(b, a), sub(c, a))                       # area-weighted
                for i in (f[0], f[k], f[k + 1]):
                    for j in range(3): acc[i][j] += fn[j]
        out = []
        for i, n in enumerate(self.n):
            out.append(norm(n) if n is not None else norm(tuple(acc[i])))
        return out

    # -- primitives --
    def tube(self, pts, radii, sides, bark=None, cap_end=True, cap_start=False, flare=0.0, twist=0.0, ridge=0.0, ridge_scale=(5.0, 2.2), seed=0.0, ao=None, band=0.0, light=None, squash=1.0, u0=None, bulge=None):
        """
        A smooth swept tube through `pts` (game coords) with per-point radii.
        bark = (light, dark) colours; ridge = depth of the ridged bark relief (fraction of the radius); flare = root flare at the first ring.
        ao(p) -> 0..1 darkens a ring (crevices low, e.g. inside a crown). Returns the list of rings (lists of vertex indices).
        """
        light_c, dark = (col(bark[0]), col(bark[1])) if bark else ((1, 1, 1), (0.5, 0.5, 0.5))
        n = len(pts)
        # tangent frames by parallel transport; u x w = -d keeps the winding of ahoy_bl's loft
        ds = []
        for i in range(n):
            a = pts[max(0, i - 1)]; b = pts[min(n - 1, i + 1)]
            ds.append(norm(sub(b, a)))
        u = norm(u0) if u0 is not None else perp(ds[0])
        rings = []
        acc_len = 0.0
        for i in range(n):
            d = ds[i]
            u = norm(sub(u, mul(d, dot(u, d))))
            w = cross(u, d)
            if i: acc_len += length(sub(pts[i], pts[i - 1]))
            ring = []
            for k in range(sides):
                a = twist * i + k / sides * TAU
                ca, sa = math.cos(a), math.sin(a)
                radial = add(mul(u, ca), mul(w, sa))
                r = radii[i]
                relief = 0.5
                if ridge:
                    # long vertical furrows: noise stretched along the trunk, wrapped round the circumference
                    q = (ca * ridge_scale[0] * max(r, 0.02) * 20, acc_len * ridge_scale[1] * 9, sa * ridge_scale[0] * max(r, 0.02) * 20)
                    relief = clamp(0.5 + 0.62 * fbm(q, 3, seed))
                    r *= 1.0 + ridge * (relief - 0.5) * 2.0
                if flare and i == 0: r *= 1.0 + flare
                elif flare and i == 1: r *= 1.0 + flare * 0.28
                if squash != 1.0: radial = add(mul(u, ca), mul(w, sa * squash))
                p = add(pts[i], mul(radial, r))
                c = mix(dark, light_c, relief if ridge else (0.55 + 0.45 * math.sin(k * 2.4 + i)))
                if band and i % 2: c = shade(c, 1.0 - band)
                if light is not None: c = shade(c, light[0] + (light[1] - light[0]) * smooth(norm(radial)[1] * 0.5 + 0.5))
                if ao is not None: c = shade(c, 0.55 + 0.45 * ao(p))
                ring.append(self.vert(p, c, None))
            rings.append(ring)
        for i in range(n - 1):
            ra, rb = rings[i], rings[i + 1]
            for k in range(sides):
                j = (k + 1) % sides
                self.face(ra[j], ra[k], rb[k], rb[j])
        if cap_end:
            tip = self.vert(add(pts[-1], mul(ds[-1], radii[-1] * 0.2)), shade(light_c, 0.8), None)
            for k in range(sides):
                j = (k + 1) % sides
                self.face(rings[-1][k], rings[-1][j], tip)
        if cap_start:
            tip = self.vert(sub(pts[0], mul(ds[0], radii[0] * 0.2)), shade(dark, 0.7), None)
            for k in range(sides):
                j = (k + 1) % sides
                self.face(rings[0][j], rings[0][k], tip)
        return rings

    def blob(self, c, r, colr, detail=1, rough=0.25, seed=0.0, freq=2.2, canopy=None, ao=None, bright=(0.5, 1.0), flat_bottom=None, soft=0.6, cols=None):
        """
        A lumpy ellipsoid (a clump of leaves, a rock, a berry cluster). r = (rx, ry, rz).
        rough: depth of the cauliflower bumps; canopy = (centre, radius): normals lean toward the crown's centre so the clumps read as
        one soft mass; `bright` = underside..top brightness (baked light); ao(p) darkens points inside other clumps.
        """
        vs, fs = _ico(detail)
        rx, ry, rz = (r, r, r) if isinstance(r, (int, float)) else r
        base = len(self.v)
        base_c = col(colr)
        for (vx, vy, vz) in vs:
            k = 1.0 + rough * fbm((vx * freq + c[0] * 3, vy * freq + c[1] * 3, vz * freq + c[2] * 3), 2, seed)
            p = (c[0] + vx * rx * k, c[1] + vy * ry * k, c[2] + vz * rz * k)
            if flat_bottom is not None and p[1] < c[1] + flat_bottom: p = (p[0], c[1] + flat_bottom, p[2])
            nrm = norm((vx / max(rx, 1e-6), vy / max(ry, 1e-6), vz / max(rz, 1e-6)))
            if canopy is not None:
                rad = norm(sub(p, canopy[0]))
                nrm = norm(lerp(nrm, rad, soft))
            up = clamp(nrm[1] * 0.5 + 0.5)
            b = bright[0] + (bright[1] - bright[0]) * smooth(up)
            if canopy is not None:
                depth = clamp(length(sub(p, canopy[0])) / max(canopy[1], 1e-6))
                b *= 0.62 + 0.38 * smooth(depth * 1.1)
            if ao is not None: b *= 0.5 + 0.5 * ao(p)
            cc = cols(p, nrm) if cols else base_c
            self.vert(p, shade(cc, b), nrm)
        for (a, b2, c2) in fs:
            self.face(base + a, base + b2, base + c2)
        return self

    def card(self, c, axis, up, w, h, colr, bend=0.0, n=None, tip=None):
        """
        One leaf: a diamond-ish card centred at c, `axis` along its length, `up` its facing direction (the front, normal).
        4 vertices / 2 triangles. bend droops the tip against `up`.
        """
        side = norm(cross(axis, up))
        tipv = add(add(c, mul(axis, h * 0.5)), mul(up, -bend * h))
        base_ = sub(c, mul(axis, h * 0.5))
        mid = c
        l = add(mid, mul(side, w * 0.5)); r = sub(mid, mul(side, w * 0.5))
        nn = n if n is not None else up
        cc = col(colr)
        ia = self.vert(base_, shade(cc, 0.82), nn)
        ir = self.vert(r, cc, nn)
        it = self.vert(tipv, col(tip) if tip is not None else cc, nn)
        il = self.vert(l, cc, nn)
        # front face counter-clockwise seen from `up`: base -> left?  cross((l-base),(t-base)) must point along up
        a_, b_, c_ = self.v[ia], self.v[il], self.v[it]
        if dot(cross(sub(b_, a_), sub(c_, a_)), up) >= 0:
            self.face(ia, il, it); self.face(ia, it, ir)
        else:
            self.face(ia, it, il); self.face(ia, ir, it)
        return self


    def _orient(self, idx, up):
        """Add a face whose front looks along `up` (reverses the winding when needed)."""
        a, b, c = self.v[idx[0]], self.v[idx[1]], self.v[idx[2]]
        if dot(cross(sub(b, a), sub(c, a)), up) < 0: idx = tuple(reversed(idx))
        return self.face(*idx)

    def ribbon(self, pts, widths, up, base_c, tip_c=None, fold=0.0, nrm=None, shade_edge=1.0, double=0.0):
        """
        A strip along `pts` (a leaf, a blade, a leaflet): half-widths per point (0 = a point), its front facing `up`.
        fold > 0 lowers the edges (a ridge), fold < 0 raises them (a trough). double > 0 adds the back side, that much darker.
        """
        n = len(pts)
        rows = []
        bc, tc = col(base_c), col(tip_c if tip_c is not None else base_c)
        for i, p in enumerate(pts):
            a = pts[max(0, i - 1)]; b = pts[min(n - 1, i + 1)]
            t = norm(sub(b, a))
            side = norm(cross(t, up)) if abs(dot(t, up)) < 0.97 else perp(t)
            w = widths[i]
            cc = mix(bc, tc, i / max(1, n - 1))
            if w <= 1e-7:
                rows.append([self.vert(p, cc, nrm)])
                continue
            drop = mul(up, -fold * w)
            row = [self.vert(add(add(p, mul(side, w)), drop), shade(cc, shade_edge), nrm)]
            if fold: row.append(self.vert(p, cc, nrm))
            row.append(self.vert(add(sub(p, mul(side, w)), drop), shade(cc, shade_edge), nrm))
            rows.append(row)
        for i in range(n - 1):
            ra, rb = rows[i], rows[i + 1]
            if len(rb) == 1:
                for k in range(len(ra) - 1): self._orient((ra[k], ra[k + 1], rb[0]), up)
            elif len(ra) == 1:
                for k in range(len(rb) - 1): self._orient((ra[0], rb[k], rb[k + 1]), up)
            else:
                for k in range(len(ra) - 1): self._orient((ra[k], ra[k + 1], rb[k + 1], rb[k]), up)
        if double:
            self.ribbon(pts, widths, mul(up, -1.0), shade(bc, double), shade(tc, double), -fold, nrm=None if nrm is None else mul(nrm, -1.0), shade_edge=shade_edge)
        return self

    def to_object(self, name, parent=None, props=None):
        """A Blender object with smooth shading, the colours as the 'Col' corner attribute and the normals kept for the glTF export."""
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([(p[0], -p[2], p[1]) for p in self.v], [], [list(f) for f in self.f])
        mesh.materials.append(material(self.mat))
        for p in mesh.polygons: p.use_smooth = True
        attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        data = attr.data
        li = 0
        for p in mesh.polygons:
            for vi in p.vertices:
                c = self.c[vi]
                data[li].color = (c[0], c[1], c[2], 1.0)
                li += 1
        try:
            mesh.color_attributes.active_color = attr
            mesh.color_attributes.render_color_index = 0
        except Exception:
            pass
        mesh.update()
        ns = self._normals()
        try:
            mesh.normals_split_custom_set_from_vertices([(n[0], -n[2], n[1]) for n in ns])
        except Exception as e:                       # very old API: keep the computed normals
            print('custom normals not set:', e)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if parent is not None: obj.parent = parent
        for k, v in (props or {}).items(): obj[k] = v
        return obj


# ───────── growing branches ─────────
def curve_points(p0, d0, ln, steps, rng, wander=0.18, gravity=0.0, up_pull=0.0, seed=0.0):
    """A gently wandering polyline from p0 heading d0, `ln` long in total. gravity < 0 pulls it down, up_pull > 0 toward the light."""
    pts = [p0]
    d = norm(d0)
    p = p0
    step = ln / steps
    for i in range(steps):
        t = (i + 1) / steps
        wob = (noise3((p[0] * 3, p[1] * 3, p[2] * 3), seed) * wander, noise3((p[0] * 3 + 9, p[1] * 3, p[2] * 3), seed) * wander * 0.5, noise3((p[0] * 3, p[1] * 3 + 4, p[2] * 3 + 7), seed) * wander)
        d = norm(add(add(d, wob), (0.0, up_pull * step * 6 + gravity * t * step * 6, 0.0)))
        p = add(p, mul(d, step))
        pts.append(p)
    return pts
