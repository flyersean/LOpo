// io.js — Native .smod project Save/Open, Wavefront .obj Export/Import (with UVs), and Binary/ASCII .stl Export/Import

function sanitizeName(name, fallback = 'Part') {
  const s = String(name || fallback).trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
  return s || fallback;
}

/**
 * Export parts array to a binary STL ArrayBuffer (triangulates quads/n-gons).
 */
export function exportPartsToSTL(parts) {
  const tris = [];
  for (const part of parts) {
    if (!part || part.refImage || !part.verts || !part.faces) continue;
    const verts = part.verts;
    for (const f of part.faces) {
      if (!f || f.length < 3) continue;
      const v0 = verts[f[0]];
      if (!v0) continue;
      for (let i = 1; i < f.length - 1; i++) {
        const v1 = verts[f[i]];
        const v2 = verts[f[i + 1]];
        if (!v1 || !v2) continue;
        tris.push([v0, v1, v2]);
      }
    }
  }

  const buffer = new ArrayBuffer(84 + tris.length * 50);
  const view = new DataView(buffer);
  const header = 'LOpo Binary STL Export';
  for (let i = 0; i < header.length && i < 80; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, tris.length, true);

  let offset = 84;
  for (const [a, b, c] of tris) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(offset, nx, true); offset += 4;
    view.setFloat32(offset, ny, true); offset += 4;
    view.setFloat32(offset, nz, true); offset += 4;

    view.setFloat32(offset, a[0], true); offset += 4;
    view.setFloat32(offset, a[1], true); offset += 4;
    view.setFloat32(offset, a[2], true); offset += 4;

    view.setFloat32(offset, b[0], true); offset += 4;
    view.setFloat32(offset, b[1], true); offset += 4;
    view.setFloat32(offset, b[2], true); offset += 4;

    view.setFloat32(offset, c[0], true); offset += 4;
    view.setFloat32(offset, c[1], true); offset += 4;
    view.setFloat32(offset, c[2], true); offset += 4;

    view.setUint16(offset, 0, true); offset += 2;
  }

  return buffer;
}

/**
 * Import a Binary or ASCII STL ArrayBuffer into a welded LOpo part.
 */
