# LOpo (SliderModeler) — User Guide

This guide covers how to navigate, model, align, cut, unwrap UVs, paint in 3D, and save/export projects in **LOpo**.

---

## 1. Interface Overview

- **Top Toolbar**:
  - **File ▾ Menu**: Start a **📄 New Project**, Save/Open `.smod` projects, Import/Export `.obj` and `.stl` files, and manage saved stamps/primitives.
  - **Selection & Modeling Modes**: `Object`, `Face`, `Edge` (`⟳ Loop`, `◪ Fill`), `Vertex`, `⌖ Align`, `✂ Knife`, `╱ Draw`, `🖌 Paint`, `📏 Measure`, and `✕ Delete`.
  - **Snapping Controls**: `Grid` (with millimeter step), `Face`, `Intersect`, and `Midpoint`.
  - **Camera & Display (`View ▾`)**: `→ Ortho` / `→ Persp`, `3D`, `Top`, `Front`, `Side`, `⊥ Face`, `◩ Solid`, `◫ X-Ray`, **Grid** toggle, and **✛ Axis Markers** toggle.
  - **Utilities**: Undo (`↶`), Redo (`↷`), **`✓ Apply`** (commits the active preview/tool or saves an Undo checkpoint), Light/Dark Theme toggle, and `📖 Docs`.
- **Left Panel**: Primitives (`Box`, `Cylinder`, `Wedge`, `Nose Cone`, `Fuselage`, `Wing`, `P-47`), **Groups / Parts** list (with `+ Combine`, `✂ Split`, Duplicate, Visibility, Color Picker, and Delete), **Mirror Mode**, and **Reference Image Planes**.
- **Center Viewport**: Interactive 3D canvas with top status bar, live **Perspective / Orthographic** badge, and bottom snap/selection readout.
- **Right Panel**: Slider Resolution, Element Inspector, Transform, Rotate, Push/Pull/Extrude/Inset, Stamp Shape, Booleans (CSG), UV Map & Unwrap (with 3D Paint & 2D UV preview), Knife Tool, and Draw/Line Tool.
  - *Tip:* Click any section header in the left or right panel to collapse or expand it.

---

## 2. Viewport Navigation & Display

- **Orbit**: Left-drag on empty space (or middle-drag)
- **Pan**: Right-drag (or `Shift` + middle-drag)
- **Zoom**: Mouse wheel
- **Projection Toggle (`5`)**: Click `→ Ortho` / `→ Persp` to switch between Perspective and parallax-free 1:1 Orthographic view. The badge in the top-right corner always shows the active mode.
- **Standard Views**: `3D`, `Top` (XZ), `Front` (YZ), `Side` (XY), and `⊥ Face` (`N`) to align the camera perpendicular to the currently selected face.
- **Solid Display (`V`)**: Toggles clean shaded solid view with main feature edges only.
- **X-Ray Mode (`X`)**: Makes meshes semi-transparent so you can see and select interior faces, edges, and vertices inside or behind other objects.
- **Constant Screen-Size Vertices**: Vertex handles, draw/knife points, and the snap cursor automatically maintain a consistent screen pixel size regardless of zoom level, so zooming tightly into intersections never obscures your view.

---

## 3. Selection Modes, Groups & Multi-Object Workflow

Switch modes from the top toolbar or number keys:

1. **Object (`1`)** — Select whole parts to move, scale, rotate, duplicate, mirror, or run CSG booleans.
   - **Multi-Object Selection**: `Shift+Click` parts in the **Groups / Parts** list or directly in the 3D viewport to select multiple objects at once.
2. **Face (`2`)** — Select one or more faces (`Shift+Click` for multi-select) to Push/Pull, Extrude, Inset, Stamp shapes, Split, or align the camera (`N`).
   - Face selection only targets the **active group** and will not switch your active object if you click through a non-active object. Repeated clicks on overlapping faces cycle through stacked faces — pair with **X-Ray (`X`)** for manual boolean-style interior cleanup.
