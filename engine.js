import Module from 'manifold-3d';

let _manifoldPromise = null;
async function getManifold() {
  if (!_manifoldPromise) {
    _manifoldPromise = Module({
      locateFile: () => 'https://cdn.jsdelivr.net/npm/manifold-3d@3.0.0/manifold.wasm'
    }).then((wasm) => {
      wasm.setup();
      return wasm;
    });
  }
  return _manifoldPromise;
}

let _nextId = 1;
export function genId() {
  return 'part_' + (_nextId++);
}

const PALETTE = [
  0x5b9bd5, 0x70ad47, 0xed7d31, 0xa5a5a5, 0xffc000, 0x4472c4, 0xe06c75, 0x56b6c2
];
export function nextColor(idx = 0) {
  return PALETTE[idx % PALETTE.length];
}

export function clonePart(p) {
  return {
    id: p.id,
    name: p.name,
    visible: p.visible,
    color: p.color,
    drawnFromTop: !!p.drawnFromTop,
    mirror: { ...p.mirror },
    seams: Array.isArray(p.seams) ? [...p.seams] : [],
    uv: p.uv ? JSON.parse(JSON.stringify(p.uv)) : null,
    refImage: p.refImage ? { ...p.refImage } : undefined,
    verts: p.verts.map(v => [v[0], v[1], v[2]]),
    faces: p.faces.map(f => [...f]),
    looseEdges: Array.isArray(p.looseEdges) ? p.looseEdges.map(([a, b]) => [a, b]) : []
  };
}

export function weldVertices(verts, faces, eps = 1e-3) {
  const newVerts = [];
  const map = new Map();
  const keyOf = (v) =>
    `${Math.round(v[0] / eps)}_${Math.round(v[1] / eps)}_${Math.round(v[2] / eps)}`;

  const idxMap = new Array(verts.length);
  for (let i = 0; i < verts.length; i++) {
    const k = keyOf(verts[i]);
    if (map.has(k)) {
      idxMap[i] = map.get(k);
    } else {
      const ni = newVerts.length;
      newVerts.push([verts[i][0], verts[i][1], verts[i][2]]);
      map.set(k, ni);
      idxMap[i] = ni;
    }
  }

  const newFaces = [];
  for (const f of faces) {
    const nf = [];
    for (const vi of f) {
      const nvi = idxMap[vi];
      if (nf.length === 0 || nf[nf.length - 1] !== nvi) {
        nf.push(nvi);
      }
    }
    if (nf.length > 1 && nf[0] === nf[nf.length - 1]) nf.pop();
    if (nf.length >= 3) newFaces.push(nf);
  }
  return { verts: newVerts, faces: newFaces, idxMap };
}

export function computeFaceNormal(part, fi) {
  const f = part.faces[fi];
  if (!f || f.length < 3) return [0, 1, 0];
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) {
    const a = part.verts[f[i]];
    const b = part.verts[f[(i + 1) % f.length]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export function computeFaceCenter(part, fi) {
  const f = part.faces[fi];
  if (!f || f.length === 0) return [0, 0, 0];
  let x = 0, y = 0, z = 0;
  for (const vi of f) {
    const v = part.verts[vi];
    x += v[0]; y += v[1]; z += v[2];
  }
  return [x / f.length, y / f.length, z / f.length];
}

// Returns max perpendicular distance (mm) of any vertex from the face's Newell plane.
// Triangles are always planar (0). Quads/n-gons > ~0.25mm are visibly twisted.
export function computeFaceNonPlanarity(part, fi) {
  const f = part.faces[fi];
  if (!f || f.length <= 3) return 0;
  const c = computeFaceCenter(part, fi);
  const n = computeFaceNormal(part, fi);
  let maxDev = 0;
  for (const vi of f) {
    const v = part.verts[vi];
    const d = Math.abs((v[0] - c[0]) * n[0] + (v[1] - c[1]) * n[1] + (v[2] - c[2]) * n[2]);
    if (d > maxDev) maxDev = d;
  }
  return maxDev;
}

export function getBoundingBox(part) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of part.verts) {
    if (v[0] < minX) minX = v[0];
    if (v[1] < minY) minY = v[1];
    if (v[2] < minZ) minZ = v[2];
    if (v[0] > maxX) maxX = v[0];
    if (v[1] > maxY) maxY = v[1];
    if (v[2] > maxZ) maxZ = v[2];
  }
  if (!isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0] };
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
  };
}

// ---------- Primitives ----------

function makePart(name, verts, faces, colorIdx = 0, mirror = { enabled: false, axis: 'z' }) {
  return {
    id: genId(),
    name,
    visible: true,
    color: nextColor(colorIdx),
    mirror,
    verts,
    faces
  };
}

export function createBox(w = 120, h = 60, d = 60, colorIdx = 0) {
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const verts = [
    [-hw, -hh, -hd], [hw, -hh, -hd], [hw, hh, -hd], [-hw, hh, -hd],
    [-hw, -hh,  hd], [hw, -hh,  hd], [hw, hh,  hd], [-hw, hh,  hd]
  ];
  const faces = [
    [0, 3, 2, 1], // -Z
    [4, 5, 6, 7], // +Z
    [0, 1, 5, 4], // -Y
    [2, 3, 7, 6], // +Y
    [0, 4, 7, 3], // -X
    [1, 2, 6, 5]  // +X
  ];
  return makePart('Box', verts, faces, colorIdx);
}

export function createCylinder(radius = 35, length = 120, segs = 12, colorIdx = 1) {
  const verts = [];
  const hl = length / 2;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    verts.push([-hl, Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    verts.push([hl, Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  const faces = [];
  const cap0 = [], cap1 = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    faces.push([i, j, segs + j, segs + i]);
    cap0.push(segs - 1 - i);
    cap1.push(segs + i);
  }
  faces.push(cap0, cap1);
  return makePart('Cylinder', verts, faces, colorIdx);
}

export function createWedge(w = 120, h = 50, d = 60, colorIdx = 2) {
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const verts = [
    [-hw, -hh, -hd], [hw, -hh, -hd], [-hw, hh, -hd],
    [-hw, -hh,  hd], [hw, -hh,  hd], [-hw, hh,  hd]
  ];
  const faces = [
    [0, 2, 1],
    [3, 4, 5],
    [0, 1, 4, 3],
    [0, 3, 5, 2],
    [1, 2, 5, 4]
  ];
  return makePart('Wedge', verts, faces, colorIdx);
}

export function createCone(r1 = 35, r2 = 8, length = 90, segs = 10, colorIdx = 3) {
  const verts = [];
  const hl = length / 2;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    verts.push([-hl, Math.cos(a) * r1, Math.sin(a) * r1]);
  }
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    verts.push([hl, Math.cos(a) * r2, Math.sin(a) * r2]);
  }
  const faces = [];
  const cap0 = [], cap1 = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    faces.push([i, j, segs + j, segs + i]);
    cap0.push(segs - 1 - i);
    cap1.push(segs + i);
  }
  faces.push(cap0, cap1);
  return makePart('Nose Cone', verts, faces, colorIdx);
}

export function createFuselage(colorIdx = 4) {
  // 4-station chamfered octagon fuselage along X
  const stations = [
    { x: -180, w: 18, h: 18, cy: 0, ch: 5 },
    { x: -60,  w: 54, h: 64, cy: 6, ch: 14 },
    { x: 60,   w: 50, h: 56, cy: 4, ch: 12 },
    { x: 200,  w: 14, h: 20, cy: 8, ch: 4 }
  ];
  const verts = [];
  const faces = [];
  const ringPts = (s) => {
    const hw = s.w / 2, hh = s.h / 2, c = s.ch;
    return [
      [s.x, s.cy - hh, -hw + c],
      [s.x, s.cy - hh,  hw - c],
      [s.x, s.cy - hh + c,  hw],
      [s.x, s.cy + hh - c,  hw],
      [s.x, s.cy + hh,  hw - c],
      [s.x, s.cy + hh, -hw + c],
      [s.x, s.cy + hh - c, -hw],
      [s.x, s.cy - hh + c, -hw]
    ];
  };
  for (const s of stations) {
    for (const p of ringPts(s)) verts.push(p);
  }
  const N = 8;
  for (let r = 0; r < stations.length - 1; r++) {
    const o0 = r * N, o1 = (r + 1) * N;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      faces.push([o0 + i, o1 + i, o1 + j, o0 + j]);
    }
  }
  faces.push([0, 1, 2, 3, 4, 5, 6, 7]);
  const last = (stations.length - 1) * N;
  faces.push([last + 7, last + 6, last + 5, last + 4, last + 3, last + 2, last + 1, last]);
  return makePart('Fuselage', verts, faces, colorIdx);
}

export function createWing(colorIdx = 5) {
  // Half-wing on +Z with live Z-mirror enabled!
  const profile = [
    [0.0, 0.0],
    [0.15, 0.07],
    [0.35, 0.09],
    [0.65, 0.06],
    [1.0, 0.0],
    [0.65, -0.02],
    [0.30, -0.03],
    [0.10, -0.02]
  ];
  const rootC = 140, tipC = 90, halfSpan = 220, sweep = 45, dihedral = 12;
  const verts = [];
  for (const [px, py] of profile) {
    verts.push([px * rootC - rootC * 0.3, py * rootC, 0]);
  }
  for (const [px, py] of profile) {
    verts.push([px * tipC - rootC * 0.3 + sweep, py * tipC + dihedral, halfSpan]);
  }
  const N = profile.length;
  const faces = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    faces.push([i, N + i, N + j, j]);
  }
  const rootCap = [], tipCap = [];
  for (let i = 0; i < N; i++) {
    rootCap.push(i);
    tipCap.push(N + (N - 1 - i));
  }
  faces.push(rootCap, tipCap);
  return makePart('Wing', verts, faces, colorIdx, { enabled: true, axis: 'z' });
}

