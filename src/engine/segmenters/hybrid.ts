import ClipperLib from 'clipper-lib';
import { Delaunay } from 'd3-delaunay';
import type {
  AnalyzedPhoto,
  BackgroundStyle,
  Point2D,
  ResinColor,
  Ring2D,
  SegmentationConfig,
  SegmentRole,
  SubjectMaskResult,
} from '../../types/studio';
import { deltaE, findClosestColor, rgbToLab } from '../color';
import {
  booleanGroups,
  ensureOrientation,
  polygonArea,
  signedRingArea,
  unionSegmentRings,
} from '../geometry';
import { mulberry32 } from '../imageAnalysis';
import { labelGridToPolygons } from './labelGridToPolygons';

export interface RolePolygon {
  rings: Ring2D[];
  role: SegmentRole;
  salience: number;
}

/**
 * Fast edge-preserving bilateral filter on working photo pixels.
 * Melts fine photographic fur/grain noise into painterly colour planes
 * while keeping crisp boundaries around eyes, nose, ears, and markings!
 */
function bilateralSmoothLab(
  photo: AnalyzedPhoto,
  radius: number,
  sigmaColor: number
): { L: Float32Array; A: Float32Array; B: Float32Array } {
  const { workWidth: w, workHeight: h, pixels } = photo;
  const n = w * h;
  const rawL = new Float32Array(n);
  const rawA = new Float32Array(n);
  const rawB = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const lab = rgbToLab({ r: pixels[p], g: pixels[p + 1], b: pixels[p + 2] });
    rawL[i] = lab.l;
    rawA[i] = lab.a;
    rawB[i] = lab.b;
  }

  let curL = rawL;
  let curA = rawA;
  let curB = rawB;

  const invTwoSigmaC2 = 1 / (2 * sigmaColor * sigmaColor);
  const invTwoSigmaS2 = 1 / (2 * Math.max(1, radius * 0.85) ** 2);

  // Single crisp edge-preserving pass melts fur micro-noise while keeping eyes/nose/ears razor sharp
  for (let pass = 0; pass < 1; pass++) {
    const nextL = new Float32Array(n);
    const nextA = new Float32Array(n);
    const nextB = new Float32Array(n);

    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const cL = curL[idx];
        const cA = curA[idx];
        const cB = curB[idx];

        let sL = 0;
        let sA = 0;
        let sB = 0;
        let sW = 0;

        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);

        for (let ny = y0; ny <= y1; ny++) {
          const dy2 = (ny - y) * (ny - y);
          const row = ny * w;
          for (let nx = x0; nx <= x1; nx++) {
            const nIdx = row + nx;
            const dx2 = (nx - x) * (nx - x);
            const dL = curL[nIdx] - cL;
            const dA = curA[nIdx] - cA;
            const dB = curB[nIdx] - cB;
            const dC2 = dL * dL + dA * dA + dB * dB;
            const wgt = Math.exp(-(dx2 + dy2) * invTwoSigmaS2 - dC2 * invTwoSigmaC2);
            sL += curL[nIdx] * wgt;
            sA += curA[nIdx] * wgt;
            sB += curB[nIdx] * wgt;
            sW += wgt;
          }
        }

        nextL[idx] = sL / sW;
        nextA[idx] = sA / sW;
        nextB[idx] = sB / sW;
      }
    }

    curL = nextL;
    curA = nextA;
    curB = nextB;
  }

  return { L: curL, A: curA, B: curB };
}

/**
 * Connected-component cleanup inside foreground mask that protects small high-contrast
 * focal features (like eyes, pupils, nose, white chin, inner ears) from getting swallowed!
 */
