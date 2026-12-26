import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  genId,
  nextColor,
  clonePart,
  weldVertices,
  computeFaceNormal,
  computeFaceCenter,
  computeFaceNonPlanarity,
  getBoundingBox,
  createBox,
  createCylinder,
  createWedge,
  createCone,
  createFuselage,
  createWing,
  createFaceFromPoints,
  applyTransformToSelection,
  findEdgeLoop,
  getSelectionCenter,
  rotateSelection,
  deleteSelection,
  pushPullFace,
  extrudeFace,
  insetFace,
  stampShapeOnFace,
  knifeCutPart,
  loopCutPart,
  previewLoopCut,
  evaluateMirroredPart,
  buildMirroredGhostPart,
  slicePartForMirror,
  duplicateAndMirrorPart,
  splitPartOnMirrorPlane,
  clampPartToMirrorSide,
  alignToMirrorPlane,
  combineParts,
  splitSelectionToPart,
  booleanOp,
  fillFaceFromEdges,
  smoothPartSelection
} from './engine.js';
import { initDevLog, devLog } from './devlog.js';
import {
  autoMarkSeams,
  unwrapPart,
  getUVCheckerTexture,
  drawUVPreview,
  exportUVToSVG,
  exportUVToPNG
} from './uv.js';
import {
  exportPartsToOBJ,
  importPartsFromOBJ,
  exportPartsToSTL,
  importPartsFromSTL,
  serializeProject,
  deserializeProject
} from './io.js';

// ---------- State ----------
const state = {
  parts: [],
  activePartId: null,
  selectedPartIds: new Set(),
  mode: 'object', // 'object' | 'face' | 'edge' | 'vertex' | 'line'
  selectedFaces: new Set(),
  selectedEdges: new Set(),
  selectedVerts: new Set(),
  alignVertPicks: [], // ordered [{ partId, vertIdx }] for cross-object vertex alignment (last = target)
  xfBasePart: null, // snapshot before slider drag
  xf: { tx: 0, ty: 0, tz: 0, sa: 1, sx: 1, sy: 1, sz: 1 },
  faceOp: null, // { type: 'pushpull' | 'extrude' | 'inset', basePart, partId, faces: [], dist: 0 }
  stampOp: null, // { partId, basePart, faces: [], shape, width, height, offsetU, offsetV, sides }
  mirrorBackups: new Map(), // partId -> pre-mirror clonePart for Cancel
  rotOp: null, // { partId, basePart, mode, sel: [], pivot: [x,y,z], axis: 'y', angle: 0, pickingPivot: false }
  sliderRes: 'normal',
  displayMode: 'edit', // 'edit' | 'solid'
  xray: false,
  uvViewMode: 'none', // 'none' | 'checker' | 'texture' | 'paint'
  uvCustomTextures: new Map(), // partId -> THREE.Texture
  uvPaintLayers: new Map(), // partId -> { paintCanvas, paintCtx, meshCanvas, meshCtx, tex }
  paintColor: '#ef4444',
  paintSize: 10,
  paintEraser: false,
  isPainting: false,
  lastPaintUV: null,
  projection: 'persp', // 'persp' | 'ortho'
  refImages: [], // Array<{ id, name, orient: 'side'|'top'|'front', aspect, width, opacity, pos:[x,y,z], visible, mesh, texture }>
  activeRefId: null,
  refCalib: null, // { refId, pts: THREE.Vector3[] }
  linePoints: [],
  knifePoints: [], // Array<{ pos: [x,y,z], faceIdx: number, kind: string }>
  measurePoints: [], // Array<{ pos: [x,y,z], kind: string }>
  undoStack: [],
  redoStack: [],
  colorCounter: 0
};

// ---------- Three.js Setup ----------
const canvas = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f1217);

const perspCamera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
perspCamera.position.set(260, 190, 280);

const ORTHO_BASE_SIZE = 320;
const orthoCamera = new THREE.OrthographicCamera(-ORTHO_BASE_SIZE, ORTHO_BASE_SIZE, ORTHO_BASE_SIZE, -ORTHO_BASE_SIZE, -5000, 5000);
orthoCamera.position.copy(perspCamera.position);

let camera = perspCamera;

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// Lights
scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const dir1 = new THREE.DirectionalLight(0xffffff, 0.85);
dir1.position.set(200, 350, 250);
scene.add(dir1);
const dir2 = new THREE.DirectionalLight(0x9ec5ff, 0.35);
dir2.position.set(-250, -150, -200);
scene.add(dir2);

// Grid & Thick Long Axes (matching side-panel colors: X=#ef4444, Y=#22c55e, Z=#3b82f6)
const AXIS_COLORS = { x: 0xef4444, y: 0x22c55e, z: 0x3b82f6 };

let gridHelper = null;
let gridVisible = true;

function rebuildGridHelper() {
  const isLight = document.documentElement.dataset.theme === 'light';
  const stepEl = document.getElementById('grid-step');
  const gridStep = Math.max(1, parseFloat(stepEl && stepEl.value) || 10);
  const size = 600;
  const divisions = Math.max(2, Math.min(300, Math.round(size / gridStep)));
  if (gridHelper) {
    scene.remove(gridHelper);
    gridHelper.geometry.dispose();
    if (Array.isArray(gridHelper.material)) gridHelper.material.forEach(m => m.dispose());
    else gridHelper.material.dispose();
  }
  gridHelper = new THREE.GridHelper(
    size,
    divisions,
    isLight ? 0x94a3b8 : 0x3b475c,
    isLight ? 0xcbd5e1 : 0x1e2430
  );
  gridHelper.visible = gridVisible;
  scene.add(gridHelper);
}

// ---------- Theme Toggle (Light / Dark) ----------
function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  scene.background = new THREE.Color(isLight ? 0xe8edf4 : 0x0f1217);
  rebuildGridHelper();
  const btn = document.getElementById('btn-theme-toggle');
  if (btn) btn.textContent = isLight ? '☾ Dark' : '☀ Light';
  try { localStorage.setItem('slidermodeler-theme', isLight ? 'light' : 'dark'); } catch {}
}

{
  let savedTheme = 'dark';
  try { savedTheme = localStorage.getItem('slidermodeler-theme') || 'dark'; } catch {}
  applyTheme(savedTheme);
  const themeBtn = document.getElementById('btn-theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      applyTheme(next);
    });
  }
}

function buildThickAxes(length = 420, radius = 1.6) {
  const grp = new THREE.Group();
  const specs = [
    { axis: 'x', color: AXIS_COLORS.x, rot: [0, 0, -Math.PI / 2], pos: [length / 2, 0, 0], negPos: [-length / 2, 0, 0], tipPos: [length, 0, 0] },
    { axis: 'y', color: AXIS_COLORS.y, rot: [0, 0, 0],            pos: [0, length / 2, 0], negPos: [0, -length / 2, 0], tipPos: [0, length, 0] },
    { axis: 'z', color: AXIS_COLORS.z, rot: [Math.PI / 2, 0, 0],  pos: [0, 0, length / 2], negPos: [0, 0, -length / 2], tipPos: [0, 0, length] }
  ];
  for (const s of specs) {
    const posMat = new THREE.MeshBasicMaterial({ color: s.color });
    const negMat = new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.35 });
    const cylGeo = new THREE.CylinderGeometry(radius, radius, length, 8);
    const posCyl = new THREE.Mesh(cylGeo, posMat);
    posCyl.position.set(...s.pos);
    posCyl.rotation.set(...s.rot);
    grp.add(posCyl);

    const negCyl = new THREE.Mesh(cylGeo, negMat);
    negCyl.position.set(...s.negPos);
    negCyl.rotation.set(...s.rot);
    grp.add(negCyl);

    const cone = new THREE.Mesh(new THREE.ConeGeometry(radius * 2.8, radius * 8, 10), posMat);
    cone.position.set(...s.tipPos);
    cone.rotation.set(...s.rot);
    grp.add(cone);
  }
  return grp;
}
const axesHelper = buildThickAxes(420, 1.6);
scene.add(axesHelper);

// Rotate pivot & axis guide gizmo
const rotGizmoGroup = new THREE.Group();
rotGizmoGroup.visible = false;
scene.add(rotGizmoGroup);

const rotPivotSphere = new THREE.Mesh(
  new THREE.SphereGeometry(5, 14, 14),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false })
);
rotPivotSphere.renderOrder = 1000;
rotGizmoGroup.add(rotPivotSphere);

const rotAxisBar = new THREE.Mesh(
  new THREE.CylinderGeometry(2.2, 2.2, 700, 10),
  new THREE.MeshBasicMaterial({ color: AXIS_COLORS.y, depthTest: false, transparent: true, opacity: 0.85 })
);
rotAxisBar.renderOrder = 999;
rotGizmoGroup.add(rotAxisBar);

// Dynamic Groups
const refImageGroup = new THREE.Group();
scene.add(refImageGroup);
const refImageTextures = new Map(); // dataUrl -> THREE.Texture
const refImageMeshes = new Map();   // partId -> THREE.Mesh (for 2-Pt Scale calibration raycast only)

function getRefImageTexture(dataUrl) {
  if (!dataUrl) return null;
  if (refImageTextures.has(dataUrl)) return refImageTextures.get(dataUrl);
  const tex = new THREE.TextureLoader().load(dataUrl, () => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    rebuildScene();
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  refImageTextures.set(dataUrl, tex);
  return tex;
}

const refCalibGroup = new THREE.Group();
scene.add(refCalibGroup);

const measureGroup = new THREE.Group();
scene.add(measureGroup);

const meshGroup = new THREE.Group();
scene.add(meshGroup);

const overlayGroup = new THREE.Group();
scene.add(overlayGroup);

// Snap cursor sphere (unit radius, scaled to constant screen size in animate())
const snapMarker = new THREE.Mesh(
  new THREE.SphereGeometry(1, 12, 12),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false })
);
snapMarker.renderOrder = 999;
snapMarker.visible = false;
scene.add(snapMarker);

// Loop cut preview plane
const loopPlaneMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false
  })
);
loopPlaneMesh.visible = false;
scene.add(loopPlaneMesh);

const loopPreviewLines = new THREE.LineSegments(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false })
);
loopPreviewLines.renderOrder = 998;
loopPreviewLines.visible = false;
scene.add(loopPreviewLines);

// Ground raycast plane
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

// Raycaster
const raycaster = new THREE.Raycaster();
const mouseNDC = new THREE.Vector2();

// Lookup tables for picking
let pickMeshes = []; // { mesh, partId, triToFace }
let edgePickMeshes = []; // { mesh, partId, edgeKey }
let vertPickMeshes = []; // { mesh, partId, vertIdx }
let screenSizedMarkers = []; // { mesh, px } - scaled every frame to constant screen pixel radius
let cachedIntersections = null; // lazily computed edge-face intersection points [[x,y,z], ...]

const UNIT_SPHERE_GEO = new THREE.SphereGeometry(1, 10, 10);
const UNIT_HIT_SPHERE_GEO = new THREE.SphereGeometry(1, 8, 8);

function getWorldUnitsPerPixel(worldPos) {
  const h = Math.max(canvas.clientHeight || 600, 1);
  if (camera.isPerspectiveCamera) {
    const dist = camera.position.distanceTo(worldPos);
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    return (2 * dist * tanHalf) / h;
  }
  return (camera.top - camera.bottom) / (Math.max(camera.zoom, 0.01) * h);
}

function updateScreenSizedMarkers() {
  for (let i = 0; i < screenSizedMarkers.length; i++) {
    const entry = screenSizedMarkers[i];
    const r = Math.max(0.05, getWorldUnitsPerPixel(entry.mesh.position) * entry.px);
    entry.mesh.scale.setScalar(r);
  }
  if (snapMarker.visible) {
    const r = Math.max(0.05, getWorldUnitsPerPixel(snapMarker.position) * 4.5);
    snapMarker.scale.setScalar(r);
  }
}

// ---------- Helpers ----------
function getActivePart() {
  return state.parts.find(p => p.id === state.activePartId) || null;
}

function getSelectedParts() {
  const ids = new Set(state.selectedPartIds);
  if (state.activePartId) ids.add(state.activePartId);
  return state.parts.filter(p => ids.has(p.id));
}

function isPartSelected(partId) {
  return partId === state.activePartId || state.selectedPartIds.has(partId);
}

function syncActiveSelectedVerts() {
  state.selectedVerts.clear();
  for (const pk of state.alignVertPicks) {
    if (pk.partId === state.activePartId) state.selectedVerts.add(pk.vertIdx);
  }
}

function setStatus(msg) {
  document.getElementById('status-text').textContent = msg;
  devLog('ACTION', msg);
}

function getDebugState() {
  const active = getActivePart();
  return {
    mode: state.mode,
    activePart: active ? `${active.name} (${active.vertices.length}v/${active.faces.length}f, mirror=${active.mirror?.enabled ? active.mirror.axis : 'off'})` : null,
    partsCount: state.parts.length,
    selFaces: [...state.selectedFaces],
    selVerts: [...state.selectedVerts],
    linePts: state.linePoints.length
  };
}

function pushUndo() {
  state.undoStack.push(JSON.stringify({
    parts: state.parts,
    activePartId: state.activePartId
  }));
  if (state.undoStack.length > 40) state.undoStack.shift();
  state.redoStack = [];
}

function restoreSnapshot(json) {
  const snap = JSON.parse(json);
  state.parts = snap.parts;
  state.activePartId = snap.activePartId;
  state.selectedPartIds = new Set(snap.activePartId ? [snap.activePartId] : []);
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  state.alignVertPicks = [];
  if (state.rotOp) cancelRotOp(true);
  if (state.faceOp) cancelFaceOp(true);
  resetTransformSliders();
  rebuildAll();
}

function undo() {
  // 1. If actively placing Knife or Line points, undo the last clicked point first
  if (state.mode === 'knife' && state.knifePoints.length > 0) {
    state.knifePoints.pop();
    rebuildScene();
    updateKnifeUI();
    setStatus('Undo last knife point.');
    return;
  }
  if (state.mode === 'line' && state.linePoints.length > 0) {
    state.linePoints.pop();
    rebuildScene();
    updateLineUI();
    setStatus('Undo last draw point.');
    return;
  }
  // 2. If there is an uncommitted live preview (Face Op, Rotate Op, or Transform),
  //    cancel just that preview instead of wiping it AND popping an older undo step.
  if (state.faceOp) {
    cancelFaceOp(false);
    return;
  }
  if (state.rotOp) {
    cancelRotOp(false);
    return;
  }
  if (state.xfBasePart) {
    cancelTransform(false);
    return;
  }
  // 3. Otherwise pop one committed step from the undo stack
  if (!state.undoStack.length) return;
  state.redoStack.push(JSON.stringify({
    parts: state.parts,
    activePartId: state.activePartId
  }));
  restoreSnapshot(state.undoStack.pop());
  setStatus('Undo');
}

function globalApply() {
  if (state.faceOp) { applyFaceOp(); return; }
  if (state.rotOp) { applyRotOp(); return; }
  if (state.xfBasePart) {
    if (commitTransformIfDirty()) setStatus('Transform applied.');
    return;
  }
  if (state.mode === 'knife' && state.knifePoints.length >= 1) {
    applyKnifeCut();
    return;
  }
  if (state.mode === 'line' && state.linePoints.length >= 3) {
    closeLineShape();
    return;
  }
  pushUndo();
  setStatus('Checkpoint saved.');
}

function redo() {
  if (!state.redoStack.length) return;
  state.undoStack.push(JSON.stringify({
    parts: state.parts,
    activePartId: state.activePartId
  }));
  restoreSnapshot(state.redoStack.pop());
  setStatus('Redo');
}

// ---------- Mesh Building ----------
// Choose a symmetric, winding-invariant diagonal for a quad (shorter diagonal,
// with mirror-symmetric tie-breaking so left/right sides always crease identically).
function quadUsesAltDiagonal(verts, f) {
  const v0 = verts[f[0]], v1 = verts[f[1]], v2 = verts[f[2]], v3 = verts[f[3]];
  const d02 = (v0[0] - v2[0]) ** 2 + (v0[1] - v2[1]) ** 2 + (v0[2] - v2[2]) ** 2;
  const d13 = (v1[0] - v3[0]) ** 2 + (v1[1] - v3[1]) ** 2 + (v1[2] - v3[2]) ** 2;
  if (Math.abs(d02 - d13) > 1e-4) return d13 < d02;
  // Tie-breaker invariant under X-mirroring (x -> -x) and winding reversal
  const y02 = v0[1] + v2[1], y13 = v1[1] + v3[1];
  if (Math.abs(y02 - y13) > 1e-4) return y13 < y02;
  const z02 = v0[2] + v2[2], z13 = v1[2] + v3[2];
  if (Math.abs(z02 - z13) > 1e-4) return z13 < z02;
  const ax02 = Math.abs(v0[0]) + Math.abs(v2[0]);
  const ax13 = Math.abs(v1[0]) + Math.abs(v3[0]);
  return ax13 < ax02;
}