export function createFaceFromPoints(points, name = 'Custom Shape', colorIdx = 6) {
  const verts = points.map(p => [p[0], p[1], p[2]]);
  const faces = points.length >= 2 ? [points.map((_, i) => i)] : [];
  return makePart(name, verts, faces, colorIdx);
}

// ---------- Editing Operations ----------

export function applyTransformToSelection(basePart, mode, selIndices, xf, pivotOverride = null) {
  const part = clonePart(basePart);
  const { tx = 0, ty = 0, tz = 0, sa = 1, sx = 1, sy = 1, sz = 1, ry = 0 } = xf;
  const rad = (ry * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);

  const vertSet = new Set();
  if (mode === 'object') {
    for (let i = 0; i < part.verts.length; i++) vertSet.add(i);
  } else if (mode === 'face') {
    for (const fi of selIndices) {
      const f = part.faces[fi];
      if (f) f.forEach(vi => vertSet.add(vi));
    }
  } else if (mode === 'edge') {
    for (const key of selIndices) {
      const [a, b] = key.split('-').map(Number);
      if (!isNaN(a)) vertSet.add(a);
      if (!isNaN(b)) vertSet.add(b);
    }
  } else if (mode === 'vertex') {
    selIndices.forEach(vi => vertSet.add(vi));
  }

  if (vertSet.size === 0) return part;

  // Pivot = override (e.g. shared centroid of multi-selected objects) or centroid of selected verts
  let cx = 0, cy = 0, cz = 0;
  if (pivotOverride) {
    [cx, cy, cz] = pivotOverride;
  } else {
    for (const vi of vertSet) {
      cx += part.verts[vi][0];
      cy += part.verts[vi][1];
      cz += part.verts[vi][2];
    }
    cx /= vertSet.size; cy /= vertSet.size; cz /= vertSet.size;
  }

  for (const vi of vertSet) {
    let x = (part.verts[vi][0] - cx) * sx * sa;
    let y = (part.verts[vi][1] - cy) * sy * sa;
    let z = (part.verts[vi][2] - cz) * sz * sa;
    const rx = x * cos + z * sin;
    const rz = -x * sin + z * cos;
    part.verts[vi] = [rx + cx + tx, y + cy + ty, rz + cz + tz];
  }
  return part;
}

export function findEdgeLoop(part, startEdgeKey) {
  if (!part || !startEdgeKey) return new Set();
  const [sa, sb] = startEdgeKey.split('-').map(Number);
  if (isNaN(sa) || isNaN(sb)) return new Set();

  const edgeKey = (u, v) => (u < v ? `${u}-${v}` : `${v}-${u}`);

  // Build adjacency: edgeKey -> Set of face indices, and vert -> Set of neighbor verts
  const edgeFaces = new Map();
  const vertNeighbors = new Map();
  const addNeighbor = (u, v) => {
    if (!vertNeighbors.has(u)) vertNeighbors.set(u, new Set());
    vertNeighbors.get(u).add(v);
  };

  part.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const u = f[i], v = f[(i + 1) % f.length];
      const k = edgeKey(u, v);
      if (!edgeFaces.has(k)) edgeFaces.set(k, new Set());
      edgeFaces.get(k).add(fi);
      addNeighbor(u, v);
      addNeighbor(v, u);
    }
  });

  const result = new Set([edgeKey(sa, sb)]);

  // Walk in one direction: from prevV -> currV, find the continuation edge
  const walk = (prevV, currV) => {
    let p = prevV, c = currV;
    for (let step = 0; step < 512; step++) {
      const curKey = edgeKey(p, c);
      const curFaces = edgeFaces.get(curKey) || new Set();
      const neighbors = vertNeighbors.get(c);
      if (!neighbors) break;

      // Candidate next vertices: neighbors of c that are not p and whose edge (c, n) shares NO face with (p, c)
      const candidates = [];
      for (const n of neighbors) {
        if (n === p) continue;
        const nk = edgeKey(c, n);
        const nFaces = edgeFaces.get(nk) || new Set();
        let sharesFace = false;
        for (const fi of curFaces) {
          if (nFaces.has(fi)) { sharesFace = true; break; }
        }
        if (!sharesFace) candidates.push(n);
      }

      if (candidates.length === 0) break;

      // Pick best candidate: if 1 (standard quad grid), use it; otherwise pick most collinear
      let nextV = candidates[0];
      if (candidates.length > 1) {
        const vp = part.verts[p], vc = part.verts[c];
        const dx = vc[0] - vp[0], dy = vc[1] - vp[1], dz = vc[2] - vp[2];
        const len = Math.hypot(dx, dy, dz) || 1;
        let bestDot = -2;
        for (const cand of candidates) {
          const vn = part.verts[cand];
          const nx = vn[0] - vc[0], ny = vn[1] - vc[1], nz = vn[2] - vc[2];
          const nlen = Math.hypot(nx, ny, nz) || 1;
          const dot = (dx * nx + dy * ny + dz * nz) / (len * nlen);
          if (dot > bestDot) { bestDot = dot; nextV = cand; }
        }
      }

      const nextKey = edgeKey(c, nextV);
      if (result.has(nextKey)) break; // closed loop
      result.add(nextKey);
      p = c;
      c = nextV;
    }
  };

  walk(sa, sb);
  walk(sb, sa);
  return result;
}

export function getSelectionVerts(part, mode, selIndices) {
  const vertSet = new Set();
  if (!part) return vertSet;
  if (mode === 'object') {
    for (let i = 0; i < part.verts.length; i++) vertSet.add(i);
  } else if (mode === 'face') {
    for (const fi of selIndices) {
      const f = part.faces[fi];
      if (f) f.forEach(vi => vertSet.add(vi));
    }
  } else if (mode === 'edge') {
    for (const key of selIndices) {
      const [a, b] = key.split('-').map(Number);
      if (!isNaN(a)) vertSet.add(a);
      if (!isNaN(b)) vertSet.add(b);
    }
  } else if (mode === 'vertex') {
    selIndices.forEach(vi => vertSet.add(vi));
  }
  return vertSet;
}

export function getSelectionCenter(part, mode, selIndices) {
  const vertSet = getSelectionVerts(part, mode, selIndices);
  if (vertSet.size === 0) return [0, 0, 0];
  let cx = 0, cy = 0, cz = 0;
  for (const vi of vertSet) {
    cx += part.verts[vi][0];
    cy += part.verts[vi][1];
    cz += part.verts[vi][2];
  }
  return [cx / vertSet.size, cy / vertSet.size, cz / vertSet.size];
}

export function rotateSelection(basePart, mode, selIndices, pivot, axis, angleDeg) {
  const part = clonePart(basePart);
  const vertSet = getSelectionVerts(part, mode, selIndices);
  if (vertSet.size === 0 || Math.abs(angleDeg) < 1e-6) return part;

  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const [px, py, pz] = pivot;

  for (const vi of vertSet) {
    const x = part.verts[vi][0] - px;
    const y = part.verts[vi][1] - py;
    const z = part.verts[vi][2] - pz;
    let rx = x, ry = y, rz = z;
    if (axis === 'x') {
      ry = y * cos - z * sin;
      rz = y * sin + z * cos;
    } else if (axis === 'y') {
      rx = x * cos + z * sin;
      rz = -x * sin + z * cos;
    } else if (axis === 'z') {
      rx = x * cos - y * sin;
      ry = x * sin + y * cos;
    }
    part.verts[vi] = [rx + px, ry + py, rz + pz];
  }
  return part;
}

export function deleteSelection(part, mode, selIndices) {
  const sel = new Set(selIndices);
  if (sel.size === 0) return { removedFaces: 0 };

  const beforeFaces = part.faces.length;

  if (mode === 'face') {
    part.faces = part.faces.filter((_, fi) => !sel.has(fi));
  } else if (mode === 'edge') {
    // Delete any face containing one of the selected edges (handles single edges and edge loops)
    part.faces = part.faces.filter(f => {
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (sel.has(key)) return false;
      }
      return true;
    });
  } else if (mode === 'vertex') {
    // Delete any face referencing a selected vertex
    part.faces = part.faces.filter(f => !f.some(vi => sel.has(vi)));
  }

  // Prune orphan vertices and re-index faces
  const used = new Map();
  const newVerts = [];
  const newFaces = [];
  for (const f of part.faces) {
    const nf = [];
    for (const vi of f) {
      if (!used.has(vi)) {
        used.set(vi, newVerts.length);
        newVerts.push(part.verts[vi]);
      }
      nf.push(used.get(vi));
    }
    if (nf.length >= 3) newFaces.push(nf);
  }
  part.verts = newVerts;
  part.faces = newFaces;
  return { removedFaces: beforeFaces - part.faces.length };
}

