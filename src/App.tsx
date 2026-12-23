import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Palette, Printer, Shapes } from 'lucide-react';
import type {
  AnalyzedPhoto,
  BackgroundStyle,
  LeftTab,
  MaskStroke,
  Point2D,
  PrintConfig,
  ResinColor,
  ResinFinish,
  SamplePhoto,
  Segment,
  SegmentationConfig,
  SegmentStyle,
  ToolMode,
  ViewMode,
} from './types/studio';
import {
  autoColorSegments,
  buildPaletteFromPreset,
  createResinColor,
  extractCustomPaletteFromSegments,
  suggestBestAvailableSubset,
} from './engine/color';
import {
  analyzePhoto,
  loadImageFromFile,
  loadImageFromUrl,
  SAMPLE_PHOTOS,
} from './engine/imageAnalysis';
import { computeSubjectMask } from './engine/subjectMask';
import {
  BG_STYLE_LIST,
  generateSegments,
  mergeSegmentsById,
  mergeTinySegments,
  renderStyleThumbnail,
  splitSegmentsWithLine,
  STYLE_LIST,
} from './engine/segmenters';
import {
  buildPrintAnalysis,
  generateBinarySTL,
  triggerDownload,
} from './engine/stlBuilder';
import {
  generateOutlineSVG,
  renderPouringGuideBlob,
} from './engine/svgExport';
import { Header } from './components/Header';
import { StylePanel } from './components/StylePanel';
import { ColorPanel } from './components/ColorPanel';
import { PrintPanel } from './components/PrintPanel';
import { Canvas2D } from './components/Canvas2D';
import { Preview3D } from './components/Preview3D';
import { SegmentInspector } from './components/SegmentInspector';
import { PhotoModal } from './components/PhotoModal';

const STORAGE_KEY_PALETTE = 'vitrail.palette.v2';

const DEFAULT_SEG_CONFIG: SegmentationConfig = {
  style: 'hybrid',
  backgroundStyle: 'sunburst',
  backgroundColorMode: 'photo',
  frameShape: 'arch',
  segmentCount: 68,
  edgeInfluence: 0.75,
  smoothness: 0.55,
  subjectBias: 0.5,
  colorVibrancy: 0.55,
  minCellAreaPct: 0.004,
  seed: 1,
};

const DEFAULT_PRINT_CONFIG: PrintConfig = {
  widthMm: 150,
  leadWidthMm: 1.8,
  borderWidthMm: 3.2,
  wallHeightMm: 3.5,
  cornerFilletMm: 0.4,
  hangingLoop: 'single',
  loopHoleMm: 4.0,
  baseLayerMm: 0,
};

function loadInitialPalette(): { presetId: string; palette: ResinColor[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PALETTE);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        presetId: string;
        palette: ResinColor[];
      };
      if (Array.isArray(parsed.palette) && parsed.palette.length >= 2) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage parse error
  }
  return {
    presetId: 'cathedral-16',
    palette: buildPaletteFromPreset('cathedral-16'),
  };
}

