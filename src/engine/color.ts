import type {
  ColorSuggestion,
  Lab,
  PalettePreset,
  ResinColor,
  ResinFinish,
  RGB,
  Segment,
} from '../types/studio';

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Convert sRGB (0-255) to CIE L*a*b* (D65) for perceptually accurate resin colour matching */
export function rgbToLab({ r, g, b }: RGB): Lab {
  let rl = r / 255;
  let gl = g / 255;
  let bl = b / 255;

  rl = rl > 0.04045 ? Math.pow((rl + 0.055) / 1.055, 2.4) : rl / 12.92;
  gl = gl > 0.04045 ? Math.pow((gl + 0.055) / 1.055, 2.4) : gl / 12.92;
  bl = bl > 0.04045 ? Math.pow((bl + 0.055) / 1.055, 2.4) : bl / 12.92;

  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) =>
    t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;

  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/** Perceptual colour distance (CIEDE2000-weighted approximation, fast & hue-sensitive) */
export function deltaE(c1: Lab, c2: Lab): number {
  const dL = c1.l - c2.l;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  const c1Chroma = Math.sqrt(c1.a * c1.a + c1.b * c1.b);
  const c2Chroma = Math.sqrt(c2.a * c2.a + c2.b * c2.b);
  const dC = c1Chroma - c2Chroma;
  const dHSq = Math.max(0, da * da + db * db - dC * dC);
  const sC = 1 + 0.045 * ((c1Chroma + c2Chroma) * 0.5);
  const sH = 1 + 0.015 * ((c1Chroma + c2Chroma) * 0.5);
  return Math.sqrt(
    dL * dL + (dC / sC) * (dC / sC) + dHSq / (sH * sH)
  );
}

export function createResinColor(
  name: string,
  hex: string,
  finish: ResinFinish = 'transparent',
  enabled = true,
  isCustom = false,
  id?: string
): ResinColor {
  const rgb = hexToRgb(hex);
  const lab = rgbToLab(rgb);
  return {
    id: id ?? `clr-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${hex.slice(1)}`,
    name,
    hex: hex.toUpperCase(),
    rgb,
    lab,
    finish,
    enabled,
    isCustom,
  };
}

