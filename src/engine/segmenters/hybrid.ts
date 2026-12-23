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
 * Fast Edge-Preserving Kuwahara Painterly Filter in CIELAB space.
 * Unlike Gaussian/mild blur, Kuwahara chooses the lowest-variance quadrant around each pixel,
 * melting fine fur/feather grain into flat, bold, stained-glass colour planes while keeping
 * razor-sharp anatomical boundaries around eyes, nose, inner ears, chin, and stripes!
 */
function kuwaharaPainterlyLab(
  photo: AnalyzedPhoto,
  radius: number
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

  const r = Math.max(1, radius);
  const quads: Array<[number, number, number, number]> = [
    [-r, 0, -r, 0],
    [0, r, -r, 0],
    [-r, 0, 0, r],
    [0, r, 0, r],
  ];

  // Single crisp Kuwahara pass melts fur texture into painterly planes without swallowing narrow irises/eyes
  for (let pass = 0; pass < 1; pass++) {
    const nextL = new Float32Array(n);
    const nextA = new Float32Array(n);
    const nextB = new Float32Array(n);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let bestVar = Infinity;
        let bestL = curL[y * w + x];
        let bestA = curA[y * w + x];
        let bestB = curB[y * w + x];

        for (let q = 0; q < 4; q++) {
          const [dx0, dx1, dy0, dy1] = quads[q];
          let sL = 0,
            sA = 0,
            sB = 0,
            sL2 = 0,
            sA2 = 0,
            sB2 = 0,
            cnt = 0;

          const yStart = Math.max(0, y + dy0);
          const yEnd = Math.min(h - 1, y + dy1);
          const xStart = Math.max(0, x + dx0);
          const xEnd = Math.min(w - 1, x + dx1);

          for (let ny = yStart; ny <= yEnd; ny++) {
            const row = ny * w;
            for (let nx = xStart; nx <= xEnd; nx++) {
              const idx = row + nx;
              const lv = curL[idx];
              const av = curA[idx];
              const bv = curB[idx];
              sL += lv;
              sA += av;
              sB += bv;
              sL2 += lv * lv;
              sA2 += av * av;
              sB2 += bv * bv;
              cnt++;
            }
          }

          if (cnt > 0) {
            const mL = sL / cnt;
            const mA = sA / cnt;
            const mB = sB / cnt;
            const v =
              sL2 / cnt -
              mL * mL +
              (sA2 / cnt - mA * mA) * 1.4 +
              (sB2 / cnt - mB * mB) * 1.4;
            if (v < bestVar) {
              bestVar = v;
              bestL = mL;
              bestA = mA;
              bestB = mB;
            }
          }
        }

        const outIdx = y * w + x;
        nextL[outIdx] = bestL;
        nextA[outIdx] = bestA;
        nextB[outIdx] = bestB;
      }
    }

    curL = nextL;
    curA = nextA;
    curB = nextB;
  }

  return { L: curL, A: curA, B: curB };
}

