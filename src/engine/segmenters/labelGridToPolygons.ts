import ClipperLib from 'clipper-lib';
import type { Point2D, Ring2D } from '../../types/studio';
import {
  clipperToRing,
  ensureOrientation,
  ringToClipper,
  signedRingArea,
} from '../geometry';

/**
 * Clean up a 2D pixel label grid by:
 * 1. Relabeling every 4-connected component with a unique sequential ID
 * 2. Absorbing small components (< minPixels) into their longest-border neighbor
 */
export function enforceConnectedComponents(
  labels: Int32Array,
  w: number,
  h: number,
  minPixels: number
): { labels: Int32Array; count: number } {
  const n = w * h;
  const comp = new Int32Array(n).fill(-1);
  const compSizes: number[] = [];
  const queue = new Int32Array(n);
  let nextId = 0;

  for (let i = 0; i < n; i++) {
    if (comp[i] !== -1) continue;
    const orig = labels[i];
    const id = nextId++;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    comp[i] = id;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0 && comp[idx - 1] === -1 && labels[idx - 1] === orig) {
        comp[idx - 1] = id;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < w && comp[idx + 1] === -1 && labels[idx + 1] === orig) {
        comp[idx + 1] = id;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && comp[idx - w] === -1 && labels[idx - w] === orig) {
        comp[idx - w] = id;
        queue[tail++] = idx - w;
      }
      if (y + 1 < h && comp[idx + w] === -1 && labels[idx + w] === orig) {
        comp[idx + w] = id;
        queue[tail++] = idx + w;
      }
    }
    compSizes.push(tail);
  }

  // Merge components smaller than minPixels into their most frequent bordering component
  if (minPixels > 1 && nextId > 1) {
    // Union-find style remap for small regions
    const remap = new Int32Array(nextId);
    for (let i = 0; i < nextId; i++) remap[i] = i;
    const findRoot = (a: number): number => {
      while (remap[a] !== a) {
        remap[a] = remap[remap[a]];
        a = remap[a];
      }
      return a;
    };

    // Sort small components smallest first
    const smallIds: number[] = [];
    for (let i = 0; i < nextId; i++) {
      if (compSizes[i] < minPixels) smallIds.push(i);
    }
    smallIds.sort((a, b) => compSizes[a] - compSizes[b]);

    // Build pixel list per small component for fast lookup
    const smallSet = new Set(smallIds);
    const pixelsByComp = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const c = comp[i];
      if (smallSet.has(c)) {
        let arr = pixelsByComp.get(c);
        if (!arr) {
          arr = [];
          pixelsByComp.set(c, arr);
        }
        arr.push(i);
      }
    }

    for (const sid of smallIds) {
      const rootSid = findRoot(sid);
      if (compSizes[rootSid] >= minPixels) continue;
      const pts = pixelsByComp.get(sid);
      if (!pts || pts.length === 0) continue;

      const borderCounts = new Map<number, number>();
      for (const idx of pts) {
        const x = idx % w;
        const y = (idx - x) / w;
        const neighs = [
          x > 0 ? idx - 1 : -1,
          x + 1 < w ? idx + 1 : -1,
          y > 0 ? idx - w : -1,
          y + 1 < h ? idx + w : -1,
        ];
        for (const ni of neighs) {
          if (ni < 0) continue;
          const nc = findRoot(comp[ni]);
          if (nc !== rootSid) {
            borderCounts.set(nc, (borderCounts.get(nc) ?? 0) + 1);
          }
        }
      }

      let bestNeighbor = -1;
      let bestCount = -1;
      for (const [nc, cnt] of borderCounts.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestNeighbor = nc;
        }
      }

      if (bestNeighbor !== -1) {
        remap[rootSid] = bestNeighbor;
        compSizes[bestNeighbor] += compSizes[rootSid];
      }
    }

    // Re-index consecutively
    const finalMap = new Int32Array(nextId).fill(-1);
    let finalCount = 0;
    for (let i = 0; i < n; i++) {
      const r = findRoot(comp[i]);
      if (finalMap[r] === -1) finalMap[r] = finalCount++;
      comp[i] = finalMap[r];
    }
    return { labels: comp, count: finalCount };
  }

  return { labels: comp, count: nextId };
}

