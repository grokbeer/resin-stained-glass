declare module 'clipper-lib' {
  export interface IntPoint {
    X: number;
    Y: number;
  }

  export type Path = IntPoint[];
  export type Paths = Path[];

  export const ClipType: {
    ctIntersection: number;
    ctUnion: number;
    ctDifference: number;
    ctXor: number;
  };

  export const PolyType: {
    ptSubject: number;
    ptClip: number;
  };

  export const PolyFillType: {
    pftEvenOdd: number;
    pftNonZero: number;
    pftPositive: number;
    pftNegative: number;
  };

  export const JoinType: {
    jtSquare: number;
    jtRound: number;
    jtMiter: number;
  };

  export const EndType: {
    etOpenSquare: number;
    etOpenRound: number;
    etOpenButt: number;
    etClosedLine: number;
    etClosedPolygon: number;
  };

  export class PolyNode {
    m_Parent: PolyNode | null;
    m_polygon: Path;
    m_Index: number;
    m_jointype: number;
    m_endtype: number;
    m_Childs: PolyNode[];
    IsOpen: boolean;
    Childs(): PolyNode[];
    Contour(): Path;
    IsHole(): boolean;
    ChildCount(): number;
  }

  export class PolyTree extends PolyNode {
    m_AllPolys: PolyNode[];
    Clear(): void;
    GetFirst(): PolyNode | null;
    Total(): number;
  }

  export class Clipper {
    constructor(initOptions?: number);
    AddPath(pg: Path, polyType: number, Closed: boolean): boolean;
    AddPaths(ppg: Paths, polyType: number, Closed: boolean): boolean;
    Clear(): void;
    Execute(
      clipType: number,
      solution: Paths | PolyTree,
      subjFillType?: number,
      clipFillType?: number
    ): boolean;
    static Area(poly: Path): number;
    static Orientation(poly: Path): boolean;
    static ReversePaths(polys: Paths): void;
    static CleanPolygon(path: Path, distance?: number): Path;
    static CleanPolygons(polys: Paths, distance?: number): Paths;
    static SimplifyPolygons(polys: Paths, fillType?: number): Paths;
    static PolyTreeToPaths(polytree: PolyTree): Paths;
    static PointInPolygon(pt: IntPoint, path: Path): number;
  }

  export class ClipperOffset {
    constructor(miterLimit?: number, roundPrecision?: number);
    AddPath(path: Path, joinType: number, endType: number): void;
    AddPaths(paths: Paths, joinType: number, endType: number): void;
    Clear(): void;
    Execute(solution: Paths | PolyTree, delta: number): void;
  }

  const ClipperLib: {
    Clipper: typeof Clipper;
    ClipperOffset: typeof ClipperOffset;
    PolyTree: typeof PolyTree;
    PolyNode: typeof PolyNode;
    ClipType: typeof ClipType;
    PolyType: typeof PolyType;
    PolyFillType: typeof PolyFillType;
    JoinType: typeof JoinType;
    EndType: typeof EndType;
  };

  export default ClipperLib;
}
