import type {
  AnalyzedPhoto,
  BackgroundStyle,
  FrameShape,
  Point2D,
  ResinColor,
  Ring2D,
  Segment,
  SegmentationConfig,
  SegmentRole,
  SegmentStyle,
  SubjectMaskResult,
} from '../../types/studio';
import { autoColorSegments, deltaE, findClosestColor, rgbToLab } from '../color';
import {
  clipRingsToFrame,
  computeAdjacency,
  computeLabelPoint,
  createOuterFrameRing,
  polygonArea,
  ringCentroid,
  splitRingsByLine,
  unionSegmentRings,
} from '../geometry';
import { samplePolygonRgb } from '../imageAnalysis';
import { generateHybridPolygons, type RolePolygon } from './hybrid';
import {
  generateArtDecoPolygons,
  generateContourPolygons,
  generateDelaunayPolygons,
  generateHexPolygons,
  generateOrganicPolygons,
  generateVoronoiPolygons,
} from './styles';

export interface StyleMeta {
  id: SegmentStyle;
  name: string;
  tagline: string;
}

export const STYLE_LIST: StyleMeta[] = [
  {
    id: 'hybrid',
    name: 'Classic Subject',
    tagline: 'Curved subject + geometric backdrop',
  },
  {
    id: 'organic',
    name: 'Organic Glass',
    tagline: 'Curved panes across whole photo',
  },
  {
    id: 'contour',
    name: 'Tiffany Contours',
    tagline: 'Bold colour-zoned silhouettes',
  },
  {
    id: 'voronoi',
    name: 'Voronoi Mosaic',
    tagline: 'Angular edge-guided glass shards',
  },
  {
    id: 'delaunay',
    name: 'Low-Poly Facets',
    tagline: 'Geometric triangular facets',
  },
  {
    id: 'artdeco',
    name: 'Art Deco Grid',
    tagline: 'Architectural Prairie rectangles',
  },
  {
    id: 'hex',
    name: 'Honeycomb Hex',
    tagline: 'Hexagonal suncatcher lattice',
  },
];

export interface BackgroundStyleMeta {
  id: BackgroundStyle;
  name: string;
  tagline: string;
}

export const BG_STYLE_LIST: BackgroundStyleMeta[] = [
  {
    id: 'sunburst',
    name: 'Sunburst Rays',
    tagline: 'Radial halo rays behind subject',
  },
  {
    id: 'diamond',
    name: 'Diamond Lattice',
    tagline: 'Classic cathedral quarry diamonds',
  },
  {
    id: 'voronoi',
    name: 'Geometric Shards',
    tagline: 'Relaxed angular leaded panes',
  },
  {
    id: 'brick',
    name: 'Cathedral Brick',
    tagline: 'Staggered Victorian rectangles',
  },
  {
    id: 'delaunay',
    name: 'Faceted Triangles',
    tagline: 'Crisp triangular glass mosaic',
  },
  {
    id: 'hex',
    name: 'Honeycomb Hex',
    tagline: 'Structured hexagonal glass tiles',
  },
];

export interface FrameMeta {
  id: FrameShape;
  name: string;
}

export const FRAME_LIST: FrameMeta[] = [
  { id: 'rect', name: 'Photo' },
  { id: 'arch', name: 'Arch' },
  { id: 'circle', name: 'Circle' },
  { id: 'oval', name: 'Oval' },
  { id: 'hexagon', name: 'Hexagon' },
  { id: 'square', name: 'Square' },
];

function buildRawWholePolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  switch (config.style) {
    case 'organic':
      return generateOrganicPolygons(photo, config);
    case 'voronoi':
      return generateVoronoiPolygons(photo, config);
    case 'delaunay':
      return generateDelaunayPolygons(photo, config);
    case 'contour':
      return generateContourPolygons(photo, config);
    case 'artdeco':
      return generateArtDecoPolygons(photo, config);
    case 'hex':
      return generateHexPolygons(photo, config);
    case 'hybrid':
      return generateOrganicPolygons(photo, config);
  }
}

