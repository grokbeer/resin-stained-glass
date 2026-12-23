import type {
  AnalyzedPhoto,
  MaskStroke,
  Point2D,
  SubjectMaskResult,
} from '../types/studio';
import { rgbToLab } from './color';

interface SuperpixelNode {
  id: number;
  l: number;
  a: number;
  b: number;
  cx: number; // 0..1
  cy: number; // 0..1
  area: number;
  sharpness: number; // normalized high-frequency focus energy [0..1]
  touchesSideBorder: boolean;
  touchesTopCorner: boolean;
  touchesBottomEdge: boolean;
  neighbors: Map<number, number>; // neighborId -> shared pixel boundary length
  hardSeed: -1 | 0 | 1; // -1 = user BG, 1 = user FG, 0 = none
}

/** Exact Dinic Max-Flow / Min-Cut solver for superpixel GrabCut (~400 nodes -> <2ms) */
class DinicGraph {
  private n: number;
  private head: Int32Array;
  private to: number[] = [];
  private cap: number[] = [];
  private next: number[] = [];
  private level: Int32Array;
  private ptr: Int32Array;

  constructor(n: number) {
    this.n = n;
    this.head = new Int32Array(n).fill(-1);
    this.level = new Int32Array(n);
    this.ptr = new Int32Array(n);
  }

  addEdge(u: number, v: number, c: number, revCap = 0): void {
    const idx = this.to.length;
    this.to.push(v);
    this.cap.push(c);
    this.next.push(this.head[u]);
    this.head[u] = idx;

    this.to.push(u);
    this.cap.push(revCap);
    this.next.push(this.head[v]);
    this.head[v] = idx + 1;
  }

  private bfs(s: number, t: number): boolean {
    this.level.fill(-1);
    const q = new Int32Array(this.n);
    let qh = 0;
    let qt = 0;
    this.level[s] = 0;
    q[qt++] = s;

    while (qh < qt) {
      const u = q[qh++];
      for (let e = this.head[u]; e !== -1; e = this.next[e]) {
        if (this.cap[e] > 1e-6) {
          const v = this.to[e];
          if (this.level[v] === -1) {
            this.level[v] = this.level[u] + 1;
            if (v === t) return true;
            q[qt++] = v;
          }
        }
      }
    }
    return this.level[t] !== -1;
  }

  private dfs(u: number, t: number, pushed: number): number {
    if (pushed <= 1e-6 || u === t) return pushed;
    for (let e = this.ptr[u]; e !== -1; e = this.next[e]) {
      this.ptr[u] = e;
      const v = this.to[e];
      if (this.level[v] === this.level[u] + 1 && this.cap[e] > 1e-6) {
        const tr = this.dfs(v, t, Math.min(pushed, this.cap[e]));
        if (tr > 1e-6) {
          this.cap[e] -= tr;
          this.cap[e ^ 1] += tr;
          return tr;
        }
      }
    }
    return 0;
  }

  /** Compute S-side cut reachability after max-flow */
  minCutSourceSide(s: number, t: number): Uint8Array {
    while (this.bfs(s, t)) {
      this.ptr.set(this.head);
      while (this.dfs(s, t, 1e9) > 1e-6) {
        // augment
      }
    }
    const reachable = new Uint8Array(this.n);
    const q = new Int32Array(this.n);
    let qh = 0;
    let qt = 0;
    reachable[s] = 1;
    q[qt++] = s;
    while (qh < qt) {
      const u = q[qh++];
      for (let e = this.head[u]; e !== -1; e = this.next[e]) {
        const v = this.to[e];
        if (!reachable[v] && this.cap[e] > 1e-6) {
          reachable[v] = 1;
          q[qt++] = v;
        }
      }
    }
    return reachable;
  }
}