export function pushPullFace(part, fi, dist) {
  if (Math.abs(dist) < 1e-4) return part;
  const f = part.faces[fi];
  if (!f) return part;
  const n = computeFaceNormal(part, fi);
  const moved = new Set(f);
  for (const vi of moved) {
    part.verts[vi][0] += n[0] * dist;
    part.verts[vi][1] += n[1] * dist;
    part.verts[vi][2] += n[2] * dist;
  }
  return part;
}

export function extrudeFace(part, fi, dist) {
  if (Math.abs(dist) < 1e-4) return part;
  const f = part.faces[fi];
  if (!f || f.length < 3) return part;
  const n = computeFaceNormal(part, fi);
  const newIndices = [];
  for (const vi of f) {
    const v = part.verts[vi];
    newIndices.push(part.verts.length);
    part.verts.push([v[0] + n[0] * dist, v[1] + n[1] * dist, v[2] + n[2] * dist]);
  }
  // Create side quads
  const len = f.length;
  for (let i = 0; i < len; i++) {
    const j = (i + 1) % len;
    part.faces.push([f[i], f[j], newIndices[j], newIndices[i]]);
  }
  // Replace original face with extruded cap
  part.faces[fi] = newIndices;
  return part;
}

export function insetFace(part, fi, amount) {
  if (amount <= 1e-4) return part;
  const f = part.faces[fi];
  if (!f || f.length < 3) return part;
  const c = computeFaceCenter(part, fi);
  let avgR = 0;
  for (const vi of f) {
    const v = part.verts[vi];
    avgR += Math.hypot(v[0] - c[0], v[1] - c[1], v[2] - c[2]);
  }
  avgR /= f.length;
  if (avgR < 1e-5) return part;

  const scale = Math.max(0.05, 1 - amount / avgR);
  const newIndices = [];
  for (const vi of f) {
    const v = part.verts[vi];
    newIndices.push(part.verts.length);
    part.verts.push([
      c[0] + (v[0] - c[0]) * scale,
      c[1] + (v[1] - c[1]) * scale,
      c[2] + (v[2] - c[2]) * scale
    ]);
  }
  const len = f.length;
  for (let i = 0; i < len; i++) {
    const j = (i + 1) % len;
    part.faces.push([f[i], f[j], newIndices[j], newIndices[i]]);
  }
  part.faces[fi] = newIndices;
  return part;
}

export function stampShapeOnFace(part, fi, opts = {}) {
  const f = part.faces[fi];
  if (!f || f.length < 3) return part;

  const shape = opts.shape || 'rect';
  const width = Math.max(1, opts.width ?? 23);
  const height = Math.max(1, opts.height ?? 12);
  const offsetU = opts.offsetU ?? 0;
  const offsetV = opts.offsetV ?? 0;
  const sides = Math.max(3, Math.round(opts.sides ?? (shape === 'rect' ? 4 : 8)));

  const c = computeFaceCenter(part, fi);
  const n = computeFaceNormal(part, fi);

  // Build orthonormal basis (u, v, n) aligned with the face's first edge
  const v0 = part.verts[f[0]];
  const v1 = part.verts[f[1]];
  let ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
  const dotN = ux * n[0] + uy * n[1] + uz * n[2];
  ux -= dotN * n[0]; uy -= dotN * n[1]; uz -= dotN * n[2];
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const u = [ux / uLen, uy / uLen, uz / uLen];
  const v = [
    n[1] * u[2] - n[2] * u[1],
    n[2] * u[0] - n[0] * u[2],
    n[0] * u[1] - n[1] * u[0]
  ];

  // Generate 2D inner loop points in CCW order around +n
  const pts2d = [];
  if (shape === 'custom' && Array.isArray(opts.points) && opts.points.length >= 3) {
    for (const [nx, ny] of opts.points) {
      pts2d.push([offsetU + nx * width, offsetV + ny * height]);
    }
  } else if (shape === 'rect') {
    const hw = width / 2, hh = height / 2;
    pts2d.push([offsetU - hw, offsetV - hh]);
    pts2d.push([offsetU + hw, offsetV - hh]);
    pts2d.push([offsetU + hw, offsetV + hh]);
    pts2d.push([offsetU - hw, offsetV + hh]);
  } else {
    const rx = width / 2, ry = height / 2;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      pts2d.push([offsetU + Math.cos(a) * rx, offsetV + Math.sin(a) * ry]);
    }
  }

  // Convert 2D points to 3D vertices
  const innerIndices = [];
  for (const [pu, pv] of pts2d) {
    innerIndices.push(part.verts.length);
    part.verts.push([
      c[0] + u[0] * pu + v[0] * pv,
      c[1] + u[1] * pu + v[1] * pv,
      c[2] + u[2] * pu + v[2] * pv
    ]);
  }

  // Ensure inner loop winding matches outer face normal
  const p0 = part.verts[innerIndices[0]];
  const p1 = part.verts[innerIndices[1]];
  const p2 = part.verts[innerIndices[2]];
  const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const cn = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0]
  ];
  if (cn[0] * n[0] + cn[1] * n[1] + cn[2] * n[2] < 0) {
    innerIndices.reverse();
  }

  const outLen = f.length;
  const inLen = innerIndices.length;

  if (outLen === inLen) {
    // Same vertex count (e.g. quad + rect): find best cyclic shift for untwisted quads
    let bestShift = 0;
    let bestDist = Infinity;
    for (let s = 0; s < inLen; s++) {
      let dSum = 0;
      for (let i = 0; i < outLen; i++) {
        const vo = part.verts[f[i]];
        const vi = part.verts[innerIndices[(i + s) % inLen]];
        dSum += Math.hypot(vo[0] - vi[0], vo[1] - vi[1], vo[2] - vi[2]);
      }
      if (dSum < bestDist) {
        bestDist = dSum;
        bestShift = s;
      }
    }
    const shifted = [];
    for (let i = 0; i < inLen; i++) shifted.push(innerIndices[(i + bestShift) % inLen]);
    for (let i = 0; i < outLen; i++) {
      const j = (i + 1) % outLen;
      part.faces.push([f[i], f[j], shifted[j], shifted[i]]);
    }
    part.faces[fi] = shifted;
  } else {
    // Different vertex counts (e.g. quad + hexagon/circle): bridge cleanly by angle around inner center
    const ic = [c[0] + u[0] * offsetU + v[0] * offsetV, c[1] + u[1] * offsetU + v[1] * offsetV, c[2] + u[2] * offsetU + v[2] * offsetV];
    const angleOf = (vi) => {
      const p = part.verts[vi];
      const dx = p[0] - ic[0], dy = p[1] - ic[1], dz = p[2] - ic[2];
      return Math.atan2(dx * v[0] + dy * v[1] + dz * v[2], dx * u[0] + dy * u[1] + dz * u[2]);
    };
    const outAngles = f.map(angleOf);
    // For each inner edge (k -> k+1), map each inner vertex to its closest outer vertex index
    const nearestOuter = innerIndices.map(vi => {
      const a = angleOf(vi);
      let bestI = 0, bestDiff = Infinity;
      for (let i = 0; i < outLen; i++) {
        let diff = Math.abs(outAngles[i] - a);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff < bestDiff) { bestDiff = diff; bestI = i; }
      }
      return bestI;
    });
    for (let k = 0; k < inLen; k++) {
      const kNext = (k + 1) % inLen;
      const oStart = nearestOuter[k];
      const oEnd = nearestOuter[kNext];
      if (oStart === oEnd) {
        part.faces.push([f[oStart], innerIndices[kNext], innerIndices[k]]);
      } else {
        // Walk outer vertices from oStart to oEnd
        let cur = oStart;
        const steps = [];
        let guard = 0;
        while (cur !== oEnd && guard++ < outLen) {
          const nxt = (cur + 1) % outLen;
          steps.push([f[cur], f[nxt]]);
          cur = nxt;
        }
        if (steps.length === 1) {
          part.faces.push([steps[0][0], steps[0][1], innerIndices[kNext], innerIndices[k]]);
        } else {
          for (let s = 0; s < steps.length; s++) {
            if (s === steps.length - 1) {
              part.faces.push([steps[s][0], steps[s][1], innerIndices[kNext], innerIndices[k]]);
            } else {
              part.faces.push([steps[s][0], steps[s][1], innerIndices[k]]);
            }
          }
        }
      }
    }
    part.faces[fi] = innerIndices;
  }

  return part;
}

/**
 * Helper: project point P onto segment AB, returning { t, dist, pos }.
 */
function projectPointToSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-10) {
    return { t: 0, dist: Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]), pos: [a[0], a[1], a[2]] };
  }
  let t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const qx = a[0] + abx * t, qy = a[1] + aby * t, qz = a[2] + abz * t;
  return { t, dist: Math.hypot(p[0] - qx, p[1] - qy, p[2] - qz), pos: [qx, qy, qz] };
}

/**
 * Insert a vertex along edge (u, v) in ALL faces sharing that edge so topology stays watertight (no T-junctions).
 */
function splitEdgeInAllFaces(part, u, v, newVi) {
  for (let fi = 0; fi < part.faces.length; fi++) {
    const f = part.faces[fi];
    const n = f.length;
    for (let i = 0; i < n; i++) {
      const a = f[i], b = f[(i + 1) % n];
      if ((a === u && b === v) || (a === v && b === u)) {
        f.splice(i + 1, 0, newVi);
        break;
      }
    }
  }
}