/**
 * Connected-component cleanup inside foreground mask that eliminates tiny slivers
 * while protecting high-contrast focal features (eyes, dark nose, inner ears, highlights).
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
  const comp = new Int32Array(n).fill(0);
  const compSizes: number[] = [0];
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

    // Protect distinct focal features (eyes, dark nose, bright highlight) down to a tiny floor
    const effectiveMinPx =
      bestDe > 15 ? Math.max(10, Math.round(minPixels * 0.25)) : minPixels;
    if (sz >= effectiveMinPx) {
      if (bestDe > 15) highContrastProtected.add(root);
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

  // Morphological 3x3 majority smoothing pass strictly on internal foreground boundaries
  // Removes jagged 1-pixel teeth between internal panes before tracing sweeping Tiffany curves!
  const relabeled = new Int32Array(n);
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
    relabeled[i] = finalMap[r];
  }

  const cleanInternal = new Int32Array(relabeled);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (relabeled[idx] === 0) continue;
      // Don't erode protected tiny focal features (eyes/pupils)
      if ((salienceByLabel.get(relabeled[idx]) ?? 0) > 0.8) continue;
      const counts = new Map<number, number>();
      let bestL = relabeled[idx];
      let bestC = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const l = relabeled[(y + dy) * w + (x + dx)];
          if (l === 0) continue;
          const c = (counts.get(l) ?? 0) + 1;
          counts.set(l, c);
          if (c > bestC) {
            bestC = c;
            bestL = l;
          }
        }
      }
      if (bestC >= 5) cleanInternal[idx] = bestL;
    }
  }

  return { labels: cleanInternal, salienceByLabel };
}

/**
 * Generate flowing, bold, curved stained-glass panes STRICTLY INSIDE the foreground subject:
 * 1. Kuwahara painterly filtering (flat colour zones + razor-sharp eyes, nose, chin, inner ears)
 * 2. Focal-feature peak seeding so eyes, pupils, nose, and highlights get dedicated panes
 * 3. High-compactness flowing SLIC (eliminates wiggly camouflage amoeba shapes!)
 * 4. Generous Douglas-Peucker + 2-pass Chaikin smoothing for classic sweeping Tiffany arcs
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

  // 1. Edge-preserving Kuwahara painterly filter melts noisy fur into clean stained-glass planes
  const kuwaharaR = config.smoothness >= 0.4 ? 2 : 1;
  const { L, A, B } = kuwaharaPainterlyLab(photo, kuwaharaR);

  // 2. Compute vibrant boosted Lab strictly inside foreground for sharper colour-zone clustering
  const vibrancy = config.colorVibrancy ?? 0.55;
  const chromaGain = 1 + vibrancy * 0.65;

  // Compute foreground L* 5th-95th percentiles for gentle contrast normalization
  const fgLs: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mask[i] === 1) fgLs.push(L[i]);
  }
  if (fgLs.length < 24) {
    return { fgPolys: [], subjectSilhouette: [] };
  }
  fgLs.sort((a, b) => a - b);
  const pLow = fgLs[Math.floor(fgLs.length * 0.04)];
  const pHigh = fgLs[Math.floor(fgLs.length * 0.96)];
  const lSpan = Math.max(25, pHigh - pLow);

  const effL = new Float32Array(n);
  const effA = new Float32Array(n);
  const effB = new Float32Array(n);
  const enabledPalette = palette.filter((c) => c.enabled);
  const palBlend = enabledPalette.length >= 3 ? 0.28 : 0.12;

  for (let i = 0; i < n; i++) {
    if (mask[i] === 0) continue;
    // Gentle tone expansion + chroma boost so green eyes, blush ears, and dark noses stand out cleanly
    const normL = ((L[i] - pLow) / lSpan) * 76 + 12;
    const adjL = L[i] * (1 - vibrancy * 0.55) + Math.max(4, Math.min(96, normL)) * (vibrancy * 0.55);
    const adjA = A[i] * chromaGain;
    const adjB = B[i] * chromaGain;

    const closest = findClosestColor(
      { l: adjL, a: adjA, b: adjB },
      enabledPalette.length > 0 ? enabledPalette : palette
    );
    effL[i] = adjL * (1 - palBlend) + closest.lab.l * palBlend;
    effA[i] = adjA * (1 - palBlend) + closest.lab.a * palBlend;
    effB[i] = adjB * (1 - palBlend) + closest.lab.b * palBlend;
  }

  const fgPixelCount = fgLs.length;

  // 3. Local focal-feature salience inside foreground (detects green eyes, dark nose, cream chin, blush ears)
  const localContrast = new Float32Array(n);
  const winR = Math.max(6, Math.round(Math.min(w, h) * 0.055));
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
          sL += effL[ni];
          sA += effA[ni];
          sB += effB[ni];
          cnt++;
        }
      }
      if (cnt > 2) {
        const dL = effL[idx] - sL / cnt;
        const dA = effA[idx] - sA / cnt;
        const dB = effB[idx] - sB / cnt;
        // Strongly reward distinctive hues (green eyes, pink ear) and deep darks (nose/pupil)
        const darkBonus = effL[idx] < 24 ? 10 : 0;
        const mag =
          Math.sqrt(dL * dL + (dA * 1.65) ** 2 + (dB * 1.65) ** 2) + darkBonus;
        localContrast[idx] = mag;
      }
    }
  }

  // Target foreground pane count (~52-65% of segmentCount for balanced, bold Tiffany pieces)
  const fgTargetK = Math.max(
    14,
    Math.round(config.segmentCount * (0.48 + 0.24 * subjectMask.fgRatio))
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

  // 3a. Feature-peak seeds (top ~30% pinned to eyes, nose, inner ears, highlights)
  const peakTarget = Math.max(4, Math.round(fgTargetK * 0.30));
  const peakCandidates: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < n; i++) {
    if (localContrast[i] > 14) {
      peakCandidates.push({ idx: i, score: localContrast[i] });
    }
  }
  peakCandidates.sort((a, b) => b.score - a.score);
  const minPeakDistSq = (step * 0.38) ** 2;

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

  // 3b. Balanced grid seeds filling the remaining subject area with flowing proportions
  const gridStep = Math.max(5, step * 1.04);
  const minGridDistSq = (step * 0.48) ** 2;
  for (let y = gridStep * 0.5; y < h; y += gridStep) {
    for (let x = gridStep * 0.5; x < w; x += gridStep) {
      const gx = Math.min(w - 1, Math.max(0, Math.round(x + (rand() - 0.5) * gridStep * 0.2)));
      const gy = Math.min(h - 1, Math.max(0, Math.round(y + (rand() - 0.5) * gridStep * 0.2)));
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

  // 4. High-compactness Masked SLIC on the Kuwahara painterly planes
  // Higher compactness (22..38) guarantees clean, flowing Tiffany panes instead of squiggly amoebas!
  const labels = new Int32Array(n).fill(0);
  const dists = new Float32Array(n);
  const compactness = 38 - config.edgeInfluence * 16; // 22..38
  const spatialWeight = (compactness / Math.max(4, step)) ** 2;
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

  // 5. Contrast-preserving cleanup + internal boundary smoothing
  const minPixels = Math.max(16, Math.round((fgPixelCount / fgTargetK) * 0.28));
  const cleaned = cleanupForegroundLabels(
    labels,
    mask,
    effL,
    effA,
    effB,
    w,
    h,
    minPixels
  );

  // 6. Trace bold, sweeping curved polygons strictly for foreground labels
  const rawFgRings = labelGridToPolygons(
    cleaned.labels,
    w,
    h,
    aspect,
    Math.min(1, Math.max(0.55, config.smoothness + 0.15)),
    0
  );

  const subjectSilhouette = unionSegmentRings(rawFgRings);

  const fgPolys: RolePolygon[] = rawFgRings.map((rings) => ({
    rings,
    role: 'foreground',
    salience: 0.65,
  }));

  return { fgPolys, subjectSilhouette };
}

/**
 * Generate crisp classic geometric stained-glass background patterns:
 * - sunburst: Classic cathedral circular halo ring + sweeping radial rays!
 * - diamond: Bold classic cathedral diamond quarry glass!
 * - brick, voronoi, delaunay, hex
 */