export function importPartsFromSTL(arrayBuffer, { name = 'Imported_STL', genIdFn, nextColorFn, colorStart = 0 } = {}) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength < 15) return [];

  // Detect binary vs ASCII STL
  let isBinary = false;
  if (bytes.byteLength >= 84) {
    const view = new DataView(arrayBuffer);
    const triCount = view.getUint32(80, true);
    const expectedSize = 84 + triCount * 50;
    if (expectedSize === bytes.byteLength) {
      isBinary = true;
    }
  }

  const rawTris = [];
  if (isBinary) {
    const view = new DataView(arrayBuffer);
    const triCount = view.getUint32(80, true);
    let offset = 84;
    for (let i = 0; i < triCount; i++) {
      offset += 12; // skip normal
      const v0 = [view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)];
      offset += 12;
      const v1 = [view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)];
      offset += 12;
      const v2 = [view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)];
      offset += 12;
      offset += 2; // attribute byte count
      rawTris.push([v0, v1, v2]);
    }
  } else {
    const text = new TextDecoder('utf-8').decode(bytes);
    const lines = text.split(/\r?\n/);
    let tri = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('vertex')) {
        const p = line.split(/\s+/);
        if (p.length >= 4) {
          const x = parseFloat(p[1]), y = parseFloat(p[2]), z = parseFloat(p[3]);
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            tri.push([x, y, z]);
            if (tri.length === 3) {
              rawTris.push(tri);
              tri = [];
            }
          }
        }
      }
    }
  }

  if (!rawTris.length) return [];

  // Weld coincident vertices (1e-4 precision) so faces share edges/verts cleanly
  const verts = [];
  const faces = [];
  const vertMap = new Map();
  const getVertIdx = (v) => {
    const key = `${Math.round(v[0] * 1e4)},${Math.round(v[1] * 1e4)},${Math.round(v[2] * 1e4)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = verts.length;
      vertMap.set(key, idx);
      verts.push([v[0], v[1], v[2]]);
    }
    return idx;
  };

  for (const [a, b, c] of rawTris) {
    const i0 = getVertIdx(a);
    const i1 = getVertIdx(b);
    const i2 = getVertIdx(c);
    if (i0 !== i1 && i1 !== i2 && i2 !== i0) {
      faces.push([i0, i1, i2]);
    }
  }

  if (!faces.length) return [];

  const cleanName = sanitizeName(name.replace(/\.stl$/i, ''), 'Imported_STL');
  return [{
    id: genIdFn ? genIdFn() : `part_stl_${Date.now()}`,
    name: cleanName,
    visible: true,
    color: nextColorFn ? nextColorFn(colorStart) : 0x5b9bd5,
    mirror: { enabled: false, axis: 'z' },
    seams: [],
    uv: null,
    verts,
    faces
  }];
}

/**
 * Export parts array to a Wavefront .obj string (preserves quads/n-gons and UVs).
 */
export function exportPartsToOBJ(parts) {
  const lines = [
    '# SliderModeler Wavefront OBJ Export',
    `# Parts: ${parts.length}`,
    ''
  ];

  let vOffset = 1;
  let vtOffset = 1;

  for (let pi = 0; pi < parts.length; pi++) {
    const part = parts[pi];
    if (!part || part.refImage || !part.verts || !part.faces) continue;

    lines.push(`o ${sanitizeName(part.name, `Part_${pi + 1}`)}`);

    for (const v of part.verts) {
      lines.push(`v ${v[0].toFixed(6)} ${v[1].toFixed(6)} ${v[2].toFixed(6)}`);
    }

    const faceUVs = part.uv && Array.isArray(part.uv.faceUVs) ? part.uv.faceUVs : null;
    const faceVtStart = [];

    if (faceUVs) {
      for (let fi = 0; fi < part.faces.length; fi++) {
        const fuv = faceUVs[fi];
        if (fuv && fuv.length === part.faces[fi].length) {
          faceVtStart[fi] = vtOffset;
          for (const [u, v] of fuv) {
            lines.push(`vt ${Number(u).toFixed(6)} ${Number(v).toFixed(6)}`);
            vtOffset++;
          }
        } else {
          faceVtStart[fi] = -1;
        }
      }
    }

    for (let fi = 0; fi < part.faces.length; fi++) {
      const f = part.faces[fi];
      if (!f || f.length < 3) continue;
      const vtStart = faceVtStart[fi] ?? -1;
      const tokens = f.map((vi, ci) => {
        const vIdx = vOffset + vi;
        if (vtStart > 0) {
          return `${vIdx}/${vtStart + ci}`;
        }
        return `${vIdx}`;
      });
      lines.push(`f ${tokens.join(' ')}`);
    }

    lines.push('');
    vOffset += part.verts.length;
  }

  return lines.join('\n');
}

/**
 * Build a SliderModeler-compatible UV object from imported per-face UVs.
 */
function buildUVFromFaceUVs(faces, faceUVs) {
  const hasAny = faceUVs.some(fuv => fuv && fuv.length >= 3);
  if (!hasAny) return null;

  const sheetSize = 100;
  const polys = [];
  for (let fi = 0; fi < faces.length; fi++) {
    const fuv = faceUVs[fi];
    if (!fuv || fuv.length < 3) continue;
    polys.push({
      fi,
      poly: fuv.map(([u, v]) => [u * sheetSize, (1 - v) * sheetSize])
    });
  }

  return {
    faceUVs,
    islands: [{
      faces: polys.map(p => p.fi),
      polys,
      creases: [],
      offsetX: 0,
      offsetY: 0,
      width: sheetSize,
      height: sheetSize
    }],
    sheetWidthMm: sheetSize,
    sheetHeightMm: sheetSize,
    uvSpan: sheetSize
  };
}

/**
 * Import a Wavefront .obj string into SliderModeler parts (preserves groups, quads/n-gons, and UVs).
 */
