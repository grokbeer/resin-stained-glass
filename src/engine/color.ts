import type {
  BackgroundColorMode,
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
    name: 'Classic Cathedral (18)',
    description: 'Balanced stained-glass resin dye kit covering rich primaries, pet/earth tones, and clear glass',
    colors: [
      { name: 'Ruby Red', hex: '#C62828', finish: 'transparent' },
      { name: 'Poppy Flame', hex: '#EA5225', finish: 'transparent' },
      { name: 'Amber Honey', hex: '#E09124', finish: 'transparent' },
      { name: 'Sunlit Gold', hex: '#EFC84A', finish: 'transparent' },
      { name: 'Sage Eye', hex: '#7A9656', finish: 'transparent' },
      { name: 'Emerald Leaf', hex: '#227D49', finish: 'transparent' },
      { name: 'Peacock Teal', hex: '#147F8A', finish: 'transparent' },
      { name: 'Kingfisher Cyan', hex: '#25A0C4', finish: 'transparent' },
      { name: 'Cobalt Sky', hex: '#2660A4', finish: 'transparent' },
      { name: 'Midnight Indigo', hex: '#1E315C', finish: 'transparent' },
      { name: 'Amethyst Plum', hex: '#7C418A', finish: 'transparent' },
      { name: 'Blossom Rose', hex: '#DDA2A0', finish: 'translucent' },
      { name: 'Caramel Tan', hex: '#BC8A5A', finish: 'translucent' },
      { name: 'Warm Sienna', hex: '#8F5633', finish: 'transparent' },
      { name: 'Smoky Umber', hex: '#544338', finish: 'translucent' },
      { name: 'Deep Espresso', hex: '#2B2420', finish: 'opaque' },
      { name: 'Frosted Opal', hex: '#EAE5DA', finish: 'translucent' },
      { name: 'Clear Crystal', hex: '#D8E3E8', finish: 'transparent' },
    ],
  },
  {
    id: 'pet-portrait-14',
    name: 'Pet & Wildlife Portraits (16)',
    description: 'Natural fur/feather earth & grey tones, eye greens/ambers, nose charcoal, and luminous sky glass',
    colors: [
      { name: 'Cream Ivory', hex: '#ECE5D8', finish: 'translucent' },
      { name: 'Silver Pewter', hex: '#A5A096', finish: 'translucent' },
      { name: 'Soft Taupe', hex: '#8F8274', finish: 'translucent' },
      { name: 'Warm Sand', hex: '#D4B48C', finish: 'translucent' },
      { name: 'Caramel Fur', hex: '#B48352', finish: 'translucent' },
      { name: 'Russet Chestnut', hex: '#8B4D2B', finish: 'transparent' },
      { name: 'Tabby Umber', hex: '#634E3F', finish: 'translucent' },
      { name: 'Dark Espresso', hex: '#342A24', finish: 'opaque' },
      { name: 'Soft Blush', hex: '#D89E96', finish: 'translucent' },
      { name: 'Cat-Eye Sage', hex: '#7C9B58', finish: 'transparent' },
      { name: 'Amber Iris', hex: '#DE9B2A', finish: 'transparent' },
      { name: 'Forest Moss', hex: '#3D6E42', finish: 'transparent' },
      { name: 'Sky Glass', hex: '#6BA7D6', finish: 'transparent' },
      { name: 'Cobalt Accent', hex: '#2A5D9E', finish: 'transparent' },
      { name: 'Seafoam Clear', hex: '#8AC5BE', finish: 'transparent' },
      { name: 'Clear Crystal', hex: '#DEE7EC', finish: 'transparent' },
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
 * Compute stained-glass-enhanced CIELAB values for a list of segments:
 * Gently stretches overcast/flat photo contrast (L*) and boosts subtle natural hues (a*, b*)
 * so green eyes, blush inner ears, warm caramel fur, and dark noses map to lively resin dyes
 * instead of collapsing into dull grey-brown midtones.
 */
function computeEnhancedSegmentLabs(
  segments: Segment[],
  vibrancy: number
): Map<number, Lab> {
  const map = new Map<number, Lab>();
  if (segments.length === 0) return map;

  if (vibrancy <= 0.01) {
    for (const s of segments) map.set(s.id, s.photoLab);
    return map;
  }

  // Compute lightness distribution across foreground (or all segments if uniform)
  const fgSegs = segments.filter((s) => s.role === 'foreground');
  const refSegs = fgSegs.length >= 4 ? fgSegs : segments;
  const ls = refSegs.map((s) => s.photoLab.l).sort((a, b) => a - b);
  const pLow = ls[Math.floor(ls.length * 0.06)] ?? 15;
  const pHigh = ls[Math.min(ls.length - 1, Math.floor(ls.length * 0.94))] ?? 85;
  const span = Math.max(24, pHigh - pLow);

  const lBlend = vibrancy * 0.62;
  const chromaScale = 1 + vibrancy * 0.72;

  for (const s of segments) {
    const stretchedL = Math.max(
      8,
      Math.min(94, ((s.photoLab.l - pLow) / span) * 76 + 12)
    );
    const l = s.photoLab.l * (1 - lBlend) + stretchedL * lBlend;
    const a = s.photoLab.a * chromaScale;
    const b = s.photoLab.b * chromaScale;
    map.set(s.id, { l, a, b });
  }
  return map;
}

/**
 * Auto-assign available resin colours to all segments.
 * Respects `backgroundColorMode` and `colorVibrancy` (stained-glass tone & hue clarity):
 * - 'photo': faithfully matches photo background colours
 * - 'contrast': picks a cohesive 3-tone luminous glass family from the available shelf that pops against the subject
 * - 'light': picks the 2-3 lightest available colours for a classic bright suncatcher backdrop
 */
export function autoColorSegments(
  segments: Segment[],
  palette: ResinColor[],
  separateNeighbors: boolean,
  backgroundColorMode: BackgroundColorMode = 'photo',
  colorVibrancy = 0.55
): Segment[] {
  const enabled = palette.filter((c) => c.enabled);
  const candidates = enabled.length > 0 ? enabled : palette;
  if (candidates.length === 0) return segments;

  const targetLabs = computeEnhancedSegmentLabs(segments, colorVibrancy);

  const fgSegs = segments.filter((s) => s.role === 'foreground');
  const bgSegs = segments.filter((s) => s.role === 'background');

  let bgPool: ResinColor[] = candidates;
  if (bgSegs.length > 0 && backgroundColorMode !== 'photo') {
    if (backgroundColorMode === 'light') {
      bgPool = [...candidates]
        .sort((a, b) => b.lab.l - a.lab.l)
        .slice(0, Math.min(3, candidates.length));
    } else if (backgroundColorMode === 'contrast') {
      let fgL = 50,
        fgA = 0,
        fgB = 0,
        fgW = 0;
      const fgPrimaryIds = new Set<string>();
      for (const fs of fgSegs) {
        const tLab = targetLabs.get(fs.id) ?? fs.photoLab;
        fgL += tLab.l * fs.areaNorm;
        fgA += tLab.a * fs.areaNorm;
        fgB += tLab.b * fs.areaNorm;
        fgW += fs.areaNorm;
        fgPrimaryIds.add(findClosestColor(tLab, candidates).id);
      }
      const meanFgLab: Lab =
        fgW > 0 ? { l: fgL / fgW, a: fgA / fgW, b: fgB / fgW } : { l: 50, a: 0, b: 0 };

      // Prefer luminous, chromatic stained-glass colours contrasting against the subject
      const scoredBg = candidates
        .map((clr) => {
          const distFromFg = deltaE(clr.lab, meanFgLab);
          const chroma = Math.hypot(clr.lab.a, clr.lab.b);
          const chromaBonus = Math.min(26, chroma * 0.65);
          const unusedBonus = fgPrimaryIds.has(clr.id) ? -8 : 16;
          const luminosityBonus = clr.lab.l >= 44 && clr.lab.l <= 88 ? 12 : -12;
          const finishBonus = clr.finish === 'opaque' ? -20 : 10;
          return {
            clr,
            score:
              distFromFg +
              chromaBonus +
              unusedBonus +
              luminosityBonus +
              finishBonus,
          };
        })
        .sort((a, b) => b.score - a.score);

      const heroBg = scoredBg[0]?.clr ?? candidates[0];
      const harmoniousSecond = candidates
        .filter((c) => c.id !== heroBg.id && c.finish !== 'opaque')
        .sort((a, b) => {
          const cA = Math.hypot(a.lab.a, a.lab.b);
          const cB = Math.hypot(b.lab.a, b.lab.b);
          const dA =
            deltaE(a.lab, heroBg.lab) -
            deltaE(a.lab, meanFgLab) * 0.35 -
            Math.min(12, cA * 0.3);
          const dB =
            deltaE(b.lab, heroBg.lab) -
            deltaE(b.lab, meanFgLab) * 0.35 -
            Math.min(12, cB * 0.3);
          return dA - dB;
        })[0];
      const lightAccent = [...candidates]
        .filter((c) => c.id !== heroBg.id && c.id !== harmoniousSecond?.id)
        .sort((a, b) => b.lab.l - a.lab.l)[0];

      bgPool = [heroBg, harmoniousSecond, lightAccent].filter(
        (c): c is ResinColor => Boolean(c)
      );
    }
  }

  const assigned = new Map<number, string>();
  const rankedBySeg = new Map<number, Array<{ color: ResinColor; dE: number }>>();

  for (const seg of segments) {
    const tLab = targetLabs.get(seg.id) ?? seg.photoLab;
    const pool =
      seg.role === 'background' && backgroundColorMode !== 'photo'
        ? bgPool
        : candidates;

    const ranked = pool
      .map((color) => ({ color, dE: deltaE(tLab, color.lab) }))
      .sort((a, b) => a.dE - b.dE);

    rankedBySeg.set(seg.id, ranked);

    if (seg.role === 'background' && backgroundColorMode !== 'photo' && pool.length >= 2) {
      // Clean geometric rhythm alternating across the 3 cathedral backdrop tones
      const idx =
        Math.abs(
          Math.round(seg.centroid[0] * 5.2 + seg.centroid[1] * 4.7)
        ) % pool.length;
      assigned.set(seg.id, pool[idx].id);
    } else {
      assigned.set(seg.id, ranked[0].color.id);
    }
  }

  // Always separate adjacent background panes cleanly in Contrast / Light modes,
  // and gently separate matching neighbors when `separateNeighbors` is enabled
  if (candidates.length >= 2) {
    const ordered = [...segments].sort((a, b) => {
      const roleA = a.role === 'foreground' ? 1 : 0;
      const roleB = b.role === 'foreground' ? 1 : 0;
      if (roleA !== roleB) return roleB - roleA;
      return b.areaNorm - a.areaNorm;
    });
    const confirmed = new Set<number>();

    for (const seg of ordered) {
      const ranked = rankedBySeg.get(seg.id)!;
      const currentId = assigned.get(seg.id) ?? ranked[0].color.id;
      const bestColor = ranked[0].color;
      const bestDe = ranked[0].dE;

      const usedByNeighbors = new Set<string>();
      for (const nid of seg.neighbors) {
        if (confirmed.has(nid)) {
          const nc = assigned.get(nid);
          if (nc) usedByNeighbors.add(nc);
        }
      }

      const isContrastBg =
        seg.role === 'background' && backgroundColorMode !== 'photo';

      if (usedByNeighbors.has(currentId) && (separateNeighbors || isContrastBg)) {
        if (seg.role === 'foreground') {
          const maxShift = seg.salience && seg.salience > 0.75 ? 4 : 7.5;
          const alt = ranked.find((item) => {
            if (usedByNeighbors.has(item.color.id)) return false;
            if (item.dE > bestDe + maxShift) return false;
            const chromaDiff = Math.hypot(
              item.color.lab.a - bestColor.lab.a,
              item.color.lab.b - bestColor.lab.b
            );
            return chromaDiff <= 14;
          });
          if (alt) {
            assigned.set(seg.id, alt.color.id);
          }
        } else {
          const pool = isContrastBg ? bgPool : candidates;
          const alt = isContrastBg
            ? pool.find((c) => !usedByNeighbors.has(c.id))
            : ranked.find(
                (item) =>
                  !usedByNeighbors.has(item.color.id) &&
                  item.dE <= bestDe + 18
              )?.color;
          if (alt) {
            assigned.set(seg.id, alt.id);
          }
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
 * the current photo segments, weighting foreground subject panes higher so the main
 * subject's key colours (eyes, coat, petals) are always prioritized!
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
  const dists = segments.map((seg) =>
    palette.map((c) => deltaE(seg.photoLab, c.lab))
  );
  const segWeights = segments.map((seg) => {
    const roleBoost = seg.role === 'foreground' ? 2.6 : 1.0;
    const salienceBoost = seg.salience && seg.salience > 0.7 ? 1.8 : 1.0;
    return (seg.areaNorm + 0.002) * roleBoost * salienceBoost;
  });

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
        totalErr += d * segWeights[si];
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
 * using foreground-weighted K-means++ in RGB/Lab space.
 */
export function extractCustomPaletteFromSegments(
  segments: Segment[],
  targetCount: number
): ResinColor[] {
  if (segments.length === 0) return [];
  const k = Math.max(2, Math.min(targetCount, segments.length));

  const segWeight = (s: Segment) =>
    (s.areaNorm + 0.002) * (s.role === 'foreground' ? 2.5 : 1.0);

  const centers: RGB[] = [];
  const sorted = [...segments].sort((a, b) => segWeight(b) - segWeight(a));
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
      const score = minDist * Math.sqrt(segWeight(seg));
      if (score > maxScore) {
        maxScore = score;
        bestSeg = seg;
      }
    }
    centers.push({ ...bestSeg.photoRgb });
  }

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
      const w = segWeight(seg);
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