3. **Edge (`3`)** — Select edges on the active object (`Shift+Click` for multi-select, `Alt+Click` or `⟳ Loop` to select an entire edge loop).
   - **Fill Face (`F` / `◪ Fill`)**: Select 3 or more edges around an opening and press `F` to close the hole. Existing vertices are reused (no duplicates), and 5+ edge n-gons are automatically triangulated.
   - **Scale by Edge**: In the **Inspector**, enter a **Target mm** length for a selected edge to scale the whole part proportionally to match that exact dimension.
4. **Vertex (`4`)** — Select and move individual vertices with exact millimeter sliders, or select vertices across one or more selected objects for **Align**.
   - When multiple objects are selected, vertex handles appear on all selected objects. The **last-selected** vertex highlights in **green** to indicate the alignment target.
5. **Delete (`Delete` / `Backspace`)** — Deletes the currently selected object, face, edge, or vertex.

### Combine & Split Groups
- **`+ Combine`**: Merges the currently selected objects (when 2+ are selected) or all visible objects into a single part, automatically welding coincident vertices (`1e-3 mm` tolerance).
- **`✂ Split`**: In **Face**, **Edge**, or **Vertex** mode, select any subset of geometry and click **✂ Split** (next to `+ Combine`) to extract those faces into a new, separate group.

### Slider Resolution
Use the **Slider Resolution** pills at the top of the right panel to control slider precision:
- **Coarse**: `10mm` step (`±300mm`)
- **Normal**: `1mm` step (`±150mm`)
- **Fine**: `0.25mm` step (`±40mm`)
- **Ultra**: `0.1mm` step (`±15mm`)

All Transform, Rotate, and Face operations preview live and require clicking **Apply** (or **`✓ Apply`** in the top toolbar) to commit to the undo stack. Clicking **`✓ Apply`** when no preview is active saves an explicit Undo checkpoint. **Undo (`↶` / `Ctrl+Shift+Z`)** steps back one action at a time: popping the last clicked **Knife/Draw** point, cancelling an active preview without touching the Undo stack, or popping one committed snapshot.

---

## 4. Vertex Alignment (`⌖ Align`)

The **⌖ Align** tool works in **Vertex (`4`)** mode and adapts automatically depending on whether your selected vertices belong to multiple objects or a single object:

### Cross-Object Alignment (2+ Objects Selected)
1. `Shift+Click` two or more objects in **Object** mode (or in **Groups / Parts**), then switch to **Vertex (`4`)** mode.
2. Click / `Shift+Click` at least two vertices across the objects. The **last-selected** vertex highlights in **green** as the anchor/target.
3. Click **⌖ Align**. Every other selected object translates as a rigid body so its selected vertex snaps cleanly onto the green target vertex.
4. If you later **+ Combine** those objects, vertices sharing the same coordinates weld into single vertices automatically.

### Single-Object Vertex Alignment & Merge (1 Object Selected)
1. In **Vertex (`4`)** mode, select 2 or more vertices on the active object. The **last-selected** vertex highlights in **green**.
2. Click **⌖ Align**. All other selected vertices move to the green target vertex, pulling their connected geometry along and automatically welding coincident vertices, removing degenerate faces, and merging overlapping edges.

---

## 5. Snapping Controls

The top toolbar provides independent toggles for precision snapping across **Draw (`L`)**, **Knife (`K`)**, **Measure (`M`)**, and **Pivot** placement:

- **Grid** (`mm` step): Snaps to the active workplane grid at the specified millimeter interval.
- **Face**: Snaps onto the surface of visible mesh faces.
- **Intersect**: Snaps to existing vertices **and** exact **edge–face intersection points** across all visible objects (works both between separate objects and within a single combined object). Snap radius scales with camera zoom.
- **Midpoint**: Independently toggles snapping to exact edge midpoints.

---

## 6. Modeling Tools