function buildThreeGeometry(part) {
  const positions = [];
  const uvs = [];
  const triToFace = [];
  const faceUVs = part.uv && part.uv.faceUVs ? part.uv.faceUVs : null;

  for (let fi = 0; fi < part.faces.length; fi++) {
    const f = part.faces[fi];
    if (f.length < 3) continue;
    const fuv = faceUVs && faceUVs[fi] && faceUVs[fi].length === f.length ? faceUVs[fi] : null;
    const uvAt = (idx) => (fuv ? fuv[idx] : [0, 0]);

    if (f.length === 4 && quadUsesAltDiagonal(part.verts, f)) {
      const v0 = part.verts[f[0]], v1 = part.verts[f[1]], v2 = part.verts[f[2]], v3 = part.verts[f[3]];
      positions.push(
        v1[0], v1[1], v1[2], v2[0], v2[1], v2[2], v3[0], v3[1], v3[2],
        v1[0], v1[1], v1[2], v3[0], v3[1], v3[2], v0[0], v0[1], v0[2]
      );
      const t0 = uvAt(0), t1 = uvAt(1), t2 = uvAt(2), t3 = uvAt(3);
      uvs.push(
        t1[0], t1[1], t2[0], t2[1], t3[0], t3[1],
        t1[0], t1[1], t3[0], t3[1], t0[0], t0[1]
      );
      triToFace.push(fi, fi);
    } else {
      const v0 = part.verts[f[0]];
      const t0 = uvAt(0);
      for (let i = 1; i < f.length - 1; i++) {
        const v1 = part.verts[f[i]];
        const v2 = part.verts[f[i + 1]];
        positions.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
        const t1 = uvAt(i), t2 = uvAt(i + 1);
        uvs.push(t0[0], t0[1], t1[0], t1[1], t2[0], t2[1]);
        triToFace.push(fi);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return { geo, triToFace };
}

function buildEdgeLines(part, color = 0x111827) {
  const pts = [];
  for (const f of part.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = part.verts[f[i]];
      const b = part.verts[f[(i + 1) % f.length]];
      pts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
  }
  if (Array.isArray(part.looseEdges)) {
    for (const [ai, bi] of part.looseEdges) {
      const a = part.verts[ai];
      const b = part.verts[bi];
      if (a && b) pts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color }));
}

function clearGroup(grp) {
  while (grp.children.length) {
    const c = grp.children[0];
    grp.remove(c);
    if (c.geometry) c.geometry.dispose();
    if (c.material) {
      if (Array.isArray(c.material)) c.material.forEach(m => m.dispose());
      else c.material.dispose();
    }
  }
}

function rebuildScene() {
  clearGroup(meshGroup);
  clearGroup(overlayGroup);
  pickMeshes = [];
  edgePickMeshes = [];
  vertPickMeshes = [];
  screenSizedMarkers = [];
  cachedIntersections = null;
  refImageMeshes.clear();

  for (const part of state.parts) {
    if (!part.visible) continue;
    const isActive = part.id === state.activePartId;
    const isMirrored = !!(part.mirror && part.mirror.enabled);

    // Reference Image Plane object: rendered in 3D, NOT added to pickMeshes (only selectable via sidebar Objects list)
    if (part.refImage) {
      const { geo } = buildThreeGeometry(part);
      const tex = getRefImageTexture(part.refImage.dataUrl);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: tex ? 0xffffff : 0x64748b,
        transparent: true,
        opacity: Number.isFinite(part.refImage.opacity) ? part.refImage.opacity : 0.55,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = -1;
      meshGroup.add(mesh);
      refImageMeshes.set(part.id, mesh);
      if (isActive || isPartSelected(part.id)) {
        const border = buildEdgeLines(part, isActive ? 0x38bdf8 : 0x93c5fd);
        border.renderOrder = 2;
        overlayGroup.add(border);
      }
      continue;
    }

    // Editable half (or full part when not mirrored)
    const { geo, triToFace } = buildThreeGeometry(part);
    const isSolid = state.displayMode === 'solid';
    let uvMap = null;
    if (part.uv && part.uv.faceUVs) {
      if (state.uvViewMode === 'checker') {
        uvMap = getUVCheckerTexture();
      } else if (state.uvViewMode === 'texture' && state.uvCustomTextures.has(part.id)) {
        uvMap = state.uvCustomTextures.get(part.id);
      } else if (state.uvViewMode === 'paint' && state.uvPaintLayers.has(part.id)) {
        uvMap = state.uvPaintLayers.get(part.id).tex;
      } else if (state.uvViewMode === 'none' && state.uvPaintLayers.has(part.id)) {
        uvMap = state.uvPaintLayers.get(part.id).tex;
      }
    }
    const mat = new THREE.MeshStandardMaterial({
      color: uvMap ? 0xffffff : part.color,
      map: uvMap,
      roughness: isSolid ? 0.48 : 0.55,
      metalness: isSolid ? 0.12 : 0.08,
      side: THREE.DoubleSide,
      transparent: state.xray,
      opacity: state.xray ? (isActive ? 0.6 : 0.2) : 1.0,
      depthWrite: !state.xray,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      emissive: !isSolid && isActive && state.mode === 'object' ? 0x15253f : 0x000000
    });
    const mesh = new THREE.Mesh(geo, mat);
    meshGroup.add(mesh);
    pickMeshes.push({ mesh, partId: part.id, triToFace });

    // Render marked UV seams in bright red-orange
    if (!isSolid && Array.isArray(part.seams) && part.seams.length > 0) {
      const seamPts = [];
      for (const key of part.seams) {
        const [aStr, bStr] = key.split('-');
        const va = part.verts[Number(aStr)];
        const vb = part.verts[Number(bStr)];
        if (va && vb) seamPts.push(va[0], va[1], va[2], vb[0], vb[1], vb[2]);
      }
      if (seamPts.length > 0) {
        const seamGeo = new THREE.BufferGeometry();
        seamGeo.setAttribute('position', new THREE.Float32BufferAttribute(seamPts, 3));
        const seamLines = new THREE.LineSegments(
          seamGeo,
          new THREE.LineBasicMaterial({ color: 0xf97316, depthTest: false })
        );
        seamLines.renderOrder = 5;
        overlayGroup.add(seamLines);
      }
    }

    const isWireOnly = part.faces.length === 0 || part.faces.every(f => f.length < 3);
    if (isSolid && !isWireOnly) {
      // Main feature edges only (creases > 22°), hiding internal/coplanar mesh edges
      const featGeo = new THREE.EdgesGeometry(geo, 22);
      const featEdges = new THREE.LineSegments(
        featGeo,
        new THREE.LineBasicMaterial({ color: isActive ? 0x1e293b : 0x0f172a, transparent: true, opacity: 0.75 })
      );
      meshGroup.add(featEdges);
      if (Array.isArray(part.looseEdges) && part.looseEdges.length > 0) {
        const lPts = [];
        for (const [ai, bi] of part.looseEdges) {
          const a = part.verts[ai], b = part.verts[bi];
          if (a && b) lPts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        }
        if (lPts.length > 0) {
          const lGeo = new THREE.BufferGeometry();
          lGeo.setAttribute('position', new THREE.Float32BufferAttribute(lPts, 3));
          meshGroup.add(new THREE.LineSegments(lGeo, new THREE.LineBasicMaterial({ color: isActive ? 0x93c5fd : 0x34d399 })));
        }
      }
    } else {
      const edgeColor = isActive ? 0x93c5fd : (isPartSelected(part.id) ? 0x38bdf8 : (isWireOnly ? 0x34d399 : 0x1e293b));
      const edges = buildEdgeLines(part, edgeColor);
      meshGroup.add(edges);
    }

    // Always render visible markers for standalone reference points (0 faces) so they can be seen & snapped to in any mode
    if (part.faces.length === 0 && part.verts.length > 0 && !(isPartSelected(part.id) && state.mode === 'vertex')) {
      const ptColor = isActive ? 0xf59e0b : (isPartSelected(part.id) ? 0x38bdf8 : 0x34d399);
      for (const v of part.verts) {
        const pm = new THREE.Mesh(
          UNIT_SPHERE_GEO,
          new THREE.MeshBasicMaterial({ color: ptColor })
        );
        pm.position.set(v[0], v[1], v[2]);
        overlayGroup.add(pm);
        screenSizedMarkers.push({ mesh: pm, px: isActive ? 5 : 4 });
      }
    }

    // Ghost mirrored half (lighter, semi-transparent, non-selectable)
    if (isMirrored) {
      const ghostPart = buildMirroredGhostPart(part);
      if (ghostPart) {
        const ghostBuild = buildThreeGeometry(ghostPart);
        const ghostColor = new THREE.Color(part.color).lerp(new THREE.Color(0xffffff), 0.35);
        const ghostMat = new THREE.MeshStandardMaterial({
          color: ghostColor,
          roughness: 0.65,
          metalness: 0.04,
          transparent: true,
          opacity: 0.32,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        meshGroup.add(new THREE.Mesh(ghostBuild.geo, ghostMat));
        const ghostEdges = isSolid
          ? new THREE.LineSegments(new THREE.EdgesGeometry(ghostBuild.geo, 22), new THREE.LineBasicMaterial({ color: 0x64748b }))
          : buildEdgeLines(ghostPart, 0x94a3b8);
        ghostEdges.material.transparent = true;
        ghostEdges.material.opacity = 0.35;
        meshGroup.add(ghostEdges);
      }
    }

    const evalPart = part;

    // Highlight non-planar (twisted) faces so they stand out in the 3D view (hidden in Solid view)
    const mildPos = [];
    const severePos = [];
    const diagPts = [];
    if (!isSolid) for (let fi = 0; fi < evalPart.faces.length; fi++) {
      const f = evalPart.faces[fi];
      if (!f || f.length < 4) continue;
      const dev = computeFaceNonPlanarity(evalPart, fi);
      if (dev <= 0.25) continue;
      const target = dev > 2.0 ? severePos : mildPos;
      if (f.length === 4 && quadUsesAltDiagonal(evalPart.verts, f)) {
        const v0 = evalPart.verts[f[0]], v1 = evalPart.verts[f[1]], v2 = evalPart.verts[f[2]], v3 = evalPart.verts[f[3]];
        target.push(
          v1[0], v1[1], v1[2], v2[0], v2[1], v2[2], v3[0], v3[1], v3[2],
          v1[0], v1[1], v1[2], v3[0], v3[1], v3[2], v0[0], v0[1], v0[2]
        );
        diagPts.push(v1[0], v1[1], v1[2], v3[0], v3[1], v3[2]);
      } else {
        const v0 = evalPart.verts[f[0]];
        for (let i = 1; i < f.length - 1; i++) {
          const v1 = evalPart.verts[f[i]];
          const v2 = evalPart.verts[f[i + 1]];
          target.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
        }
        // Draw a diagonal crease-hint line across the twisted face
        const va = evalPart.verts[f[0]];
        const vc = evalPart.verts[f[Math.floor(f.length / 2)]];
        diagPts.push(va[0], va[1], va[2], vc[0], vc[1], vc[2]);
      }
    }
    if (mildPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(mildPos, 3));
      meshGroup.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        color: 0xf97316, // orange for mild twist (0.25–2mm)
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })));
    }
    if (severePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(severePos, 3));
      meshGroup.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        color: 0xec4899, // magenta-pink for heavy twist (>2mm)
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })));
    }
    if (diagPts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(diagPts, 3));
      const diagLines = new THREE.LineSegments(g, new THREE.LineDashedMaterial({
        color: 0xfef08a,
        dashSize: 4,
        gapSize: 3
      }));
      diagLines.computeLineDistances();
      meshGroup.add(diagLines);
    }

    // Highlight selected faces
    if (isActive && state.mode === 'face' && state.selectedFaces.size > 0) {
      const selPos = [];
      for (const fi of state.selectedFaces) {
        const f = part.faces[fi];
        if (!f || f.length < 3) continue;
        const v0 = part.verts[f[0]];
        for (let i = 1; i < f.length - 1; i++) {
          const v1 = part.verts[f[i]];
          const v2 = part.verts[f[i + 1]];
          selPos.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
        }
      }
      if (selPos.length) {
        const sGeo = new THREE.BufferGeometry();
        sGeo.setAttribute('position', new THREE.Float32BufferAttribute(selPos, 3));
        const sMat = new THREE.MeshBasicMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
          depthTest: false
        });
        overlayGroup.add(new THREE.Mesh(sGeo, sMat));
      }
    }

    // Show selectable edges in edge mode (slim visual cylinder + larger invisible hit-box for easy picking)
    if (isActive && state.mode === 'edge') {
      const seen = new Set();
      const upVec = new THREE.Vector3(0, 1, 0);
      const edgeHitMat = new THREE.MeshBasicMaterial({ visible: false });
      const addSelectableEdge = (a, b) => {
          const key = a < b ? `${a}-${b}` : `${b}-${a}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const va = new THREE.Vector3(...part.verts[a]);
          const vb = new THREE.Vector3(...part.verts[b]);
          const dir = new THREE.Vector3().subVectors(vb, va);
          const len = dir.length();
          if (len < 1e-4) continue;
          const mid = new THREE.Vector3().copy(va).add(vb).multiplyScalar(0.5);
          const quat = new THREE.Quaternion().setFromUnitVectors(upVec, dir.normalize());
          const selected = state.selectedEdges.has(key);
          const cyl = new THREE.Mesh(
            new THREE.CylinderGeometry(selected ? 0.45 : 0.22, selected ? 0.45 : 0.22, len, 6),
            new THREE.MeshBasicMaterial({ color: selected ? 0xf59e0b : 0x38bdf8, depthTest: !selected })
          );
          cyl.position.copy(mid);
          cyl.quaternion.copy(quat);
          if (selected) cyl.renderOrder = 998;
          overlayGroup.add(cyl);

          const hitCyl = new THREE.Mesh(
            new THREE.CylinderGeometry(1.8, 1.8, len, 6),
            edgeHitMat
          );
          hitCyl.position.copy(mid);
          hitCyl.quaternion.copy(quat);
          overlayGroup.add(hitCyl);
          edgePickMeshes.push({ mesh: hitCyl, partId: part.id, edgeKey: key });
      };
      for (const f of part.faces) {
        for (let i = 0; i < f.length; i++) {
          addSelectableEdge(f[i], f[(i + 1) % f.length]);
        }
      }
      if (Array.isArray(part.looseEdges)) {
        for (const [a, b] of part.looseEdges) addSelectableEdge(a, b);
      }
    }

    // Show vertices in vertex mode (on all selected objects so cross-object alignment works)
    const isSelPart = isPartSelected(part.id);
    if (isSelPart && state.mode === 'vertex') {
      const vertHitMat = new THREE.MeshBasicMaterial({ visible: false });
      const targetPick = state.alignVertPicks.length >= 2
        ? state.alignVertPicks[state.alignVertPicks.length - 1]
        : null;
      for (let vi = 0; vi < part.verts.length; vi++) {
        const v = part.verts[vi];
        const isTarget = !!(targetPick && targetPick.partId === part.id && targetPick.vertIdx === vi);
        const selected = isTarget || state.alignVertPicks.some(pk => pk.partId === part.id && pk.vertIdx === vi)
          || (isActive && state.selectedVerts.has(vi));
        const vm = new THREE.Mesh(
          UNIT_SPHERE_GEO,
          new THREE.MeshBasicMaterial({
            color: isTarget ? 0x22c55e : (selected ? 0xf59e0b : (isActive ? 0x38bdf8 : 0x94a3b8))
          })
        );
        vm.position.set(v[0], v[1], v[2]);
        overlayGroup.add(vm);
        screenSizedMarkers.push({ mesh: vm, px: isTarget ? 5.5 : (selected ? 4.5 : 3.5) });

        const hitMesh = new THREE.Mesh(UNIT_HIT_SPHERE_GEO, vertHitMat);
        hitMesh.position.set(v[0], v[1], v[2]);
        overlayGroup.add(hitMesh);
        screenSizedMarkers.push({ mesh: hitMesh, px: 9 });
        vertPickMeshes.push({ mesh: hitMesh, partId: part.id, vertIdx: vi });
      }
    }
  }

  // Line tool preview (uses same constant-screen-size vertex markers)
  if (state.linePoints.length > 0) {
    const pts = state.linePoints.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    const lGeo = new THREE.BufferGeometry().setFromPoints(pts);
    overlayGroup.add(new THREE.Line(lGeo, new THREE.LineBasicMaterial({ color: 0x34d399 })));
    pts.forEach((p, idx) => {
      const m = new THREE.Mesh(
        UNIT_SPHERE_GEO,
        new THREE.MeshBasicMaterial({ color: idx === 0 ? 0xfacc15 : 0x34d399 })
      );
      m.position.copy(p);
      overlayGroup.add(m);
      screenSizedMarkers.push({ mesh: m, px: 3.5 });
    });
  }

  // Knife tool preview (uses same constant-screen-size vertex markers)
  if (state.knifePoints.length > 0) {
    const pts = state.knifePoints.map(kp => new THREE.Vector3(kp.pos[0], kp.pos[1], kp.pos[2]));
    if (pts.length >= 2) {
      const kGeo = new THREE.BufferGeometry().setFromPoints(pts);
      overlayGroup.add(new THREE.Line(kGeo, new THREE.LineBasicMaterial({ color: 0xf97316 })));
    }
    state.knifePoints.forEach((kp, idx) => {
      const color = kp.kind === 'Face' ? 0x38bdf8 : (idx === 0 ? 0xfacc15 : 0xf97316);
      const m = new THREE.Mesh(UNIT_SPHERE_GEO, new THREE.MeshBasicMaterial({ color }));
      m.position.set(kp.pos[0], kp.pos[1], kp.pos[2]);
      overlayGroup.add(m);
      screenSizedMarkers.push({ mesh: m, px: 3.5 });
    });
  }

  updateScreenSizedMarkers();
  updateLoopPreview();
  updateSelectionIndicator();
}

function getLoopCutSeedEdge() {
  if (state.mode === 'edge' && state.selectedEdges.size === 1) {
    return [...state.selectedEdges][0];
  }
  return null;
}

function updateLoopPreview() {
  const show = document.getElementById('loop-preview').checked;
  const part = getActivePart();
  if (!show || !part) {
    loopPlaneMesh.visible = false;
    loopPreviewLines.visible = false;
    return;
  }
  const axis = document.getElementById('loop-axis').value;
  const frac = parseFloat(document.getElementById('sl-loop-pos').value) / 100;
  const seedEdge = getLoopCutSeedEdge();
  const prev = previewLoopCut(part, axis, frac, seedEdge);

  if (prev && prev.segments.length > 0) {
    loopPlaneMesh.visible = false;
    const positions = [];
    for (const [a, b] of prev.segments) {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    loopPreviewLines.geometry.dispose();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    loopPreviewLines.geometry = geom;
    loopPreviewLines.visible = true;
    return;
  }

  loopPreviewLines.visible = false;
  const bb = getBoundingBox(part);
  const sx = Math.max(bb.max[0] - bb.min[0], 20) * 1.25;
  const sy = Math.max(bb.max[1] - bb.min[1], 20) * 1.25;
  const sz = Math.max(bb.max[2] - bb.min[2], 20) * 1.25;

  loopPlaneMesh.visible = true;
  loopPlaneMesh.rotation.set(0, 0, 0);
  if (axis === 'x') {
    const x = bb.min[0] + (bb.max[0] - bb.min[0]) * frac;
    loopPlaneMesh.position.set(x, bb.center[1], bb.center[2]);
    loopPlaneMesh.rotation.y = Math.PI / 2;
    loopPlaneMesh.scale.set(sz, sy, 1);
  } else if (axis === 'y') {
    const y = bb.min[1] + (bb.max[1] - bb.min[1]) * frac;
    loopPlaneMesh.position.set(bb.center[0], y, bb.center[2]);
    loopPlaneMesh.rotation.x = Math.PI / 2;
    loopPlaneMesh.scale.set(sx, sz, 1);
  } else {
    const z = bb.min[2] + (bb.max[2] - bb.min[2]) * frac;
    loopPlaneMesh.position.set(bb.center[0], bb.center[1], z);
    loopPlaneMesh.scale.set(sx, sy, 1);
  }
}

// ---------- UI Sync ----------
function rebuildUI() {
  const list = document.getElementById('group-list');
  list.innerHTML = '';
  const boolSel = document.getElementById('bool-tool-select');
  boolSel.innerHTML = '';

  for (const p of state.parts) {
    const item = document.createElement('div');
    const isAct = p.id === state.activePartId;
    const isSel = !isAct && state.selectedPartIds.has(p.id);
    item.className = 'group-item' + (isAct ? ' active' : '') + (isSel ? ' selected' : '');
    const hexColor = '#' + new THREE.Color(p.color ?? 0x60a5fa).getHexString();
    const metaText = p.refImage
      ? `🖼 ${p.refImage.orient || 'ref'}`
      : `${p.mirror.enabled ? '⇄ ' : ''}${p.faces.length}f`;
    item.innerHTML = `
      <button class="g-vis ${p.visible ? 'on' : ''}" title="Show / Hide">${p.visible ? '👁' : '✕'}</button>
      ${p.refImage ? '<span style="font-size:12px;width:18px;text-align:center;" title="Reference Image">🖼</span>' : `<input type="color" class="g-color" value="${hexColor}" title="Part Color" />`}
      <span class="g-name">${p.name}</span>
      <span class="g-meta">${metaText}</span>
    `;
    item.querySelector('.g-vis').addEventListener('click', (e) => {
      e.stopPropagation();
      p.visible = !p.visible;
      rebuildAll();
    });
    const colorInput = item.querySelector('.g-color');
    if (colorInput) {
      let colorUndoPushed = false;
      colorInput.addEventListener('click', (e) => e.stopPropagation());
      colorInput.addEventListener('input', (e) => {
        e.stopPropagation();
        if (!colorUndoPushed) {
          pushUndo();
          colorUndoPushed = true;
        }
        p.color = e.target.value;
        rebuildScene();
      });
      colorInput.addEventListener('change', (e) => {
        e.stopPropagation();
        colorUndoPushed = false;
        p.color = e.target.value;
        rebuildScene();
      });
    }
    item.addEventListener('click', (e) => {
      commitTransformIfDirty();
      if (e.shiftKey) {
        if (state.activePartId) state.selectedPartIds.add(state.activePartId);
        if (state.selectedPartIds.has(p.id) && state.selectedPartIds.size > 1) {
          state.selectedPartIds.delete(p.id);
          if (state.activePartId === p.id) {
            state.activePartId = [...state.selectedPartIds][0] || null;
          }
        } else {
          state.selectedPartIds.add(p.id);
          state.activePartId = p.id;
        }
        state.alignVertPicks = state.alignVertPicks.filter(pk => isPartSelected(pk.partId));
        syncActiveSelectedVerts();
      } else {
        state.activePartId = p.id;
        state.selectedPartIds = new Set([p.id]);
        state.selectedFaces.clear();
        state.selectedEdges.clear();
        state.selectedVerts.clear();
        state.alignVertPicks = [];
      }
      resetTransformSliders();
      rebuildAll();
    });
    list.appendChild(item);

    if (p.id !== state.activePartId) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      boolSel.appendChild(opt);
    }
  }

  const active = getActivePart();
  const stampSaveRow = document.getElementById('stamp-save-row');
  if (stampSaveRow) {
    stampSaveRow.style.display = isPart2DTopStampEligible(active) ? '' : 'none';
  }
  const isMir = !!(active && active.mirror && active.mirror.enabled);
  const mirAxisEl = document.getElementById('mirror-axis');
  const mirPlaneEl = document.getElementById('mirror-plane');
  if (active && active.mirror) {
    mirAxisEl.value = active.mirror.axis || 'z';
    if (mirPlaneEl && active.mirror.planeMode) mirPlaneEl.value = active.mirror.planeMode;
  }
  mirAxisEl.disabled = !active || isMir;
  if (mirPlaneEl) mirPlaneEl.disabled = !active || isMir;
  document.getElementById('btn-start-mirror').disabled = !active || isMir;
  const dupMirBtn = document.getElementById('btn-dup-mirror');
  if (dupMirBtn) dupMirBtn.disabled = !active || isMir || !!active.isRefImage;
  const splitMirBtn = document.getElementById('btn-split-mirror');
  if (splitMirBtn) splitMirBtn.disabled = !active || !!active.isRefImage;
  document.getElementById('btn-align-seam').disabled = !isMir;
  document.getElementById('btn-apply-mirror').disabled = !isMir;
  document.getElementById('btn-cancel-mirror').disabled = !isMir;
  document.getElementById('mirror-status').textContent = isMir
    ? `Active (${active.mirror.axis.toUpperCase()} @ ${active.mirror.planeMode === 'world' ? '0' : 'ctr'})`
    : '';
}

function updateSelectionIndicator() {
  const active = getActivePart();
  const selParts = getSelectedParts();
  let txt = 'Selection: None';
  if (active) {
    if (state.mode === 'object') {
      txt = selParts.length > 1
        ? `Objects: ${selParts.length} selected (active: ${active.name})`
        : `Object: ${active.name} (${active.verts.length}v, ${active.faces.length}f)`;
    } else if (state.mode === 'face') txt = `Face: ${state.selectedFaces.size} selected on ${active.name}`;
    else if (state.mode === 'edge') txt = `Edge: ${state.selectedEdges.size} selected on ${active.name}`;
    else if (state.mode === 'vertex') {
      if (state.alignVertPicks.length >= 2) {
        const distinctParts = new Set(state.alignVertPicks.map(pk => pk.partId)).size;
        txt = `Vertex: ${state.alignVertPicks.length} selected across ${distinctParts} object(s) — last (green) = Align target`;
      } else {
        txt = `Vertex: ${state.selectedVerts.size} selected on ${active.name}`;
      }
    } else if (state.mode === 'line') txt = `Line Tool: ${state.linePoints.length} point(s)`;
    else if (state.mode === 'measure') txt = `Measure: ${state.measurePoints.length}/2 point(s)`;
  }
  document.getElementById('sel-indicator').textContent = txt;
  document.getElementById('xf-target').textContent =
    state.mode === 'face' ? 'Face' : state.mode === 'edge' ? 'Edge' : state.mode === 'vertex' ? 'Vertex' : 'Object';
  updateInspector();
}

// ---------- Element Inspector, Scale-by-Edge & Measure Tool ----------
function computeFaceArea(part, faceIdx) {
  const f = part.faces[faceIdx];
  if (!f || f.length < 3) return 0;
  const p0 = part.verts[f[0]];
  let area = 0;
  for (let i = 1; i < f.length - 1; i++) {
    const p1 = part.verts[f[i]];
    const p2 = part.verts[f[i + 1]];
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    area += 0.5 * Math.hypot(cx, cy, cz);
  }
  return area;
}

function scaleWholePartByEdge(part, edgeKey, targetLen) {
  if (!part || !edgeKey || !Number.isFinite(targetLen) || targetLen <= 0.001) return;
  const [aStr, bStr] = edgeKey.split('-');
  const va = part.verts[Number(aStr)];
  const vb = part.verts[Number(bStr)];
  if (!va || !vb) return;
  const curLen = Math.hypot(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]);
  if (curLen < 1e-6) return;
  const ratio = targetLen / curLen;
  const bb = getBoundingBox(part);
  const c = bb.center;
  pushUndo();
  for (let i = 0; i < part.verts.length; i++) {
    const v = part.verts[i];
    v[0] = c[0] + (v[0] - c[0]) * ratio;
    v[1] = c[1] + (v[1] - c[1]) * ratio;
    v[2] = c[2] + (v[2] - c[2]) * ratio;
  }
  if (part.mirror) clampPartToMirrorSide(part);
  rebuildAll();
  setStatus(`Scaled "${part.name}" by ${(ratio * 100).toFixed(1)}% from object center (edge = ${targetLen.toFixed(2)} mm).`);
}

function updateMeasureVisuals() {
  while (measureGroup.children.length) measureGroup.remove(measureGroup.children[0]);
  const pts = state.measurePoints;
  if (!pts || pts.length === 0) return;
  const sphereGeo = new THREE.SphereGeometry(2.4, 12, 12);
  const sphereMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false });
  for (const p of pts) {
    const m = new THREE.Mesh(sphereGeo, sphereMat);
    m.position.set(p.pos[0], p.pos[1], p.pos[2]);
    m.renderOrder = 1005;
    measureGroup.add(m);
  }
  if (pts.length === 2) {
    const a = new THREE.Vector3(...pts[0].pos);
    const b = new THREE.Vector3(...pts[1].pos);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false });
    const line = new THREE.Line(lineGeo, lineMat);
    line.renderOrder = 1004;
    measureGroup.add(line);
  }
}

function clearMeasure() {
  state.measurePoints = [];
  updateMeasureVisuals();
  updateSelectionIndicator();
}

function fmtPt(p) {
  return `(${p[0].toFixed(1)}, ${p[1].toFixed(1)}, ${p[2].toFixed(1)})`;
}

function updateInspector() {
  const kindEl = document.getElementById('insp-kind');
  const badgeEl = document.getElementById('insp-badge');
  const body = document.getElementById('insp-body');
  if (!kindEl || !body) return;

  // Measure mode
  if (state.mode === 'measure') {
    kindEl.textContent = 'Measure';
    badgeEl.textContent = `${state.measurePoints.length}/2 pts`;
    body.innerHTML = '';
    if (state.measurePoints.length === 0) {
      body.innerHTML = `<div class="insp-label">Click two points (vertices, edge midpoints, faces, or grid) to measure.</div>`;
      return;
    }
    const p1 = state.measurePoints[0].pos;
    if (state.measurePoints.length === 1) {
      body.innerHTML = `
        <div class="insp-row"><span class="insp-label">Point 1</span><span class="insp-val">${fmtPt(p1)}</span></div>
        <div class="insp-label">Click Point 2 to measure distance.</div>
        <div class="btn-row"><button class="mini-btn danger" id="btn-meas-clear">Clear</button></div>`;
      body.querySelector('#btn-meas-clear').addEventListener('click', clearMeasure);
      return;
    }
    const p2 = state.measurePoints[1].pos;
    const dx = Math.abs(p2[0] - p1[0]);
    const dy = Math.abs(p2[1] - p1[1]);
    const dz = Math.abs(p2[2] - p1[2]);
    const dist = Math.hypot(dx, dy, dz);
    body.innerHTML = `
      <div class="insp-row"><span class="insp-label">Distance</span><span class="insp-val hi">${dist.toFixed(2)} mm</span></div>
      <div class="insp-row"><span class="insp-label">ΔX / ΔY / ΔZ</span><span class="insp-val">${dx.toFixed(1)} / ${dy.toFixed(1)} / ${dz.toFixed(1)}</span></div>
      <div class="insp-row"><span class="insp-label">P1</span><span class="insp-val">${fmtPt(p1)}</span></div>
      <div class="insp-row"><span class="insp-label">P2</span><span class="insp-val">${fmtPt(p2)}</span></div>
      <div class="btn-row"><button class="mini-btn danger" id="btn-meas-clear">Clear</button></div>`;
    body.querySelector('#btn-meas-clear').addEventListener('click', clearMeasure);
    return;
  }

  const part = getActivePart();
  if (!part) {
    kindEl.textContent = 'None';
    badgeEl.textContent = '';
    body.innerHTML = '<div class="insp-label">No active object.</div>';
    return;
  }

  // Reference Image Plane object inspector (always shown regardless of sub-element mode)
  if (part.refImage) {
    kindEl.textContent = 'Reference Image';
    badgeEl.textContent = (part.refImage.orient || 'ref').toUpperCase();
    const bb = getBoundingBox(part);
    const sx = bb.max[0] - bb.min[0];
    const sy = bb.max[1] - bb.min[1];
    const sz = bb.max[2] - bb.min[2];
    const safeName = String(part.name || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const opVal = Number.isFinite(part.refImage.opacity) ? part.refImage.opacity : 0.55;
    body.innerHTML = `
      <div class="insp-input-row">
        <span class="insp-label">Name</span>
        <input type="text" id="insp-obj-name" value="${safeName}" />
      </div>
      <div class="insp-row"><span class="insp-label">Size (X×Y×Z)</span><span class="insp-val hi">${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)} mm</span></div>
      <div class="insp-row"><span class="insp-label">Center</span></div>
      <div class="insp-xyz">
        <label class="axis-x">X<input type="number" id="insp-ocx" step="0.5" value="${Number(bb.center[0].toFixed(2))}" /></label>
        <label class="axis-y">Y<input type="number" id="insp-ocy" step="0.5" value="${Number(bb.center[1].toFixed(2))}" /></label>
        <label class="axis-z">Z<input type="number" id="insp-ocz" step="0.5" value="${Number(bb.center[2].toFixed(2))}" /></label>
      </div>
      <div class="btn-row"><button class="mini-btn ok" id="btn-insp-obj-center">Set Center</button></div>
      <div class="sl-row" style="margin-top:8px;">
        <label>Opacity</label>
        <input type="range" id="insp-ref-opacity" min="0.05" max="1" step="0.05" value="${opVal}" />
        <input type="number" id="insp-ref-opacity-num" min="0.05" max="1" step="0.05" value="${opVal}" style="width:52px;" />
      </div>
      <div class="btn-row" style="margin-top:8px;">
        <button class="mini-btn accent" id="btn-insp-ref-calib" title="Click 2 points on the image and enter real mm distance">📏 2-Pt Scale</button>
        <button class="mini-btn" id="btn-insp-ref-view" title="Snap camera to this plane's Orthographic view">View</button>
      </div>
      <div class="insp-label" style="margin-top:6px; font-size:10px; color:#94a3b8;">Selectable only from the Objects list. Use Duplicate to reuse a 3-view image in Top / Side / Front views, and Transform sliders to move, scale, or rotate.</div>`;

    const nameInput = body.querySelector('#insp-obj-name');
    const doRename = () => {
      const next = nameInput.value.trim();
      if (!next || next === part.name) { nameInput.value = part.name; return; }
      pushUndo();
      part.name = next;
      rebuildUI();
      setStatus(`Renamed to "${next}".`);
    };
    nameInput.addEventListener('change', doRename);
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { doRename(); nameInput.blur(); } });

    const doCenter = () => {
      const nx = parseFloat(body.querySelector('#insp-ocx').value);
      const ny = parseFloat(body.querySelector('#insp-ocy').value);
      const nz = parseFloat(body.querySelector('#insp-ocz').value);
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
      const dx = nx - bb.center[0], dy = ny - bb.center[1], dz = nz - bb.center[2];
      if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(dz) < 1e-6) return;
      pushUndo();
      for (const v of part.verts) { v[0] += dx; v[1] += dy; v[2] += dz; }
      rebuildAll();
      setStatus(`Moved "${part.name}" center to (${nx.toFixed(1)}, ${ny.toFixed(1)}, ${nz.toFixed(1)}).`);
    };
    body.querySelector('#btn-insp-obj-center').addEventListener('click', doCenter);
    ['#insp-ocx', '#insp-ocy', '#insp-ocz'].forEach(sel => {
      body.querySelector(sel).addEventListener('keydown', (e) => { if (e.key === 'Enter') doCenter(); });
    });

    const opRange = body.querySelector('#insp-ref-opacity');
    const opNum = body.querySelector('#insp-ref-opacity-num');
    const setOp = (v) => {
      const clamped = Math.max(0.05, Math.min(1, Number(v) || 0.55));
      part.refImage.opacity = clamped;
      opRange.value = clamped;
      opNum.value = clamped;
      rebuildScene();
    };
    opRange.addEventListener('input', () => setOp(opRange.value));
    opNum.addEventListener('input', () => setOp(opNum.value));

    body.querySelector('#btn-insp-ref-calib').addEventListener('click', () => startRefCalib(part));
    body.querySelector('#btn-insp-ref-view').addEventListener('click', () => {
      if (part.refImage.orient === 'top') setCameraView('top');
      else if (part.refImage.orient === 'front') setCameraView('front');
      else setCameraView('right');
    });
    return;
  }

  // Vertex mode
  if (state.mode === 'vertex') {
    kindEl.textContent = 'Vertex';
    const n = state.selectedVerts.size;
    badgeEl.textContent = n ? `${n} sel` : '';
    if (n === 0) {
      body.innerHTML = '<div class="insp-label">Click a vertex to inspect or edit X / Y / Z.</div>';
      return;
    }
    if (n === 1) {
      const vi = [...state.selectedVerts][0];
      const v = part.verts[vi];
      if (!v) return;
      body.innerHTML = `
        <div class="insp-row"><span class="insp-label">Vertex #${vi}</span><span class="insp-val">${fmtPt(v)}</span></div>
        <div class="insp-xyz">
          <label class="axis-x">X<input type="number" id="insp-vx" step="0.5" value="${Number(v[0].toFixed(2))}" /></label>
          <label class="axis-y">Y<input type="number" id="insp-vy" step="0.5" value="${Number(v[1].toFixed(2))}" /></label>
          <label class="axis-z">Z<input type="number" id="insp-vz" step="0.5" value="${Number(v[2].toFixed(2))}" /></label>
        </div>
        <div class="btn-row"><button class="mini-btn ok" id="btn-insp-v-apply">Set Coords</button></div>`;
      const applyVert = () => {
        const nx = parseFloat(body.querySelector('#insp-vx').value);
        const ny = parseFloat(body.querySelector('#insp-vy').value);
        const nz = parseFloat(body.querySelector('#insp-vz').value);
        if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
        pushUndo();
        part.verts[vi] = [nx, ny, nz];
        if (part.mirror) clampPartToMirrorSide(part);
        rebuildAll();
        setStatus(`Set vertex #${vi} to (${nx.toFixed(2)}, ${ny.toFixed(2)}, ${nz.toFixed(2)}).`);
      };
      body.querySelector('#btn-insp-v-apply').addEventListener('click', applyVert);
      body.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') applyVert();
      }));
      return;
    }
    const c = getSelectionCenter(part, 'vertex', state.selectedVerts);
    body.innerHTML = `
      <div class="insp-row"><span class="insp-label">Selected</span><span class="insp-val">${n} vertices</span></div>
      <div class="insp-row"><span class="insp-label">Center</span><span class="insp-val">${fmtPt(c)}</span></div>`;
    return;
  }

  // Edge mode
  if (state.mode === 'edge') {
    kindEl.textContent = 'Edge';
    const n = state.selectedEdges.size;
    badgeEl.textContent = n ? `${n} sel` : '';
    if (n === 0) {
      body.innerHTML = '<div class="insp-label">Click an edge to inspect or edit its length, midpoint, or endpoints.</div>';
      return;
    }
    if (n === 1) {
      const ek = [...state.selectedEdges][0];
      const [aStr, bStr] = ek.split('-');
      const idxA = Number(aStr), idxB = Number(bStr);
      const va = part.verts[idxA];
      const vb = part.verts[idxB];
      if (!va || !vb) return;
      const len = Math.hypot(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]);
      const mid = [(va[0] + vb[0]) * 0.5, (va[1] + vb[1]) * 0.5, (va[2] + vb[2]) * 0.5];
      body.innerHTML = `
        <div class="insp-input-row">
          <span class="insp-label">Length mm</span>
          <input type="number" id="insp-edge-target" min="0.1" step="0.5" value="${Number(len.toFixed(2))}" />
        </div>
        <div class="btn-row">
          <button class="mini-btn ok" id="btn-insp-edge-len" title="Resize only this edge symmetrically around its midpoint">Set Edge</button>
          <button class="mini-btn accent" id="btn-insp-edge-scale" title="Uniformly scale the whole object from its center so this edge equals Length mm">Scale Object</button>
        </div>
        <div class="insp-row"><span class="insp-label">Midpoint</span></div>
        <div class="insp-xyz">
          <label class="axis-x">X<input type="number" id="insp-emx" step="0.5" value="${Number(mid[0].toFixed(2))}" /></label>
          <label class="axis-y">Y<input type="number" id="insp-emy" step="0.5" value="${Number(mid[1].toFixed(2))}" /></label>
          <label class="axis-z">Z<input type="number" id="insp-emz" step="0.5" value="${Number(mid[2].toFixed(2))}" /></label>
        </div>
        <div class="insp-row"><span class="insp-label">V${aStr}</span></div>
        <div class="insp-xyz">
          <label class="axis-x">X<input type="number" id="insp-vax" step="0.5" value="${Number(va[0].toFixed(2))}" /></label>
          <label class="axis-y">Y<input type="number" id="insp-vay" step="0.5" value="${Number(va[1].toFixed(2))}" /></label>
          <label class="axis-z">Z<input type="number" id="insp-vaz" step="0.5" value="${Number(va[2].toFixed(2))}" /></label>
        </div>
        <div class="insp-row"><span class="insp-label">V${bStr}</span></div>
        <div class="insp-xyz">
          <label class="axis-x">X<input type="number" id="insp-vbx" step="0.5" value="${Number(vb[0].toFixed(2))}" /></label>
          <label class="axis-y">Y<input type="number" id="insp-vby" step="0.5" value="${Number(vb[1].toFixed(2))}" /></label>
          <label class="axis-z">Z<input type="number" id="insp-vbz" step="0.5" value="${Number(vb[2].toFixed(2))}" /></label>
        </div>
        <div class="btn-row"><button class="mini-btn ok" id="btn-insp-edge-verts">Apply Coords</button></div>`;

      const doSetEdgeLen = () => {
        const target = parseFloat(body.querySelector('#insp-edge-target').value);
        if (!Number.isFinite(target) || target <= 0.001) {
          setStatus('Enter a positive length in mm.');
          return;
        }
        const dx = vb[0] - va[0], dy = vb[1] - va[1], dz = vb[2] - va[2];
        const cur = Math.hypot(dx, dy, dz);
        if (cur < 1e-6) return;
        const half = target * 0.5 / cur;
        const mx = (va[0] + vb[0]) * 0.5, my = (va[1] + vb[1]) * 0.5, mz = (va[2] + vb[2]) * 0.5;
        pushUndo();
        part.verts[idxA] = [mx - dx * half, my - dy * half, mz - dz * half];
        part.verts[idxB] = [mx + dx * half, my + dy * half, mz + dz * half];
        if (part.mirror) clampPartToMirrorSide(part);
        rebuildAll();
        setStatus(`Set edge V${aStr}-V${bStr} length to ${target.toFixed(2)} mm.`);
      };
      const doScale = () => {
        const target = parseFloat(body.querySelector('#insp-edge-target').value);
        if (!Number.isFinite(target) || target <= 0) {
          setStatus('Enter a positive target length in mm.');
          return;
        }
        scaleWholePartByEdge(part, ek, target);
      };
      const doApplyMid = () => {
        const nx = parseFloat(body.querySelector('#insp-emx').value);
        const ny = parseFloat(body.querySelector('#insp-emy').value);
        const nz = parseFloat(body.querySelector('#insp-emz').value);
        if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
        const ox = nx - mid[0], oy = ny - mid[1], oz = nz - mid[2];
        pushUndo();
        part.verts[idxA] = [va[0] + ox, va[1] + oy, va[2] + oz];
        part.verts[idxB] = [vb[0] + ox, vb[1] + oy, vb[2] + oz];
        if (part.mirror) clampPartToMirrorSide(part);
        rebuildAll();
        setStatus(`Moved edge V${aStr}-V${bStr} midpoint to (${nx.toFixed(2)}, ${ny.toFixed(2)}, ${nz.toFixed(2)}).`);
      };
      const doApplyVerts = () => {
        const ax = parseFloat(body.querySelector('#insp-vax').value);
        const ay = parseFloat(body.querySelector('#insp-vay').value);
        const az = parseFloat(body.querySelector('#insp-vaz').value);
        const bx = parseFloat(body.querySelector('#insp-vbx').value);
        const by = parseFloat(body.querySelector('#insp-vby').value);
        const bz = parseFloat(body.querySelector('#insp-vbz').value);
        if (![ax, ay, az, bx, by, bz].every(Number.isFinite)) return;
        pushUndo();
        part.verts[idxA] = [ax, ay, az];
        part.verts[idxB] = [bx, by, bz];
        if (part.mirror) clampPartToMirrorSide(part);
        rebuildAll();
        setStatus(`Updated edge endpoints V${aStr} and V${bStr}.`);
      };

      body.querySelector('#btn-insp-edge-len').addEventListener('click', doSetEdgeLen);
      body.querySelector('#btn-insp-edge-scale').addEventListener('click', doScale);
      body.querySelector('#insp-edge-target').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') doSetEdgeLen();
      });
      ['#insp-emx', '#insp-emy', '#insp-emz'].forEach(sel => {
        const el = body.querySelector(sel);
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter') doApplyMid(); });
        el.addEventListener('change', doApplyMid);
      });
      body.querySelector('#btn-insp-edge-verts').addEventListener('click', doApplyVerts);
      ['#insp-vax', '#insp-vay', '#insp-vaz', '#insp-vbx', '#insp-vby', '#insp-vbz'].forEach(sel => {
        body.querySelector(sel).addEventListener('keydown', (e) => { if (e.key === 'Enter') doApplyVerts(); });
      });
      return;
    }
    let totalLen = 0;
    for (const ek of state.selectedEdges) {
      const [aStr, bStr] = ek.split('-');
      const va = part.verts[Number(aStr)];
      const vb = part.verts[Number(bStr)];
      if (va && vb) totalLen += Math.hypot(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]);
    }
    body.innerHTML = `
      <div class="insp-row"><span class="insp-label">Selected</span><span class="insp-val">${n} edges</span></div>
      <div class="insp-row"><span class="insp-label">Total Length</span><span class="insp-val hi">${totalLen.toFixed(2)} mm</span></div>`;
    return;
  }

  // Face mode
  if (state.mode === 'face') {
    kindEl.textContent = 'Face';
    const n = state.selectedFaces.size;
    badgeEl.textContent = n ? `${n} sel` : '';
    if (n === 0) {
      body.innerHTML = '<div class="insp-label">Click a face to inspect area, center, and twist.</div>';
      return;
    }
    if (n === 1) {
      const fi = [...state.selectedFaces][0];
      const f = part.faces[fi];
      if (!f) return;
      const area = computeFaceArea(part, fi);
      const center = computeFaceCenter(part, fi);
      const twist = computeFaceNonPlanarity(part, fi);
      body.innerHTML = `
        <div class="insp-row"><span class="insp-label">Face #${fi}</span><span class="insp-val">${f.length}-gon</span></div>
        <div class="insp-row"><span class="insp-label">Area</span><span class="insp-val hi">${area.toFixed(1)} mm²</span></div>
        <div class="insp-row"><span class="insp-label">Center</span><span class="insp-val">${fmtPt(center)}</span></div>
        <div class="insp-row"><span class="insp-label">Twist</span><span class="insp-val">${twist.toFixed(2)} mm</span></div>`;
      return;
    }
    let totalArea = 0;
    for (const fi of state.selectedFaces) totalArea += computeFaceArea(part, fi);
    body.innerHTML = `
      <div class="insp-row"><span class="insp-label">Selected</span><span class="insp-val">${n} faces</span></div>
      <div class="insp-row"><span class="insp-label">Total Area</span><span class="insp-val hi">${totalArea.toFixed(1)} mm²</span></div>`;
    return;
  }

  // Object (or Knife/Line) default
  kindEl.textContent = 'Object';
  badgeEl.textContent = part.name;
  const bb = getBoundingBox(part);
  const sx = bb.max[0] - bb.min[0];
  const sy = bb.max[1] - bb.min[1];
  const sz = bb.max[2] - bb.min[2];
  const safeName = String(part.name || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  body.innerHTML = `
    <div class="insp-input-row">
      <span class="insp-label">Name</span>
      <input type="text" id="insp-obj-name" value="${safeName}" />
    </div>
    <div class="insp-row"><span class="insp-label">Size (X×Y×Z)</span><span class="insp-val hi">${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)} mm</span></div>
    <div class="insp-row"><span class="insp-label">Center</span></div>
    <div class="insp-xyz">
      <label class="axis-x">X<input type="number" id="insp-ocx" step="0.5" value="${Number(bb.center[0].toFixed(2))}" /></label>
      <label class="axis-y">Y<input type="number" id="insp-ocy" step="0.5" value="${Number(bb.center[1].toFixed(2))}" /></label>
      <label class="axis-z">Z<input type="number" id="insp-ocz" step="0.5" value="${Number(bb.center[2].toFixed(2))}" /></label>
    </div>
    <div class="btn-row"><button class="mini-btn ok" id="btn-insp-obj-center">Set Center</button></div>
    <div class="insp-row"><span class="insp-label">Topology</span><span class="insp-val">${part.verts.length}v / ${part.faces.length}f</span></div>`;

  const nameInput = body.querySelector('#insp-obj-name');
  const doRename = () => {
    const next = nameInput.value.trim();
    if (!next || next === part.name) {
      nameInput.value = part.name;
      return;
    }
    pushUndo();
    part.name = next;
    rebuildUI();
    setStatus(`Renamed object to "${next}".`);
  };
  nameInput.addEventListener('change', doRename);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doRename();
    }
  });

  const doApplyCenter = () => {
    const nx = parseFloat(body.querySelector('#insp-ocx').value);
    const ny = parseFloat(body.querySelector('#insp-ocy').value);
    const nz = parseFloat(body.querySelector('#insp-ocz').value);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
    const dx = nx - bb.center[0];
    const dy = ny - bb.center[1];
    const dz = nz - bb.center[2];
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(dz) < 1e-6) return;
    pushUndo();
    for (let i = 0; i < part.verts.length; i++) {
      part.verts[i] = [part.verts[i][0] + dx, part.verts[i][1] + dy, part.verts[i][2] + dz];
    }
    if (part.mirror) clampPartToMirrorSide(part);
    rebuildAll();
    setStatus(`Moved "${part.name}" center to (${nx.toFixed(2)}, ${ny.toFixed(2)}, ${nz.toFixed(2)}).`);
  };
  body.querySelector('#btn-insp-obj-center').addEventListener('click', doApplyCenter);
  ['#insp-ocx', '#insp-ocy', '#insp-ocz'].forEach(sel => {
    const el = body.querySelector(sel);
    el.addEventListener('change', doApplyCenter);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doApplyCenter(); } });
  });
}