function cleanupForegroundLabels(
  labels: Int32Array,
  mask: Uint8Array,
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  w: number,
  h: number,
  minPixels: number
): { labels: Int32Array; salienceByLabel: Map<number, number> } {
  const n = w * h;
  const comp = new Int32Array(n).fill(0); // 0 = background
  const compSizes: number[] = [0]; // index 0 unused
  const compL: number[] = [0];
  const compA: number[] = [0];
  const compB: number[] = [0];
  const queue = new Int32Array(n);
  let nextId = 1;

  for (let i = 0; i < n; i++) {
    if (mask[i] === 0 || comp[i] !== 0) continue;
    const orig = labels[i];
    const id = nextId++;
    let qh = 0;
    let qt = 0;
    queue[qt++] = i;
    comp[i] = id;
    let sL = 0,
      sA = 0,
      sB = 0;

    while (qh < qt) {
      const idx = queue[qh++];
      sL += L[idx];
      sA += A[idx];
      sB += B[idx];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0 && mask[idx - 1] === 1 && comp[idx - 1] === 0 && labels[idx - 1] === orig) {
        comp[idx - 1] = id;
        queue[qt++] = idx - 1;
      }
      if (x + 1 < w && mask[idx + 1] === 1 && comp[idx + 1] === 0 && labels[idx + 1] === orig) {
        comp[idx + 1] = id;
        queue[qt++] = idx + 1;
      }
      if (y > 0 && mask[idx - w] === 1 && comp[idx - w] === 0 && labels[idx - w] === orig) {
        comp[idx - w] = id;
        queue[qt++] = idx - w;
      }
      if (y + 1 < h && mask[idx + w] === 1 && comp[idx + w] === 0 && labels[idx + w] === orig) {
        comp[idx + w] = id;
        queue[qt++] = idx + w;
      }
    }

    compSizes.push(qt);
    compL.push(sL / qt);
    compA.push(sA / qt);
    compB.push(sB / qt);
  }

  // Gather pixel indices for small components & compute contrast against foreground neighbors
  const remap = new Int32Array(nextId);
  for (let i = 0; i < nextId; i++) remap[i] = i;
  const findRoot = (a: number): number => {
    while (remap[a] !== a) {
      remap[a] = remap[remap[a]];
      a = remap[a];
    }
    return a;
  };

  const pixelsByComp = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const c = comp[i];
    if (c > 0 && compSizes[c] < minPixels * 1.4) {
      let arr = pixelsByComp.get(c);
      if (!arr) {
        arr = [];
        pixelsByComp.set(c, arr);
      }
      arr.push(i);
    }
  }

  const smallIds = Array.from(pixelsByComp.keys()).sort(
    (a, b) => compSizes[a] - compSizes[b]
  );

  const highContrastProtected = new Set<number>();

  for (const cid of smallIds) {
    const root = findRoot(cid);
    const sz = compSizes[root];
    if (sz >= minPixels) continue;

    const pts = pixelsByComp.get(cid);
    if (!pts) continue;

    const fgNeighbors = new Map<number, number>();
    for (const idx of pts) {
      const x = idx % w;
      const y = (idx - x) / w;
      const ns = [
        x > 0 ? idx - 1 : -1,
        x + 1 < w ? idx + 1 : -1,
        y > 0 ? idx - w : -1,
        y + 1 < h ? idx + w : -1,
      ];
      for (const ni of ns) {
        if (ni < 0 || comp[ni] === 0) continue;
        const nc = findRoot(comp[ni]);
        if (nc !== root) {
          fgNeighbors.set(nc, (fgNeighbors.get(nc) ?? 0) + 1);
        }
      }
    }

    if (fgNeighbors.size === 0) continue;

    // Pick closest-colour foreground neighbor and check contrast
    let bestN = -1;
    let bestDe = Infinity;
    for (const nc of fgNeighbors.keys()) {
      const d = deltaE(
        { l: compL[root], a: compA[root], b: compB[root] },
        { l: compL[nc], a: compA[nc], b: compB[nc] }
      );
      if (d < bestDe) {
        bestDe = d;
        bestN = nc;
      }
    }

    // Protect high-contrast focal features (like eyes or dark nose: deltaE > 17) down to a tiny floor!
    const effectiveMinPx = bestDe > 17 ? Math.max(8, Math.round(minPixels * 0.28)) : minPixels;
    if (sz >= effectiveMinPx) {
      if (bestDe > 17) highContrastProtected.add(root);
      continue;
    }

    if (bestN !== -1) {
      const total = compSizes[bestN] + compSizes[root];
      compL[bestN] =
        (compL[bestN] * compSizes[bestN] + compL[root] * compSizes[root]) / total;
      compA[bestN] =
        (compA[bestN] * compSizes[bestN] + compA[root] * compSizes[root]) / total;
      compB[bestN] =
        (compB[bestN] * compSizes[bestN] + compB[root] * compSizes[root]) / total;
      compSizes[bestN] = total;
      remap[root] = bestN;
    }
  }

  // Re-index cleanly 1..M (0 remains background)
  const finalMap = new Int32Array(nextId).fill(0);
  const salienceByLabel = new Map<number, number>();
  let finalNext = 1;
  for (let i = 0; i < n; i++) {
    if (comp[i] === 0) continue;
    const r = findRoot(comp[i]);
    if (finalMap[r] === 0) {
      finalMap[r] = finalNext++;
      salienceByLabel.set(finalMap[r], highContrastProtected.has(r) ? 0.95 : 0.35);
    }
    comp[i] = finalMap[r];
  }

  return { labels: comp, salienceByLabel };
}

