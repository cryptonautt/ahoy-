// Small head parts for reference-head.ts: eyes (eyeball, iris, pupil, catchlight, wrapping lids, lash line) and ears
// (concha, helix rim, antihelix, tragus, lobe). Explicit low segment counts: these are tiny on screen.
import * as T from 'three';
import { B } from './rig';
import { HEAD, type Sculpt } from './sculpt';
import { discGeometry, gridGeometry, tube, type HeadSurface } from './head-mesh';

export interface EyeLook {
  /** Lid opening above / below the eye centre (fraction of the eye's vertical radius) and canthal tilt. */
  openU: number; openL: number; tilt: number;
  iris: string; white: string; lash: string; lashR: number;
  /** Outer lash flick (female). */
  flick: boolean;
  skin: string;
}

const sstep = (e0: number, e1: number, x: number) => { const c = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return c * c * (3 - 2 * c); };

/** One eye (medium/high): an eyeball half-ellipsoid sunk into the carved socket, iris/pupil/catchlight caps on it,
 *  upper and lower lids wrapping it, and a lash line along the upper lid margin. */
export function buildEye(s: Sculpt, surf: HeadSurface, side: number, L: EyeLook, lod: 1 | 2) {
  const E = surf.S.eye, H = B.head, cx = side * HEAD.eyeX, cy = HEAD.eyeY, cz = surf.eyeZ;
  const P = (u: number, v: number, off: number) => {
    const z = Math.sqrt(Math.max(0, 1 - u * u - v * v));
    return new T.Vector3(cx + u * (E.rx + off), cy + v * (E.ry + off), cz + z * (E.rz + off));
  };
  const uc = .93;
  const f = (ul: number) => Math.max(0, 1 - (ul / uc) ** 2);
  const vU = (u: number) => { const ul = u * side; return L.tilt * ul + L.openU * f(ul) ** .7 * (1 - .15 * ul); };
  const vL = (u: number) => { const ul = u * side; return L.tilt * ul - L.openL * f(ul) ** .85 * (1 + .12 * ul); };
    const hi = lod === 2;
  // Eyeball.
  s.paint(L.white, H, 'skin').add(discGeometry(hi ? 14 : 10, hi ? 5 : 3, (a, r) => {
    const rr = r * .995, an = a * Math.PI * 2;
    return P(rr * Math.cos(an), rr * Math.sin(an), 0);
  }), 0, 0, 0);
  // Iris (slightly domed), pupil, catchlight.
  const iu = 0, iv = -.06, ri = .0088;
  const cap = (r0: number, du: number, dv: number, off: number, dome: number, segs: number, rings: number) => discGeometry(segs, rings, (a, r) => {
    const an = a * Math.PI * 2;
    return P(iu + du + r * r0 / E.rx * Math.cos(an), iv + dv + r * r0 / E.ry * Math.sin(an), off + dome * (1 - r * r));
  });
  s.paint(L.iris, H, 'skin').add(cap(ri, 0, 0, .0003, .0004, hi ? 14 : 10, hi ? 2 : 1), 0, 0, 0);
  s.paint(new T.Color(L.iris).multiplyScalar(.55).getStyle(), H, 'skin').add(discGeometry(hi ? 14 : 10, 1, (a, r) => {
    // Darker limbal ring just inside the iris edge.
    const an = a * Math.PI * 2, rr = .78 + .22 * r;
    return P(iu + rr * ri / E.rx * Math.cos(an), iv + rr * ri / E.ry * Math.sin(an), .00045);
  }), 0, 0, 0);
  s.paint('#120f0f', H, 'skin').add(cap(ri * .42, 0, 0, .00075, .0002, hi ? 10 : 8, 1), 0, 0, 0);
  s.paint('#fff6e6', H, 'skin').add(cap(ri * .2, -.32 * ri / E.rx, .36 * ri / E.ry, .001, 0, 6, 1), 0, 0, 0);
  // Lids: from the margin over the eyeball, then out to 1.3 eye radii where they lie on the (un-carved) face, so they
  // merge into the skin with no visible edge while the carved socket stays hidden underneath.
  const RO = 1.3, nu = hi ? 12 : 9, nt = hi ? 5 : 3;
  const lidPt = (nx: number, ny: number, off: number, keep?: { k: number; n?: T.Vector3 }, t = 0) => {
    const rho = Math.hypot(nx, ny), x = cx + nx * E.rx, y = cy + ny * E.ry;
    const inner = rho < 1 ? P(nx, ny, off) : new T.Vector3(x, y, cz + off), k = Math.max(sstep(.8, RO, rho), sstep(.1, .55, t));
    if (keep) { keep.k = k; if (k > 0) keep.n = surf.normalAt(x, y, .0015, false); }
    return k <= 0 ? inner : new T.Vector3(x, y, inner.z + (surf.faceZ(x, y) + .0004 - inner.z) * k);
  };
  const off = (t: number) => .0007 + .0011 * sstep(0, .25, t);
  for (const up of [1, -1]) {
    const keeps: { k: number; n?: T.Vector3 }[] = [];
    const geo = gridGeometry(nu, nt, (a, t) => {
      const u = 2 * a - 1, mv = up > 0 ? vU(u) : vL(u), ev = up * RO * Math.sqrt(Math.max(0, 1 - u * u)), tt = t ** 1.15, keep = { k: 0 };
      keeps.push(keep);
      return lidPt(u + (RO * u - u) * tt, mv + (ev - mv) * tt, off(t) * (up > 0 ? 1 : .9), keep, t);
    });
    // Where the lid lies on the face, shade it with the face's normal so it doesn't read as a separate flap.
    const nrm = geo.getAttribute('normal'), v = new T.Vector3();
    keeps.forEach((kp, i) => { if (kp.n) { v.fromBufferAttribute(nrm, i).lerp(kp.n, kp.k).normalize(); nrm.setXYZ(i, v.x, v.y, v.z); } });
    s.paint(L.skin, H, 'skin').add(geo, 0, 0, 0);
  }
  // Lash line along the upper margin (thicker toward the outer corner; women get a small outer flick).
  const pts: number[][] = [];
  const nl = hi ? 9 : 7;
  for (let k = 0; k < nl; k++) {
    const ul = -.92 + 1.86 * k / (nl - 1), u = ul * side, p = lidPt(u, vU(u) + .02, .0017);
    pts.push([p.x, p.y, p.z]);
  }
  if (L.flick) { const e = pts[pts.length - 1]; pts.push([e[0] + side * .0045, e[1] + .0028, e[2] - .003]); }
  s.paint(L.lash, H, 'hair').add(tube(pts, L.lashR, hi ? 14 : 9, hi ? 4 : 3), 0, 0, 0);
  if (hi && L.flick) {
    // Fine lower lash line on the outer half.
    const lp: number[][] = [];
    for (let k = 0; k < 5; k++) { const ul = .1 + .8 * k / 4, u = ul * side, p = lidPt(u, vL(u) - .02, .0014); lp.push([p.x, p.y, p.z]); }
    s.paint(L.lash, H, 'hair').add(tube(lp, .0006, 6, 3), 0, 0, 0);
  }
}