export function importPartsFromOBJ(objText, { genIdFn, nextColorFn, colorStart = 0 } = {}) {
  const globalVerts = [];
  const globalUVs = [];
  const rawObjects = [];

  let current = null;
  const ensureCurrent = (name = 'Imported_Mesh') => {
    if (!current) {
      current = { name, faces: [] };
      rawObjects.push(current);
    }
    return current;
  };

  const lines = String(objText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const parts = line.split(/\s+/);
    const cmd = parts[0];

    if (cmd === 'o' || cmd === 'g') {
      const name = parts.slice(1).join(' ').trim() || `Imported_${rawObjects.length + 1}`;
      if (current && current.faces.length === 0) {
        current.name = name;
      } else {
        current = { name, faces: [] };
        rawObjects.push(current);
      }
    } else if (cmd === 'v' && parts.length >= 4) {
      const x = parseFloat(parts[1]);
      const y = parseFloat(parts[2]);
      const z = parseFloat(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        globalVerts.push([x, y, z]);
      }
    } else if (cmd === 'vt' && parts.length >= 3) {
      const u = parseFloat(parts[1]);
      const v = parseFloat(parts[2]);
      if (Number.isFinite(u) && Number.isFinite(v)) {
        globalUVs.push([u, v]);
      }
    } else if (cmd === 'f' && parts.length >= 4) {
      const obj = ensureCurrent();
      const vIndices = [];
      const vtIndices = [];
      for (let i = 1; i < parts.length; i++) {
        const segs = parts[i].split('/');
        let vi = parseInt(segs[0], 10);
        if (!Number.isFinite(vi)) continue;
        vi = vi < 0 ? globalVerts.length + vi : vi - 1;
        if (vi < 0 || vi >= globalVerts.length) continue;
        vIndices.push(vi);

        let vti = -1;
        if (segs.length >= 2 && segs[1] !== '') {
          const parsedVt = parseInt(segs[1], 10);
          if (Number.isFinite(parsedVt)) {
            vti = parsedVt < 0 ? globalUVs.length + parsedVt : parsedVt - 1;
            if (vti < 0 || vti >= globalUVs.length) vti = -1;
          }
        }
        vtIndices.push(vti);
      }
      if (vIndices.length >= 3) {
        obj.faces.push({ vIndices, vtIndices });
      }
    }
  }

  const importedParts = [];
  let colorIdx = colorStart;

  for (const obj of rawObjects) {
    if (!obj.faces.length) continue;

    const localVerts = [];
    const globalToLocal = new Map();
    const localFaces = [];
    const faceUVs = [];
    let hasUV = false;

    for (const f of obj.faces) {
      const lf = [];
      const fuv = [];
      let faceHasAllUV = true;

      for (let i = 0; i < f.vIndices.length; i++) {
        const gvi = f.vIndices[i];
        let lvi = globalToLocal.get(gvi);
        if (lvi === undefined) {
          lvi = localVerts.length;
          globalToLocal.set(gvi, lvi);
          const gv = globalVerts[gvi];
          localVerts.push([gv[0], gv[1], gv[2]]);
        }
        lf.push(lvi);

        const gvti = f.vtIndices[i];
        if (gvti >= 0 && globalUVs[gvti]) {
          fuv.push([globalUVs[gvti][0], globalUVs[gvti][1]]);
        } else {
          faceHasAllUV = false;
        }
      }

      if (lf.length >= 3) {
        localFaces.push(lf);
        if (faceHasAllUV && fuv.length === lf.length) {
          faceUVs.push(fuv);
          hasUV = true;
        } else {
          faceUVs.push(null);
        }
      }
    }

    if (!localFaces.length) continue;

    importedParts.push({
      id: genIdFn ? genIdFn() : `part_imp_${Date.now()}_${importedParts.length}`,
      name: obj.name || `Imported_${importedParts.length + 1}`,
      visible: true,
      color: nextColorFn ? nextColorFn(colorIdx++) : 0x5b9bd5,
      mirror: { enabled: false, axis: 'z' },
      seams: [],
      uv: hasUV ? buildUVFromFaceUVs(localFaces, faceUVs) : null,
      verts: localVerts,
      faces: localFaces
    });
  }

  return importedParts;
}

/**
 * Serialize full SliderModeler project (.smod JSON) including parts, seams, UVs, 3D paint layers, and custom stamps.
 */
