# LOpo (SliderModeler) — User Guide

This guide covers how to navigate, model, unwrap UVs, paint in 3D, and save/export projects in **LOpo**.

---

## 1. Interface Overview

- **Top Toolbar**: Selection & modeling modes, snapping controls, camera/projection controls, File Save/Open/OBJ Import/Export, Undo/Redo, and Light/Dark theme toggle.
- **Left Panel**: Primitives (`Box`, `Cylinder`, `Wedge`, `Nose Cone`, `Fuselage`, `Wing`), Groups/Parts list, Mirror Mode, and Reference Image Planes.
- **Center Viewport**: Interactive 3D canvas with top status bar, live **Perspective / Orthographic** badge, and bottom snap/selection readout.
- **Right Panel**: Slider Resolution, Element Inspector, Transform, Rotate, Push/Pull/Extrude/Inset, Stamp Shape, Booleans (CSG), UV Map & Unwrap (with 3D Paint & 2D UV preview), Knife Tool, and Line Tool.
  - *Tip:* Click any section header in the left or right panel to collapse or expand it.

---

## 2. Viewport Navigation & Camera

- **Orbit**: Left-drag on empty space (or middle-drag)
- **Pan**: Right-drag (or `Shift` + middle-drag)
- **Zoom**: Mouse wheel
- **Projection Toggle (`5`)**: Click `→ Ortho` / `→ Persp` to switch between Perspective and parallax-free 1:1 Orthographic view. The badge in the top-right corner of the viewport always shows the active mode.
- **Standard Views**: `3D`, `Top` (XZ), `Front` (YZ), `Side` (XY), and `⊥ Face` (`N`) to align the camera perpendicular to the currently selected face.
- **Solid Display (`V`)**: Toggles clean shaded solid view with main feature edges only.

---

## 3. Selection Modes & Editing

Switch modes from the top toolbar or number keys:

1. **Object (`1`)** — Select whole parts to move, scale, rotate, duplicate, mirror, or run CSG booleans.
2. **Face (`2`)** — Select one or more faces (`Shift+Click` for multi-select) to Push/Pull, Extrude, Inset, Stamp shapes, or align the camera (`N`).
3. **Edge (`3`)** — Select edges (`Shift+Click` for multi-select, `Alt+Click` or `⟳ Loop` to select an entire edge loop).
   - **Fill Face (`F` / `◪ Fill`)**: Select 3 or more edges around an opening and press `F` to close the hole. Existing vertices are reused (no duplicates), and 5+ edge n-gons are automatically triangulated.
   - **Scale by Edge**: In the **Inspector**, enter a **Target mm** length for a selected edge to scale the whole part proportionally to match that exact dimension.
4. **Vertex (`4`)** — Select and move individual vertices with exact millimeter sliders.
5. **Delete (`Delete` / `Backspace`)** — Deletes the currently selected object, face, edge, or vertex.

### Slider Resolution
Use the **Slider Resolution** pills at the top of the right panel to control slider precision:
- **Coarse**: `10mm` step (`±300mm`)
- **Normal**: `1mm` step (`±150mm`)
- **Fine**: `0.25mm` step (`±40mm`)
- **Ultra**: `0.1mm` step (`±15mm`)

All Transform, Rotate, and Face operations preview live and require clicking **Apply** (or **Cancel**) to commit to the undo stack.

---

## 4. Modeling Tools

### Push/Pull, Extrude & Inset
In **Face** mode, select a face and choose:
- **Push / Pull**: Moves the face along its normal while stretching adjacent walls.
- **Extrude**: Creates new side walls and extends the face along its normal.
- **Inset**: Creates a clean quad border inside the selected face.

### Knife Tool (`K`)
1. Switch to **✂ Knife** (`K`).
2. Click an edge or vertex, then click across a face to another edge or vertex.
3. Click **Apply Cut** (or press `Enter`) to split the face cleanly.

### Draw / Line Tool (`L`)
1. Switch to **╱ Draw** (`L`).
2. Click in the viewport to place points (snaps to grid, faces, and vertices/intersections when enabled).
3. Click near the first point or press **Close Shape** to create a new planar part.