function rebuildAll() {
  rebuildUI();
  updateUVPanel();
  rebuildScene();
}

// ---------- Snapping ----------
function updateSnapIndicator() {
  const el = document.getElementById('snap-indicator');
  if (!el) return;
  const snapGrid = document.getElementById('snap-grid').checked;
  const gridStep = Math.max(1, parseFloat(document.getElementById('grid-step').value) || 10);
  const snapFace = document.getElementById('snap-face').checked;
  const snapVert = document.getElementById('snap-vert').checked;
  const snapMid = document.getElementById('snap-mid')?.checked ?? false;
  const parts = [];
  if (snapGrid) parts.push(`Grid ${gridStep}mm`);
  if (snapFace) parts.push('Face');
  if (snapVert) parts.push('Intersect');
  if (snapMid) parts.push('Midpoint');
  el.textContent = parts.length ? `Snap: ${parts.join(' · ')}` : 'Snap: Off';
}

['snap-grid', 'snap-face', 'snap-vert', 'snap-mid'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', updateSnapIndicator);
});
const gridStepInput = document.getElementById('grid-step');
if (gridStepInput) {
  const onGridStepChange = () => {
    rebuildGridHelper();
    updateSnapIndicator();
  };
  gridStepInput.addEventListener('input', onGridStepChange);
  gridStepInput.addEventListener('change', onGridStepChange);
}
updateSnapIndicator();

function getEdgeFaceIntersections() {
  if (cachedIntersections) return cachedIntersections;
  const edges = [];
  const tris = [];
  for (const part of state.parts) {
    if (!part.visible) continue;
    const ev = evaluateMirroredPart(part);
    const seenEdges = new Set();
    for (let fi = 0; fi < ev.faces.length; fi++) {
      const f = ev.faces[fi];
      if (f.length < 3) continue;
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const ek = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (!seenEdges.has(ek)) {
          seenEdges.add(ek);
          const va = ev.verts[a], vb = ev.verts[b];
          edges.push({
            ax: va[0], ay: va[1], az: va[2],
            bx: vb[0], by: vb[1], bz: vb[2],
            minX: Math.min(va[0], vb[0]), maxX: Math.max(va[0], vb[0]),
            minY: Math.min(va[1], vb[1]), maxY: Math.max(va[1], vb[1]),
            minZ: Math.min(va[2], vb[2]), maxZ: Math.max(va[2], vb[2]),
          });
        }
      }
      const v0 = ev.verts[f[0]];
      for (let i = 1; i < f.length - 1; i++) {
        const v1 = ev.verts[f[i]], v2 = ev.verts[f[i + 1]];
        tris.push({
          v0, v1, v2,
          minX: Math.min(v0[0], v1[0], v2[0]), maxX: Math.max(v0[0], v1[0], v2[0]),
          minY: Math.min(v0[1], v1[1], v2[1]), maxY: Math.max(v0[1], v1[1], v2[1]),
          minZ: Math.min(v0[2], v1[2], v2[2]), maxZ: Math.max(v0[2], v1[2], v2[2]),
        });
      }
    }
  }

  const pts = [];
  const EPS = 1e-6;
  const T_EPS = 1e-4;
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    const dx = e.bx - e.ax, dy = e.by - e.ay, dz = e.bz - e.az;
    for (let ti = 0; ti < tris.length; ti++) {
      const tr = tris[ti];
      if (e.maxX < tr.minX - 1e-4 || e.minX > tr.maxX + 1e-4 ||
          e.maxY < tr.minY - 1e-4 || e.minY > tr.maxY + 1e-4 ||
          e.maxZ < tr.minZ - 1e-4 || e.minZ > tr.maxZ + 1e-4) continue;

      const v0 = tr.v0, v1 = tr.v1, v2 = tr.v2;
      const e1x = v1[0] - v0[0], e1y = v1[1] - v0[1], e1z = v1[2] - v0[2];
      const e2x = v2[0] - v0[0], e2y = v2[1] - v0[1], e2z = v2[2] - v0[2];

      const hx = dy * e2z - dz * e2y;
      const hy = dz * e2x - dx * e2z;
      const hz = dx * e2y - dy * e2x;
      const det = e1x * hx + e1y * hy + e1z * hz;
      if (Math.abs(det) < EPS) continue;

      const invDet = 1 / det;
      const sx = e.ax - v0[0], sy = e.ay - v0[1], sz = e.az - v0[2];
      const u = invDet * (sx * hx + sy * hy + sz * hz);
      if (u < -1e-4 || u > 1 + 1e-4) continue;

      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = invDet * (dx * qx + dy * qy + dz * qz);
      if (v < -1e-4 || u + v > 1 + 1e-4) continue;

      const t = invDet * (e2x * qx + e2y * qy + e2z * qz);
      if (t <= T_EPS || t >= 1 - T_EPS) continue;

      const ix = e.ax + dx * t, iy = e.ay + dy * t, iz = e.az + dz * t;
      let dup = false;
      for (let k = 0; k < pts.length; k++) {
        const p = pts[k];
        if (Math.abs(p[0] - ix) < 0.02 && Math.abs(p[1] - iy) < 0.02 && Math.abs(p[2] - iz) < 0.02) {
          dup = true;
          break;
        }
      }
      if (!dup) pts.push([ix, iy, iz]);
    }
  }
  cachedIntersections = pts;
  return pts;
}

function getSnappedPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const mouseX = event.clientX - rect.left;
  const mouseY = event.clientY - rect.top;
  mouseNDC.x = (mouseX / rect.width) * 2 - 1;
  mouseNDC.y = -(mouseY / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouseNDC, camera);

  const snapGrid = document.getElementById('snap-grid').checked;
  const gridStep = Math.max(1, parseFloat(document.getElementById('grid-step').value) || 10);
  const snapFace = document.getElementById('snap-face').checked;
  const snapVert = document.getElementById('snap-vert').checked;
  const snapMid = document.getElementById('snap-mid')?.checked ?? false;

  // Optional single-plane lock for Line Tool or Knife Tool (active after first point is placed)
  let lockPlaneAxis = null; // 'x' | 'y' | 'z' (the coordinate held constant)
  let lockPlaneVal = 0;
  let lockPlaneObj = null;
  let lockPlaneTag = '';
  const lineLockOn = state.mode === 'line'
    && state.linePoints.length >= 1
    && !!document.getElementById('line-plane-lock')?.checked;
  const knifeLockOn = state.mode === 'knife'
    && state.knifePoints.length >= 1
    && !!document.getElementById('knife-plane-lock')?.checked;
  if (lineLockOn || knifeLockOn) {
    const p0 = lineLockOn ? state.linePoints[0] : state.knifePoints[0].pos;
    let mode = document.getElementById(lineLockOn ? 'line-plane-axis' : 'knife-plane-axis')?.value || 'auto';
    if (mode === 'auto') {
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
      if (ay >= ax && ay >= az) mode = 'xz';
      else if (az >= ax && az >= ay) mode = 'xy';
      else mode = 'yz';
    }
    if (mode === 'xz') {
      lockPlaneAxis = 'y';
      lockPlaneVal = p0[1];
      lockPlaneObj = new THREE.Plane(new THREE.Vector3(0, 1, 0), -p0[1]);
      lockPlaneTag = `Plane XZ (Y=${p0[1].toFixed(1)})`;
    } else if (mode === 'xy') {
      lockPlaneAxis = 'z';
      lockPlaneVal = p0[2];
      lockPlaneObj = new THREE.Plane(new THREE.Vector3(0, 0, 1), -p0[2]);
      lockPlaneTag = `Plane XY (Z=${p0[2].toFixed(1)})`;
    } else {
      lockPlaneAxis = 'x';
      lockPlaneVal = p0[0];
      lockPlaneObj = new THREE.Plane(new THREE.Vector3(1, 0, 0), -p0[0]);
      lockPlaneTag = `Plane YZ (X=${p0[0].toFixed(1)})`;
    }
  }

  let pt = null;
  let snapLabel = 'Free';

  // 1. Screen-space Vertex / Intersection / Edge Midpoint / Face Center snap
  //    (works even on silhouette edges, elevated verts, ortho views, and across objects)
  if (snapVert || snapMid) {
    const SNAP_PX = 16;
    const proj = new THREE.Vector3();
    let bestScore = Infinity;
    let bestZ = Infinity;
    let bestPt = null;
    let bestKind = null;
    const tryScreenSnap = (x, y, z, kind, bonusPx = 0) => {
      proj.set(x, y, z).project(camera);
      if (proj.z < -1 || proj.z > 1) return;
      const sx = (proj.x * 0.5 + 0.5) * rect.width;
      const sy = (-proj.y * 0.5 + 0.5) * rect.height;
      const px = Math.hypot(sx - mouseX, sy - mouseY);
      if (px > SNAP_PX) return;
      const score = px - bonusPx;
      if (score < bestScore - 1.5 || (Math.abs(score - bestScore) <= 1.5 && proj.z < bestZ)) {
        bestScore = score;
        bestZ = proj.z;
        bestPt = [x, y, z];
        bestKind = kind;
      }
    };

    // Edge-face intersections (works both across separate objects and within a combined object)
    if (snapVert) {
      const interPts = getEdgeFaceIntersections();
      for (let i = 0; i < interPts.length; i++) {
        const ip = interPts[i];
        tryScreenSnap(ip[0], ip[1], ip[2], 'Intersection', 3.5);
      }
    }

    for (const part of state.parts) {
      if (!part.visible) continue;
      const ev = evaluateMirroredPart(part);
      // Existing vertices (high priority)
      if (snapVert) {
        for (const v of ev.verts) {
          tryScreenSnap(v[0], v[1], v[2], 'Vertex', 3.0);
        }
      }
      // Edge midpoints & face centers
      const seenEdges = new Set();
      for (let fi = 0; fi < ev.faces.length; fi++) {
        const f = ev.faces[fi];
        let fx = 0, fy = 0, fz = 0;
        for (let i = 0; i < f.length; i++) {
          const a = f[i], b = f[(i + 1) % f.length];
          const va = ev.verts[a], vb = ev.verts[b];
          fx += va[0]; fy += va[1]; fz += va[2];
          if (snapMid) {
            const ek = a < b ? `${a}-${b}` : `${b}-${a}`;
            if (!seenEdges.has(ek)) {
              seenEdges.add(ek);
              tryScreenSnap((va[0] + vb[0]) * 0.5, (va[1] + vb[1]) * 0.5, (va[2] + vb[2]) * 0.5, 'Edge Midpoint', 1.0);
            }
          }
        }
        if (snapVert && f.length > 0) {
          tryScreenSnap(fx / f.length, fy / f.length, fz / f.length, 'Face Center', 0);
        }
      }
    }
    if (bestPt) {
      pt = new THREE.Vector3(bestPt[0], bestPt[1], bestPt[2]);
      snapLabel = bestKind;
      if (lockPlaneAxis) {
        pt[lockPlaneAxis] = lockPlaneVal;
        snapLabel = `${bestKind} → ${lockPlaneTag}`;
      }
    }
  }

  // 2. If Plane Lock is active, intersect the locked plane directly (skipping arbitrary 3D faces/ground)
  if (!pt && lockPlaneObj) {
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(lockPlaneObj, hit)) {
      pt = hit;
      pt[lockPlaneAxis] = lockPlaneVal;
      snapLabel = lockPlaneTag;
    }
  }

  // 2b. Face hit (if not snapped to vertex/intersection/midpoint/face center)
  if (!pt && snapFace && pickMeshes.length > 0) {
    const hits = raycaster.intersectObjects(pickMeshes.map(pm => pm.mesh), false);
    if (hits.length > 0) {
      pt = hits[0].point.clone();
      snapLabel = 'Face';
    }
  }

  // 3. Ground plane fallback
  if (!pt) {
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(groundPlane, hit)) {
      pt = hit;
      snapLabel = 'Ground';
    }
  }
  if (!pt) return null;

  // 4. Grid snap (if not snapped to vertex/intersection/midpoint/face center)
  const snappedToGeom = snapLabel.startsWith('Vertex') || snapLabel.startsWith('Intersection')
    || snapLabel.startsWith('Edge Midpoint') || snapLabel.startsWith('Face Center');
  if (snapGrid && !snappedToGeom) {
    if (lockPlaneAxis !== 'x') pt.x = Math.round(pt.x / gridStep) * gridStep;
    if (lockPlaneAxis !== 'y') pt.y = Math.round(pt.y / gridStep) * gridStep;
    if (lockPlaneAxis !== 'z') pt.z = Math.round(pt.z / gridStep) * gridStep;
    snapLabel += ` + Grid ${gridStep}mm`;
  }

  document.getElementById('snap-indicator').textContent = `Snap: ${snapLabel} (${pt.x.toFixed(0)}, ${pt.y.toFixed(0)}, ${pt.z.toFixed(0)})`;
  return pt;
}

// ---------- Global Slider Resolution ----------
const SLIDER_PRESETS = {
  coarse: { label: '10mm',   moveRange: 1000, moveStep: 10,   faceRange: 600, faceStep: 10,   scaleMin: 0.05, scaleMax: 10, scaleStep: 0.1,   rotRange: 180, rotStep: 5,   loopStep: 5,    expandToModel: true },
  normal: { label: '1mm',    moveRange: 300,  moveStep: 1,    faceRange: 150, faceStep: 1,    scaleMin: 0.05, scaleMax: 6,  scaleStep: 0.05,  rotRange: 180, rotStep: 1,   loopStep: 1,    expandToModel: false },
  fine:   { label: '0.25mm', moveRange: 50,   moveStep: 0.25, faceRange: 30,  faceStep: 0.25, scaleMin: 0.2,  scaleMax: 3,  scaleStep: 0.01,  rotRange: 45,  rotStep: 0.5, loopStep: 0.5,  expandToModel: false },
  ultra:  { label: '0.1mm',  moveRange: 10,   moveStep: 0.1,  faceRange: 10,  faceStep: 0.1,  scaleMin: 0.5,  scaleMax: 2,  scaleStep: 0.005, rotRange: 15,  rotStep: 0.1, loopStep: 0.25, expandToModel: false }
};

function getEffectiveMoveRange(baseRange, expandToModel) {
  if (!expandToModel) return baseRange;
  const part = getActivePart();
  if (!part || !part.verts.length) return baseRange;
  const bb = getBoundingBox(part);
  const maxDim = Math.max(
    bb.max[0] - bb.min[0],
    bb.max[1] - bb.min[1],
    bb.max[2] - bb.min[2]
  );
  // In Coarse mode, always allow sliding well beyond the object's size
  return Math.max(baseRange, Math.ceil((maxDim * 2) / 50) * 50);
}

function setSliderWindow(sl, num, range, step) {
  const cur = parseFloat(num.value) || 0;
  // If an active edit is already beyond ±range, center the fine window around it
  const center = Math.abs(cur) > range ? cur : 0;
  sl.min = +(center - range).toFixed(4);
  sl.max = +(center + range).toFixed(4);
  sl.step = step;
  sl.value = cur;
  num.step = step;
}

function applySliderResolution(presetKey, silent = false) {
  const p = SLIDER_PRESETS[presetKey] || SLIDER_PRESETS.normal;
  state.sliderRes = presetKey;
  document.getElementById('res-badge').textContent = p.label;
  document.querySelectorAll('#slider-res-group .res-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.res === presetKey);
  });

  const moveRange = getEffectiveMoveRange(p.moveRange, p.expandToModel);
  const faceRange = getEffectiveMoveRange(p.faceRange, p.expandToModel);

  for (const k of ['tx', 'ty', 'tz']) {
    const sl = document.getElementById('sl-' + k);
    const num = document.getElementById('num-' + k);
    setSliderWindow(sl, num, moveRange, p.moveStep);
  }
  for (const k of ['sa', 'sx', 'sy', 'sz']) {
    const sl = document.getElementById('sl-' + k);
    const num = document.getElementById('num-' + k);
    sl.min = p.scaleMin; sl.max = p.scaleMax; sl.step = p.scaleStep;
    num.step = p.scaleStep;
  }
  const slRot = document.getElementById('sl-rot-angle');
  const numRot = document.getElementById('num-rot-angle');
  setSliderWindow(slRot, numRot, p.rotRange, p.rotStep);

  const slFd = document.getElementById('sl-face-dist');
  const numFd = document.getElementById('num-face-dist');
  setSliderWindow(slFd, numFd, faceRange, p.faceStep);

  const slLp = document.getElementById('sl-loop-pos');
  const numLp = document.getElementById('num-loop-pos');
  slLp.step = p.loopStep; numLp.step = p.loopStep;

  if (!silent) {
    setStatus(`Slider resolution: ${presetKey.toUpperCase()} (step ${p.label}, move ±${moveRange}mm, rot ±${p.rotRange}°).`);
  }
}

