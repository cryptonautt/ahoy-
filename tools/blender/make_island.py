"""
AHOY island generator for Blender 5.3 (bpy). Run after `npx tsx tools/blender/export_world_data.ts`:

    blender -b -P tools/blender/make_island.py -- --island saltborn_cay
    blender -b -P tools/blender/make_island.py -- --island all [--quality high] [--preview DIR] [--blend DIR]

Writes packages/client/public/models/islands/<id>.<quality>.glb for low / medium / high. The client (world/islands.ts)
swaps the file in for its own procedural terrain and boulders; a missing file keeps the procedural island.

The terrain uses the SAME grid and the SAME heights as buildTerrain() in world/islands.ts: the heights are read from
tools/blender/.data/world.json, which export_world_data.ts fills from the shared groundY(). So the walkable surface is
unchanged; what changes is the look: a richer painted ground (wet sand, ripples, dry and lush grass, forest floor, trodden
earth in the villages, banded rock), reshaped boulders, shore stones, rock outcrops, driftwood and grass tufts.
No trees and no buildings are in the model: the game draws those itself.
"""
import bpy, json, math, os, random, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ahoy_bl import Builder, args, export_glb, hex3, material, mix, render_preview, repo_root, reset_scene, shade, TAU

FLOOR = -3.5
QUALITIES = ('low', 'medium', 'high')
# Decoration counts per quality: shore stones, outcrops, driftwood logs, grass tufts, satellite rocks per boulder.
DECOR = {'low': (0, 8, 0, 0, 0), 'medium': (28, 28, 4, 160, 0), 'high': (50, 50, 8, 420, 0)}

# A look per island, from its blurb in shared/src/islands.ts.
THEMES = {
    'saltborn_cay': dict(sand='#f4ead0', sand2='#e9d9b0', wet='#c2ad85', dry='#b3b068', grass='#7fa54c', lush='#4f8a3c', floor='#476f36',
                         rock='#8f877b', rock_light='#aaa294', rock_dark='#5f5850', moss='#6d8a4c', earth='#a08458'),
    'sleepers_isle': dict(sand='#d9d2bb', sand2='#c9c0a4', wet='#a59c84', dry='#8f9c6c', grass='#628f58', lush='#3f7350', floor='#355f45',
                          rock='#7c8083', rock_light='#9aa0a2', rock_dark='#4f5458', moss='#58785a', earth='#8a7a5c'),
    'lone_palm': dict(sand='#f7e3aa', sand2='#efd08c', wet='#c9a970', dry='#b9bf5a', grass='#74b046', lush='#3f9238', floor='#3c7432',
                      rock='#94887a', rock_light='#b3a794', rock_dark='#62574c', moss='#6f9446', earth='#a5824e'),
    'rumour_rock': dict(sand='#d8c79c', sand2='#c8b488', wet='#9f8f6c', dry='#8f9a55', grass='#5f8f42', lush='#3a7236', floor='#335c30',
                        rock='#5e5a5c', rock_light='#7d7879', rock_dark='#3a3739', moss='#4f6f3f', earth='#86704c'),
    'crescent_bay': dict(sand='#f2d99a', sand2='#e6c47c', wet='#bfa06a', dry='#a9b452', grass='#63a640', lush='#2f8734', floor='#2f6b30',
                         rock='#877d70', rock_light='#a69c8c', rock_dark='#584f46', moss='#5f8a42', earth='#98784a'),
}
SEABED = '#9fb88f'


# ───────── small deterministic noise (look only: never used for heights) ─────────
def _h(ix, iz, s):
    n = (ix * 374761393 + iz * 668265263 + s * 2147483647) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFFFF) / 4294967296.0

def noise(x, z, s):
    ix, iz = math.floor(x), math.floor(z)
    fx, fz = x - ix, z - iz
    u, v = fx * fx * (3 - 2 * fx), fz * fz * (3 - 2 * fz)
    a, b, c, d = _h(ix, iz, s), _h(ix + 1, iz, s), _h(ix, iz + 1, s), _h(ix + 1, iz + 1, s)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v