function hydrateSegment(
  id: number,
  rings: Ring2D[],
  photo: AnalyzedPhoto,
  palette: ResinColor[],
  overrideColorId?: string,
  role?: SegmentRole,
  salience?: number
): Segment {
  const photoRgb = samplePolygonRgb(rings, photo);
  const photoLab = rgbToLab(photoRgb);
  const colorId = overrideColorId ?? findClosestColor(photoLab, palette).id;
  return {
    id,
    rings,
    neighbors: [],
    photoRgb,
    photoLab,
    colorId,
    areaNorm: polygonArea(rings),
    centroid: ringCentroid(rings[0]),
    labelPoint: computeLabelPoint(rings),
    role,
    salience,
  };
}

/**
 * Full segmentation pipeline supporting both Classic Hybrid (Curved Subject + Geometric BG)
 * and whole-photo styles.
 */
export function generateSegments(
  photo: AnalyzedPhoto,
  config: SegmentationConfig,
  palette: ResinColor[],
  separateNeighbors: boolean,
  subjectMask?: SubjectMaskResult | null
): Segment[] {
  const frameRing = createOuterFrameRing(config.frameShape, photo.aspect);
  const frameArea = polygonArea([frameRing]);

  let rolePolys: RolePolygon[];

  if (config.style === 'hybrid' && subjectMask) {
    rolePolys = generateHybridPolygons(
      photo,
      subjectMask,
      frameRing,
      config,
      palette
    );
  } else {
    const rawPolys = buildRawWholePolygons(photo, config);
    rolePolys = [];
    for (const rings of rawPolys) {
      const clipped = clipRingsToFrame(rings, frameRing);
      for (const piece of clipped) {
        if (polygonArea(piece) > frameArea * 0.00025) {
          rolePolys.push({ rings: piece, role: 'foreground', salience: 0.4 });
        }
      }
    }
  }

  let segments: Segment[] = rolePolys.map((rp, idx) =>
    hydrateSegment(
      idx + 1,
      rp.rings,
      photo,
      palette,
      undefined,
      rp.role,
      rp.salience
    )
  );

  segments = computeAdjacency(segments);

  // Merge tiny slivers strictly within the same role (NEVER blur the subject silhouette!)
  if (config.minCellAreaPct > 0) {
    segments = mergeTinySegments(
      segments,
      frameArea * config.minCellAreaPct,
      photo,
      palette
    );
  }

  segments = autoColorSegments(
    segments,
    palette,
    separateNeighbors,
    config.style === 'hybrid' ? config.backgroundColorMode : 'photo',
    config.colorVibrancy ?? 0.55
  );
  return segments;
}

/**
 * Merge segments smaller than `minAreaNorm` into their perceptually closest adjacent
 * SAME-ROLE neighbor, while protecting small high-contrast focal features (like eyes/noses).
 */