document.querySelectorAll('#slider-res-group .res-btn').forEach(btn => {
  btn.addEventListener('click', () => applySliderResolution(btn.dataset.res));
});

// ---------- Transform Sliders (Live Preview + Apply/Cancel) ----------
const XF_KEYS = ['tx', 'ty', 'tz', 'sa', 'sx', 'sy', 'sz'];

function syncTransformButtons() {
  const active = !!state.xfBasePart;
  document.getElementById('btn-xf-commit').disabled = !active;
  document.getElementById('btn-xf-reset').disabled = !active;
  document.getElementById('xf-status').textContent = active ? 'Preview' : '';
}

function resetTransformSliders() {
  state.xfBasePart = null;
  state.xf = { tx: 0, ty: 0, tz: 0, sa: 1, sx: 1, sy: 1, sz: 1 };
  for (const k of XF_KEYS) {
    document.getElementById('sl-' + k).value = state.xf[k];
    document.getElementById('num-' + k).value = state.xf[k];
  }
  syncTransformButtons();
}

function getCurrentSelectionSet() {
  if (state.mode === 'face') return state.selectedFaces;
  if (state.mode === 'edge') return state.selectedEdges;
  if (state.mode === 'vertex') return state.selectedVerts;
  return new Set();
}

function applyTransformPreview() {
  if (state.faceOp) cancelFaceOp(true);
  if (state.rotOp) cancelRotOp(true);
  const targetParts = state.mode === 'object'
    ? getSelectedParts()
    : (getActivePart() ? [getActivePart()] : []);
  if (!targetParts.length) return;
  if (!state.xfBaseParts || !state.xfBaseParts.length) {
    state.xfBaseParts = targetParts.map(p => clonePart(p));
    state.xfBasePart = state.xfBaseParts[0];
  }
  const sel = getCurrentSelectionSet();

  let sharedPivot = null;
  if (state.mode === 'object' && state.xfBaseParts.length > 1) {
    let cx = 0, cy = 0, cz = 0, n = 0;
    for (const bp of state.xfBaseParts) {
      for (const v of bp.verts) {
        cx += v[0]; cy += v[1]; cz += v[2]; n++;
      }
    }
    if (n > 0) sharedPivot = [cx / n, cy / n, cz / n];
  }

  for (const bp of state.xfBaseParts) {
    const xfMode = bp.refImage ? 'object' : state.mode;
    const updated = applyTransformToSelection(bp, xfMode, sel, state.xf, sharedPivot);
    clampPartToMirrorSide(updated);
    const idx = state.parts.findIndex(p => p.id === bp.id);
    if (idx >= 0) state.parts[idx] = updated;
  }
  syncTransformButtons();
  rebuildScene();
}

function commitTransformIfDirty() {
  if (state.faceOp) cancelFaceOp(true);
  if (state.rotOp) cancelRotOp(true);
  if (state.xfBaseParts && state.xfBaseParts.length) {
    const finals = [];
    for (const bp of state.xfBaseParts) {
      const idx = state.parts.findIndex(p => p.id === bp.id);
      if (idx >= 0) {
        finals.push({ idx, part: state.parts[idx] });
        state.parts[idx] = bp;
      }
    }
    if (finals.length) {
      pushUndo();
      for (const f of finals) state.parts[f.idx] = f.part;
    }
    state.xfBaseParts = null;
    state.xfBasePart = null;
    resetTransformSliders();
    rebuildAll();
    return true;
  }
  return false;
}

function cancelTransform(silent = false) {
  if (state.xfBaseParts && state.xfBaseParts.length) {
    for (const bp of state.xfBaseParts) {
      const idx = state.parts.findIndex(p => p.id === bp.id);
      if (idx >= 0) state.parts[idx] = clonePart(bp);
    }
    state.xfBaseParts = null;
    state.xfBasePart = null;
  }
  resetTransformSliders();
  rebuildScene();
  if (!silent) setStatus('Transform cancelled.');
}

for (const k of XF_KEYS) {
  const sl = document.getElementById('sl-' + k);
  const num = document.getElementById('num-' + k);
  const onChange = (val) => {
    const v = parseFloat(val);
    if (isNaN(v)) return;
    state.xf[k] = v;
    if (v > parseFloat(sl.max)) sl.max = v;
    if (v < parseFloat(sl.min)) sl.min = v;
    sl.value = v;
    num.value = v;
    applyTransformPreview();
  };
  sl.addEventListener('input', () => onChange(sl.value));
  num.addEventListener('change', () => onChange(num.value));
}

document.getElementById('btn-xf-commit').addEventListener('click', () => {
  if (commitTransformIfDirty()) setStatus('Transform applied.');
});

document.getElementById('btn-xf-reset').addEventListener('click', () => {
  cancelTransform(false);
});

// ---------- Rotate Operation (Pivot + Axis + Live Preview + Apply/Cancel) ----------
const btnRotStart = document.getElementById('btn-rot-start');
const btnRotPickPivot = document.getElementById('btn-rot-pick-pivot');
const btnRotCenterPivot = document.getElementById('btn-rot-center-pivot');
const rotPivotText = document.getElementById('rot-pivot-text');
const rotAxisBtns = document.querySelectorAll('#rot-axis-group .axis-btn');
const rotAngleLabel = document.getElementById('rot-angle-label');
const slRotAngle = document.getElementById('sl-rot-angle');
const numRotAngle = document.getElementById('num-rot-angle');
const btnRotApply = document.getElementById('btn-rot-apply');
const btnRotCancel = document.getElementById('btn-rot-cancel');
const rotStatus = document.getElementById('rot-status');

function updateRotGizmo() {
  const op = state.rotOp;
  if (!op) {
    rotGizmoGroup.visible = false;
    return;
  }
  rotGizmoGroup.visible = true;
  rotGizmoGroup.position.set(op.pivot[0], op.pivot[1], op.pivot[2]);
  rotAxisBar.material.color.setHex(AXIS_COLORS[op.axis] || AXIS_COLORS.y);
  rotAxisBar.rotation.set(0, 0, 0);
  if (op.axis === 'x') rotAxisBar.rotation.z = -Math.PI / 2;
  else if (op.axis === 'z') rotAxisBar.rotation.x = Math.PI / 2;
}

function syncRotOpUI() {
  const op = state.rotOp;
  const active = !!op;
  btnRotStart.classList.toggle('active-op', active);
  btnRotPickPivot.disabled = !active;
  btnRotPickPivot.classList.toggle('active-op', !!(op && op.pickingPivot));
  btnRotCenterPivot.disabled = !active;
  rotAxisBtns.forEach(b => {
    b.disabled = !active;
    b.classList.toggle('active', active ? b.dataset.axis === op.axis : b.dataset.axis === 'y');
  });
  slRotAngle.disabled = !active;
  numRotAngle.disabled = !active;
  btnRotApply.disabled = !active;
  btnRotCancel.disabled = !active;

  const axis = active ? op.axis : 'y';
  rotAngleLabel.className = 'axis-' + axis;
  rotStatus.textContent = active ? (op.pickingPivot ? 'Pick Pivot' : `Axis ${op.axis.toUpperCase()}`) : '';
  rotPivotText.textContent = active
    ? `Pivot: (${op.pivot[0].toFixed(1)}, ${op.pivot[1].toFixed(1)}, ${op.pivot[2].toFixed(1)})`
    : 'Pivot: —';
  updateRotGizmo();
}

function startRotOp() {
  if (state.xfBasePart) commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp(true);
  if (state.rotOp) cancelRotOp(true);

  const part = getActivePart();
  if (!part) {
    setStatus('Select an object, face, edge, or vertex first, then click Rotate.');
    return;
  }
  const sel = getCurrentSelectionSet();
  if (state.mode !== 'object' && sel.size === 0) {
    setStatus(`Select at least one ${state.mode} first, then click Rotate.`);
    return;
  }
  const pivot = getSelectionCenter(part, state.mode, sel);
  state.rotOp = {
    partId: part.id,
    basePart: clonePart(part),
    mode: state.mode,
    sel: [...sel],
    pivot,
    axis: 'y',
    angle: 0,
    pickingPivot: true
  };
  slRotAngle.value = 0;
  numRotAngle.value = 0;
  snapMarker.visible = true;
  syncRotOpUI();
  setStatus('Rotate active — click a pivot point in 3D view (or use Center), choose X/Y/Z axis, slide Angle, then Apply.');
}

function updateRotPreview(angle) {
  const op = state.rotOp;
  if (!op) return;
  op.angle = angle;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx < 0) return;
  state.parts[idx] = clampPartToMirrorSide(rotateSelection(op.basePart, op.mode, op.sel, op.pivot, op.axis, angle));
  rebuildScene();
}

function applyRotOp() {
  const op = state.rotOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx >= 0 && Math.abs(op.angle) >= 1e-4) {
    const finalPart = state.parts[idx];
    state.parts[idx] = op.basePart;
    pushUndo();
    state.parts[idx] = finalPart;
    const msg = `Rotated ${op.mode} by ${op.angle}° around ${op.axis.toUpperCase()} axis.`;
    state.rotOp = null;
    slRotAngle.value = 0;
    numRotAngle.value = 0;
    snapMarker.visible = (state.mode === 'line');
    syncRotOpUI();
    rebuildAll();
    setStatus(msg);
  } else {
    cancelRotOp(false);
  }
}

function cancelRotOp(silent = false) {
  const op = state.rotOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx >= 0) state.parts[idx] = clonePart(op.basePart);
  state.rotOp = null;
  slRotAngle.value = 0;
  numRotAngle.value = 0;
  snapMarker.visible = (state.mode === 'line');
  syncRotOpUI();
  rebuildScene();
  if (!silent) setStatus('Rotate cancelled.');
}

btnRotStart.addEventListener('click', startRotOp);
btnRotPickPivot.addEventListener('click', () => {
  if (!state.rotOp) return;
  state.rotOp.pickingPivot = !state.rotOp.pickingPivot;
  snapMarker.visible = state.rotOp.pickingPivot;
  syncRotOpUI();
  if (state.rotOp.pickingPivot) setStatus('Click a point in the 3D view to place the rotation pivot.');
});
btnRotCenterPivot.addEventListener('click', () => {
  if (!state.rotOp) return;
  state.rotOp.pivot = getSelectionCenter(state.rotOp.basePart, state.rotOp.mode, state.rotOp.sel);
  state.rotOp.pickingPivot = false;
  snapMarker.visible = false;
  syncRotOpUI();
  updateRotPreview(state.rotOp.angle);
  setStatus('Rotation pivot reset to selection center.');
});
rotAxisBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    if (!state.rotOp) return;
    state.rotOp.axis = btn.dataset.axis;
    state.rotOp.pickingPivot = false;
    snapMarker.visible = false;
    syncRotOpUI();
    updateRotPreview(state.rotOp.angle);
  });
});
slRotAngle.addEventListener('input', () => {
  const v = parseFloat(slRotAngle.value);
  if (isNaN(v)) return;
  numRotAngle.value = v;
  if (state.rotOp) state.rotOp.pickingPivot = false;
  updateRotPreview(v);
});
numRotAngle.addEventListener('change', () => {
  const v = parseFloat(numRotAngle.value);
  if (isNaN(v)) return;
  slRotAngle.value = v;
  if (state.rotOp) state.rotOp.pickingPivot = false;
  updateRotPreview(v);
});
btnRotApply.addEventListener('click', applyRotOp);
btnRotCancel.addEventListener('click', () => cancelRotOp(false));

// ---------- Face Push/Pull & Extrude (Live Preview + Apply/Cancel) ----------
const slFaceDist = document.getElementById('sl-face-dist');
const numFaceDist = document.getElementById('num-face-dist');
const btnPushPull = document.getElementById('btn-pushpull');
const btnExtrude = document.getElementById('btn-extrude');
const btnInset = document.getElementById('btn-inset');
const btnFaceApply = document.getElementById('btn-face-apply');
const btnFaceCancel = document.getElementById('btn-face-cancel');
const faceOpStatus = document.getElementById('face-op-status');

function syncFaceOpUI() {
  const op = state.faceOp;
  const active = !!op;
  slFaceDist.disabled = !active;
  numFaceDist.disabled = !active;
  btnFaceApply.disabled = !active;
  btnFaceCancel.disabled = !active;
  btnPushPull.classList.toggle('active-op', active && op.type === 'pushpull');
  btnExtrude.classList.toggle('active-op', active && op.type === 'extrude');
  btnInset.classList.toggle('active-op', active && op.type === 'inset');
  faceOpStatus.textContent = active
    ? (op.type === 'extrude' ? 'Extruding' : op.type === 'inset' ? 'Insetting' : 'Push/Pull')
    : '';
}

function startFaceOp(type) {
  if (state.xfBasePart) commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp(true);
  if (state.stampOp) cancelStampOp(true);

  const part = getActivePart();
  if (!part || state.selectedFaces.size === 0) {
    setStatus('Select a face first (Face mode), then click Push/Pull, Extrude, or Inset.');
    return;
  }

  state.faceOp = {
    type,
    partId: part.id,
    basePart: clonePart(part),
    faces: [...state.selectedFaces],
    dist: 0
  };
  slFaceDist.value = 0;
  numFaceDist.value = 0;
  syncFaceOpUI();
  const label = type === 'extrude' ? 'Extrude Face' : type === 'inset' ? 'Inset Face' : 'Push/Pull';
  setStatus(`${label} active — move Distance slider, then click Apply (Enter) or Cancel (Esc).`);
}

function updateFaceOpPreview(dist) {
  const op = state.faceOp;
  if (!op) return;
  op.dist = dist;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx < 0) return;

  const previewPart = clonePart(op.basePart);
  if (Math.abs(dist) >= 1e-4) {
    for (const fi of op.faces) {
      if (op.type === 'extrude') extrudeFace(previewPart, fi, dist);
      else if (op.type === 'inset') insetFace(previewPart, fi, Math.abs(dist));
      else pushPullFace(previewPart, fi, dist);
    }
    clampPartToMirrorSide(previewPart);
  }
  state.parts[idx] = previewPart;
  rebuildScene();
}

function applyFaceOp() {
  const op = state.faceOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx >= 0 && Math.abs(op.dist) >= 1e-4) {
    const finalPart = state.parts[idx];
    state.parts[idx] = op.basePart;
    pushUndo();
    state.parts[idx] = finalPart;
    const label = op.type === 'extrude' ? 'Extruded' : op.type === 'inset' ? 'Inset' : 'Push/Pulled';
    state.faceOp = null;
    slFaceDist.value = 0;
    numFaceDist.value = 0;
    syncFaceOpUI();
    rebuildAll();
    setStatus(`${label} ${op.faces.length} face(s) by ${op.dist}mm.`);
  } else {
    cancelFaceOp(false);
  }
}

function cancelFaceOp(silent = false) {
  const op = state.faceOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx >= 0) state.parts[idx] = clonePart(op.basePart);
  state.faceOp = null;
  slFaceDist.value = 0;
  numFaceDist.value = 0;
  syncFaceOpUI();
  rebuildScene();
  if (!silent) setStatus('Face operation cancelled.');
}

slFaceDist.addEventListener('input', () => {
  const v = parseFloat(slFaceDist.value);
  if (isNaN(v)) return;
  numFaceDist.value = v;
  updateFaceOpPreview(v);
});

numFaceDist.addEventListener('change', () => {
  const v = parseFloat(numFaceDist.value);
  if (isNaN(v)) return;
  slFaceDist.value = v;
  updateFaceOpPreview(v);
});

btnPushPull.addEventListener('click', () => startFaceOp('pushpull'));
btnExtrude.addEventListener('click', () => startFaceOp('extrude'));
btnInset.addEventListener('click', () => startFaceOp('inset'));
btnFaceApply.addEventListener('click', applyFaceOp);
btnFaceCancel.addEventListener('click', () => cancelFaceOp(false));

// ---------- Stamp Shape on Face ----------
const selStampShape = document.getElementById('stamp-shape');
const btnStampStart = document.getElementById('btn-stamp-start');
const btnStampApply = document.getElementById('btn-stamp-apply');
const btnStampCancel = document.getElementById('btn-stamp-cancel');
const stampStatus = document.getElementById('stamp-status');
const stampSidesRow = document.getElementById('stamp-sides-row');
const stampSliders = {
  w: [document.getElementById('sl-stamp-w'), document.getElementById('num-stamp-w')],
  h: [document.getElementById('sl-stamp-h'), document.getElementById('num-stamp-h')],
  u: [document.getElementById('sl-stamp-u'), document.getElementById('num-stamp-u')],
  v: [document.getElementById('sl-stamp-v'), document.getElementById('num-stamp-v')],
  sides: [document.getElementById('sl-stamp-sides'), document.getElementById('num-stamp-sides')]
};

const CUSTOM_STAMPS_KEY = 'lopo-custom-stamps';

function loadCustomStamps() {
  try {
    const raw = localStorage.getItem(CUSTOM_STAMPS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomStamps(stamps) {
  try {
    localStorage.setItem(CUSTOM_STAMPS_KEY, JSON.stringify(stamps));
  } catch { /* ignore storage errors */ }
}

function isTopView() {
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  return dir.y < -0.95;
}

function isPart2DTopStampEligible(part) {
  if (!part || !part.drawnFromTop) return false;
  if (!part.faces || part.faces.length !== 1) return false;
  const f = part.faces[0];
  if (!f || f.length < 3) return false;
  let minY = Infinity, maxY = -Infinity;
  let minX = Infinity, maxX = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const vi of f) {
    const v = part.verts[vi];
    if (!v) return false;
    if (v[1] < minY) minY = v[1];
    if (v[1] > maxY) maxY = v[1];
    if (v[0] < minX) minX = v[0];
    if (v[0] > maxX) maxX = v[0];
    if (v[2] < minZ) minZ = v[2];
    if (v[2] > maxZ) maxZ = v[2];
  }
  return (maxY - minY) < 0.5 && (maxX - minX) > 0.5 && (maxZ - minZ) > 0.5;
}

function populateCustomStampOptions(selectValue = null) {
  const prev = selectValue || selStampShape.value;
  selStampShape.querySelectorAll('option[data-custom-stamp="1"]').forEach(o => o.remove());
  for (const st of loadCustomStamps()) {
    const opt = document.createElement('option');
    opt.value = 'custom:' + st.id;
    opt.textContent = `★ ${st.name} (${st.width}×${st.height}mm)`;
    opt.dataset.customStamp = '1';
    selStampShape.appendChild(opt);
  }
  if ([...selStampShape.options].some(o => o.value === prev)) {
    selStampShape.value = prev;
  }
}

function getCustomStampByPreset(preset) {
  if (!preset || !preset.startsWith('custom:')) return null;
  const id = preset.slice(7);
  return loadCustomStamps().find(s => s.id === id) || null;
}

function renderStampsModalList() {
  const listEl = document.getElementById('stamps-list');
  if (!listEl) return;
  const stamps = loadCustomStamps();
  listEl.innerHTML = '';
  if (!stamps.length) {
    const empty = document.createElement('div');
    empty.className = 'stamps-empty';
    empty.textContent = 'No saved custom stamps yet. Draw a 2D shape in Top View and click ★ Save as Stamp in Groups / Parts.';
    listEl.appendChild(empty);
    return;
  }
  for (const st of stamps) {
    const row = document.createElement('div');
    row.className = 'stamp-row';
    const info = document.createElement('div');
    info.className = 'stamp-row-info';
    const nameEl = document.createElement('span');
    nameEl.className = 'stamp-row-name';
    nameEl.textContent = `★ ${st.name}`;
    const metaEl = document.createElement('span');
    metaEl.className = 'stamp-row-meta';
    metaEl.textContent = `${st.width} × ${st.height} mm · ${(st.points?.length || 0)} pts`;
    info.appendChild(nameEl);
    info.appendChild(metaEl);

    const delBtn = document.createElement('button');
    delBtn.className = 'mini-btn danger';
    delBtn.textContent = 'Delete';
    delBtn.title = `Delete stamp "${st.name}"`;
    delBtn.addEventListener('click', () => {
      const next = loadCustomStamps().filter(s => s.id !== st.id);
      saveCustomStamps(next);
      const wasSelected = selStampShape.value === 'custom:' + st.id;
      populateCustomStampOptions(wasSelected ? 'rect' : null);
      if (wasSelected && state.stampOp) {
        state.stampOp.shape = selStampShape.value;
        updateStampPreview();
      }
      renderStampsModalList();
      setStatus(`Deleted custom stamp "${st.name}".`);
    });

    row.appendChild(info);
    row.appendChild(delBtn);
    listEl.appendChild(row);
  }
}

function openStampsModal() {
  const modal = document.getElementById('stamps-modal');
  if (!modal) return;
  renderStampsModalList();
  modal.style.display = 'flex';
}

function closeStampsModal() {
  const modal = document.getElementById('stamps-modal');
  if (modal) modal.style.display = 'none';
}

document.getElementById('stamps-close')?.addEventListener('click', closeStampsModal);
document.getElementById('stamps-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'stamps-modal') closeStampsModal();
});

function syncStampUI() {
  const op = state.stampOp;
  const active = !!op;
  for (const [sl, num] of Object.values(stampSliders)) {
    sl.disabled = !active;
    num.disabled = !active;
  }
  btnStampApply.disabled = !active;
  btnStampCancel.disabled = !active;
  btnStampStart.classList.toggle('active-op', active);
  stampStatus.textContent = active ? 'Stamping' : '';
  stampSidesRow.style.display = selStampShape.value === 'ngon' ? '' : 'none';
}

function readStampOpts() {
  const preset = selStampShape.value;
  const custom = getCustomStampByPreset(preset);
  return {
    shape: custom ? 'custom' : (preset === 'ngon' ? 'ngon' : 'rect'),
    points: custom ? custom.points : null,
    width: Math.max(1, parseFloat(stampSliders.w[1].value) || 23),
    height: Math.max(1, parseFloat(stampSliders.h[1].value) || 12),
    offsetU: parseFloat(stampSliders.u[1].value) || 0,
    offsetV: parseFloat(stampSliders.v[1].value) || 0,
    sides: Math.max(3, parseInt(stampSliders.sides[1].value, 10) || 8)
  };
}

function updateStampPreview() {
  const op = state.stampOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx < 0) return;
  const opts = readStampOpts();
  const previewPart = clonePart(op.basePart);
  for (const fi of op.faces) {
    stampShapeOnFace(previewPart, fi, opts);
  }
  clampPartToMirrorSide(previewPart);
  state.parts[idx] = previewPart;
  rebuildScene();
}

function startStampOp() {
  if (state.xfBasePart) commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp(true);
  if (state.stampOp) cancelStampOp(true);

  const part = getActivePart();
  if (!part || state.selectedFaces.size === 0) {
    setStatus('Select a face first (Face mode), then click Stamp.');
    return;
  }
  state.stampOp = {
    partId: part.id,
    basePart: clonePart(part),
    faces: [...state.selectedFaces]
  };
  syncStampUI();
  updateStampPreview();
  setStatus('Stamp active — adjust Width, Height, Offset U/V, then click Apply (Enter) or Cancel (Esc).');
}

function applyStampOp() {
  const op = state.stampOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx >= 0) {
    const finalPart = state.parts[idx];
    state.parts[idx] = op.basePart;
    pushUndo();
    state.parts[idx] = finalPart;
    state.stampOp = null;
    syncStampUI();
    rebuildAll();
    setStatus(`Stamped shape onto ${op.faces.length} face(s). Inner face is selected and ready to Extrude / Push-Pull.`);
  }
}

function cancelStampOp(silent = false) {
  const op = state.stampOp;
  if (!op) return;
  const idx = state.parts.findIndex(p => p.id === op.partId);
  if (idx >= 0) state.parts[idx] = clonePart(op.basePart);
  state.stampOp = null;
  syncStampUI();
  rebuildScene();
  if (!silent) setStatus('Stamp cancelled.');
}

selStampShape.addEventListener('change', () => {
  if (selStampShape.value === 'servo9g') {
    stampSliders.w[0].value = stampSliders.w[1].value = 23;
    stampSliders.h[0].value = stampSliders.h[1].value = 12;
  } else {
    const custom = getCustomStampByPreset(selStampShape.value);
    if (custom) {
      if (custom.width > parseFloat(stampSliders.w[0].max)) stampSliders.w[0].max = custom.width;
      if (custom.height > parseFloat(stampSliders.h[0].max)) stampSliders.h[0].max = custom.height;
      stampSliders.w[0].value = stampSliders.w[1].value = custom.width;
      stampSliders.h[0].value = stampSliders.h[1].value = custom.height;
    }
  }
  stampSidesRow.style.display = selStampShape.value === 'ngon' ? '' : 'none';
  if (state.stampOp) updateStampPreview();
});

populateCustomStampOptions();

function showInputModal(title, defaultValue = '') {
  return new Promise(resolve => {
    const modal = document.getElementById('prompt-modal');
    const titleEl = document.getElementById('prompt-title');
    const inputEl = document.getElementById('prompt-input');
    const okBtn = document.getElementById('prompt-ok');
    const cancelBtn = document.getElementById('prompt-cancel');
    titleEl.textContent = title;
    inputEl.value = defaultValue;
    modal.style.display = 'flex';
    inputEl.focus();
    inputEl.select();
    const cleanup = (val) => {
      modal.style.display = 'none';
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      inputEl.removeEventListener('keydown', onKey);
      modal.removeEventListener('click', onBg);
      resolve(val);
    };
    const onOk = () => cleanup(inputEl.value);
    const onCancel = () => cleanup(null);
    const onKey = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); onOk(); }
      else if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
    };
    const onBg = (e) => { if (e.target === modal) onCancel(); };
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    inputEl.addEventListener('keydown', onKey);
    modal.addEventListener('click', onBg);
  });
}

document.getElementById('btn-save-stamp').addEventListener('click', async () => {
  const part = getActivePart();
  if (!isPart2DTopStampEligible(part)) {
    setStatus('Select a flat 2D shape drawn in Top View to save as a stamp.');
    return;
  }
  const name = await showInputModal('Save 2D shape as Stamp preset:', part.name);
  if (!name || !name.trim()) return;
  const f = part.faces[0];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const vi of f) {
    const v = part.verts[vi];
    if (v[0] < minX) minX = v[0];
    if (v[0] > maxX) maxX = v[0];
    if (v[2] < minZ) minZ = v[2];
    if (v[2] > maxZ) maxZ = v[2];
  }
  const w = maxX - minX;
  const h = maxZ - minZ;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const points = f.map(vi => {
    const v = part.verts[vi];
    return [(v[0] - cx) / w, (v[2] - cz) / h];
  });
  const stamp = {
    id: 'st_' + Math.random().toString(36).slice(2, 8),
    name: name.trim(),
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
    points
  };
  const stamps = loadCustomStamps();
  stamps.push(stamp);
  saveCustomStamps(stamps);
  populateCustomStampOptions('custom:' + stamp.id);
  if (stamp.width > parseFloat(stampSliders.w[0].max)) stampSliders.w[0].max = stamp.width;
  if (stamp.height > parseFloat(stampSliders.h[0].max)) stampSliders.h[0].max = stamp.height;
  stampSliders.w[0].value = stampSliders.w[1].value = stamp.width;
  stampSliders.h[0].value = stampSliders.h[1].value = stamp.height;
  syncStampUI();
  setStatus(`Saved "${stamp.name}" (${stamp.width}×${stamp.height}mm) to Stamp Shape presets.`);
});

