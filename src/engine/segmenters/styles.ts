import { Delaunay } from 'd3-delaunay';
import type {
  AnalyzedPhoto,
  Point2D,
  Ring2D,
  SegmentationConfig,
} from '../../types/studio';
import { rgbToLab } from '../color';
import { ensureOrientation, signedRingArea } from '../geometry';
import { mulberry32, sampleEdgeWeightedPoints } from '../imageAnalysis';
import {
  enforceConnectedComponents,
  labelGridToPolygons,
} from './labelGridToPolygons';

/**
 * 1. VORONOI MOSAIC: Edge-weighted seed points + optional Lloyd relaxation.
 * Produces classic faceted angular stained-glass panes with denser detail on edges.
 */
export function generateVoronoiPolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  const { aspect } = photo;
  let points = sampleEdgeWeightedPoints(
    photo,
    config.segmentCount,
    config.edgeInfluence,
    config.seed,
    false
  );

  if (points.length < 3) {
    points = [
      [0.25, aspect * 0.25],
      [0.75, aspect * 0.25],
      [0.5, aspect * 0.75],
    ];
  }

  // Smoothness controls Lloyd relaxation passes (makes cells cleaner & more balanced)
  const relaxPasses = Math.round(config.smoothness * 4);
  const { workWidth: w, workHeight: h, edges } = photo;

  for (let pass = 0; pass < relaxPasses; pass++) {
    const delaunay = Delaunay.from(points);
    const voronoi = delaunay.voronoi([0, 0, 1, aspect]);
    const nextPoints: Point2D[] = [];

    for (let i = 0; i < points.length; i++) {
      const cell = voronoi.cellPolygon(i);
      if (!cell || cell.length < 4) {
        nextPoints.push(points[i]);
        continue;
      }
      // Compute polygon centroid
      let cx = 0;
      let cy = 0;
      let a2 = 0;
      for (let k = 0; k < cell.length - 1; k++) {
        const [x1, y1] = cell[k];
        const [x2, y2] = cell[k + 1];
        const cross = x1 * y2 - x2 * y1;
        a2 += cross;
        cx += (x1 + x2) * cross;
        cy += (y1 + y2) * cross;
      }
      if (Math.abs(a2) < 1e-10) {
        nextPoints.push(points[i]);
        continue;
      }
      const targetX = Math.max(0.002, Math.min(0.998, cx / (3 * a2)));
      const targetY = Math.max(
        0.002 * aspect,
        Math.min(0.998 * aspect, cy / (3 * a2))
      );

      // Anchor high-edge points slightly so detail doesn't drift off crisp contours
      const px = Math.min(w - 1, Math.max(0, Math.floor(points[i][0] * w)));
      const py = Math.min(
        h - 1,
        Math.max(0, Math.floor((points[i][1] / aspect) * h))
      );
      const localEdge = edges[py * w + px];
      const pull = 1 - config.edgeInfluence * localEdge * 0.65;
      nextPoints.push([
        points[i][0] + (targetX - points[i][0]) * pull,
        points[i][1] + (targetY - points[i][1]) * pull,
      ]);
    }
    points = nextPoints;
  }

  const delaunay = Delaunay.from(points);
  const voronoi = delaunay.voronoi([0, 0, 1, aspect]);
  const polygons: Ring2D[][] = [];

  for (let i = 0; i < points.length; i++) {
    const cell = voronoi.cellPolygon(i);
    if (!cell || cell.length < 4) continue;
    const ring: Ring2D = cell.slice(0, -1).map(([x, y]) => [x, y]);
    if (Math.abs(signedRingArea(ring)) > 1e-6) {
      polygons.push([ensureOrientation(ring, true)]);
    }
  }

  return polygons;
}

/**
 * 2. LOW-POLY TRIANGLES: Edge-guided Delaunay triangulation.
 * Crisp geometric triangular facets following photo silhouettes.
 */
