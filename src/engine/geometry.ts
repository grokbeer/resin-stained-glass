import ClipperLib, {
  type Path,
  type Paths,
  type PolyNode,
  type PolyTree,
} from 'clipper-lib';
import type {
  FramePolygonGroup,
  FrameShape,
  HangingLoopMode,
  Point2D,
  Ring2D,
  Segment,
} from '../types/studio';

/** Fixed-point integer scale for Clipper operations (high sub-micron precision) */
const CLIPPER_SCALE = 10000;

export function ringToClipper(ring: Ring2D, scale = CLIPPER_SCALE): Path {
  return ring.map(([x, y]) => ({
    X: Math.round(x * scale),
    Y: Math.round(y * scale),
  }));
}

export function clipperToRing(path: Path, scale = CLIPPER_SCALE): Ring2D {
  return path.map((pt) => [pt.X / scale, pt.Y / scale]);
}

export function ringsToClipper(rings: Ring2D[], scale = CLIPPER_SCALE): Paths {
  return rings.map((r) => ringToClipper(r, scale));
}

export function clipperToRings(paths: Paths, scale = CLIPPER_SCALE): Ring2D[] {
  return paths
    .filter((p) => p.length >= 3)
    .map((p) => clipperToRing(p, scale));
}

/** Signed polygon area (positive = CCW in standard Cartesian, negative = CW) */
export function signedRingArea(ring: Ring2D): number {
  let area = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    area += x1 * y2 - x2 * y1;
  }
  return area * 0.5;
}

export function polygonArea(rings: Ring2D[]): number {
  if (rings.length === 0) return 0;
  let total = Math.abs(signedRingArea(rings[0]));
  for (let i = 1; i < rings.length; i++) {
    total -= Math.abs(signedRingArea(rings[i]));
  }
  return Math.max(0, total);
}

export function ensureOrientation(ring: Ring2D, ccw: boolean): Ring2D {
  const area = signedRingArea(ring);
  const isCcw = area > 0;
  if (isCcw === ccw) return ring;
  return [...ring].reverse();
}

export function ringBounds(ring: Ring2D): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function ringCentroid(ring: Ring2D): Point2D {
  let cx = 0;
  let cy = 0;
  let area2 = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    const cross = x1 * y2 - x2 * y1;
    area2 += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  if (Math.abs(area2) < 1e-10) {
    const b = ringBounds(ring);
    return [(b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5];
  }
  return [cx / (3 * area2), cy / (3 * area2)];
}

export function pointInRing(pt: Point2D, ring: Ring2D): boolean {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(pt: Point2D, rings: Ring2D[]): boolean {
  if (rings.length === 0) return false;
  if (!pointInRing(pt, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(pt, rings[i])) return false;
  }
  return true;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) * (px - projX) + (py - projY) * (py - projY);
}

function distToPolygonEdges(pt: Point2D, rings: Ring2D[]): number {
  let minDistSq = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[(i + 1) % ring.length];
      const d = pointToSegmentDistSq(pt[0], pt[1], x1, y1, x2, y2);
      if (d < minDistSq) minDistSq = d;
    }
  }
  return Math.sqrt(minDistSq);
}

/**
 * Compute an interior visual center (approximate pole of inaccessibility)
 * so pour-guide numbers sit comfortably inside concave or donut-shaped segments.
 */
