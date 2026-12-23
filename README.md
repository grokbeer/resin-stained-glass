# Vitrail — Resin Stained Glass Studio

A browser-based studio for converting photos into **watertight, 3D-printable STL outlines** for pouring UV or epoxy resin stained glass — deployed via GitHub Pages with 100% client-side processing.

**Live App:** https://grokbeer.github.io/resin-stained-glass/

## Features

- **Classic Subject + Geometric Backdrop Mode (Default):**
  - Automatically separates the main foreground subject (pets, wildlife, portraits, flowers) from cluttered backgrounds using fast client-side Superpixel GrabCut (focus sharpness, colour contrast, and spatial priors).
  - Refine the subject silhouette anytime with 1-stroke **`+ Keep Subject`** and **`− Background`** mask brushes and an Auto-Cutout Tightness slider.
  - Renders the foreground subject with **curved, feature-preserving stained-glass panes** guided by your available resin palette so key details (eyes, ears, nose, plumage, petals) stay recognizable.
  - Frames the subject with six switchable **geometric stained-glass backgrounds** with live previews: *Sunburst Rays*, *Diamond Lattice*, *Geometric Shards*, *Cathedral Brick*, *Faceted Triangles*, and *Honeycomb Hex* — with **Photo**, **Contrast**, and **Light Glass** backdrop colour modes.
- **Whole-Photo Patterns & Frame Silhouettes:** Switch anytime to full-photo *Organic Glass*, *Tiffany Contours*, *Voronoi Mosaic*, *Low-Poly Facets*, *Art Deco Grid*, or *Honeycomb Hex*, and choose from six outer frames (*Photo*, *Cathedral Arch*, *Circle*, *Oval*, *Hexagon*, *Square*).
- **Direct Lead-Line Editing:** Hand-sculpt panes on the canvas with **Select**, **Paint**, **Merge**, **Split** (drag a knife line across any pane), **Eyedropper**, photo overlay blend, and full **Undo / Redo**.
- **Available Resin Colours & Smart Suggestions:**
  - Starter kits including *Classic Cathedral (18)* and *Pet & Wildlife Portraits (16)*, individual dye availability toggles, and custom colours persisted in `localStorage`.
  - **Suggest Best N from Shelf** prioritizes foreground subject colours; **Extract Custom Mixes** extracts photo-tailored mixes; clicking any pane displays the **top 4 suggested available resin colours**.
- **Slicer-Ready 3D STL & Pouring Guide Exports:**
  - Exact Clipper polygon-offset cavities with optional inner corner fillets, configurable lead width, outer border width, pour depth, single/dual hanging loops, and optional thin backing base.
  - Interactive Three.js 3D preview with filament colour choices, simulated cured resin toggle, and a `220 × 220 mm` build-plate reference.
  - Export **Binary STL**, **1:1 mm SVG**, and a numbered **Pouring Guide & Resin Mixing Recipe PNG** with estimated resin volumes (`mL`) per colour.

## Local Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```