for (const [sl, num] of Object.values(stampSliders)) {
  sl.addEventListener('input', () => {
    num.value = sl.value;
    updateStampPreview();
  });
  num.addEventListener('change', () => {
    const v = parseFloat(num.value);
    if (isNaN(v)) return;
    if (v < parseFloat(sl.min)) sl.min = v;
    if (v > parseFloat(sl.max)) sl.max = v;
    sl.value = v;
    updateStampPreview();
  });
}

btnStampStart.addEventListener('click', startStampOp);
btnStampApply.addEventListener('click', applyStampOp);
btnStampCancel.addEventListener('click', () => cancelStampOp(false));

// ---------- Loop Cut ----------
const slLoopPos = document.getElementById('sl-loop-pos');
const numLoopPos = document.getElementById('num-loop-pos');
const chkLoopPreview = document.getElementById('loop-preview');

slLoopPos.addEventListener('input', () => {
  numLoopPos.value = slLoopPos.value;
  if (!chkLoopPreview.checked) chkLoopPreview.checked = true;
  updateLoopPreview();
});
numLoopPos.addEventListener('change', () => {
  slLoopPos.value = numLoopPos.value;
  if (!chkLoopPreview.checked) chkLoopPreview.checked = true;
  updateLoopPreview();
});
document.getElementById('loop-axis').addEventListener('change', updateLoopPreview);
chkLoopPreview.addEventListener('change', updateLoopPreview);

document.getElementById('btn-apply-loop').addEventListener('click', () => {
  commitTransformIfDirty();
  const part = getActivePart();
  if (!part) return;
  pushUndo();
  const axis = document.getElementById('loop-axis').value;
  const frac = parseFloat(slLoopPos.value) / 100;
  const seedEdge = getLoopCutSeedEdge();
  loopCutPart(part, axis, frac, seedEdge);
  chkLoopPreview.checked = false;
  state.selectedFaces.clear();
  state.selectedVerts.clear();
  rebuildAll();
  setStatus(`Applied Loop Cut on ${axis.toUpperCase()} at ${(frac * 100).toFixed(1)}%.`);
});

document.getElementById('btn-cancel-loop').addEventListener('click', () => {
  chkLoopPreview.checked = false;
  slLoopPos.value = 50;
  numLoopPos.value = 50;
  updateLoopPreview();
  setStatus('Loop Cut cancelled.');
});

// ---------- Booleans (Manifold-3D) ----------
async function runBoolean(op) {
  commitTransformIfDirty();
  const partA = getActivePart();
  const toolId = document.getElementById('bool-tool-select').value;
  const partB = state.parts.find(p => p.id === toolId);
  if (!partA || !partB) {
    setStatus('Need at least 2 parts to run a Boolean operation.');
    return;
  }
  try {
    setStatus(`Running Boolean ${op}…`);
    const res = await booleanOp(partA, partB, op);
    pushUndo();
    const idx = state.parts.findIndex(p => p.id === partA.id);
    state.parts[idx] = res;
    state.activePartId = res.id;
    state.selectedFaces.clear();
    state.selectedVerts.clear();
    state.selectedEdges.clear();
    rebuildAll();
    setStatus(`Boolean ${op} succeeded (${res.faces.length} faces, watertight).`);
  } catch (err) {
    console.error(err);
    setStatus(`Boolean ${op} failed: ${err.message}`);
  }
}

document.getElementById('btn-bool-union').addEventListener('click', () => runBoolean('union'));
document.getElementById('btn-bool-sub').addEventListener('click', () => runBoolean('subtract'));
document.getElementById('btn-bool-int').addEventListener('click', () => runBoolean('intersect'));

// ---------- Mirror Mode ----------
document.getElementById('btn-start-mirror').addEventListener('click', () => {
  commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp();
  if (state.rotOp) cancelRotOp();
  const part = getActivePart();
  if (!part || (part.mirror && part.mirror.enabled)) return;
  const axis = document.getElementById('mirror-axis').value;
  const planeMode = document.getElementById('mirror-plane')?.value || 'world';
  pushUndo();
  state.mirrorBackups.set(part.id, clonePart(part));
  slicePartForMirror(part, axis, planeMode);
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();
  const planeLabel = planeMode === 'world' ? 'World 0' : 'Object Center';
  setStatus(`Mirror Mode (${axis.toUpperCase()} @ ${planeLabel}) active — edit solid half; ghost half mirrors live. Click Apply to weld.`);
});

document.getElementById('btn-dup-mirror').addEventListener('click', () => {
  commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp();
  if (state.rotOp) cancelRotOp();
  const selParts = getSelectedParts().filter(p => !p.isRefImage);
  if (selParts.length === 0) return;
  const axis = document.getElementById('mirror-axis').value;
  const planeMode = document.getElementById('mirror-plane')?.value || 'world';
  pushUndo();
  const created = [];
  for (const p of selParts) {
    const copy = duplicateAndMirrorPart(p, axis, planeMode);
    state.parts.push(copy);
    created.push(copy);
  }
  state.selectedPartIds = new Set(created.map(c => c.id));
  state.activePartId = created[created.length - 1].id;
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();
  const planeLabel = planeMode === 'world' ? 'World 0' : 'Object Center';
  setStatus(`Duplicated & mirrored ${created.length} object${created.length === 1 ? '' : 's'} across ${axis.toUpperCase()} (${planeLabel}).`);
});

document.getElementById('btn-split-mirror').addEventListener('click', () => {
  commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp();
  if (state.rotOp) cancelRotOp();
  const part = getActivePart();
  if (!part || part.isRefImage) return;
  const axis = document.getElementById('mirror-axis').value;
  const planeMode = document.getElementById('mirror-plane')?.value || 'world';
  pushUndo();
  const other = splitPartOnMirrorPlane(part, axis, planeMode);
  if (!other) {
    setStatus(`Object does not cross the ${axis.toUpperCase()} mirror plane (${planeMode === 'world' ? 'World 0' : 'Object Center'}).`);
    return;
  }
  state.mirrorBackups.delete(part.id);
  const idx = state.parts.findIndex(p => p.id === part.id);
  if (idx >= 0) state.parts.splice(idx + 1, 0, other);
  else state.parts.push(other);
  state.selectedPartIds = new Set([part.id, other.id]);
  state.activePartId = part.id;
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();
  setStatus(`Split into 2 objects: "${part.name}" and "${other.name}".`);
});

document.getElementById('btn-align-seam').addEventListener('click', () => {
  commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp();
  if (state.rotOp) cancelRotOp();
  const part = getActivePart();
  if (!part || !part.mirror || !part.mirror.enabled) return;
  pushUndo();
  const sel = state.mode === 'face'
    ? state.selectedFaces
    : state.mode === 'edge'
      ? state.selectedEdges
      : state.mode === 'vertex'
        ? state.selectedVerts
        : new Set();
  const count = alignToMirrorPlane(part, state.mode, sel);
  rebuildAll();
  setStatus(count > 0
    ? `Aligned ${count} vertex${count === 1 ? '' : 'es'} to the ${part.mirror.axis.toUpperCase()} symmetry line.`
    : 'No seam or selected vertices to align.');
});

document.getElementById('btn-apply-mirror').addEventListener('click', () => {
  commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp();
  if (state.rotOp) cancelRotOp();
  const part = getActivePart();
  if (!part || !part.mirror || !part.mirror.enabled) return;
  pushUndo();
  const baked = evaluateMirroredPart(part);
  part.verts = baked.verts;
  part.faces = baked.faces;
  part.mirror.enabled = false;
  state.mirrorBackups.delete(part.id);
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();
  setStatus(`Mirror applied & welded (${part.faces.length} faces).`);
});

document.getElementById('btn-cancel-mirror').addEventListener('click', () => {
  commitTransformIfDirty();
  if (state.faceOp) cancelFaceOp();
  if (state.rotOp) cancelRotOp();
  const part = getActivePart();
  if (!part || !part.mirror || !part.mirror.enabled) return;
  pushUndo();
  const backup = state.mirrorBackups.get(part.id);
  if (backup) {
    const idx = state.parts.findIndex(p => p.id === part.id);
    if (idx !== -1) state.parts[idx] = clonePart(backup);
    state.mirrorBackups.delete(part.id);
  } else {
    part.mirror.enabled = false;
  }
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();
  setStatus('Mirror Mode cancelled — restored pre-mirror mesh.');
});

// ---------- Primitives & Groups ----------
async function addP47Primitive() {
  try {
    const res = await fetch('./p47_thunderbolt_900mm.smod');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const loaded = deserializeProject(text);
    if (!loaded.parts || !loaded.parts.length) throw new Error('No parts found in P-47 template');
    commitTransformIfDirty();
    pushUndo();
    for (const part of loaded.parts) {
      part.id = `part_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      state.parts.push(part);
    }
    state.activePartId = loaded.parts[0].id;
    state.selectedFaces.clear();
    state.selectedVerts.clear();
    resetTransformSliders();
    rebuildAll();
    setStatus(`Added P-47 Thunderbolt (${loaded.parts.length} parts, 900mm span).`);
  } catch (err) {
    setStatus(`Failed to load P-47 primitive: ${err.message}`);
  }
}

function addPrimitive(type) {
  if (type === 'p47') {
    addP47Primitive();
    return;
  }
  commitTransformIfDirty();
  pushUndo();
  const c = state.colorCounter++;
  let p;
  if (type === 'box') p = createBox(120, 60, 60, c);
  else if (type === 'cylinder') p = createCylinder(35, 120, 12, c);
  else if (type === 'wedge') p = createWedge(120, 50, 60, c);
  else if (type === 'cone') p = createCone(35, 8, 90, 10, c);
  else if (type === 'fuselage') p = createFuselage(c);
  else if (type === 'wing') p = createWing(c);
  else p = createBox(100, 50, 50, c);

  state.parts.push(p);
  state.activePartId = p.id;
  state.selectedFaces.clear();
  state.selectedVerts.clear();
  resetTransformSliders();
  rebuildAll();
  setStatus(`Added ${p.name}.`);
}

document.querySelectorAll('.prim-btn').forEach(btn => {
  btn.addEventListener('click', () => addPrimitive(btn.dataset.prim));
});

document.getElementById('btn-new-group').addEventListener('click', () => {
  commitTransformIfDirty();
  const selParts = getSelectedParts().filter(p => p.visible);
  const targets = selParts.length >= 2 ? selParts : state.parts.filter(p => p.visible);
  if (targets.length < 2) {
    setStatus('Select at least 2 parts (Shift+Click) or make at least 2 parts visible to combine.');
    return;
  }
  pushUndo();
  const targetIds = new Set(targets.map(p => p.id));
  const combined = combineParts(targets, 'Combined Group');
  state.parts = state.parts.filter(p => !targetIds.has(p.id));
  state.parts.push(combined);
  state.activePartId = combined.id;
  state.selectedPartIds = new Set([combined.id]);
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  state.alignVertPicks = [];
  rebuildAll();
  setStatus(`Combined ${targets.length} parts into ${combined.name} (coincident vertices welded).`);
});

document.getElementById('btn-split-group').addEventListener('click', () => {
  commitTransformIfDirty();
  const part = getActivePart();
  if (!part) return;
  if (state.mode !== 'face' && state.mode !== 'edge' && state.mode !== 'vertex') {
    setStatus('Switch to Face, Edge, or Vertex mode and select geometry to split into a new group.');
    return;
  }
  const sel = getCurrentSelectionSet();
  if (sel.size === 0) {
    setStatus(`Select at least one ${state.mode} to split into a new group.`);
    return;
  }
  pushUndo();
  const res = splitSelectionToPart(
    part,
    state.mode,
    sel,
    `${part.name} Split`,
    state.colorCounter++
  );
  if (!res.newPart) {
    state.undoStack.pop();
    if (res.reason === 'all') {
      setStatus('Selection includes all faces of this object — select a subset to split.');
    } else {
      setStatus('No faces matched the current selection to split.');
    }
    return;
  }
  state.parts.push(res.newPart);
  state.activePartId = res.newPart.id;
  state.selectedPartIds = new Set([res.newPart.id]);
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  state.alignVertPicks = [];
  rebuildAll();
  setStatus(`Split ${res.movedFaces} face(s) into new group "${res.newPart.name}".`);
});

function alignSelectedObjectsByVerts() {
  commitTransformIfDirty();
  if (state.alignVertPicks.length < 2) {
    setStatus('Select at least 2 vertices across 2+ objects (Shift+Click objects, then Vertex mode) to Align.');
    return;
  }
  const targetPick = state.alignVertPicks[state.alignVertPicks.length - 1];
  const targetPart = state.parts.find(p => p.id === targetPick.partId);
  if (!targetPart || !targetPart.verts[targetPick.vertIdx]) {
    setStatus('Target vertex is no longer valid.');
    return;
  }
  const targetPos = targetPart.verts[targetPick.vertIdx];

  // For each moving object (any picked object other than targetPart), use its last-picked vertex
  const sourceByPart = new Map();
  for (let i = 0; i < state.alignVertPicks.length - 1; i++) {
    const pk = state.alignVertPicks[i];
    if (pk.partId === targetPick.partId) continue;
    sourceByPart.set(pk.partId, pk.vertIdx);
  }
  if (sourceByPart.size === 0) {
    // All selected vertices belong to the same object: collapse them onto the target vertex & weld
    const otherVerts = new Set();
    for (let i = 0; i < state.alignVertPicks.length - 1; i++) {
      const pk = state.alignVertPicks[i];
      if (pk.partId === targetPick.partId && pk.vertIdx !== targetPick.vertIdx) {
        otherVerts.add(pk.vertIdx);
      }
    }
    if (otherVerts.size === 0) {
      setStatus('Select at least 2 different vertices to align (last selected = target).');
      return;
    }
    pushUndo();
    const tx = targetPos[0], ty = targetPos[1], tz = targetPos[2];
    for (const vi of otherVerts) {
      if (targetPart.verts[vi]) {
        targetPart.verts[vi][0] = tx;
        targetPart.verts[vi][1] = ty;
        targetPart.verts[vi][2] = tz;
      }
    }
    const welded = weldVertices(targetPart.verts, targetPart.faces, 1e-3);
    targetPart.verts = welded.verts;
    targetPart.faces = welded.faces;
    if (targetPart.looseEdges && targetPart.looseEdges.length) {
      const seen = new Set();
      const newLoose = [];
      for (const [a, b] of targetPart.looseEdges) {
        const na = welded.idxMap[a];
        const nb = welded.idxMap[b];
        if (na === undefined || nb === undefined || na === nb) continue;
        const key = na < nb ? `${na}_${nb}` : `${nb}_${na}`;
        if (!seen.has(key)) {
          seen.add(key);
          newLoose.push([na, nb]);
        }
      }
      targetPart.looseEdges = newLoose;
    }
    const newTargetIdx = welded.idxMap[targetPick.vertIdx];
    clearSelection();
    if (newTargetIdx !== undefined) {
      state.selectedVerts.add(newTargetIdx);
      state.alignVertPicks = [{ partId: targetPart.id, vertIdx: newTargetIdx }];
    }
    rebuildAll();
    setStatus(`Aligned & merged ${otherVerts.size} vertex/vertices into target on ${targetPart.name}.`);
    return;
  }

  pushUndo();
  let movedCount = 0;
  for (const [partId, vertIdx] of sourceByPart.entries()) {
    const part = state.parts.find(p => p.id === partId);
    if (!part || !part.verts[vertIdx]) continue;
    const srcPos = part.verts[vertIdx];
    const dx = targetPos[0] - srcPos[0];
    const dy = targetPos[1] - srcPos[1];
    const dz = targetPos[2] - srcPos[2];
    for (const v of part.verts) {
      v[0] += dx;
      v[1] += dy;
      v[2] += dz;
    }
    movedCount++;
  }
  rebuildAll();
  setStatus(`Aligned ${movedCount} object(s) to ${targetPart.name} vertex #${targetPick.vertIdx}.`);
}

document.getElementById('btn-align-verts').addEventListener('click', alignSelectedObjectsByVerts);

document.getElementById('btn-dup-group').addEventListener('click', () => {
  commitTransformIfDirty();
  const part = getActivePart();
  if (!part) return;
  pushUndo();
  const copy = clonePart(part);
  copy.id = 'part_' + Math.random().toString(36).slice(2, 8);
  copy.name = part.name + ' Copy';
  copy.verts = copy.verts.map(v => [v[0], v[1] + 20, v[2]]);
  state.parts.push(copy);
  state.activePartId = copy.id;
  rebuildAll();
});

document.getElementById('btn-ren-group').addEventListener('click', async () => {
  const part = getActivePart();
  if (!part) return;
  const name = await showInputModal('Rename part/group:', part.name);
  if (name && name.trim()) {
    part.name = name.trim();
    rebuildUI();
  }
});

document.getElementById('btn-del-group').addEventListener('click', () => {
  commitTransformIfDirty();
  const part = getActivePart();
  if (!part) return;
  pushUndo();
  state.parts = state.parts.filter(p => p.id !== part.id);
  state.activePartId = state.parts.length ? state.parts[0].id : null;
  state.selectedFaces.clear();
  state.selectedVerts.clear();
  rebuildAll();
});

// ---------- Mode & Camera Controls ----------
function setMode(m) {
  commitTransformIfDirty();
  if (state.mode === 'knife' && m !== 'knife' && state.knifePoints.length > 0) {
    state.knifePoints = [];
    syncKnifeUI();
  }
  if (state.mode === 'line' && m !== 'line' && state.linePoints.length > 0) {
    state.linePoints = [];
  }
  state.mode = m;
  document.querySelectorAll('#topbar [data-mode]').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === m);
  });
  const toolsTrigger = document.getElementById('btn-tools-menu');
  if (toolsTrigger) {
    const toolLabels = { knife: '✂ Knife ▾', line: '╱ Draw ▾', paint: '🖌 Paint ▾', measure: '📏 Measure ▾' };
    toolsTrigger.textContent = toolLabels[m] || 'Tools ▾';
    toolsTrigger.classList.toggle('active', !!toolLabels[m]);
  }
  highlightRightPaneForMode(m);
  snapMarker.visible = (m === 'line' || m === 'knife' || m === 'measure');
  if (m === 'knife') {
    setStatus('Knife mode — click an edge or vertex, then across a face to another edge/vertex. Press Enter or Apply Cut.');
  } else if (m === 'measure') {
    setStatus('Measure mode — click two points (vertices, edge midpoints, faces, or grid) to measure distance & ΔX/ΔY/ΔZ.');
  } else if (m === 'paint') {
    const part = getActivePart();
    if (part) {
      if (!part.uv) {
        if (!part.seams || !part.seams.length) part.seams = autoMarkSeams(part, 55);
        part.uv = unwrapPart(part, { paddingMm: 6 });
      }
      ensurePaintLayer(part);
      state.uvViewMode = 'paint';
    }
    setStatus('Paint mode — drag directly on the 3D model to draw (drag empty space or right-drag to orbit).');
  }
  const paintBtn = document.getElementById('btn-uv-paint-mode');
  if (paintBtn) paintBtn.classList.toggle('active-op', m === 'paint');
  rebuildScene();
  updateUVPanel();
}

function highlightRightPaneForMode(m) {
  document.querySelectorAll('#right-panel .panel-sec.panel-active').forEach(sec => {
    sec.classList.remove('panel-active');
  });
  const modePaneMap = {
    knife: 'knife-tool-sec',
    line: 'line-tool-sec',
    paint: 'sec-uv',
    face: 'sec-face-op',
  };
  const targetId = modePaneMap[m];
  if (!targetId) return;
  const sec = document.getElementById(targetId);
  if (!sec) return;
  sec.classList.remove('collapsed');
  sec.classList.add('panel-active');
  sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

document.querySelectorAll('#topbar [data-mode]').forEach(btn => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

document.getElementById('btn-select-loop').addEventListener('click', () => {
  const part = getActivePart();
  if (!part) return;
  if (state.mode !== 'edge' || state.selectedEdges.size === 0) {
    setMode('edge');
    setStatus('Edge mode active — select an edge then click ⟳ Loop (or Alt+Click any edge).');
    return;
  }
  commitTransformIfDirty();
  const expanded = new Set(state.selectedEdges);
  for (const ek of state.selectedEdges) {
    const loop = findEdgeLoop(part, ek);
    for (const k of loop) expanded.add(k);
  }
  state.selectedEdges = expanded;
  rebuildScene();
  setStatus(`Selected edge loop (${state.selectedEdges.size} edges) — Move, Scale, or Rotate to modify.`);
});

function fillSelectedEdges() {
  const part = getActivePart();
  if (!part) return;
  if (state.mode !== 'edge' || state.selectedEdges.size < 2) {
    setMode('edge');
    setStatus('Edge mode active — Shift+Click 3+ edges forming a loop, then click ◪ Fill (or press F).');
    return;
  }
  commitTransformIfDirty();
  pushUndo();
  const res = fillFaceFromEdges(part, state.selectedEdges);
  if (!res.ok) {
    state.undoStack.pop();
    setStatus(`Fill failed: ${res.error}`);
    return;
  }
  state.selectedEdges.clear();
  state.selectedFaces = new Set(res.addedIndices);
  setMode('face');
  rebuildScene();
  const label = res.faceCount === 1
    ? (res.vertCount === 3 ? '1 triangle' : '1 quad')
    : `${res.faceCount} triangles (${res.vertCount}-gon)`;
  setStatus(`Filled ${label} from selected edges.`);
}

document.getElementById('btn-fill-face').addEventListener('click', fillSelectedEdges);

function smoothSelectedGeometry() {
  const part = getActivePart();
  if (!part || part.refImage) {
    setStatus('Select a 3D object or faces to smooth.');
    return;
  }
  commitTransformIfDirty();
  let selSet = null;
  if (state.mode === 'face') selSet = state.selectedFaces;
  else if (state.mode === 'edge') selSet = state.selectedEdges;
  else if (state.mode === 'vertex') selSet = state.selectedVerts;

  pushUndo();
  const res = smoothPartSelection(part, state.mode, selSet, 0.3);
  if (!res.ok) {
    state.undoStack.pop();
    setStatus('Nothing to smooth.');
    return;
  }
  rebuildScene();
  const scope = (state.mode === 'object' || !selSet || selSet.size === 0)
    ? `"${part.name}"`
    : `${selSet.size} selected ${state.mode}(s)`;
  setStatus(`Smoothed ${scope} (${res.count} verts) — tap Smooth again for more.`);
}

document.getElementById('btn-smooth').addEventListener('click', smoothSelectedGeometry);

function updateOrthoFrustum() {
  const wrap = document.getElementById('viewport-wrap');
  const w = Math.max(wrap.clientWidth, 1);
  const h = Math.max(wrap.clientHeight, 1);
  const aspect = w / h;
  orthoCamera.left = -ORTHO_BASE_SIZE * aspect;
  orthoCamera.right = ORTHO_BASE_SIZE * aspect;
  orthoCamera.top = ORTHO_BASE_SIZE;
  orthoCamera.bottom = -ORTHO_BASE_SIZE;
  orthoCamera.updateProjectionMatrix();
}

function setProjection(mode, silent = false) {
  if (mode !== 'persp' && mode !== 'ortho') return;
  if (state.projection === mode) return;
  const oldCam = camera;
  const target = controls.target.clone();
  const dist = Math.max(oldCam.position.distanceTo(target), 1);

  if (mode === 'ortho') {
    orthoCamera.position.copy(oldCam.position);
    orthoCamera.up.copy(oldCam.up);
    const halfH = Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5)) * dist;
    orthoCamera.zoom = Math.max(0.05, Math.min(50, ORTHO_BASE_SIZE / Math.max(halfH, 1)));
    updateOrthoFrustum();
    camera = orthoCamera;
  } else {
    const dir = oldCam.position.clone().sub(target).normalize();
    const halfH = ORTHO_BASE_SIZE / Math.max(orthoCamera.zoom, 0.05);
    const newDist = Math.max(20, Math.min(3500, halfH / Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5))));
    perspCamera.position.copy(target).addScaledVector(dir, newDist);
    perspCamera.up.copy(oldCam.up);
    perspCamera.updateProjectionMatrix();
    camera = perspCamera;
  }

  state.projection = mode;
  controls.object = camera;
  controls.target.copy(target);
  controls.update();

  const btn = document.getElementById('btn-proj-toggle');
  if (btn) {
    btn.innerHTML = mode === 'ortho'
      ? '<span>→ Persp</span> <span class="kbd">5</span>'
      : '<span>→ Ortho</span> <span class="kbd">5</span>';
    btn.title = mode === 'ortho'
      ? 'Switch to Perspective projection (5) — standard 3D view'
      : 'Switch to Orthographic projection (5) — parallax-free 1:1 view';
  }
  const badge = document.getElementById('proj-indicator');
  if (badge) {
    badge.textContent = mode === 'ortho' ? 'Orthographic' : 'Perspective';
    badge.classList.toggle('ortho', mode === 'ortho');
  }
  if (!silent) {
    setStatus(mode === 'ortho'
      ? 'Orthographic projection — parallax-free 1:1 view for blueprint tracing.'
      : 'Perspective projection — standard 3D view.');
  }
}

document.getElementById('btn-proj-toggle').addEventListener('click', () => {
  setProjection(state.projection === 'persp' ? 'ortho' : 'persp');
});

function setCameraView(view) {
  const d = 340;
  controls.target.set(0, 0, 0);
  if (view === 'top') {
    setProjection('ortho', true);
    camera.position.set(0, d, 0.01);
  } else if (view === 'front') {
    setProjection('ortho', true);
    camera.position.set(d, 0, 0);
  } else if (view === 'right') {
    setProjection('ortho', true);
    camera.position.set(0, 0, d);
  } else {
    setProjection('persp', true);
    camera.position.set(260, 190, 280);
  }
  controls.update();
}

document.querySelectorAll('#camera-controls [data-cam]').forEach(btn => {
  btn.addEventListener('click', () => setCameraView(btn.dataset.cam));
});

function alignPerpendicularToFace() {
  const part = getActivePart();
  if (!part || state.selectedFaces.size === 0) {
    setStatus('Select a face first (Face mode) to align perpendicular.');
    return;
  }
  const fi = [...state.selectedFaces][0];
  const n = computeFaceNormal(part, fi);
  const c = computeFaceCenter(part, fi);
  const dist = 220;
  controls.target.set(c[0], c[1], c[2]);
  camera.position.set(c[0] + n[0] * dist, c[1] + n[1] * dist, c[2] + n[2] * dist);
  controls.update();
  setStatus(`Aligned camera perpendicular to face #${fi}.`);
}

document.getElementById('btn-perp-face').addEventListener('click', alignPerpendicularToFace);

// ---------- Reference Image Planes ----------
let pendingRefOrient = 'side';
const refFileInput = document.getElementById('ref-file-input');

function clearRefCalibVisuals() {
  while (refCalibGroup.children.length) refCalibGroup.remove(refCalibGroup.children[0]);
}

function updateRefCalibVisuals() {
  clearRefCalibVisuals();
  if (!state.refCalib || state.refCalib.pts.length === 0) return;
  for (const pt of state.refCalib.pts) {
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false })
    );
    dot.position.copy(pt);
    dot.renderOrder = 1001;
    refCalibGroup.add(dot);
  }
  if (state.refCalib.pts.length === 2) {
    const geo = new THREE.BufferGeometry().setFromPoints(state.refCalib.pts);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xfacc15, depthTest: false }));
    line.renderOrder = 1000;
    refCalibGroup.add(line);
  }
}

function startRefCalib(part) {
  if (!part || !part.refImage) return;
  if (!part.visible) {
    part.visible = true;
    rebuildAll();
  }
  state.refCalib = { partId: part.id, pts: [], measured: 0 };
  clearRefCalibVisuals();
  const box = document.getElementById('ref-calib-box');
  if (box) box.style.display = 'none';
  const st = document.getElementById('ref-status');
  if (st) st.textContent = 'Pick Pt 1';
  setStatus(`2-Pt Scale: Click Point 1 on "${part.name}" reference image.`);
}