export function generateDelaunayPolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  // ~2 triangles per interior point, so scale point count down to match target segment count
  const interiorPoints = Math.max(8, Math.round(config.segmentCount * 0.42));
  const points = sampleEdgeWeightedPoints(
    photo,
    interiorPoints,
    config.edgeInfluence,
    config.seed,
    true
  );

  // Add subtle corner points if missing
  const { aspect } = photo;
  const delaunay = Delaunay.from(points);
  const { triangles } = delaunay;
  const polygons: Ring2D[][] = [];

  for (let i = 0; i < triangles.length; i += 3) {
    const a = points[triangles[i]];
    const b = points[triangles[i + 1]];
    const c = points[triangles[i + 2]];
    const ring: Ring2D = [
      [Math.max(0, Math.min(1, a[0])), Math.max(0, Math.min(aspect, a[1]))],
      [Math.max(0, Math.min(1, b[0])), Math.max(0, Math.min(aspect, b[1]))],
      [Math.max(0, Math.min(1, c[0])), Math.max(0, Math.min(aspect, c[1]))],
    ];
    if (Math.abs(signedRingArea(ring)) > 1e-6) {
      polygons.push([ensureOrientation(ring, true)]);
    }
  }

  return polygons;
}

/**
 * 3. ORGANIC STAINED GLASS (SLIC-style edge-aware superpixels).
 * Panes naturally bend and hug the subject's real color and edge contours!
 */
export function generateOrganicPolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  const { workWidth: w, workHeight: h, aspect, pixels, edges } = photo;
  const n = w * h;

  // Precompute Lab arrays for crisp perceptual clustering
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const lab = rgbToLab({ r: pixels[p], g: pixels[p + 1], b: pixels[p + 2] });
    L[i] = lab.l;
    A[i] = lab.a;
    B[i] = lab.b;
  }

  const k = Math.max(12, config.segmentCount);
  const step = Math.sqrt(n / k);
  const rand = mulberry32(config.seed + 13);

  interface Center {
    l: number;
    a: number;
    b: number;
    x: number;
    y: number;
  }

  const centers: Center[] = [];
  const halfStep = step * 0.5;
  for (let y = halfStep; y < h; y += step) {
    for (let x = halfStep; x < w; x += step) {
      // Jitter slightly by seed, then snap to lowest-gradient pixel in 3x3 neighborhood
      const jx = Math.min(
        w - 2,
        Math.max(1, Math.round(x + (rand() - 0.5) * step * 0.25))
      );
      const jy = Math.min(
        h - 2,
        Math.max(1, Math.round(y + (rand() - 0.5) * step * 0.25))
      );

      let bestX = jx;
      let bestY = jy;
      let minE = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = jx + dx;
          const ny = jy + dy;
          const e = edges[ny * w + nx];
          if (e < minE) {
            minE = e;
            bestX = nx;
            bestY = ny;
          }
        }
      }
      const idx = bestY * w + bestX;
      centers.push({ l: L[idx], a: A[idx], b: B[idx], x: bestX, y: bestY });
    }
  }

  const labels = new Int32Array(n).fill(-1);
  const dists = new Float32Array(n);

  // Lower compactness when edgeInfluence is high => panes bend more tightly around color edges!
  const compactness = 34 - config.edgeInfluence * 24; // 10..34
  const spatialWeight = (compactness / step) * (compactness / step);
  const searchR = Math.ceil(step * 1.5);
  const iterations = 6;

  for (let iter = 0; iter < iterations; iter++) {
    dists.fill(Infinity);
    for (let ci = 0; ci < centers.length; ci++) {
      const c = centers[ci];
      const x0 = Math.max(0, Math.floor(c.x - searchR));
      const x1 = Math.min(w - 1, Math.ceil(c.x + searchR));
      const y0 = Math.max(0, Math.floor(c.y - searchR));
      const y1 = Math.min(h - 1, Math.ceil(c.y + searchR));

      for (let y = y0; y <= y1; y++) {
        const dy = y - c.y;
        const rowOffset = y * w;
        for (let x = x0; x <= x1; x++) {
          const idx = rowOffset + x;
          const dx = x - c.x;
          const dl = L[idx] - c.l;
          const da = A[idx] - c.a;
          const db = B[idx] - c.b;
          const d = dl * dl + da * da + db * db + (dx * dx + dy * dy) * spatialWeight;
          if (d < dists[idx]) {
            dists[idx] = d;
            labels[idx] = ci;
          }
        }
      }
    }

    // Recompute centers
    const sumL = new Float64Array(centers.length);
    const sumA = new Float64Array(centers.length);
    const sumB = new Float64Array(centers.length);
    const sumX = new Float64Array(centers.length);
    const sumY = new Float64Array(centers.length);
    const cnt = new Int32Array(centers.length);

    for (let i = 0; i < n; i++) {
      const ci = labels[i];
      if (ci < 0) continue;
      sumL[ci] += L[i];
      sumA[ci] += A[i];
      sumB[ci] += B[i];
      sumX[ci] += i % w;
      sumY[ci] += (i / w) | 0;
      cnt[ci]++;
    }

    for (let ci = 0; ci < centers.length; ci++) {
      if (cnt[ci] > 0) {
        centers[ci].l = sumL[ci] / cnt[ci];
        centers[ci].a = sumA[ci] / cnt[ci];
        centers[ci].b = sumB[ci] / cnt[ci];
        centers[ci].x = sumX[ci] / cnt[ci];
        centers[ci].y = sumY[ci] / cnt[ci];
      }
    }
  }

  // Enforce clean connected components & remove tiny specks
  const minPixels = Math.max(12, Math.round((n / k) * 0.22));
  const cleaned = enforceConnectedComponents(labels, w, h, minPixels);
  return labelGridToPolygons(cleaned.labels, w, h, aspect, config.smoothness);
}