export const PALETTE_PRESETS: PalettePreset[] = [
  {
    id: 'cathedral-16',
    name: 'Classic Cathedral (16)',
    description: 'Balanced stained-glass resin dye kit covering rich primaries, earth tones, and clear glass',
    colors: [
      { name: 'Ruby Red', hex: '#C62828', finish: 'transparent' },
      { name: 'Poppy Flame', hex: '#EA5225', finish: 'transparent' },
      { name: 'Amber Honey', hex: '#E09124', finish: 'transparent' },
      { name: 'Sunlit Gold', hex: '#EFC84A', finish: 'transparent' },
      { name: 'Olive Moss', hex: '#687C36', finish: 'transparent' },
      { name: 'Emerald Leaf', hex: '#227D49', finish: 'transparent' },
      { name: 'Peacock Teal', hex: '#147F8A', finish: 'transparent' },
      { name: 'Kingfisher Cyan', hex: '#25A0C4', finish: 'transparent' },
      { name: 'Cobalt Sky', hex: '#2660A4', finish: 'transparent' },
      { name: 'Midnight Indigo', hex: '#1E315C', finish: 'transparent' },
      { name: 'Amethyst Plum', hex: '#7C418A', finish: 'transparent' },
      { name: 'Blossom Rose', hex: '#DF95A4', finish: 'translucent' },
      { name: 'Warm Sienna', hex: '#9A542E', finish: 'transparent' },
      { name: 'Smoky Bark', hex: '#504238', finish: 'translucent' },
      { name: 'Frosted Opal', hex: '#EAE5DA', finish: 'translucent' },
      { name: 'Clear Crystal', hex: '#D8E3E8', finish: 'transparent' },
    ],
  },
  {
    id: 'primary-mixers-8',
    name: 'Starter UV Dye Kit (8)',
    description: 'Compact 8-bottle starter alcohol ink / UV resin pigment set',
    colors: [
      { name: 'Crimson', hex: '#D12E2E', finish: 'transparent' },
      { name: 'Tangerine', hex: '#EA7324', finish: 'transparent' },
      { name: 'Lemon Yellow', hex: '#F0C93B', finish: 'transparent' },
      { name: 'Forest Green', hex: '#28824B', finish: 'transparent' },
      { name: 'Sapphire Blue', hex: '#2265B0', finish: 'transparent' },
      { name: 'Violet', hex: '#7A3E9D', finish: 'transparent' },
      { name: 'Coffee Brown', hex: '#78482B', finish: 'transparent' },
      { name: 'Pearl White', hex: '#EDEAE2', finish: 'translucent' },
    ],
  },
  {
    id: 'botanical-10',
    name: 'Botanical & Garden (10)',
    description: 'Warm petals, sunlit greens, terracotta, and sky blues',
    colors: [
      { name: 'Scarlet Petal', hex: '#D72B2B', finish: 'transparent' },
      { name: 'Marigold', hex: '#F0751F', finish: 'transparent' },
      { name: 'Buttercup', hex: '#F3C73E', finish: 'transparent' },
      { name: 'Blush Pink', hex: '#E48DA0', finish: 'translucent' },
      { name: 'Chartreuse', hex: '#88A636', finish: 'transparent' },
      { name: 'Leaf Emerald', hex: '#2E7D3F', finish: 'transparent' },
      { name: 'Pine Shadow', hex: '#1D4D33', finish: 'transparent' },
      { name: 'Cerulean Sky', hex: '#2C72B8', finish: 'transparent' },
      { name: 'Cedar Bark', hex: '#70492E', finish: 'translucent' },
      { name: 'Cream Silk', hex: '#F2EBDC', finish: 'translucent' },
    ],
  },
  {
    id: 'alpine-sunset-10',
    name: 'Alpine & Ocean (10)',
    description: 'Glacial teals, twilight blues, warm coral clouds, and stone neutrals',
    colors: [
      { name: 'Sunset Coral', hex: '#E8734A', finish: 'transparent' },
      { name: 'Golden Hour', hex: '#F0B14A', finish: 'transparent' },
      { name: 'Rose Dusk', hex: '#C67B88', finish: 'translucent' },
      { name: 'Glacial Teal', hex: '#146E78', finish: 'transparent' },
      { name: 'Lagoon Aqua', hex: '#389EA6', finish: 'transparent' },
      { name: 'Deep Fjord', hex: '#183C52', finish: 'transparent' },
      { name: 'Evergreen', hex: '#224732', finish: 'transparent' },
      { name: 'Slate Granite', hex: '#6F7278', finish: 'translucent' },
      { name: 'Snow Drift', hex: '#ECEAE6', finish: 'opaque' },
      { name: 'Obsidian Pine', hex: '#232B29', finish: 'translucent' },
    ],
  },
  {
    id: 'pastel-suncatcher-10',
    name: 'Soft Suncatcher Pastels (10)',
    description: 'Airy translucent tints ideal for bright window suncatchers',
    colors: [
      { name: 'Peach Glass', hex: '#F3A886', finish: 'translucent' },
      { name: 'Honey Mist', hex: '#F4D47A', finish: 'translucent' },
      { name: 'Rose Quartz', hex: '#E89EB0', finish: 'translucent' },
      { name: 'Lavender Veil', hex: '#B493CF', finish: 'translucent' },
      { name: 'Sky Mist', hex: '#7FB7E0', finish: 'translucent' },
      { name: 'Seafoam', hex: '#6EC2B5', finish: 'translucent' },
      { name: 'Sage Leaf', hex: '#88B480', finish: 'translucent' },
      { name: 'Warm Sand', hex: '#D8B78E', finish: 'translucent' },
      { name: 'Driftwood', hex: '#8C705E', finish: 'translucent' },
      { name: 'Milk Glass', hex: '#F5F2EB', finish: 'opaque' },
    ],
  },
];