export function serializeProject(state, { customStamps = [] } = {}) {
  const paintLayers = {};
  if (state.uvPaintLayers) {
    for (const [partId, layer] of state.uvPaintLayers.entries()) {
      if (layer && layer.paintCanvas) {
        try {
          paintLayers[partId] = layer.paintCanvas.toDataURL('image/png');
        } catch (_) {
          // Ignore tainted canvas
        }
      }
    }
  }

  const normalizedStamps = Array.isArray(customStamps)
    ? customStamps
        .filter(s => s && typeof s === 'object' && Array.isArray(s.points) && s.points.length >= 3)
        .map(s => ({
          id: String(s.id || `stamp_${Date.now()}`),
          name: String(s.name || 'Custom Stamp'),
          width: Number(s.width) || 20,
          height: Number(s.height) || 20,
          points: s.points.map(pt => [Number(pt[0]) || 0, Number(pt[1]) || 0])
        }))
    : [];

  const payload = {
    format: 'slidermodeler',
    version: 1,
    savedAt: new Date().toISOString(),
    activePartId: state.activePartId || null,
    uvViewMode: state.uvViewMode || 'none',
    projection: state.projection || 'persp',
    displayMode: state.displayMode || 'edit',
    parts: (state.parts || []).map(p => ({
      id: p.id,
      name: p.name,
      visible: p.visible !== false,
      color: p.color,
      mirror: p.mirror ? { ...p.mirror } : { enabled: false, axis: 'z' },
      seams: Array.isArray(p.seams) ? [...p.seams] : [],
      uv: p.uv || null,
      refImage: p.refImage ? {
        orient: p.refImage.orient || 'side',
        aspect: Number(p.refImage.aspect) || 1.5,
        opacity: Number.isFinite(Number(p.refImage.opacity)) ? Number(p.refImage.opacity) : 0.55,
        dataUrl: p.refImage.dataUrl || null
      } : null,
      verts: p.verts.map(v => [v[0], v[1], v[2]]),
      faces: p.faces.map(f => [...f]),
      looseEdges: Array.isArray(p.looseEdges) ? p.looseEdges.map(([a, b]) => [a, b]) : []
    })),
    paintLayers,
    customStamps: normalizedStamps
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Parse and validate a .smod project JSON string.
 */
export function deserializeProject(jsonText) {
  const data = JSON.parse(jsonText);
  if (!data || data.format !== 'slidermodeler' || !Array.isArray(data.parts)) {
    throw new Error('Not a valid SliderModeler (.smod) project file.');
  }

  const parts = data.parts.map((p, idx) => ({
    id: p.id || `part_load_${Date.now()}_${idx}`,
    name: p.name || `Part ${idx + 1}`,
    visible: p.visible !== false,
    color: typeof p.color === 'number' ? p.color : 0x5b9bd5,
    mirror: p.mirror && typeof p.mirror === 'object'
      ? { enabled: !!p.mirror.enabled, axis: p.mirror.axis || 'z' }
      : { enabled: false, axis: 'z' },
    seams: Array.isArray(p.seams) ? [...p.seams] : [],
    uv: p.uv || null,
    refImage: p.refImage && typeof p.refImage === 'object' ? {
      orient: p.refImage.orient || 'side',
      aspect: Number(p.refImage.aspect) || 1.5,
      opacity: Number.isFinite(Number(p.refImage.opacity)) ? Number(p.refImage.opacity) : 0.55,
      dataUrl: p.refImage.dataUrl || null
    } : null,
    verts: Array.isArray(p.verts) ? p.verts.map(v => [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0]) : [],
    faces: Array.isArray(p.faces) ? p.faces.map(f => f.map(Number)) : [],
    looseEdges: Array.isArray(p.looseEdges) ? p.looseEdges.map(([a, b]) => [Number(a), Number(b)]) : []
  }));

  const customStamps = Array.isArray(data.customStamps)
    ? data.customStamps
        .filter(s => s && typeof s === 'object' && Array.isArray(s.points) && s.points.length >= 3)
        .map((s, idx) => ({
          id: String(s.id || `stamp_load_${Date.now()}_${idx}`),
          name: String(s.name || `Stamp ${idx + 1}`),
          width: Number(s.width) || 20,
          height: Number(s.height) || 20,
          points: s.points.map(pt => [Number(pt[0]) || 0, Number(pt[1]) || 0])
        }))
    : [];

  return {
    parts,
    activePartId: data.activePartId || (parts[0]?.id ?? null),
    paintLayers: data.paintLayers && typeof data.paintLayers === 'object' ? data.paintLayers : {},
    customStamps,
    uvViewMode: data.uvViewMode || 'none',
    projection: data.projection === 'ortho' ? 'ortho' : 'persp',
    displayMode: data.displayMode === 'solid' ? 'solid' : 'edit'
  };
}