export function mergeTinySegments(
  segments: Segment[],
  minAreaNorm: number,
  photo: AnalyzedPhoto,
  palette: ResinColor[]
): Segment[] {
  let current = [...segments];
  const unmergeable = new Set<number>();
  let safety = 0;

  while (safety < 160) {
    safety++;
    const segById = new Map<number, Segment>();
    for (const s of current) segById.set(s.id, s);

    // Find smallest mergeable segment
    let smallestIdx = -1;
    let smallestArea = Infinity;

    for (let i = 0; i < current.length; i++) {
      const s = current[i];
      if (unmergeable.has(s.id) || s.neighbors.length === 0) continue;

      // Require at least one neighbor with the same role (if roles are used)
      const sameRoleNeighbors = s.neighbors
        .map((id) => segById.get(id))
        .filter((n): n is Segment => Boolean(n && n.role === s.role));

      if (sameRoleNeighbors.length === 0) continue;

      // Protect high-contrast foreground features (e.g. eye or dark nose) down to 25% of threshold
      let effectiveThresh = minAreaNorm;
      if (s.role === 'foreground') {
        let minDe = Infinity;
        for (const n of sameRoleNeighbors) {
          const d = deltaE(s.photoLab, n.photoLab);
          if (d < minDe) minDe = d;
        }
        if (minDe > 16) {
          effectiveThresh = minAreaNorm * 0.25;
        }
      } else if (s.role === 'background') {
        effectiveThresh = minAreaNorm * 1.2;
      }

      if (s.areaNorm < effectiveThresh && s.areaNorm < smallestArea) {
        smallestArea = s.areaNorm;
        smallestIdx = i;
      }
    }

    if (smallestIdx === -1 || current.length <= 2) break;

    const target = current[smallestIdx];
    const candidateNeighbors = target.neighbors
      .map((nid) => segById.get(nid))
      .filter((n): n is Segment => Boolean(n && n.role === target.role))
      .sort(
        (a, b) =>
          deltaE(target.photoLab, a.photoLab) -
          deltaE(target.photoLab, b.photoLab)
      );

    let mergedInto: Segment | null = null;
    let mergedRings: Ring2D[] | null = null;

    for (const cand of candidateNeighbors) {
      const unioned = unionSegmentRings([target.rings, cand.rings]);
      // Only accept if Clipper truly fused them into ONE contiguous polygon!
      if (unioned.length === 1) {
        mergedInto = cand;
        mergedRings = unioned[0];
        break;
      }
    }

    if (!mergedInto || !mergedRings) {
      unmergeable.add(target.id);
      continue;
    }

    const bestNeighbor = mergedInto;
    const mergedSeg = hydrateSegment(
      bestNeighbor.id,
      mergedRings,
      photo,
      palette,
      bestNeighbor.colorId,
      bestNeighbor.role,
      bestNeighbor.salience
    );

    const updatedNeighbors = new Set<number>([
      ...bestNeighbor.neighbors,
      ...target.neighbors,
    ]);
    updatedNeighbors.delete(target.id);
    updatedNeighbors.delete(bestNeighbor.id);
    mergedSeg.neighbors = Array.from(updatedNeighbors);

    current = current
      .filter((s) => s.id !== target.id)
      .map((s) => {
        if (s.id === bestNeighbor!.id) return mergedSeg;
        if (s.neighbors.includes(target.id)) {
          const ns = new Set(s.neighbors.filter((id) => id !== target.id));
          ns.add(bestNeighbor!.id);
          return { ...s, neighbors: Array.from(ns) };
        }
        return s;
      });
  }

  const reindexed = current.map((s, i) => ({ ...s, id: i + 1 }));
  return computeAdjacency(reindexed);
}

/** Merge two segments by ID (used by the interactive Merge tool & Inspector) */
export function mergeSegmentsById(
  segments: Segment[],
  idA: number,
  idB: number,
  photo: AnalyzedPhoto,
  palette: ResinColor[]
): Segment[] {
  if (idA === idB) return segments;
  const segA = segments.find((s) => s.id === idA);
  const segB = segments.find((s) => s.id === idB);
  if (!segA || !segB) return segments;

  const unioned = unionSegmentRings([segA.rings, segB.rings]);
  if (unioned.length === 0) return segments;

  const dominant = segA.areaNorm >= segB.areaNorm ? segA : segB;
  const maxId = segments.reduce((m, s) => Math.max(m, s.id), 0);

  const newSegs = unioned.map((rings, idx) =>
    hydrateSegment(
      idx === 0 ? segA.id : maxId + idx,
      rings,
      photo,
      palette,
      dominant.colorId,
      dominant.role,
      dominant.salience
    )
  );

  const remaining = segments.filter((s) => s.id !== idA && s.id !== idB);
  return computeAdjacency([...remaining, ...newSegs]);
}