function cancelRefCalib(silent = false) {
  if (!state.refCalib) return;
  state.refCalib = null;
  clearRefCalibVisuals();
  const st = document.getElementById('ref-status');
  if (st) st.textContent = '';
  const box = document.getElementById('ref-calib-box');
  if (box) box.style.display = 'none';
  if (!silent) setStatus('Reference image calibration cancelled.');
}

function applyRefCalib() {
  if (!state.refCalib || !state.refCalib.measured) return;
  const part = state.parts.find(p => p.id === state.refCalib.partId && p.refImage);
  if (!part) { cancelRefCalib(true); return; }
  const targetMm = parseFloat(document.getElementById('ref-calib-mm').value);
  if (!Number.isFinite(targetMm) || targetMm <= 0) {
    setStatus('Enter a valid positive distance in mm.');
    return;
  }
  const ratio = targetMm / state.refCalib.measured;
  pushUndo();
  const bb = getBoundingBox(part);
  const cx = bb.center[0], cy = bb.center[1], cz = bb.center[2];
  for (const v of part.verts) {
    v[0] = cx + (v[0] - cx) * ratio;
    v[1] = cy + (v[1] - cy) * ratio;
    v[2] = cz + (v[2] - cz) * ratio;
  }
  rebuildAll();
  setStatus(`Scaled "${part.name}" by ${ratio.toFixed(3)}×.`);
  cancelRefCalib(true);
}

function addReferenceImage(file, orient) {
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = reader.result;
    const img = new Image();
    img.onload = () => {
      const aspect = (img.width && img.height) ? (img.width / img.height) : 1.5;
      const w = 300;
      const h = w / Math.max(aspect, 0.01);
      const hw = w / 2;
      const hh = h / 2;

      let verts;
      if (orient === 'top') {
        verts = [
          [-hw, -0.5,  hh],
          [ hw, -0.5,  hh],
          [ hw, -0.5, -hh],
          [-hw, -0.5, -hh]
        ];
      } else if (orient === 'front') {
        verts = [
          [-0.5, -hh,  hw],
          [-0.5, -hh, -hw],
          [-0.5,  hh, -hw],
          [-0.5,  hh,  hw]
        ];
      } else {
        verts = [
          [-hw, -hh, -0.5],
          [ hw, -hh, -0.5],
          [ hw,  hh, -0.5],
          [-hw,  hh, -0.5]
        ];
      }

      pushUndo();
      const baseName = file.name.replace(/\.[^.]+$/, '');
      const part = {
        id: 'ref_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        name: `${baseName} (${orient})`,
        visible: true,
        color: 0x64748b,
        mirror: { enabled: false, axis: 'z' },
        seams: [],
        uv: { faceUVs: [[[0, 0], [1, 0], [1, 1], [0, 1]]] },
        refImage: {
          orient,
          aspect,
          opacity: 0.55,
          dataUrl
        },
        verts,
        faces: [[0, 1, 2, 3]]
      };
      getRefImageTexture(dataUrl);
      state.parts.push(part);
      state.activePartId = part.id;
      state.selectedPartIds = new Set([part.id]);
      state.selectedFaces.clear();
      state.selectedEdges.clear();
      state.selectedVerts.clear();
      resetTransformSliders();
      rebuildAll();

      if (orient === 'top') setCameraView('top');
      else if (orient === 'front') setCameraView('front');
      else setCameraView('right');

      setStatus(`Added ${orient.toUpperCase()} reference image "${part.name}" to Objects list. Select it in the sidebar to transform, duplicate, or calibrate.`);
    };
    img.onerror = () => setStatus('Failed to decode reference image.');
    img.src = dataUrl;
  };
  reader.onerror = () => setStatus('Failed to read reference image file.');
  reader.readAsDataURL(file);
}

document.querySelectorAll('#sec-ref-images button[data-ref-orient]').forEach(btn => {
  btn.addEventListener('click', () => {
    pendingRefOrient = btn.dataset.refOrient;
    refFileInput.value = '';
    refFileInput.click();
  });
});

refFileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  addReferenceImage(file, pendingRefOrient);
});

document.getElementById('btn-ref-calib-apply').addEventListener('click', applyRefCalib);
document.getElementById('btn-ref-calib-cancel').addEventListener('click', () => cancelRefCalib(false));
document.getElementById('ref-calib-mm').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); applyRefCalib(); }
  else if (e.key === 'Escape') { e.preventDefault(); cancelRefCalib(false); }
});

// ---------- Knife Tool (Split Face) ----------
function syncKnifeUI() {
  const n = state.knifePoints.length;
  document.getElementById('btn-knife-apply').disabled = n < 1;
  document.getElementById('btn-knife-undo').disabled = n === 0;
  document.getElementById('btn-knife-cancel').disabled = n === 0;
  document.getElementById('knife-status').textContent = n > 0 ? `${n} pt${n > 1 ? 's' : ''}` : '';
}

function getKnifeSnapPoint(e) {
  const part = getActivePart();
  if (!part) return null;
  const rect = canvas.getBoundingClientRect();
  const mouseX = e.clientX - rect.left;
  const mouseY = e.clientY - rect.top;
  mouseNDC.x = (mouseX / rect.width) * 2 - 1;
  mouseNDC.y = -(mouseY / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouseNDC, camera);

  const snapVert = document.getElementById('snap-vert').checked;
  const snapMid = document.getElementById('snap-mid')?.checked ?? false;
  const snapGrid = document.getElementById('snap-grid').checked;
  const gridStep = Math.max(1, parseFloat(document.getElementById('grid-step').value) || 10);

  // Optional single-plane lock for Knife Tool (active after first point is placed)
  let lockAxIdx = -1; // 0=x, 1=y, 2=z
  let lockPlaneVal = 0;
  let lockPlaneTag = '';
  if (state.knifePoints.length >= 1 && !!document.getElementById('knife-plane-lock')?.checked) {
    const p0 = state.knifePoints[0].pos;
    let mode = document.getElementById('knife-plane-axis')?.value || 'auto';
    if (mode === 'auto') {
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      const ax = Math.abs(dir.x), ay = Math.abs(dir.y), az = Math.abs(dir.z);
      if (ay >= ax && ay >= az) mode = 'xz';
      else if (az >= ax && az >= ay) mode = 'xy';
      else mode = 'yz';
    }
    if (mode === 'xz') {
      lockAxIdx = 1; lockPlaneVal = p0[1]; lockPlaneTag = ` · Plane XZ (Y=${p0[1].toFixed(1)})`;
    } else if (mode === 'xy') {
      lockAxIdx = 2; lockPlaneVal = p0[2]; lockPlaneTag = ` · Plane XY (Z=${p0[2].toFixed(1)})`;
    } else {
      lockAxIdx = 0; lockPlaneVal = p0[0]; lockPlaneTag = ` · Plane YZ (X=${p0[0].toFixed(1)})`;
    }
  }
  const applyKnifeLock = (pos) => {
    if (lockAxIdx < 0) return pos;
    const out = [pos[0], pos[1], pos[2]];
    out[lockAxIdx] = lockPlaneVal;
    return out;
  };

  const activeEntries = pickMeshes.filter(pm => pm.partId === part.id);
  const hits = raycaster.intersectObjects(activeEntries.map(pm => pm.mesh), false);
  const hit = hits.length > 0 ? hits[0] : null;
  const entry = hit ? activeEntries.find(pm => pm.mesh === hit.object) : null;
  const fi = (hit && entry) ? entry.triToFace[hit.faceIndex] : -1;

  // 1. Screen-space snap to intersections and vertices (all visible parts, with active part verts prioritized)
  if (snapVert) {
    const SNAP_PX = 16;
    const proj = new THREE.Vector3();
    let bestScore = Infinity;
    let bestZ = Infinity;
    let bestPos = null;
    let bestKind = null;
    const tryScreenSnap = (x, y, z, kind, bonusPx = 0) => {
      proj.set(x, y, z).project(camera);
      if (proj.z < -1 || proj.z > 1) return;
      const sx = (proj.x * 0.5 + 0.5) * rect.width;
      const sy = (-proj.y * 0.5 + 0.5) * rect.height;
      const px = Math.hypot(sx - mouseX, sy - mouseY);
      if (px > SNAP_PX) return;
      const score = px - bonusPx;
      if (score < bestScore - 1.5 || (Math.abs(score - bestScore) <= 1.5 && proj.z < bestZ)) {
        bestScore = score;
        bestZ = proj.z;
        bestPos = [x, y, z];
        bestKind = kind;
      }
    };

    const interPts = getEdgeFaceIntersections();
    for (let i = 0; i < interPts.length; i++) {
      const ip = interPts[i];
      tryScreenSnap(ip[0], ip[1], ip[2], 'Intersection', 3.5);
    }
    for (const pObj of state.parts) {
      if (!pObj.visible) continue;
      const ev = evaluateMirroredPart(pObj);
      const bonus = (pObj.id === part.id) ? 3.0 : 2.0;
      for (const v of ev.verts) {
        tryScreenSnap(v[0], v[1], v[2], 'Vertex', bonus);
      }
    }
    if (bestPos) {
      bestPos = applyKnifeLock(bestPos);
      document.getElementById('snap-indicator').textContent =
        `Knife: ${bestKind}${lockPlaneTag} (${bestPos[0].toFixed(1)}, ${bestPos[1].toFixed(1)}, ${bestPos[2].toFixed(1)})`;
      return { pos: bestPos, faceIdx: fi, kind: bestKind };
    }
  }

  if (!hit) {
    const pt = getSnappedPoint(e);
    if (!pt) return null;
    return { pos: [pt.x, pt.y, pt.z], faceIdx: -1, kind: 'Snap' };
  }

  const p = [hit.point.x, hit.point.y, hit.point.z];
  const snapThresh = Math.max(0.5, Math.min(20, getWorldUnitsPerPixel(hit.point) * 18));
  let bestPos = p;
  let kind = 'Face';
  const f = (fi >= 0 && fi < part.faces.length) ? part.faces[fi] : null;

  // 2. Snap to nearest edge (or edge midpoint) of the hit face
  if (snapVert && f) {
    let bestED = snapThresh;
    for (let i = 0; i < f.length; i++) {
      const a = part.verts[f[i]];
      const b = part.verts[f[(i + 1) % f.length]];
      const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
      const lenSq = abx * abx + aby * aby + abz * abz;
      if (lenSq < 1e-10) continue;
      let t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / lenSq;
      t = Math.max(0, Math.min(1, t));
      // If plane lock is active and this edge crosses the locked plane, snap to the exact plane-edge intersection
      if (lockAxIdx >= 0) {
        const denom = b[lockAxIdx] - a[lockAxIdx];
        if (Math.abs(denom) > 1e-6) {
          const tPlane = (lockPlaneVal - a[lockAxIdx]) / denom;
          if (tPlane >= 0 && tPlane <= 1) t = tPlane;
        }
      }
      // Slight magnetic snap to exact midpoint
      if (snapMid && lockAxIdx < 0 && Math.abs(t - 0.5) < 0.08) t = 0.5;
      const qx = a[0] + abx * t, qy = a[1] + aby * t, qz = a[2] + abz * t;
      const d = Math.hypot(p[0] - qx, p[1] - qy, p[2] - qz);
      if (d < bestED) {
        bestED = d;
        bestPos = [qx, qy, qz];
        kind = (snapMid && t === 0.5) ? 'Edge Midpoint' : 'Edge';
      }
    }
  }

  // 3. Grid snap if not snapped to vertex/edge
  if (kind === 'Face' && snapGrid) {
    bestPos = [
      Math.round(bestPos[0] / gridStep) * gridStep,
      Math.round(bestPos[1] / gridStep) * gridStep,
      Math.round(bestPos[2] / gridStep) * gridStep,
    ];
    kind = `Face + Grid ${gridStep}mm`;
  }

  bestPos = applyKnifeLock(bestPos);

  document.getElementById('snap-indicator').textContent =
    `Knife: ${kind}${lockPlaneTag} (${bestPos[0].toFixed(1)}, ${bestPos[1].toFixed(1)}, ${bestPos[2].toFixed(1)})`;
  return { pos: bestPos, faceIdx: fi, kind };
}

function findOrAddPartVert(part, pos, eps = 1e-3) {
  for (let i = 0; i < part.verts.length; i++) {
    const v = part.verts[i];
    if (Math.hypot(v[0] - pos[0], v[1] - pos[1], v[2] - pos[2]) < eps) return i;
  }
  part.verts.push([pos[0], pos[1], pos[2]]);
  return part.verts.length - 1;
}

function applyKnifeCut() {
  const part = getActivePart();
  if (!part || state.knifePoints.length < 1) return;
  const pts = state.knifePoints;
  pushUndo();
  if (pts.length >= 2) {
    const { cutsMade, newFaces } = knifeCutPart(part, pts, 3.0);
    if (cutsMade > 0) {
      clampPartToMirrorSide(part);
      state.knifePoints = [];
      syncKnifeUI();
      state.selectedFaces = new Set(newFaces);
      rebuildAll();
      setStatus(`Knife cut complete — split ${cutsMade} face(s) on ${part.name}.`);
      return;
    }
  }
  // No face splits: add vertex (1 pt), edge (2 pts), or face (3+ pts) directly to the active object
  let msg = '';
  if (pts.length === 1) {
    const vi = findOrAddPartVert(part, pts[0].pos);
    state.selectedVerts = new Set([vi]);
    msg = `Added vertex #${vi} to ${part.name}.`;
  } else if (pts.length === 2) {
    const a = findOrAddPartVert(part, pts[0].pos);
    const b = findOrAddPartVert(part, pts[1].pos);
    if (a !== b) {
      if (!part.looseEdges) part.looseEdges = [];
      const exists = part.looseEdges.some(([u, v]) => (u === a && v === b) || (u === b && v === a));
      if (!exists) part.looseEdges.push([a, b]);
      msg = `Added edge to ${part.name}.`;
    } else {
      msg = `Points were identical — added vertex #${a} to ${part.name}.`;
    }
  } else {
    const faceIdxList = [];
    for (const kp of pts) {
      const vi = findOrAddPartVert(part, kp.pos);
      if (faceIdxList.length === 0 || faceIdxList[faceIdxList.length - 1] !== vi) {
        faceIdxList.push(vi);
      }
    }
    if (faceIdxList.length > 1 && faceIdxList[0] === faceIdxList[faceIdxList.length - 1]) {
      faceIdxList.pop();
    }
    if (faceIdxList.length >= 3) {
      part.faces.push(faceIdxList);
      state.selectedFaces = new Set([part.faces.length - 1]);
      msg = `Added face (${faceIdxList.length} verts) to ${part.name}.`;
    } else if (faceIdxList.length === 2) {
      if (!part.looseEdges) part.looseEdges = [];
      part.looseEdges.push([faceIdxList[0], faceIdxList[1]]);
      msg = `Added edge to ${part.name}.`;
    } else {
      msg = `Added vertex to ${part.name}.`;
    }
  }
  clampPartToMirrorSide(part);
  state.knifePoints = [];
  syncKnifeUI();
  rebuildAll();
  setStatus(msg);
}

function cancelKnife(silent = false) {
  state.knifePoints = [];
  syncKnifeUI();
  rebuildScene();
  if (!silent) setStatus('Knife cancelled.');
}

document.getElementById('btn-knife-apply').addEventListener('click', applyKnifeCut);
document.getElementById('btn-knife-undo').addEventListener('click', () => {
  state.knifePoints.pop();
  syncKnifeUI();
  rebuildScene();
});
document.getElementById('btn-knife-cancel').addEventListener('click', () => cancelKnife(false));

// ---------- Line Tool (Always Creates New Object) ----------
function closeLineShape() {
  if (state.linePoints.length === 0) {
    setStatus('Place 1 point for a reference vertex, 2 for an edge, or 3+ for a closed face (creates a new object).');
    return;
  }
  pushUndo();
  const n = state.linePoints.length;
  const label = n === 1 ? 'Ref Point' : (n === 2 ? 'Ref Edge' : 'Drawn Shape');
  const p = createFaceFromPoints(state.linePoints, label, state.colorCounter++);
  p.drawnFromTop = isTopView();
  state.parts.push(p);
  state.activePartId = p.id;
  state.selectedPartIds = new Set([p.id]);
  state.linePoints = [];
  if (n >= 3) {
    setMode('face');
    state.selectedFaces = new Set([0]);
    rebuildAll();
    setStatus('Created new shape object! Use Extrude Face to give it thickness.');
  } else {
    setMode('object');
    rebuildAll();
    setStatus(n === 1 ? 'Created new reference point object.' : 'Created new reference edge object.');
  }
}

document.getElementById('btn-line-close').addEventListener('click', closeLineShape);
document.getElementById('btn-line-clear').addEventListener('click', () => {
  state.linePoints = [];
  rebuildScene();
  setStatus('Line tool cleared.');
});

// ---------- Viewport Pointer Events ----------
let downPos = null;

function raycastPaintHit(e) {
  const part = getActivePart();
  if (!part || !part.uv) return null;
  const rect = canvas.getBoundingClientRect();
  mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouseNDC, camera);
  const targets = pickMeshes.filter(p => p.partId === part.id).map(p => p.mesh);
  if (!targets.length) return null;
  const hits = raycaster.intersectObjects(targets, false);
  if (!hits.length || !hits[0].uv) return null;
  return { part, uv: hits[0].uv };
}

function paintStrokeAt(part, uv, prevUV) {
  const layer = ensurePaintLayer(part);
  const W = layer.paintCanvas.width;
  const H = layer.paintCanvas.height;
  const x = uv.x * W;
  const y = (1 - uv.y) * H;
  const ctx = layer.paintCtx;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = state.paintSize;
  if (state.paintEraser) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = state.paintColor;
    ctx.fillStyle = state.paintColor;
  }

  // Only connect to prevUV if close enough in UV space (prevents lines jumping across UV seams)
  if (prevUV && Math.hypot(uv.x - prevUV.x, uv.y - prevUV.y) < 0.08) {
    ctx.beginPath();
    ctx.moveTo(prevUV.x * W, (1 - prevUV.y) * H);
    ctx.lineTo(x, y);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, state.paintSize * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  compositePaintLayer(part);
}

// ---------- Box Select & Select All / None ----------
const boxSelectRectEl = document.getElementById('box-select-rect');

function setBoxSelectActive(active) {
  state.boxSelectActive = !!active;
  canvas.classList.toggle('box-select-cursor', state.boxSelectActive);
  const btn = document.getElementById('btn-box-select');
  if (btn) btn.classList.toggle('active', state.boxSelectActive);
  const menuBtn = document.getElementById('btn-select-menu');
  if (menuBtn) menuBtn.classList.toggle('active', state.boxSelectActive);
  if (!state.boxSelectActive) {
    state.boxDrag = null;
    if (boxSelectRectEl) boxSelectRectEl.hidden = true;
    controls.enabled = true;
  } else {
    setStatus('Box Select active — Drag Left→Right (touching/inside) or Right→Left (fully inside). Shift+Drag adds. Esc/S to cancel.');
  }
}

function projectPartVerticesToScreen(part, rect) {
  const verts = part.verts || [];
  const out = new Array(verts.length);
  const tmp = new THREE.Vector3();
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    tmp.set(v[0], v[1], v[2]).project(camera);
    out[i] = {
      x: (tmp.x * 0.5 + 0.5) * rect.width,
      y: (-tmp.y * 0.5 + 0.5) * rect.height,
      inFront: tmp.z >= -1 && tmp.z <= 1
    };
  }
  return out;
}

function ptInBox2D(p, x0, y0, x1, y1) {
  return p && p.inFront && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
}

function segIntersectsBox2D(a, b, x0, y0, x1, y1) {
  if (!a || !b || (!a.inFront && !b.inFront)) return false;
  if (ptInBox2D(a, x0, y0, x1, y1) || ptInBox2D(b, x0, y0, x1, y1)) return true;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  const checks = [
    [-dx, a.x - x0],
    [dx, x1 - a.x],
    [-dy, a.y - y0],
    [dy, y1 - a.y]
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function ptInPoly2D(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function polyIntersectsBox2D(pts, x0, y0, x1, y1) {
  if (!pts || pts.length === 0) return false;
  for (const p of pts) {
    if (ptInBox2D(p, x0, y0, x1, y1)) return true;
  }
  for (let i = 0; i < pts.length; i++) {
    if (segIntersectsBox2D(pts[i], pts[(i + 1) % pts.length], x0, y0, x1, y1)) return true;
  }
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  for (const [cx, cy] of corners) {
    if (ptInPoly2D(cx, cy, pts)) return true;
  }
  return false;
}

function getAllPartEdgeKeys(part) {
  const keys = new Set();
  for (const f of part.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      keys.add(a < b ? `${a}-${b}` : `${b}-${a}`);
    }
  }
  if (part.looseEdges) {
    for (const [a, b] of part.looseEdges) {
      keys.add(a < b ? `${a}-${b}` : `${b}-${a}`);
    }
  }
  return keys;
}

function applyBoxSelect(drag) {
  const rect = canvas.getBoundingClientRect();
  const x0 = Math.min(drag.startX, drag.curX) - rect.left;
  const x1 = Math.max(drag.startX, drag.curX) - rect.left;
  const y0 = Math.min(drag.startY, drag.curY) - rect.top;
  const y1 = Math.max(drag.startY, drag.curY) - rect.top;
  const crossing = drag.curX >= drag.startX;
  const additive = drag.shift;

  commitTransformIfDirty();
  const active = getActivePart();

  if (state.mode === 'vertex') {
    if (!active || active.isRefImage) return;
    const pts = projectPartVerticesToScreen(active, rect);
    if (!additive) {
      state.selectedVerts.clear();
      state.alignVertPicks = state.alignVertPicks.filter(pk => pk.partId !== active.id);
    }
    for (let vi = 0; vi < pts.length; vi++) {
      if (ptInBox2D(pts[vi], x0, y0, x1, y1)) {
        state.selectedVerts.add(vi);
        if (!state.alignVertPicks.some(pk => pk.partId === active.id && pk.vertIdx === vi)) {
          state.alignVertPicks.push({ partId: active.id, vertIdx: vi });
        }
      }
    }
    rebuildScene();
    rebuildUI();
    setStatus(`Box Select (${crossing ? 'Crossing' : 'Enclosed'}): ${state.selectedVerts.size} vertex(es) selected.`);
    return;
  }

  if (state.mode === 'edge') {
    if (!active || active.isRefImage) return;
    const pts = projectPartVerticesToScreen(active, rect);
    const allEdges = getAllPartEdgeKeys(active);
    if (!additive) state.selectedEdges.clear();
    for (const key of allEdges) {
      const [aStr, bStr] = key.split('-');
      const a = pts[parseInt(aStr, 10)];
      const b = pts[parseInt(bStr, 10)];
      const hit = crossing
        ? segIntersectsBox2D(a, b, x0, y0, x1, y1)
        : (ptInBox2D(a, x0, y0, x1, y1) && ptInBox2D(b, x0, y0, x1, y1));
      if (hit) state.selectedEdges.add(key);
    }
    rebuildScene();
    rebuildUI();
    setStatus(`Box Select (${crossing ? 'Crossing' : 'Enclosed'}): ${state.selectedEdges.size} edge(s) selected.`);
    return;
  }

  if (state.mode === 'face') {
    if (!active || active.isRefImage) return;
    const pts = projectPartVerticesToScreen(active, rect);
    if (!additive) state.selectedFaces.clear();
    for (let fi = 0; fi < active.faces.length; fi++) {
      const f = active.faces[fi];
      const fPts = f.map(vi => pts[vi]);
      const hit = crossing
        ? polyIntersectsBox2D(fPts, x0, y0, x1, y1)
        : (fPts.length > 0 && fPts.every(p => ptInBox2D(p, x0, y0, x1, y1)));
      if (hit) state.selectedFaces.add(fi);
    }
    rebuildScene();
    rebuildUI();
    setStatus(`Box Select (${crossing ? 'Crossing' : 'Enclosed'}): ${state.selectedFaces.size} face(s) selected.`);
    return;
  }

  // Object mode (or fallback)
  if (!additive) state.selectedPartIds.clear();
  for (const part of state.parts) {
    if (part.isRefImage || part.visible === false || !part.verts || part.verts.length === 0) continue;
    const pts = projectPartVerticesToScreen(part, rect);
    let hit = false;
    if (crossing) {
      for (const p of pts) {
        if (ptInBox2D(p, x0, y0, x1, y1)) { hit = true; break; }
      }
      if (!hit) {
        for (const f of part.faces) {
          const fPts = f.map(vi => pts[vi]);
          if (polyIntersectsBox2D(fPts, x0, y0, x1, y1)) { hit = true; break; }
        }
      }
    } else {
      hit = pts.every(p => ptInBox2D(p, x0, y0, x1, y1));
    }
    if (hit) state.selectedPartIds.add(part.id);
  }
  if (state.selectedPartIds.size > 0 && (!state.activePartId || !state.selectedPartIds.has(state.activePartId))) {
    state.activePartId = [...state.selectedPartIds][0];
  }
  rebuildScene();
  rebuildUI();
  setStatus(`Box Select (${crossing ? 'Crossing' : 'Enclosed'}): ${state.selectedPartIds.size} object(s) selected.`);
}

function selectAllInCurrentMode() {
  commitTransformIfDirty();
  const active = getActivePart();
  if (state.mode === 'vertex') {
    if (!active || active.isRefImage) return;
    state.selectedVerts.clear();
    state.alignVertPicks = state.alignVertPicks.filter(pk => pk.partId !== active.id);
    for (let vi = 0; vi < active.verts.length; vi++) {
      state.selectedVerts.add(vi);
      state.alignVertPicks.push({ partId: active.id, vertIdx: vi });
    }
    rebuildScene();
    rebuildUI();
    setStatus(`Selected all ${state.selectedVerts.size} vertices on ${active.name}.`);
  } else if (state.mode === 'edge') {
    if (!active || active.isRefImage) return;
    state.selectedEdges = getAllPartEdgeKeys(active);
    rebuildScene();
    rebuildUI();
    setStatus(`Selected all ${state.selectedEdges.size} edges on ${active.name}.`);
  } else if (state.mode === 'face') {
    if (!active || active.isRefImage) return;
    state.selectedFaces.clear();
    for (let fi = 0; fi < active.faces.length; fi++) state.selectedFaces.add(fi);
    rebuildScene();
    rebuildUI();
    setStatus(`Selected all ${state.selectedFaces.size} faces on ${active.name}.`);
  } else {
    state.selectedPartIds.clear();
    for (const p of state.parts) {
      if (!p.isRefImage && p.visible !== false) state.selectedPartIds.add(p.id);
    }
    if (state.selectedPartIds.size > 0 && (!state.activePartId || !state.selectedPartIds.has(state.activePartId))) {
      state.activePartId = [...state.selectedPartIds][0];
    }
    rebuildScene();
    rebuildUI();
    setStatus(`Selected all ${state.selectedPartIds.size} objects.`);
  }
}

function selectNoneInCurrentMode() {
  commitTransformIfDirty();
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  state.alignVertPicks = [];
  if (state.mode === 'object') {
    state.selectedPartIds.clear();
  }
  rebuildScene();
  rebuildUI();
  setStatus('Selection cleared.');
}

document.getElementById('btn-box-select')?.addEventListener('click', () => {
  setBoxSelectActive(!state.boxSelectActive);
});
document.getElementById('btn-select-all')?.addEventListener('click', selectAllInCurrentMode);
document.getElementById('btn-select-none')?.addEventListener('click', selectNoneInCurrentMode);

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (state.boxSelectActive) {
    state.boxDrag = {
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      shift: e.shiftKey
    };
    controls.enabled = false;
    if (boxSelectRectEl) {
      const rect = canvas.getBoundingClientRect();
      boxSelectRectEl.hidden = false;
      boxSelectRectEl.style.left = `${e.clientX - rect.left}px`;
      boxSelectRectEl.style.top = `${e.clientY - rect.top}px`;
      boxSelectRectEl.style.width = '0px';
      boxSelectRectEl.style.height = '0px';
      boxSelectRectEl.className = 'crossing';
    }
    return;
  }
  if (state.mode === 'paint') {
    const hit = raycastPaintHit(e);
    if (hit) {
      state.isPainting = true;
      state.lastPaintUV = hit.uv.clone();
      controls.enabled = false;
      paintStrokeAt(hit.part, hit.uv, null);
      updateUVPanel();
      return;
    }
  }
  downPos = { x: e.clientX, y: e.clientY };
});