/**
 * Knife / Split-Face tool:
 * Takes a sequence of clicked 3D points on the part:
 *   knifePoints: Array<{ pos: [x,y,z], faceIdx?: number }>
 * - Snaps points near existing vertices to those vertices.
 * - Snaps points near face edges onto those edges (splitting the edge across all adjacent faces).
 * - Splits faces along boundary-to-boundary chords (including chains with interior midpoints).
 * Returns { cutsMade: number, newFaces: number[] }.
 */
export function knifeCutPart(part, knifePoints, snapEps = 2.5) {
  if (!knifePoints || knifePoints.length < 2) return { cutsMade: 0, newFaces: [] };

  // 1. Resolve each knife point to a vertex index (existing vert, split-edge vert, or new interior vert)
  const resolved = [];
  for (const kp of knifePoints) {
    const p = kp.pos;
    // Check existing vertices first
    let bestVi = -1, bestVD = snapEps;
    for (let vi = 0; vi < part.verts.length; vi++) {
      const v = part.verts[vi];
      const d = Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2]);
      if (d < bestVD) { bestVD = d; bestVi = vi; }
    }
    if (bestVi >= 0) {
      resolved.push({ vi: bestVi, onBoundary: true, faceIdx: kp.faceIdx ?? -1 });
      continue;
    }

    // Check edges of all faces (prefer kp.faceIdx if provided)
    let bestEdge = null, bestED = snapEps, bestPos = null;
    const faceOrder = [];
    if (kp.faceIdx !== undefined && kp.faceIdx >= 0 && kp.faceIdx < part.faces.length) {
      faceOrder.push(kp.faceIdx);
    }
    for (let fi = 0; fi < part.faces.length; fi++) {
      if (fi !== kp.faceIdx) faceOrder.push(fi);
    }
    for (const fi of faceOrder) {
      const f = part.faces[fi];
      for (let i = 0; i < f.length; i++) {
        const u = f[i], v = f[(i + 1) % f.length];
        const proj = projectPointToSegment(p, part.verts[u], part.verts[v]);
        if (proj.t > 0.02 && proj.t < 0.98 && proj.dist < bestED) {
          bestED = proj.dist;
          bestEdge = [u, v];
          bestPos = proj.pos;
        }
      }
      if (bestEdge && fi === kp.faceIdx) break;
    }

    if (bestEdge) {
      const newVi = part.verts.length;
      part.verts.push(bestPos);
      splitEdgeInAllFaces(part, bestEdge[0], bestEdge[1], newVi);
      resolved.push({ vi: newVi, onBoundary: true, faceIdx: kp.faceIdx ?? -1 });
    } else {
      const newVi = part.verts.length;
      part.verts.push([p[0], p[1], p[2]]);
      resolved.push({ vi: newVi, onBoundary: false, faceIdx: kp.faceIdx ?? -1 });
    }
  }

  // Deduplicate consecutive identical vertices
  const chain = [];
  for (const r of resolved) {
    if (chain.length === 0 || chain[chain.length - 1].vi !== r.vi) {
      chain.push(r);
    }
  }
  if (chain.length < 2) return { cutsMade: 0, newFaces: [] };

  let cutsMade = 0;
  const newFaces = [];

  // Helper: split face fi along a path [vStart, ...mids, vEnd] where vStart & vEnd are in face fi
  const splitFaceAlongPath = (fi, pathVerts) => {
    const f = part.faces[fi];
    const iStart = f.indexOf(pathVerts[0]);
    const iEnd = f.indexOf(pathVerts[pathVerts.length - 1]);
    if (iStart < 0 || iEnd < 0 || iStart === iEnd) return false;
    // If direct chord between already-adjacent vertices with no interior midpoints, skip
    const n = f.length;
    if (pathVerts.length === 2 && ((iStart + 1) % n === iEnd || (iEnd + 1) % n === iStart)) {
      return false;
    }

    const mids = pathVerts.slice(1, -1);
    const midsRev = [...mids].reverse();

    // Face A: walk f from iStart -> iEnd, then back along midsRev
    const faceA = [];
    let cur = iStart;
    while (true) {
      faceA.push(f[cur]);
      if (cur === iEnd) break;
      cur = (cur + 1) % n;
    }
    for (const mv of midsRev) faceA.push(mv);

    // Face B: walk f from iEnd -> iStart, then forward along mids
    const faceB = [];
    cur = iEnd;
    while (true) {
      faceB.push(f[cur]);
      if (cur === iStart) break;
      cur = (cur + 1) % n;
    }
    for (const mv of mids) faceB.push(mv);

    if (faceA.length >= 3 && faceB.length >= 3) {
      part.faces[fi] = faceA;
      const newFi = part.faces.length;
      part.faces.push(faceB);
      newFaces.push(fi, newFi);
      cutsMade++;
      return true;
    }
    return false;
  };

  // 2. Walk the chain, grouping runs from one boundary vertex to the next boundary vertex
  let idx = 0;
  while (idx < chain.length - 1) {
    if (!chain[idx].onBoundary) { idx++; continue; }
    let nextB = idx + 1;
    while (nextB < chain.length && !chain[nextB].onBoundary) nextB++;
    if (nextB >= chain.length) break;

    const pathVerts = [];
    for (let k = idx; k <= nextB; k++) pathVerts.push(chain[k].vi);
    const vStart = pathVerts[0];
    const vEnd = pathVerts[pathVerts.length - 1];

    // Find a face containing both vStart and vEnd
    let targetFi = -1;
    for (let fi = 0; fi < part.faces.length; fi++) {
      const f = part.faces[fi];
      if (f.includes(vStart) && f.includes(vEnd)) {
        targetFi = fi;
        break;
      }
    }
    if (targetFi >= 0) {
      splitFaceAlongPath(targetFi, pathVerts);
    }
    idx = nextB;
  }

  return { cutsMade, newFaces };
}

export function findEdgeRing(part, startEdgeKey) {
  if (!part || !startEdgeKey) return null;
  const [sa, sb] = startEdgeKey.split('-').map(Number);
  if (isNaN(sa) || isNaN(sb)) return null;

  const eKey = (u, v) => (u < v ? `${u}-${v}` : `${v}-${u}`);
  const edgeFaces = new Map();
  part.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const u = f[i], v = f[(i + 1) % f.length];
      const k = eKey(u, v);
      if (!edgeFaces.has(k)) edgeFaces.set(k, []);
      edgeFaces.get(k).push(fi);
    }
  });

  const startKey = eKey(sa, sb);
  const startFaces = edgeFaces.get(startKey);
  if (!startFaces || !startFaces.length) return null;

  const getOppositeEdgeInQuad = (fi, u, v) => {
    const f = part.faces[fi];
    if (!f || f.length !== 4) return null;
    for (let i = 0; i < 4; i++) {
      const a = f[i], b = f[(i + 1) % 4];
      if (a === u && b === v) {
        // Opposite edge oriented same way: u-side -> v-side
        return { u: f[(i + 3) % 4], v: f[(i + 2) % 4] };
      }
      if (a === v && b === u) {
        return { u: f[(i + 2) % 4], v: f[(i + 3) % 4] };
      }
    }
    return null;
  };

  const ringEdges = new Map(); // key -> { u, v, key }
  const ringFaces = new Set();
  const orderedFaces = [];
  ringEdges.set(startKey, { u: sa, v: sb, key: startKey });

  let closed = false;

  const walkFrom = (seedU, seedV, firstFace) => {
    let curU = seedU, curV = seedV;
    let curFace = firstFace;
    for (let step = 0; step < 512; step++) {
      if (curFace === null || curFace === undefined) break;
      if (ringFaces.has(curFace)) break;
      const opp = getOppositeEdgeInQuad(curFace, curU, curV);
      if (!opp) break;
      ringFaces.add(curFace);
      orderedFaces.push(curFace);
      const oppKey = eKey(opp.u, opp.v);
      if (oppKey === startKey) {
        closed = true;
        break;
      }
      if (ringEdges.has(oppKey)) break;
      ringEdges.set(oppKey, { u: opp.u, v: opp.v, key: oppKey });

      const adj = edgeFaces.get(oppKey) || [];
      const nextFace = adj.find(fi => fi !== curFace && !ringFaces.has(fi) && part.faces[fi].length === 4);
      curU = opp.u;
      curV = opp.v;
      curFace = nextFace !== undefined ? nextFace : null;
    }
  };

  const quadStarts = startFaces.filter(fi => part.faces[fi].length === 4);
  if (quadStarts.length === 0) return null;
  walkFrom(sa, sb, quadStarts[0]);
  if (!closed && quadStarts.length > 1) {
    walkFrom(sa, sb, quadStarts[1]);
  }

  return {
    edges: Array.from(ringEdges.values()),
    faces: orderedFaces,
    closed
  };
}