/** Low-quality eye: proud almond white, flat iris + pupil discs (readable at distance for very few triangles). */
export function buildEyeLow(s: Sculpt, surf: HeadSurface, side: number, L: EyeLook, F: boolean) {
  const H = B.head, x = side * HEAD.eyeX, y = HEAD.eyeY, z = surf.at(x, y).z + .001;
  s.paint(L.white, H, 'skin').ell(x, y, z, F ? .026 : .027, F ? .0125 : .0115, .008);
  const disc = (r: number, ry: number, segs: number, dz: number) => s.add(new T.CircleGeometry(1, segs), x, y - .0008, z + dz, r, ry, 1);
  s.paint(L.iris, H, 'skin'); disc(.0098, .0104, 8, .0083);
  s.paint('#141010', H, 'skin'); disc(.0045, .0048, 6, .009);
  if (F) s.paint(L.lash, H, 'hair').line([[x - side * .026, y + .004, z + .002], [x, y + .0125, z + .0075], [x + side * .028, y + .006, z + .001], [x + side * .034, y + .009, z - .002]], .0038);
}

export interface EarLook { skin: string; shade: string }

/** Ear on one side: flattened concha/scapha body, C-shaped helix rim, antihelix, tragus and lobe, leaning back
 *  and flaring out at the back. Returns the lobe bottom (for earrings). */
