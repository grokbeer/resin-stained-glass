import React from 'react';
import {
  Brush,
  Eraser,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
} from 'lucide-react';
import type {
  BackgroundColorMode,
  BackgroundStyle,
  FrameShape,
  SegmentationConfig,
  SegmentStyle,
  ToolMode,
} from '../types/studio';
import { BG_STYLE_LIST, FRAME_LIST, STYLE_LIST } from '../engine/segmenters';

interface StylePanelProps {
  config: SegmentationConfig;
  segmentCountActual: number;
  fgCountActual: number;
  bgCountActual: number;
  toolMode: ToolMode;
  hasMaskStrokes: boolean;
  styleThumbnails: Partial<Record<SegmentStyle, string>>;
  bgThumbnails: Partial<Record<BackgroundStyle, string>>;
  onUpdateConfig: (patch: Partial<SegmentationConfig>) => void;
  onToolModeChange: (tool: ToolMode) => void;
  onResetMaskStrokes: () => void;
  onCleanupTinyCells: () => void;
}

const FRAME_ICONS: Record<FrameShape, React.ReactNode> = {
  rect: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="5" width="18" height="14" rx="1.2" />
    </svg>
  ),
  arch: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M5 20V11a7 7 0 0 1 14 0v9H5Z" />
    </svg>
  ),
  circle: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="8.5" />
    </svg>
  ),
  oval: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
      <ellipse cx="12" cy="12" rx="6.5" ry="9" />
    </svg>
  ),
  hexagon: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
      <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
    </svg>
  ),
  square: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4.5" y="4.5" width="15" height="15" rx="1.2" />
    </svg>
  ),
};