export function computeLabelPoint(rings: Ring2D[]): Point2D {
  if (rings.length === 0 || rings[0].length < 3) return [0, 0];
  const c = ringCentroid(rings[0]);
  const bounds = ringBounds(rings[0]);
  const w = bounds.maxX - bounds.minX;
  const h = bounds.maxY - bounds.minY;

  let bestPt: Point2D = c;
  let bestClearance = pointInPolygon(c, rings)
    ? distToPolygonEdges(c, rings)
    : -1;

  // Coarse grid probe + local refinement (fast, reliable for concave panes & rings)
  const steps = 6;
  for (let iy = 1; iy < steps; iy++) {
    for (let ix = 1; ix < steps; ix++) {
      const pt: Point2D = [
        bounds.minX + (w * ix) / steps,
        bounds.minY + (h * iy) / steps,
      ];
      if (!pointInPolygon(pt, rings)) continue;
      const clearance = distToPolygonEdges(pt, rings);
      if (clearance > bestClearance) {
        bestClearance = clearance;
        bestPt = pt;
      }
    }
  }

  if (bestClearance < 0) {
    return [(bounds.minX + bounds.maxX) * 0.5, (bounds.minY + bounds.maxY) * 0.5];
  }

  // Quick local hill-climb refinement
  let step = Math.max(w, h) / (steps * 2);
  for (let iter = 0; iter < 3; iter++) {
    const dirs: Point2D[] = [
      [step, 0],
      [-step, 0],
      [0, step],
      [0, -step],
    ];
    for (const [dx, dy] of dirs) {
      const cand: Point2D = [bestPt[0] + dx, bestPt[1] + dy];
      if (!pointInPolygon(cand, rings)) continue;
      const cl = distToPolygonEdges(cand, rings);
      if (cl > bestClearance) {
        bestClearance = cl;
        bestPt = cand;
      }
    }
    step *= 0.5;
  }

  return bestPt;
}

/** Generate outer frame polygon in normalized space where width = 1, height = aspect */
export function createOuterFrameRing(
  shape: FrameShape,
  aspect: number
): Ring2D {
  const w = 1;
  const h = aspect;
  const cx = w * 0.5;
  const cy = h * 0.5;

  switch (shape) {
    case 'rect':
      return [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ];

    case 'square': {
      const s = Math.min(w, h);
      const ox = (w - s) * 0.5;
      const oy = (h - s) * 0.5;
      return [
        [ox, oy],
        [ox + s, oy],
        [ox + s, oy + s],
        [ox, oy + s],
      ];
    }

    case 'circle': {
      const r = Math.min(w, h) * 0.5;
      const pts: Ring2D = [];
      const n = 72;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      return pts;
    }

    case 'oval': {
      const rx = w * 0.5;
      const ry = h * 0.5;
      const pts: Ring2D = [];
      const n = 72;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
      }
      return pts;
    }

    case 'hexagon': {
      const r = Math.min(w, h) * 0.5;
      const pts: Ring2D = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
      return pts;
    }

    case 'arch': {
      // Cathedral Gothic-inspired round arch: flat base, vertical sides, semicircular top
      const archW = Math.min(w, h * 0.92);
      const archH = h;
      const ox = (w - archW) * 0.5;
      const r = archW * 0.5;
      const archCenterY = r; // top of arch touches y = 0
      const pts: Ring2D = [];
      // Bottom left -> bottom right
      pts.push([ox, archH]);
      pts.push([ox + archW, archH]);
      // Right vertical up to spring line, then semicircle over top to left spring line
      const n = 48;
      for (let i = 0; i <= n; i++) {
        const a = 0 - (i / n) * Math.PI; // 0 (right) -> -PI/2 (top) -> -PI (left)
        pts.push([ox + r + Math.cos(a) * r, archCenterY + Math.sin(a) * r]);
      }
      return ensureOrientation(pts, true);
    }
  }
}

/** Extract top-level outer rings + their direct holes from a Clipper PolyTree */
export function polyTreeToGroups(
  tree: PolyTree,
  scale = CLIPPER_SCALE
): FramePolygonGroup[] {
  const groups: FramePolygonGroup[] = [];

  const visitOuter = (node: PolyNode) => {
    const outer = ensureOrientation(clipperToRing(node.Contour(), scale), true);
    if (outer.length < 3 || Math.abs(signedRingArea(outer)) < 1e-8) return;

    const holes: Ring2D[] = [];
    for (const child of node.Childs()) {
      const hole = ensureOrientation(clipperToRing(child.Contour(), scale), false);
      if (hole.length >= 3 && Math.abs(signedRingArea(hole)) > 1e-8) {
        holes.push(hole);
      }
      // Nested islands inside holes become their own top-level groups!
      for (const grandChild of child.Childs()) {
        visitOuter(grandChild);
      }
    }

    groups.push({ outer, holes });
  };

  for (const child of tree.Childs()) {
    visitOuter(child);
  }

  return groups;
}