/**
 * Generate smooth, curved, feature-preserving stained-glass panes STRICTLY INSIDE
 * the foreground subject mask, guided by both bilateral-smoothed photo features AND
 * the user's available resin colour palette!
 */
function generateCurvedForeground(
  photo: AnalyzedPhoto,
  subjectMask: SubjectMaskResult,
  config: SegmentationConfig,
  palette: ResinColor[]
): { fgPolys: RolePolygon[]; subjectSilhouette: Ring2D[][] } {
  const { workWidth: w, workHeight: h, aspect } = photo;
  const { mask } = subjectMask;
  const n = w * h;

  // 1. Bilateral smooth to turn fine texture into bold stained-glass tones while keeping eyes/nose sharp
  const smoothRadius = 2;
  const sigmaColor = 14 + config.smoothness * 12;
  const { L, A, B } = bilateralSmoothLab(photo, smoothRadius, sigmaColor);

  // 2. Blend bilateral Lab with nearest enabled available resin colour so cuts align with actual resin colour transitions!
  const effL = new Float32Array(n);
  const effA = new Float32Array(n);
  const effB = new Float32Array(n);
  const enabledPalette = palette.filter((c) => c.enabled);
  const palBlend = enabledPalette.length >= 3 ? 0.30 : 0.14;

  let fgPixelCount = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i] === 0) continue;
    fgPixelCount++;
    const closest = findClosestColor(
      { l: L[i], a: A[i], b: B[i] },
      enabledPalette.length > 0 ? enabledPalette : palette
    );
    effL[i] = L[i] * (1 - palBlend) + closest.lab.l * palBlend;
    effA[i] = A[i] * (1 - palBlend) + closest.lab.a * palBlend;
    effB[i] = B[i] * (1 - palBlend) + closest.lab.b * palBlend;
  }

  if (fgPixelCount < 24) {
    return { fgPolys: [], subjectSilhouette: [] };
  }

  // 3. Compute local contrast salience inside foreground to guarantee eyes, nose, inner ears get seeds!
  const localContrast = new Float32Array(n);
  const winR = Math.max(5, Math.round(Math.min(w, h) * 0.05));
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const idx = y * w + x;
      if (mask[idx] === 0) continue;
      let sL = 0,
        sA = 0,
        sB = 0,
        cnt = 0;
      const x0 = Math.max(0, x - winR);
      const x1 = Math.min(w - 1, x + winR);
      const y0 = Math.max(0, y - winR);
      const y1 = Math.min(h - 1, y + winR);
      for (let ny = y0; ny <= y1; ny += 3) {
        for (let nx = x0; nx <= x1; nx += 3) {
          const ni = ny * w + nx;
          if (mask[ni] === 0) continue;
          sL += L[ni];
          sA += A[ni];
          sB += B[ni];
          cnt++;
        }
      }
      if (cnt > 2) {
        const dL = L[idx] - sL / cnt;
        const dA = A[idx] - sA / cnt;
        const dB = B[idx] - sB / cnt;
        // Boost hue/chroma contrast (e.g., green cat eyes inside warm brown fur) and dark focal features (pupils/nose)
        const mag = Math.sqrt(dL * dL + (dA * 1.45) ** 2 + (dB * 1.45) ** 2);
        localContrast[idx] = mag;
      }
    }
  }

  // Target foreground pane count (~60% of segmentCount goes into detailed subject!)
  const fgTargetK = Math.max(
    16,
    Math.round(config.segmentCount * (0.55 + 0.25 * subjectMask.fgRatio))
  );
  const step = Math.sqrt(fgPixelCount / fgTargetK);
  const rand = mulberry32(config.seed + 109);

  interface Center {
    l: number;
    a: number;
    b: number;
    x: number;
    y: number;
  }

  const centers: Center[] = [];

  // 3a. Feature-peak seeds (top ~30% of target panes pinned to eyes/nose/highlights!)
  const peakTarget = Math.max(4, Math.round(fgTargetK * 0.30));
  const peakCandidates: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < n; i++) {
    if (localContrast[i] > 12) {
      peakCandidates.push({ idx: i, score: localContrast[i] });
    }
  }
  peakCandidates.sort((a, b) => b.score - a.score);
  const minPeakDistSq = (step * 0.36) ** 2;

  for (const cand of peakCandidates) {
    if (centers.length >= peakTarget) break;
    const cx = cand.idx % w;
    const cy = (cand.idx - cx) / w;
    let tooClose = false;
    for (const c of centers) {
      if ((c.x - cx) ** 2 + (c.y - cy) ** 2 < minPeakDistSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      centers.push({
        l: effL[cand.idx],
        a: effA[cand.idx],
        b: effB[cand.idx],
        x: cx,
        y: cy,
      });
    }
  }

  // 3b. Balanced grid seeds filling the rest of the foreground silhouette smoothly
  const gridStep = Math.max(4, step * 1.02);
  const minGridDistSq = (step * 0.45) ** 2;
  for (let y = gridStep * 0.5; y < h; y += gridStep) {
    for (let x = gridStep * 0.5; x < w; x += gridStep) {
      const gx = Math.min(w - 1, Math.max(0, Math.round(x + (rand() - 0.5) * gridStep * 0.25)));
      const gy = Math.min(h - 1, Math.max(0, Math.round(y + (rand() - 0.5) * gridStep * 0.25)));
      const idx = gy * w + gx;
      if (mask[idx] === 0) continue;

      let tooClose = false;
      for (const c of centers) {
        if ((c.x - gx) ** 2 + (c.y - gy) ** 2 < minGridDistSq) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        centers.push({
          l: effL[idx],
          a: effA[idx],
          b: effB[idx],
          x: gx,
          y: gy,
        });
      }
    }
  }

  if (centers.length === 0) {
    // Fallback single center inside foreground
    for (let i = 0; i < n; i++) {
      if (mask[i] === 1) {
        centers.push({
          l: effL[i],
          a: effA[i],
          b: effB[i],
          x: i % w,
          y: (i / w) | 0,
        });
        break;
      }
    }
  }

  // 4. Masked SLIC strictly inside foreground pixels
  const labels = new Int32Array(n).fill(0);
  const dists = new Float32Array(n);
  // Lower compactness when edgeInfluence is high => tighter adherence to facial features & fur tones
  const compactness = 26 - config.edgeInfluence * 17; // 9..26
  const spatialWeight = (compactness / Math.max(3, step)) ** 2;
  const searchR = Math.ceil(step * 1.65);

  for (let iter = 0; iter < 6; iter++) {
    dists.fill(Infinity);
    for (let ci = 0; ci < centers.length; ci++) {
      const c = centers[ci];
      const x0 = Math.max(0, Math.floor(c.x - searchR));
      const x1 = Math.min(w - 1, Math.ceil(c.x + searchR));
      const y0 = Math.max(0, Math.floor(c.y - searchR));
      const y1 = Math.min(h - 1, Math.ceil(c.y + searchR));

      for (let y = y0; y <= y1; y++) {
        const dy = y - c.y;
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
          const idx = row + x;
          if (mask[idx] === 0) continue;
          const dx = x - c.x;
          const dl = effL[idx] - c.l;
          const da = effA[idx] - c.a;
          const db = effB[idx] - c.b;
          const d = dl * dl + da * da + db * db + (dx * dx + dy * dy) * spatialWeight;
          if (d < dists[idx]) {
            dists[idx] = d;
            labels[idx] = ci + 1;
          }
        }
      }
    }

    // Assign any unreached foreground pixels to closest center
    for (let i = 0; i < n; i++) {
      if (mask[i] === 1 && labels[i] === 0) {
        const px = i % w;
        const py = (i - px) / w;
        let bestCi = 0;
        let bestD = Infinity;
        for (let ci = 0; ci < centers.length; ci++) {
          const c = centers[ci];
          const d = (px - c.x) ** 2 + (py - c.y) ** 2;
          if (d < bestD) {
            bestD = d;
            bestCi = ci;
          }
        }
        labels[i] = bestCi + 1;
      }
    }

    // Update centers
    const sL = new Float64Array(centers.length);
    const sA = new Float64Array(centers.length);
    const sB = new Float64Array(centers.length);
    const sX = new Float64Array(centers.length);
    const sY = new Float64Array(centers.length);
    const cnt = new Int32Array(centers.length);

    for (let i = 0; i < n; i++) {
      const lbl = labels[i];
      if (lbl <= 0) continue;
      const ci = lbl - 1;
      sL[ci] += effL[i];
      sA[ci] += effA[i];
      sB[ci] += effB[i];
      sX[ci] += i % w;
      sY[ci] += (i / w) | 0;
      cnt[ci]++;
    }

    for (let ci = 0; ci < centers.length; ci++) {
      if (cnt[ci] > 0) {
        centers[ci].l = sL[ci] / cnt[ci];
        centers[ci].a = sA[ci] / cnt[ci];
        centers[ci].b = sB[ci] / cnt[ci];
        centers[ci].x = sX[ci] / cnt[ci];
        centers[ci].y = sY[ci] / cnt[ci];
      }
    }
  }

  // 5. Contrast-preserving connected component cleanup inside foreground
  const minPixels = Math.max(14, Math.round((fgPixelCount / fgTargetK) * 0.24));
  const cleaned = cleanupForegroundLabels(
    labels,
    mask,
    L,
    A,
    B,
    w,
    h,
    minPixels
  );

  // 6. Trace smooth curved polygons strictly for foreground labels (excluding background 0)
  const rawFgRings = labelGridToPolygons(
    cleaned.labels,
    w,
    h,
    aspect,
    Math.max(0.45, config.smoothness),
    0
  );

  // Build exact union silhouette of foreground panes so geometric background clips flush against it!
  const subjectSilhouette = unionSegmentRings(rawFgRings);

  const fgPolys: RolePolygon[] = rawFgRings.map((rings) => ({
    rings,
    role: 'foreground',
    salience: 0.65,
  }));

  return { fgPolys, subjectSilhouette };
}

