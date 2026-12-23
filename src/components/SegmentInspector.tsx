import React from 'react';
import { Combine, Sparkles, X } from 'lucide-react';
import type {
  PrintAnalysis,
  ResinColor,
  Segment,
} from '../types/studio';
import {
  deltaE,
  getContrastTextColor,
  rgbToHex,
  suggestColorsForSegment,
} from '../engine/color';

interface SegmentInspectorProps {
  segment: Segment;
  allSegments: Segment[];
  palette: ResinColor[];
  analysis: PrintAnalysis | null;
  onAssignColor: (segmentId: number, colorId: string) => void;
  onMergeWithClosestNeighbor: (segmentId: number, neighborId: number) => void;
  onClose: () => void;
}

export const SegmentInspector: React.FC<SegmentInspectorProps> = ({
  segment,
  allSegments,
  palette,
  analysis,
  onAssignColor,
  onMergeWithClosestNeighbor,
  onClose,
}) => {
  const suggestions = suggestColorsForSegment(segment, allSegments, palette, 4);
  const photoHex = rgbToHex(segment.photoRgb);

  // Sum physical area & volume for this segment's cavity/cavities
  const cavities =
    analysis?.cavities.filter((c) => c.segmentId === segment.id) ?? [];
  const areaMm2 = cavities.reduce((s, c) => s + c.areaMm2, 0);
  const volumeMl = cavities.reduce((s, c) => s + c.volumeMl, 0);

  // Find closest-color adjacent neighbor for one-click merge
  let closestNeighborId: number | null = null;
  if (segment.neighbors.length > 0) {
    const segMap = new Map(allSegments.map((s) => [s.id, s]));
    let bestDist = Infinity;
    for (const nid of segment.neighbors) {
      const n = segMap.get(nid);
      if (!n) continue;
      const d = deltaE(segment.photoLab, n.photoLab);
      if (d < bestDist) {
        bestDist = d;
        closestNeighborId = nid;
      }
    }
  }

  return (
    <div className="segment-inspector" role="region" aria-label="Selected pane colour suggestions">
      <div className="inspector-lead">
        <div
          className="photo-origin-swatch"
          style={{ backgroundColor: photoHex }}
          title={`Original photo average colour: ${photoHex}`}
        />
        <div className="inspector-meta">
          <div className="inspector-title">
            <strong>Pane #{segment.id}</strong>
            <span className="mono-pill">
              {areaMm2 > 0 ? `${areaMm2.toFixed(0)} mm²` : 'Solid wall'}
            </span>
            {volumeMl > 0 && (
              <span className="mono-pill">{volumeMl.toFixed(2)} mL</span>
            )}
          </div>
          <span className="inspector-sub">
            <Sparkles size={12} /> Suggested available resin colours:
          </span>
        </div>
      </div>

      <div className="suggestion-chips">
        {suggestions.map((sug) => {
          const isCurrent = segment.colorId === sug.color.id;
          return (
            <button
              key={sug.color.id}
              type="button"
              className={`suggestion-chip ${isCurrent ? 'active' : ''}`}
              onClick={() => onAssignColor(segment.id, sug.color.id)}
              title={`${sug.color.name} — ${sug.reason} (${sug.matchScore}% match)`}
            >
              <span
                className="chip-swatch"
                style={{
                  backgroundColor: sug.color.hex,
                  color: getContrastTextColor(sug.color.hex),
                }}
              >
                {sug.matchScore}%
              </span>
              <span className="chip-text">
                <span className="chip-name">{sug.color.name}</span>
                <span className="chip-reason">
                  {sug.matchesNeighbor ? 'Matches neighbour' : sug.reason}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="inspector-actions">
        {closestNeighborId !== null && (
          <button
            type="button"
            className="btn-subtle-sm"
            onClick={() =>
              onMergeWithClosestNeighbor(segment.id, closestNeighborId!)
            }
            title="Merge this pane into its closest-colour neighbour"
          >
            <Combine size={13} />
            <span>Merge</span>
          </button>
        )}
        <button
          type="button"
          className="btn-icon-sm"
          onClick={onClose}
          aria-label="Close pane inspector"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
};
