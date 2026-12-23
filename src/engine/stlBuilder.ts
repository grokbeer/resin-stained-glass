import ClipperLib from 'clipper-lib';
import earcut from 'earcut';
import * as THREE from 'three';
import type {
  CavityPolygon,
  FramePolygonGroup,
  FrameShape,
  PrintAnalysis,
  PrintConfig,
  Ring2D,
  Segment,
} from '../types/studio';
import {
  applyHangingLoops,
  booleanGroups,
  computeLabelPoint,
  createOuterFrameRing,
  ensureOrientation,
  insetCavityWithFillet,
  offsetPolygonGroups,
  polygonArea,
  ringBounds,
  signedRingArea,
} from './geometry';

function scaleRing(ring: Ring2D, scale: number, ox: number, oy: number): Ring2D {
  return ring.map(([x, y]) => [(x - ox) * scale, (y - oy) * scale]);
}

/**
 * Analyze the current stained-glass segments against physical 3D print settings (mm).
 * Computes exact inset resin cavities (with optional corner fillets), the watertight
 * 2D lead-frame cross-section (outer frame + eyelets minus all cavities), and
 * accurate resin volume (mL) and filament weight (g) estimates!
 */
export function buildPrintAnalysis(
  segments: Segment[],
  aspect: number,
  frameShape: FrameShape,
  print: PrintConfig
): PrintAnalysis {
  const outerNorm = createOuterFrameRing(frameShape, aspect);
  const normBounds = ringBounds(outerNorm);
  const normW = Math.max(1e-4, normBounds.maxX - normBounds.minX);

  // Scale so the outer frame width equals print.widthMm
  const mmPerNorm = print.widthMm / normW;
  const ox = normBounds.minX;
  const oy = normBounds.minY;

  const baseOuterMm = ensureOrientation(
    scaleRing(outerNorm, mmPerNorm, ox, oy),
    true
  );

  // Inner opening inset by borderWidthMm (extra structural wall around the outside)
  const extraBorderMm = Math.max(0, print.borderWidthMm - print.leadWidthMm * 0.5);
  const innerOpeningGroups =
    extraBorderMm > 0.05
      ? offsetPolygonGroups([baseOuterMm], -extraBorderMm, false)
      : [{ outer: baseOuterMm, holes: [] }];

  const innerOpeningRing =
    innerOpeningGroups.length > 0 ? innerOpeningGroups[0].outer : baseOuterMm;

  // Apply optional hanging loops to outer silhouette
  const { outerRing: outerWithLoopsMm, eyeletHoles } = applyHangingLoops(
    baseOuterMm,
    print.hangingLoop,
    print.loopHoleMm,
    print.borderWidthMm
  );

  const halfLeadMm = Math.max(0.4, print.leadWidthMm * 0.5);
  const cavities: CavityPolygon[] = [];
  const allCavityClipRings: Ring2D[] = [];
  let collapsedSegmentCount = 0;
  let tinyCavityCount = 0;

  for (const seg of segments) {
    const segMm = seg.rings.map((r) => scaleRing(r, mmPerNorm, ox, oy));
    // Clip to inner opening first so the outer border keeps full borderWidthMm thickness
    const insideBorder = booleanGroups(
      segMm.map((r, i) => ensureOrientation(r, i === 0)),
      [ensureOrientation(innerOpeningRing, true)],
      ClipperLib.ClipType.ctIntersection
    );

    if (insideBorder.length === 0) {
      collapsedSegmentCount++;
      continue;
    }

    let producedCavity = false;
    for (const piece of insideBorder) {
      const insetGroups = insetCavityWithFillet(
        [piece.outer, ...piece.holes],
        halfLeadMm,
        print.cornerFilletMm
      );

      for (const cg of insetGroups) {
        const areaMm2 = polygonArea([cg.outer, ...cg.holes]);
        if (areaMm2 < 1.5) continue;
        producedCavity = true;
        if (areaMm2 < 12) tinyCavityCount++;

        // 1 mL = 1000 mm³
        const volumeMl = (areaMm2 * print.wallHeightMm) / 1000;
        const labelPointMm = computeLabelPoint([cg.outer, ...cg.holes]);
        cavities.push({
          segmentId: seg.id,
          colorId: seg.colorId,
          outer: cg.outer,
          holes: cg.holes,
          areaMm2,
          volumeMl,
          labelPointMm,
        });

        allCavityClipRings.push(cg.outer, ...cg.holes);
      }
    }

    if (!producedCavity) {
      collapsedSegmentCount++;
    }
  }

  // Exact 2D printable lead frame = outerWithLoopsMm \ (all cavities U eyelet holes)
  const clipHoles: Ring2D[] = [
    ...allCavityClipRings,
    ...eyeletHoles.map((r) => ensureOrientation(r, true)),
  ];

  const frameGroups = booleanGroups(
    [ensureOrientation(outerWithLoopsMm, true)],
    clipHoles,
    ClipperLib.ClipType.ctDifference
  );

  // Compute physical bounds (including hanging loops!)
  const finalBounds = ringBounds(outerWithLoopsMm);
  const fullWidthMm = finalBounds.maxX - finalBounds.minX;
  const fullHeightMm = finalBounds.maxY - finalBounds.minY;

  // Resin volume grouped by colour
  const colorTotals = new Map<
    string,
    { segmentIds: Set<number>; areaMm2: number; volumeMl: number }
  >();
  let totalResinMl = 0;

  for (const cav of cavities) {
    totalResinMl += cav.volumeMl;
    let entry = colorTotals.get(cav.colorId);
    if (!entry) {
      entry = { segmentIds: new Set(), areaMm2: 0, volumeMl: 0 };
      colorTotals.set(cav.colorId, entry);
    }
    entry.segmentIds.add(cav.segmentId);
    entry.areaMm2 += cav.areaMm2;
    entry.volumeMl += cav.volumeMl;
  }

  const resinByColor = Array.from(colorTotals.entries())
    .map(([colorId, data]) => ({
      colorId,
      segmentCount: data.segmentIds.size,
      areaCm2: data.areaMm2 / 100,
      volumeMl: data.volumeMl,
    }))
    .sort((a, b) => b.volumeMl - a.volumeMl);

  // Frame solid area & PLA filament weight estimate (PLA ~1.24 g/cm³)
  let frameAreaMm2 = 0;
  for (const g of frameGroups) {
    frameAreaMm2 += polygonArea([g.outer, ...g.holes]);
  }
  const outerTotalAreaMm2 = polygonArea([outerWithLoopsMm]);
  const frameVolumeCm3 =
    (frameAreaMm2 * print.wallHeightMm +
      (print.baseLayerMm > 0 ? outerTotalAreaMm2 * print.baseLayerMm : 0)) /
    1000;
  const estimatedFilamentGrams = frameVolumeCm3 * 1.24;

  return {
    widthMm: fullWidthMm,
    heightMm: fullHeightMm,
    totalHeightMm: print.wallHeightMm + print.baseLayerMm,
    cavities,
    frameGroups,
    outerOutlineMm: outerWithLoopsMm,
    eyeletHolesMm: eyeletHoles,
    totalResinMl,
    resinByColor,
    frameAreaMm2,
    estimatedFilamentGrams,
    tinyCavityCount,
    collapsedSegmentCount,
    fitsStandardBed: fullWidthMm <= 220 && fullHeightMm <= 220,
  };
}