export function buildPaletteFromPreset(presetId: string): ResinColor[] {
  const preset =
    PALETTE_PRESETS.find((p) => p.id === presetId) ?? PALETTE_PRESETS[0];
  return preset.colors.map((c, idx) =>
    createResinColor(c.name, c.hex, c.finish, true, false, `${preset.id}-${idx}`)
  );
}

/**
 * Find the closest enabled resin colour for a target Lab value.
 */
export function findClosestColor(
  targetLab: Lab,
  palette: ResinColor[]
): ResinColor {
  const enabled = palette.filter((c) => c.enabled);
  const candidates = enabled.length > 0 ? enabled : palette;
  let best = candidates[0];
  let bestDist = Infinity;
  for (const color of candidates) {
    const d = deltaE(targetLab, color.lab);
    if (d < bestDist) {
      bestDist = d;
      best = color;
    }
  }
  return best;
}

/**
 * Rank top N suggested available resin colours for a single segment,
 * taking into account both perceptual closeness to the photo AND contrast with neighbors.
 */
export function suggestColorsForSegment(
  segment: Segment,
  allSegments: Segment[],
  palette: ResinColor[],
  maxSuggestions = 4
): ColorSuggestion[] {
  const enabled = palette.filter((c) => c.enabled);
  const candidates = enabled.length > 0 ? enabled : palette;
  const segMap = new Map<number, Segment>();
  for (const s of allSegments) segMap.set(s.id, s);

  const neighborColors = new Set<string>();
  for (const nid of segment.neighbors) {
    const n = segMap.get(nid);
    if (n) neighborColors.add(n.colorId);
  }

  const scored = candidates.map((color) => {
    const dE = deltaE(segment.photoLab, color.lab);
    const matchesNeighbor = neighborColors.has(color.id);
    const matchScore = Math.max(0, Math.min(100, Math.round(100 - dE * 1.45)));
    return {
      color,
      deltaE: dE,
      matchScore,
      matchesNeighbor,
      rankScore: dE + (matchesNeighbor ? 10 : 0),
    };
  });

  // Always include the absolute closest photo match first, plus high-contrast neighbor-safe options
  scored.sort((a, b) => a.deltaE - b.deltaE);
  const closest = scored[0];
  const byContrast = [...scored].sort((a, b) => a.rankScore - b.rankScore);

  const picked: typeof scored = [];
  const seen = new Set<string>();
  if (closest) {
    picked.push(closest);
    seen.add(closest.color.id);
  }
  for (const item of byContrast) {
    if (picked.length >= maxSuggestions) break;
    if (!seen.has(item.color.id)) {
      picked.push(item);
      seen.add(item.color.id);
    }
  }

  return picked.map((item, idx) => {
    let reason = 'Good alternative';
    if (idx === 0 && !item.matchesNeighbor) {
      reason = 'Closest photo match';
    } else if (idx === 0 && item.matchesNeighbor) {
      reason = 'Closest match (same as neighbour)';
    } else if (!item.matchesNeighbor && closest?.matchesNeighbor) {
      reason = 'Contrasts with neighbours';
    } else if (item.matchScore >= 75) {
      reason = 'Close tone';
    }
    return {
      color: item.color,
      deltaE: item.deltaE,
      matchScore: item.matchScore,
      matchesNeighbor: item.matchesNeighbor,
      reason,
    };
  });
}

/**
 * Auto-assign available resin colours to all segments.
 * When `separateNeighbors` is true, nudges adjacent segments that would share the
 * same colour to take a close secondary colour if within a sensible perceptual threshold.
 */