function findBestRingForAxis(part, axis = 'x', fraction = 0.5) {
  const axIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const bb = getBoundingBox(part);
  const span = bb.max[axIdx] - bb.min[axIdx];
  if (span < 1e-6) return null;
  const planeVal = bb.min[axIdx] + span * fraction;
  const eKey = (u, v) => (u < v ? `${u}-${v}` : `${v}-${u}`);

  const seen = new Set();
  let bestEdge = null;
  let bestScore = -Infinity;

  for (let fi = 0; fi < part.faces.length; fi++) {
    const f = part.faces[fi];
    if (f.length !== 4) continue;
    for (let i = 0; i < 4; i++) {
      let u = f[i], v = f[(i + 1) % 4];
      const k = eKey(u, v);
      if (seen.has(k)) continue;
      seen.add(k);

      const vu = part.verts[u], vv = part.verts[v];
      const du = vv[0] - vu[0], dv = vv[1] - vu[1], dw = vv[2] - vu[2];
      const len = Math.hypot(du, dv, dw);
      if (len < 1e-5) continue;

      const axisAlign = Math.abs(vv[axIdx] - vu[axIdx]) / len;
      if (axisAlign < 0.25) continue; // edge is nearly perpendicular to axis

      const minA = Math.min(vu[axIdx], vv[axIdx]);
      const maxA = Math.max(vu[axIdx], vv[axIdx]);
      const straddles = (minA <= planeVal && maxA >= planeVal);
      const midA = 0.5 * (minA + maxA);
      const dist = Math.abs(midA - planeVal) / span;

      const score = (straddles ? 10 : 0) + axisAlign * 2 - dist * 4;
      if (score > bestScore) {
        bestScore = score;
        // Orient u -> v along positive axis direction
        if (vv[axIdx] < vu[axIdx]) { const tmp = u; u = v; v = tmp; }
        bestEdge = { u, v, key: k, minA, maxA };
      }
    }
  }

  if (!bestEdge) return null;
  const ring = findEdgeRing(part, bestEdge.key);
  if (!ring || ring.faces.length === 0) return null;

  // Compute local t along the chosen edge so the cut lands at planeVal
  const vu = part.verts[bestEdge.u], vv = part.verts[bestEdge.v];
  let t = 0.5;
  const denom = vv[axIdx] - vu[axIdx];
  if (Math.abs(denom) > 1e-5) {
    t = Math.max(0.05, Math.min(0.95, (planeVal - vu[axIdx]) / denom));
  }
  // Ensure ring edge orientation matches bestEdge.u -> bestEdge.v
  const first = ring.edges[0];
  if (first && first.u !== bestEdge.u) {
    t = 1 - t;
  }
  return { ring, t };
}

export function previewLoopCut(part, axis = 'x', fraction = 0.5, selectedEdgeKey = null) {
  let ring = null;
  let t = Math.max(0.05, Math.min(0.95, fraction));

  if (selectedEdgeKey) {
    ring = findEdgeRing(part, selectedEdgeKey);
  } else {
    const found = findBestRingForAxis(part, axis, fraction);
    if (found) {
      ring = found.ring;
      t = found.t;
    }
  }
  if (!ring || ring.faces.length === 0) return null;

  const edgePoint = new Map();
  for (const e of ring.edges) {
    const vu = part.verts[e.u], vv = part.verts[e.v];
    edgePoint.set(e.key, [
      vu[0] + (vv[0] - vu[0]) * t,
      vu[1] + (vv[1] - vu[1]) * t,
      vu[2] + (vv[2] - vu[2]) * t
    ]);
  }

  const eKey = (u, v) => (u < v ? `${u}-${v}` : `${v}-${u}`);
  const segments = [];
  for (const fi of ring.faces) {
    const f = part.faces[fi];
    if (!f || f.length !== 4) continue;
    const pts = [];
    for (let i = 0; i < 4; i++) {
      const k = eKey(f[i], f[(i + 1) % 4]);
      if (edgePoint.has(k)) pts.push(edgePoint.get(k));
    }
    if (pts.length === 2) {
      segments.push([pts[0], pts[1]]);
    }
  }
  return { segments, ring, t };
}

export function loopCutPart(part, axis = 'x', fraction = 0.5, selectedEdgeKey = null) {
  // Prefer topological quad-ring loop cut (Blender-style: preserves all-quad topology, no triangles)
  let ring = null;
  let t = Math.max(0.05, Math.min(0.95, fraction));

  if (selectedEdgeKey) {
    ring = findEdgeRing(part, selectedEdgeKey);
  } else {
    const found = findBestRingForAxis(part, axis, fraction);
    if (found) {
      ring = found.ring;
      t = found.t;
    }
  }

  if (ring && ring.faces.length > 0) {
    const eKey = (u, v) => (u < v ? `${u}-${v}` : `${v}-${u}`);
    const newVerts = part.verts.map(v => [...v]);
    const edgeMidIdx = new Map();

    for (const e of ring.edges) {
      const vu = newVerts[e.u], vv = newVerts[e.v];
      const nv = [
        vu[0] + (vv[0] - vu[0]) * t,
        vu[1] + (vv[1] - vu[1]) * t,
        vu[2] + (vv[2] - vu[2]) * t
      ];
      const idx = newVerts.length;
      newVerts.push(nv);
      edgeMidIdx.set(e.key, idx);
    }

    const ringFaceSet = new Set(ring.faces);
    const newFaces = [];

    for (let fi = 0; fi < part.faces.length; fi++) {
      const f = part.faces[fi];
      if (!ringFaceSet.has(fi) || f.length !== 4) {
        newFaces.push([...f]);
        continue;
      }
      // Find the two opposite edges in this quad that belong to the ring
      let splitI = -1;
      for (let i = 0; i < 4; i++) {
        const k1 = eKey(f[i], f[(i + 1) % 4]);
        const k2 = eKey(f[(i + 2) % 4], f[(i + 3) % 4]);
        if (edgeMidIdx.has(k1) && edgeMidIdx.has(k2)) {
          splitI = i;
          break;
        }
      }
      if (splitI === -1) {
        newFaces.push([...f]);
        continue;
      }

      const v0 = f[splitI];
      const v1 = f[(splitI + 1) % 4];
      const v2 = f[(splitI + 2) % 4];
      const v3 = f[(splitI + 3) % 4];
      const m01 = edgeMidIdx.get(eKey(v0, v1));
      const m23 = edgeMidIdx.get(eKey(v2, v3));

      // Split quad into 2 clean quads preserving original winding order
      newFaces.push([v0, m01, m23, v3]);
      newFaces.push([m01, v1, v2, m23]);
    }

    const welded = weldVertices(newVerts, newFaces, 1e-3);
    part.verts = welded.verts;
    part.faces = welded.faces;
    return part;
  }

  // Fallback for non-quad (triangle-only) meshes: axis-aligned plane slice
  const axIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const bb = getBoundingBox(part);
  const planeVal = bb.min[axIdx] + (bb.max[axIdx] - bb.min[axIdx]) * fraction;
  const eps = 1e-4;

  const newVerts = part.verts.map(v => [...v]);
  const newFaces = [];
  const edgeCache = new Map();

  const getSplitVert = (i1, i2) => {
    const key = i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
    if (edgeCache.has(key)) return edgeCache.get(key);
    const v1 = newVerts[i1], v2 = newVerts[i2];
    const t = (planeVal - v1[axIdx]) / (v2[axIdx] - v1[axIdx]);
    const nv = [
      v1[0] + (v2[0] - v1[0]) * t,
      v1[1] + (v2[1] - v1[1]) * t,
      v1[2] + (v2[2] - v1[2]) * t
    ];
    nv[axIdx] = planeVal;
    const idx = newVerts.length;
    newVerts.push(nv);
    edgeCache.set(key, idx);
    return idx;
  };

  for (const f of part.faces) {
    const sides = f.map(vi => {
      const d = newVerts[vi][axIdx] - planeVal;
      return d > eps ? 1 : d < -eps ? -1 : 0;
    });
    const hasPos = sides.includes(1);
    const hasNeg = sides.includes(-1);
    if (!hasPos || !hasNeg) {
      newFaces.push([...f]);
      continue;
    }

    const posPoly = [];
    const negPoly = [];
    for (let i = 0; i < f.length; i++) {
      const j = (i + 1) % f.length;
      const vi = f[i], vj = f[j];
      const si = sides[i], sj = sides[j];

      if (si >= 0) posPoly.push(vi);
      if (si <= 0) negPoly.push(vi);

      if ((si === 1 && sj === -1) || (si === -1 && sj === 1)) {
        const sv = getSplitVert(vi, vj);
        posPoly.push(sv);
        negPoly.push(sv);
      }
    }
    if (posPoly.length >= 3) newFaces.push(posPoly);
    if (negPoly.length >= 3) newFaces.push(negPoly);
  }

  const welded = weldVertices(newVerts, newFaces, 1e-3);
  part.verts = welded.verts;
  part.faces = welded.faces;
  return part;
}

export function evaluateMirroredPart(part) {
  if (!part.mirror || !part.mirror.enabled) return part;
  const axIdx = part.mirror.axis === 'x' ? 0 : part.mirror.axis === 'y' ? 1 : 2;
  const plane = typeof part.mirror.plane === 'number' ? part.mirror.plane : 0;
  const verts = part.verts.map(v => [...v]);
  const faces = part.faces.map(f => [...f]);
  const offset = verts.length;

  for (const v of part.verts) {
    const mv = [v[0], v[1], v[2]];
    mv[axIdx] = 2 * plane - mv[axIdx];
    verts.push(mv);
  }
  for (const f of part.faces) {
    // Reverse winding for mirrored half
    const mf = [...f].reverse().map(vi => vi + offset);
    faces.push(mf);
  }
  const welded = weldVertices(verts, faces, 0.5);
  return {
    ...part,
    verts: welded.verts,
    faces: welded.faces
  };
}