export function App() {
  const initialPal = useMemo(() => loadInitialPalette(), []);

  const [photo, setPhoto] = useState<AnalyzedPhoto | null>(null);
  const [segConfig, setSegConfig] = useState<SegmentationConfig>(DEFAULT_SEG_CONFIG);
  const [printConfig, setPrintConfig] = useState<PrintConfig>(DEFAULT_PRINT_CONFIG);
  const [maskStrokes, setMaskStrokes] = useState<MaskStroke[]>([]);
  const [activePresetId, setActivePresetId] = useState<string>(initialPal.presetId);
  const [palette, setPalette] = useState<ResinColor[]>(initialPal.palette);
  const [activeBrushColorId, setActiveBrushColorId] = useState<string>(
    initialPal.palette[0]?.id ?? ''
  );
  const [separateNeighbors, setSeparateNeighbors] = useState<boolean>(true);

  const [segments, setSegments] = useState<Segment[]>([]);
  const [historyPast, setHistoryPast] = useState<Segment[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<Segment[][]>([]);

  const [leftTab, setLeftTab] = useState<LeftTab>('shape');
  const [viewMode, setViewMode] = useState<ViewMode>('glass');
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [selectedSegmentId, setSelectedSegmentId] = useState<number | null>(null);
  const [highlightedColorId, setHighlightedColorId] = useState<string | null>(null);
  const [photoOverlayOpacity, setPhotoOverlayOpacity] = useState<number>(0);

  const [styleThumbnails, setStyleThumbnails] = useState<
    Partial<Record<SegmentStyle, string>>
  >({});
  const [bgThumbnails, setBgThumbnails] = useState<
    Partial<Record<BackgroundStyle, string>>
  >({});
  const [isPhotoModalOpen, setIsPhotoModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY_PALETTE,
        JSON.stringify({ presetId: activePresetId, palette })
      );
    } catch {
      // Ignore quota errors
    }
  }, [activePresetId, palette]);

  const commitSegments = useCallback((next: Segment[]) => {
    setSegments((prev) => {
      if (prev.length > 0) {
        setHistoryPast((past) => [...past.slice(-24), prev]);
        setHistoryFuture([]);
      }
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setSegments((current) => {
        setHistoryFuture((fut) => [current, ...fut.slice(0, 24)]);
        return previous;
      });
      setSelectedSegmentId(null);
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      setSegments((current) => {
        setHistoryPast((past) => [...past.slice(-24), current]);
        return next;
      });
      setSelectedSegmentId(null);
      return fut.slice(1);
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.key === 'Escape') {
        setSelectedSegmentId(null);
        setToolMode('select');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  // Load initial sample photo on startup
  useEffect(() => {
    let cancelled = false;
    const sample = SAMPLE_PHOTOS[0];
    loadImageFromUrl(sample.url)
      .then((img) => {
        if (cancelled) return;
        setPhoto(analyzePhoto(img, sample.name));
      })
      .catch(() => {
        if (!cancelled) setIsPhotoModalOpen(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Compute GrabCut foreground subject mask whenever photo, subjectBias, or user strokes change
  const subjectMask = useMemo(() => {
    if (!photo) return null;
    return computeSubjectMask(photo, segConfig.subjectBias, maskStrokes);
  }, [photo, segConfig.subjectBias, maskStrokes]);

  // Track palette enabled signature so foreground palette-aware segmentation refreshes if shelf changes significantly
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  const separateRef = useRef(separateNeighbors);
  separateRef.current = separateNeighbors;

  useEffect(() => {
    if (!photo) return;
    const generated = generateSegments(
      photo,
      segConfig,
      paletteRef.current,
      separateRef.current,
      subjectMask
    );
    setSegments(generated);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedSegmentId(null);
  }, [photo, segConfig, subjectMask]);

  // Generate live thumbnails for the 6 Geometric Backgrounds (when in hybrid mode)
  useEffect(() => {
    if (!photo || !subjectMask || segConfig.style !== 'hybrid') return;
    let cancelled = false;
    setBgThumbnails({});

    const bgStyles = BG_STYLE_LIST.map((b) => b.id);
    let idx = 0;

    const runNext = () => {
      if (cancelled || idx >= bgStyles.length) return;
      const bgSt = bgStyles[idx++];
      const dataUrl = renderStyleThumbnail(
        photo,
        'hybrid',
        bgSt,
        segConfig.backgroundColorMode,
        segConfig.frameShape,
        paletteRef.current,
        segConfig.seed,
        subjectMask
      );
      if (!cancelled) {
        setBgThumbnails((prev) => ({ ...prev, [bgSt]: dataUrl }));
        window.setTimeout(runNext, 25);
      }
    };

    const startTimer = window.setTimeout(runNext, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [
    photo,
    subjectMask,
    segConfig.style,
    segConfig.backgroundColorMode,
    segConfig.frameShape,
    segConfig.seed,
    activePresetId,
  ]);

  // Generate live thumbnails for Whole-Photo styles (when user switches to Whole Photo mode)
  useEffect(() => {
    if (!photo || segConfig.style === 'hybrid') return;
    let cancelled = false;
    setStyleThumbnails({});

    const styles = STYLE_LIST.filter((s) => s.id !== 'hybrid').map((s) => s.id);
    let idx = 0;

    const runNext = () => {
      if (cancelled || idx >= styles.length) return;
      const st = styles[idx++];
      const dataUrl = renderStyleThumbnail(
        photo,
        st,
        segConfig.backgroundStyle,
        'photo',
        segConfig.frameShape,
        paletteRef.current,
        segConfig.seed,
        null
      );
      if (!cancelled) {
        setStyleThumbnails((prev) => ({ ...prev, [st]: dataUrl }));
        window.setTimeout(runNext, 25);
      }
    };

    const startTimer = window.setTimeout(runNext, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [
    photo,
    segConfig.style,
    segConfig.backgroundStyle,
    segConfig.frameShape,
    segConfig.seed,
    activePresetId,
  ]);

  const analysis = useMemo(() => {
    if (!photo || segments.length === 0) return null;
    return buildPrintAnalysis(
      segments,
      photo.aspect,
      segConfig.frameShape,
      printConfig
    );
  }, [photo, segments, segConfig.frameShape, printConfig]);

  const bgColorModeForAuto =
    segConfig.style === 'hybrid' ? segConfig.backgroundColorMode : 'photo';

  const handleSelectSample = async (sample: SamplePhoto) => {
    try {
      const img = await loadImageFromUrl(sample.url);
      setMaskStrokes([]);
      setToolMode('select');
      setPhoto(analyzePhoto(img, sample.name));
      setSegConfig((prev) => ({
        ...prev,
        style: sample.recommendedStyle,
        backgroundStyle: sample.recommendedBgStyle,
        frameShape: sample.recommendedFrame,
        subjectBias: 0.5,
      }));
      showToast(`Loaded "${sample.name}"`);
    } catch {
      showToast('Could not load sample photo');
    }
  };

  const handleUploadFile = async (file: File) => {
    try {
      const img = await loadImageFromFile(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, '');
      setMaskStrokes([]);
      setToolMode('select');
      setPhoto(analyzePhoto(img, cleanName));
      setSegConfig((prev) => ({
        ...prev,
        style: 'hybrid',
        subjectBias: 0.5,
      }));
      showToast(`Loaded "${cleanName}" — subject detected automatically`);
    } catch {
      showToast('Unsupported image format');
    }
  };

  const handleUpdateSegConfig = (patch: Partial<SegmentationConfig>) => {
    setSegConfig((prev) => ({ ...prev, ...patch }));
  };

  const handleAddMaskStroke = (stroke: MaskStroke) => {
    setMaskStrokes((prev) => [...prev, stroke]);
    showToast(
      stroke.kind === 'fg'
        ? 'Expanded foreground subject silhouette'
        : 'Removed area from subject silhouette'
    );
  };

  const handleResetMaskStrokes = () => {
    setMaskStrokes([]);
    setSegConfig((prev) => ({ ...prev, subjectBias: 0.5 }));
    showToast('Reset subject cutout to automatic detection');
  };

  const handleCleanupTinyCells = () => {
    if (!photo || segments.length <= 4) return;
    const totalArea = segments.reduce((s, seg) => s + seg.areaNorm, 0);
    const minArea = Math.max(totalArea * 0.0085, 0.004);
    const cleaned = mergeTinySegments(segments, minArea, photo, palette);
    const removed = segments.length - cleaned.length;
    if (removed > 0) {
      commitSegments(cleaned);
      setSelectedSegmentId(null);
      showToast(
        `Merged ${removed} tiny ${removed === 1 ? 'sliver' : 'slivers'} into neighbouring panes`
      );
    } else {
      showToast('All segments are already cleanly sized for pouring');
    }
  };

  const handlePaintSegment = (segmentId: number, colorId: string) => {
    const next = segments.map((s) =>
      s.id === segmentId ? { ...s, colorId } : s
    );
    commitSegments(next);
  };

  const handleMergeSegments = (idA: number, idB: number) => {
    if (!photo) return;
    const merged = mergeSegmentsById(segments, idA, idB, photo, palette);
    if (merged.length !== segments.length) {
      commitSegments(merged);
      setSelectedSegmentId(null);
      showToast('Merged segments into one pane');
    }
  };

  const handleSplitWithLine = (p1: Point2D, p2: Point2D) => {
    if (!photo) return;
    const res = splitSegmentsWithLine(segments, p1, p2, photo, palette);
    if (res.didSplit) {
      commitSegments(res.segments);
      setSelectedSegmentId(null);
      showToast('Added new lead line across segment');
    }
  };

  const handleSelectPreset = (presetId: string) => {
    const nextPal = buildPaletteFromPreset(presetId);
    setActivePresetId(presetId);
    setPalette(nextPal);
    setActiveBrushColorId(nextPal[0]?.id ?? '');
    if (segments.length > 0) {
      commitSegments(
        autoColorSegments(segments, nextPal, separateNeighbors, bgColorModeForAuto, segConfig.colorVibrancy)
      );
    }
    showToast('Switched resin colour kit and re-matched segments');
  };

  const handleToggleColorAvailable = (colorId: string) => {
    const enabledCount = palette.filter((c) => c.enabled).length;
    const target = palette.find((c) => c.id === colorId);
    if (target?.enabled && enabledCount <= 1) {
      showToast('Keep at least one resin colour enabled');
      return;
    }
    const nextPal = palette.map((c) =>
      c.id === colorId ? { ...c, enabled: !c.enabled } : c
    );
    setPalette(nextPal);
    if (target?.enabled && segments.length > 0) {
      commitSegments(
        autoColorSegments(segments, nextPal, separateNeighbors, bgColorModeForAuto, segConfig.colorVibrancy)
      );
    }
  };

  const handleAddCustomColor = (
    name: string,
    hex: string,
    finish: ResinFinish
  ) => {
    const custom = createResinColor(name, hex, finish, true, true);
    const nextPal = [custom, ...palette];
    setPalette(nextPal);
    setActiveBrushColorId(custom.id);
    showToast(`Added "${custom.name}" to your resin shelf`);
  };

  const handleDeleteCustomColor = (colorId: string) => {
    const nextPal = palette.filter((c) => c.id !== colorId);
    if (nextPal.length === 0) return;
    setPalette(nextPal);
    if (activeBrushColorId === colorId) {
      setActiveBrushColorId(nextPal[0].id);
    }
    if (segments.some((s) => s.colorId === colorId)) {
      commitSegments(
        autoColorSegments(segments, nextPal, separateNeighbors, bgColorModeForAuto)
      );
    }
  };

  const handleSuggestFromShelf = (count: number) => {
    if (segments.length === 0) return;
    const bestIds = new Set(
      suggestBestAvailableSubset(segments, palette, count)
    );
    const nextPal = palette.map((c) => ({
      ...c,
      enabled: bestIds.has(c.id),
    }));
    setPalette(nextPal);
    const firstEnabled = nextPal.find((c) => c.enabled);
    if (firstEnabled) setActiveBrushColorId(firstEnabled.id);
    commitSegments(
      autoColorSegments(segments, nextPal, separateNeighbors, bgColorModeForAuto)
    );
    showToast(`Selected best ${bestIds.size} resin colours from your shelf`);
  };

  const handleExtractPhotoPalette = (count: number) => {
    if (segments.length === 0) return;
    const extracted = extractCustomPaletteFromSegments(segments, count);
    if (extracted.length === 0) return;
    setActivePresetId('custom-extracted');
    setPalette(extracted);
    setActiveBrushColorId(extracted[0].id);
    commitSegments(
      autoColorSegments(
        segments,
        extracted,
        separateNeighbors,
        bgColorModeForAuto,
        segConfig.colorVibrancy
      )
    );
    showToast(`Extracted ${extracted.length} custom resin mixes from photo`);
  };

  const handleAutoColorAll = () => {
    if (segments.length === 0) return;
    commitSegments(
      autoColorSegments(
        segments,
        palette,
        separateNeighbors,
        bgColorModeForAuto,
        segConfig.colorVibrancy
      )
    );
    showToast('Re-matched all panes to your available resin colours');
  };

  const handleToggleSeparateNeighbors = (val: boolean) => {
    setSeparateNeighbors(val);
    if (segments.length > 0) {
      commitSegments(
        autoColorSegments(
          segments,
          palette,
          val,
          bgColorModeForAuto,
          segConfig.colorVibrancy
        )
      );
    }
  };

  const handleSwapColorGlobally = (fromColorId: string, toColorId: string) => {
    const next = segments.map((s) =>
      s.colorId === fromColorId ? { ...s, colorId: toColorId } : s
    );
    commitSegments(next);
    const toName = palette.find((c) => c.id === toColorId)?.name ?? 'colour';
    showToast(`Swapped all matching panes to ${toName}`);
  };

  const safeBaseFilename = (photo?.name ?? 'stained-glass')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const handleExportSTL = () => {
    if (!analysis) return;
    setIsExporting(true);
    try {
      const stlBuf = generateBinarySTL(analysis, printConfig);
      const blob = new Blob([stlBuf], { type: 'application/octet-stream' });
      triggerDownload(
        blob,
        `${safeBaseFilename}-stained-glass-${Math.round(analysis.widthMm)}mm.stl`
      );
      showToast(
        `Exported 3D STL (${analysis.widthMm.toFixed(0)}×${analysis.heightMm.toFixed(0)}mm, ${analysis.cavities.length} cavities)`
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportSVG = () => {
    if (!analysis) return;
    const svg = generateOutlineSVG(analysis, palette, true);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    triggerDownload(blob, `${safeBaseFilename}-stained-glass.svg`);
    showToast('Exported 1:1 mm SVG outline');
  };

  const handleExportGuide = async () => {
    if (!analysis || !photo) return;
    setIsExporting(true);
    try {
      const blob = await renderPouringGuideBlob(analysis, palette, photo.name);
      triggerDownload(blob, `${safeBaseFilename}-pouring-guide.png`);
      showToast('Exported numbered Pouring Guide & Resin Recipe PNG');
    } finally {
      setIsExporting(false);
    }
  };

  const selectedSegment = useMemo(
    () => segments.find((s) => s.id === selectedSegmentId) ?? null,
    [segments, selectedSegmentId]
  );

  const fgCountActual = useMemo(
    () => segments.filter((s) => s.role === 'foreground').length,
    [segments]
  );
  const bgCountActual = segments.length - fgCountActual;

  return (
    <div
      className="studio-root"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file && file.type.startsWith('image/')) {
          handleUploadFile(file);
        }
      }}
    >
      <Header
        photoName={photo?.name ?? 'Loading studio...'}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        canUndo={historyPast.length > 0}
        canRedo={historyFuture.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenPhotoModal={() => setIsPhotoModalOpen(true)}
        onExportSTL={handleExportSTL}
        onExportSVG={handleExportSVG}
        onExportGuide={handleExportGuide}
        isExporting={isExporting || !analysis}
      />

      <main className="studio-workspace">
        <aside className="studio-sidebar" aria-label="Stained glass controls">
          <div className="sidebar-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              id="tab-shape"
              aria-selected={leftTab === 'shape'}
              className={`sidebar-tab ${leftTab === 'shape' ? 'active' : ''}`}
              onClick={() => setLeftTab('shape')}
            >
              <Shapes size={15} />
              <span>Shape</span>
            </button>
            <button
              type="button"
              role="tab"
              id="tab-colors"
              aria-selected={leftTab === 'colors'}
              className={`sidebar-tab ${leftTab === 'colors' ? 'active' : ''}`}
              onClick={() => setLeftTab('colors')}
            >
              <Palette size={15} />
              <span>Colours</span>
            </button>
            <button
              type="button"
              role="tab"
              id="tab-print"
              aria-selected={leftTab === 'print'}
              className={`sidebar-tab ${leftTab === 'print' ? 'active' : ''}`}
              onClick={() => setLeftTab('print')}
            >
              <Printer size={15} />
              <span>3D Print</span>
            </button>
          </div>

          <div className="sidebar-scroll">
            {leftTab === 'shape' && (
              <StylePanel
                config={segConfig}
                segmentCountActual={segments.length}
                fgCountActual={fgCountActual}
                bgCountActual={bgCountActual}
                toolMode={toolMode}
                hasMaskStrokes={maskStrokes.length > 0}
                styleThumbnails={styleThumbnails}
                bgThumbnails={bgThumbnails}
                onUpdateConfig={handleUpdateSegConfig}
                onToolModeChange={setToolMode}
                onResetMaskStrokes={handleResetMaskStrokes}
                onCleanupTinyCells={handleCleanupTinyCells}
              />
            )}
            {leftTab === 'colors' && (
              <ColorPanel
                palette={palette}
                activePresetId={activePresetId}
                activeBrushColorId={activeBrushColorId}
                separateNeighbors={separateNeighbors}
                colorVibrancy={segConfig.colorVibrancy}
                analysis={analysis}
                highlightedColorId={highlightedColorId}
                onSelectPreset={handleSelectPreset}
                onSelectBrushColor={(id) => {
                  setActiveBrushColorId(id);
                  setToolMode('paint');
                }}
                onToggleColorAvailable={handleToggleColorAvailable}
                onAddCustomColor={handleAddCustomColor}
                onDeleteCustomColor={handleDeleteCustomColor}
                onSuggestFromShelf={handleSuggestFromShelf}
                onExtractPhotoPalette={handleExtractPhotoPalette}
                onAutoColorAll={handleAutoColorAll}
                onToggleSeparateNeighbors={handleToggleSeparateNeighbors}
                onColorVibrancyChange={(v) => {
                  setSegConfig((prev) => ({ ...prev, colorVibrancy: v }));
                }}
                onHighlightColor={setHighlightedColorId}
                onSwapColorGlobally={handleSwapColorGlobally}
              />
            )}
            {leftTab === 'print' && (
              <PrintPanel
                printConfig={printConfig}
                analysis={analysis}
                onUpdatePrint={(patch) =>
                  setPrintConfig((prev) => ({ ...prev, ...patch }))
                }
                onCleanupTinyCells={handleCleanupTinyCells}
              />
            )}
          </div>
        </aside>

        <section className="studio-stage" aria-label="Interactive stained glass preview">
          {!photo ? (
            <div className="stage-loading">Preparing studio light table...</div>
          ) : viewMode === '3d' ? (
            <Preview3D
              analysis={analysis}
              printConfig={printConfig}
              palette={palette}
            />
          ) : (
            <>
              <Canvas2D
                photo={photo}
                segments={segments}
                analysis={analysis}
                palette={palette}
                frameShape={segConfig.frameShape}
                viewMode={viewMode}
                toolMode={toolMode}
                activeBrushColorId={activeBrushColorId}
                selectedSegmentId={selectedSegmentId}
                highlightedColorId={highlightedColorId}
                photoOverlayOpacity={photoOverlayOpacity}
                onToolModeChange={setToolMode}
                onPhotoOverlayChange={setPhotoOverlayOpacity}
                onSelectSegment={setSelectedSegmentId}
                onPaintSegment={handlePaintSegment}
                onPickColorFromSegment={(clrId) => {
                  setActiveBrushColorId(clrId);
                  setToolMode('paint');
                  const name =
                    palette.find((c) => c.id === clrId)?.name ?? 'colour';
                  showToast(`Picked ${name} brush`);
                }}
                onMergeSegments={handleMergeSegments}
                onSplitWithLine={handleSplitWithLine}
                onAddMaskStroke={handleAddMaskStroke}
              />

              {selectedSegment &&
                toolMode !== 'mask-fg' &&
                toolMode !== 'mask-bg' && (
                  <SegmentInspector
                    segment={selectedSegment}
                    allSegments={segments}
                    palette={palette}
                    analysis={analysis}
                    onAssignColor={(segId, colorId) => {
                      handlePaintSegment(segId, colorId);
                      setActiveBrushColorId(colorId);
                    }}
                    onMergeWithClosestNeighbor={handleMergeSegments}
                    onClose={() => setSelectedSegmentId(null)}
                  />
                )}
            </>
          )}
        </section>
      </main>

      <PhotoModal
        isOpen={isPhotoModalOpen}
        onClose={() => setIsPhotoModalOpen(false)}
        onSelectSample={handleSelectSample}
        onUploadFile={handleUploadFile}
      />

      {isDraggingFile && (
        <div className="global-drop-overlay">
          <div className="drop-overlay-box">Drop photo to convert into stained glass</div>
        </div>
      )}

      {toast && (
        <div className="studio-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