export function buildEar(s: Sculpt, side: number, F: boolean, lod: 0 | 1 | 2, L: EarLook): T.Vector3 {
  const H = B.head, k = F ? .9 : 1, ex = (F ? HEAD.earX.f : HEAD.earX.m) - .004;
  if (lod === 0) {
    s.paint(L.skin, H, 'skin').add(new T.SphereGeometry(1, 6, 4), side * (ex + .004), HEAD.earY, 0, .024, .042 * k, .022);
    return new T.Vector3(side * (ex + .01), HEAD.earY - .04 * k, .004);
  }
  const A = new T.Vector3(side * ex, HEAD.earY + .004, -.008);
  const beta = .32, tau = .22;
  const f0 = new T.Vector3(-side * Math.sin(beta), 0, Math.cos(beta));
  const o = new T.Vector3(side * Math.cos(beta), 0, Math.sin(beta));
  const up = new T.Vector3(0, 1, 0);
  const u = up.clone().multiplyScalar(Math.cos(tau)).addScaledVector(f0, -Math.sin(tau));
  const fw = f0.clone().multiplyScalar(Math.cos(tau)).addScaledVector(up, Math.sin(tau));
  const pt = (fl: number, ul: number, ol: number) => A.clone().addScaledVector(fw, fl * k).addScaledVector(u, ul * k).addScaledVector(o, ol);
  const ell = (fl: number, ul: number, ol: number, rf: number, ru: number, ro: number, w: number, h: number) => {
    const g = new T.SphereGeometry(1, w, h);
    const m = new T.Matrix4().makeBasis(o.clone().multiplyScalar(ro), u.clone().multiplyScalar(ru * k), fw.clone().multiplyScalar(rf * k));
    m.setPosition(pt(fl, ul, ol));
    g.applyMatrix4(m);
    return s.add(g, 0, 0, 0);
  };
  const hi = lod === 2;
  s.paint(L.skin, H, 'skin');
  ell(-.013, .004, .0045, .021, .036, .0075, 8, hi ? 6 : 5);
  // Concha shadow, so the bowl reads as a hollow.
  s.paint(L.shade, H, 'skin'); ell(-.004, -.003, .0085, .0075, .011, .0022, 6, hi ? 4 : 3);
  s.paint(L.skin, H, 'skin');
  const helix = [[.002, .008, .0065], [.006, .025, .0075], [-.002, .036, .0085], [-.016, .039, .009], [-.028, .029, .0095], [-.032, .012, .0095], [-.029, -.008, .009], [-.022, -.023, .0085], [-.014, -.03, .008]];
  s.add(tube(helix.map(([a, b, c]) => pt(a, b, c).toArray()), F ? .0045 : .0052, hi ? 12 : 9, hi ? 4 : 3), 0, 0, 0);
  ell(-.011, -.031, .0075, .0085, .0095, .0045, 6, 4);
  if (hi) {
    s.add(tube([[-.004, .024, .0095], [-.016, .017, .0105], [-.020, .0, .0105], [-.016, -.016, .0095]].map(([a, b, c]) => pt(a, b, c).toArray()), .0024, 6, 3), 0, 0, 0);
    ell(.006, -.005, .004, .0045, .0055, .003, 5, 3);
  }
  return pt(-.010, -.040, .008);
}
