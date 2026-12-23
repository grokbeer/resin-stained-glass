import type { PrintAnalysis, ResinColor, Ring2D } from '../types/studio';
import { getContrastTextColor } from './color';
import { ringBounds } from './geometry';

function ringToSvgPath(ring: Ring2D, ox: number, oy: number): string {
  if (ring.length === 0) return '';
  const parts = ring.map(
    ([x, y], i) =>
      `${i === 0 ? 'M' : 'L'}${(x - ox).toFixed(2)},${(y - oy).toFixed(2)}`
  );
  return `${parts.join(' ')} Z`;
}

/**
 * Generate a 1:1 millimeter-scale SVG of the 3D-printable lead frame (great for laser cutting,
 * Cricut/vinyl masks, or importing into Fusion 360 / Blender / Tinkercad).
 */
export function generateOutlineSVG(
  analysis: PrintAnalysis,
  palette: ResinColor[],
  includeColorPreview = true
): string {
  const bounds = ringBounds(analysis.outerOutlineMm);
  const pad = 4;
  const ox = bounds.minX - pad;
  const oy = bounds.minY - pad;
  const w = bounds.maxX - bounds.minX + pad * 2;
  const h = bounds.maxY - bounds.minY + pad * 2;

  const colorMap = new Map(palette.map((c) => [c.id, c]));

  const cavityElements = includeColorPreview
    ? analysis.cavities
        .map((cav) => {
          const clr = colorMap.get(cav.colorId);
          const d = [
            ringToSvgPath(cav.outer, ox, oy),
            ...cav.holes.map((hl) => ringToSvgPath(hl, ox, oy)),
          ].join(' ');
          return `    <path d="${d}" fill="${clr?.hex ?? '#cccccc'}" fill-opacity="0.72" fill-rule="evenodd" />`;
        })
        .join('\n')
    : '';

  const framePaths = analysis.frameGroups
    .map((g) => {
      const d = [
        ringToSvgPath(g.outer, ox, oy),
        ...g.holes.map((hl) => ringToSvgPath(hl, ox, oy)),
      ].join(' ');
      return `    <path d="${d}" fill="#18191b" fill-rule="evenodd" />`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(2)}mm" height="${h.toFixed(2)}mm" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}">
  <title>Vitrail Stained Glass Outline (${analysis.widthMm.toFixed(1)}mm × ${analysis.heightMm.toFixed(1)}mm)</title>
${includeColorPreview ? `  <g id="resin-preview">\n${cavityElements}\n  </g>\n` : ''}  <g id="lead-frame">
${framePaths}
  </g>
</svg>`;
}

/**
 * Render a high-resolution printable Pouring Guide PNG showing:
 * - Clean numbered cavities matching the user's resin palette
 * - Exact mixing recipe table (colour number, name, hex, cavity count, estimated mL)
 */
export function renderPouringGuideBlob(
  analysis: PrintAnalysis,
  palette: ResinColor[],
  title: string
): Promise<Blob> {
  const bounds = ringBounds(analysis.outerOutlineMm);
  const wMm = bounds.maxX - bounds.minX;
  const hMm = bounds.maxY - bounds.minY;

  const canvasW = 1600;
  const headerH = 110;
  const legendW = 420;
  const pad = 48;
  const artBoxW = canvasW - legendW - pad * 3;
  const artBoxH = Math.max(900, Math.round((artBoxW * hMm) / Math.max(wMm, 1)));
  const canvasH = Math.max(
    1120,
    headerH + Math.min(1300, artBoxH) + pad * 2
  );

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;

  // Paper background
  ctx.fillStyle = '#FCFBF8';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Header
  ctx.fillStyle = '#1D1E20';
  ctx.font = '600 34px "Fraunces", Georgia, serif';
  ctx.fillText(`Vitrail Pouring Guide — ${title}`, pad, 56);
  ctx.fillStyle = '#6B665D';
  ctx.font = '500 18px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    `Frame: ${analysis.widthMm.toFixed(1)} × ${analysis.heightMm.toFixed(1)} × ${analysis.totalHeightMm.toFixed(1)} mm   •   ${analysis.cavities.length} cavities   •   Total resin: ${analysis.totalResinMl.toFixed(1)} mL (+15% mixing buffer: ${(analysis.totalResinMl * 1.15).toFixed(1)} mL)`,
    pad,
    88
  );

  // Divider line
  ctx.strokeStyle = '#E4DFD5';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, headerH);
  ctx.lineTo(canvasW - pad, headerH);
  ctx.stroke();

  // Assign each active colour a clean sequential pouring number (1, 2, 3...)
  const colorIndexMap = new Map<string, number>();
  analysis.resinByColor.forEach((entry, idx) => {
    colorIndexMap.set(entry.colorId, idx + 1);
  });
  const paletteMap = new Map(palette.map((c) => [c.id, c]));

  // Draw numbered artwork
  const availW = canvasW - legendW - pad * 3;
  const availH = canvasH - headerH - pad * 2;
  const scale = Math.min(availW / wMm, availH / hMm);
  const drawOx = pad + (availW - wMm * scale) * 0.5 - bounds.minX * scale;
  const drawOy = headerH + pad + (availH - hMm * scale) * 0.5 - bounds.minY * scale;

  // Draw cavities tinted gently + bold colour index numbers
  for (const cav of analysis.cavities) {
    const clr = paletteMap.get(cav.colorId);
    const num = colorIndexMap.get(cav.colorId) ?? 0;

    ctx.beginPath();
    const trace = (ring: Ring2D) => {
      if (ring.length < 3) return;
      ctx.moveTo(ring[0][0] * scale + drawOx, ring[0][1] * scale + drawOy);
      for (let i = 1; i < ring.length; i++) {
        ctx.lineTo(ring[i][0] * scale + drawOx, ring[i][1] * scale + drawOy);
      }
      ctx.closePath();
    };
    trace(cav.outer);
    cav.holes.forEach(trace);
    ctx.fillStyle = clr ? `${clr.hex}44` : '#dddddd';
    ctx.fill('evenodd');

    // Draw pouring colour number inside cavity
    if (cav.areaMm2 >= 18) {
      const lx = cav.labelPointMm[0] * scale + drawOx;
      const ly = cav.labelPointMm[1] * scale + drawOy;
      const fontSize = Math.max(12, Math.min(22, Math.sqrt(cav.areaMm2) * scale * 0.16));
      ctx.font = `700 ${Math.round(fontSize)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1D1E20';
      ctx.fillText(String(num), lx, ly);
    }
  }

  // Draw solid black lead frame on top
  ctx.fillStyle = '#1D1E20';
  for (const g of analysis.frameGroups) {
    ctx.beginPath();
    const trace = (ring: Ring2D) => {
      if (ring.length < 3) return;
      ctx.moveTo(ring[0][0] * scale + drawOx, ring[0][1] * scale + drawOy);
      for (let i = 1; i < ring.length; i++) {
        ctx.lineTo(ring[i][0] * scale + drawOx, ring[i][1] * scale + drawOy);
      }
      ctx.closePath();
    };
    trace(g.outer);
    g.holes.forEach(trace);
    ctx.fill('evenodd');
  }

  // Draw Resin Recipe Legend on the right
  const legX = canvasW - legendW - pad;
  let legY = headerH + pad;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#1D1E20';
  ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('Resin Mixing Recipe', legX, legY + 18);
  legY += 42;

  analysis.resinByColor.forEach((entry, idx) => {
    const clr = paletteMap.get(entry.colorId);
    if (!clr || legY > canvasH - 80) return;

    // Swatch badge with number
    ctx.fillStyle = clr.hex;
    ctx.beginPath();
    ctx.roundRect(legX, legY, 38, 38, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = getContrastTextColor(clr.hex);
    ctx.font = '700 17px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(idx + 1), legX + 19, legY + 20);

    // Name & volume
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#1D1E20';
    ctx.font = '600 16px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(clr.name, legX + 52, legY + 16);

    ctx.fillStyle = '#6B665D';
    ctx.font = '400 14px "JetBrains Mono", monospace';
    ctx.fillText(
      `${entry.volumeMl.toFixed(1)} mL  •  ${entry.segmentCount} ${entry.segmentCount === 1 ? 'cell' : 'cells'}  •  ${clr.finish}`,
      legX + 52,
      legY + 35
    );

    legY += 52;
  });

  // Footer tip
  ctx.fillStyle = '#7A746A';
  ctx.font = '400 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    'Tip: Press flat printed frame firmly onto silicone mat or packing tape before pouring UV/epoxy resin.',
    pad,
    canvasH - 22
  );

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to render pouring guide PNG'));
    }, 'image/png');
  });
}