export function buildMirroredGhostPart(part) {
  if (!part.mirror || !part.mirror.enabled) return null;
  const axIdx = part.mirror.axis === 'x' ? 0 : part.mirror.axis === 'y' ? 1 : 2;
  const plane = typeof part.mirror.plane === 'number' ? part.mirror.plane : 0;
  const verts = part.verts.map(v => {
    const mv = [v[0], v[1], v[2]];
    mv[axIdx] = 2 * plane - mv[axIdx];
    return mv;
  });
  const faces = part.faces.map(f => [...f].reverse());
  return { ...part, verts, faces };
}

export function slicePartForMirror(part, axis = 'z', planeMode = 'center') {
  const axIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const bb = getBoundingBox(part);
  const mid = (bb.min[axIdx] + bb.max[axIdx]) / 2;
  const planeVal = planeMode === 'world' ? 0 : mid;
  const keepSide = (planeMode === 'world' && mid < planeVal - 1e-3) ? -1 : 1;
  const eps = 1e-3;

  // First slice all faces straddling planeVal (same logic as loopCutPart)
  const newVerts = part.verts.map(v => [...v]);
  const splitFaces = [];
  const edgeCache = new Map();

  const getSplitVert = (i1, i2) => {
    const key = i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
    if (edgeCache.has(key)) return edgeCache.get(key);
    const v1 = newVerts[i1], v2 = newVerts[i2];
    const t = (planeVal - v1[axIdx]) / (v2[axIdx] - v1[axIdx]);
    const nv = [
      v1[0] + (v2[0] - v1[0]) * t,
      v1[1] + (v2[1] - v1[1]) * t,
      v1[2] + (v2[2] - v1[2]) * t
    ];
    nv[axIdx] = planeVal;
    const idx = newVerts.length;
    newVerts.push(nv);
    edgeCache.set(key, idx);
    return idx;
  };

  for (const f of part.faces) {
    const sides = f.map(vi => {
      const d = (newVerts[vi][axIdx] - planeVal) * keepSide;
      return d > eps ? 1 : d < -eps ? -1 : 0;
    });
    const hasKeep = sides.includes(1);
    const hasDrop = sides.includes(-1);

    if (hasKeep && hasDrop) {
      const keepPoly = [];
      for (let i = 0; i < f.length; i++) {
        const j = (i + 1) % f.length;
        const vi = f[i], vj = f[j];
        const si = sides[i], sj = sides[j];
        if (si >= 0) keepPoly.push(vi);
        if ((si === 1 && sj === -1) || (si === -1 && sj === 1)) {
          keepPoly.push(getSplitVert(vi, vj));
        }
      }
      if (keepPoly.length >= 3) splitFaces.push(keepPoly);
    } else if (hasKeep && !hasDrop) {
      splitFaces.push([...f]);
    }
  }

  // Prune orphan vertices and snap near-plane vertices to exact planeVal
  const used = new Map();
  const finalVerts = [];
  const finalFaces = [];
  for (const f of splitFaces) {
    const nf = [];
    for (const vi of f) {
      if (!used.has(vi)) {
        const v = [...newVerts[vi]];
        if (Math.abs(v[axIdx] - planeVal) <= eps) v[axIdx] = planeVal;
        used.set(vi, finalVerts.length);
        finalVerts.push(v);
      }
      nf.push(used.get(vi));
    }
    if (nf.length >= 3) finalFaces.push(nf);
  }

  const welded = weldVertices(finalVerts, finalFaces, 1e-3);
  part.verts = welded.verts;
  part.faces = welded.faces;
  part.mirror = { enabled: true, axis, plane: planeVal, side: keepSide, planeMode };
  return part;
}

export function duplicateAndMirrorPart(part, axis = 'z', planeMode = 'world') {
  const axIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const bb = getBoundingBox(part);
  const planeVal = planeMode === 'world' ? 0 : (bb.min[axIdx] + bb.max[axIdx]) / 2;
  const copy = clonePart(part);
  copy.id = genId();
  copy.name = `${part.name} (Mirror ${axis.toUpperCase()})`;
  copy.mirror = { enabled: false, axis };
  copy.verts = copy.verts.map(v => {
    const mv = [v[0], v[1], v[2]];
    mv[axIdx] = 2 * planeVal - mv[axIdx];
    return mv;
  });
  copy.faces = copy.faces.map(f => [...f].reverse());
  return copy;
}

export function splitPartOnMirrorPlane(part, axis = 'z', planeMode = 'world') {
  if (!part || !part.verts || !part.faces || part.faces.length === 0) return null;

  // Case 1: Active Mirror Mode — convert solid half + ghost half into 2 separate objects
  if (part.mirror && part.mirror.enabled) {
    const ax = part.mirror.axis || axis;
    const axIdx = ax === 'x' ? 0 : ax === 'y' ? 1 : 2;
    const plane = typeof part.mirror.plane === 'number' ? part.mirror.plane : 0;
    const baseName = part.name.replace(/\s*\((L|R|F|B|T|\+|\-)\)\s*$/i, '').trim() || part.name;
    const labels = ax === 'z' ? ['R', 'L'] : ax === 'x' ? ['F', 'B'] : ['T', 'B'];
    const keepSide = part.mirror.side === -1 ? -1 : 1;

    const other = clonePart(part);
    other.id = genId();
    other.mirror = { enabled: false, axis: ax };
    other.verts = other.verts.map(v => {
      const mv = [v[0], v[1], v[2]];
      mv[axIdx] = 2 * plane - mv[axIdx];
      return mv;
    });
    other.faces = other.faces.map(f => [...f].reverse());

    part.mirror = { enabled: false, axis: ax };
    part.name = `${baseName} (${keepSide > 0 ? labels[0] : labels[1]})`;
    other.name = `${baseName} (${keepSide > 0 ? labels[1] : labels[0]})`;
    return other;
  }

  // Case 2: Normal object — slice along the mirror plane into 2 separate objects
  const axIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const bb = getBoundingBox(part);
  const mid = (bb.min[axIdx] + bb.max[axIdx]) / 2;
  const planeVal = planeMode === 'world' ? 0 : mid;
  const eps = 1e-3;

  const newVerts = part.verts.map(v => [...v]);
  const posFaces = [];
  const negFaces = [];
  const edgeCache = new Map();

  const getSplitVert = (i1, i2) => {
    const key = i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
    if (edgeCache.has(key)) return edgeCache.get(key);
    const v1 = newVerts[i1], v2 = newVerts[i2];
    const t = (planeVal - v1[axIdx]) / (v2[axIdx] - v1[axIdx]);
    const nv = [
      v1[0] + (v2[0] - v1[0]) * t,
      v1[1] + (v2[1] - v1[1]) * t,
      v1[2] + (v2[2] - v1[2]) * t
    ];
    nv[axIdx] = planeVal;
    const idx = newVerts.length;
    newVerts.push(nv);
    edgeCache.set(key, idx);
    return idx;
  };

  for (const f of part.faces) {
    const sides = f.map(vi => {
      const d = newVerts[vi][axIdx] - planeVal;
      return d > eps ? 1 : d < -eps ? -1 : 0;
    });
    const hasPos = sides.includes(1);
    const hasNeg = sides.includes(-1);

    if (hasPos && hasNeg) {
      const pPoly = [];
      const nPoly = [];
      for (let i = 0; i < f.length; i++) {
        const j = (i + 1) % f.length;
        const vi = f[i], vj = f[j];
        const si = sides[i], sj = sides[j];
        if (si >= 0) pPoly.push(vi);
        if (si <= 0) nPoly.push(vi);
        if ((si === 1 && sj === -1) || (si === -1 && sj === 1)) {
          const sv = getSplitVert(vi, vj);
          pPoly.push(sv);
          nPoly.push(sv);
        }
      }
      if (pPoly.length >= 3) posFaces.push(pPoly);
      if (nPoly.length >= 3) negFaces.push(nPoly);
    } else if (hasPos) {
      posFaces.push([...f]);
    } else if (hasNeg) {
      negFaces.push([...f]);
    }
  }

  if (posFaces.length === 0 || negFaces.length === 0) return null;

  const compact = (faceList) => {
    const used = new Map();
    const fv = [];
    const ff = [];
    for (const f of faceList) {
      const nf = [];
      for (const vi of f) {
        if (!used.has(vi)) {
          const v = [...newVerts[vi]];
          if (Math.abs(v[axIdx] - planeVal) <= eps) v[axIdx] = planeVal;
          used.set(vi, fv.length);
          fv.push(v);
        }
        nf.push(used.get(vi));
      }
      if (nf.length >= 3) ff.push(nf);
    }
    return weldVertices(fv, ff, 1e-3);
  };

  const posMesh = compact(posFaces);
  const negMesh = compact(negFaces);

  const baseName = part.name.replace(/\s*\((L|R|F|B|T|\+|\-)\)\s*$/i, '').trim() || part.name;
  const labels = axis === 'z' ? ['R', 'L'] : axis === 'x' ? ['F', 'B'] : ['T', 'B'];

  const other = clonePart(part);
  other.id = genId();
  other.name = `${baseName} (${labels[1]})`;
  other.verts = negMesh.verts;
  other.faces = negMesh.faces;
  other.mirror = { enabled: false, axis };

  part.name = `${baseName} (${labels[0]})`;
  part.verts = posMesh.verts;
  part.faces = posMesh.faces;
  part.mirror = { enabled: false, axis };
  return other;
}

