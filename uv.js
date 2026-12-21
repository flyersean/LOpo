// uv.js — Seam marking, 1:1 isometric UV unwrapping, island packing, UV checker texture, 2D preview & 1:1 mm SVG export
import * as THREE from 'three';

export function canonicalEdgeKey(a, b) {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}
function len3(v) { return Math.hypot(v[0], v[1], v[2]); }
function norm3(v) {
  const l = len3(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function faceNormal(verts, f) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) {
    const a = verts[f[i]];
    const b = verts[f[(i + 1) % f.length]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm3([nx, ny, nz]);
}

// Automatically mark sharp edges (dihedral angle >= angleDeg) as seams
export function autoMarkSeams(part, angleDeg = 55) {
  const edgeToFaces = new Map();
  const normals = part.faces.map(f => faceNormal(part.verts, f));

  for (let fi = 0; fi < part.faces.length; fi++) {
    const f = part.faces[fi];
    if (!f || f.length < 3) continue;
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const key = canonicalEdgeKey(a, b);
      if (!edgeToFaces.has(key)) edgeToFaces.set(key, []);
      edgeToFaces.get(key).push(fi);
    }
  }

  const cosThresh = Math.cos((angleDeg * Math.PI) / 180);
  const seams = [];
  for (const [key, flist] of edgeToFaces.entries()) {
    if (flist.length === 2) {
      const d = Math.max(-1, Math.min(1, dot3(normals[flist[0]], normals[flist[1]])));
      if (d < cosThresh) seams.push(key);
    }
  }
  return seams;
}

// Project a 3D face onto its local 2D plane, aligned so edge (a -> b) maps to (pA -> pB)
function placeFaceFromEdge(verts, f, vaIdx, vbIdx, pA, pB, normal) {
  const vA = verts[vaIdx];
  const vB = verts[vbIdx];
  const e3 = sub3(vB, vA);
  const eLen = len3(e3) || 1;
  const xAxis3 = [e3[0] / eLen, e3[1] / eLen, e3[2] / eLen];
  const yAxis3 = norm3(cross3(normal, xAxis3));

  const dx = pB[0] - pA[0];
  const dy = pB[1] - pA[1];
  const dLen = Math.hypot(dx, dy) || 1;
  const ux = dx / dLen;
  const uy = dy / dLen;
  // Perpendicular in 2D (CCW)
  const vx = -uy;
  const vy = ux;

  // Determine which side of (pA -> pB) the rest of the face lies on
  const pts2D = new Map();
  for (const vi of f) {
    const rel = sub3(verts[vi], vA);
    const lx = dot3(rel, xAxis3);
    const ly = dot3(rel, yAxis3);
    pts2D.set(vi, [
      pA[0] + lx * ux + ly * vx,
      pA[1] + lx * uy + ly * vy
    ]);
  }
  return pts2D;
}

// Project a seed face onto its own local 2D plane
function placeSeedFace(verts, f, normal) {
  const v0 = verts[f[0]];
  const v1 = verts[f[1]];
  const xAxis = norm3(sub3(v1, v0));
  const yAxis = norm3(cross3(normal, xAxis));
  const pts2D = new Map();
  for (const vi of f) {
    const rel = sub3(verts[vi], v0);
    pts2D.set(vi, [dot3(rel, xAxis), dot3(rel, yAxis)]);
  }
  return pts2D;
}

// Unwrap a part into 1:1 mm UV islands, respecting part.seams
export function unwrapPart(part, opts = {}) {
  const paddingMm = opts.paddingMm ?? 6;
  const seamSet = new Set(part.seams || []);
  const normals = part.faces.map(f => faceNormal(part.verts, f));

  // Build adjacency: edgeKey -> [{ fi, a, b }]
  const edgeMap = new Map();
  for (let fi = 0; fi < part.faces.length; fi++) {
    const f = part.faces[fi];
    if (!f || f.length < 3) continue;
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const key = canonicalEdgeKey(a, b);
      if (!edgeMap.has(key)) edgeMap.set(key, []);
      edgeMap.get(key).push({ fi, a, b });
    }
  }

  const visited = new Set();
  const islands = [];

  for (let seedFi = 0; seedFi < part.faces.length; seedFi++) {
    if (visited.has(seedFi)) continue;
    const seedF = part.faces[seedFi];
    if (!seedF || seedF.length < 3) continue;

    visited.add(seedFi);
    const islandFaces = new Map(); // fi -> Map(vi -> [x, y])
    const creases = []; // { a2d, b2d, angleDeg }
    const queue = [seedFi];

    islandFaces.set(seedFi, placeSeedFace(part.verts, seedF, normals[seedFi]));

    while (queue.length > 0) {
      const curFi = queue.shift();
      const curF = part.faces[curFi];
      const curPts = islandFaces.get(curFi);

      for (let i = 0; i < curF.length; i++) {
        const a = curF[i], b = curF[(i + 1) % curF.length];
        const key = canonicalEdgeKey(a, b);
        if (seamSet.has(key)) continue; // Cut seam — do not unfold across

        const adj = edgeMap.get(key) || [];
        if (adj.length !== 2) continue;

        const other = adj[0].fi === curFi ? adj[1] : adj[0];
        if (visited.has(other.fi)) continue;

        // Place neighbor face aligned along shared edge (other.a -> other.b)
        const pA = curPts.get(other.a);
        const pB = curPts.get(other.b);
        if (!pA || !pB) continue;

        const otherF = part.faces[other.fi];
        const placed = placeFaceFromEdge(
          part.verts,
          otherF,
          other.a,
          other.b,
          pA,
          pB,
          normals[other.fi]
        );

        visited.add(other.fi);
        islandFaces.set(other.fi, placed);
        queue.push(other.fi);

        const cosA = Math.max(-1, Math.min(1, dot3(normals[curFi], normals[other.fi])));
        const angleDeg = (Math.acos(cosA) * 180) / Math.PI;
        if (angleDeg > 1.0) {
          creases.push({ p1: [pA[0], pA[1]], p2: [pB[0], pB[1]], angleDeg });
        }
      }
    }

    // Compute island bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ptsMap of islandFaces.values()) {
      for (const [x, y] of ptsMap.values()) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }

    // Normalize island to (0, 0) origin
    const polys = [];
    for (const [fi, ptsMap] of islandFaces.entries()) {
      const f = part.faces[fi];
      const poly = f.map(vi => {
        const p = ptsMap.get(vi);
        return [p[0] - minX, p[1] - minY];
      });
      polys.push({ fi, poly });
    }
    const normCreases = creases.map(c => ({
      p1: [c.p1[0] - minX, c.p1[1] - minY],
      p2: [c.p2[0] - minX, c.p2[1] - minY],
      angleDeg: c.angleDeg
    }));

    islands.push({
      id: islands.length,
      w: maxX - minX,
      h: maxY - minY,
      polys,
      creases: normCreases,
      offsetX: 0,
      offsetY: 0
    });
  }

  // Shelf-pack islands by descending height
  islands.sort((a, b) => b.h - a.h);
  const totalArea = islands.reduce((acc, isl) => acc + (isl.w + paddingMm) * (isl.h + paddingMm), 0);
  const targetWidth = Math.max(
    Math.sqrt(totalArea) * 1.25,
    ...islands.map(i => i.w + paddingMm * 2)
  );

  let curX = paddingMm;
  let curY = paddingMm;
  let rowH = 0;
  let sheetW = paddingMm;
  let sheetH = paddingMm;

  for (const isl of islands) {
    if (curX + isl.w + paddingMm > targetWidth && curX > paddingMm) {
      curX = paddingMm;
      curY += rowH + paddingMm;
      rowH = 0;
    }
    isl.offsetX = curX;
    isl.offsetY = curY;
    curX += isl.w + paddingMm;
    if (isl.h > rowH) rowH = isl.h;
    if (curX > sheetW) sheetW = curX;
    if (curY + isl.h + paddingMm > sheetH) sheetH = curY + isl.h + paddingMm;
  }

  // Aspect-preserving square UV scale so checkerboards & textures never stretch
  const uvSpan = Math.max(sheetW, sheetH, 1e-3);
  const faceUVs = new Array(part.faces.length).fill(null);

  for (const isl of islands) {
    for (const { fi, poly } of isl.polys) {
      faceUVs[fi] = poly.map(([x, y]) => [
        (x + isl.offsetX) / uvSpan,
        1 - (y + isl.offsetY) / uvSpan
      ]);
    }
  }

  return {
    islands,
    faceUVs,
    sheetWidthMm: sheetW,
    sheetHeightMm: sheetH,
    uvSpan
  };
}

