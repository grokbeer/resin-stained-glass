import React from 'react';
import { AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';
import type {
  HangingLoopMode,
  PrintAnalysis,
  PrintConfig,
} from '../types/studio';

interface PrintPanelProps {
  printConfig: PrintConfig;
  analysis: PrintAnalysis | null;
  onUpdatePrint: (patch: Partial<PrintConfig>) => void;
  onCleanupTinyCells: () => void;
}

export const PrintPanel: React.FC<PrintPanelProps> = ({
  printConfig,
  analysis,
  onUpdatePrint,
  onCleanupTinyCells,
}) => {
  return (
    <div className="panel-stack">
      <section className="panel-section">
        <div className="section-head">
          <h2>Physical Dimensions</h2>
          {analysis && (
            <span
              className={`bed-status ${
                analysis.fitsStandardBed ? 'ok' : 'warn'
              }`}
            >
              {analysis.fitsStandardBed ? 'Fits 220mm bed' : 'Exceeds 220mm'}
            </span>
          )}
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-width-mm">Frame Width</label>
            <span className="mono-val">{printConfig.widthMm} mm</span>
          </div>
          <input
            id="slider-width-mm"
            type="range"
            min={70}
            max={260}
            step={5}
            value={printConfig.widthMm}
            onChange={(e) =>
              onUpdatePrint({ widthMm: Number(e.target.value) })
            }
          />
          {analysis && (
            <div className="sub-readout">
              Final print size:{' '}
              <strong>
                {analysis.widthMm.toFixed(1)} × {analysis.heightMm.toFixed(1)} ×{' '}
                {analysis.totalHeightMm.toFixed(1)} mm
              </strong>
            </div>
          )}
        </div>
      </section>

      <section className="panel-section">
        <div className="section-head">
          <h2>Lead Walls &amp; Pour Depth</h2>
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-lead-width">Inner Lead Width</label>
            <span className="mono-val">
              {printConfig.leadWidthMm.toFixed(1)} mm
            </span>
          </div>
          <input
            id="slider-lead-width"
            type="range"
            min={1.0}
            max={3.6}
            step={0.2}
            value={printConfig.leadWidthMm}
            onChange={(e) =>
              onUpdatePrint({ leadWidthMm: Number(e.target.value) })
            }
          />
          <div className="sub-readout">
            Recommended ≥ 1.6 mm (4 walls with a 0.4 mm nozzle) to prevent resin
            seepage.
          </div>
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-border-width">Outer Frame Border</label>
            <span className="mono-val">
              {printConfig.borderWidthMm.toFixed(1)} mm
            </span>
          </div>
          <input
            id="slider-border-width"
            type="range"
            min={1.8}
            max={7.0}
            step={0.2}
            value={printConfig.borderWidthMm}
            onChange={(e) =>
              onUpdatePrint({ borderWidthMm: Number(e.target.value) })
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-wall-height">Pour Depth (Wall Height)</label>
            <span className="mono-val">
              {printConfig.wallHeightMm.toFixed(1)} mm
            </span>
          </div>
          <input
            id="slider-wall-height"
            type="range"
            min={2.0}
            max={7.0}
            step={0.5}
            value={printConfig.wallHeightMm}
            onChange={(e) =>
              onUpdatePrint({ wallHeightMm: Number(e.target.value) })
            }
          />
        </div>

        <div className="control-group">
          <div className="control-label">
            <label htmlFor="slider-corner-fillet">Inner Corner Rounding</label>
            <span className="mono-val">
              {printConfig.cornerFilletMm.toFixed(1)} mm
            </span>
          </div>
          <input
            id="slider-corner-fillet"
            type="range"
            min={0}
            max={1.4}
            step={0.1}
            value={printConfig.cornerFilletMm}
            onChange={(e) =>
              onUpdatePrint({ cornerFilletMm: Number(e.target.value) })
            }
          />
          <div className="sub-readout">
            Gentle inner fillets help resin flow cleanly into corners without
            trapping bubbles.
          </div>
        </div>
      </section>

      <section className="panel-section">
        <div className="section-head">
          <h2>Hanging Loop &amp; Base</h2>
        </div>

        <div className="control-group">
          <div className="control-label">
            <span>Hanging Eyelets</span>
          </div>
          <div className="segmented-3">
            {(
              [
                { id: 'none', label: 'None' },
                { id: 'single', label: 'Top Loop' },
                { id: 'dual', label: 'Dual Loops' },
              ] as Array<{ id: HangingLoopMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                id={`loop-mode-${opt.id}`}
                className={`seg-opt ${
                  printConfig.hangingLoop === opt.id ? 'active' : ''
                }`}
                onClick={() => onUpdatePrint({ hangingLoop: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {printConfig.hangingLoop !== 'none' && (
          <div className="control-group">
            <div className="control-label">
              <label htmlFor="slider-loop-hole">Eyelet Hole Diameter</label>
              <span className="mono-val">
                {printConfig.loopHoleMm.toFixed(1)} mm
              </span>
            </div>
            <input
              id="slider-loop-hole"
              type="range"
              min={2.5}
              max={7.0}
              step={0.5}
              value={printConfig.loopHoleMm}
              onChange={(e) =>
                onUpdatePrint({ loopHoleMm: Number(e.target.value) })
              }
            />
          </div>
        )}

        <div className="control-group">
          <div className="control-label">
            <span>Bottom Backing</span>
          </div>
          <div className="segmented-3">
            {[
              { val: 0, label: 'Open (Tape)' },
              { val: 0.4, label: '0.4mm Base' },
              { val: 0.6, label: '0.6mm Base' },
            ].map((opt) => (
              <button
                key={opt.val}
                type="button"
                className={`seg-opt ${
                  Math.abs(printConfig.baseLayerMm - opt.val) < 0.05
                    ? 'active'
                    : ''
                }`}
                onClick={() => onUpdatePrint({ baseLayerMm: opt.val })}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="sub-readout">
            {printConfig.baseLayerMm === 0
              ? 'Open bottom: press frame onto silicone mat or packing tape for glass-clear glossy finish.'
              : 'Solid base: print first layers in clear/natural filament, then swap to black for lead walls.'}
          </div>
        </div>
      </section>

      {/* Printability & Material Summary */}
      {analysis && (
        <section className="panel-section">
          <div className="section-head">
            <h2>Print &amp; Pour Summary</h2>
          </div>

          <div className="stats-grid">
            <div className="stat-cell">
              <span className="stat-label">Cavities</span>
              <span className="stat-val">{analysis.cavities.length}</span>
            </div>
            <div className="stat-cell">
              <span className="stat-label">PLA Estimate</span>
              <span className="stat-val">
                {analysis.estimatedFilamentGrams.toFixed(1)} g
              </span>
            </div>
            <div className="stat-cell">
              <span className="stat-label">Exact Resin</span>
              <span className="stat-val">
                {analysis.totalResinMl.toFixed(1)} mL
              </span>
            </div>
            <div className="stat-cell">
              <span className="stat-label">Mix w/ +15%</span>
              <span className="stat-val">
                {(analysis.totalResinMl * 1.15).toFixed(1)} mL
              </span>
            </div>
          </div>

          {analysis.tinyCavityCount > 0 || analysis.collapsedSegmentCount > 0 ? (
            <div className="print-alert warn">
              <AlertTriangle size={15} />
              <div className="alert-body">
                <span>
                  {analysis.collapsedSegmentCount > 0
                    ? `${analysis.collapsedSegmentCount} segment(s) are narrower than your lead wall and will print solid. `
                    : ''}
                  {analysis.tinyCavityCount > 0
                    ? `${analysis.tinyCavityCount} cavity(s) are under 12 mm² (use a toothpick or merge them).`
                    : ''}
                </span>
                <button
                  type="button"
                  className="text-action-btn"
                  onClick={onCleanupTinyCells}
                >
                  <Sparkles size={13} />
                  <span>Auto-merge small cells</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="print-alert ok">
              <CheckCircle2 size={15} />
              <span>
                All {analysis.cavities.length} cavities are cleanly separated
                and easy to pour!
              </span>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