/**
 * 4. POSTERIZED CONTOUR (Classic Tiffany style).
 * Quantizes photo into clean color-zone regions with spatial smoothing, then splits
 * overly huge background slabs subtly so they look like authentic leaded glass!
 */
export function generateContourPolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  const { workWidth: w, workHeight: h, aspect, pixels } = photo;
  const n = w * h;

  // Box-blur pixels lightly to remove photographic noise before color clustering
  const blurRadius = Math.max(1, Math.round(1 + config.smoothness * 2.5));
  const smoothR = new Float32Array(n);
  const smoothG = new Float32Array(n);
  const smoothB = new Float32Array(n);

  // Horizontal pass
  const tmpR = new Float32Array(n);
  const tmpG = new Float32Array(n);
  const tmpB = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0,
        sg = 0,
        sb = 0,
        c = 0;
      for (let dx = -blurRadius; dx <= blurRadius; dx++) {
        const nx = Math.max(0, Math.min(w - 1, x + dx));
        const p = (y * w + nx) * 4;
        sr += pixels[p];
        sg += pixels[p + 1];
        sb += pixels[p + 2];
        c++;
      }
      const idx = y * w + x;
      tmpR[idx] = sr / c;
      tmpG[idx] = sg / c;
      tmpB[idx] = sb / c;
    }
  }
  // Vertical pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0,
        sg = 0,
        sb = 0,
        c = 0;
      for (let dy = -blurRadius; dy <= blurRadius; dy++) {
        const ny = Math.max(0, Math.min(h - 1, y + dy));
        const idx = ny * w + x;
        sr += tmpR[idx];
        sg += tmpG[idx];
        sb += tmpB[idx];
        c++;
      }
      const idx = y * w + x;
      smoothR[idx] = sr / c;
      smoothG[idx] = sg / c;
      smoothB[idx] = sb / c;
    }
  }

  // K-means in RGB + gentle spatial coherence to form bold Tiffany colour blocks
  const numClusters = Math.max(
    6,
    Math.min(28, Math.round(6 + Math.sqrt(config.segmentCount) * 1.45))
  );
  const rand = mulberry32(config.seed + 77);
  const centers: Array<[number, number, number]> = [];
  for (let i = 0; i < numClusters; i++) {
    const idx = Math.floor(rand() * n);
    centers.push([smoothR[idx], smoothG[idx], smoothB[idx]]);
  }

  const labels = new Int32Array(n);
  for (let iter = 0; iter < 8; iter++) {
    const sR = new Float64Array(numClusters);
    const sG = new Float64Array(numClusters);
    const sB = new Float64Array(numClusters);
    const cnt = new Int32Array(numClusters);

    for (let i = 0; i < n; i++) {
      const r = smoothR[i];
      const g = smoothG[i];
      const b = smoothB[i];
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < numClusters; k++) {
        const dr = r - centers[k][0];
        const dg = g - centers[k][1];
        const db = b - centers[k][2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      }
      labels[i] = bestK;
      sR[bestK] += r;
      sG[bestK] += g;
      sB[bestK] += b;
      cnt[bestK]++;
    }

    for (let k = 0; k < numClusters; k++) {
      if (cnt[k] > 0) {
        centers[k] = [sR[k] / cnt[k], sG[k] / cnt[k], sB[k] / cnt[k]];
      }
    }
  }

  // Majority filter pass (3x3) to clean ragged edges
  const filtered = new Int32Array(labels);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const counts = new Map<number, number>();
      let bestL = labels[y * w + x];
      let bestC = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const l = labels[(y + dy) * w + (x + dx)];
          const c = (counts.get(l) ?? 0) + 1;
          counts.set(l, c);
          if (c > bestC) {
            bestC = c;
            bestL = l;
          }
        }
      }
      filtered[y * w + x] = bestL;
    }
  }

  // Connected components cleanup
  const targetAvgArea = n / Math.max(15, config.segmentCount);
  const minPixels = Math.max(16, Math.round(targetAvgArea * 0.25));
  const cleaned = enforceConnectedComponents(filtered, w, h, minPixels);

  // Optional gentle subdivision of any huge monolithic slab (> 12% of image) so glass feels leaded
  const maxSlabPixels = Math.max(minPixels * 6, Math.round((n / Math.max(14, config.segmentCount)) * 4.5));
  const compCounts = new Int32Array(cleaned.count);
  for (let i = 0; i < n; i++) compCounts[cleaned.labels[i]]++;

  let nextId = cleaned.count;
  for (let cid = 0; cid < cleaned.count; cid++) {
    if (compCounts[cid] <= maxSlabPixels) continue;
    // Compute bbox of this huge component and split along its longest axis
    let minX = w,
      maxX = 0,
      minY = h,
      maxY = 0;
    for (let i = 0; i < n; i++) {
      if (cleaned.labels[i] !== cid) continue;
      const x = i % w;
      const y = (i - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const splitVert = maxX - minX >= maxY - minY;
    const mid = splitVert ? (minX + maxX) * 0.5 : (minY + maxY) * 0.5;
    const newId = nextId++;
    for (let i = 0; i < n; i++) {
      if (cleaned.labels[i] !== cid) continue;
      const coord = splitVert ? i % w : (i / w) | 0;
      if (coord > mid) cleaned.labels[i] = newId;
    }
  }

  const finalCleaned = enforceConnectedComponents(
    cleaned.labels,
    w,
    h,
    minPixels
  );
  return labelGridToPolygons(
    finalCleaned.labels,
    w,
    h,
    aspect,
    Math.min(1, config.smoothness + 0.15)
  );
}

/**
 * 5. ART DECO / PRAIRIE GRID (Frank Lloyd Wright-inspired adaptive rectangular subdivision).
 * Recursively splits high-variance boxes along their highest-contrast horizontal or vertical seam!
 */
export function generateArtDecoPolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  const { workWidth: w, workHeight: h, aspect, pixels } = photo;

  interface RectNode {
    x0: number; // pixel coords
    y0: number;
    x1: number;
    y1: number;
    score: number;
  }

  const computeVarianceScore = (
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ): number => {
    const bw = x1 - x0;
    const bh = y1 - y0;
    if (bw < 6 || bh < 6) return 0;
    const step = Math.max(1, Math.floor(Math.max(bw, bh) / 14));
    let sumR = 0,
      sumG = 0,
      sumB = 0,
      sumR2 = 0,
      sumG2 = 0,
      sumB2 = 0,
      cnt = 0;
    for (let y = y0; y < y1; y += step) {
      for (let x = x0; x < x1; x += step) {
        const p = (y * w + x) * 4;
        const r = pixels[p];
        const g = pixels[p + 1];
        const b = pixels[p + 2];
        sumR += r;
        sumG += g;
        sumB += b;
        sumR2 += r * r;
        sumG2 += g * g;
        sumB2 += b * b;
        cnt++;
      }
    }
    if (cnt <= 1) return 0;
    const varR = sumR2 / cnt - (sumR / cnt) ** 2;
    const varG = sumG2 / cnt - (sumG / cnt) ** 2;
    const varB = sumB2 / cnt - (sumB / cnt) ** 2;
    const variance = Math.sqrt(Math.max(0, varR + varG + varB));
    const areaFactor = Math.pow((bw * bh) / (w * h), 0.55 - config.edgeInfluence * 0.25);
    return (variance * config.edgeInfluence + 35 * (1 - config.edgeInfluence)) * areaFactor;
  };

  const rects: RectNode[] = [
    { x0: 0, y0: 0, x1: w, y1: h, score: computeVarianceScore(0, 0, w, h) },
  ];

  const rand = mulberry32(config.seed + 31);
  const target = Math.max(12, config.segmentCount);

  while (rects.length < target) {
    // Pick highest-scoring rect
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].score > bestScore) {
        bestScore = rects[i].score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;

    const r = rects.splice(bestIdx, 1)[0];
    const bw = r.x1 - r.x0;
    const bh = r.y1 - r.y0;
    const minSide = Math.max(8, Math.round(Math.min(w, h) * 0.045));

    const canSplitX = bw >= minSide * 2;
    const canSplitY = bh >= minSide * 2;
    if (!canSplitX && !canSplitY) {
      rects.push({ ...r, score: 0 });
      continue;
    }

    // Prefer splitting the longer side (with golden-ratio / Prairie proportion touch)
    let splitVertical: boolean;
    if (canSplitX && !canSplitY) splitVertical = true;
    else if (!canSplitX && canSplitY) splitVertical = false;
    else if (bw > bh * 1.45) splitVertical = true;
    else if (bh > bw * 1.45) splitVertical = false;
    else splitVertical = rand() < bw / (bw + bh);

    // Search candidate split positions (35%..65%) for maximum color contrast between halves
    const ratioCandidates = [0.38, 0.45, 0.5, 0.55, 0.62];
    let bestSplit = splitVertical
      ? Math.round((r.x0 + r.x1) * 0.5)
      : Math.round((r.y0 + r.y1) * 0.5);
    let bestContrast = -1;

    const avgBox = (ax0: number, ay0: number, ax1: number, ay1: number) => {
      let sr = 0,
        sg = 0,
        sb = 0,
        c = 0;
      const st = Math.max(1, Math.floor(Math.max(ax1 - ax0, ay1 - ay0) / 8));
      for (let y = ay0; y < ay1; y += st) {
        for (let x = ax0; x < ax1; x += st) {
          const p = (y * w + x) * 4;
          sr += pixels[p];
          sg += pixels[p + 1];
          sb += pixels[p + 2];
          c++;
        }
      }
      return c > 0 ? [sr / c, sg / c, sb / c] : [0, 0, 0];
    };

    for (const ratio of ratioCandidates) {
      if (splitVertical) {
        const sx = Math.round(r.x0 + bw * ratio);
        if (sx - r.x0 < minSide || r.x1 - sx < minSide) continue;
        const c1 = avgBox(r.x0, r.y0, sx, r.y1);
        const c2 = avgBox(sx, r.y0, r.x1, r.y1);
        const contrast = Math.hypot(c1[0] - c2[0], c1[1] - c2[1], c1[2] - c2[2]);
        if (contrast > bestContrast) {
          bestContrast = contrast;
          bestSplit = sx;
        }
      } else {
        const sy = Math.round(r.y0 + bh * ratio);
        if (sy - r.y0 < minSide || r.y1 - sy < minSide) continue;
        const c1 = avgBox(r.x0, r.y0, r.x1, sy);
        const c2 = avgBox(r.x0, sy, r.x1, r.y1);
        const contrast = Math.hypot(c1[0] - c2[0], c1[1] - c2[1], c1[2] - c2[2]);
        if (contrast > bestContrast) {
          bestContrast = contrast;
          bestSplit = sy;
        }
      }
    }

    if (splitVertical) {
      rects.push(
        {
          x0: r.x0,
          y0: r.y0,
          x1: bestSplit,
          y1: r.y1,
          score: computeVarianceScore(r.x0, r.y0, bestSplit, r.y1),
        },
        {
          x0: bestSplit,
          y0: r.y0,
          x1: r.x1,
          y1: r.y1,
          score: computeVarianceScore(bestSplit, r.y0, r.x1, r.y1),
        }
      );
    } else {
      rects.push(
        {
          x0: r.x0,
          y0: r.y0,
          x1: r.x1,
          y1: bestSplit,
          score: computeVarianceScore(r.x0, r.y0, r.x1, bestSplit),
        },
        {
          x0: r.x0,
          y0: bestSplit,
          x1: r.x1,
          y1: r.y1,
          score: computeVarianceScore(r.x0, bestSplit, r.x1, r.y1),
        }
      );
    }
  }

  return rects.map((r) => {
    const x0 = r.x0 / w;
    const x1 = r.x1 / w;
    const y0 = (r.y0 / h) * aspect;
    const y1 = (r.y1 / h) * aspect;
    return [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
    ];
  });
}

