import React, { useState } from 'react';
import {
  Check,
  Droplets,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type {
  PrintAnalysis,
  ResinColor,
  ResinFinish,
} from '../types/studio';
import { getContrastTextColor, PALETTE_PRESETS } from '../engine/color';

interface ColorPanelProps {
  palette: ResinColor[];
  activePresetId: string;
  activeBrushColorId: string;
  separateNeighbors: boolean;
  colorVibrancy: number;
  analysis: PrintAnalysis | null;
  highlightedColorId: string | null;
  onSelectPreset: (presetId: string) => void;
  onSelectBrushColor: (colorId: string) => void;
  onToggleColorAvailable: (colorId: string) => void;
  onAddCustomColor: (name: string, hex: string, finish: ResinFinish) => void;
  onDeleteCustomColor: (colorId: string) => void;
  onSuggestFromShelf: (count: number) => void;
  onExtractPhotoPalette: (count: number) => void;
  onAutoColorAll: () => void;
  onToggleSeparateNeighbors: (val: boolean) => void;
  onColorVibrancyChange: (val: number) => void;
  onHighlightColor: (colorId: string | null) => void;
  onSwapColorGlobally: (fromColorId: string, toColorId: string) => void;
}

export const ColorPanel: React.FC<ColorPanelProps> = ({
  palette,
  activePresetId,
  activeBrushColorId,
  separateNeighbors,
  colorVibrancy,
  analysis,
  highlightedColorId,
  onSelectPreset,
  onSelectBrushColor,
  onToggleColorAvailable,
  onAddCustomColor,
  onDeleteCustomColor,
  onSuggestFromShelf,
  onExtractPhotoPalette,
  onAutoColorAll,
  onToggleSeparateNeighbors,
  onColorVibrancyChange,
  onHighlightColor,
  onSwapColorGlobally,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newHex, setNewHex] = useState('#2b9eb3');
  const [newFinish, setNewFinish] = useState<ResinFinish>('transparent');
  const [suggestCount, setSuggestCount] = useState(7);
  const [swappingColorId, setSwappingColorId] = useState<string | null>(null);

  const enabledColors = palette.filter((c) => c.enabled);
  const paletteMap = new Map(palette.map((c) => [c.id, c]));

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newName.trim() || `Custom ${newHex.toUpperCase()}`;
    onAddCustomColor(label, newHex, newFinish);
    setNewName('');
    setShowAddForm(false);
  };

  return (
    <div className="panel-stack">
      {/* Smart Colour Suggestions */}
      <section className="panel-section">
        <div className="section-head">
          <h2>Colour Assistant</h2>
          <span className="meta-tag">{enabledColors.length} available</span>
        </div>

        <div className="assistant-box">
          <div className="control-label">
            <label htmlFor="slider-color-vibrancy">Stained-Glass Vibrancy</label>
            <span className="mono-val">{Math.round(colorVibrancy * 100)}%</span>
          </div>
          <input
            id="slider-color-vibrancy"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={colorVibrancy}
            onChange={(e) => onColorVibrancyChange(Number(e.target.value))}
          />

          <div className="control-label" style={{ marginTop: 4 }}>
            <label htmlFor="slider-suggest-count">Target Resin Cups</label>
            <span className="mono-val">{suggestCount} colours</span>
          </div>
          <input
            id="slider-suggest-count"
            type="range"
            min={3}
            max={Math.min(14, Math.max(6, palette.length))}
            step={1}
            value={suggestCount}
            onChange={(e) => setSuggestCount(Number(e.target.value))}
          />

          <div className="assistant-buttons">
            <button
              type="button"
              id="btn-suggest-shelf"
              className="btn-secondary full-w"
              onClick={() => onSuggestFromShelf(suggestCount)}
              title="Pick the best subset of your available resin dyes for this photo"
            >
              <Sparkles size={14} />
              <span>Suggest Best {suggestCount} from Shelf</span>
            </button>

            <button
              type="button"
              id="btn-extract-photo-mix"
              className="btn-secondary full-w"
              onClick={() => onExtractPhotoPalette(suggestCount)}
              title="Extract custom mixed resin colours directly from the photo"
            >
              <Wand2 size={14} />
              <span>Extract {suggestCount} Custom Mixes</span>
            </button>
          </div>

          <div className="assistant-footer">
            <label className="checkbox-row" htmlFor="chk-separate-neighbors">
              <input
                id="chk-separate-neighbors"
                type="checkbox"
                checked={separateNeighbors}
                onChange={(e) => onToggleSeparateNeighbors(e.target.checked)}
              />
              <span>Avoid matching neighbour colours</span>
            </label>
            <button
              type="button"
              id="btn-auto-color"
              className="btn-accent-outline"
              onClick={onAutoColorAll}
            >
              Auto-Match
            </button>
          </div>
        </div>
      </section>

      {/* Available Resin Dye Shelf */}
      <section className="panel-section">
        <div className="section-head">
          <h2>My Available Resin Colours</h2>
          <button
            type="button"
            id="btn-open-add-color"
            className="text-action-btn"
            onClick={() => setShowAddForm((v) => !v)}
          >
            <Plus size={14} />
            <span>Add</span>
          </button>
        </div>

        <div className="preset-select-wrap">
          <select
            id="select-palette-preset"
            aria-label="Resin dye starter kit preset"
            value={activePresetId}
            onChange={(e) => onSelectPreset(e.target.value)}
          >
            {PALETTE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {activePresetId === 'custom-extracted' && (
              <option value="custom-extracted">Extracted Photo Mix</option>
            )}
          </select>
        </div>

        <p className="section-hint">
          Click a colour to paint with it. Toggle the checkmark to mark which
          dyes you have on hand.
        </p>

        {showAddForm && (
          <form className="add-color-form" onSubmit={handleAddSubmit}>
            <div className="add-color-row">
              <input
                type="color"
                aria-label="Pick resin colour"
                value={newHex}
                onChange={(e) => setNewHex(e.target.value)}
                className="color-picker-input"
              />
              <input
                type="text"
                placeholder="Dye name (e.g. Jade Mist)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="text-input"
              />
            </div>
            <div className="add-color-row">
              <select
                value={newFinish}
                onChange={(e) => setNewFinish(e.target.value as ResinFinish)}
                className="select-sm"
                aria-label="Resin finish opacity"
              >
                <option value="transparent">Transparent dye</option>
                <option value="translucent">Translucent mica</option>
                <option value="opaque">Opaque pigment</option>
              </select>
              <button type="submit" className="btn-primary-sm">
                Add Dye
              </button>
            </div>
          </form>
        )}

        <div className="swatch-shelf">
          {palette.map((clr) => {
            const isBrush = activeBrushColorId === clr.id;
            const contrast = getContrastTextColor(clr.hex);
            return (
              <div
                key={clr.id}
                className={`shelf-item ${isBrush ? 'is-brush' : ''} ${
                  !clr.enabled ? 'is-disabled' : ''
                }`}
              >
                <button
                  type="button"
                  className="shelf-swatch"
                  style={{ backgroundColor: clr.hex, color: contrast }}
                  onClick={() => onSelectBrushColor(clr.id)}
                  title={`${clr.name} (${clr.finish}) — Click to use as paint brush`}
                >
                  {isBrush && <span className="brush-dot" />}
                </button>
                <div className="shelf-info">
                  <button
                    type="button"
                    className="shelf-name"
                    onClick={() => onSelectBrushColor(clr.id)}
                  >
                    {clr.name}
                  </button>
                  <div className="shelf-controls">
                    <button
                      type="button"
                      className={`avail-toggle ${clr.enabled ? 'on' : ''}`}
                      onClick={() => onToggleColorAvailable(clr.id)}
                      title={
                        clr.enabled
                          ? 'Available for auto-suggestions (click to disable)'
                          : 'Disabled (click to make available)'
                      }
                      aria-label={`Toggle ${clr.name} availability`}
                    >
                      <Check size={11} />
                    </button>
                    {clr.isCustom && (
                      <button
                        type="button"
                        className="delete-color-btn"
                        onClick={() => onDeleteCustomColor(clr.id)}
                        title="Remove custom colour"
                        aria-label={`Delete ${clr.name}`}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Resin Mixing Recipe */}
      {analysis && analysis.resinByColor.length > 0 && (
        <section className="panel-section">
          <div className="section-head">
            <h2>Resin Mixing Recipe</h2>
            <span className="meta-tag">
              <Droplets size={12} /> {analysis.totalResinMl.toFixed(1)} mL
            </span>
          </div>
          <p className="section-hint">
            Hover to locate panes on canvas. Click Swap to recolour all matching
            panes at once.
          </p>

          <div className="recipe-list">
            {analysis.resinByColor.map((row, idx) => {
              const clr = paletteMap.get(row.colorId);
              if (!clr) return null;
              const isSwapping = swappingColorId === row.colorId;
              const isHighlighted = highlightedColorId === row.colorId;
              return (
                <div
                  key={row.colorId}
                  className={`recipe-row-wrap ${isHighlighted ? 'highlighted' : ''}`}
                  onMouseEnter={() => onHighlightColor(row.colorId)}
                  onMouseLeave={() => onHighlightColor(null)}
                >
                  <div className="recipe-row">
                    <span
                      className="recipe-badge"
                      style={{
                        backgroundColor: clr.hex,
                        color: getContrastTextColor(clr.hex),
                      }}
                    >
                      {idx + 1}
                    </span>
                    <div className="recipe-text">
                      <span className="recipe-name">{clr.name}</span>
                      <span className="recipe-sub">
                        {row.segmentCount} {row.segmentCount === 1 ? 'cell' : 'cells'} ·{' '}
                        {row.volumeMl.toFixed(1)} mL
                      </span>
                    </div>
                    <button
                      type="button"
                      className="swap-btn"
                      onClick={() =>
                        setSwappingColorId(isSwapping ? null : row.colorId)
                      }
                    >
                      {isSwapping ? 'Close' : 'Swap'}
                    </button>
                  </div>

                  {isSwapping && (
                    <div className="swap-picker">
                      {enabledColors
                        .filter((c) => c.id !== row.colorId)
                        .map((cand) => (
                          <button
                            key={cand.id}
                            type="button"
                            className="swap-dot"
                            style={{ backgroundColor: cand.hex }}
                            title={`Replace all ${clr.name} with ${cand.name}`}
                            onClick={() => {
                              onSwapColorGlobally(row.colorId, cand.id);
                              setSwappingColorId(null);
                            }}
                          />
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
