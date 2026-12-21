// io.js — Native .smod project Save/Open and Wavefront .obj Export/Import (with UVs)

function sanitizeName(name, fallback = 'Part') {
  const s = String(name || fallback).trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
  return s || fallback;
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
    if (!part || !part.verts || !part.faces) continue;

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
 * Serialize full SliderModeler project (.smod JSON) including parts, seams, UVs, and 3D paint layers.
 */
export function serializeProject(state) {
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
      verts: p.verts.map(v => [v[0], v[1], v[2]]),
      faces: p.faces.map(f => [...f])
    })),
    paintLayers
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
    verts: Array.isArray(p.verts) ? p.verts.map(v => [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0]) : [],
    faces: Array.isArray(p.faces) ? p.faces.map(f => f.map(Number)) : []
  }));

  return {
    parts,
    activePartId: data.activePartId || (parts[0]?.id ?? null),
    paintLayers: data.paintLayers && typeof data.paintLayers === 'object' ? data.paintLayers : {},
    uvViewMode: data.uvViewMode || 'none',
    projection: data.projection === 'ortho' ? 'ortho' : 'persp',
    displayMode: data.displayMode === 'solid' ? 'solid' : 'edit'
  };
}