/** Boolean operation returning structured outer+holes groups */
export function booleanGroups(
  subjectRings: Ring2D[],
  clipRings: Ring2D[],
  clipType: number,
  scale = CLIPPER_SCALE
): FramePolygonGroup[] {
  const clipper = new ClipperLib.Clipper();
  if (subjectRings.length > 0) {
    clipper.AddPaths(
      ringsToClipper(subjectRings, scale),
      ClipperLib.PolyType.ptSubject,
      true
    );
  }
  if (clipRings.length > 0) {
    clipper.AddPaths(
      ringsToClipper(clipRings, scale),
      ClipperLib.PolyType.ptClip,
      true
    );
  }
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(
    clipType,
    tree,
    ClipperLib.PolyFillType.pftEvenOdd,
    ClipperLib.PolyFillType.pftEvenOdd
  );
  return polyTreeToGroups(tree, scale);
}

/** Offset polygon(s) inward (negative delta) or outward (positive delta) */
export function offsetPolygonGroups(
  rings: Ring2D[],
  delta: number,
  roundCorners = false,
  scale = CLIPPER_SCALE
): FramePolygonGroup[] {
  if (rings.length === 0) return [];
  const co = new ClipperLib.ClipperOffset(
    2.5,
    Math.max(0.15 * scale * 0.001, 12)
  );
  // Normalize orientation: outer CCW (positive in Clipper), holes CW (negative)
  const paths: Paths = rings.map((r, idx) =>
    ringToClipper(ensureOrientation(r, idx === 0), scale)
  );
  const joinType = roundCorners
    ? ClipperLib.JoinType.jtRound
    : ClipperLib.JoinType.jtMiter;
  co.AddPaths(paths, joinType, ClipperLib.EndType.etClosedPolygon);

  const tree = new ClipperLib.PolyTree();
  co.Execute(tree, delta * scale);
  return polyTreeToGroups(tree, scale);
}

/**
 * Inset a segment cavity with optional smooth inner filleting:
 * First inset by (halfLead + fillet), then expand back by (+fillet) with round joins!
 * This rounds concave/sharp inner corners cleanly so liquid resin doesn't trap micro-bubbles.
 */
export function insetCavityWithFillet(
  ringsMm: Ring2D[],
  halfLeadMm: number,
  filletMm: number
): FramePolygonGroup[] {
  const safeFillet = Math.max(0, Math.min(filletMm, 2.5));
  if (safeFillet < 0.05) {
    return offsetPolygonGroups(ringsMm, -halfLeadMm, true);
  }
  // Inset deeper then round outward to fillet inside corners
  const deepGroups = offsetPolygonGroups(
    ringsMm,
    -(halfLeadMm + safeFillet),
    false
  );
  if (deepGroups.length === 0) {
    // Fallback without fillet if the cell is too narrow for the fillet radius
    return offsetPolygonGroups(ringsMm, -halfLeadMm, true);
  }
  const result: FramePolygonGroup[] = [];
  for (const g of deepGroups) {
    const expanded = offsetPolygonGroups(
      [g.outer, ...g.holes],
      safeFillet,
      true
    );
    result.push(...expanded);
  }
  return result;
}

