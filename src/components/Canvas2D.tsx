import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Combine,
  Maximize2,
  MousePointer2,
  Paintbrush,
  Pipette,
  Scissors,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AnalyzedPhoto,
  FrameShape,
  MaskStroke,
  Point2D,
  PrintAnalysis,
  ResinColor,
  Ring2D,
  Segment,
  ToolMode,
  ViewMode,
} from '../types/studio';
import {
  createOuterFrameRing,
  pointInPolygon,
  ringBounds,
} from '../engine/geometry';

interface Canvas2DProps {
  photo: AnalyzedPhoto;
  segments: Segment[];
  analysis: PrintAnalysis | null;
  palette: ResinColor[];
  frameShape: FrameShape;
  viewMode: ViewMode;
  toolMode: ToolMode;
  activeBrushColorId: string;
  selectedSegmentId: number | null;
  highlightedColorId: string | null;
  photoOverlayOpacity: number;
  onToolModeChange: (tool: ToolMode) => void;
  onPhotoOverlayChange: (val: number) => void;
  onSelectSegment: (id: number | null) => void;
  onPaintSegment: (segmentId: number, colorId: string) => void;
  onPickColorFromSegment: (colorId: string) => void;
  onMergeSegments: (idA: number, idB: number) => void;
  onSplitWithLine: (p1: Point2D, p2: Point2D) => void;
  onAddMaskStroke: (stroke: MaskStroke) => void;
}