/**
 * Triangulate a FramePolygonGroup in 3D XY space (Y flipped so artwork faces +Z upright).
 * Returns flat triangle positions array [x0,y0,z0, x1,y1,z1, x2,y2,z2, ...]
 */
function extrudeGroupToTriangles(
  group: FramePolygonGroup,
  centerX: number,
  centerY: number,
  zBottom: number,
  zTop: number,
  outPositions: number[]
): void {
  // Convert 2D Y-down (mm) -> 3D Y-up (mm centered at origin)
  const to3D = (ring: Ring2D, wantCcw: boolean): Ring2D => {
    const flipped: Ring2D = ring.map(([x, y]) => [x - centerX, centerY - y]);
    const area = signedRingArea(flipped);
    const isCcw = area > 0;
    return isCcw === wantCcw ? flipped : [...flipped].reverse();
  };

  const outer3D = to3D(group.outer, true);
  const holes3D = group.holes
    .filter((h) => h.length >= 3)
    .map((h) => to3D(h, false));

  // Build earcut input
  const coords: number[] = [];
  const holeIndices: number[] = [];
  for (const [x, y] of outer3D) {
    coords.push(x, y);
  }
  for (const hole of holes3D) {
    holeIndices.push(coords.length / 2);
    for (const [x, y] of hole) {
      coords.push(x, y);
    }
  }

  const triIndices = earcut(coords, holeIndices, 2);

  // 1. Top cap (+Z normal, CCW)
  for (let i = 0; i < triIndices.length; i += 3) {
    const i0 = triIndices[i] * 2;
    const i1 = triIndices[i + 1] * 2;
    const i2 = triIndices[i + 2] * 2;
    outPositions.push(
      coords[i0],
      coords[i0 + 1],
      zTop,
      coords[i1],
      coords[i1 + 1],
      zTop,
      coords[i2],
      coords[i2 + 1],
      zTop
    );
  }

  // 2. Bottom cap (-Z normal, reversed CW)
  for (let i = 0; i < triIndices.length; i += 3) {
    const i0 = triIndices[i] * 2;
    const i1 = triIndices[i + 1] * 2;
    const i2 = triIndices[i + 2] * 2;
    outPositions.push(
      coords[i0],
      coords[i0 + 1],
      zBottom,
      coords[i2],
      coords[i2 + 1],
      zBottom,
      coords[i1],
      coords[i1 + 1],
      zBottom
    );
  }

  // 3. Side walls for outer ring (CCW) and every hole ring (CW)
  const allRings = [outer3D, ...holes3D];
  for (const ring of allRings) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = ring[i];
      const [x1, y1] = ring[(i + 1) % n];
      // Outward-facing quad: (p0_bot, p1_bot, p1_top) & (p0_bot, p1_top, p0_top)
      outPositions.push(
        x0,
        y0,
        zBottom,
        x1,
        y1,
        zBottom,
        x1,
        y1,
        zTop,

        x0,
        y0,
        zBottom,
        x1,
        y1,
        zTop,
        x0,
        y0,
        zTop
      );
    }
  }
}