/** Union multiple segment polygons cleanly via Clipper */
export function unionSegmentRings(allRingLists: Ring2D[][]): Ring2D[][] {
  const clipper = new ClipperLib.Clipper();
  for (const rings of allRingLists) {
    const oriented = rings.map((r, i) =>
      ringToClipper(ensureOrientation(r, i === 0))
    );
    clipper.AddPaths(oriented, ClipperLib.PolyType.ptSubject, true);
  }
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(
    ClipperLib.ClipType.ctUnion,
    tree,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero
  );
  const groups = polyTreeToGroups(tree);
  return groups.map((g) => [g.outer, ...g.holes]);
}

/** Clip segment rings to an inner frame polygon */
export function clipRingsToFrame(
  rings: Ring2D[],
  frameRing: Ring2D
): Ring2D[][] {
  const orientedSeg = rings.map((r, i) => ensureOrientation(r, i === 0));
  const orientedFrame = ensureOrientation(frameRing, true);
  const groups = booleanGroups(
    orientedSeg,
    [orientedFrame],
    ClipperLib.ClipType.ctIntersection
  );
  return groups.map((g) => [g.outer, ...g.holes]);
}

/**
 * Split a segment polygon cleanly into 2+ pieces using an infinite line through p1 -> p2.
 * Returns array of resulting polygon ring lists (empty or length 1 if line didn't split it).
 */
export function splitRingsByLine(
  rings: Ring2D[],
  p1: Point2D,
  p2: Point2D
): Ring2D[][] {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-5) return [rings];

  const ux = dx / len;
  const uy = dy / len;
  // Normal perpendicular to line
  const nx = -uy;
  const ny = ux;
  const BIG = 10; // huge relative to normalized [0..1] space

  const a: Point2D = [p1[0] - ux * BIG, p1[1] - uy * BIG];
  const b: Point2D = [p1[0] + ux * BIG, p1[1] + uy * BIG];

  const halfPlaneA: Ring2D = [
    a,
    b,
    [b[0] + nx * BIG, b[1] + ny * BIG],
    [a[0] + nx * BIG, a[1] + ny * BIG],
  ];
  const halfPlaneB: Ring2D = [
    b,
    a,
    [a[0] - nx * BIG, a[1] - ny * BIG],
    [b[0] - nx * BIG, b[1] - ny * BIG],
  ];

  const orientedSeg = rings.map((r, i) => ensureOrientation(r, i === 0));
  const sideA = booleanGroups(
    orientedSeg,
    [ensureOrientation(halfPlaneA, true)],
    ClipperLib.ClipType.ctIntersection
  );
  const sideB = booleanGroups(
    orientedSeg,
    [ensureOrientation(halfPlaneB, true)],
    ClipperLib.ClipType.ctIntersection
  );

  const pieces = [...sideA, ...sideB]
    .map((g) => [g.outer, ...g.holes])
    .filter((piece) => polygonArea(piece) > 1e-5);

  return pieces;
}

/**
 * Compute segment adjacency graph using bounding-box prefilter + fast edge/vertex proximity.
 */
export function computeAdjacency(segments: Segment[]): Segment[] {
  const n = segments.length;
  const bounds = segments.map((s) => ringBounds(s.rings[0]));
  const eps = 0.0022; // Tight edge-touching tolerance so polygons separated by slivers stay distinct
  const neighborSets = segments.map(() => new Set<number>());

  for (let i = 0; i < n; i++) {
    const bi = bounds[i];
    for (let j = i + 1; j < n; j++) {
      const bj = bounds[j];
      if (
        bi.maxX + eps < bj.minX ||
        bj.maxX + eps < bi.minX ||
        bi.maxY + eps < bj.minY ||
        bj.maxY + eps < bi.minY
      ) {
        continue;
      }
      if (ringsAreAdjacent(segments[i].rings, segments[j].rings, eps)) {
        neighborSets[i].add(segments[j].id);
        neighborSets[j].add(segments[i].id);
      }
    }
  }

  return segments.map((seg, i) => ({
    ...seg,
    neighbors: Array.from(neighborSets[i]),
  }));
}