/**
 * Generate crisp classic geometric stained-glass background patterns
 * (Sunburst Rays, Diamond Lattice, Geometric Shards, Cathedral Brick, Faceted Triangles, Honeycomb)
 */
function generateRawBackgroundPattern(
  aspect: number,
  bgStyle: BackgroundStyle,
  targetBgCount: number,
  fgCenter: Point2D,
  seed: number
): Ring2D[][] {
  const count = Math.max(12, targetBgCount);

  switch (bgStyle) {
    case 'sunburst': {
      // Classic Art Nouveau / Tiffany radial sunburst rays + concentric rings behind subject!
      const [cx, cy] = fgCenter;
      const maxR = Math.hypot(
        Math.max(cx, 1 - cx),
        Math.max(cy, aspect - cy)
      ) + 0.08;

      const numRays = Math.max(10, Math.min(28, Math.round(Math.sqrt(count) * 2.6)));
      const numRings = Math.max(2, Math.min(6, Math.round(count / numRays) + 1));
      const ringRadii: number[] = [0];
      for (let r = 1; r <= numRings; r++) {
        // Slightly denser inner halo, gracefully wider outer rays
        const t = r / numRings;
        ringRadii.push(maxR * Math.pow(t, 1.08));
      }

      const polys: Ring2D[][] = [];
      const angleOffset = (seed % 7) * 0.11;

      for (let ri = 0; ri < numRings; ri++) {
        const r0 = ringRadii[ri];
        const r1 = ringRadii[ri + 1];
        for (let ai = 0; ai < numRays; ai++) {
          const a0 = angleOffset + (ai / numRays) * Math.PI * 2;
          const a1 = angleOffset + ((ai + 1) / numRays) * Math.PI * 2;
          const arcSteps = 5;
          const ring: Ring2D = [];

          if (r0 < 1e-4) {
            ring.push([cx, cy]);
          } else {
            for (let s = 0; s <= arcSteps; s++) {
              const a = a0 + ((a1 - a0) * s) / arcSteps;
              ring.push([cx + Math.cos(a) * r0, cy + Math.sin(a) * r0]);
            }
          }
          for (let s = arcSteps; s >= 0; s--) {
            const a = a0 + ((a1 - a0) * s) / arcSteps;
            ring.push([cx + Math.cos(a) * r1, cy + Math.sin(a) * r1]);
          }
          if (Math.abs(signedRingArea(ring)) > 1e-6) {
            polys.push([ensureOrientation(ring, true)]);
          }
        }
      }
      return polys;
    }

    case 'diamond': {
      // Classic leaded cathedral diamond quarry glass (tilted lozenges)
      const areaPerDiamond = aspect / (count * 1.15);
      // Diamond with horizontal diagonal dx and vertical diagonal dy (classic 1 : 1.32 cathedral proportion)
      const dx = Math.sqrt((areaPerDiamond * 2) / 1.32);
      const dy = dx * 1.32;
      const cols = Math.ceil(1 / dx) + 2;
      const rows = Math.ceil(aspect / (dy * 0.5)) + 3;
      const polys: Ring2D[][] = [];

      for (let row = -1; row <= rows; row++) {
        const cy = row * (dy * 0.5);
        const xShift = (row & 1) === 0 ? 0 : dx * 0.5;
        for (let col = -1; col <= cols; col++) {
          const cx = col * dx + xShift;
          const ring: Ring2D = [
            [cx, cy - dy * 0.5],
            [cx + dx * 0.5, cy],
            [cx, cy + dy * 0.5],
            [cx - dx * 0.5, cy],
          ];
          polys.push([ensureOrientation(ring, true)]);
        }
      }
      return polys;
    }

    case 'brick': {
      // Classic staggered architectural / Victorian stained-glass running-bond rectangles
      const areaPerBrick = aspect / (count * 1.1);
      const brickH = Math.sqrt(areaPerBrick / 1.75);
      const brickW = brickH * 1.75;
      const rows = Math.ceil(aspect / brickH) + 1;
      const cols = Math.ceil(1 / brickW) + 2;
      const polys: Ring2D[][] = [];

      for (let row = 0; row < rows; row++) {
        const y0 = row * brickH;
        const y1 = y0 + brickH;
        const xShift = (row & 1) === 0 ? 0 : -brickW * 0.5;
        for (let col = 0; col < cols; col++) {
          const x0 = col * brickW + xShift;
          const x1 = x0 + brickW;
          polys.push([
            [
              [x0, y0],
              [x1, y0],
              [x1, y1],
              [x0, y1],
            ],
          ]);
        }
      }
      return polys;
    }

    case 'voronoi': {
      // Even, clean relaxed Voronoi geometric shards (pure cathedral geometry)
      const rand = mulberry32(seed + 41);
      let pts: Point2D[] = [];
      for (let i = 0; i < count; i++) {
        pts.push([rand(), rand() * aspect]);
      }
      // 5 Lloyd relaxation passes for balanced, harmonious leaded-glass polygons
      for (let pass = 0; pass < 5; pass++) {
        const del = Delaunay.from(pts);
        const vor = del.voronoi([0, 0, 1, aspect]);
        pts = pts.map((p, i) => {
          const cell = vor.cellPolygon(i);
          if (!cell || cell.length < 4) return p;
          let cx = 0,
            cy = 0,
            a2 = 0;
          for (let k = 0; k < cell.length - 1; k++) {
            const [x1, y1] = cell[k];
            const [x2, y2] = cell[k + 1];
            const cross = x1 * y2 - x2 * y1;
            a2 += cross;
            cx += (x1 + x2) * cross;
            cy += (y1 + y2) * cross;
          }
          if (Math.abs(a2) < 1e-10) return p;
          return [
            Math.max(0.005, Math.min(0.995, cx / (3 * a2))),
            Math.max(0.005 * aspect, Math.min(0.995 * aspect, cy / (3 * a2))),
          ];
        });
      }
      const vor = Delaunay.from(pts).voronoi([0, 0, 1, aspect]);
      const polys: Ring2D[][] = [];
      for (let i = 0; i < pts.length; i++) {
        const cell = vor.cellPolygon(i);
        if (!cell || cell.length < 4) continue;
        const ring: Ring2D = cell.slice(0, -1).map(([x, y]) => [x, y]);
        if (Math.abs(signedRingArea(ring)) > 1e-6) {
          polys.push([ensureOrientation(ring, true)]);
        }
      }
      return polys;
    }

    case 'delaunay': {
      // Clean equilateral-inspired geometric triangle lattice with slight artisan jitter
      const rand = mulberry32(seed + 59);
      const areaPerTri = aspect / (count * 1.15);
      const side = Math.sqrt((4 * areaPerTri) / Math.sqrt(3));
      const rowH = (side * Math.sqrt(3)) / 2;
      const cols = Math.ceil(1 / side) + 2;
      const rows = Math.ceil(aspect / rowH) + 2;

      const grid: Point2D[][] = [];
      for (let r = -1; r <= rows; r++) {
        const rowPts: Point2D[] = [];
        const xOff = (r & 1) === 0 ? 0 : side * 0.5;
        for (let c = -1; c <= cols; c++) {
          const jx = (rand() - 0.5) * side * 0.16;
          const jy = (rand() - 0.5) * rowH * 0.16;
          rowPts.push([c * side + xOff + jx, r * rowH + jy]);
        }
        grid.push(rowPts);
      }

      const polys: Ring2D[][] = [];
      for (let r = 0; r < grid.length - 1; r++) {
        const odd = ((r - 1) & 1) !== 0;
        for (let c = 0; c < grid[r].length - 1; c++) {
          const a = grid[r][c];
          const b = grid[r][c + 1];
          const d = grid[r + 1][c];
          const e = grid[r + 1][c + 1];
          if (odd) {
            polys.push([ensureOrientation([a, b, e], true)]);
            polys.push([ensureOrientation([a, e, d], true)]);
          } else {
            polys.push([ensureOrientation([a, b, d], true)]);
            polys.push([ensureOrientation([b, e, d], true)]);
          }
        }
      }
      return polys;
    }

    case 'hex': {
      const areaPerHex = aspect / (count * 1.05);
      const R = Math.sqrt(areaPerHex / 2.598076);
      const hexW = Math.sqrt(3) * R;
      const rowStep = 1.5 * R;
      const cols = Math.ceil(1 / hexW) + 2;
      const rows = Math.ceil(aspect / rowStep) + 2;
      const polys: Ring2D[][] = [];
      for (let row = -1; row <= rows; row++) {
        const cy = row * rowStep;
        const xOff = (row & 1) === 0 ? 0 : hexW * 0.5;
        for (let col = -1; col <= cols; col++) {
          const cx = col * hexW + xOff;
          const ring: Ring2D = [];
          for (let i = 0; i < 6; i++) {
            const a = (i * Math.PI) / 3 - Math.PI / 2;
            ring.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]);
          }
          polys.push([ensureOrientation(ring, true)]);
        }
      }
      return polys;
    }
  }
}