// High-contrast numbered UV checker texture for 3D viewport inspection
let _cachedCheckerTex = null;
export function getUVCheckerTexture() {
  if (_cachedCheckerTex) return _cachedCheckerTex;
  const size = 512;
  const tiles = 8;
  const step = size / tiles;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const paletteA = ['#2563eb', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#4f46e5'];
  const letters = 'ABCDEFGH';

  for (let row = 0; row < tiles; row++) {
    for (let col = 0; col < tiles; col++) {
      const isDark = (row + col) % 2 === 0;
      ctx.fillStyle = isDark ? '#1e293b' : '#f1f5f9';
      ctx.fillRect(col * step, row * step, step, step);

      // Subtle color accent bar
      ctx.fillStyle = paletteA[(row + col) % paletteA.length];
      ctx.globalAlpha = isDark ? 0.35 : 0.2;
      ctx.fillRect(col * step + 2, row * step + 2, step - 4, step - 4);
      ctx.globalAlpha = 1.0;

      // Grid border
      ctx.strokeStyle = 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(col * step + 0.5, row * step + 0.5, step - 1, step - 1);

      // Tile coordinate label
      ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${letters[col]}${row + 1}`, col * step + step / 2, row * step + step / 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _cachedCheckerTex = tex;
  return tex;
}

// Draw 2D UV map preview onto a <canvas>
export function drawUVPreview(canvas, uvData, selectedFaces = new Set(), isLight = false, paintCanvas = null) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  ctx.fillStyle = isLight ? '#f8fafc' : '#0f131b';
  ctx.fillRect(0, 0, W, H);

  if (!uvData || !uvData.islands.length) {
    ctx.fillStyle = isLight ? '#64748b' : '#7b879c';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Click "Unwrap UV" to generate 2D map', W / 2, H / 2);
    return;
  }

  const pad = 12;
  const scale = Math.min(
    (W - pad * 2) / Math.max(uvData.sheetWidthMm, 1),
    (H - pad * 2) / Math.max(uvData.sheetHeightMm, 1)
  );
  const ox = (W - uvData.sheetWidthMm * scale) / 2;
  const oy = (H - uvData.sheetHeightMm * scale) / 2;

  // Sheet border
  ctx.strokeStyle = isLight ? '#cbd5e1' : '#2a3347';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox, oy, uvData.sheetWidthMm * scale, uvData.sheetHeightMm * scale);

  // Draw faces
  for (const isl of uvData.islands) {
    for (const { fi, poly } of isl.polys) {
      if (poly.length < 3) continue;
      ctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        const px = ox + (poly[i][0] + isl.offsetX) * scale;
        const py = oy + (poly[i][1] + isl.offsetY) * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      const isSel = selectedFaces && selectedFaces.has(fi);
      ctx.fillStyle = isSel
        ? 'rgba(245, 158, 11, 0.45)'
        : (isLight ? 'rgba(59, 130, 246, 0.16)' : 'rgba(59, 130, 246, 0.22)');
      ctx.fill();
      ctx.strokeStyle = isSel ? '#f59e0b' : (isLight ? '#1d4ed8' : '#60a5fa');
      ctx.lineWidth = isSel ? 1.5 : 1;
      ctx.stroke();
    }

    // Draw crease/fold lines dashed
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = isLight ? '#ea580c' : '#fb923c';
    ctx.lineWidth = 1;
    for (const c of isl.creases) {
      ctx.beginPath();
      ctx.moveTo(ox + (c.p1[0] + isl.offsetX) * scale, oy + (c.p1[1] + isl.offsetY) * scale);
      ctx.lineTo(ox + (c.p2[0] + isl.offsetX) * scale, oy + (c.p2[1] + isl.offsetY) * scale);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Overlay 3D paint strokes if present
  if (paintCanvas && uvData.uvSpan) {
    const srcW = (uvData.sheetWidthMm / uvData.uvSpan) * paintCanvas.width;
    const srcH = (uvData.sheetHeightMm / uvData.uvSpan) * paintCanvas.height;
    ctx.drawImage(
      paintCanvas,
      0, 0, srcW, srcH,
      ox, oy, uvData.sheetWidthMm * scale, uvData.sheetHeightMm * scale
    );
  }
}

// Export unwrapped UV map to a high-res PNG data URL (optionally with 3D paint drawing overlaid)
export function exportUVToPNG(uvData, paintCanvas = null, opts = {}) {
  const includeDrawing = !!opts.includeDrawing;
  const maxDim = opts.maxDim ?? 2048;
  const sheetW = Math.max(uvData.sheetWidthMm, 1);
  const sheetH = Math.max(uvData.sheetHeightMm, 1);
  const scale = maxDim / Math.max(sheetW, sheetH);
  const W = Math.max(64, Math.round(sheetW * scale));
  const H = Math.max(64, Math.round(sheetH * scale));

  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const ctx = out.getContext('2d');

  // Crisp white sheet background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Draw face polygons
  for (const isl of uvData.islands) {
    for (const { poly } of isl.polys) {
      if (poly.length < 3) continue;
      ctx.beginPath();
      for (let i = 0; i < poly.length; i++) {
        const px = (poly[i][0] + isl.offsetX) * scale;
        const py = (poly[i][1] + isl.offsetY) * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = includeDrawing ? 'rgba(219, 234, 254, 0.14)' : 'rgba(219, 234, 254, 0.28)';
      ctx.fill();
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = Math.max(1.2, scale * 0.35);
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }

  // Composite 3D paint layer onto the unwrapped sheet if requested
  if (includeDrawing && paintCanvas && uvData.uvSpan) {
    const srcW = (uvData.sheetWidthMm / uvData.uvSpan) * paintCanvas.width;
    const srcH = (uvData.sheetHeightMm / uvData.uvSpan) * paintCanvas.height;
    ctx.drawImage(paintCanvas, 0, 0, srcW, srcH, 0, 0, W, H);
  }

  // Draw dashed crease/fold lines on top so fold marks stay legible
  ctx.save();
  const dash = Math.max(4, scale * 2.5);
  const gap = Math.max(3, scale * 1.5);
  ctx.setLineDash([dash, gap]);
  ctx.strokeStyle = '#ea580c';
  ctx.lineWidth = Math.max(1, scale * 0.3);
  for (const isl of uvData.islands) {
    for (const c of isl.creases) {
      ctx.beginPath();
      ctx.moveTo((c.p1[0] + isl.offsetX) * scale, (c.p1[1] + isl.offsetY) * scale);
      ctx.lineTo((c.p2[0] + isl.offsetX) * scale, (c.p2[1] + isl.offsetY) * scale);
      ctx.stroke();
    }
  }
  ctx.restore();

  return out.toDataURL('image/png');
}

// Export 1:1 mm SVG pattern (cut outlines + dashed crease lines)
export function exportUVToSVG(uvData, name = 'part') {
  const w = uvData.sheetWidthMm.toFixed(2);
  const h = uvData.sheetHeightMm.toFixed(2);
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">`,
    `  <!-- SliderModeler 1:1 mm UV Unwrap: ${name} (${uvData.islands.length} islands) -->`,
    `  <g id="faces" fill="#dbeafe" fill-opacity="0.25" stroke="#1e293b" stroke-width="0.35" stroke-linejoin="round">`
  ];

  for (const isl of uvData.islands) {
    for (const { poly } of isl.polys) {
      const pts = poly
        .map(([x, y]) => `${(x + isl.offsetX).toFixed(2)},${(y + isl.offsetY).toFixed(2)}`)
        .join(' ');
      lines.push(`    <polygon points="${pts}" />`);
    }
  }
  lines.push(`  </g>`);
  lines.push(`  <g id="creases" fill="none" stroke="#ea580c" stroke-width="0.3" stroke-dasharray="2.5,1.5">`);
  for (const isl of uvData.islands) {
    for (const c of isl.creases) {
      const x1 = (c.p1[0] + isl.offsetX).toFixed(2);
      const y1 = (c.p1[1] + isl.offsetY).toFixed(2);
      const x2 = (c.p2[0] + isl.offsetX).toFixed(2);
      const y2 = (c.p2[1] + isl.offsetY).toFixed(2);
      lines.push(`    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`);
    }
  }
  lines.push(`  </g>`);
  lines.push(`</svg>`);
  return lines.join('\n');
}
