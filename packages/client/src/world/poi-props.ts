// Island points of interest (shared/src/island-pois.ts): ruins, wreckage, camps, lookouts, caves, cliffs, coves, resource
// areas and standing stones, drawn from the SAME part lists the server collides with. All the parts of an island merge into
// ONE vertex-coloured mesh (one draw call), so a dozen sites cost no more than a single prop.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { poisOf, type IslandDef, type PoiPart } from '@ahoy/shared';

export interface PoiView { group: THREE.Group; dispose(): void; triangles: number }

/** The mesh of one part in island-local coordinates (origin = the island centre), coloured per vertex. */
export function partGeometry(p: PoiPart, origin: { x: number; z: number }): THREE.BufferGeometry {
  let g: THREE.BufferGeometry;
  switch (p.shape) {
    case 'box': g = new THREE.BoxGeometry(p.sx, p.sy, p.sz); g.translate(0, p.sy / 2, 0); break;
    case 'cyl': g = new THREE.CylinderGeometry(p.sx / 2, p.sx / 2 * 1.1, p.sy, 8); g.scale(1, 1, p.sz / p.sx); g.translate(0, p.sy / 2, 0); break;
    case 'cone': g = new THREE.ConeGeometry(p.sx / 2, p.sy, 6); g.scale(1, 1, p.sz / p.sx); g.translate(0, p.sy / 2, 0); break;
    default: g = new THREE.IcosahedronGeometry(0.5, 0); g.scale(p.sx, p.sy, p.sz); g.translate(0, p.sy * 0.3, 0); break;
  }
  if (p.tilt) g.rotateX(p.tilt);
  g.rotateY(p.yaw);
  g.translate(p.x - origin.x, p.y, p.z - origin.z);
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  out.deleteAttribute('uv');
  const c = new THREE.Color(p.color), n = out.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

export function buildPoiView(def: IslandDef): PoiView {
  const group = new THREE.Group();
  group.name = `pois:${def.id}`;
  const geos: THREE.BufferGeometry[] = [];
  for (const poi of poisOf(def.id)) for (const part of poi.parts) geos.push(partGeometry(part, def));
  let mesh: THREE.Mesh | null = null, tris = 0;
  if (geos.length) {
    // normals are computed on the merged, non-indexed geometry so flat shading looks right
    const geo = mergeGeometries(geos)!;
    geos.forEach(g => g.dispose());
    geo.computeVertexNormals();
    tris = geo.getAttribute('position').count / 3;
    mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.skipAutoShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return { group, triangles: tris, dispose() { if (mesh) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); } group.removeFromParent(); } };
}