/** Cluster Lab colors into K prototypes via fast weighted K-means */
function clusterLabColors(
  nodes: SuperpixelNode[],
  k: number
): Array<[number, number, number]> {
  if (nodes.length === 0) return [[50, 0, 0]];
  const actualK = Math.min(k, nodes.length);
  const centers: Array<[number, number, number]> = [];
  // Deterministic farthest-point seeding
  centers.push([nodes[0].l, nodes[0].a, nodes[0].b]);
  while (centers.length < actualK) {
    let bestNode = nodes[0];
    let bestDist = -1;
    for (const nd of nodes) {
      let minD = Infinity;
      for (const c of centers) {
        const d =
          (nd.l - c[0]) ** 2 + (nd.a - c[1]) ** 2 + (nd.b - c[2]) ** 2;
        if (d < minD) minD = d;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestNode = nd;
      }
    }
    centers.push([bestNode.l, bestNode.a, bestNode.b]);
  }

  for (let iter = 0; iter < 6; iter++) {
    const sL = new Float64Array(actualK);
    const sA = new Float64Array(actualK);
    const sB = new Float64Array(actualK);
    const sW = new Float64Array(actualK);
    for (const nd of nodes) {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < actualK; i++) {
        const c = centers[i];
        const d =
          (nd.l - c[0]) ** 2 + (nd.a - c[1]) ** 2 + (nd.b - c[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      sL[best] += nd.l * nd.area;
      sA[best] += nd.a * nd.area;
      sB[best] += nd.b * nd.area;
      sW[best] += nd.area;
    }
    for (let i = 0; i < actualK; i++) {
      if (sW[i] > 0) {
        centers[i] = [sL[i] / sW[i], sA[i] / sW[i], sB[i] / sW[i]];
      }
    }
  }
  return centers;
}

function minLabClusterDist(
  nd: SuperpixelNode,
  centers: Array<[number, number, number]>
): number {
  let minD = Infinity;
  for (const c of centers) {
    // Slightly de-emphasize luminance vs hue/chroma so shadows on fur/petals stay grouped with the subject
    const dl = (nd.l - c[0]) * 0.72;
    const da = nd.a - c[1];
    const db = nd.b - c[2];
    const d = Math.sqrt(dl * dl + da * da + db * db);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Fast, accurate client-side Foreground Subject Detector using:
 * 1. Fine edge-respecting SLIC superpixels (~380 regions)
 * 2. Focus / Sharpness (Laplacian texture) + Border Background Color Model + Portrait Center Prior
 * 3. Iterative Exact Min-Cut GrabCut (Dinic max-flow) with contrast-sensitive edge weights
 * 4. Optional instant user refinement strokes (+ Keep Subject / - Background)
 * 5. Connected-component cleanup & interior pinhole filling (keeps eyes/highlights inside subject!)
 */
export function computeSubjectMask(
  photo: AnalyzedPhoto,
  subjectBias = 0.5,
  userStrokes: MaskStroke[] = []
): SubjectMaskResult {
  const { workWidth: w, workHeight: h, aspect, pixels, edges } = photo;
  const n = w * h;

  // 1. Precompute Lab and high-frequency Laplacian sharpness (focused subject vs blurry bokeh background)
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  const sharp = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const lab = rgbToLab({ r: pixels[p], g: pixels[p + 1], b: pixels[p + 2] });
    L[i] = lab.l;
    A[i] = lab.a;
    B[i] = lab.b;
  }

  let maxSharp = 1e-6;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const lap = Math.abs(
        4 * L[idx] - L[idx - 1] - L[idx + 1] - L[idx - w] - L[idx + w]
      );
      sharp[idx] = lap;
      if (lap > maxSharp) maxSharp = lap;
    }
  }
  // Normalize sharpness with gentle compression so texture (fur, feathers, petals) stands out cleanly
  const sharpScale = 1 / Math.max(4, maxSharp * 0.35);
  for (let i = 0; i < n; i++) {
    sharp[i] = Math.min(1, sharp[i] * sharpScale);
  }

  // 2. Build ~380 fine SLIC superpixels so boundaries hug ears, fur silhouettes, petals cleanly
  const targetK = 380;
  const step = Math.sqrt(n / targetK);
  const spCenters: Array<{ l: number; a: number; b: number; x: number; y: number }> =
    [];
  for (let y = step * 0.5; y < h; y += step) {
    for (let x = step * 0.5; x < w; x += step) {
      const gx = Math.min(w - 2, Math.max(1, Math.round(x)));
      const gy = Math.min(h - 2, Math.max(1, Math.round(y)));
      let bx = gx;
      let by = gy;
      let minE = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const e = edges[(gy + dy) * w + (gx + dx)];
          if (e < minE) {
            minE = e;
            bx = gx + dx;
            by = gy + dy;
          }
        }
      }
      const idx = by * w + bx;
      spCenters.push({ l: L[idx], a: A[idx], b: B[idx], x: bx, y: by });
    }
  }

  const spLabels = new Int32Array(n).fill(0);
  const spDists = new Float32Array(n);
  const spatialWeight = (16 / step) * (16 / step);
  const searchR = Math.ceil(step * 1.45);

  for (let iter = 0; iter < 5; iter++) {
    spDists.fill(Infinity);
    for (let ci = 0; ci < spCenters.length; ci++) {
      const c = spCenters[ci];
      const x0 = Math.max(0, Math.floor(c.x - searchR));
      const x1 = Math.min(w - 1, Math.ceil(c.x + searchR));
      const y0 = Math.max(0, Math.floor(c.y - searchR));
      const y1 = Math.min(h - 1, Math.ceil(c.y + searchR));
      for (let y = y0; y <= y1; y++) {
        const dy = y - c.y;
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
          const idx = row + x;
          const dx = x - c.x;
          const dl = L[idx] - c.l;
          const da = A[idx] - c.a;
          const db = B[idx] - c.b;
          const d = dl * dl + da * da + db * db + (dx * dx + dy * dy) * spatialWeight;
          if (d < spDists[idx]) {
            spDists[idx] = d;
            spLabels[idx] = ci;
          }
        }
      }
    }
    const sL = new Float64Array(spCenters.length);
    const sA = new Float64Array(spCenters.length);
    const sB = new Float64Array(spCenters.length);
    const sX = new Float64Array(spCenters.length);
    const sY = new Float64Array(spCenters.length);
    const cnt = new Int32Array(spCenters.length);
    for (let i = 0; i < n; i++) {
      const ci = spLabels[i];
      sL[ci] += L[i];
      sA[ci] += A[i];
      sB[ci] += B[i];
      sX[ci] += i % w;
      sY[ci] += (i / w) | 0;
      cnt[ci]++;
    }
    for (let ci = 0; ci < spCenters.length; ci++) {
      if (cnt[ci] > 0) {
        spCenters[ci].l = sL[ci] / cnt[ci];
        spCenters[ci].a = sA[ci] / cnt[ci];
        spCenters[ci].b = sB[ci] / cnt[ci];
        spCenters[ci].x = sX[ci] / cnt[ci];
        spCenters[ci].y = sY[ci] / cnt[ci];
      }
    }
  }

  // 3. Build Superpixel Graph nodes & adjacency
  const numSp = spCenters.length;
  const nodes: SuperpixelNode[] = Array.from({ length: numSp }, (_, id) => ({
    id,
    l: 0,
    a: 0,
    b: 0,
    cx: 0,
    cy: 0,
    area: 0,
    sharpness: 0,
    touchesSideBorder: false,
    touchesTopCorner: false,
    touchesBottomEdge: false,
    neighbors: new Map<number, number>(),
    hardSeed: 0,
  }));

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const id = spLabels[idx];
      const nd = nodes[id];
      nd.l += L[idx];
      nd.a += A[idx];
      nd.b += B[idx];
      nd.cx += x;
      nd.cy += y;
      nd.sharpness += sharp[idx];
      nd.area++;

      if (x <= 1 || x >= w - 2) nd.touchesSideBorder = true;
      if (y <= 1) nd.touchesTopCorner = true;
      if (y >= h - 2) nd.touchesBottomEdge = true;

      if (x + 1 < w) {
        const rId = spLabels[idx + 1];
        if (rId !== id) {
          nd.neighbors.set(rId, (nd.neighbors.get(rId) ?? 0) + 1);
          nodes[rId].neighbors.set(id, (nodes[rId].neighbors.get(id) ?? 0) + 1);
        }
      }
      if (y + 1 < h) {
        const bId = spLabels[idx + w];
        if (bId !== id) {
          nd.neighbors.set(bId, (nd.neighbors.get(bId) ?? 0) + 1);
          nodes[bId].neighbors.set(id, (nodes[bId].neighbors.get(id) ?? 0) + 1);
        }
      }
    }
  }

  for (const nd of nodes) {
    if (nd.area > 0) {
      nd.l /= nd.area;
      nd.a /= nd.area;
      nd.b /= nd.area;
      nd.cx = nd.cx / nd.area / w;
      nd.cy = nd.cy / nd.area / h;
      nd.sharpness /= nd.area;
    }
  }

  // Apply user refinement strokes (+ Keep Subject / - Background) to superpixels
  if (userStrokes.length > 0) {
    for (const stroke of userStrokes) {
      const rNorm = Math.max(0.015, stroke.radiusNorm);
      for (const [sx, sy] of stroke.points) {
        const px0 = Math.max(0, Math.floor((sx - rNorm) * w));
        const px1 = Math.min(w - 1, Math.ceil((sx + rNorm) * w));
        const py0 = Math.max(0, Math.floor(((sy - rNorm) / aspect) * h));
        const py1 = Math.min(h - 1, Math.ceil(((sy + rNorm) / aspect) * h));
        for (let py = py0; py <= py1; py++) {
          const ny = ((py + 0.5) / h) * aspect;
          for (let px = px0; px <= px1; px++) {
            const nx = (px + 0.5) / w;
            if ((nx - sx) ** 2 + (ny - sy) ** 2 <= rNorm * rNorm) {
              nodes[spLabels[py * w + px]].hardSeed =
                stroke.kind === 'fg' ? 1 : -1;
            }
          }
        }
      }
    }
  }

  // 4. Initial Background & Foreground color models
  const activeNodes = nodes.filter((nd) => nd.area > 0);
  const cornerBgNodes = activeNodes.filter(
    (nd) =>
      nd.hardSeed === -1 ||
      (nd.hardSeed !== 1 &&
        (nd.touchesSideBorder ||
          (nd.touchesTopCorner && (nd.cx < 0.24 || nd.cx > 0.76))))
  );

  let bgCenters = clusterLabColors(
    cornerBgNodes.length >= 4 ? cornerBgNodes : activeNodes.slice(0, 12),
    6
  );

  // Initial saliency score combining colour contrast from borders + focus sharpness + center prior
  const scored = activeNodes.map((nd) => {
    const bgDist = Math.min(1, minLabClusterDist(nd, bgCenters) / 45);
    const dx = (nd.cx - 0.5) / 0.34;
    const dy = (nd.cy - 0.52) / 0.42;
    const centerPrior = Math.exp(-0.5 * (dx * dx + dy * dy));
    const isOuterSide = nd.touchesSideBorder;
    const isOuterTopCorner =
      nd.touchesTopCorner && (nd.cx < 0.24 || nd.cx > 0.76);
    // Top-center touching background foliage matches corner bg colours closely (bgDist low),
    // whereas an ear tip touching the top edge differs from corner foliage!
    const isTopCenterFoliage =
      nd.touchesTopCorner && !isOuterTopCorner && bgDist < 0.38;
    const borderPenalty = isOuterSide || isOuterTopCorner ? 0.78 : isTopCenterFoliage ? 0.62 : 0;
    const bottomBlurPenalty =
      nd.touchesBottomEdge && nd.sharpness < 0.28 ? 0.44 : 0;
    const score =
      0.42 * bgDist +
      0.50 * nd.sharpness +
      0.44 * centerPrior -
      borderPenalty -
      bottomBlurPenalty;
    return { nd, score, centerPrior };
  });

  scored.sort((a, b) => b.score - a.score);
  const fgSeedCount = Math.max(12, Math.round(activeNodes.length * 0.26));
  const initialFgNodes = [
    ...activeNodes.filter((nd) => nd.hardSeed === 1),
    ...scored
      .slice(0, fgSeedCount)
      .map((s) => s.nd)
      .filter((nd) => nd.hardSeed !== -1),
  ];
  let fgCenters = clusterLabColors(initialFgNodes, 6);

  // Compute average squared Lab difference across adjacent superpixels for GrabCut beta
  let sumEdgeDiffSq = 0;
  let edgePairs = 0;
  for (const nd of activeNodes) {
    for (const nid of nd.neighbors.keys()) {
      if (nid <= nd.id) continue;
      const other = nodes[nid];
      const dSq =
        (nd.l - other.l) ** 2 +
        (nd.a - other.a) ** 2 +
        (nd.b - other.b) ** 2;
      sumEdgeDiffSq += dSq;
      edgePairs++;
    }
  }
  const avgDiffSq = Math.max(40, sumEdgeDiffSq / Math.max(1, edgePairs));
  const beta = 1 / (2 * avgDiffSq);

  // Bias shifts GrabCut decision boundary: 0.5 = balanced, >0.5 expands foreground, <0.5 tightens
  const biasShift = (subjectBias - 0.5) * 32;
  let spIsFg = new Uint8Array(numSp);

  // Keep top-corner colour clusters separately so foliage touching the top edge (e.g., between ears)
  // is matched directly against upper background foliage rather than diluted by lower deck/floor colours
  const topCornerNodes = activeNodes.filter(
    (nd) => nd.hardSeed !== 1 && nd.cy < 0.28 && (nd.cx < 0.28 || nd.cx > 0.72)
  );
  const topCornerCenters =
    topCornerNodes.length >= 3 ? clusterLabColors(topCornerNodes, 4) : bgCenters;

  // 5. Iterative Exact Min-Cut GrabCut (3 iterations)
  const S = numSp;
  const T = numSp + 1;
  const INF = 1e6;

  for (let iter = 0; iter < 3; iter++) {
    const graph = new DinicGraph(numSp + 2);

    for (const nd of activeNodes) {
      if (nd.hardSeed === 1) {
        graph.addEdge(S, nd.id, INF);
        continue;
      }
      if (nd.hardSeed === -1) {
        graph.addEdge(nd.id, T, INF);
        continue;
      }

      const dFg = minLabClusterDist(nd, fgCenters);
      const dBg = minLabClusterDist(nd, bgCenters);
      const dTopCorner = minLabClusterDist(nd, topCornerCenters);

      const dx = (nd.cx - 0.5) / 0.35;
      const dy = (nd.cy - 0.52) / 0.44;
      const centerPrior = Math.exp(-0.5 * (dx * dx + dy * dy));

      // Combine color likelihood + sharpness (focus) + spatial center prior
      let fgAdvantage =
        (dBg - dFg) +
        (nd.sharpness - 0.23) * 26 +
        (centerPrior - 0.40) * 22 +
        biasShift;

      if (nd.touchesSideBorder) {
        fgAdvantage -= 45;
      }
      if (nd.touchesTopCorner) {
        if (nd.cx < 0.24 || nd.cx > 0.76) {
          fgAdvantage -= 42;
        } else if (dTopCorner < 22 && dTopCorner < dFg + 8) {
          fgAdvantage -= 52;
        }
      } else if (nd.cy < 0.24 && dTopCorner < 15 && dTopCorner < dFg - 2) {
        // Upper background foliage tucked between ears/head matching top-corner leaves
        fgAdvantage -= 32;
      }
      if (nd.touchesBottomEdge && nd.sharpness < 0.24) {
        fgAdvantage -= 26;
      }

      const weight = Math.sqrt(nd.area);
      if (fgAdvantage >= 0) {
        graph.addEdge(S, nd.id, fgAdvantage * weight * 0.55);
      } else {
        graph.addEdge(nd.id, T, -fgAdvantage * weight * 0.55);
      }
    }

    // Contrast-sensitive pairwise boundary smoothness edges
    for (const nd of activeNodes) {
      for (const [nid, sharedLen] of nd.neighbors.entries()) {
        if (nid <= nd.id) continue;
        const other = nodes[nid];
        const dSq =
          (nd.l - other.l) ** 2 +
          (nd.a - other.a) ** 2 +
          (nd.b - other.b) ** 2;
        const smoothCap = sharedLen * (3.2 + 24 * Math.exp(-beta * dSq));
        graph.addEdge(nd.id, nid, smoothCap, smoothCap);
      }
    }

    const cut = graph.minCutSourceSide(S, T);
    spIsFg = new Uint8Array(numSp);
    const nextFg: SuperpixelNode[] = [];
    const nextBg: SuperpixelNode[] = [];

    for (const nd of activeNodes) {
      if (cut[nd.id]) {
        spIsFg[nd.id] = 1;
        nextFg.push(nd);
      } else {
        nextBg.push(nd);
      }
    }

    if (nextFg.length >= 4 && nextBg.length >= 4) {
      fgCenters = clusterLabColors(nextFg, 6);
      bgCenters = clusterLabColors(nextBg, 6);
    } else {
      break;
    }
  }

  // 6. Project superpixel mask to pixels, keep primary foreground component(s), and fill interior holes
  let mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    mask[i] = spIsFg[spLabels[i]];
  }

  const compId = new Int32Array(n).fill(-1);
  const compAreas: number[] = [];
  const compHasUserFg: boolean[] = [];
  const queue = new Int32Array(n);
  let numComps = 0;

  for (let i = 0; i < n; i++) {
    if (mask[i] === 0 || compId[i] !== -1) continue;
    const cid = numComps++;
    let qh = 0;
    let qt = 0;
    queue[qt++] = i;
    compId[i] = cid;
    let hasSeed = false;

    while (qh < qt) {
      const idx = queue[qh++];
      if (nodes[spLabels[idx]].hardSeed === 1) hasSeed = true;
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0 && mask[idx - 1] === 1 && compId[idx - 1] === -1) {
        compId[idx - 1] = cid;
        queue[qt++] = idx - 1;
      }
      if (x + 1 < w && mask[idx + 1] === 1 && compId[idx + 1] === -1) {
        compId[idx + 1] = cid;
        queue[qt++] = idx + 1;
      }
      if (y > 0 && mask[idx - w] === 1 && compId[idx - w] === -1) {
        compId[idx - w] = cid;
        queue[qt++] = idx - w;
      }
      if (y + 1 < h && mask[idx + w] === 1 && compId[idx + w] === -1) {
        compId[idx + w] = cid;
        queue[qt++] = idx + w;
      }
    }
    compAreas.push(qt);
    compHasUserFg.push(hasSeed);
  }

  if (numComps > 0) {
    const maxArea = Math.max(...compAreas);
    for (let i = 0; i < n; i++) {
      if (mask[i] === 1) {
        const cid = compId[i];
        if (!compHasUserFg[cid] && compAreas[cid] < maxArea * 0.25) {
          mask[i] = 0;
        }
      }
    }
  }

  // Fill interior background holes completely enclosed by foreground (unless user marked them BG)
  const bgVisited = new Uint8Array(n);
  let qh = 0;
  let qt = 0;
  const enqueueBg = (idx: number) => {
    if (mask[idx] === 0 && !bgVisited[idx]) {
      bgVisited[idx] = 1;
      queue[qt++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    enqueueBg(x);
    enqueueBg((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    enqueueBg(y * w);
    enqueueBg(y * w + (w - 1));
  }
  for (let i = 0; i < n; i++) {
    if (nodes[spLabels[i]].hardSeed === -1) enqueueBg(i);
  }

  while (qh < qt) {
    const idx = queue[qh++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) enqueueBg(idx - 1);
    if (x + 1 < w) enqueueBg(idx + 1);
    if (y > 0) enqueueBg(idx - w);
    if (y + 1 < h) enqueueBg(idx + w);
  }

  for (let i = 0; i < n; i++) {
    if (mask[i] === 0 && !bgVisited[i]) {
      mask[i] = 1;
    }
  }

  // Multi-pass morphological contour smoothing (5x5 circular majority filter x2)
  // Melts noisy pixel/fur bumps into a sweeping stained-glass silhouette while preserving pointed ears!
  for (let pass = 0; pass < 2; pass++) {
    const smoothed = new Uint8Array(mask);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        let sum = 0;
        let weightSum = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const d2 = dx * dx + dy * dy;
            if (d2 > 5) continue; // circular radius ~2.2
            const wt = d2 === 0 ? 3 : d2 <= 2 ? 2 : 1;
            sum += mask[(y + dy) * w + (x + dx)] * wt;
            weightSum += wt;
          }
        }
        smoothed[y * w + x] = sum * 2 >= weightSum ? 1 : 0;
      }
    }
    mask = smoothed;
  }

  // Compute foreground ratio & visual center
  let fgCount = 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i] === 1) {
      fgCount++;
      sumX += i % w;
      sumY += (i / w) | 0;
    }
  }

  if (fgCount < n * 0.04) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = w * 0.34;
    const ry = h * 0.36;
    fgCount = 0;
    sumX = 0;
    sumY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inside = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
        const idx = y * w + x;
        mask[idx] = inside ? 1 : 0;
        if (inside) {
          fgCount++;
          sumX += x;
          sumY += y;
        }
      }
    }
  }

  const fgCenter: Point2D =
    fgCount > 0
      ? [sumX / fgCount / w, (sumY / fgCount / h) * aspect]
      : [0.5, aspect * 0.5];

  return {
    width: w,
    height: h,
    mask,
    fgRatio: fgCount / n,
    fgCenter,
  };
}
