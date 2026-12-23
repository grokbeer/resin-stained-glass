import React from 'react';
import { RefreshCw, Scissors, Sparkles } from 'lucide-react';
import type {
  FrameShape,
  SegmentationConfig,
  SegmentStyle,
} from '../types/studio';
import { FRAME_LIST, STYLE_LIST } from '../engine/segmenters';

interface StylePanelProps {
  config: SegmentationConfig;
  segmentCountActual: number;
  thumbnails: Partial<Record<SegmentStyle, string>>;
  onUpdateConfig: (patch: Partial<SegmentationConfig>) => void;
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
  thumbnails,
  onUpdateConfig,
  onCleanupTinyCells,
}) => {
  const pourDifficulty =
    segmentCountActual <= 55
      ? 'Relaxed pour'
      : segmentCountActual <= 115
      ? 'Balanced detail'
      : 'Fine pipette detail';

  return (
    <div className="panel-stack">
      <section className="panel-section">
        <div className="section-head">
          <h2>Try Segment Shapes</h2>
          <span className="meta-tag">{segmentCountActual} panes</span>
        </div>
        <p className="section-hint">
          Preview how your photo looks in different leaded-glass styles. Click any
          tile to switch instantly.
        </p>

        <div className="style-grid">
          {STYLE_LIST.map((item) => {
            const active = config.style === item.id;
            const thumb = thumbnails[item.id];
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
            min={18}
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
            <label htmlFor="slider-edge-influence">Follow Photo Edges</label>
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
            <label htmlFor="slider-smoothness">Lead Line Smoothness</label>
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
            title="Try another random layout variation"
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
            Use the <strong>Merge</strong> and <strong>Split</strong> tools above
            the canvas anytime to hand-sculpt individual lead lines.
          </span>
        </div>
      </section>
    </div>
  );
};