export const StylePanel: React.FC<StylePanelProps> = ({
  config,
  segmentCountActual,
  fgCountActual,
  bgCountActual,
  toolMode,
  hasMaskStrokes,
  styleThumbnails,
  bgThumbnails,
  onUpdateConfig,
  onToolModeChange,
  onResetMaskStrokes,
  onCleanupTinyCells,
}) => {
  const isHybrid = config.style === 'hybrid';
  const wholePhotoStyles = STYLE_LIST.filter((s) => s.id !== 'hybrid');

  const pourDifficulty =
    segmentCountActual <= 60
      ? 'Relaxed pour'
      : segmentCountActual <= 115
      ? 'Balanced detail'
      : 'Fine pipette detail';

  return (
    <div className="panel-stack">
      {/* Composition Mode Toggle: Classic Subject+Backdrop vs Whole Photo */}
      <section className="panel-section">
        <div className="section-head">
          <h2>Composition Mode</h2>
          <span className="meta-tag">{segmentCountActual} panes</span>
        </div>

        <div className="segmented-2">
          <button
            type="button"
            id="mode-hybrid-subject"
            className={`seg-opt ${isHybrid ? 'active' : ''}`}
            onClick={() => onUpdateConfig({ style: 'hybrid' })}
          >
            Subject + Backdrop
          </button>
          <button
            type="button"
            id="mode-whole-photo"
            className={`seg-opt ${!isHybrid ? 'active' : ''}`}
            onClick={() =>
              onUpdateConfig({
                style: isHybrid ? 'organic' : config.style,
              })
            }
          >
            Whole Photo
          </button>
        </div>

        {isHybrid ? (
          <>
            <p className="section-hint">
              Curved, photo-faithful panes for your main subject (
              <strong>{fgCountActual}</strong>) framed by crisp geometric glass
              behind it (<strong>{bgCountActual}</strong>).
            </p>

            {/* Subject Silhouette Refinement */}
            <div className="subject-refine-box">
              <div className="control-label">
                <span>Subject Cutout</span>
                {hasMaskStrokes && (
                  <button
                    type="button"
                    id="btn-reset-mask"
                    className="text-action-btn"
                    onClick={onResetMaskStrokes}
                  >
                    <RotateCcw size={12} />
                    <span>Reset</span>
                  </button>
                )}
              </div>
              <div className="action-row">
                <button
                  type="button"
                  id="btn-mask-fg"
                  className={`btn-mask-tool ${
                    toolMode === 'mask-fg' ? 'active-fg' : ''
                  }`}
                  onClick={() =>
                    onToolModeChange(
                      toolMode === 'mask-fg' ? 'select' : 'mask-fg'
                    )
                  }
                  title="Paint over any subject area to keep it curved in the foreground"
                >
                  <Brush size={13} />
                  <span>+ Keep Subject</span>
                </button>
                <button
                  type="button"
                  id="btn-mask-bg"
                  className={`btn-mask-tool ${
                    toolMode === 'mask-bg' ? 'active-bg' : ''
                  }`}
                  onClick={() =>
                    onToolModeChange(
                      toolMode === 'mask-bg' ? 'select' : 'mask-bg'
                    )
                  }
                  title="Paint over background clutter to exclude it from the subject"
                >
                  <Eraser size={13} />
                  <span>− Background</span>
                </button>
              </div>
              <div className="control-group" style={{ marginTop: 4 }}>
                <div className="control-label">
                  <label htmlFor="slider-subject-bias">Auto-Cutout Tightness</label>
                  <span className="mono-val">
                    {Math.round(config.subjectBias * 100)}%
                  </span>
                </div>
                <input
                  id="slider-subject-bias"
                  type="range"
                  min={0.15}
                  max={0.85}
                  step={0.05}
                  value={config.subjectBias}
                  onChange={(e) =>
                    onUpdateConfig({ subjectBias: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            {/* Geometric Background Shapes Visual Gallery */}
            <div className="section-head" style={{ marginTop: 4 }}>
              <h2>Try Background Shapes</h2>
            </div>
            <div className="style-grid">
              {BG_STYLE_LIST.map((item) => {
                const active = config.backgroundStyle === item.id;
                const thumb = bgThumbnails[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    id={`bg-card-${item.id}`}
                    className={`style-card ${active ? 'active' : ''}`}
                    onClick={() =>
                      onUpdateConfig({ backgroundStyle: item.id })
                    }
                  >
                    <div className="style-thumb">
                      {thumb ? (
                        <img src={thumb} alt={`${item.name} preview`} />
                      ) : (
                        <div className="thumb-shimmer" />
                      )}
                    </div>
                    <div className="style-meta">
                      <span className="style-name">{item.name}</span>
                      <span className="style-tagline">{item.tagline}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Background Colour Treatment */}
            <div className="control-group" style={{ marginTop: 4 }}>
              <div className="control-label">
                <span>Background Colours</span>
              </div>
              <div className="segmented-3">
                {(
                  [
                    { id: 'photo', label: 'Photo' },
                    { id: 'contrast', label: 'Contrast' },
                    { id: 'light', label: 'Light Glass' },
                  ] as Array<{ id: BackgroundColorMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    id={`bg-color-mode-${opt.id}`}
                    className={`seg-opt ${
                      config.backgroundColorMode === opt.id ? 'active' : ''
                    }`}
                    onClick={() =>
                      onUpdateConfig({ backgroundColorMode: opt.id })
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="sub-readout">
                {config.backgroundColorMode === 'photo'
                  ? 'Matches your photo’s natural background tones using available resin.'
                  : config.backgroundColorMode === 'contrast'
                  ? 'Uses contrasting resin colours from your shelf so the subject pops.'
                  : 'Uses your lightest clear/opal dyes for a bright window suncatcher.'}
              </div>
            </div>
          </>
        ) : (
          <>
            <p className="section-hint">
              Applies one uniform stained-glass pattern across the entire photo.
            </p>
            <div className="style-grid">
              {wholePhotoStyles.map((item) => {
                const active = config.style === item.id;
                const thumb = styleThumbnails[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    id={`style-card-${item.id}`}
                    className={`style-card ${active ? 'active' : ''}`}
                    onClick={() => onUpdateConfig({ style: item.id })}
                  >
                    <div className="style-thumb">
                      {thumb ? (
                        <img src={thumb} alt={`${item.name} preview`} />
                      ) : (
                        <div className="thumb-shimmer" />
                      )}
                    </div>
                    <div className="style-meta">
                      <span className="style-name">{item.name}</span>
                      <span className="style-tagline">{item.tagline}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      <section className="panel-section">
        <div className="section-head">
          <h2>Outer Frame Silhouette</h2>
        </div>
        <div className="frame-grid">
          {FRAME_LIST.map((f) => (
            <button
              key={f.id}
              type="button"
              id={`frame-shape-${f.id}`}
              className={`frame-btn ${config.frameShape === f.id ? 'active' : ''}`}
              onClick={() => onUpdateConfig({ frameShape: f.id })}
            >
              {FRAME_ICONS[f.id]}
              <span>{f.name}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel-section">
        <div className="section-head">
          <h2>Segment Detail &amp; Flow</h2>
          <span className="meta-tag">{pourDifficulty}</span>
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-segment-count">Target Segments</label>
            <span className="mono-val">{config.segmentCount}</span>
          </div>
          <input
            id="slider-segment-count"
            type="range"
            min={24}
            max={175}
            step={1}
            value={config.segmentCount}
            onChange={(e) =>
              onUpdateConfig({ segmentCount: Number(e.target.value) })
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-edge-influence">
              {isHybrid ? 'Subject Detail Focus' : 'Follow Photo Edges'}
            </label>
            <span className="mono-val">
              {Math.round(config.edgeInfluence * 100)}%
            </span>
          </div>
          <input
            id="slider-edge-influence"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={config.edgeInfluence}
            onChange={(e) =>
              onUpdateConfig({ edgeInfluence: Number(e.target.value) })
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-smoothness">Curve Smoothness</label>
            <span className="mono-val">
              {Math.round(config.smoothness * 100)}%
            </span>
          </div>
          <input
            id="slider-smoothness"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={config.smoothness}
            onChange={(e) =>
              onUpdateConfig({ smoothness: Number(e.target.value) })
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-min-cell">Auto-Merge Tiny Slivers</label>
            <span className="mono-val">
              {(config.minCellAreaPct * 100).toFixed(1)}%
            </span>
          </div>
          <input
            id="slider-min-cell"
            type="range"
            min={0}
            max={0.014}
            step={0.001}
            value={config.minCellAreaPct}
            onChange={(e) =>
              onUpdateConfig({ minCellAreaPct: Number(e.target.value) })
            }
          />
        </div>

        <div className="action-row">
          <button
            type="button"
            id="btn-shuffle-seed"
            className="btn-secondary"
            onClick={() => onUpdateConfig({ seed: config.seed + 1 })}
            title="Try another layout variation"
          >
            <RefreshCw size={14} />
            <span>Try Variation</span>
          </button>
          <button
            type="button"
            id="btn-merge-tiny"
            className="btn-secondary"
            onClick={onCleanupTinyCells}
            title="Merge the smallest hard-to-pour cells into matching neighbours"
          >
            <Sparkles size={14} />
            <span>Simplify Small</span>
          </button>
        </div>

        <div className="craft-tip">
          <Scissors size={14} />
          <span>
            Use <strong>Merge</strong> and <strong>Split</strong> above the
            canvas anytime to hand-sculpt individual lead lines.
          </span>
        </div>
      </section>
    </div>
  );
};
