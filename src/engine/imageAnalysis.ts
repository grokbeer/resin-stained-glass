import type {
  AnalyzedPhoto,
  Point2D,
  RGB,
  Ring2D,
  SamplePhoto,
} from '../types/studio';
import { ringBounds, pointInPolygon } from './geometry';

export const SAMPLE_PHOTOS: SamplePhoto[] = [
  {
    id: 'kingfisher',
    name: 'Kingfisher on Blossom',
    subtitle: 'Turquoise plumage & warm golden bokeh',
    url: './samples/kingfisher.jpg',
    recommendedStyle: 'hybrid',
    recommendedBgStyle: 'sunburst',
    recommendedFrame: 'arch',
  },
  {
    id: 'alpine-lake',
    name: 'Alpine Sunset Lake',
    subtitle: 'Glacial teal water & golden mountain peaks',
    url: './samples/alpine-lake.jpg',
    recommendedStyle: 'organic',
    recommendedBgStyle: 'voronoi',
    recommendedFrame: 'rect',
  },
  {
    id: 'poppy',
    name: 'Crimson Poppies',
    subtitle: 'Vibrant petals against cobalt sky',
    url: './samples/poppy.jpg',
    recommendedStyle: 'hybrid',
    recommendedBgStyle: 'diamond',
    recommendedFrame: 'circle',
  },
];

const MAX_WORK_DIM = 280;

export function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode uploaded image file'));
    };
    img.src = url;
  });
}