/**
 * 6. HEXAGONAL MOSAIC: Crisp honeycomb lattice (pointy-top hexagons).
 */
export function generateHexPolygons(
  photo: AnalyzedPhoto,
  config: SegmentationConfig
): Ring2D[][] {
  const { aspect } = photo;
  // Area of regular hexagon with circumradius R is (3*sqrt(3)/2) * R^2 ≈ 2.598 * R^2
  const areaPerHex = aspect / Math.max(12, config.segmentCount);
  const R = Math.sqrt(areaPerHex / 2.598076);
  const hexW = Math.sqrt(3) * R;
  const rowStep = 1.5 * R;

  const polygons: Ring2D[][] = [];
  const cols = Math.ceil(1 / hexW) + 2;
  const rows = Math.ceil(aspect / rowStep) + 2;

  for (let row = -1; row <= rows; row++) {
    const cy = row * rowStep;
    const xOffset = (row & 1) === 0 ? 0 : hexW * 0.5;
    for (let col = -1; col <= cols; col++) {
      const cx = col * hexW + xOffset;
      if (cx + hexW < 0 || cx - hexW > 1 || cy + R < 0 || cy - R > aspect) {
        continue;
      }
      const ring: Ring2D = [];
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 2;
        ring.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]);
      }
      polygons.push([ensureOrientation(ring, true)]);
    }
  }

  return polygons;
}
