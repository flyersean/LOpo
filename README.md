# LOpo

**[Launch LOpo in your browser →](https://flyersean.github.io/LOpo/)**

**LOpo** is a browser-based, slider-driven low-poly 3D polygon & CSG modeler built for precision millimeter modeling, papercraft/foamboard pattern unwrapping, and rapid prototyping. It runs with zero build step using ES modules, Three.js, and Manifold-3D.

[![LOpo Screenshot](docs/screenshot.png)](https://flyersean.github.io/LOpo/)

## Features

- **Precision Slider Modeling** — Move, scale, rotate (with custom pivot), push/pull, extrude, and inset objects, faces, edges, and vertices with Coarse (`10mm`), Normal (`1mm`), Fine (`0.25mm`), and Ultra (`0.1mm`) resolution presets.
- **Mesh Topology Tools** — Edge-loop selection (`Alt+Click`), Fill Face (`F`) for 3+ selected edges with automatic n-gon triangulation, Knife tool (`K`) for splitting faces, Line/Draw tool (`L`), and Stamp Shapes (rectangles, 9g servo cutouts, polygons).
- **CSG Booleans & Mirror Mode** — Union, Subtract, and Intersect powered by `manifold-3d`, plus live Mirror Mode on X, Y, or Z with seam alignment.
- **Reference Image Planes & 2-Point Calibration** — Drop Side, Top, or Front reference blueprints into the viewport and calibrate them 1:1 in millimeters using 2-point scaling.
- **1:1 mm UV Unwrapping & 3D Painting** — Mark cut seams (manual or auto-seams by angle), unfold parts into 1:1 mm UV islands, inspect with a UV checker or custom texture, paint directly on the 3D surface (`P`), and export to **SVG**, **PNG Map**, or **PNG +Draw**.
- **File I/O** — Save/Open lossless `.smod` project files (preserving quads/n-gons, seams, UVs, and 3D paint layers) and Export/Import standard `.obj` files with UVs.
- **Viewport & UI** — Perspective/Orthographic toggle (`5`), Solid/Wireframe display (`V`), Perpendicular-to-Face camera (`N`), Measure tool (`M`), collapsible side panels, and Light/Dark theme.

## Quick Start

Because LOpo uses ES modules, serve the directory with any static HTTP server:

```bash
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000) in a modern browser (Chrome, Edge, Firefox, or Safari).

## Documentation

See the full user guide in **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)** for step-by-step instructions, workflows, and keyboard shortcuts.

## Project Structure

- `index.html` — Application layout, toolbars, and panels
- `styles.css` — Dark and Light themes, layout, and HUD styling
- `app.js` — Viewport, interaction loop, tools, and UI bindings
- `engine.js` — Half-edge/polygon mesh operations, extrusion, knife, fill, mirror, and CSG
- `uv.js` — Seam marking, 1:1 mm isometric UV unwrapper, 3D paint canvas, and SVG/PNG export
- `io.js` — `.smod` project serialization and Wavefront `.obj` import/export
- `devlog.js` — Lightweight in-browser debug logger
- `docs/USER_GUIDE.md` — Complete usage documentation

## Third-Party Libraries & Attribution

LOpo loads the following open-source libraries at runtime via CDN:

- **[Three.js](https://threejs.org/)** (`three@0.160.0`, including `OrbitControls`) — 3D WebGL rendering and camera controls. Licensed under the **MIT License**.
- **[Manifold](https://github.com/elalish/manifold)** (`manifold-3d@3.0.0`) — WebAssembly CSG boolean operations. Licensed under the **Apache License 2.0**.

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

Sean designed this project; the code was created by Gemini Neon using [Mneme](https://github.com/flyersean/Mneme).