canvas.addEventListener('pointermove', (e) => {
  if (state.boxDrag) {
    state.boxDrag.curX = e.clientX;
    state.boxDrag.curY = e.clientY;
    if (boxSelectRectEl) {
      const rect = canvas.getBoundingClientRect();
      const x0 = Math.min(state.boxDrag.startX, state.boxDrag.curX) - rect.left;
      const y0 = Math.min(state.boxDrag.startY, state.boxDrag.curY) - rect.top;
      const w = Math.abs(state.boxDrag.curX - state.boxDrag.startX);
      const h = Math.abs(state.boxDrag.curY - state.boxDrag.startY);
      boxSelectRectEl.style.left = `${x0}px`;
      boxSelectRectEl.style.top = `${y0}px`;
      boxSelectRectEl.style.width = `${w}px`;
      boxSelectRectEl.style.height = `${h}px`;
      const crossing = state.boxDrag.curX >= state.boxDrag.startX;
      boxSelectRectEl.className = crossing ? 'crossing' : 'enclosed';
    }
    return;
  }
  if (state.isPainting && state.mode === 'paint') {
    const hit = raycastPaintHit(e);
    if (hit) {
      paintStrokeAt(hit.part, hit.uv, state.lastPaintUV);
      state.lastPaintUV = hit.uv.clone();
      updateUVPanel();
    } else {
      state.lastPaintUV = null;
    }
    return;
  }
  if (state.mode === 'knife') {
    const hit = getKnifeSnapPoint(e);
    if (hit) {
      snapMarker.visible = true;
      snapMarker.position.set(hit.pos[0], hit.pos[1], hit.pos[2]);
    } else {
      snapMarker.visible = false;
    }
    return;
  }
  if (state.mode === 'measure') {
    const hit = getKnifeSnapPoint(e);
    if (hit) {
      snapMarker.visible = true;
      snapMarker.position.set(hit.pos[0], hit.pos[1], hit.pos[2]);
    } else {
      const pt = getSnappedPoint(e);
      if (pt) {
        snapMarker.visible = true;
        snapMarker.position.copy(pt);
      } else {
        snapMarker.visible = false;
      }
    }
    return;
  }
  if (state.mode === 'line' || (state.rotOp && state.rotOp.pickingPivot)) {
    const pt = getSnappedPoint(e);
    if (pt) {
      snapMarker.visible = true;
      snapMarker.position.copy(pt);
    }
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (state.boxDrag) {
    const drag = state.boxDrag;
    drag.curX = e.clientX;
    drag.curY = e.clientY;
    state.boxDrag = null;
    if (boxSelectRectEl) boxSelectRectEl.hidden = true;
    controls.enabled = true;
    if (Math.hypot(drag.curX - drag.startX, drag.curY - drag.startY) > 4) {
      applyBoxSelect(drag);
    }
    setBoxSelectActive(false);
    return;
  }
  if (state.isPainting) {
    state.isPainting = false;
    state.lastPaintUV = null;
    controls.enabled = true;
    return;
  }
  if (e.button !== 0 || !downPos) return;
  const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  downPos = null;
  if (dist > 5) return; // was an orbit drag

  if (state.refCalib) {
    if (state.refCalib.pts.length >= 2) return; // waiting for inline Real mm Apply/Cancel
    const refMesh = refImageMeshes.get(state.refCalib.partId);
    if (!refMesh) {
      cancelRefCalib(true);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseNDC, camera);
    const hits = raycaster.intersectObject(refMesh, false);
    if (hits.length === 0) {
      setStatus('Click directly on the reference image plane to pick a calibration point.');
      return;
    }
    state.refCalib.pts.push(hits[0].point.clone());
    updateRefCalibVisuals();
    if (state.refCalib.pts.length === 1) {
      document.getElementById('ref-status').textContent = 'Pick Pt 2';
      setStatus('2-Pt Scale: Now click Point 2 on the reference image.');
    } else {
      const measured = state.refCalib.pts[0].distanceTo(state.refCalib.pts[1]);
      if (measured < 0.01) {
        cancelRefCalib(true);
        setStatus('Calibration points were too close — try again.');
        return;
      }
      state.refCalib.measured = measured;
      document.getElementById('ref-status').textContent = 'Enter mm';
      document.getElementById('ref-calib-info').textContent = `Measured: ${measured.toFixed(1)} mm — enter real distance:`;
      const mmInput = document.getElementById('ref-calib-mm');
      mmInput.value = measured.toFixed(1);
      document.getElementById('ref-calib-box').style.display = 'block';
      mmInput.focus();
      mmInput.select();
      setStatus(`Measured ${measured.toFixed(1)} mm. Enter the real distance in mm and click Apply.`);
    }
    return;
  }

  if (state.rotOp && state.rotOp.pickingPivot) {
    const pt = getSnappedPoint(e);
    if (pt) {
      state.rotOp.pivot = [pt.x, pt.y, pt.z];
      state.rotOp.pickingPivot = false;
      snapMarker.visible = false;
      syncRotOpUI();
      updateRotPreview(state.rotOp.angle);
      setStatus(`Rotation pivot set to (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}, ${pt.z.toFixed(1)}). Choose X/Y/Z axis and slide Angle.`);
    }
    return;
  }

  if (state.mode === 'measure') {
    let pos = null;
    let kind = 'point';
    const hit = getKnifeSnapPoint(e);
    if (hit) {
      pos = hit.pos;
      kind = hit.kind;
    } else {
      const pt = getSnappedPoint(e);
      if (pt) pos = [pt.x, pt.y, pt.z];
    }
    if (!pos) return;
    if (state.measurePoints.length >= 2) {
      state.measurePoints = [{ pos, kind }];
    } else {
      state.measurePoints.push({ pos, kind });
    }
    updateMeasureVisuals();
    updateSelectionIndicator();
    if (state.measurePoints.length === 1) {
      setStatus(`Measure P1 (${kind}) at ${fmtPt(pos)} — click Point 2.`);
    } else {
      const a = state.measurePoints[0].pos;
      const b = state.measurePoints[1].pos;
      const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), dz = Math.abs(b[2] - a[2]);
      const d = Math.hypot(dx, dy, dz);
      setStatus(`Measured ${d.toFixed(2)} mm (ΔX ${dx.toFixed(1)}, ΔY ${dy.toFixed(1)}, ΔZ ${dz.toFixed(1)}). Click again to start a new measurement.`);
    }
    return;
  }

  if (state.mode === 'knife') {
    const hit = getKnifeSnapPoint(e);
    if (!hit) return;
    state.knifePoints.push(hit);
    syncKnifeUI();
    rebuildScene();
    setStatus(`Knife point ${state.knifePoints.length} (${hit.kind}). Click next point or press Enter / Apply Cut.`);
    return;
  }

  if (state.mode === 'line') {
    const pt = getSnappedPoint(e);
    if (!pt) return;
    if (state.linePoints.length >= 3) {
      const first = state.linePoints[0];
      if (Math.hypot(pt.x - first[0], pt.y - first[1], pt.z - first[2]) < 12) {
        closeLineShape();
        return;
      }
    }
    state.linePoints.push([pt.x, pt.y, pt.z]);
    rebuildScene();
    return;
  }

  const rect = canvas.getBoundingClientRect();
  mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouseNDC, camera);

  if (state.mode === 'edge') {
    const hits = raycaster.intersectObjects(edgePickMeshes.map(ed => ed.mesh), false);
    if (hits.length > 0) {
      const entry = edgePickMeshes.find(ed => ed.mesh === hits[0].object);
      if (entry) {
        commitTransformIfDirty();
        if (!e.shiftKey) state.selectedEdges.clear();
        if (e.altKey) {
          const part = getActivePart();
          const loop = findEdgeLoop(part, entry.edgeKey);
          for (const k of loop) state.selectedEdges.add(k);
          setStatus(`Selected edge loop (${loop.size} edges).`);
        } else {
          state.selectedEdges.add(entry.edgeKey);
        }
        rebuildScene();
      }
    }
    return;
  }

  if (state.mode === 'vertex') {
    const hits = raycaster.intersectObjects(vertPickMeshes.map(v => v.mesh), false);
    if (hits.length > 0) {
      const entry = vertPickMeshes.find(v => v.mesh === hits[0].object);
      if (entry) {
        commitTransformIfDirty();
        if (!e.shiftKey) {
          state.alignVertPicks = [{ partId: entry.partId, vertIdx: entry.vertIdx }];
          state.activePartId = entry.partId;
        } else {
          // Move to end if already picked so it becomes the latest (target) vertex
          state.alignVertPicks = state.alignVertPicks.filter(
            pk => !(pk.partId === entry.partId && pk.vertIdx === entry.vertIdx)
          );
          state.alignVertPicks.push({ partId: entry.partId, vertIdx: entry.vertIdx });
        }
        syncActiveSelectedVerts();
        rebuildAll();
      }
    }
    return;
  }

  if (state.mode === 'face') {
    const activePick = pickMeshes.filter(pm => pm.partId === state.activePartId);
    const hits = raycaster.intersectObjects(activePick.map(pm => pm.mesh), false);
    if (hits.length > 0) {
      // Deduplicate hit faces in depth order so repeated clicks at the same spot cycle through stacked faces
      const hitFaces = [];
      for (const h of hits) {
        const entry = activePick.find(pm => pm.mesh === h.object);
        if (!entry) continue;
        const fi = entry.triToFace[h.faceIndex];
        if (fi !== undefined && !hitFaces.includes(fi)) hitFaces.push(fi);
      }
      if (hitFaces.length > 0) {
        commitTransformIfDirty();
        let chosen = hitFaces[0];
        if (!e.shiftKey && state.selectedFaces.size === 1) {
          const cur = [...state.selectedFaces][0];
          const idx = hitFaces.indexOf(cur);
          if (idx >= 0 && hitFaces.length > 1) {
            chosen = hitFaces[(idx + 1) % hitFaces.length];
          }
        }
        if (!e.shiftKey) state.selectedFaces.clear();
        if (e.shiftKey && state.selectedFaces.has(chosen)) state.selectedFaces.delete(chosen);
        else state.selectedFaces.add(chosen);
        rebuildAll();
      }
    }
    return;
  }

  const hits = raycaster.intersectObjects(pickMeshes.map(pm => pm.mesh), false);
  if (hits.length > 0) {
    const hit = hits[0];
    const entry = pickMeshes.find(pm => pm.mesh === hit.object);
    if (!entry) return;
    commitTransformIfDirty();
    if (state.mode === 'object' && e.shiftKey) {
      if (state.activePartId) state.selectedPartIds.add(state.activePartId);
      if (state.selectedPartIds.has(entry.partId) && state.selectedPartIds.size > 1) {
        state.selectedPartIds.delete(entry.partId);
        if (state.activePartId === entry.partId) {
          state.activePartId = [...state.selectedPartIds][0] || null;
        }
      } else {
        state.selectedPartIds.add(entry.partId);
        state.activePartId = entry.partId;
      }
      state.alignVertPicks = state.alignVertPicks.filter(pk => isPartSelected(pk.partId));
      syncActiveSelectedVerts();
    } else {
      state.activePartId = entry.partId;
      state.selectedPartIds = new Set([entry.partId]);
    }
    rebuildAll();
  }
});

function deleteCurrentSelection() {
  if (state.xfBasePart) cancelTransform(true);
  if (state.faceOp) cancelFaceOp(true);
  if (state.rotOp) cancelRotOp(true);

  const part = getActivePart();
  if (!part) return;

  if (state.mode === 'object') {
    if (state.parts.length <= 1) {
      setStatus('Cannot delete the last remaining object.');
      return;
    }
    pushUndo();
    state.parts = state.parts.filter(p => p.id !== part.id);
    state.activePartId = state.parts[0]?.id || null;
    state.selectedFaces.clear();
    state.selectedEdges.clear();
    state.selectedVerts.clear();
    rebuildAll();
    setStatus(`Deleted object "${part.name}".`);
    return;
  }

  const sel = getCurrentSelectionSet();
  if (sel.size === 0) {
    setStatus(`Select at least one ${state.mode} to delete.`);
    return;
  }

  pushUndo();
  const { removedFaces } = deleteSelection(part, state.mode, sel);
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();
  setStatus(`Deleted ${sel.size} ${state.mode}(s) — removed ${removedFaces} face(s). (Ctrl+Z to undo)`);
}

document.getElementById('btn-delete-sel').addEventListener('click', deleteCurrentSelection);

// ---------- Keyboard Shortcuts ----------
let _tabChordActive = false;
let _tabChordTimer = null;

function clearTabChord() {
  _tabChordActive = false;
  if (_tabChordTimer) { clearTimeout(_tabChordTimer); _tabChordTimer = null; }
}

function focusTransformControl(numId, label) {
  const sec = document.getElementById('sec-transform');
  if (sec) {
    sec.classList.remove('collapsed');
    sec.classList.add('panel-active');
    sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  const inp = document.getElementById(numId);
  if (inp) {
    inp.focus();
    inp.select();
    setStatus(`${label} — type a value or use arrow keys (Enter to apply, Esc to cancel).`);
  }
}

function openHotkeysModal() {
  const modal = document.getElementById('hotkeys-modal');
  if (modal) modal.style.display = 'flex';
}
function closeHotkeysModal() {
  const modal = document.getElementById('hotkeys-modal');
  if (modal) modal.style.display = 'none';
}
document.getElementById('btn-hotkeys-modal')?.addEventListener('click', openHotkeysModal);
document.getElementById('hotkeys-close')?.addEventListener('click', closeHotkeysModal);
document.getElementById('hotkeys-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'hotkeys-modal') closeHotkeysModal();
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'Tab') {
    if (_tabChordTimer) clearTimeout(_tabChordTimer);
    _tabChordTimer = setTimeout(clearTabChord, 1200);
  }
});

window.addEventListener('keydown', (e) => {
  const keyLow = e.key.toLowerCase();
  const hotkeysModal = document.getElementById('hotkeys-modal');
  if (hotkeysModal && hotkeysModal.style.display !== 'none') {
    if (e.key === 'Escape') { e.preventDefault(); closeHotkeysModal(); }
    return;
  }

  // Transform shortcuts work even when a transform input is already focused
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && keyLow === 'z') { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && keyLow === 'y') { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
    if (keyLow === 'x') { e.preventDefault(); focusTransformControl('num-tx', 'Move X'); return; }
    if (keyLow === 'y') { e.preventDefault(); focusTransformControl('num-ty', 'Move Y'); return; }
    if (keyLow === 'z') { e.preventDefault(); focusTransformControl('num-tz', 'Move Z'); return; }
  }

  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
    if (e.key === 'Escape') {
      e.target.blur();
      if (state.xfBasePart) { e.preventDefault(); cancelTransform(false); }
    } else if (e.key === 'Enter' && e.target.closest('#sec-transform') && state.xfBasePart) {
      e.preventDefault();
      e.target.blur();
      commitTransformIfDirty();
      setStatus('Transform applied.');
    }
    return;
  }

  // Tab chord for Scale (Tab+A, Tab+X, Tab+Y, Tab+Z)
  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    _tabChordActive = true;
    if (_tabChordTimer) clearTimeout(_tabChordTimer);
    _tabChordTimer = setTimeout(clearTabChord, 1500);
    setStatus('Scale shortcut: press A (All), X, Y, or Z…');
    return;
  }
  if (_tabChordActive) {
    if (keyLow === 'a') { e.preventDefault(); clearTabChord(); focusTransformControl('num-sa', 'Scale All'); return; }
    if (keyLow === 'x') { e.preventDefault(); clearTabChord(); focusTransformControl('num-sx', 'Scale X'); return; }
    if (keyLow === 'y') { e.preventDefault(); clearTabChord(); focusTransformControl('num-sy', 'Scale Y'); return; }
    if (keyLow === 'z') { e.preventDefault(); clearTabChord(); focusTransformControl('num-sz', 'Scale Z'); return; }
    clearTabChord();
  }

  if (e.key === '?') { e.preventDefault(); openHotkeysModal(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteCurrentSelection(); }
  else if (e.key === '1') setMode('object');
  else if (e.key === '2') setMode('face');
  else if (e.key === '3') setMode('edge');
  else if (e.key === '4') setMode('vertex');
  else if (e.key === '5') setProjection(state.projection === 'persp' ? 'ortho' : 'persp');
  else if (e.key === '7') setCameraView('top');
  else if (e.key === '8') setCameraView('front');
  else if (e.key === '9') setCameraView('right');
  else if (e.key === '0') setCameraView('persp');
  else if (keyLow === 'k') setMode('knife');
  else if (keyLow === 'l') setMode('line');
  else if (keyLow === 'p') setMode('paint');
  else if (keyLow === 'm') setMode('measure');
  else if (keyLow === 'n') alignPerpendicularToFace();
  else if (keyLow === 'v') toggleSolidView();
  else if (keyLow === 'x') toggleXrayView();
  else if (keyLow === 'f') fillSelectedEdges();
  else if (keyLow === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setBoxSelectActive(!state.boxSelectActive); }
  else if (e.key === 'Enter') {
    if (state.mode === 'knife' && state.knifePoints.length >= 1) { e.preventDefault(); applyKnifeCut(); }
    else if (state.mode === 'line' && state.linePoints.length >= 1) { e.preventDefault(); closeLineShape(); }
    else if (state.rotOp) { e.preventDefault(); applyRotOp(); }
    else if (state.stampOp) { e.preventDefault(); applyStampOp(); }
    else if (state.faceOp) { e.preventDefault(); applyFaceOp(); }
    else if (state.xfBasePart) { e.preventDefault(); commitTransformIfDirty(); setStatus('Transform applied.'); }
  }
  else if (e.key === 'Escape') {
    if (state.boxSelectActive) { e.preventDefault(); setBoxSelectActive(false); setStatus('Box Select cancelled.'); }
    else if (state.refCalib) { e.preventDefault(); cancelRefCalib(false); }
    else if (state.mode === 'measure' && state.measurePoints.length > 0) { e.preventDefault(); clearMeasure(); }
    else if (state.mode === 'knife' && state.knifePoints.length > 0) { e.preventDefault(); cancelKnife(false); }
    else if (state.mode === 'line' && state.linePoints.length > 0) { e.preventDefault(); state.linePoints = []; rebuildScene(); setStatus('Line tool cleared.'); }
    else if (state.rotOp) { e.preventDefault(); cancelRotOp(false); }
    else if (state.stampOp) { e.preventDefault(); cancelStampOp(false); }
    else if (state.faceOp) { e.preventDefault(); cancelFaceOp(false); }
    else if (state.xfBasePart) { e.preventDefault(); cancelTransform(false); }
  }
});

function toggleSolidView() {
  state.displayMode = state.displayMode === 'solid' ? 'edit' : 'solid';
  const btn = document.getElementById('btn-solid-view');
  if (btn) btn.classList.toggle('active', state.displayMode === 'solid');
  rebuildScene();
  setStatus(state.displayMode === 'solid'
    ? 'Solid display mode — clean shaded solids with main feature edges only.'
    : 'Edit display mode — full mesh edges and twist highlights.');
}
document.getElementById('btn-solid-view').addEventListener('click', toggleSolidView);

function toggleXrayView() {
  state.xray = !state.xray;
  const btn = document.getElementById('btn-xray-view');
  if (btn) btn.classList.toggle('active', state.xray);
  rebuildScene();
  setStatus(state.xray
    ? 'X-Ray mode ON — see and select faces inside other objects (click again to cycle stacked faces).'
    : 'X-Ray mode OFF.');
}
document.getElementById('btn-xray-view').addEventListener('click', toggleXrayView);

function toggleGridView() {
  gridVisible = !gridVisible;
  if (gridHelper) gridHelper.visible = gridVisible;
  const btn = document.getElementById('btn-grid-view');
  if (btn) btn.classList.toggle('active', gridVisible);
  setStatus(gridVisible ? 'Grid visible.' : 'Grid hidden.');
}
document.getElementById('btn-grid-view').addEventListener('click', toggleGridView);

let axesVisible = true;
function toggleAxesView() {
  axesVisible = !axesVisible;
  if (axesHelper) axesHelper.visible = axesVisible;
  const btn = document.getElementById('btn-axes-view');
  if (btn) btn.classList.toggle('active', axesVisible);
  setStatus(axesVisible ? 'Axis markers visible.' : 'Axis markers hidden.');
}
document.getElementById('btn-axes-view')?.addEventListener('click', toggleAxesView);

document.getElementById('btn-global-apply')?.addEventListener('click', globalApply);
document.getElementById('btn-undo').addEventListener('click', undo);
document.getElementById('btn-redo').addEventListener('click', redo);

// ---------- Collapsible Side-Panel Sections ----------
function initCollapsiblePanels() {
  const storageKey = 'slidermodeler-collapsed-panels';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch {}

  const sections = document.querySelectorAll('#left-panel .panel-sec, #right-panel .panel-sec');
  sections.forEach((sec, idx) => {
    const head = sec.querySelector(':scope > .sec-head') || sec.querySelector(':scope > h3');
    if (!head) return;
    const key = sec.id || head.textContent.trim().slice(0, 32) || `sec-${idx}`;
    if (saved[key]) sec.classList.add('collapsed');

    head.addEventListener('click', (e) => {
      if (e.target.closest('button, input, select, label')) return;
      sec.classList.toggle('collapsed');
      saved[key] = sec.classList.contains('collapsed');
      try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch {}
    });
  });
}
initCollapsiblePanels();