export function autoColorSegments(
  segments: Segment[],
  palette: ResinColor[],
  separateNeighbors: boolean
): Segment[] {
  const enabled = palette.filter((c) => c.enabled);
  const candidates = enabled.length > 0 ? enabled : palette;
  if (candidates.length === 0) return segments;

  // Initial perceptual match
  const assigned = new Map<number, string>();
  const rankedBySeg = new Map<number, Array<{ color: ResinColor; dE: number }>>();

  for (const seg of segments) {
    const ranked = candidates
      .map((color) => ({ color, dE: deltaE(seg.photoLab, color.lab) }))
      .sort((a, b) => a.dE - b.dE);
    rankedBySeg.set(seg.id, ranked);
    assigned.set(seg.id, ranked[0].color.id);
  }

  if (separateNeighbors && candidates.length >= 2) {
    // Greedy pass ordered by area descending (keep big focal panes truest, vary secondary adjacent panes)
    const ordered = [...segments].sort((a, b) => b.areaNorm - a.areaNorm);
    const confirmed = new Set<number>();

    for (const seg of ordered) {
      const ranked = rankedBySeg.get(seg.id)!;
      const bestDe = ranked[0].dE;
      const usedByNeighbors = new Set<string>();
      for (const nid of seg.neighbors) {
        if (confirmed.has(nid)) {
          const nc = assigned.get(nid);
          if (nc) usedByNeighbors.add(nc);
        }
      }

      if (usedByNeighbors.has(ranked[0].color.id)) {
        // Look for an alternative colour within a tasteful perceptual delta (+18 deltaE)
        const alt = ranked.find(
          (item) =>
            !usedByNeighbors.has(item.color.id) && item.dE <= bestDe + 18
        );
        if (alt) {
          assigned.set(seg.id, alt.color.id);
        }
      }
      confirmed.add(seg.id);
    }
  }

  return segments.map((seg) => ({
    ...seg,
    colorId: assigned.get(seg.id) ?? candidates[0].id,
  }));
}

/**
 * Recommend the best `targetCount` subset of the user's palette that best represents
 * the current photo segments (greedy facility-location / area-weighted coverage).
 */
export function suggestBestAvailableSubset(
  segments: Segment[],
  palette: ResinColor[],
  targetCount: number
): string[] {
  if (segments.length === 0 || palette.length === 0) {
    return palette.slice(0, targetCount).map((c) => c.id);
  }
  const k = Math.max(2, Math.min(targetCount, palette.length));
  // Precompute distances seg x palette
  const dists = segments.map((seg) =>
    palette.map((c) => deltaE(seg.photoLab, c.lab))
  );
  const chosenIndices: number[] = [];
  const currentBestDist = new Float64Array(segments.length).fill(Infinity);

  for (let step = 0; step < k; step++) {
    let bestColorIdx = -1;
    let bestTotalError = Infinity;

    for (let ci = 0; ci < palette.length; ci++) {
      if (chosenIndices.includes(ci)) continue;
      let totalErr = 0;
      for (let si = 0; si < segments.length; si++) {
        const d = Math.min(currentBestDist[si], dists[si][ci]);
        totalErr += d * segments[si].areaNorm;
      }
      if (totalErr < bestTotalError) {
        bestTotalError = totalErr;
        bestColorIdx = ci;
      }
    }

    if (bestColorIdx === -1) break;
    chosenIndices.push(bestColorIdx);
    for (let si = 0; si < segments.length; si++) {
      currentBestDist[si] = Math.min(
        currentBestDist[si],
        dists[si][bestColorIdx]
      );
    }
  }

  return chosenIndices.map((idx) => palette[idx].id);
}

/**
 * Extract `targetCount` custom mixed resin colours directly from the photo's segments
 * using area-weighted K-means++ in RGB/Lab space.
 */