export function clampPartToMirrorSide(part) {
  if (!part || !part.mirror || !part.mirror.enabled) return part;
  const axIdx = part.mirror.axis === 'x' ? 0 : part.mirror.axis === 'y' ? 1 : 2;
  const plane = typeof part.mirror.plane === 'number' ? part.mirror.plane : 0;
  const keepSide = part.mirror.side === -1 ? -1 : 1;
  for (const v of part.verts) {
    if ((v[axIdx] - plane) * keepSide < 0) v[axIdx] = plane;
  }
  return part;
}

export function alignToMirrorPlane(part, mode, selIndices) {
  if (!part || !part.mirror || !part.mirror.enabled) return 0;
  const axIdx = part.mirror.axis === 'x' ? 0 : part.mirror.axis === 'y' ? 1 : 2;
  const plane = typeof part.mirror.plane === 'number' ? part.mirror.plane : 0;

  let targetVerts;
  if (mode !== 'object' && selIndices && selIndices.size > 0) {
    targetVerts = getSelectionVerts(part, mode, selIndices);
  } else {
    // In Object mode (or no sub-selection), find open boundary edges (shared by only 1 face)
    const edgeCount = new Map();
    for (const f of part.faces) {
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const k = a < b ? `${a}-${b}` : `${b}-${a}`;
        edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
      }
    }
    targetVerts = new Set();
    for (const [k, cnt] of edgeCount.entries()) {
      if (cnt === 1) {
        const [a, b] = k.split('-').map(Number);
        targetVerts.add(a);
        targetVerts.add(b);
      }
    }
  }

  let count = 0;
  for (const vi of targetVerts) {
    if (part.verts[vi]) {
      part.verts[vi][axIdx] = plane;
      count++;
    }
  }
  return count;
}

export function combineParts(parts, name = 'Combined Group') {
  const verts = [];
  const faces = [];
  for (const p of parts) {
    const ev = evaluateMirroredPart(p);
    const offset = verts.length;
    for (const v of ev.verts) verts.push([...v]);
    for (const f of ev.faces) faces.push(f.map(vi => vi + offset));
  }
  const welded = weldVertices(verts, faces, 1e-3);
  return makePart(name, welded.verts, welded.faces, 0);
}

export function splitSelectionToPart(part, mode, selIndices, name, colorIdx = 0) {
  const sel = new Set(selIndices);
  if (sel.size === 0) return { newPart: null, movedFaces: 0, reason: 'empty' };

  const matchedMask = part.faces.map((f, fi) => {
    if (mode === 'face') return sel.has(fi);
    if (mode === 'edge') {
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (sel.has(key)) return true;
      }
      return false;
    }
    if (mode === 'vertex') {
      return f.some(vi => sel.has(vi));
    }
    return false;
  });

  const splitRawFaces = [];
  const keepRawFaces = [];
  for (let fi = 0; fi < part.faces.length; fi++) {
    if (matchedMask[fi]) splitRawFaces.push(part.faces[fi]);
    else keepRawFaces.push(part.faces[fi]);
  }

  if (splitRawFaces.length === 0) return { newPart: null, movedFaces: 0, reason: 'empty' };
  if (keepRawFaces.length === 0) return { newPart: null, movedFaces: 0, reason: 'all' };

  const compact = (rawFaces) => {
    const used = new Map();
    const verts = [];
    const faces = [];
    for (const f of rawFaces) {
      const nf = [];
      for (const vi of f) {
        if (!used.has(vi)) {
          used.set(vi, verts.length);
          verts.push([...part.verts[vi]]);
        }
        nf.push(used.get(vi));
      }
      if (nf.length >= 3) faces.push(nf);
    }
    return { verts, faces };
  };

  const splitGeo = compact(splitRawFaces);
  const keepGeo = compact(keepRawFaces);

  part.verts = keepGeo.verts;
  part.faces = keepGeo.faces;
  part.seams = [];
  part.uv = null;

  const newPart = makePart(name || `${part.name} Split`, splitGeo.verts, splitGeo.faces, colorIdx);
  return { newPart, movedFaces: splitGeo.faces.length };
}

// ---------- Manifold-3D CSG Booleans ----------