/**
 * Main Hybrid Classic Stained Glass generator:
 * Combines curved, photo-faithful foreground panes with a crisp geometric background
 * clipped cleanly around the subject's continuous silhouette!
 */
export function generateHybridPolygons(
  photo: AnalyzedPhoto,
  subjectMask: SubjectMaskResult,
  frameRing: Ring2D,
  config: SegmentationConfig,
  palette: ResinColor[]
): RolePolygon[] {
  const { fgPolys, subjectSilhouette } = generateCurvedForeground(
    photo,
    subjectMask,
    config,
    palette
  );

  // Target background cell density balanced nicely relative to total segment count
  const bgAreaFrac = Math.max(0.2, 1 - subjectMask.fgRatio);
  const fullGridCount = Math.max(
    18,
    Math.round((config.segmentCount * 0.52) / bgAreaFrac)
  );

  const rawBgCells = generateRawBackgroundPattern(
    photo.aspect,
    config.backgroundStyle,
    fullGridCount,
    subjectMask.fgCenter,
    config.seed
  );

  // Flatten subject silhouette outer rings for Clipper subtraction
  const subjectClipRings: Ring2D[] = [];
  for (const poly of subjectSilhouette) {
    for (const r of poly) {
      subjectClipRings.push(r);
    }
  }

  const orientedFrame = ensureOrientation(frameRing, true);
  const frameArea = polygonArea([orientedFrame]);
  const bgPolys: RolePolygon[] = [];

  for (const cell of rawBgCells) {
    // 1. Clip geometric cell inside outer frame
    const inFrame = booleanGroups(
      cell.map((r, i) => ensureOrientation(r, i === 0)),
      [orientedFrame],
      ClipperLib.ClipType.ctIntersection
    );
    if (inFrame.length === 0) continue;

    // 2. Subtract foreground subject silhouette so geometric background wraps cleanly around the subject!
    for (const grp of inFrame) {
      const pieceRings = [grp.outer, ...grp.holes];
      const cutGroups =
        subjectClipRings.length > 0
          ? booleanGroups(
              pieceRings,
              subjectClipRings,
              ClipperLib.ClipType.ctDifference
            )
          : [grp];

      for (const cg of cutGroups) {
        const rings = [cg.outer, ...cg.holes];
        if (polygonArea(rings) > frameArea * 0.0003) {
          bgPolys.push({
            rings,
            role: 'background',
            salience: 0.2,
          });
        }
      }
    }
  }

  // Also clip foreground panes cleanly against the outer frame
  const clippedFg: RolePolygon[] = [];
  for (const fp of fgPolys) {
    const inFrame = booleanGroups(
      fp.rings.map((r, i) => ensureOrientation(r, i === 0)),
      [orientedFrame],
      ClipperLib.ClipType.ctIntersection
    );
    for (const grp of inFrame) {
      const rings = [grp.outer, ...grp.holes];
      if (polygonArea(rings) > frameArea * 0.00025) {
        clippedFg.push({
          rings,
          role: 'foreground',
          salience: fp.salience,
        });
      }
    }
  }

  return [...clippedFg, ...bgPolys];
}