def smooth(a, b, v):
    t = max(0.0, min(1.0, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)


class Island:
    def __init__(self, data):
        self.d = data
        self.id, self.peak, self.seed, self.radius = data['id'], data['peak'], data['seed'], data['radius']
        self.theme = {k: hex3(v) for k, v in THEMES[self.id].items()}
        g = data['grids']['high']
        self.half, self.n, self.hts = g['half'], g['n'], g['heights']
        self.size = self.half * 2 / self.n
        # Per grid vertex, from the game's shared functions: gravel round the rocks (0..1) and the terrain bulge (m).
        self.gravel, self.detail = data.get('gravel'), data.get('detail')
        # Tree density on a 10 m grid (darker forest floor under the trees).
        self.cell = 10.0
        self.dens = {}
        for t in data['trees']:
            if t['kind'] == 'bush': continue
            k = (math.floor(t['x'] / self.cell), math.floor(t['z'] / self.cell))
            self.dens[k] = self.dens.get(k, 0) + 1

    def height(self, x, z):
        """Ground height at island-local (x, z), bilinear on the high grid (decoration placement only)."""
        fx, fz = (x + self.half) / self.size, (z + self.half) / self.size
        ix, iz = max(0, min(self.n - 1, int(fx))), max(0, min(self.n - 1, int(fz)))
        u, v = fx - ix, fz - iz
        n1 = self.n + 1
        a, b, c, d = self.hts[iz * n1 + ix], self.hts[iz * n1 + ix + 1], self.hts[(iz + 1) * n1 + ix], self.hts[(iz + 1) * n1 + ix + 1]
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v

    def slope(self, x, z, e=1.5):
        return min(1.0, math.hypot(self.height(x + e, z) - self.height(x - e, z), self.height(x, z + e) - self.height(x, z - e)) / (2 * e) / 1.4)

    def density(self, x, z):
        fx, fz = x / self.cell - 0.5, z / self.cell - 0.5
        ix, iz = math.floor(fx), math.floor(fz)
        u, v = fx - ix, fz - iz
        g = lambda i, j: self.dens.get((i, j), 0)
        return (g(ix, iz) * (1 - u) * (1 - v) + g(ix + 1, iz) * u * (1 - v) + g(ix, iz + 1) * (1 - u) * v + g(ix + 1, iz + 1) * u * v)

    def village(self, x, z):
        """0..1: how much this point is trodden village ground."""
        k = 0.0
        for s in self.d['settlements']:
            k = max(k, 1 - smooth(s['radius'] * 0.55, s['radius'] * 1.05, math.hypot(x - s['x'], z - s['z'])))
        return k

    def near_building(self, x, z, margin):
        for b in self.d['buildings']:
            if math.hypot(x - b['x'], z - b['z']) < max(b['w'], b['d']) * 0.7 + margin: return True
        return False

    def near_path(self, x, z, margin):
        for p in self.d['paths']:
            pts = p['points']
            # the game draws a quadratic through three points: test against a sampled polyline
            samples = []
            for i in range(13):
                t = i / 12
                if len(pts) >= 3:
                    samples.append(((1 - t) ** 2 * pts[0]['x'] + 2 * (1 - t) * t * pts[1]['x'] + t * t * pts[2]['x'],
                                    (1 - t) ** 2 * pts[0]['z'] + 2 * (1 - t) * t * pts[1]['z'] + t * t * pts[2]['z']))
                else:
                    samples.append((pts[0]['x'] + (pts[-1]['x'] - pts[0]['x']) * t, pts[0]['z'] + (pts[-1]['z'] - pts[0]['z']) * t))
            for i in range(len(samples) - 1):
                ax, az, bx, bz = *samples[i], *samples[i + 1]
                dx, dz = bx - ax, bz - az
                l2 = dx * dx + dz * dz or 1e-9
                t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / l2))
                if math.hypot(x - ax - dx * t, z - az - dz * t) < p['width'] / 2 + margin: return True
        return False

    def near_tree(self, x, z, margin):
        for t in self.d['trees']:
            if abs(t['x'] - x) < margin + 0.5 and abs(t['z'] - z) < margin + 0.5 and math.hypot(t['x'] - x, t['z'] - z) < t['r'] + margin: return True
        return False

    def colour(self, x, z, y, slope, gravel=0.0, detail=0.0):
        T, s = self.theme, self.seed
        wx, wz = x + self.d['x'], z + self.d['z']
        if y < 0:
            return mix(hex3(SEABED), T['wet'], 1 + y / 2.5)
        fine = noise(wx / 3.1, wz / 3.1, s + 61)
        mid = noise(wx / 11, wz / 11, s + 62)
        big = noise(wx / 37, wz / 37, s + 63)
        grass_line = 1.05 + mid * 0.9
        if y < 0.4:
            c = mix(T['wet'], T['sand'], smooth(0.05, 0.4, y))
        elif y < grass_line:
            # sand ripples: bands that follow the shore height, broken by noise
            rip = 0.5 + 0.5 * math.sin(y * 9.0 + mid * 6.0)
            c = mix(T['sand'], T['sand2'], rip * 0.55 + fine * 0.25)
        else:
            t = max(0.0, min(1.0, (y - grass_line) / (self.peak * 0.6)))
            g = mix(T['dry'], T['grass'], smooth(0.0, 0.35, t + (big - 0.5) * 0.5))
            g = mix(g, T['lush'], smooth(0.35, 0.9, t + (mid - 0.5) * 0.5))
            g = mix(g, T['floor'], min(0.75, self.density(x, z) * 0.22))
            # natural patchwork: yellowed dry stretches in the open, bare soil, mud in the hollows (detail < 0)
            open_ = 1 - min(1.0, self.density(x, z) * 0.35)
            g = mix(g, T['dry'], smooth(0.55, 0.8, noise(wx / 13, wz / 13, s + 201) + (fine - 0.5) * 0.25) * open_ * (1 - smooth(0.3, 0.6, slope)) * 0.9)
            soil = smooth(0.66, 0.84, noise(wx / 9.5, wz / 9.5, s + 204) + (fine - 0.5) * 0.2) * (1 - smooth(0.3, 0.55, slope))
            g = mix(g, mix(T['earth'], shade(T['earth'], 0.8), fine), soil * 0.8)
            g = mix(g, shade(T['earth'], 0.6), smooth(-0.12, -0.45, detail) * (1 - smooth(4, 8, y)) * 0.9)
            edge = smooth(grass_line, grass_line + 0.5, y)            # dithered sand-to-grass edge
            c = mix(mix(T['sand'], T['sand2'], fine), g, edge)
            v = self.village(x, z)
            if v > 0: c = mix(c, mix(T['earth'], shade(T['earth'], 0.86), fine), v * 0.8)
        # rock: steep faces, the summit and the bare tops of mounds, with strata that follow the height
        rocky = max(smooth(0.42, 0.66, slope + (fine - 0.5) * 0.12), smooth(self.peak * 0.76, self.peak * 0.92, y + (mid - 0.5) * 2.5),
                    smooth(1.0, 1.7, detail) * (0.55 + fine * 0.45) * 0.8)
        rocky *= 1 - 0.85 * self.village(x, z)                 # trodden earth, not bare rock, under a village
        if rocky > 0:
            band = 0.5 + 0.5 * math.sin(y * 2.4 + mid * 4.0)
            r = mix(T['rock_dark'], T['rock_light'], band * 0.7 + fine * 0.3)
            r = mix(r, T['rock'], 0.35)
            r = mix(r, T['moss'], smooth(0.55, 0.8, big) * (1 - smooth(0.5, 0.85, slope)) * 0.7)
            c = mix(c, r, rocky)
        if gravel > 0:
            c = mix(c, mix(T['rock_light'], T['sand2'], 0.35 if y < 1.4 else 0.0), min(0.85, gravel))
        return shade(c, 0.95 + fine * 0.1)