// ---------- 3D Paint Layer & UV Map / Unwrap Panel ----------
function ensurePaintLayer(part) {
  let layer = state.uvPaintLayers.get(part.id);
  if (layer) return layer;
  const size = 1024;
  const paintCanvas = document.createElement('canvas');
  paintCanvas.width = size;
  paintCanvas.height = size;
  const paintCtx = paintCanvas.getContext('2d');

  const meshCanvas = document.createElement('canvas');
  meshCanvas.width = size;
  meshCanvas.height = size;
  const meshCtx = meshCanvas.getContext('2d');

  const tex = new THREE.CanvasTexture(meshCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  layer = { paintCanvas, paintCtx, meshCanvas, meshCtx, tex };
  state.uvPaintLayers.set(part.id, layer);
  compositePaintLayer(part);
  return layer;
}

function compositePaintLayer(part) {
  const layer = state.uvPaintLayers.get(part.id);
  if (!layer) return;
  const { meshCtx, meshCanvas, paintCanvas, tex } = layer;
  const baseHex = '#' + new THREE.Color(part.color ?? 0x60a5fa).getHexString();
  meshCtx.fillStyle = baseHex;
  meshCtx.fillRect(0, 0, meshCanvas.width, meshCanvas.height);
  meshCtx.drawImage(paintCanvas, 0, 0);
  tex.needsUpdate = true;
}

function updateUVPanel() {
  const canvas = document.getElementById('uv-preview');
  const infoEl = document.getElementById('uv-info');
  const statusEl = document.getElementById('uv-status');
  const checkerBtn = document.getElementById('btn-uv-checker');
  const texBtn = document.getElementById('btn-uv-tex-load');
  const paintBtn = document.getElementById('btn-uv-paint-mode');
  const eraserBtn = document.getElementById('btn-paint-eraser');
  const part = getActivePart();
  const isLight = document.documentElement.dataset.theme === 'light';

  if (checkerBtn) checkerBtn.classList.toggle('active', state.uvViewMode === 'checker');
  if (texBtn) texBtn.classList.toggle('active', state.uvViewMode === 'texture');
  if (paintBtn) paintBtn.classList.toggle('active-op', state.mode === 'paint');
  if (eraserBtn) eraserBtn.classList.toggle('active-op', state.paintEraser);

  if (!part) {
    if (statusEl) statusEl.textContent = '';
    if (infoEl) infoEl.textContent = 'No active part.';
    drawUVPreview(canvas, null, null, isLight);
    return;
  }

  const paintLayer = state.uvPaintLayers.get(part.id);
  const seamCount = Array.isArray(part.seams) ? part.seams.length : 0;
  if (part.uv && part.uv.islands) {
    if (statusEl) statusEl.textContent = `${part.uv.islands.length} isl`;
    if (infoEl) {
      infoEl.textContent = `${part.uv.islands.length} island(s) · ${part.uv.sheetWidthMm.toFixed(1)}×${part.uv.sheetHeightMm.toFixed(1)} mm · ${seamCount} seam(s)`;
    }
    drawUVPreview(canvas, part.uv, state.selectedFaces, isLight, paintLayer ? paintLayer.paintCanvas : null);
  } else {
    if (statusEl) statusEl.textContent = seamCount ? `${seamCount} seam` : '';
    if (infoEl) {
      infoEl.textContent = seamCount
        ? `${seamCount} seam(s) marked — click Unwrap UV.`
        : 'Select edges to mark seams (or Auto Seams), then click Unwrap UV.';
    }
    drawUVPreview(canvas, null, null, isLight);
  }
}

document.getElementById('btn-uv-mark-seam')?.addEventListener('click', () => {
  const part = getActivePart();
  if (!part) return;
  if (state.selectedEdges.size === 0) {
    setStatus('Switch to Edge mode (3) and select one or more edges to mark as seams.');
    return;
  }
  pushUndo();
  const set = new Set(part.seams || []);
  for (const key of state.selectedEdges) set.add(key);
  part.seams = [...set];
  rebuildAll();
  setStatus(`Marked ${state.selectedEdges.size} edge(s) as UV seam(s).`);
});

document.getElementById('btn-uv-clear-seam')?.addEventListener('click', () => {
  const part = getActivePart();
  if (!part || !part.seams || !part.seams.length) {
    setStatus('No seams to clear on active part.');
    return;
  }
  pushUndo();
  if (state.selectedEdges.size > 0) {
    const set = new Set(part.seams);
    for (const key of state.selectedEdges) set.delete(key);
    part.seams = [...set];
    setStatus('Cleared seams on selected edges.');
  } else {
    part.seams = [];
    setStatus('Cleared all UV seams on active part.');
  }
  rebuildAll();
});

document.getElementById('btn-uv-auto-seam')?.addEventListener('click', () => {
  const part = getActivePart();
  if (!part) return;
  pushUndo();
  part.seams = autoMarkSeams(part, 55);
  rebuildAll();
  setStatus(`Auto-marked ${part.seams.length} sharp edge(s) (>55°) as seams.`);
});

document.getElementById('btn-uv-unwrap')?.addEventListener('click', () => {
  const part = getActivePart();
  if (!part) return;
  pushUndo();
  if (!part.seams || part.seams.length === 0) {
    part.seams = autoMarkSeams(part, 55);
  }
  part.uv = unwrapPart(part, { paddingMm: 6 });
  if (state.uvViewMode === 'none') state.uvViewMode = 'checker';
  rebuildAll();
  setStatus(`Unwrapped "${part.name}" into ${part.uv.islands.length} UV island(s) (${part.uv.sheetWidthMm.toFixed(1)}×${part.uv.sheetHeightMm.toFixed(1)} mm).`);
});

document.getElementById('btn-uv-checker')?.addEventListener('click', () => {
  const part = getActivePart();
  if (part && !part.uv) {
    if (!part.seams || !part.seams.length) part.seams = autoMarkSeams(part, 55);
    part.uv = unwrapPart(part, { paddingMm: 6 });
  }
  state.uvViewMode = state.uvViewMode === 'checker' ? 'none' : 'checker';
  rebuildAll();
  setStatus(state.uvViewMode === 'checker' ? 'UV Checker texture applied to 3D model.' : 'UV Checker texture hidden.');
});

const uvTexInput = document.getElementById('uv-tex-input');
document.getElementById('btn-uv-tex-load')?.addEventListener('click', () => {
  const part = getActivePart();
  if (!part) return;
  if (state.uvViewMode === 'texture' && state.uvCustomTextures.has(part.id)) {
    state.uvViewMode = 'none';
    rebuildAll();
    setStatus('Custom UV texture hidden.');
    return;
  }
  uvTexInput?.click();
});

uvTexInput?.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  const part = getActivePart();
  if (!file || !part) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      if (!part.uv) {
        if (!part.seams || !part.seams.length) part.seams = autoMarkSeams(part, 55);
        part.uv = unwrapPart(part, { paddingMm: 6 });
      }
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const old = state.uvCustomTextures.get(part.id);
      if (old) old.dispose();
      state.uvCustomTextures.set(part.id, tex);
      state.uvViewMode = 'texture';
      rebuildAll();
      setStatus(`Applied UV texture "${file.name}" to "${part.name}".`);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

async function saveBlobWithDialog(blob, suggestedName, mimeType, ext, description) {
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName,
        types: [{
          description,
          accept: { [mimeType]: [ext] }
        }]
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // Fall through to anchor download if picker is blocked (e.g. cross-origin/sandboxed iframe)
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
  return 'downloaded';
}

document.getElementById('btn-uv-export-svg')?.addEventListener('click', async () => {
  const part = getActivePart();
  if (!part) return;
  if (!part.uv) {
    if (!part.seams || !part.seams.length) part.seams = autoMarkSeams(part, 55);
    part.uv = unwrapPart(part, { paddingMm: 6 });
    updateUVPanel();
  }
  const svg = exportUVToSVG(part.uv, part.name);
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const filename = `${part.name.replace(/[^a-z0-9_-]+/gi, '_')}_uv_1to1.svg`;
  const res = await saveBlobWithDialog(blob, filename, 'image/svg+xml', '.svg', 'SVG Pattern (1:1 mm)');
  if (res === 'cancelled') {
    setStatus('SVG export cancelled.');
  } else {
    setStatus(`Exported 1:1 mm SVG pattern for "${part.name}".`);
  }
});

async function triggerUVPNGExport(includeDrawing) {
  const part = getActivePart();
  if (!part) return;
  if (!part.uv) {
    if (!part.seams || !part.seams.length) part.seams = autoMarkSeams(part, 55);
    part.uv = unwrapPart(part, { paddingMm: 6 });
    updateUVPanel();
  }
  const layer = state.uvPaintLayers.get(part.id);
  const dataUrl = exportUVToPNG(part.uv, layer ? layer.paintCanvas : null, { includeDrawing });
  const blob = await (await fetch(dataUrl)).blob();
  const suffix = includeDrawing ? '_uv_with_drawing.png' : '_uv_map.png';
  const filename = `${part.name.replace(/[^a-z0-9_-]+/gi, '_')}${suffix}`;
  const res = await saveBlobWithDialog(blob, filename, 'image/png', '.png', 'PNG Image');
  if (res === 'cancelled') {
    setStatus('PNG export cancelled.');
  } else {
    setStatus(includeDrawing
      ? `Exported unwrapped UV map + 3D drawing PNG for "${part.name}".`
      : `Exported unwrapped UV map PNG for "${part.name}".`);
  }
}

document.getElementById('btn-uv-export-png')?.addEventListener('click', () => triggerUVPNGExport(false));
document.getElementById('btn-uv-export-png-draw')?.addEventListener('click', () => triggerUVPNGExport(true));

document.getElementById('btn-uv-paint-mode')?.addEventListener('click', () => {
  setMode(state.mode === 'paint' ? 'object' : 'paint');
});

document.getElementById('paint-color')?.addEventListener('input', (e) => {
  state.paintColor = e.target.value;
  state.paintEraser = false;
  updateUVPanel();
});

document.getElementById('paint-size')?.addEventListener('input', (e) => {
  state.paintSize = Number(e.target.value) || 10;
});

document.getElementById('btn-paint-eraser')?.addEventListener('click', () => {
  state.paintEraser = !state.paintEraser;
  updateUVPanel();
  setStatus(state.paintEraser ? 'Paint Eraser enabled.' : 'Paint Brush enabled.');
});

document.getElementById('btn-paint-clear')?.addEventListener('click', () => {
  const part = getActivePart();
  if (!part) return;
  const layer = state.uvPaintLayers.get(part.id);
  if (!layer) {
    setStatus('No 3D drawing to clear on active part.');
    return;
  }
  layer.paintCtx.clearRect(0, 0, layer.paintCanvas.width, layer.paintCanvas.height);
  compositePaintLayer(part);
  updateUVPanel();
  setStatus(`Cleared 3D drawing on "${part.name}".`);
});

// ---------- Project Save/Open (.smod) & Wavefront OBJ Export/Import ----------
async function saveProjectFile() {
  if (!state.parts.length) {
    setStatus('Nothing to save — add a part first.');
    return;
  }
  const stamps = loadCustomStamps();
  const json = serializeProject(state, { customStamps: stamps });
  const blob = new Blob([json], { type: 'application/json' });
  const baseName = (getActivePart()?.name || 'model').replace(/[^a-z0-9_-]+/gi, '_');
  const res = await saveBlobWithDialog(
    blob,
    `${baseName}.smod`,
    'application/json',
    '.smod',
    'SliderModeler Project (.smod)'
  );
  if (res === 'cancelled') {
    setStatus('Project save cancelled.');
  } else {
    const stampNote = stamps.length ? `, ${stamps.length} custom stamp${stamps.length === 1 ? '' : 's'}` : '';
    setStatus(`Saved project "${baseName}.smod" (${state.parts.length} part${state.parts.length === 1 ? '' : 's'}${stampNote}).`);
  }
}

function newProjectFile() {
  if (state.parts.length > 0 && !confirm('Start a new empty project? Any unsaved changes will be lost.')) {
    return;
  }
  cancelFaceOp?.();
  cancelRotateOp?.();
  cancelTransformPreview?.();
  cancelKnife?.();
  cancelLine?.();

  for (const layer of state.uvPaintLayers.values()) {
    if (layer?.tex) layer.tex.dispose();
  }
  state.uvPaintLayers.clear();
  for (const tex of state.uvCustomTextures.values()) {
    if (tex) tex.dispose();
  }
  state.uvCustomTextures.clear();

  state.parts = [];
  state.activePartId = null;
  state.selectedPartIds?.clear?.();
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  state.undoStack = [];
  state.redoStack = [];
  rebuildAll();
  setStatus('Started a new empty project.');
}

async function openProjectText(text, filename = 'project.smod') {
  const loaded = deserializeProject(text);
  pushUndo();

  // Dispose old paint/custom textures
  for (const layer of state.uvPaintLayers.values()) {
    if (layer?.tex) layer.tex.dispose();
  }
  state.uvPaintLayers.clear();
  for (const tex of state.uvCustomTextures.values()) {
    if (tex) tex.dispose();
  }
  state.uvCustomTextures.clear();

  state.parts = loaded.parts;
  state.activePartId = loaded.activePartId;
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  state.uvViewMode = loaded.uvViewMode;
  state.displayMode = loaded.displayMode;
  if (loaded.projection && loaded.projection !== state.projection) {
    setProjection(loaded.projection);
  }

  // Restore embedded 3D paint layers
  const paintEntries = Object.entries(loaded.paintLayers || {});
  if (paintEntries.length) {
    await Promise.all(paintEntries.map(([partId, dataUrl]) => new Promise((resolve) => {
      const part = state.parts.find(p => p.id === partId);
      if (!part || typeof dataUrl !== 'string') return resolve();
      const img = new Image();
      img.onload = () => {
        const layer = ensurePaintLayer(part);
        layer.paintCtx.clearRect(0, 0, layer.paintCanvas.width, layer.paintCanvas.height);
        layer.paintCtx.drawImage(img, 0, 0, layer.paintCanvas.width, layer.paintCanvas.height);
        compositePaintLayer(part);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = dataUrl;
    })));
  }

  // Restore embedded custom stamps (merge by id so existing local stamps are preserved)
  let restoredStamps = 0;
  if (Array.isArray(loaded.customStamps) && loaded.customStamps.length) {
    const existing = loadCustomStamps();
    const byId = new Map(existing.map(s => [s.id, s]));
    for (const st of loaded.customStamps) {
      byId.set(st.id, st);
      restoredStamps++;
    }
    saveCustomStamps([...byId.values()]);
    populateCustomStampOptions();
    renderStampsModalList();
  }

  rebuildAll();
  const stampNote = restoredStamps ? `, ${restoredStamps} custom stamp${restoredStamps === 1 ? '' : 's'}` : '';
  setStatus(`Opened "${filename}" (${state.parts.length} part${state.parts.length === 1 ? '' : 's'}${stampNote}).`);
}

async function exportOBJFile() {
  const visibleParts = state.parts.filter(p => p.visible !== false);
  const targets = visibleParts.length ? visibleParts : state.parts;
  if (!targets.length) {
    setStatus('Nothing to export — add a part first.');
    return;
  }
  const objText = exportPartsToOBJ(targets);
  const blob = new Blob([objText], { type: 'text/plain' });
  const baseName = (getActivePart()?.name || 'model').replace(/[^a-z0-9_-]+/gi, '_');
  const res = await saveBlobWithDialog(
    blob,
    `${baseName}.obj`,
    'text/plain',
    '.obj',
    'Wavefront OBJ (.obj)'
  );
  if (res === 'cancelled') {
    setStatus('OBJ export cancelled.');
  } else {
    const withUV = targets.filter(p => p.uv && p.uv.faceUVs).length;
    setStatus(`Exported "${baseName}.obj" (${targets.length} part${targets.length === 1 ? '' : 's'}, ${withUV} with UVs).`);
  }
}

function importOBJText(text, filename = 'model.obj') {
  const imported = importPartsFromOBJ(text, {
    genIdFn: genId,
    nextColorFn: nextColor,
    colorStart: state.colorCounter
  });
  if (!imported.length) {
    setStatus(`No valid mesh faces found in "${filename}".`);
    return;
  }

  // Compute combined bounding box of imported parts
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const p of imported) {
    for (const v of p.verts) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
  }
  const extentX = maxX - minX;
  const extentY = maxY - minY;
  const extentZ = maxZ - minZ;
  const maxExtent = Math.max(extentX, extentY, extentZ);

  // Auto-scale meter-scale OBJ exports (e.g. < 10mm) up to ~150mm so they're visible in mm workspace
  let scaleApplied = 1;
  if (maxExtent > 0 && maxExtent < 10) {
    scaleApplied = 150 / maxExtent;
    for (const p of imported) {
      for (const v of p.verts) {
        v[0] *= scaleApplied;
        v[1] *= scaleApplied;
        v[2] *= scaleApplied;
      }
    }
  }

  pushUndo();
  state.colorCounter += imported.length;
  for (const p of imported) state.parts.push(p);
  state.activePartId = imported[0].id;
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();

  const withUV = imported.filter(p => p.uv).length;
  const scaleNote = scaleApplied !== 1 ? `, auto-scaled ${scaleApplied.toFixed(1)}× from meters to mm` : '';
  setStatus(`Imported "${filename}" (${imported.length} part${imported.length === 1 ? '' : 's'}, ${withUV} with UVs${scaleNote}).`);
}

async function exportSTLFile() {
  const visibleParts = state.parts.filter(p => p.visible !== false);
  const targets = visibleParts.length ? visibleParts : state.parts;
  if (!targets.length) {
    setStatus('Nothing to export — add a part first.');
    return;
  }
  const stlBuf = exportPartsToSTL(targets);
  const blob = new Blob([stlBuf], { type: 'application/octet-stream' });
  const baseName = (getActivePart()?.name || 'model').replace(/[^a-z0-9_-]+/gi, '_');
  const res = await saveBlobWithDialog(
    blob,
    `${baseName}.stl`,
    'application/octet-stream',
    '.stl',
    'STL 3D Model (.stl)'
  );
  if (res === 'cancelled') {
    setStatus('STL export cancelled.');
  } else {
    setStatus(`Exported "${baseName}.stl" (${targets.length} part${targets.length === 1 ? '' : 's'}).`);
  }
}

function importSTLBuffer(arrayBuffer, filename = 'model.stl') {
  const imported = importPartsFromSTL(arrayBuffer, {
    name: filename,
    genIdFn: genId,
    nextColorFn: nextColor,
    colorStart: state.colorCounter
  });
  if (!imported.length) {
    setStatus(`No valid triangles found in "${filename}".`);
    return;
  }

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const p of imported) {
    for (const v of p.verts) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
  }
  const maxExtent = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  let scaleApplied = 1;
  if (maxExtent > 0 && maxExtent < 10) {
    scaleApplied = 150 / maxExtent;
    for (const p of imported) {
      for (const v of p.verts) {
        v[0] *= scaleApplied;
        v[1] *= scaleApplied;
        v[2] *= scaleApplied;
      }
    }
  }

  pushUndo();
  state.colorCounter += imported.length;
  for (const p of imported) state.parts.push(p);
  state.activePartId = imported[0].id;
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  rebuildAll();

  const scaleNote = scaleApplied !== 1 ? `, auto-scaled ${scaleApplied.toFixed(1)}× from meters to mm` : '';
  setStatus(`Imported "${filename}" (${imported[0].verts.length} verts, ${imported[0].faces.length} tris${scaleNote}).`);
}

// Topbar dropdown menus (File, Tools, Edit, Snap, View, Docs)
// Stay open until their own trigger button is clicked again.
function closeAllMenus() {
  document.querySelectorAll('#topbar .dropdown-menu').forEach(menu => { menu.hidden = true; });
  document.querySelectorAll('#topbar .menu-trigger').forEach(btn => {
    if (btn.id === 'btn-tools-menu' && ['knife', 'line', 'paint', 'measure'].includes(state.mode)) return;
    btn.classList.remove('active');
  });
}
function closeFileMenu() {}

document.querySelectorAll('#topbar .menu-trigger').forEach(trigger => {
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const menuId = trigger.dataset.menu;
    const menu = menuId ? document.getElementById(menuId) : null;
    if (!menu) return;
    if (menu.hidden) {
      const rect = trigger.getBoundingClientRect();
      menu.style.left = `${Math.min(rect.left, window.innerWidth - 220)}px`;
      menu.style.top = `${rect.bottom + 4}px`;
      menu.hidden = false;
      trigger.classList.add('active');
    } else {
      menu.hidden = true;
      if (!(trigger.id === 'btn-tools-menu' && ['knife', 'line', 'paint', 'measure'].includes(state.mode))) {
        trigger.classList.remove('active');
      }
    }
  });
});

document.getElementById('btn-file-new')?.addEventListener('click', () => { closeFileMenu(); newProjectFile(); });
document.getElementById('btn-file-save')?.addEventListener('click', () => { closeFileMenu(); saveProjectFile(); });
document.getElementById('btn-file-export-obj')?.addEventListener('click', () => { closeFileMenu(); exportOBJFile(); });
document.getElementById('btn-file-export-stl')?.addEventListener('click', () => { closeFileMenu(); exportSTLFile(); });
document.getElementById('btn-file-manage-stamps')?.addEventListener('click', () => { closeFileMenu(); openStampsModal(); });

document.getElementById('btn-file-open')?.addEventListener('click', () => {
  closeFileMenu();
  const inp = document.getElementById('file-open-input');
  if (inp) { inp.value = ''; inp.click(); }
});

document.getElementById('file-open-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    await openProjectText(text, file.name);
  } catch (err) {
    setStatus(`Failed to open "${file.name}": ${err.message || err}`);
  }
});

document.getElementById('btn-file-import-obj')?.addEventListener('click', () => {
  closeFileMenu();
  const inp = document.getElementById('file-import-obj-input');
  if (inp) { inp.value = ''; inp.click(); }
});

document.getElementById('file-import-obj-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    importOBJText(text, file.name);
  } catch (err) {
    setStatus(`Failed to import "${file.name}": ${err.message || err}`);
  }
});

document.getElementById('btn-file-import-stl')?.addEventListener('click', () => {
  closeFileMenu();
  const inp = document.getElementById('file-import-stl-input');
  if (inp) { inp.value = ''; inp.click(); }
});

document.getElementById('file-import-stl-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    importSTLBuffer(buf, file.name);
  } catch (err) {
    setStatus(`Failed to import "${file.name}": ${err.message || err}`);
  }
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveProjectFile();
  }
});

// ---------- Resize & Render Loop ----------
function resize() {
  const wrap = document.getElementById('viewport-wrap');
  const w = wrap.clientWidth, h = wrap.clientHeight;
  renderer.setSize(w, h, false);
  perspCamera.aspect = w / Math.max(h, 1);
  perspCamera.updateProjectionMatrix();
  updateOrthoFrustum();
}
window.addEventListener('resize', resize);

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  updateScreenSizedMarkers();
  renderer.render(scene, camera);
}

// ---------- Primitives Management (Default + Custom) ----------
const CUSTOM_PRIMITIVES_KEY = 'lopo-custom-primitives';
const PRIMITIVES_SEEDED_KEY = 'lopo-primitives-v2-seeded';

const DEFAULT_PRIMITIVES = [
  { id: 'builtin_box', builtin: 'box', name: 'Box', icon: '▭', display: true, title: 'Add Box' },
  { id: 'builtin_cylinder', builtin: 'cylinder', name: 'Cylinder', icon: '⬭', display: true, title: 'Add Cylinder' },
  { id: 'builtin_wedge', builtin: 'wedge', name: 'Wedge', icon: '◣', display: true, title: 'Add Wedge' },
  { id: 'builtin_cone', builtin: 'cone', name: 'Nose Cone', icon: '▲', display: true, title: 'Add Nose Cone' },
  { id: 'builtin_fuselage', builtin: 'fuselage', name: 'Fuselage', icon: '✈', display: true, title: 'Add Fuselage' },
  { id: 'builtin_wing', builtin: 'wing', name: 'Wing', icon: '▱', display: true, title: 'Add Wing' },
  { id: 'builtin_p47', builtin: 'p47', name: 'P-47', icon: '✈', display: true, title: 'Add 900mm foamboard-ready P-47 Thunderbolt (9 parts)' }
];

function loadCustomPrimitives() {
  try {
    const raw = localStorage.getItem(CUSTOM_PRIMITIVES_KEY);
    const seeded = localStorage.getItem(PRIMITIVES_SEEDED_KEY);
    let list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) list = [];
    if (!seeded) {
      const existingIds = new Set(list.map(p => p.id));
      const defaultsToAdd = DEFAULT_PRIMITIVES.filter(d => !existingIds.has(d.id)).map(d => ({ ...d }));
      list = [...defaultsToAdd, ...list];
      localStorage.setItem(CUSTOM_PRIMITIVES_KEY, JSON.stringify(list));
      localStorage.setItem(PRIMITIVES_SEEDED_KEY, '1');
    }
    return list;
  } catch {
    return DEFAULT_PRIMITIVES.map(d => ({ ...d }));
  }
}

function saveCustomPrimitives(list) {
  try {
    localStorage.setItem(CUSTOM_PRIMITIVES_KEY, JSON.stringify(list));
  } catch { /* ignore storage errors */ }
}

function serializePartsForPrimitive(parts) {
  return parts.map(p => ({
    name: p.name || 'Part',
    verts: (p.verts || []).map(v => [+v[0], +v[1], +v[2]]),
    faces: (p.faces || []).map(f => [...f]),
    looseEdges: (p.looseEdges || []).map(e => [+e[0], +e[1]]),
    color: p.color || null
  }));
}

function addCustomPrimitive(pr) {
  if (!pr || !Array.isArray(pr.parts) || !pr.parts.length) return;
  commitTransformIfDirty();
  pushUndo();
  const added = [];
  for (const sp of pr.parts) {
    const part = {
      id: genId(),
      name: sp.name || pr.name,
      verts: (sp.verts || []).map(v => [+v[0], +v[1], +v[2]]),
      faces: (sp.faces || []).map(f => [...f]),
      looseEdges: (sp.looseEdges || []).map(e => [+e[0], +e[1]]),
      color: sp.color || nextColor(state.colorCounter++),
      visible: true
    };
    state.parts.push(part);
    added.push(part);
  }
  state.activePartId = added[0].id;
  state.selectedPartIds = new Set(added.map(p => p.id));
  state.selectedFaces.clear();
  state.selectedEdges.clear();
  state.selectedVerts.clear();
  resetTransformSliders();
  rebuildAll();
  setStatus(`Added custom primitive "${pr.name}" (${added.length} part${added.length === 1 ? '' : 's'}).`);
}

function populateCustomPrimitiveButtons() {
  const grid = document.getElementById('prim-btn-grid');
  if (!grid) return;
  grid.innerHTML = '';
  for (const pr of loadCustomPrimitives()) {
    if (pr.display === false) continue;
    const btn = document.createElement('button');
    btn.className = 'prim-btn';
    const icon = pr.icon || '⬡';
    btn.textContent = `${icon} ${pr.name}`;
    btn.title = pr.title || `Add primitive "${pr.name}"`;
    if (pr.builtin) {
      btn.dataset.prim = pr.builtin;
      btn.addEventListener('click', () => addPrimitive(pr.builtin));
    } else {
      btn.dataset.customPrim = '1';
      btn.addEventListener('click', () => addCustomPrimitive(pr));
    }
    grid.appendChild(btn);
  }
}

function renderPrimitivesModal() {
  const listEl = document.getElementById('primitives-list');
  if (!listEl) return;
  const list = loadCustomPrimitives();
  listEl.innerHTML = '';
  if (!list.length) {
    listEl.innerHTML = '<div class="stamps-empty">No primitives saved. Select an object and click "⬡ Save Prim" in Groups / Parts, or click "⬆ Load" below.</div>';
    return;
  }
  for (const pr of list) {
    const icon = pr.icon || '⬡';
    const subText = pr.builtin
      ? 'Default primitive'
      : `${(pr.parts?.length || 0)} part(s) · ${(pr.parts || []).reduce((s, p) => s + (p.verts?.length || 0), 0)} verts · ${(pr.parts || []).reduce((s, p) => s + (p.faces?.length || 0), 0)} faces`;
    const row = document.createElement('div');
    row.className = 'stamp-row';
    row.innerHTML = `
      <div class="stamp-meta">
        <div class="stamp-name">${icon} ${pr.name}</div>
        <div class="stamp-sub">${subText}</div>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <label class="chk" style="font-size:11px;" title="Show in Add Primitive / Shape panel">
          <input type="checkbox" data-disp="${pr.id}" ${pr.display !== false ? 'checked' : ''} /> Display
        </label>
        <button class="mini-btn danger" data-del="${pr.id}">Delete</button>
      </div>
    `;
    row.querySelector('[data-disp]')?.addEventListener('change', (e) => {
      const next = loadCustomPrimitives().map(x => x.id === pr.id ? { ...x, display: e.target.checked } : x);
      saveCustomPrimitives(next);
      populateCustomPrimitiveButtons();
      setStatus(`${e.target.checked ? 'Showing' : 'Hid'} primitive "${pr.name}" in Add Primitive panel.`);
    });
    row.querySelector('[data-del]')?.addEventListener('click', () => {
      const next = loadCustomPrimitives().filter(x => x.id !== pr.id);
      saveCustomPrimitives(next);
      populateCustomPrimitiveButtons();
      renderPrimitivesModal();
      setStatus(`Deleted primitive "${pr.name}".`);
    });
    listEl.appendChild(row);
  }
}

document.getElementById('btn-save-primitive')?.addEventListener('click', async () => {
  commitTransformIfDirty();
  const sel = getSelectedParts().filter(p => !p.isRefImage);
  const targets = sel.length ? sel : (getActivePart() && !getActivePart().isRefImage ? [getActivePart()] : []);
  if (!targets.length) {
    setStatus('Select a 3D object to save as a custom Primitive.');
    return;
  }
  const defaultName = targets.length === 1 ? targets[0].name : `${targets[0].name} Group`;
  const name = await showInputModal('Save as Custom Primitive:', defaultName);
  if (!name || !name.trim()) return;
  const prim = {
    id: 'pr_' + Math.random().toString(36).slice(2, 8),
    name: name.trim(),
    display: true,
    parts: serializePartsForPrimitive(targets)
  };
  const list = loadCustomPrimitives();
  list.push(prim);
  saveCustomPrimitives(list);
  populateCustomPrimitiveButtons();
  setStatus(`Saved custom primitive "${prim.name}" (${targets.length} part${targets.length === 1 ? '' : 's'}).`);
});

document.getElementById('btn-file-manage-primitives')?.addEventListener('click', () => {
  closeFileMenu();
  renderPrimitivesModal();
  const modal = document.getElementById('primitives-modal');
  if (modal) modal.style.display = 'flex';
});

document.getElementById('primitives-close')?.addEventListener('click', () => {
  const modal = document.getElementById('primitives-modal');
  if (modal) modal.style.display = 'none';
});

document.getElementById('primitives-load')?.addEventListener('click', () => {
  const inp = document.getElementById('prim-load-input');
  if (inp) { inp.value = ''; inp.click(); }
});

document.getElementById('prim-load-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'Custom Primitive';
  try {
    let imported = [];
    if (lower.endsWith('.obj')) {
      const text = await file.text();
      imported = importPartsFromOBJ(text, {
        genIdFn: genId,
        nextColorFn: nextColor,
        colorStart: state.colorCounter
      });
    } else if (lower.endsWith('.stl')) {
      const buf = await file.arrayBuffer();
      imported = importPartsFromSTL(buf, {
        name: baseName,
        genIdFn: genId,
        nextColorFn: nextColor,
        colorStart: state.colorCounter
      });
    } else if (lower.endsWith('.smod') || lower.endsWith('.json')) {
      const text = await file.text();
      const loaded = deserializeProject(text);
      imported = (loaded.parts || []).filter(p => !p.isRefImage);
    } else {
      setStatus(`Unsupported primitive file format: "${file.name}". Use .obj, .stl, or .smod.`);
      return;
    }

    if (!imported.length) {
      setStatus(`No valid 3D mesh found in "${file.name}".`);
      return;
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of imported) {
      for (const v of p.verts || []) {
        if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
        if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
        if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
      }
    }
    const maxExtent = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    if (maxExtent > 0 && maxExtent < 10) {
      const s = 150 / maxExtent;
      for (const p of imported) {
        for (const v of p.verts || []) {
          v[0] *= s; v[1] *= s; v[2] *= s;
        }
      }
    }

    const name = await showInputModal('Name for loaded Primitive:', baseName);
    if (!name || !name.trim()) return;
    const prim = {
      id: 'pr_' + Math.random().toString(36).slice(2, 8),
      name: name.trim(),
      display: true,
      parts: serializePartsForPrimitive(imported)
    };
    const list = loadCustomPrimitives();
    list.push(prim);
    saveCustomPrimitives(list);
    populateCustomPrimitiveButtons();
    renderPrimitivesModal();
    setStatus(`Loaded custom primitive "${prim.name}" from "${file.name}".`);
  } catch (err) {
    setStatus(`Failed to load primitive "${file.name}": ${err.message || err}`);
  }
});

// ---------- Init ----------
populateCustomPrimitiveButtons();
initDevLog(getDebugState);
resize();
addPrimitive('fuselage');
applySliderResolution('normal', true);
animate();
