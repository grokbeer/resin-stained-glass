# Vitrail — Resin Stained Glass Studio

A browser-based studio for converting photos into **watertight, 3D-printable STL outlines** for pouring UV or epoxy resin stained glass — deployed via GitHub Pages with 100% client-side processing.

**Live App:** https://grokbeer.github.io/resin-stained-glass/

## Features

- **Try Segment Shapes Visually:** Compare your photo across six leaded-glass generators with live thumbnail previews — *Organic Glass*, *Voronoi Mosaic*, *Low-Poly Facets*, *Tiffany Contours*, *Art Deco Grid*, and *Honeycomb Hex* — plus six outer frame silhouettes (*Photo*, *Cathedral Arch*, *Circle*, *Oval*, *Hexagon*, *Square*).
- **Direct Lead-Line Editing:** Hand-sculpt panes directly on the canvas with **Paint**, **Merge**, **Split** (drag a knife line across any pane), **Eyedropper**, photo overlay blend, and full **Undo / Redo**.
- **Available Resin Colours & Smart Suggestions:**
  - Pick from starter dye kits or build your personal resin shelf (saved locally in your browser) by toggling individual colours on/off and adding custom dyes/micas.
  - **Suggest Best N from Shelf** picks the optimal subset of your available resin colours for the photo, or **Extract Custom Mixes** extracts photo-tailored tones.
  - Clicking any pane shows the **top 4 suggested available resin colours** ranked by perceptual CIELAB match and neighbour contrast.
  - **Avoid matching neighbour colours** keeps adjacent panes distinct so your lead lines pop.
- **Slicer-Ready 3D STL & Pouring Guide Exports:**
  - Exact Clipper polygon-offset cavities with optional inner corner fillets (to prevent trapped resin air bubbles), configurable lead width, outer border width, pour depth, hanging loops, and optional thin backing base.
  - Real-time Three.js 3D preview with filament colour choices, simulated cured resin toggle, and a 220 × 220 mm build-plate reference.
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