export const Canvas2D: React.FC<Canvas2DProps> = ({
  photo,
  segments,
  analysis,
  palette,
  frameShape,
  viewMode,
  toolMode,
  activeBrushColorId,
  selectedSegmentId,
  highlightedColorId,
  photoOverlayOpacity,
  onToolModeChange,
  onPhotoOverlayChange,
  onSelectSegment,
  onPaintSegment,
  onPickColorFromSegment,
  onMergeSegments,
  onSplitWithLine,
  onAddMaskStroke,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const [hoveredSegId, setHoveredSegId] = useState<number | null>(null);
  const [mergeSourceId, setMergeSourceId] = useState<number | null>(null);
  const [splitDrag, setSplitDrag] = useState<{ start: Point2D; end: Point2D } | null>(null);
  const [activeMaskStroke, setActiveMaskStroke] = useState<MaskStroke | null>(null);

  const isPaintingDrag = useRef(false);
  const isPanningDrag = useRef(false);
  const panStart = useRef<{ x: number; y: number; ox: number; oy: number }>({
    x: 0,
    y: 0,
    ox: 0,
    oy: 0,
  });

  const isMaskingTool = toolMode === 'mask-fg' || toolMode === 'mask-bg';

  useEffect(() => {
    setMergeSourceId(null);
    setSplitDrag(null);
    setActiveMaskStroke(null);
  }, [toolMode]);

  const getTransform = useCallback(() => {
    const container = containerRef.current;
    const cw = container?.clientWidth ?? 800;
    const ch = container?.clientHeight ?? 600;
    const outerNorm = createOuterFrameRing(frameShape, photo.aspect);
    const nb = ringBounds(outerNorm);
    const nw = nb.maxX - nb.minX;
    const nh = nb.maxY - nb.minY;

    const padX = 56;
    const padTop = 78;
    const padBottom = 104;
    const availW = Math.max(120, cw - padX * 2);
    const availH = Math.max(120, ch - padTop - padBottom);
    const baseScale = Math.min(availW / nw, availH / nh);
    const scale = baseScale * zoom;

    const cx = cw * 0.5 + pan[0];
    const cy = padTop + availH * 0.5 + pan[1];
    const normCx = (nb.minX + nb.maxX) * 0.5;
    const normCy = (nb.minY + nb.maxY) * 0.5;

    const ox = cx - normCx * scale;
    const oy = cy - normCy * scale;

    return { cw, ch, scale, ox, oy, normBounds: nb };
  }, [frameShape, photo.aspect, zoom, pan]);

  const screenToNorm = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const canvas = canvasRef.current;
      if (!canvas) return [0, 0];
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const { scale, ox, oy } = getTransform();
      return [(sx - ox) / scale, (sy - oy) / scale];
    },
    [getTransform]
  );

  const hitTestSegment = useCallback(
    (pt: Point2D): Segment | null => {
      for (let i = segments.length - 1; i >= 0; i--) {
        if (pointInPolygon(pt, segments[i].rings)) {
          return segments[i];
        }
      }
      return null;
    },
    [segments]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { cw, ch, scale, ox, oy } = getTransform();

    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Studio light-table backdrop
    if (viewMode === 'guide') {
      ctx.fillStyle = '#F7F5F0';
      ctx.fillRect(0, 0, cw, ch);
    } else {
      const bgGrad = ctx.createRadialGradient(
        cw * 0.5,
        ch * 0.48,
        30,
        cw * 0.5,
        ch * 0.48,
        Math.max(cw, ch) * 0.65
      );
      bgGrad.addColorStop(0, '#F5F1E9');
      bgGrad.addColorStop(1, '#E3DDD2');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, cw, ch);
    }

    const paletteMap = new Map(palette.map((c) => [c.id, c]));
    const colorNumMap = new Map<string, number>();
    analysis?.resinByColor.forEach((entry, idx) => {
      colorNumMap.set(entry.colorId, idx + 1);
    });

    const outerNormRing = createOuterFrameRing(frameShape, photo.aspect);
    const baseOuterBounds = ringBounds(outerNormRing);
    const pxPerMm = analysis
      ? ((baseOuterBounds.maxX - baseOuterBounds.minX) * scale) /
        Math.max(1, analysis.widthMm)
      : 1;
    const mmOx = ox + baseOuterBounds.minX * scale;
    const mmOy = oy + baseOuterBounds.minY * scale;

    const traceNormRings = (rings: Ring2D[]) => {
      ctx.beginPath();
      for (const ring of rings) {
        if (ring.length < 3) continue;
        ctx.moveTo(ox + ring[0][0] * scale, oy + ring[0][1] * scale);
        for (let i = 1; i < ring.length; i++) {
          ctx.lineTo(ox + ring[i][0] * scale, oy + ring[i][1] * scale);
        }
        ctx.closePath();
      }
    };

    const traceMmRings = (rings: Ring2D[]) => {
      ctx.beginPath();
      for (const ring of rings) {
        if (ring.length < 3) continue;
        ctx.moveTo(mmOx + ring[0][0] * pxPerMm, mmOy + ring[0][1] * pxPerMm);
        for (let i = 1; i < ring.length; i++) {
          ctx.lineTo(mmOx + ring[i][0] * pxPerMm, mmOy + ring[i][1] * pxPerMm);
        }
        ctx.closePath();
      }
    };

    // Soft drop shadow beneath the entire piece
    if (analysis && viewMode === 'glass') {
      ctx.save();
      ctx.shadowColor = 'rgba(28, 25, 20, 0.22)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 12;
      traceMmRings([analysis.outerOutlineMm]);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();
    }

    // 1. Render segments
    for (const seg of segments) {
      const clr = paletteMap.get(seg.colorId);
      const hex = clr?.hex ?? '#999999';
      const isSelected = seg.id === selectedSegmentId;
      const isHovered = seg.id === hoveredSegId && !isMaskingTool;
      const isMergeSrc = seg.id === mergeSourceId;
      const isDimmed =
        highlightedColorId !== null && seg.colorId !== highlightedColorId;

      traceNormRings(seg.rings);

      if (viewMode === 'guide') {
        ctx.fillStyle = isDimmed ? '#F2EFE9' : `${hex}38`;
        ctx.fill('evenodd');
      } else {
        const b = ringBounds(seg.rings[0]);
        const gx0 = ox + b.minX * scale;
        const gy0 = oy + b.minY * scale;
        const gx1 = ox + b.maxX * scale;
        const gy1 = oy + b.maxY * scale;

        const grad = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
        const alpha =
          clr?.finish === 'opaque'
            ? 0.96
            : clr?.finish === 'translucent'
            ? 0.88
            : 0.82;

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.22 : alpha;
        ctx.fillStyle = hex;
        ctx.fill('evenodd');

        grad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
        grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.04)');
        grad.addColorStop(1, 'rgba(15, 12, 8, 0.16)');
        ctx.globalAlpha = isDimmed ? 0.1 : 1;
        ctx.fillStyle = grad;
        ctx.fill('evenodd');
        ctx.restore();
      }

      if (isSelected || isMergeSrc || isHovered) {
        ctx.save();
        traceNormRings(seg.rings);
        ctx.fillStyle = isMergeSrc
          ? 'rgba(184, 107, 40, 0.34)'
          : isSelected
          ? 'rgba(255, 255, 255, 0.24)'
          : 'rgba(255, 255, 255, 0.16)';
        ctx.fill('evenodd');
        ctx.restore();
      }
    }

    // 2. Source photo overlay (also auto-shown softly when using Subject Mask Brush!)
    const effectivePhotoAlpha = isMaskingTool
      ? Math.max(0.62, photoOverlayOpacity)
      : photoOverlayOpacity;

    if (effectivePhotoAlpha > 0.01) {
      ctx.save();
      traceNormRings([outerNormRing]);
      ctx.clip();
      ctx.globalAlpha = effectivePhotoAlpha;
      ctx.drawImage(photo.imageElement, ox, oy, scale, photo.aspect * scale);
      ctx.restore();
    }

    // When masking subject vs background, tint foreground vs background subtly so silhouette is unmistakable!
    if (isMaskingTool) {
      ctx.save();
      for (const seg of segments) {
        traceNormRings(seg.rings);
        if (seg.role === 'foreground') {
          ctx.fillStyle = 'rgba(28, 150, 96, 0.26)';
          ctx.fill('evenodd');
        } else {
          ctx.fillStyle = 'rgba(28, 30, 34, 0.34)';
          ctx.fill('evenodd');
        }
      }
      ctx.restore();
    }

    // 3. Draw exact 3D-printable lead frame outline from PrintAnalysis
    if (analysis && analysis.frameGroups.length > 0) {
      ctx.save();
      ctx.fillStyle = isMaskingTool
        ? 'rgba(24, 25, 28, 0.55)'
        : viewMode === 'guide'
        ? '#1B1C1E'
        : '#1E1F22';
      for (const grp of analysis.frameGroups) {
        traceMmRings([grp.outer, ...grp.holes]);
        ctx.fill('evenodd');
      }
      if (viewMode === 'glass' && !isMaskingTool) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 0.8;
        for (const grp of analysis.frameGroups) {
          traceMmRings([grp.outer, ...grp.holes]);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 4. Selection / merge outline
    if (selectedSegmentId !== null && !isMaskingTool) {
      const sel = segments.find((s) => s.id === selectedSegmentId);
      if (sel) {
        ctx.save();
        traceNormRings(sel.rings);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 3.2;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.strokeStyle = '#B86B28';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (mergeSourceId !== null) {
      const src = segments.find((s) => s.id === mergeSourceId);
      if (src) {
        ctx.save();
        traceNormRings(src.rings);
        ctx.strokeStyle = '#B86B28';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 5. Pour Guide colour-by-number labels
    if (viewMode === 'guide' && analysis && !isMaskingTool) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const cav of analysis.cavities) {
        if (cav.areaMm2 < 16) continue;
        const num = colorNumMap.get(cav.colorId);
        if (!num) continue;
        const lx = mmOx + cav.labelPointMm[0] * pxPerMm;
        const ly = mmOy + cav.labelPointMm[1] * pxPerMm;
        const fontSize = Math.max(
          10,
          Math.min(18, Math.sqrt(cav.areaMm2) * pxPerMm * 0.22)
        );
        ctx.font = `700 ${Math.round(fontSize)}px "JetBrains Mono", monospace`;
        ctx.fillStyle =
          highlightedColorId && cav.colorId !== highlightedColorId
            ? 'rgba(29,30,32,0.22)'
            : '#1D1E20';
        ctx.fillText(String(num), lx, ly);
      }
      ctx.restore();
    }

    // 6. Live knife-split guide line
    if (splitDrag) {
      const sx1 = ox + splitDrag.start[0] * scale;
      const sy1 = oy + splitDrag.start[1] * scale;
      const sx2 = ox + splitDrag.end[0] * scale;
      const sy2 = oy + splitDrag.end[1] * scale;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#C84B28';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.stroke();

      for (const [hx, hy] of [
        [sx1, sy1],
        [sx2, sy2],
      ]) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#C84B28';
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. Live Subject Mask Brush stroke preview
    if (activeMaskStroke && activeMaskStroke.points.length > 0) {
      ctx.save();
      ctx.beginPath();
      const pts = activeMaskStroke.points;
      ctx.moveTo(ox + pts[0][0] * scale, oy + pts[0][1] * scale);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(ox + pts[i][0] * scale, oy + pts[i][1] * scale);
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = activeMaskStroke.radiusNorm * 2 * scale;
      ctx.strokeStyle =
        activeMaskStroke.kind === 'fg'
          ? 'rgba(30, 175, 105, 0.72)'
          : 'rgba(218, 68, 52, 0.72)';
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }, [
    photo,
    segments,
    analysis,
    palette,
    frameShape,
    viewMode,
    selectedSegmentId,
    hoveredSegId,
    mergeSourceId,
    highlightedColorId,
    photoOverlayOpacity,
    splitDrag,
    activeMaskStroke,
    isMaskingTool,
    getTransform,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setPan((p) => [p[0], p[1]]);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      isPanningDrag.current = true;
      panStart.current = { x: e.clientX, y: e.clientY, ox: pan[0], oy: pan[1] };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    const pt = screenToNorm(e.clientX, e.clientY);

    if (toolMode === 'mask-fg' || toolMode === 'mask-bg') {
      setActiveMaskStroke({
        kind: toolMode === 'mask-fg' ? 'fg' : 'bg',
        points: [pt],
        radiusNorm: 0.032,
      });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const hit = hitTestSegment(pt);

    if (toolMode === 'split') {
      setSplitDrag({ start: pt, end: pt });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (toolMode === 'eyedropper') {
      if (hit) {
        onPickColorFromSegment(hit.colorId);
        onSelectSegment(hit.id);
      }
      return;
    }

    if (toolMode === 'merge') {
      if (!hit) {
        setMergeSourceId(null);
        return;
      }
      if (mergeSourceId === null) {
        setMergeSourceId(hit.id);
        onSelectSegment(hit.id);
      } else if (mergeSourceId === hit.id) {
        setMergeSourceId(null);
      } else {
        onMergeSegments(mergeSourceId, hit.id);
        setMergeSourceId(null);
      }
      return;
    }

    if (toolMode === 'select') {
      onSelectSegment(hit ? hit.id : null);
      return;
    }

    // Paint tool
    if (hit) {
      onSelectSegment(hit.id);
      if (activeBrushColorId && hit.colorId !== activeBrushColorId) {
        onPaintSegment(hit.id, activeBrushColorId);
      }
      isPaintingDrag.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      onSelectSegment(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPanningDrag.current) {
      const dx = e.clientX - panStart.current.x;
      const dy = e.clientY - panStart.current.y;
      setPan([panStart.current.ox + dx, panStart.current.oy + dy]);
      return;
    }

    const pt = screenToNorm(e.clientX, e.clientY);

    if (activeMaskStroke) {
      const last = activeMaskStroke.points[activeMaskStroke.points.length - 1];
      if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.01) {
        setActiveMaskStroke({
          ...activeMaskStroke,
          points: [...activeMaskStroke.points, pt],
        });
      }
      return;
    }

    if (splitDrag) {
      setSplitDrag({ start: splitDrag.start, end: pt });
      return;
    }

    const hit = hitTestSegment(pt);
    setHoveredSegId(hit?.id ?? null);

    if (isPaintingDrag.current && toolMode === 'paint' && hit && activeBrushColorId) {
      if (hit.colorId !== activeBrushColorId) {
        onPaintSegment(hit.id, activeBrushColorId);
      }
    }
  };

  const handlePointerUp = () => {
    if (isPanningDrag.current) {
      isPanningDrag.current = false;
      return;
    }
    if (activeMaskStroke) {
      onAddMaskStroke(activeMaskStroke);
      setActiveMaskStroke(null);
      return;
    }
    if (splitDrag) {
      const dist = Math.hypot(
        splitDrag.end[0] - splitDrag.start[0],
        splitDrag.end[1] - splitDrag.start[1]
      );
      if (dist > 0.02) {
        onSplitWithLine(splitDrag.start, splitDrag.end);
      }
      setSplitDrag(null);
      return;
    }
    isPaintingDrag.current = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setZoom((z) => Math.max(0.55, Math.min(4.2, z * factor)));
  };

  const activeBrush = palette.find((c) => c.id === activeBrushColorId);

  const cursorClass =
    toolMode === 'split' || isMaskingTool
      ? 'cursor-crosshair'
      : toolMode === 'eyedropper'
      ? 'cursor-copy'
      : 'cursor-pointer';

  return (
    <div className="canvas-stage" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className={`studio-canvas ${cursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoveredSegId(null);
          isPaintingDrag.current = false;
        }}
        onWheel={handleWheel}
      />

      {/* Floating top canvas tool pill */}
      <div className="canvas-toolbar">
        <div className="tool-group" role="toolbar" aria-label="Segment editing tools">
          <button
            type="button"
            id="tool-select"
            className={`tool-pill-btn ${toolMode === 'select' ? 'active' : ''}`}
            onClick={() => onToolModeChange('select')}
            title="Click any pane to inspect area, resin volume, and suggested colours"
          >
            <MousePointer2 size={15} />
            <span>Select</span>
          </button>

          <button
            type="button"
            id="tool-paint"
            className={`tool-pill-btn ${toolMode === 'paint' ? 'active' : ''}`}
            onClick={() => onToolModeChange('paint')}
            title="Click or drag panes to paint with active resin colour"
          >
            <Paintbrush size={15} />
            <span>Paint</span>
            {activeBrush && (
              <span
                className="mini-brush-dot"
                style={{ backgroundColor: activeBrush.hex }}
              />
            )}
          </button>

          <button
            type="button"
            id="tool-merge"
            className={`tool-pill-btn ${toolMode === 'merge' ? 'active' : ''}`}
            onClick={() => onToolModeChange('merge')}
            title="Click two adjacent segments to fuse them into one pane"
          >
            <Combine size={15} />
            <span>Merge</span>
          </button>

          <button
            type="button"
            id="tool-split"
            className={`tool-pill-btn ${toolMode === 'split' ? 'active' : ''}`}
            onClick={() => onToolModeChange('split')}
            title="Click and drag a line across any pane to split it with a new lead line"
          >
            <Scissors size={15} />
            <span>Split</span>
          </button>

          <button
            type="button"
            id="tool-eyedropper"
            className={`tool-pill-btn ${toolMode === 'eyedropper' ? 'active' : ''}`}
            onClick={() => onToolModeChange('eyedropper')}
            title="Pick a resin colour from any pane"
          >
            <Pipette size={15} />
          </button>
        </div>

        <div className="toolbar-divider" />

        <div className="photo-blend-ctrl" title="Overlay original photo for reference">
          <label htmlFor="slider-photo-overlay">Photo</label>
          <input
            id="slider-photo-overlay"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={photoOverlayOpacity}
            onChange={(e) => onPhotoOverlayChange(Number(e.target.value))}
          />
        </div>

        <div className="toolbar-divider" />

        <div className="zoom-group">
          <button
            type="button"
            className="tool-pill-btn icon-only"
            onClick={() => setZoom((z) => Math.max(0.55, z * 0.85))}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="tool-pill-btn icon-only"
            onClick={() => setZoom((z) => Math.min(4.2, z * 1.18))}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="tool-pill-btn icon-only"
            onClick={() => {
              setZoom(1);
              setPan([0, 0]);
            }}
            aria-label="Reset zoom"
            title="Fit to screen"
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      {/* Contextual guidance whisper */}
      {toolMode === 'merge' && (
        <div className="tool-whisper">
          {mergeSourceId === null
            ? 'Click a segment to start merging, then click an adjacent segment.'
            : `Segment #${mergeSourceId} selected — click a neighbouring segment to fuse them.`}
        </div>
      )}
      {toolMode === 'split' && (
        <div className="tool-whisper">
          Click and drag a straight cut line across any segment to divide it into
          two panes.
        </div>
      )}
      {isMaskingTool && (
        <div className="tool-whisper interactive">
          <span>
            {toolMode === 'mask-fg'
              ? 'Swipe green over any part of the subject to include it in the curved foreground.'
              : 'Swipe red over any background clutter to push it into the geometric backdrop.'}
          </span>
          <button
            type="button"
            className="whisper-done-btn"
            onClick={() => onToolModeChange('select')}
          >
            <Check size={13} />
            <span>Done</span>
          </button>
        </div>
      )}
    </div>
  );
};