/** Douglas-Peucker polyline simplification keeping exact endpoints */
function simplifyPolyline(pts: Point2D[], tolerance: number): Point2D[] {
  if (pts.length <= 2 || tolerance <= 0) return pts;
  const tolSq = tolerance * tolerance;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const [x1, y1] = pts[start];
    const [x2, y2] = pts[end];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const [px, py] = pts[i];
      let dSq: number;
      if (lenSq < 1e-12) {
        dSq = (px - x1) * (px - x1) + (py - y1) * (py - y1);
      } else {
        const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
        const projX = x1 + t * dx;
        const projY = y1 + t * dy;
        dSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      }
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

/** Chaikin corner-cutting smoothing keeping endpoints fixed (or closed loop smooth) */
function chaikinSmooth(
  pts: Point2D[],
  iterations: number,
  closed: boolean
): Point2D[] {
  if (iterations <= 0 || pts.length < 3) return pts;
  let current = pts;

  for (let it = 0; it < iterations; it++) {
    const next: Point2D[] = [];
    if (closed) {
      const n = current.length;
      for (let i = 0; i < n; i++) {
        const p0 = current[i];
        const p1 = current[(i + 1) % n];
        next.push([p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25]);
        next.push([p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75]);
      }
    } else {
      next.push(current[0]);
      for (let i = 0; i < current.length - 1; i++) {
        const p0 = current[i];
        const p1 = current[i + 1];
        if (i > 0) {
          next.push([p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25]);
        }
        if (i < current.length - 2) {
          next.push([p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75]);
        }
      }
      next.push(current[current.length - 1]);
    }
    current = next;
  }
  return current;
}

interface DirectedEdge {
  u: number; // vertex index vy * (w+1) + vx
  v: number;
  leftLabel: number;
  rightLabel: number;
  used: boolean;
}

/**
 * Convert a 2D pixel label grid into smooth, crack-free vector polygons (outer + holes)
 * in normalized photo coordinates [0..1, 0..aspect].
 * Shared boundaries between adjacent regions are smoothed once as canonical chains
 * with pinned junction vertices, guaranteeing zero gaps or overlaps!
 */
export function labelGridToPolygons(
  labels: Int32Array,
  w: number,
  h: number,
  aspect: number,
  smoothness: number,
  excludeLabel = -999
): Ring2D[][] {
  const vw = w + 1;
  const vKey = (vx: number, vy: number) => vy * vw + vx;
  const getLabel = (px: number, py: number) =>
    px < 0 || py < 0 || px >= w || py >= h ? -1 : labels[py * w + px];

  // 1. Identify junction vertices (corners or vertices touching >= 3 distinct labels including -1)
  const isJunction = new Uint8Array((w + 1) * (h + 1));
  for (let vy = 0; vy <= h; vy++) {
    for (let vx = 0; vx <= w; vx++) {
      const a = getLabel(vx - 1, vy - 1);
      const b = getLabel(vx, vy - 1);
      const c = getLabel(vx - 1, vy);
      const d = getLabel(vx, vy);
      // Count distinct labels among the 4 touching pixels
      const set = new Set([a, b, c, d]);
      if (set.size >= 3) {
        isJunction[vKey(vx, vy)] = 1;
      } else if (
        (vx === 0 || vx === w) &&
        (vy === 0 || vy === h)
      ) {
        isJunction[vKey(vx, vy)] = 1;
      } else if (set.size === 2 && a === d && b === c) {
        // Checkerboard saddle vertex -> treat as junction so chains don't cross
        isJunction[vKey(vx, vy)] = 1;
      }
    }
  }

  // 2. Collect all directed crack edges (oriented so leftLabel is on the left in screen/Y-down coords)
  // In Y-down coordinates:
  //   Moving RIGHT (vx -> vx+1) at vy: pixel ABOVE (vy-1) is on the LEFT, pixel BELOW (vy) is on the RIGHT.
  //   Moving LEFT  (vx+1 -> vx) at vy: pixel BELOW (vy) is on the LEFT, pixel ABOVE (vy-1) is on the RIGHT.
  //   Moving DOWN  (vy -> vy+1) at vx: pixel RIGHT (vx) is on the LEFT, pixel LEFT (vx-1) is on the RIGHT.
  //   Moving UP    (vy+1 -> vy) at vx: pixel LEFT (vx-1) is on the LEFT, pixel RIGHT (vx) is on the RIGHT.
  // Wait: in Y-down, a CCW loop around a single pixel (0,0) goes:
  //   (0,0)->(0,1) [DOWN: pixel(0,0) is to the left]
  //   (0,1)->(1,1) [RIGHT: pixel(0,0) above is to the left]
  //   (1,1)->(1,0) [UP: pixel(0,0) left is to the left]
  //   (1,0)->(0,0) [LEFT: pixel(0,0) below is to the left]
  // Signed area of (0,0)->(0,1)->(1,1)->(1,0) in (x,y): 0 + (0-1) + (0-1) + 0 = -2 (CW in Cartesian, CCW in Y-down!).
  // We'll normalize final ring orientations cleanly with ensureOrientation anyway.
  const edgesByLabel = new Map<number, DirectedEdge[]>();
  const addEdge = (
    u: number,
    v: number,
    leftLabel: number,
    rightLabel: number
  ) => {
    if (leftLabel < 0 || leftLabel === excludeLabel) return;
    let list = edgesByLabel.get(leftLabel);
    if (!list) {
      list = [];
      edgesByLabel.set(leftLabel, list);
    }
    list.push({ u, v, leftLabel, rightLabel, used: false });
  };

  // Horizontal grid edges at y = 0..h, x = 0..w-1
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x < w; x++) {
      const above = getLabel(x, y - 1);
      const below = getLabel(x, y);
      if (above === below) continue;
      const u = vKey(x, y);
      const v = vKey(x + 1, y);
      if (above >= 0) addEdge(u, v, above, below);
      if (below >= 0) addEdge(v, u, below, above);
    }
  }

  // Vertical grid edges at x = 0..w, y = 0..h-1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x <= w; x++) {
      const leftPx = getLabel(x - 1, y);
      const rightPx = getLabel(x, y);
      if (leftPx === rightPx) continue;
      const u = vKey(x, y);
      const v = vKey(x, y + 1);
      if (rightPx >= 0) addEdge(u, v, rightPx, leftPx);
      if (leftPx >= 0) addEdge(v, u, leftPx, rightPx);
    }
  }

  // Cache smoothed canonical boundary chains between (labelA, labelB) so both sides get identical vertices!
  const smoothedChainCache = new Map<string, Point2D[]>();
  const dpTolerance = 0.75 + smoothness * 2.35; // long graceful Tiffany arcs instead of bumpy pixel wiggles
  const chaikinIters = smoothness >= 0.35 ? 2 : smoothness > 0.12 ? 1 : 0;

  const toNormPoint = (vk: number): Point2D => {
    const vx = vk % vw;
    const vy = (vk - vx) / vw;
    return [vx / w, (vy / h) * aspect];
  };

  const getSmoothedChain = (
    vertexKeys: number[],
    l1: number,
    l2: number,
    closed: boolean
  ): Point2D[] => {
    const lo = Math.min(l1, l2);
    const hi = Math.max(l1, l2);
    const forward = l1 < l2;
    const startV = vertexKeys[0];
    const endV = vertexKeys[vertexKeys.length - 1];
    const midV = vertexKeys[vertexKeys.length >> 1];
    const key = closed
      ? `loop:${lo}:${hi}:${Math.min(...vertexKeys)}:${vertexKeys.length}`
      : forward
      ? `ch:${lo}:${hi}:${startV}:${endV}:${midV}:${vertexKeys.length}`
      : `ch:${lo}:${hi}:${endV}:${startV}:${midV}:${vertexKeys.length}`;

    let cached = smoothedChainCache.get(key);
    if (!cached) {
      const canonicalKeys = forward ? vertexKeys : [...vertexKeys].reverse();
      const rawPx: Point2D[] = canonicalKeys.map((vk) => {
        const vx = vk % vw;
        const vy = (vk - vx) / vw;
        return [vx, vy];
      });

      // Keep outer image boundary straight (don't round image edges inward!)
      const isImageBorder = lo === -1;
      let processed: Point2D[];
      if (isImageBorder) {
        processed = simplifyPolyline(rawPx, 0.35);
      } else if (closed) {
        const simp = simplifyPolyline(rawPx, dpTolerance);
        const loopOpen = simp.slice(0, -1);
        const sm =
          loopOpen.length >= 3
            ? chaikinSmooth(loopOpen, chaikinIters, true)
            : loopOpen;
        processed = sm;
      } else {
        const simp = simplifyPolyline(rawPx, dpTolerance);
        processed = chaikinSmooth(simp, chaikinIters, false);
      }

      cached = processed.map(([px, py]) => [px / w, (py / h) * aspect]);
      smoothedChainCache.set(key, cached);
    }

    return forward ? cached : [...cached].reverse();
  };

  // 3. Reconstruct closed loops per label by tracing directed edges
  const polygons: Ring2D[][] = [];

  for (const [label, edges] of edgesByLabel.entries()) {
    // Index outgoing edges by start vertex
    const outgoing = new Map<number, DirectedEdge[]>();
    for (const e of edges) {
      let arr = outgoing.get(e.u);
      if (!arr) {
        arr = [];
        outgoing.set(e.u, arr);
      }
      arr.push(e);
    }

    const rawLoops: Ring2D[] = [];

    for (const startEdge of edges) {
      if (startEdge.used) continue;

      // Walk full cycle for this component boundary
      const loopEdges: DirectedEdge[] = [];
      let curr: DirectedEdge | undefined = startEdge;

      while (curr && !curr.used) {
        curr.used = true;
        loopEdges.push(curr);
        const candidates = outgoing.get(curr.v);
        if (!candidates) break;

        let nextEdge: DirectedEdge | undefined;
        if (candidates.length === 1) {
          nextEdge = candidates[0].used ? undefined : candidates[0];
        } else {
          // At a saddle vertex (2 outgoing edges for same label), pick the sharpest right turn
          // to avoid figure-8 self-intersections
          const prevUx = curr.u % vw;
          const prevUy = (curr.u - prevUx) / vw;
          const vx = curr.v % vw;
          const vy = (curr.v - vx) / vw;
          const inDx = vx - prevUx;
          const inDy = vy - prevUy;

          let bestScore = -Infinity;
          for (const cand of candidates) {
            if (cand.used) continue;
            const nx = cand.v % vw;
            const ny = (cand.v - nx) / vw;
            const outDx = nx - vx;
            const outDy = ny - vy;
            // Turn preference
            const cross = inDx * outDy - inDy * outDx;
            const dot = inDx * outDx + inDy * outDy;
            const score = cross < 0 ? 3 : dot > 0 ? 2 : 1;
            if (score > bestScore) {
              bestScore = score;
              nextEdge = cand;
            }
          }
        }
        curr = nextEdge;
      }

      if (loopEdges.length < 4) continue;

      // Split loop into chains between junction vertices (or neighbor changes)
      const junctionIndices: number[] = [];
      for (let i = 0; i < loopEdges.length; i++) {
        const e = loopEdges[i];
        const prev = loopEdges[(i - 1 + loopEdges.length) % loopEdges.length];
        if (isJunction[e.u] || e.rightLabel !== prev.rightLabel) {
          junctionIndices.push(i);
        }
      }

      const ringPts: Point2D[] = [];
      if (junctionIndices.length === 0) {
        // Pure closed island loop touching only one neighbor!
        const vKeys = loopEdges.map((e) => e.u);
        vKeys.push(loopEdges[0].u);
        const smoothed = getSmoothedChain(
          vKeys,
          label,
          loopEdges[0].rightLabel,
          true
        );
        ringPts.push(...smoothed);
      } else {
        for (let ji = 0; ji < junctionIndices.length; ji++) {
          const startIdx = junctionIndices[ji];
          const endIdx = junctionIndices[(ji + 1) % junctionIndices.length];
          const vKeys: number[] = [];
          let idx = startIdx;
          const neighborLabel = loopEdges[startIdx].rightLabel;
          while (true) {
            vKeys.push(loopEdges[idx].u);
            const nextIdx = (idx + 1) % loopEdges.length;
            if (nextIdx === endIdx) {
              vKeys.push(loopEdges[idx].v);
              break;
            }
            idx = nextIdx;
          }
          const smoothed = getSmoothedChain(vKeys, label, neighborLabel, false);
          // Append all points except the last vertex (it's the first vertex of the next chain)
          for (let k = 0; k < smoothed.length - 1; k++) {
            ringPts.push(smoothed[k]);
          }
        }
      }

      if (ringPts.length >= 3) {
        // Clean degenerate spikes with Clipper
        const cleaned = ClipperLib.Clipper.CleanPolygon(
          ringToClipper(ringPts),
          2.0
        );
        if (cleaned.length >= 3) {
          const finalRing = clipperToRing(cleaned);
          if (Math.abs(signedRingArea(finalRing)) > 1e-6) {
            rawLoops.push(finalRing);
          }
        }
      }
    }

    if (rawLoops.length === 0) continue;

    // Largest area loop is the outer ring; any smaller loops are interior holes
    rawLoops.sort(
      (a, b) => Math.abs(signedRingArea(b)) - Math.abs(signedRingArea(a))
    );
    const outer = ensureOrientation(rawLoops[0], true);
    const holes = rawLoops.slice(1).map((r) => ensureOrientation(r, false));
    polygons.push([outer, ...holes]);
  }

  // Silence unused helper warning
  void toNormPoint;

  return polygons;
}