function ringsAreAdjacent(
  ringsA: Ring2D[],
  ringsB: Ring2D[],
  eps: number
): boolean {
  const epsSq = eps * eps;
  let closeCount = 0;

  // Check if at least 2 vertices of A lie close to edges of B (or vice versa)
  for (const ra of ringsA) {
    for (const [px, py] of ra) {
      for (const rb of ringsB) {
        for (let k = 0; k < rb.length; k++) {
          const [x1, y1] = rb[k];
          const [x2, y2] = rb[(k + 1) % rb.length];
          if (pointToSegmentDistSq(px, py, x1, y1, x2, y2) <= epsSq) {
            closeCount++;
            if (closeCount >= 2) return true;
            break;
          }
        }
      }
    }
  }

  for (const rb of ringsB) {
    for (const [px, py] of rb) {
      for (const ra of ringsA) {
        for (let k = 0; k < ra.length; k++) {
          const [x1, y1] = ra[k];
          const [x2, y2] = ra[(k + 1) % ra.length];
          if (pointToSegmentDistSq(px, py, x1, y1, x2, y2) <= epsSq) {
            closeCount++;
            if (closeCount >= 2) return true;
            break;
          }
        }
      }
    }
  }

  return false;
}

/** Create circular polygon ring in mm */
export function makeCircleRing(
  cx: number,
  cy: number,
  radius: number,
  steps = 36
): Ring2D {
  const ring: Ring2D = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ring.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return ring;
}

/**
 * Attach single or dual hanging eyelet loops to the top of the outer frame in mm space.
 * Returns { outerRing, eyeletHoles }.
 */
export function applyHangingLoops(
  outerMm: Ring2D,
  mode: HangingLoopMode,
  loopHoleMm: number,
  borderWidthMm: number
): { outerRing: Ring2D; eyeletHoles: Ring2D[] } {
  if (mode === 'none') {
    return { outerRing: outerMm, eyeletHoles: [] };
  }

  const bounds = ringBounds(outerMm);
  const w = bounds.maxX - bounds.minX;
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const holeR = Math.max(1.2, loopHoleMm * 0.5);
  const outerR = holeR + Math.max(2.0, borderWidthMm * 0.78);

  // Find highest y (smallest y in canvas/photo coords, since y=0 is top!) at a given x
  const findTopYAtX = (x: number): number => {
    let minY = bounds.maxY;
    for (let i = 0; i < outerMm.length; i++) {
      const [x1, y1] = outerMm[i];
      const [x2, y2] = outerMm[(i + 1) % outerMm.length];
      if ((x1 <= x && x2 >= x) || (x2 <= x && x1 >= x)) {
        const dx = x2 - x1;
        const y =
          Math.abs(dx) < 1e-6 ? Math.min(y1, y2) : y1 + ((x - x1) / dx) * (y2 - y1);
        if (y < minY) minY = y;
      }
    }
    return minY < bounds.maxY ? minY : bounds.minY;
  };

  const loopXs =
    mode === 'single' ? [cx] : [bounds.minX + w * 0.25, bounds.minX + w * 0.75];

  const loopOuterRings: Ring2D[] = [];
  const eyeletHoles: Ring2D[] = [];

  for (const lx of loopXs) {
    const topY = findTopYAtX(lx);
    // Overlap outer ring slightly into the top frame for a strong fused joint
    const centerY = topY - holeR - Math.max(0.8, borderWidthMm * 0.25);
    loopOuterRings.push(makeCircleRing(lx, centerY, outerR, 40));
    eyeletHoles.push(
      ensureOrientation(makeCircleRing(lx, centerY, holeR, 32), false)
    );
  }

  const unioned = booleanGroups(
    [ensureOrientation(outerMm, true)],
    loopOuterRings.map((r) => ensureOrientation(r, true)),
    ClipperLib.ClipType.ctUnion
  );

  const mergedOuter =
    unioned.length > 0 ? unioned[0].outer : ensureOrientation(outerMm, true);

  return { outerRing: mergedOuter, eyeletHoles };
}