/** Split one or more segments intersected by a user-drawn line p1 -> p2 */
export function splitSegmentsWithLine(
  segments: Segment[],
  p1: Point2D,
  p2: Point2D,
  photo: AnalyzedPhoto,
  palette: ResinColor[],
  targetSegmentId?: number
): { segments: Segment[]; didSplit: boolean } {
  let maxId = segments.reduce((m, s) => Math.max(m, s.id), 0);
  let didSplit = false;
  const result: Segment[] = [];

  for (const seg of segments) {
    if (targetSegmentId !== undefined && seg.id !== targetSegmentId) {
      result.push(seg);
      continue;
    }

    const segMinX = Math.min(p1[0], p2[0]);
    const segMaxX = Math.max(p1[0], p2[0]);
    const segMinY = Math.min(p1[1], p2[1]);
    const segMaxY = Math.max(p1[1], p2[1]);
    let bMinX = Infinity,
      bMaxX = -Infinity,
      bMinY = Infinity,
      bMaxY = -Infinity;
    for (const [x, y] of seg.rings[0]) {
      if (x < bMinX) bMinX = x;
      if (x > bMaxX) bMaxX = x;
      if (y < bMinY) bMinY = y;
      if (y > bMaxY) bMaxY = y;
    }

    const overlapsBbox =
      !(segMaxX < bMinX || segMinX > bMaxX || segMaxY < bMinY || segMinY > bMaxY);

    if (!overlapsBbox) {
      result.push(seg);
      continue;
    }

    const pieces = splitRingsByLine(seg.rings, p1, p2);
    if (pieces.length >= 2) {
      didSplit = true;
      pieces.forEach((pieceRings, idx) => {
        const newId = idx === 0 ? seg.id : ++maxId;
        result.push(
          hydrateSegment(
            newId,
            pieceRings,
            photo,
            palette,
            undefined,
            seg.role,
            seg.salience
          )
        );
      });
    } else {
      result.push(seg);
    }
  }

  if (!didSplit) return { segments, didSplit: false };
  return { segments: computeAdjacency(result), didSplit: true };
}

/** Draw segments into a crisp square miniature thumbnail dataURL */
function drawSegmentsThumbnail(
  segs: Segment[],
  aspect: number,
  frameShape: FrameShape,
  palette: ResinColor[]
): string {
  const colorMap = new Map(palette.map((c) => [c.id, c.hex]));
  const size = 148;
  const pad = 8;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const scale = Math.min((size - pad * 2) / 1, (size - pad * 2) / aspect);
  const ox = (size - 1 * scale) * 0.5;
  const oy = (size - aspect * scale) * 0.5;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  for (const seg of segs) {
    ctx.beginPath();
    for (const ring of seg.rings) {
      if (ring.length < 3) continue;
      ctx.moveTo(ring[0][0], ring[0][1]);
      for (let i = 1; i < ring.length; i++) {
        ctx.lineTo(ring[i][0], ring[i][1]);
      }
      ctx.closePath();
    }
    ctx.fillStyle = colorMap.get(seg.colorId) ?? '#888';
    ctx.fill('evenodd');
    ctx.lineWidth = 1.9 / scale;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1E1F22';
    ctx.stroke();
  }

  const outer = createOuterFrameRing(frameShape, aspect);
  ctx.beginPath();
  ctx.moveTo(outer[0][0], outer[0][1]);
  for (let i = 1; i < outer.length; i++) {
    ctx.lineTo(outer[i][0], outer[i][1]);
  }
  ctx.closePath();
  ctx.lineWidth = 3.2 / scale;
  ctx.strokeStyle = '#1E1F22';
  ctx.stroke();
  ctx.restore();

  return canvas.toDataURL('image/png');
}

/** Render miniature preview for a whole-photo or hybrid style */
export function renderStyleThumbnail(
  photo: AnalyzedPhoto,
  style: SegmentStyle,
  backgroundStyle: BackgroundStyle,
  backgroundColorMode: SegmentationConfig['backgroundColorMode'],
  frameShape: FrameShape,
  palette: ResinColor[],
  seed: number,
  subjectMask?: SubjectMaskResult | null
): string {
  const thumbConfig: SegmentationConfig = {
    style,
    backgroundStyle,
    backgroundColorMode,
    frameShape,
    segmentCount: 40,
    edgeInfluence: 0.72,
    smoothness: 0.55,
    subjectBias: 0.5,
    colorVibrancy: 0.55,
    minCellAreaPct: 0.004,
    seed,
  };

  const segs = generateSegments(photo, thumbConfig, palette, false, subjectMask);
  return drawSegmentsThumbnail(segs, photo.aspect, frameShape, palette);
}
