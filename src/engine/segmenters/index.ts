import type {
  AnalyzedPhoto,
  FrameShape,
  Point2D,
  ResinColor,
  Ring2D,
  Segment,
  SegmentationConfig,
  SegmentStyle,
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
    id: 'organic',
    name: 'Organic Glass',
    tagline: 'Curved panes hugging photo contours',
  },
  {
    id: 'voronoi',
    name: 'Voronoi Mosaic',
    tagline: 'Classic angular stained-glass shards',
  },
  {
    id: 'delaunay',
    name: 'Low-Poly Facets',
    tagline: 'Crisp geometric triangular panes',
  },
  {
    id: 'contour',
    name: 'Tiffany Contours',
    tagline: 'Bold colour-zoned glass silhouettes',
  },
  {
    id: 'artdeco',
    name: 'Art Deco Grid',
    tagline: 'Architectural Prairie-style rectangles',
  },
  {
    id: 'hex',
    name: 'Honeycomb Hex',
    tagline: 'Structured hexagonal suncatcher cells',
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

function buildRawPolygons(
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
  }
}

function hydrateSegment(
  id: number,
  rings: Ring2D[],
  photo: AnalyzedPhoto,
  palette: ResinColor[],
  overrideColorId?: string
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
  };
}

/**
 * Full segmentation pipeline:
 * 1. Generate raw polygons for the chosen style
 * 2. Clip to the selected outer frame shape
 * 3. Sample photo colors & compute adjacency
 * 4. Merge unpourably tiny slivers into their best adjacent neighbor
 * 5. Assign resin colors (with optional neighbor contrast)
 */
export function generateSegments(
  photo: AnalyzedPhoto,
  config: SegmentationConfig,
  palette: ResinColor[],
  separateNeighbors: boolean
): Segment[] {
  const frameRing = createOuterFrameRing(config.frameShape, photo.aspect);
  const frameArea = polygonArea([frameRing]);
  const rawPolys = buildRawPolygons(photo, config);

  const clippedPolys: Ring2D[][] = [];
  for (const rings of rawPolys) {
    const clipped = clipRingsToFrame(rings, frameRing);
    for (const piece of clipped) {
      if (polygonArea(piece) > frameArea * 0.00025) {
        clippedPolys.push(piece);
      }
    }
  }

  let segments: Segment[] = clippedPolys.map((rings, idx) =>
    hydrateSegment(idx + 1, rings, photo, palette)
  );

  segments = computeAdjacency(segments);

  // Merge tiny slivers below minCellAreaPct into their closest-color neighbor
  if (config.minCellAreaPct > 0) {
    segments = mergeTinySegments(
      segments,
      frameArea * config.minCellAreaPct,
      photo,
      palette
    );
  }

  segments = autoColorSegments(segments, palette, separateNeighbors);
  return segments;
}

/**
 * Merge segments smaller than `minAreaNorm` into their perceptually closest adjacent neighbor.
 */
export function mergeTinySegments(
  segments: Segment[],
  minAreaNorm: number,
  photo: AnalyzedPhoto,
  palette: ResinColor[]
): Segment[] {
  let current = [...segments];
  let safety = 0;

  while (safety < 120) {
    safety++;
    // Find smallest segment below threshold that has at least one neighbor
    let smallestIdx = -1;
    let smallestArea = minAreaNorm;
    for (let i = 0; i < current.length; i++) {
      if (
        current[i].areaNorm < smallestArea &&
        current[i].neighbors.length > 0
      ) {
        smallestArea = current[i].areaNorm;
        smallestIdx = i;
      }
    }
    if (smallestIdx === -1 || current.length <= 2) break;

    const target = current[smallestIdx];
    const segById = new Map<number, Segment>();
    for (const s of current) segById.set(s.id, s);

    // Choose neighbor with closest photo color
    let bestNeighbor: Segment | null = null;
    let bestDist = Infinity;
    for (const nid of target.neighbors) {
      const n = segById.get(nid);
      if (!n) continue;
      const d = deltaE(target.photoLab, n.photoLab);
      if (d < bestDist) {
        bestDist = d;
        bestNeighbor = n;
      }
    }

    if (!bestNeighbor) break;

    const mergedRingsList = unionSegmentRings([target.rings, bestNeighbor.rings]);
    if (mergedRingsList.length === 0) break;

    const mergedSeg = hydrateSegment(
      bestNeighbor.id,
      mergedRingsList[0],
      photo,
      palette,
      bestNeighbor.colorId
    );

    // Replace neighbor with mergedSeg, remove target, and update neighbor references fast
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

  // Re-index cleanly 1..N and ensure exact adjacency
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

  // Keep the larger segment's assigned colour so painting feels intuitive
  const keepColorId =
    segA.areaNorm >= segB.areaNorm ? segA.colorId : segB.colorId;
  const maxId = segments.reduce((m, s) => Math.max(m, s.id), 0);

  const newSegs = unioned.map((rings, idx) =>
    hydrateSegment(
      idx === 0 ? segA.id : maxId + idx,
      rings,
      photo,
      palette,
      keepColorId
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

    // Quick line-segment vs bbox check so we only slice segments the user actually dragged across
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
        result.push(hydrateSegment(newId, pieceRings, photo, palette));
      });
    } else {
      result.push(seg);
    }
  }

  if (!didSplit) return { segments, didSplit: false };
  return { segments: computeAdjacency(result), didSplit: true };
}

/**
 * Render a fast miniature preview dataURL of a given SegmentStyle on the user's photo
 * for the interactive "Try Styles" visual picker!
 */
export function renderStyleThumbnail(
  photo: AnalyzedPhoto,
  style: SegmentStyle,
  frameShape: FrameShape,
  palette: ResinColor[],
  seed: number
): string {
  const thumbConfig: SegmentationConfig = {
    style,
    frameShape,
    segmentCount: 38,
    edgeInfluence: 0.65,
    smoothness: 0.55,
    minCellAreaPct: 0.004,
    seed,
  };

  const segs = generateSegments(photo, thumbConfig, palette, false);
  const colorMap = new Map(palette.map((c) => [c.id, c.hex]));

  const size = 148;
  const pad = 8;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const scale = Math.min(
    (size - pad * 2) / 1,
    (size - pad * 2) / photo.aspect
  );
  const ox = (size - 1 * scale) * 0.5;
  const oy = (size - photo.aspect * scale) * 0.5;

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
    ctx.lineWidth = 2.0 / scale;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1E1F22';
    ctx.stroke();
  }

  // Crisp outer frame stroke
  const outer = createOuterFrameRing(frameShape, photo.aspect);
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