### Draw (`L`) vs. Knife (`K`)
**Draw** and **Knife** share the exact same snapping pipeline (`Intersect`, `Vertex`, `Midpoint`, `Edge`, `Face`, `Grid`) and both support creating a single vertex, an edge, or a closed face. The difference is where the geometry goes:

- **╱ Draw (`L`) — Always creates a NEW object**:
  - **1 point + `Enter`** (or **Close Shape**): Creates a standalone **Ref Point** object (`1v / 0f`) visible in all modes — useful for building temporary reference points that you can snap/align to and delete later.
  - **2 points + `Enter`**: Creates a standalone **Ref Edge** object (`2v / 1 edge`) visible even in Solid view and snappable at its endpoints, midpoint, and edge–face intersections.
  - **3+ points + `Enter`** (or clicking the first point): Creates a new closed planar **Drawn Shape** object.
  - Press `Esc` to clear points, or switch to another mode to discard unfinished draw points automatically.

- **✂ Knife (`K`) — Always modifies the ACTIVE object**:
  - **Cutting faces (2+ points)**: Click across edges, intersections, vertices, or faces on the active object and press `Enter` (or **Apply Cut**) to split the crossed faces cleanly.
  - **Adding geometry**: If the placed points do not split existing faces, pressing `Enter` adds the **vertex** (1 pt), **edge** (2 pts), or **face** (3+ pts) directly into the active object.

- **Lock Plane Mode (Draw & Knife)**: Enable **Lock Plane** in the Line Tool or Knife Tool panel and choose **Auto (View)**, **Top (XZ / Y)**, **Side (XY / Z)**, or **Front (YZ / X)**. Once the first point is placed, all subsequent clicks and snaps project onto that flat plane through the first point to prevent twisted faces (leave unchecked to draw tilted planes freely).

### Push/Pull, Extrude & Inset
In **Face** mode, select a face and choose:
- **Push / Pull**: Moves the face along its normal while stretching adjacent walls.
- **Extrude**: Creates new side walls and extends the face along its normal.
- **Inset**: Creates a clean quad border inside the selected face.

### Stamp Shape on Face
In **Face** mode, select a face, pick a preset (`Rectangle`, `9g Servo (23×12mm)`, `Polygon / Circle`, or any saved custom stamp), adjust **Width**, **Height**, and **Offset U / V**, and click **Apply** to imprint clean topology directly onto the face (ready for Push/Pull or Extrude).

#### Creating a Custom Stamp (Top View → `★ Save as Stamp`)
1. Switch to **Top** view and use **╱ Draw (`L`)** to draw a closed 2D shape (3+ points). Edit vertices or edges if needed while keeping it a flat single-face 2D object.
2. With that 2D shape selected in **Groups / Parts**, click **`★ Save as Stamp`** (this button appears automatically only for flat 2D single-face shapes drawn from Top View).
3. Enter a name for the stamp and click **OK**. Its normalized 2D outline and default `width × height` (mm) are saved locally and added to the **Stamp Shape on Face → Preset** dropdown.
4. Switch to **Face (`2`)** mode, select a target face on any 3D part, pick your custom stamp from the **Preset** dropdown, adjust size/offset as needed, and click **Apply**.

#### Managing / Deleting Saved Stamps (`File → ★ Manage Stamps…`)
Open **File ▾ → ★ Manage Stamps…** to view all locally saved custom stamps (with their default dimensions and point counts) and click **Delete** next to any stamp to remove it.

### Mirror Mode, Dup & Mirror, and Split
1. Select a part, choose an axis (`Z`, `X`, or `Y`), and pick the **Mirror Plane** (**`World 0`** or **`Obj Center`**) in **Mirror Mode**.
2. Click **Mirror** to split the model and edit one half with a live ghost reflection.
3. Use **Align Seam** to snap center vertices onto the mirror plane, and apply/finish when done.
4. **Dup & Mirror**: Creates a mirrored duplicate of the selected part across the chosen mirror axis and plane.
5. **Split**: Splits the two sides along the mirror plane into two separate objects (`(R)` / `(L)`, `(F)` / `(B)`, or `(T)` / `(B)`), both inside Mirror Mode and on any object crossing the mirror plane.