### Stamp Shape on Face
In **Face** mode, select a face, pick a preset (`Rectangle`, `9g Servo (23×12mm)`, or `Polygon / Circle`), adjust dimensions/offset, and click **Stamp** to imprint clean topology directly onto the face (ready for Push/Pull or Extrude).

### Mirror Mode
1. Select a part and choose an axis (`Z`, `X`, or `Y`) in **Mirror Mode**.
2. Click **Mirror** to split the model and edit one half with a live ghost reflection.
3. Use **Align Seam** to snap center vertices onto the mirror plane, and apply/finish when done.

### Booleans (CSG)
Select two parts and use **Union**, **Subtract**, or **Intersect** in the **Booleans** panel to perform manifold CSG operations.

### Measure Tool (`M`)
Switch to **📏 Measure** (`M`) and click any two points in the scene to read the total distance and `ΔX / ΔY / ΔZ` in millimeters in the Inspector.

---

## 5. Reference Image Planes

1. In the left panel under **Reference Images**, click `+ Side`, `+ Top`, or `+ Front` and choose an image file.
2. Adjust **Opacity**, **Width**, and **X / Y / Z** position.
3. **2-Point Calibration (`📏 2-Pt Scale`)**: Click two known points on the reference image, enter the real-world distance in **mm**, and click **Apply** to scale the blueprint to exact 1:1 dimensions.

---

## 6. UV Unwrapping, 3D Painting & Pattern Export

1. **Mark Seams**: In **Edge** mode, select edges where the 3D shell should be cut open and click **Mark Seam** (or click **Auto Seams** to automatically mark sharp edges >55°). Seams highlight in orange.
2. **Unwrap UV**: Click **Unwrap UV** to unfold the active part into 1:1 mm UV islands. The 2D layout appears in the UV preview canvas (solid outlines = cuts, dashed lines = fold creases).
3. **Inspect / Texture**:
   - Click **Checker** to apply an A1–H8 UV checker texture to verify distortion and orientation.
   - Click **Texture** to load any custom image onto the 3D model using its UV map.
4. **3D Paint (`P`)**:
   - Click **🖌 Paint** (or press `P`), pick a brush color and size, and draw directly onto the 3D model.
   - Strokes stay inside UV islands and update both the 3D viewport and 2D UV preview live. Use **Eraser** or **Clear** as needed.
5. **Export UV Maps**:
   - **SVG**: 1:1 millimeter vector pattern with cut outlines and dashed crease lines (ideal for laser cutting or printing templates).
   - **PNG Map**: Clean high-resolution unwrapped UV sheet.
   - **PNG +Draw**: Unwrapped UV sheet with your 3D painted artwork composited onto the islands.

---

## 7. Saving, Opening & OBJ Import/Export

- **💾 Save (`Ctrl+S`) / 📂 Open (`.smod`)**: Native lossless project format. Preserves all parts, exact quads/n-gons, marked UV seams, unwrapped UVs, mirror state, and 3D painted drawings.
- **⬇ OBJ / ⬆ OBJ (`.obj`)**: Standard Wavefront OBJ export and import. Preserves separate named parts (`o`), quads/n-gons, and UV coordinates (`vt` / `f v/vt`) for round-tripping with Blender, CAD tools, or slicers.

---

## 8. Keyboard Shortcuts

| Key | Action |
|---|---|
| `1` / `2` / `3` / `4` | Object / Face / Edge / Vertex mode |
| `Alt + Click` (Edge mode) | Select edge loop |
| `F` | Fill face from 3+ selected edges |
| `K` | Knife tool |
| `L` | Draw / Line tool |
| `P` | 3D Paint tool |
| `M` | Measure tool |
| `5` | Toggle Perspective / Orthographic |
| `N` | Align camera perpendicular to selected face |
| `V` | Toggle Solid display mode |
| `Delete` / `Backspace` | Delete selection |
| `Ctrl + Z` / `Ctrl + Y` | Undo / Redo |
| `Ctrl + S` | Save project (`.smod`) |
