# LOpo

**Slider-driven low-poly 3D polygon & CSG modeler for precision millimeter modeling — runs 100% in your browser.**

### 👉 [**Try LOpo in your browser →**](https://flyersean.github.io/LOpo/)

LOpo combines precision millimeter slider modeling, clean quad-ring topology tools, CSG booleans, 1:1 mm UV unwrapping, and direct 3D surface painting in a zero-build static web app powered by Three.js and Manifold-3D.

---

## Key Features

- **Precision Slider-Driven 3D Modeling**
  - Object, Face, Edge, and Vertex modes with Coarse (`10 mm`), Normal (`1 mm`), Fine (`0.25 mm`), and Ultra (`0.1 mm`) resolution presets.
  - **Selection Tools (`Select ▾`)**: SketchUp-style **Box Select (`S`)** (drag Left→Right for crossing/touching, Right→Left for fully enclosed), **Select All**, and **Select None**.
  - **Primitives Library (`⬡ Save Prim` & `File ▾ → Manage Primitives…`)**: Save any object(s) as reusable primitives, load `.obj`/`.stl`/`.smod` models as primitives, and toggle Display or Delete on both default and custom primitives.
  - Grouped topbar menus (`File ▾` with **New Project**, `View ▾` with **Grid** and **Axis Markers** toggles), toolbar **`✓ Apply`** button with step-by-step **Undo**, **Transform Shortcuts** (`Ctrl+X/Y/Z` Move, `Tab+A/X/Y/Z` Scale), camera view hotkeys (`7`/`8`/`9`/`0`), and an in-app **Keyboard Shortcuts** modal (`?` or `Docs ▾`).
  - Multi-object selection with shared-centroid Move and Scale transforms.
  - **Reference Image Objects** for tracing 3-view blueprints: added directly to the sidebar **Objects** list (sidebar-only selection so they never block 3D picking), with full **Transform** sliders (Move, Scale, Rotate), **Inspector** controls (Name, Center, Opacity, 2-Pt Scale calibration), **Duplicate** for reusing a single 3-view image across Top/Side/Front views, and one-click visibility toggles.
  - Vertex Alignment (`⌖ Align`), Measure tool (`M`), Perspective/Orthographic toggle (`5`), and Solid/Wireframe display (`V`).
- **Mesh Topology & Editing Tools**
  - **Quad-Ring Loop Cut** (Blender-style topological edge-ring walking) that follows tapered and slanted quad geometry without creating triangles, with live 3D cut preview and optional single-edge ring selection.
  - **Smooth Modifier (`〰 Smooth`)** — tap repeatedly to gently smooth angles between selected faces (or the entire object) using volume-preserving Taubin smoothing.
  - **Knife Tool (`K`)** & **Draw / Line Tool (`L`)** with screen-space vertex snapping, loose edge creation, and optional **Lock Plane** mode (`Auto (View)`, `Top`, `Side`, `Front`) to keep drawn shapes and cuts flat on a single plane.
  - Edge-loop selection (`Alt+Click`), Fill Face (`F`) with automatic n-gon triangulation, Push/Pull, Extrude, Inset, and Stamp Shapes.
- **CSG Booleans & Mirror Mode**
  - Union, Subtract, and Intersect powered by WebAssembly `manifold-3d`.
  - Live Mirror Mode on X, Y, or Z with **World 0 / Obj Center** mirror plane, **Dup & Mirror**, **Split** (separating mirrored halves into two objects), seam clamping, and symmetry preservation.
- **1:1 mm UV Unwrapping, 3D Painting & File I/O**
  - Mark cut seams (manual or auto-seams by angle), unfold parts into 1:1 mm UV islands, paint directly on the 3D surface (`P`), and export to **SVG**, **PNG Map**, or **PNG +Draw**.
  - Save/Open lossless `.smod` project files (preserving quads/n-gons, loose edges, seams, UVs, 3D paint layers, and embedded reference images) and Import/Export `.obj` / `.stl`.

---

## Documentation

- 📖 [**User Guide**](docs/USER_GUIDE.md) — Step-by-step walkthrough of 3D modeling, topology tools, CSG booleans, UV unwrapping, 3D painting, and keyboard shortcuts.

---

## Running Locally

LOpo is a static client-side web app with no build step required. Serve the repository folder with any local HTTP server:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser.