### Booleans (CSG)
Select two parts and use **Union**, **Subtract**, or **Intersect** in the **Booleans** panel to perform manifold CSG operations.

### Measure Tool (`M`)
Switch to **📏 Measure** (`M`) and click any two points in the scene to read the total distance and `ΔX / ΔY / ΔZ` in millimeters in the Inspector.

---

## 7. Reference Image Planes

1. In the left panel under **Reference Images**, click `+ Side`, `+ Top`, or `+ Front` and choose an image file.
2. Adjust **Opacity**, **Width**, and **X / Y / Z** position.
3. **2-Point Calibration (`📏 2-Pt Scale`)**: Click two known points on the reference image, enter the real-world distance in **mm**, and click **Apply** to scale the blueprint to exact 1:1 dimensions.

---

## 8. UV Unwrapping, 3D Painting & Pattern Export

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

## 9. Saving, Opening & Import/Export

Access all file operations from the **File ▾** menu in the top toolbar:

- **📄 New Project**: Clears the current scene, selections, active tool previews, paint/textures, and undo history (with a confirmation prompt if the scene has parts).
- **💾 Save (`Ctrl+S`) / 📂 Open (`.smod`)**: Native lossless project format. Preserves all parts, per-part colors, exact quads/n-gons, loose reference edges/points, marked UV seams, unwrapped UVs, mirror state, 3D painted drawings, and saved **custom stamps** (restored into your local stamp library on Open).
- **⬇ Export / ⬆ Import OBJ (`.obj`)**: Standard Wavefront OBJ format. Preserves separate named parts (`o`), quads/n-gons, and UV coordinates (`vt` / `f v/vt`) for round-tripping with Blender, CAD tools, or slicers.
- **⬇ Export / ⬆ Import STL (`.stl`)**: Binary STL export and binary/ASCII STL import for 3D printing and CAD workflows.

---

## 10. Keyboard Shortcuts

Press **`?`** (or open **Docs ▾ → ⌨ Keyboard Shortcuts**) at any time to view this reference inside LOpo.

| Key | Action |
|---|---|
| `1` / `2` / `3` / `4` | Object / Face / Edge / Vertex mode |
| `S` | Toggle **Box Select** (Left→Right: touching/inside; Right→Left: fully inside; `Shift+Drag` adds) |
| `Shift + Click` | Multi-select objects, faces, edges, or vertices |
| `Alt + Click` (Edge mode) | Select edge loop |
| `F` | Fill face from 3+ selected edges |
| `K` | Knife tool (cut faces or create loose 2-vertex edges in active object) |
| `L` | Draw / Line tool (create new point, edge, or shape object) |
| `P` | 3D Paint tool |
| `M` | Measure tool |
| `Ctrl + X` / `Ctrl + Y` / `Ctrl + Z` | Focus Transform **Move X / Y / Z** |
| `Tab + A` / `X` / `Y` / `Z` | Focus Transform **Scale All / X / Y / Z** |
| `5` | Toggle Perspective / Orthographic |
| `7` / `8` / `9` / `0` | Top (XZ) / Front (YZ) / Side (XY) / 3D Perspective view |
| `N` | Align camera perpendicular to selected face |
| `V` | Toggle Solid display mode |
| `X` | Toggle X-Ray display mode |
| `Enter` / `Esc` | Commit or cancel active tool / transform |
| `Delete` / `Backspace` | Delete selection |
| `Ctrl + Shift + Z` / `Ctrl + Shift + Y` | Undo / Redo |
| `Ctrl + S` | Save project (`.smod`) |
| `?` | Open Keyboard Shortcuts popup |