export function extractCustomPaletteFromSegments(
  segments: Segment[],
  targetCount: number
): ResinColor[] {
  if (segments.length === 0) return [];
  const k = Math.max(2, Math.min(targetCount, segments.length));

  // K-means++ initialization
  const centers: RGB[] = [];
  const sorted = [...segments].sort((a, b) => b.areaNorm - a.areaNorm);
  centers.push({ ...sorted[0].photoRgb });

  while (centers.length < k) {
    let maxScore = -1;
    let bestSeg = sorted[0];
    for (const seg of segments) {
      let minDist = Infinity;
      for (const c of centers) {
        const d =
          (seg.photoRgb.r - c.r) ** 2 +
          (seg.photoRgb.g - c.g) ** 2 +
          (seg.photoRgb.b - c.b) ** 2;
        if (d < minDist) minDist = d;
      }
      const score = minDist * Math.sqrt(seg.areaNorm + 1e-6);
      if (score > maxScore) {
        maxScore = score;
        bestSeg = seg;
      }
    }
    centers.push({ ...bestSeg.photoRgb });
  }

  // 10 iterations of weighted K-means
  for (let iter = 0; iter < 10; iter++) {
    const sumR = new Float64Array(k);
    const sumG = new Float64Array(k);
    const sumB = new Float64Array(k);
    const sumW = new Float64Array(k);

    for (const seg of segments) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < k; i++) {
        const c = centers[i];
        const d =
          (seg.photoRgb.r - c.r) ** 2 +
          (seg.photoRgb.g - c.g) ** 2 +
          (seg.photoRgb.b - c.b) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const w = seg.areaNorm + 1e-5;
      sumR[bestIdx] += seg.photoRgb.r * w;
      sumG[bestIdx] += seg.photoRgb.g * w;
      sumB[bestIdx] += seg.photoRgb.b * w;
      sumW[bestIdx] += w;
    }

    for (let i = 0; i < k; i++) {
      if (sumW[i] > 0) {
        centers[i] = {
          r: Math.round(sumR[i] / sumW[i]),
          g: Math.round(sumG[i] / sumW[i]),
          b: Math.round(sumB[i] / sumW[i]),
        };
      }
    }
  }

  // Sort nicely by hue / lightness
  const named = centers.map((rgb, idx) => {
    const hex = rgbToHex(rgb);
    const lab = rgbToLab(rgb);
    const finish: ResinFinish = lab.l > 84 ? 'translucent' : 'transparent';
    return createResinColor(
      describeColorName(rgb, idx + 1),
      hex,
      finish,
      true,
      true,
      `photo-mix-${idx}-${hex.slice(1)}`
    );
  });

  return named.sort((a, b) => {
    const ha = Math.atan2(a.lab.b, a.lab.a);
    const hb = Math.atan2(b.lab.b, b.lab.a);
    return ha - hb;
  });
}

function describeColorName({ r, g, b }: RGB, fallbackIdx: number): string {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (s < 0.14) {
    if (l > 0.85) return 'Opal White';
    if (l > 0.58) return 'Silver Mist';
    if (l > 0.3) return 'Slate Smoke';
    return 'Deep Charcoal';
  }

  let h = 0;
  if (d !== 0) {
    if (max === r / 255) h = ((g - b) / 255 / d) % 6;
    else if (max === g / 255) h = (b - r) / 255 / d + 2;
    else h = (r - g) / 255 / d + 4;
    h = (h * 60 + 360) % 360;
  }

  const prefix = l < 0.3 ? 'Deep ' : l > 0.72 ? 'Light ' : '';
  if (h < 16 || h >= 342) return `${prefix}Ruby`;
  if (h < 38) return l < 0.45 ? 'Sienna' : `${prefix}Amber`;
  if (h < 64) return `${prefix}Gold`;
  if (h < 100) return `${prefix}Olive`;
  if (h < 155) return `${prefix}Emerald`;
  if (h < 192) return `${prefix}Teal`;
  if (h < 228) return `${prefix}Cerulean`;
  if (h < 265) return `${prefix}Cobalt`;
  if (h < 305) return `${prefix}Violet`;
  if (h < 342) return `${prefix}Rose`;
  return `Mix ${fallbackIdx}`;
}

export function getContrastTextColor(hex: string): '#1B1C1E' | '#FFFFFF' {
  const { r, g, b } = hexToRgb(hex);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 152 ? '#1B1C1E' : '#FFFFFF';
}