/** Downscale photo into a fast working buffer and compute normalized Sobel edge map */
export function analyzePhoto(
  img: HTMLImageElement,
  name: string
): AnalyzedPhoto {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const aspect = height / width;

  const scale = Math.min(1, MAX_WORK_DIM / Math.max(width, height));
  const workWidth = Math.max(48, Math.round(width * scale));
  const workHeight = Math.max(48, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = workWidth;
  canvas.height = workHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, workWidth, workHeight);
  const pixels = ctx.getImageData(0, 0, workWidth, workHeight).data;

  // Compute grayscale + light 3x3 blur -> Sobel edge magnitude
  const lum = new Float32Array(workWidth * workHeight);
  for (let i = 0; i < workWidth * workHeight; i++) {
    const p = i * 4;
    lum[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
  }

  const edges = new Float32Array(workWidth * workHeight);
  let maxEdge = 1e-6;
  for (let y = 1; y < workHeight - 1; y++) {
    for (let x = 1; x < workWidth - 1; x++) {
      const idx = y * workWidth + x;
      const gx =
        -lum[idx - workWidth - 1] +
        lum[idx - workWidth + 1] -
        2 * lum[idx - 1] +
        2 * lum[idx + 1] -
        lum[idx + workWidth - 1] +
        lum[idx + workWidth + 1];
      const gy =
        -lum[idx - workWidth - 1] -
        2 * lum[idx - workWidth] -
        lum[idx - workWidth + 1] +
        lum[idx + workWidth - 1] +
        2 * lum[idx + workWidth] +
        lum[idx + workWidth + 1];
      const mag = Math.hypot(gx, gy);
      edges[idx] = mag;
      if (mag > maxEdge) maxEdge = mag;
    }
  }

  for (let i = 0; i < edges.length; i++) {
    edges[i] = Math.min(1, (edges[i] / maxEdge) * 1.4);
  }

  return {
    name,
    width,
    height,
    aspect,
    workWidth,
    workHeight,
    pixels,
    edges,
    imageElement: img,
  };
}

/** Seeded deterministic PRNG (Mulberry32) so seed changes are reproducible */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Sample N seed points in normalized [0..1, 0..aspect] space weighted by Sobel edges
 * with Poisson-like minimum distance separation so no two seeds collapse on top of each other.
 */
export function sampleEdgeWeightedPoints(
  photo: AnalyzedPhoto,
  count: number,
  edgeInfluence: number,
  seed: number,
  includeBorderPoints = false
): Point2D[] {
  const rand = mulberry32(seed);
  const { workWidth: w, workHeight: h, aspect, edges } = photo;
  const points: Point2D[] = [];

  if (includeBorderPoints) {
    const borderN = Math.max(4, Math.round(Math.sqrt(count) * 0.9));
    for (let i = 0; i <= borderN; i++) {
      const t = i / borderN;
      points.push([t, 0]);
      points.push([t, aspect]);
    }
    const sideN = Math.max(3, Math.round(borderN * aspect));
    for (let i = 1; i < sideN; i++) {
      const t = (i / sideN) * aspect;
      points.push([0, t]);
      points.push([1, t]);
    }
  }

  // Build cumulative density array over working grid
  const totalPixels = w * h;
  const cdf = new Float64Array(totalPixels);
  let accum = 0;
  const baseWeight = 1 - edgeInfluence * 0.82;
  const edgeBoost = edgeInfluence * 6.5;
  for (let i = 0; i < totalPixels; i++) {
    const e = edges[i];
    const weight = baseWeight + edgeBoost * e * e;
    accum += weight;
    cdf[i] = accum;
  }

  const targetTotal = points.length + count;
  const minDist = Math.sqrt(aspect / Math.max(count, 1)) * 0.42;
  const minDistSq = minDist * minDist;

  let attempts = 0;
  const maxAttempts = count * 28;
  while (points.length < targetTotal && attempts < maxAttempts) {
    attempts++;
    const r = rand() * accum;
    // Binary search CDF
    let lo = 0;
    let hi = totalPixels - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const px = (lo % w + rand()) / w;
    const py = (Math.floor(lo / w) + rand()) / h * aspect;

    // Minimum distance rejection (relaxed gradually if crowded)
    const relax = attempts > count * 14 ? 0.5 : 1.0;
    const threshSq = minDistSq * relax * relax;
    let tooClose = false;
    for (let i = 0; i < points.length; i++) {
      const dx = points[i][0] - px;
      const dy = points[i][1] - py;
      if (dx * dx + dy * dy < threshSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      points.push([px, py]);
    }
  }

  return points;
}

/** Sample average RGB color of a polygon directly from the analyzed photo */
export function samplePolygonRgb(
  rings: Ring2D[],
  photo: AnalyzedPhoto
): RGB {
  if (rings.length === 0 || rings[0].length < 3) {
    return { r: 160, g: 160, b: 160 };
  }
  const { workWidth: w, workHeight: h, aspect, pixels } = photo;
  const bounds = ringBounds(rings[0]);

  const x0 = Math.max(0, Math.floor(bounds.minX * w));
  const x1 = Math.min(w - 1, Math.ceil(bounds.maxX * w));
  const y0 = Math.max(0, Math.floor((bounds.minY / aspect) * h));
  const y1 = Math.min(h - 1, Math.ceil((bounds.maxY / aspect) * h));

  // Adaptive stride so big polygons stay blazing fast
  const span = Math.max(x1 - x0 + 1, y1 - y0 + 1);
  const step = span > 64 ? 3 : span > 28 ? 2 : 1;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let py = y0; py <= y1; py += step) {
    const ny = ((py + 0.5) / h) * aspect;
    for (let px = x0; px <= x1; px += step) {
      const nx = (px + 0.5) / w;
      if (pointInPolygon([nx, ny], rings)) {
        const idx = (py * w + px) * 4;
        sumR += pixels[idx];
        sumG += pixels[idx + 1];
        sumB += pixels[idx + 2];
        count++;
      }
    }
  }

  if (count === 0) {
    // Fallback to bounding-box center pixel
    const cx = Math.max(0, Math.min(w - 1, Math.round(((bounds.minX + bounds.maxX) * 0.5) * w)));
    const cy = Math.max(0, Math.min(h - 1, Math.round((((bounds.minY + bounds.maxY) * 0.5) / aspect) * h)));
    const idx = (cy * w + cx) * 4;
    return { r: pixels[idx], g: pixels[idx + 1], b: pixels[idx + 2] };
  }

  return {
    r: Math.round(sumR / count),
    g: Math.round(sumG / count),
    b: Math.round(sumB / count),
  };
}