function generateRawBackgroundPattern(
  aspect: number,
  bgStyle: BackgroundStyle,
  targetBgCount: number,
  fgCenter: Point2D,
  fgRatio: number,
  seed: number
): Ring2D[][] {
  const count = Math.max(12, targetBgCount);

  switch (bgStyle) {
    case 'sunburst': {
      // Iconic Art Nouveau / Tiffany cathedral halo band + sweeping outer radial rays!
      const [cx, cy] = fgCenter;
      const maxR =
        Math.hypot(Math.max(cx, 1 - cx), Math.max(cy, aspect - cy)) + 0.1;

      // Estimate subject radius so the circular halo ring frames the subject gracefully!
      const approxSubjectR = Math.sqrt((fgRatio * aspect) / Math.PI);
      const innerHaloR = Math.max(0.24, Math.min(maxR * 0.56, approxSubjectR * 1.06));
      const outerHaloR = Math.min(maxR * 0.72, innerHaloR + 0.085);

      const numRays = Math.max(
        10,
        Math.min(20, Math.round(Math.sqrt(count) * 2.15))
      );
      const ringRadii = [0, innerHaloR, outerHaloR, maxR];

      const polys: Ring2D[][] = [];
      const angleOffset = (seed % 7) * 0.08;

      for (let ri = 0; ri < ringRadii.length - 1; ri++) {
        const r0 = ringRadii[ri];
        const r1 = ringRadii[ri + 1];
        for (let ai = 0; ai < numRays; ai++) {
          const a0 = angleOffset + (ai / numRays) * Math.PI * 2;
          const a1 = angleOffset + ((ai + 1) / numRays) * Math.PI * 2;
          const arcSteps = 7;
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
      // Bold, classic cathedral quarry glass diamonds (~3-5 diamonds tall)
      const areaPerDiamond = aspect / (count * 0.92);
      const dx = Math.sqrt((areaPerDiamond * 2) / 1.28);
      const dy = dx * 1.28;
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
      const areaPerBrick = aspect / (count * 1.0);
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
      const rand = mulberry32(seed + 41);
      let pts: Point2D[] = [];
      for (let i = 0; i < count; i++) {
        pts.push([rand(), rand() * aspect]);
      }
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
      const rand = mulberry32(seed + 59);
      const areaPerTri = aspect / (count * 1.1);
      const side = Math.sqrt((4 * areaPerTri) / Math.sqrt(3));
      const rowH = (side * Math.sqrt(3)) / 2;
      const cols = Math.ceil(1 / side) + 2;
      const rows = Math.ceil(aspect / rowH) + 2;

      const grid: Point2D[][] = [];
      for (let r = -1; r <= rows; r++) {
        const rowPts: Point2D[] = [];
        const xOff = (r & 1) === 0 ? 0 : side * 0.5;
        for (let c = -1; c <= cols; c++) {
          const jx = (rand() - 0.5) * side * 0.14;
          const jy = (rand() - 0.5) * rowH * 0.14;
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
      const areaPerHex = aspect / (count * 1.0);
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

  const bgAreaFrac = Math.max(0.22, 1 - subjectMask.fgRatio);
  const fullGridCount = Math.max(
    18,
    Math.round((config.segmentCount * 0.48) / bgAreaFrac)
  );

  const rawBgCells = generateRawBackgroundPattern(
    photo.aspect,
    config.backgroundStyle,
    fullGridCount,
    subjectMask.fgCenter,
    subjectMask.fgRatio,
    config.seed
  );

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
    const inFrame = booleanGroups(
      cell.map((r, i) => ensureOrientation(r, i === 0)),
      [orientedFrame],
      ClipperLib.ClipType.ctIntersection
    );
    if (inFrame.length === 0) continue;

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
