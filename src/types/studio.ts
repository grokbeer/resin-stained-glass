export type Point2D = [number, number];
export type Ring2D = Point2D[]; // Closed polygon ring (outer CCW or hole CW in normalized/mm coords)

export type SegmentStyle =
  | 'organic'
  | 'voronoi'
  | 'delaunay'
  | 'contour'
  | 'artdeco'
  | 'hex';

export type FrameShape =
  | 'rect'
  | 'square'
  | 'circle'
  | 'arch'
  | 'oval'
  | 'hexagon';

export type HangingLoopMode = 'none' | 'single' | 'dual';

export type ToolMode = 'select' | 'paint' | 'merge' | 'split' | 'eyedropper';

export type ViewMode = 'glass' | 'guide' | '3d';

export type LeftTab = 'shape' | 'colors' | 'print';

export type ResinFinish = 'transparent' | 'translucent' | 'opaque';

export interface RGB {
  r: number; // 0-255
  g: number; // 0-255
  b: number; // 0-255
}

export interface Lab {
  l: number;
  a: number;
  b: number;
}

export interface ResinColor {
  id: string;
  name: string;
  hex: string;
  rgb: RGB;
  lab: Lab;
  finish: ResinFinish;
  enabled: boolean; // Whether user has this resin dye available
  isCustom?: boolean;
}

export interface PalettePreset {
  id: string;
  name: string;
  description: string;
  colors: Array<{
    name: string;
    hex: string;
    finish: ResinFinish;
  }>;
}

export interface Segment {
  id: number;
  /** Outer ring followed by any interior hole rings, in normalized photo space [0..widthNorm, 0..heightNorm] where widthNorm = 1 */
  rings: Ring2D[];
  /** Neighbor segment IDs sharing an edge */
  neighbors: number[];
  /** Sampled average RGB from the source photo */
  photoRgb: RGB;
  /** Sampled average CIELAB from the source photo */
  photoLab: Lab;
  /** Assigned ResinColor id */
  colorId: string;
  /** Area in normalized units (width = 1) */
  areaNorm: number;
  /** Centroid [x, y] in normalized space */
  centroid: Point2D;
  /** Visual label point guaranteed inside the polygon (for pour-guide numbering) */
  labelPoint: Point2D;
}

export interface SegmentationConfig {
  style: SegmentStyle;
  frameShape: FrameShape;
  segmentCount: number; // 18..220
  edgeInfluence: number; // 0..1 (how tightly shapes follow photo edges)
  smoothness: number; // 0..1 (boundary smoothing / relaxation)
  minCellAreaPct: number; // 0..0.015 (auto-merge tiny slivers below this % of total area)
  seed: number;
}

export interface PrintConfig {
  widthMm: number; // e.g., 150 mm
  leadWidthMm: number; // e.g., 1.8 mm (internal divider wall width)
  borderWidthMm: number; // e.g., 3.2 mm (outer frame thickness)
  wallHeightMm: number; // e.g., 3.5 mm (resin pour depth)
  cornerFilletMm: number; // e.g., 0.5 mm (inner cavity corner rounding for bubble-free pouring)
  hangingLoop: HangingLoopMode;
  loopHoleMm: number; // e.g., 4.0 mm
  baseLayerMm: number; // 0 = open bottom (tape pour), or 0.4 / 0.6 mm solid translucent base
}

export interface ColorSuggestion {
  color: ResinColor;
  deltaE: number;
  matchScore: number; // 0..100
  matchesNeighbor: boolean;
  reason: string;
}

export interface CavityPolygon {
  segmentId: number;
  colorId: string;
  outer: Ring2D; // in mm
  holes: Ring2D[]; // in mm
  areaMm2: number;
  volumeMl: number;
  labelPointMm: Point2D;
}

export interface FramePolygonGroup {
  outer: Ring2D; // in mm (CCW)
  holes: Ring2D[]; // in mm (CW)
}

export interface PrintAnalysis {
  widthMm: number;
  heightMm: number;
  totalHeightMm: number;
  cavities: CavityPolygon[];
  frameGroups: FramePolygonGroup[];
  outerOutlineMm: Ring2D;
  eyeletHolesMm: Ring2D[];
  totalResinMl: number;
  resinByColor: Array<{
    colorId: string;
    segmentCount: number;
    areaCm2: number;
    volumeMl: number;
  }>;
  frameAreaMm2: number;
  estimatedFilamentGrams: number;
  tinyCavityCount: number; // cavities < 12 mm² (hard to pour)
  collapsedSegmentCount: number; // segments completely closed by lead width
  fitsStandardBed: boolean; // <= 220x220mm
}

export interface SamplePhoto {
  id: string;
  name: string;
  subtitle: string;
  url: string;
  recommendedStyle: SegmentStyle;
  recommendedFrame: FrameShape;
}

export interface AnalyzedPhoto {
  name: string;
  width: number;
  height: number;
  aspect: number; // height / width
  workWidth: number;
  workHeight: number;
  pixels: Uint8ClampedArray; // RGBA of working buffer
  edges: Float32Array; // Normalized Sobel edge magnitude [0..1]
  imageElement: HTMLImageElement;
}