function triangulateFaceIndices(verts, f) {
  if (f.length < 3) return [];
  if (f.length === 3) return [[f[0], f[1], f[2]]];
  if (f.length === 4) {
    return [
      [f[0], f[1], f[2]],
      [f[0], f[2], f[3]]
    ];
  }
  // Project n-gon onto its Newell normal plane and ear-clip
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) {
    const a = verts[f[i]];
    const b = verts[f[(i + 1) % f.length]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-9) return [];
  nx /= nLen; ny /= nLen; nz /= nLen;

  // Orthonormal basis (u, v) on face plane
  const up = Math.abs(ny) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let ux = up[1] * nz - up[2] * ny;
  let uy = up[2] * nx - up[0] * nz;
  let uz = up[0] * ny - up[1] * nx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  const pts2 = f.map(vi => {
    const p = verts[vi];
    return [p[0] * ux + p[1] * uy + p[2] * uz, p[0] * vx + p[1] * vy + p[2] * vz];
  });

  // Ensure 2D CCW winding
  let area2 = 0;
  for (let i = 0; i < pts2.length; i++) {
    const a = pts2[i], b = pts2[(i + 1) % pts2.length];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area2 >= 0 ? 1 : -1;

  const cross2 = (a, b, c) => ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * sign;
  const inTri = (p, a, b, c) => cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9;

  const idxs = f.map((_, i) => i);
  const tris = [];
  let guard = 0;
  while (idxs.length > 3 && guard++ < f.length * f.length) {
    let clipped = false;
    for (let i = 0; i < idxs.length; i++) {
      const i0 = idxs[(i - 1 + idxs.length) % idxs.length];
      const i1 = idxs[i];
      const i2 = idxs[(i + 1) % idxs.length];
      if (cross2(pts2[i0], pts2[i1], pts2[i2]) <= 1e-9) continue;
      let contains = false;
      for (let j = 0; j < idxs.length; j++) {
        const ij = idxs[j];
        if (ij === i0 || ij === i1 || ij === i2) continue;
        if (inTri(pts2[ij], pts2[i0], pts2[i1], pts2[i2])) {
          contains = true;
          break;
        }
      }
      if (!contains) {
        tris.push([f[i0], f[i1], f[i2]]);
        idxs.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idxs.length === 3) {
    tris.push([f[idxs[0]], f[idxs[1]], f[idxs[2]]]);
  } else if (idxs.length > 3) {
    // Fallback fan if degenerate
    for (let i = 1; i < idxs.length - 1; i++) {
      tris.push([f[idxs[0]], f[idxs[i]], f[idxs[i + 1]]]);
    }
  }
  return tris;
}

function partToManifold(part, wasm) {
  const ev = evaluateMirroredPart(part);
  const welded = weldVertices(ev.verts, ev.faces, 1e-4);
  const verts = welded.verts;
  const tris = [];
  for (const f of welded.faces) {
    for (const t of triangulateFaceIndices(verts, f)) {
      if (t[0] !== t[1] && t[1] !== t[2] && t[2] !== t[0]) {
        tris.push(t);
      }
    }
  }
  if (tris.length === 0) {
    throw new Error(`Part "${part.name}" has no valid triangles.`);
  }

  // Ensure outward (positive signed volume) winding
  let vol6 = 0;
  for (const [i0, i1, i2] of tris) {
    const a = verts[i0], b = verts[i1], c = verts[i2];
    vol6 += a[0] * (b[1] * c[2] - b[2] * c[1])
          + a[1] * (b[2] * c[0] - b[0] * c[2])
          + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  if (vol6 < 0) {
    for (const t of tris) {
      const tmp = t[1]; t[1] = t[2]; t[2] = tmp;
    }
  }

  const vertProperties = new Float32Array(verts.length * 3);
  for (let i = 0; i < verts.length; i++) {
    vertProperties[i * 3]     = verts[i][0];
    vertProperties[i * 3 + 1] = verts[i][1];
    vertProperties[i * 3 + 2] = verts[i][2];
  }
  const triVerts = new Uint32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    triVerts[i * 3]     = tris[i][0];
    triVerts[i * 3 + 1] = tris[i][1];
    triVerts[i * 3 + 2] = tris[i][2];
  }

  const mesh = new wasm.Mesh({ numProp: 3, vertProperties, triVerts });
  mesh.merge();
  return new wasm.Manifold(mesh);
}

function manifoldToPart(manifold, basePart, name) {
  const mesh = manifold.getMesh();
  const numProp = mesh.numProp || 3;
  const numVerts = mesh.vertProperties.length / numProp;
  const verts = new Array(numVerts);
  for (let i = 0; i < numVerts; i++) {
    verts[i] = [
      mesh.vertProperties[i * numProp],
      mesh.vertProperties[i * numProp + 1],
      mesh.vertProperties[i * numProp + 2]
    ];
  }
  const faces = [];
  for (let i = 0; i < mesh.triVerts.length; i += 3) {
    faces.push([mesh.triVerts[i], mesh.triVerts[i + 1], mesh.triVerts[i + 2]]);
  }
  return {
    ...clonePart(basePart),
    id: genId(),
    name,
    mirror: { enabled: false, axis: basePart.mirror.axis },
    verts,
    faces
  };
}

export async function booleanOp(partA, partB, op = 'subtract') {
  const wasm = await getManifold();
  let mA = null, mB = null, mRes = null;
  try {
    mA = partToManifold(partA, wasm);
    mB = partToManifold(partB, wasm);
    if (op === 'union') mRes = mA.add(mB);
    else if (op === 'intersect') mRes = mA.intersect(mB);
    else mRes = mA.subtract(mB);
    return manifoldToPart(mRes, partA, `${partA.name} (${op})`);
  } finally {
    if (mRes) mRes.delete();
    if (mB) mB.delete();
    if (mA) mA.delete();
  }
}

/**
 * Fill a face (or triangulated n-gon) from 3+ selected edges (or 2+ connected edges forming 3+ verts).
 * - Chains edges into an ordered loop (supports closed loops or a single open chain).
 * - Orients winding consistently with adjacent faces (manifold half-edge check) or outward from part centroid.
 * - Keeps 3-vert loops as 1 triangle, planar 4-vert loops as 1 quad, and ear-clips 5+ n-gons (or non-planar quads) into clean triangles.
 */
export function fillFaceFromEdges(part, edgeKeys) {
  const edges = [];
  const seenEdge = new Set();
  for (const key of edgeKeys) {
    const parts = String(key).split('-').map(Number);
    if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) continue;
    const [a, b] = parts;
    if (a === b || a < 0 || b < 0 || a >= part.verts.length || b >= part.verts.length) continue;
    const norm = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seenEdge.has(norm)) continue;
    seenEdge.add(norm);
    edges.push([a, b]);
  }
  if (edges.length < 2) {
    return { ok: false, error: 'Select at least 3 edges forming a loop (or 2+ connected edges).' };
  }

  // Build adjacency list
  const adj = new Map();
  for (const [a, b] of edges) {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  }

  // Check degrees: every vertex must have degree 1 or 2 (no T-junctions/branches)
  const endpoints = [];
  for (const [v, nbrs] of adj.entries()) {
    if (nbrs.length > 2) {
      return { ok: false, error: 'Selected edges branch at a vertex — select a single loop or chain.' };
    }
    if (nbrs.length === 1) endpoints.push(v);
  }
  if (endpoints.length !== 0 && endpoints.length !== 2) {
    return { ok: false, error: 'Selected edges are disconnected — select edges forming one continuous loop.' };
  }

  // Trace ordered vertex loop
  const start = endpoints.length === 2 ? endpoints[0] : edges[0][0];
  const loop = [start];
  let prev = -1;
  let curr = start;
  const maxSteps = adj.size + 2;
  for (let step = 0; step < maxSteps; step++) {
    const nbrs = adj.get(curr);
    const next = nbrs.find(n => n !== prev);
    if (next === undefined || next === start) break;
    loop.push(next);
    prev = curr;
    curr = next;
  }

  if (loop.length !== adj.size) {
    return { ok: false, error: 'Selected edges form multiple separate loops — select one loop at a time.' };
  }
  if (loop.length < 3) {
    return { ok: false, error: 'Need at least 3 vertices to create a face.' };
  }

  // Reject if a face with the exact same vertex set already exists
  const loopSig = [...loop].sort((a, b) => a - b).join(',');
  for (const f of part.faces) {
    if (f.length === loop.length) {
      const fSig = [...f].sort((a, b) => a - b).join(',');
      if (fSig === loopSig) {
        return { ok: false, error: 'A face already exists on those edges.' };
      }
    }
  }

  // Orient winding consistently with adjacent faces
  const directedEdges = new Set();
  for (const f of part.faces) {
    for (let i = 0; i < f.length; i++) {
      directedEdges.add(`${f[i]}->${f[(i + 1) % f.length]}`);
    }
  }
  let sameDir = 0;
  let oppDir = 0;
  for (let i = 0; i < loop.length; i++) {
    const u = loop[i];
    const v = loop[(i + 1) % loop.length];
    if (directedEdges.has(`${u}->${v}`)) sameDir++;
    if (directedEdges.has(`${v}->${u}`)) oppDir++;
  }
  if (sameDir > oppDir) {
    loop.reverse();
  } else if (sameDir === 0 && oppDir === 0 && part.verts.length > 0) {
    // No adjacent faces: orient outward from part centroid
    let cx = 0, cy = 0, cz = 0;
    for (const v of part.verts) { cx += v[0]; cy += v[1]; cz += v[2]; }
    cx /= part.verts.length; cy /= part.verts.length; cz /= part.verts.length;
    let fx = 0, fy = 0, fz = 0;
    for (const vi of loop) {
      fx += part.verts[vi][0]; fy += part.verts[vi][1]; fz += part.verts[vi][2];
    }
    fx /= loop.length; fy /= loop.length; fz /= loop.length;
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = part.verts[loop[i]];
      const b = part.verts[loop[(i + 1) % loop.length]];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    if (nx * (fx - cx) + ny * (fy - cy) + nz * (fz - cz) < 0) {
      loop.reverse();
    }
  }

  // Decide topology: 3 -> tri, planar 4 -> quad, non-planar 4 or 5+ -> ear-clipped triangles
  let newFaces = [];
  if (loop.length === 3) {
    newFaces = [[loop[0], loop[1], loop[2]]];
  } else if (loop.length === 4) {
    // Check planarity of quad
    const p0 = part.verts[loop[0]], p1 = part.verts[loop[1]], p2 = part.verts[loop[2]], p3 = part.verts[loop[3]];
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    const nLen = Math.hypot(nx, ny, nz);
    const dist = nLen > 1e-9
      ? Math.abs(((p3[0] - p0[0]) * nx + (p3[1] - p0[1]) * ny + (p3[2] - p0[2]) * nz) / nLen)
      : 0;
    if (dist < 0.25) {
      newFaces = [[loop[0], loop[1], loop[2], loop[3]]];
    } else {
      newFaces = [
        [loop[0], loop[1], loop[2]],
        [loop[0], loop[2], loop[3]]
      ];
    }
  } else {
    newFaces = triangulateFaceIndices(part.verts, loop);
    if (newFaces.length === 0) {
      return { ok: false, error: 'Could not triangulate those edges (collinear or degenerate loop).' };
    }
  }

  const startIdx = part.faces.length;
  for (const nf of newFaces) part.faces.push(nf);
  const addedIndices = newFaces.map((_, i) => startIdx + i);
  return { ok: true, addedIndices, vertCount: loop.length, faceCount: newFaces.length };
}

/**
 * Gently smooth angles between faces using one volume-preserving Taubin (lambda/mu) pass.
 * - Object mode (or empty selection): smooths all vertices of the part.
 * - Face / Edge / Vertex mode: smooths vertices belonging to the current selection.
 * - Respects active mirror plane so symmetry-seam vertices stay on the mirror axis.
 */
export function smoothPartSelection(part, mode, selIndices, factor = 0.3) {
  if (!part || !part.verts || part.verts.length === 0 || !part.faces || part.faces.length === 0) {
    return { ok: false, count: 0 };
  }

  // Determine target vertex set
  let targetVerts;
  if (mode === 'object' || !selIndices || selIndices.size === 0) {
    targetVerts = new Set();
    for (let i = 0; i < part.verts.length; i++) targetVerts.add(i);
  } else {
    targetVerts = getSelectionVerts(part, mode, selIndices);
  }
  if (targetVerts.size === 0) return { ok: false, count: 0 };

  // Build vertex adjacency from all faces
  const adj = Array.from({ length: part.verts.length }, () => new Set());
  for (const f of part.faces) {
    const n = f.length;
    for (let i = 0; i < n; i++) {
      const a = f[i];
      const b = f[(i + 1) % n];
      if (a !== b && a >= 0 && b >= 0 && a < part.verts.length && b < part.verts.length) {
        adj[a].add(b);
        adj[b].add(a);
      }
    }
  }

  // Track mirror-seam vertices so smoothing never splits an active mirror seam
  const mirrorAxis = (part.mirror && part.mirror.enabled)
    ? (part.mirror.axis === 'x' ? 0 : part.mirror.axis === 'y' ? 1 : 2)
    : -1;
  const seamVerts = new Set();
  if (mirrorAxis >= 0) {
    for (const vi of targetVerts) {
      if (Math.abs(part.verts[vi][mirrorAxis]) < 0.05) seamVerts.add(vi);
    }
  }

  const laplacianStep = (weight) => {
    const nextPos = new Map();
    for (const vi of targetVerts) {
      const nbrs = adj[vi];
      if (!nbrs || nbrs.size === 0) continue;
      let ax = 0, ay = 0, az = 0;
      for (const ni of nbrs) {
        ax += part.verts[ni][0];
        ay += part.verts[ni][1];
        az += part.verts[ni][2];
      }
      const inv = 1 / nbrs.size;
      const v = part.verts[vi];
      const nx = v[0] + weight * (ax * inv - v[0]);
      const ny = v[1] + weight * (ay * inv - v[1]);
      const nz = v[2] + weight * (az * inv - v[2]);
      const p = [nx, ny, nz];
      if (mirrorAxis >= 0 && seamVerts.has(vi)) p[mirrorAxis] = 0;
      nextPos.set(vi, p);
    }
    for (const [vi, p] of nextPos) {
      part.verts[vi] = p;
    }
  };

  // Taubin smoothing: shrink step (lambda) + inflate step (mu) preserves overall volume
  const lambda = Math.max(0.05, Math.min(0.6, factor));
  const mu = -(lambda * 1.03);
  laplacianStep(lambda);
  laplacianStep(mu);

  if (mirrorAxis >= 0) clampPartToMirrorSide(part);
  return { ok: true, count: targetVerts.size };
}