def build_terrain(isl, quality):
    g = isl.d['grids'][quality]
    half, n, hts = g['half'], g['n'], g['heights']
    size = half * 2 / n
    n1 = n + 1
    verts, cols = [], []
    for iz in range(n1):
        for ix in range(n1):
            i = iz * n1 + ix
            lx, lz, y = -half + ix * size, -half + iz * size, hts[i]
            l, r = hts[iz * n1 + max(0, ix - 1)], hts[iz * n1 + min(n, ix + 1)]
            u, d = hts[max(0, iz - 1) * n1 + ix], hts[min(n, iz + 1) * n1 + ix]
            slope = min(1.0, math.hypot(r - l, d - u) / (2 * size) / 1.4)
            verts.append((lx, -lz, max(FLOOR, y)))
            cols.append(isl.colour(lx, lz, y, slope, isl.gravel[i] if isl.gravel else 0.0, isl.detail[i] if isl.detail else 0.0))
    faces = []
    for iz in range(n):
        for ix in range(n):
            a = iz * n1 + ix; b = a + 1; c = a + n1; d = c + 1
            if hts[a] < FLOOR and hts[b] < FLOOR and hts[c] < FLOOR and hts[d] < FLOOR: continue
            # the same diagonal as buildTerrain() in world/islands.ts
            if (ix + iz) & 1: faces += [(a, c, b), (b, c, d)]
            else: faces += [(a, c, d), (a, d, b)]
    # drop the vertices no triangle uses
    used = sorted({i for f in faces for i in f})
    remap = {old: new for new, old in enumerate(used)}
    mesh = bpy.data.meshes.new('Terrain')
    mesh.from_pydata([verts[i] for i in used], [], [tuple(remap[i] for i in f) for f in faces])
    attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for new, old in enumerate(used): attr.data[new].color = (*cols[old], 1.0)
    try: mesh.color_attributes.active_color = attr
    except Exception: pass
    for p in mesh.polygons: p.use_smooth = True
    mesh.materials.append(material('terrain'))
    mesh.update()
    obj = bpy.data.objects.new('Terrain', mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj, len(faces)


def build_rocks(isl, quality):
    """Boulders at the game's 16 spots (same places, same sizes, a better shape) plus stones and outcrops."""
    T = isl.theme
    stones, outcrops, logs, tufts, sat = DECOR[quality]
    k_area = min(1.0, (isl.radius / 130.0) ** 2)          # smaller islands get proportionally less decoration
    stones, outcrops, logs, tufts = (round(v * k_area) for v in (stones, outcrops, logs, tufts))
    rng = random.Random(isl.seed * 7919 + 1)
    b = Builder(isl.seed + 100)
    b.use('rock', 0.07)
    for r in isl.d['rocks']:
        s = r['s']
        b.blob(r['x'], r['y'] + s * 0.2, r['z'], s * 1.05, s * 0.72, s * 0.95, T['rock'], detail=1 if quality == 'high' else 0, rough=0.2,
               c_top=T['rock_light'], c_bot=T['rock_dark'])
        for _ in range(sat):
            a, dist = rng.random() * TAU, s * (0.9 + rng.random() * 0.9)
            x, z = r['x'] + math.cos(a) * dist, r['z'] + math.sin(a) * dist
            y = isl.height(x, z)
            if y < 0.05 or isl.near_building(x, z, 1.5) or isl.near_path(x, z, 0.6): continue
            k = s * (0.22 + rng.random() * 0.28)
            b.blob(x, y + k * 0.15, z, k, k * 0.7, k * 0.9, T['rock'], rough=0.25, c_top=T['rock_light'], c_bot=T['rock_dark'])
    # shore stones: small, on the wet and dry sand
    made = 0
    for _ in range(stones * 12):
        if made >= stones: break
        a = rng.random() * TAU
        rel = 0.86 + rng.random() * 0.14
        sr = isl.d['shore'][int(a / TAU * 360) % 360]
        x, z = math.cos(a) * sr * rel, math.sin(a) * sr * rel
        y = isl.height(x, z)
        if y < 0.03 or y > 1.3 or isl.near_building(x, z, 2.0) or isl.near_path(x, z, 0.8): continue
        k = 0.14 + rng.random() ** 2 * 0.5
        b.blob(x, y + k * 0.2, z, k * (0.9 + rng.random() * 0.5), k * 0.6, k, mix(T['rock'], T['wet'], 0.25), rough=0.25, c_top=T['rock_light'], c_bot=T['rock_dark'])
        made += 1
    # outcrops: angular slabs set into steep ground and the summit (mostly buried, so the walkable height stays the ground)
    made = 0
    for _ in range(outcrops * 40):
        if made >= outcrops: break
        a, rel = rng.random() * TAU, math.sqrt(rng.random()) * 0.92
        sr = isl.d['shore'][int(a / TAU * 360) % 360]
        x, z = math.cos(a) * sr * rel, math.sin(a) * sr * rel
        y = isl.height(x, z)
        sl = isl.slope(x, z)
        if y < 1.5 or (sl < 0.4 and y < isl.peak * 0.74): continue
        if isl.near_building(x, z, 2.5) or isl.near_path(x, z, 1.0) or isl.near_tree(x, z, 0.8): continue
        k = 0.6 + rng.random() * 0.9
        b.blob(x, y - k * 0.25, z, k * (1.0 + rng.random() * 0.6), k * 0.75, k * (0.8 + rng.random() * 0.5), T['rock'], rough=0.32,
               c_top=mix(T['rock_light'], T['moss'], rng.random() * 0.5), c_bot=T['rock_dark'])
        made += 1
    return b, (logs, tufts), rng


def build_decor(isl, quality, counts, rng):
    T = isl.theme
    logs, tufts = counts
    b = Builder(isl.seed + 200)
    # driftwood on the beach
    b.use('decor', 0.08)
    made = 0
    for _ in range(logs * 30):
        if made >= logs: break
        a = rng.random() * TAU
        sr = isl.d['shore'][int(a / TAU * 360) % 360]
        rel = 0.9 + rng.random() * 0.08
        x, z = math.cos(a) * sr * rel, math.sin(a) * sr * rel
        y = isl.height(x, z)
        if y < 0.25 or y > 1.0 or isl.near_building(x, z, 3.0) or isl.near_path(x, z, 1.5): continue
        ln, rad, yaw = 1.8 + rng.random() * 2.4, 0.12 + rng.random() * 0.1, rng.random() * TAU
        dx, dz = math.cos(yaw), math.sin(yaw)
        y0, y1 = isl.height(x - dx * ln / 2, z - dz * ln / 2), isl.height(x + dx * ln / 2, z + dz * ln / 2)
        wood = mix('#b8a88c', '#8f8068', rng.random())
        # a 5-sided log along (dx, dz), lying on the sand
        ra, rb = [], []
        for i in range(5):
            ang = i / 5 * TAU
            ox, oy = math.cos(ang) * rad, math.sin(ang) * rad
            ra.append((x - dx * ln / 2 - dz * ox, y0 + rad * 0.7 + oy, z - dz * ln / 2 + dx * ox))
            rb.append((x + dx * ln / 2 - dz * ox * 0.7, y1 + rad * 0.5 + oy * 0.7, z + dz * ln / 2 + dx * ox * 0.7))
        b.loft(ra, rb, wood)
        b.cap(ra, shade(wood, 0.8), up=False); b.cap(rb, shade(wood, 0.8), up=True)
        if rng.random() < 0.6:   # a broken branch stub
            m = (x + dx * ln * 0.15, (y0 + y1) / 2 + rad, z + dz * ln * 0.15)
            b.obox(m, (dx, 0, dz), (-dz * 0.5, 0.8, dx * 0.5), (-dz, 0, dx), 0.07, 0.4 + rng.random() * 0.3, 0.07, shade(wood, 0.9))
        made += 1
    # grass tufts: three crossed blades, on open grass only
    made = 0
    for _ in range(tufts * 20):
        if made >= tufts: break
        a, rel = rng.random() * TAU, 0.15 + math.sqrt(rng.random()) * 0.75
        sr = isl.d['shore'][int(a / TAU * 360) % 360]
        x, z = math.cos(a) * sr * rel, math.sin(a) * sr * rel
        y = isl.height(x, z)
        if y < 2.2 or y > isl.peak * 0.7 or isl.slope(x, z) > 0.4: continue
        if isl.village(x, z) > 0.2 or isl.near_building(x, z, 1.5) or isl.near_path(x, z, 0.5): continue
        hgt, wid = 0.35 + rng.random() * 0.35, 0.16 + rng.random() * 0.1
        g = mix(T['grass'], T['dry'], rng.random() * 0.7)
        base = shade(g, 0.75)
        a0 = rng.random() * TAU
        for k in range(4):
            ang = a0 + k / 4 * TAU + rng.random() * 0.5
            ox, oz = math.cos(ang), math.sin(ang)
            px, pz = -oz * wid * 0.35, ox * wid * 0.35
            bx, bz = x + ox * wid * 0.3, z + oz * wid * 0.3
            hh = hgt * (0.7 + rng.random() * 0.5)
            tip = (bx + ox * hh * 0.55, y + hh, bz + oz * hh * 0.55)
            b.tri((bx - px, y - 0.04, bz - pz), (bx + px, y - 0.04, bz + pz), tip, g if k % 2 else base)
            b.tri((bx + px, y - 0.04, bz + pz), (bx - px, y - 0.04, bz - pz), tip, g if k % 2 else base)
        made += 1
    return b, (logs, tufts), rng


def build_decor(isl, quality, counts, rng):
    T = isl.theme
    logs, tufts = counts
    b = Builder(isl.seed + 200)
    # driftwood on the beach
    b.use('decor', 0.08)
    made = 0
    for _ in range(logs * 30):
        if made >= logs: break
        a = rng.random() * TAU
        sr = isl.d['shore'][int(a / TAU * 360) % 360]
        rel = 0.9 + rng.random() * 0.08
        x, z = math.cos(a) * sr * rel, math.sin(a) * sr * rel
        y = isl.height(x, z)
        if y < 0.25 or y > 1.0 or isl.near_building(x, z, 3.0) or isl.near_path(x, z, 1.5): continue
        ln, rad, yaw = 1.8 + rng.random() * 2.4, 0.12 + rng.random() * 0.1, rng.random() * TAU
        dx, dz = math.cos(yaw), math.sin(yaw)
        y0, y1 = isl.height(x - dx * ln / 2, z - dz * ln / 2), isl.height(x + dx * ln / 2, z + dz * ln / 2)
        wood = mix('#b8a88c', '#8f8068', rng.random())
        # a 5-sided log along (dx, dz), lying on the sand
        ra, rb = [], []
        for i in range(5):
            ang = i / 5 * TAU
            ox, oy = math.cos(ang) * rad, math.sin(ang) * rad
            ra.append((x - dx * ln / 2 - dz * ox, y0 + rad * 0.7 + oy, z - dz * ln / 2 + dx * ox))
            rb.append((x + dx * ln / 2 - dz * ox * 0.7, y1 + rad * 0.5 + oy * 0.7, z + dz * ln / 2 + dx * ox * 0.7))
        b.loft(ra, rb, wood)
        b.cap(ra, shade(wood, 0.8), up=False); b.cap(rb, shade(wood, 0.8), up=True)
        if rng.random() < 0.6:   # a broken branch stub
            m = (x + dx * ln * 0.15, (y0 + y1) / 2 + rad, z + dz * ln * 0.15)
            b.obox(m, (dx, 0, dz), (-dz * 0.5, 0.8, dx * 0.5), (-dz, 0, dx), 0.07, 0.4 + rng.random() * 0.3, 0.07, shade(wood, 0.9))
        made += 1
    # grass tufts: three crossed blades, on open grass only
    made = 0
    for _ in range(tufts * 20):
        if made >= tufts: break
        a, rel = rng.random() * TAU, 0.15 + math.sqrt(rng.random()) * 0.75
        sr = isl.d['shore'][int(a / TAU * 360) % 360]
        x, z = math.cos(a) * sr * rel, math.sin(a) * sr * rel
        y = isl.height(x, z)
        if y < 2.2 or y > isl.peak * 0.7 or isl.slope(x, z) > 0.4: continue
        if isl.village(x, z) > 0.2 or isl.near_building(x, z, 1.5) or isl.near_path(x, z, 0.5): continue
        hgt, wid = 0.35 + rng.random() * 0.35, 0.16 + rng.random() * 0.1
        g = mix(T['grass'], T['dry'], rng.random() * 0.7)
        base = shade(g, 0.75)
        a0 = rng.random() * TAU
        for k in range(3):
            ang = a0 + k / 3 * math.pi
            ox, oz = math.cos(ang) * wid, math.sin(ang) * wid
            lean = (rng.random() - 0.5) * 0.25
            b.quad2((x - ox, y - 0.03, z - oz), (x + ox, y - 0.03, z + oz), (x + ox * 1.5 + lean, y + hgt, z + oz * 1.5 + lean),
                    (x - ox * 1.5 + lean, y + hgt * 0.85, z - oz * 1.5 + lean), base if k == 1 else g)
        made += 1
    return b


def make(data, quality, out_dir, preview=None, blend=None):
    reset_scene()
    isl = Island(data)
    terrain, tris = build_terrain(isl, quality)
    rocks, counts, rng = build_rocks(isl, quality)
    decor = build_decor(isl, quality, counts, rng)
    if rocks.faces: rocks.to_object('Rocks')
    if decor.faces: decor.to_object('Decor')
    path = os.path.join(out_dir, f"{isl.id}.{quality}.glb")
    size = export_glb(path)
    total = tris + rocks.triangles() + decor.triangles()
    print(f"ISLAND {isl.id} {quality}: terrain {tris} tris, rocks {rocks.triangles()}, decor {decor.triangles()}, total {total}, {size / 1024:.0f} KiB -> {path}")
    if blend:
        os.makedirs(blend, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(blend, f"{isl.id}.{quality}.blend"))
    if preview:
        os.makedirs(preview, exist_ok=True)
        r = isl.radius
        render_preview(os.path.join(preview, f"{isl.id}.{quality}.far.png"), target=(0, 0, 0), dist=r * 3.4, elev=32, azim=30)
        render_preview(os.path.join(preview, f"{isl.id}.{quality}.beach.png"), target=(r * 0.55, 2, r * 0.55), dist=r * 0.55, elev=14, azim=40)
        render_preview(os.path.join(preview, f"{isl.id}.{quality}.top.png"), target=(0, 0, 0), dist=r * 6, elev=89.9, azim=0, ortho=r * 3.2)


def main():
    a = args()
    root = repo_root()
    data = json.load(open(a.get('data', os.path.join(root, 'tools', 'blender', '.data', 'world.json'))))
    out = a.get('out', os.path.join(root, 'packages', 'client', 'public', 'models', 'islands'))
    which = a.get('island', 'all')
    quals = QUALITIES if a.get('quality', 'all') == 'all' else (a['quality'],)
    for isl in data['islands']:
        if which != 'all' and isl['id'] != which: continue
        for q in quals: make(isl, q, out, a.get('preview'), a.get('blend'))


if __name__ == '__main__':
    main()