/**
 * Build exact triangle positions for the 3D-printable frame mesh.
 * If baseLayerMm > 0, builds a single watertight manifold solid with solid base plate + raised walls!
 */
export function buildFrameTrianglePositions(
  analysis: PrintAnalysis,
  print: PrintConfig
): Float32Array {
  const bounds = ringBounds(analysis.outerOutlineMm);
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const positions: number[] = [];

  const zWallBottom = print.baseLayerMm > 0 ? print.baseLayerMm : 0;
  const zWallTop = zWallBottom + print.wallHeightMm;

  for (const group of analysis.frameGroups) {
    extrudeGroupToTriangles(group, cx, cy, zWallBottom, zWallTop, positions);
  }

  // Optional thin translucent backing plate (keeps eyelet holes open!)
  if (print.baseLayerMm > 0) {
    extrudeGroupToTriangles(
      { outer: analysis.outerOutlineMm, holes: analysis.eyeletHolesMm },
      cx,
      cy,
      0,
      print.baseLayerMm + 0.02,
      positions
    );
  }

  return new Float32Array(positions);
}

/** Build a Three.js BufferGeometry for the 3D-printable lead frame */
export function buildFrameGeometry(
  analysis: PrintAnalysis,
  print: PrintConfig
): THREE.BufferGeometry {
  const pos = buildFrameTrianglePositions(analysis, print);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  return geom;
}

/** Build Three.js translucent resin cavity meshes grouped by colorId for the 3D preview */
export function buildResinPreviewMeshes(
  analysis: PrintAnalysis,
  print: PrintConfig
): Array<{ colorId: string; geometry: THREE.BufferGeometry }> {
  const bounds = ringBounds(analysis.outerOutlineMm);
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;

  const byColor = new Map<string, number[]>();
  const zBot = print.baseLayerMm > 0 ? print.baseLayerMm + 0.05 : 0.15;
  const zTop = print.baseLayerMm + print.wallHeightMm * 0.86; // Realistic meniscus slightly below rim

  for (const cav of analysis.cavities) {
    let arr = byColor.get(cav.colorId);
    if (!arr) {
      arr = [];
      byColor.set(cav.colorId, arr);
    }
    extrudeGroupToTriangles(
      { outer: cav.outer, holes: cav.holes },
      cx,
      cy,
      zBot,
      zTop,
      arr
    );
  }

  return Array.from(byColor.entries()).map(([colorId, pos]) => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geom.computeVertexNormals();
    return { colorId, geometry: geom };
  });
}

/**
 * Serialize triangle positions into a compact, standard Binary STL ArrayBuffer.
 * Units are millimeters (mm), lying flat on Z = 0 ready for PrusaSlicer / Bambu Studio / Cura.
 */
export function generateBinarySTL(
  analysis: PrintAnalysis,
  print: PrintConfig
): ArrayBuffer {
  const pos = buildFrameTrianglePositions(analysis, print);
  const triCount = Math.floor(pos.length / 9);
  const bufferLength = 84 + triCount * 50;
  const buffer = new ArrayBuffer(bufferLength);
  const view = new DataView(buffer);

  // 80-byte ASCII header
  const header = `Vitrail Resin Stained Glass Frame (${analysis.widthMm.toFixed(1)}x${analysis.heightMm.toFixed(1)}x${analysis.totalHeightMm.toFixed(1)}mm)`;
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 32);
  }

  // Triangle count
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const b = t * 9;
    const ax = pos[b],
      ay = pos[b + 1],
      az = pos[b + 2];
    const bx = pos[b + 3],
      by = pos[b + 4],
      bz = pos[b + 5];
    const cx = pos[b + 6],
      cy = pos[b + 7],
      cz = pos[b + 8];

    // Face normal = normalize((B - A) x (C - A))
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az;
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);

    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);

    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);

    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return buffer;
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
