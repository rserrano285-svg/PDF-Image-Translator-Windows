import { ocrImage, type OcrLine, type OcrWord } from './ocr';
import { translateText, type Lang } from './translate';

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo cargar la imagen')); };
    img.src = url;
  });
}

interface Color {
  r: number;
  g: number;
  b: number;
}

interface WordLine {
  items: OcrWord[];
  x: number;
  x1: number;
  y0: number;
  y1: number;
  h: number;
  maxH: number;
}

interface ColorSegment {
  text: string;
  color: Color;
  x0: number;
  x1: number;
  out: string;
}

function toHex(c: Color): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

function luminance(c: Color): number {
  // getImageData devuelve canales 0-255; normalizamos a 0-1 para los umbrales.
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
}

function distance(a: Color, b: Color): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function readPixels(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(ctx.canvas.width, Math.ceil(x + w));
  const y1 = Math.min(ctx.canvas.height, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return null;
  try {
    return { data: ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data, w: x1 - x0, h: y1 - y0 };
  } catch {
    return null;
  }
}

/** Color dominante de una zona: con exclude se obtiene la tinta, sin él el fondo. */
function modeColor(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, exclude?: Color, tol = 0): Color | null {
  const area = readPixels(ctx, x, y, w, h);
  if (!area) return null;
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();
  let total = 0;
  const stepX = Math.max(1, Math.floor(area.w / 80));
  const stepY = Math.max(1, Math.floor(area.h / 20));
  for (let py = 0; py < area.h; py += stepY) {
    for (let px = 0; px < area.w; px += stepX) {
      const i = (py * area.w + px) * 4;
      if (area.data[i + 3] < 200) continue;
      total += 1;
      const c = { r: area.data[i], g: area.data[i + 1], b: area.data[i + 2] };
      if (exclude && distance(c, exclude) < tol) continue;
      const key = `${c.r >> 4}-${c.g >> 4}-${c.b >> 4}`;
      const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1;
      bucket.r += c.r;
      bucket.g += c.g;
      bucket.b += c.b;
      buckets.set(key, bucket);
    }
  }
  const best = Array.from(buckets.values()).sort((a, b) => b.count - a.count)[0];
  if (!best || !total) return null;
  if (exclude && best.count / total < 0.012) return null;
  return { r: best.r / best.count, g: best.g / best.count, b: best.b / best.count };
}

/** Filtra ruido del OCR, agrupa en líneas y luego en párrafos completos. */
function groupWordLines(words: OcrWord[]): WordLine[] {
  const items = words
    .filter((word) => {
      const letters = (word.str.match(/\p{L}/gu) ?? []).length;
      return (word.confidence ?? 100) >= 65 && word.h >= 10 && letters >= 2;
    })
    .sort((a, b) => a.y0 - b.y0 || a.x - b.x);
  const lines: WordLine[] = [];
  for (const item of items) {
    let best: WordLine | null = null;
    let bestDiff = Infinity;
    for (const line of lines) {
      const diff = Math.abs(line.y1 - item.y1);
      const tol = Math.max(4, line.h * 0.5);
      if (diff <= tol && diff < bestDiff) {
        best = line;
        bestDiff = diff;
      }
    }
    if (best) {
      best.items.push(item);
      best.x = Math.min(best.x, item.x);
      best.x1 = Math.max(best.x1, item.x + item.w);
      best.y0 = Math.min(best.y0, item.y0);
      best.y1 = Math.max(best.y1, item.y1);
      best.h = Math.max(best.h, item.h);
    } else {
      lines.push({
        items: [item],
        x: item.x,
        x1: item.x + item.w,
        y0: item.y0,
        y1: item.y1,
        h: item.h,
        maxH: item.h,
      });
    }
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  lines.sort((a, b) => a.y0 - b.y0);

  const paragraphs: WordLine[] = [];
  for (const line of lines) {
    const prev = paragraphs[paragraphs.length - 1];
    const gap = prev ? line.y0 - prev.y1 : 0;
    const sameColumn = prev && Math.abs(line.x - prev.x) < Math.max(24, (prev.x1 - prev.x) * 0.15);
    if (prev && gap >= -4 && gap <= prev.h * 0.75 && sameColumn) {
      prev.items.push(...line.items);
      prev.x = Math.min(prev.x, line.x);
      prev.x1 = Math.max(prev.x1, line.x1);
      prev.y1 = Math.max(prev.y1, line.y1);
    } else {
      paragraphs.push({ ...line, items: [...line.items] });
    }
  }
  return paragraphs;
}

/** Divide una línea en tramos de igual color (etiqueta roja + texto blanco). */
function colorSegments(line: WordLine, ctx: CanvasRenderingContext2D): ColorSegment[] {
  const segments: ColorSegment[] = [];
  const words = [...line.items].sort((a, b) => a.y0 - b.y0 || a.x - b.x);
  for (const word of words) {
    const x = Math.max(0, word.x - 1);
    const y = Math.max(0, word.y0 - 1);
    const w = Math.min(word.w + 2, ctx.canvas.width - x);
    const h = Math.min(word.h + 2, ctx.canvas.height - y);
    const bg = modeColor(ctx, x, y, w, h) ?? { r: 0, g: 0, b: 0 };
    const ink = modeColor(ctx, x, y, w, h, bg, 70);
    const color = ink ?? (luminance(bg) < 0.5 ? { r: 255, g: 255, b: 255 } : { r: 10, g: 10, b: 10 });
    const last = segments[segments.length - 1];
    if (last && distance(last.color, color) < 70) {
      last.text += (last.text ? ' ' : '') + word.str;
      last.x1 = word.x + word.w;
    } else {
      segments.push({ text: word.str, color, x0: word.x, x1: word.x + word.w, out: '' });
    }
  }
  return segments;
}

const FONT_NORMAL = (size: number, bold: boolean) => `${bold ? 'bold ' : ''}${size}px "Segoe UI", Arial, Helvetica, sans-serif`;
const FONT_HEADLINE = (size: number) => `${size}px Impact, "Arial Narrow", "Arial Black", sans-serif`;

type FontMaker = (size: number) => string;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function isMostlyUpper(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 4) return false;
  const upper = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
  return upper / letters.length > 0.8;
}

/** Elige el color de tinta: el original si contrasta con el fondo; si no, negro o blanco. */
function pickInk(ink: Color, bg: Color): Color {
  if (distance(ink, bg) >= 170) return ink;
  return luminance(bg) < 0.5 ? { r: 255, g: 255, b: 255 } : { r: 10, g: 10, b: 10 };
}

function averageColor(data: Uint8ClampedArray, indexes: number[]): Color | null {
  let r = 0, g = 0, b = 0, n = 0;
  for (const i of indexes) {
    if (data[i + 3] < 200) continue;
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
  }
  return n ? { r: r / n, g: g / n, b: b / n } : null;
}

/**
 * Borra el texto original SIN pintar un rectángulo blanco.
 * - Fondo liso: relleno sólido con la mediana del borde.
 * - Fondo con foto/degradado: se interpola entre los cuatro bordes del cuadro.
 * Devuelve el color de fondo aproximado para elegir el color del texto nuevo.
 */
function eraseBox(ctx: CanvasRenderingContext2D, bx: number, by: number, bw: number, bh: number): Color {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x = Math.max(0, Math.floor(bx));
  const y = Math.max(0, Math.floor(by));
  const w = Math.min(cw - x, Math.ceil(bw));
  const h = Math.min(ch - y, Math.ceil(bh));
  if (w <= 1 || h <= 1) return { r: 255, g: 255, b: 255 };

  const t = 2; // grosor de la tira de muestreo fuera del cuadro
  const leftArea = x - t >= 0 ? readPixels(ctx, x - t, y, t, h) : null;
  const rightArea = x + w + t <= cw ? readPixels(ctx, x + w, y, t, h) : null;
  const topArea = y - t >= 0 ? readPixels(ctx, x, y - t, w, t) : null;
  const bottomArea = y + h + t <= ch ? readPixels(ctx, x, y + h, w, t) : null;

  const L: Array<Color | null> = [];
  const R: Array<Color | null> = [];
  const T: Array<Color | null> = [];
  const B: Array<Color | null> = [];
  for (let py = 0; py < h; py += 1) {
    if (leftArea) {
      const idx: number[] = [];
      for (let k = 0; k < leftArea.w; k += 1) idx.push((py * leftArea.w + k) * 4);
      L.push(averageColor(leftArea.data, idx));
    } else L.push(null);
    if (rightArea) {
      const idx: number[] = [];
      for (let k = 0; k < rightArea.w; k += 1) idx.push((py * rightArea.w + k) * 4);
      R.push(averageColor(rightArea.data, idx));
    } else R.push(null);
  }
  for (let px = 0; px < w; px += 1) {
    if (topArea) {
      const idx: number[] = [];
      for (let k = 0; k < topArea.h; k += 1) idx.push((k * topArea.w + px) * 4);
      T.push(averageColor(topArea.data, idx));
    } else T.push(null);
    if (bottomArea) {
      const idx: number[] = [];
      for (let k = 0; k < bottomArea.h; k += 1) idx.push((k * bottomArea.w + px) * 4);
      B.push(averageColor(bottomArea.data, idx));
    } else B.push(null);
  }

  const all = [...L, ...R, ...T, ...B].filter((c): c is Color => c !== null);
  if (!all.length) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    return { r: 255, g: 255, b: 255 };
  }
  const lums = all.map(luminance);
  const spread = Math.max(...lums) - Math.min(...lums);
  const median = (key: 'r' | 'g' | 'b') => all.map((c) => c[key]).sort((a, b) => a - b)[Math.floor(all.length / 2)];
  const solid: Color = { r: median('r'), g: median('g'), b: median('b') };

  // spread está en 0-1: menos de 0.18 se considera fondo liso.
  if (spread < 0.18) {
    ctx.fillStyle = toHex(solid);
    ctx.fillRect(x, y, w, h);
    return solid;
  }

  const out = ctx.createImageData(w, h);
  for (let py = 0; py < h; py += 1) {
    const ty = h > 1 ? py / (h - 1) : 0;
    const left = L[py] ?? R[py];
    const right = R[py] ?? L[py];
    for (let px = 0; px < w; px += 1) {
      const tx = w > 1 ? px / (w - 1) : 0;
      const top = T[px] ?? B[px];
      const bottom = B[px] ?? T[px];
      const horiz = left && right ? { r: lerp(left.r, right.r, tx), g: lerp(left.g, right.g, tx), b: lerp(left.b, right.b, tx) } : null;
      const vert = top && bottom ? { r: lerp(top.r, bottom.r, ty), g: lerp(top.g, bottom.g, ty), b: lerp(top.b, bottom.b, ty) } : null;
      const c =
        horiz && vert
          ? { r: (horiz.r + vert.r) / 2, g: (horiz.g + vert.g) / 2, b: (horiz.b + vert.b) / 2 }
          : horiz ?? vert ?? solid;
      const i = (py * w + px) * 4;
      out.data[i] = c.r;
      out.data[i + 1] = c.g;
      out.data[i + 2] = c.b;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, x, y);
  return solid;
}

/** Búsqueda binaria del tamaño de fuente: el párrafo cabe en ancho y alto. */
function drawFitted(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  top: number,
  maxWidth: number,
  maxHeight: number,
  baseSize: number,
  color: Color,
  font: FontMaker
): void {
  const words = text.split(/\s+/).filter(Boolean);
  const wrap = (size: number): string[] => {
    ctx.font = font(size);
    const out: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? current + ' ' + word : word;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        out.push(current);
        current = word;
      } else current = candidate;
    }
    if (current) out.push(current);
    return out;
  };
  const fits = (size: number, rows: string[]) =>
    rows.every((row) => ctx.measureText(row).width <= maxWidth) && rows.length * size * 1.1 <= maxHeight;

  let lo = 6;
  let hi = Math.max(6, Math.min(baseSize, 220));
  let bestSize = 6;
  let bestRows = wrap(6);
  if (fits(hi, wrap(hi))) {
    bestSize = hi;
    bestRows = wrap(hi);
  } else {
    for (let i = 0; i < 16; i += 1) {
      const mid = (lo + hi) / 2;
      const rows = wrap(mid);
      if (fits(mid, rows)) {
        bestSize = mid;
        bestRows = rows;
        lo = mid;
      } else hi = mid;
    }
  }
  const size = bestSize;
  let rows = bestRows;
  ctx.font = font(size);
  // Si una sola palabra larga no cabe, se recorta con puntos suspensivos.
  rows = rows.map((row) => {
    if (ctx.measureText(row).width <= maxWidth) return row;
    let cut = row;
    while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
    return `${cut}…`;
  });
  ctx.fillStyle = toHex(color);
  ctx.textBaseline = 'alphabetic';
  const lineHeight = size * 1.1;
  rows.forEach((row, index) => {
    ctx.fillText(row, x, Math.min(ctx.canvas.height - 2, top + size * 0.92 + index * lineHeight));
  });
}

/** Respaldo cuando el OCR no entrega palabras: una caja por línea. */
function replaceLine(ctx: CanvasRenderingContext2D, line: OcrLine, text: string): void {
  const x = Math.max(0, line.x - 2);
  const y = Math.max(0, line.y - 2);
  const w = Math.min(line.w + 4, ctx.canvas.width - x);
  const h = Math.min(line.h + 4, ctx.canvas.height - y);
  if (w <= 0 || h <= 0) return;
  const ink = modeColor(ctx, line.x, line.y, line.w, line.h);
  const bg = eraseBox(ctx, x, y, w, h);
  const color = pickInk(ink ?? { r: 0, g: 0, b: 0 }, bg);
  drawFitted(ctx, text, line.x, line.y, Math.max(1, line.w), h * 1.15, Math.max(9, line.h * 0.9), color, (s) => FONT_NORMAL(s, true));
}

/* ------------------------------------------------------------------ */
/* OCR                                                                 */
/* ------------------------------------------------------------------ */

function invertedCopy(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  const c = copy.getContext('2d');
  if (!c) return source;
  c.drawImage(source, 0, 0);
  const img = c.getImageData(0, 0, copy.width, copy.height);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 255 - img.data[i];
    img.data[i + 1] = 255 - img.data[i + 1];
    img.data[i + 2] = 255 - img.data[i + 2];
  }
  c.putImageData(img, 0, 0);
  return copy;
}

interface ScaledOcr {
  text: string;
  lines: OcrLine[];
  words: OcrWord[];
}

/** OCR con la imagen ampliada (hasta 1600 px de ancho) y coordenadas devueltas a la escala original. */
async function ocrAtScale(canvas: HTMLCanvasElement, invert: boolean): Promise<ScaledOcr> {
  const scale = canvas.width >= 1600 ? 1 : Math.min(3, 1600 / Math.max(1, canvas.width));
  const work = document.createElement('canvas');
  work.width = Math.max(1, Math.round(canvas.width * scale));
  work.height = Math.max(1, Math.round(canvas.height * scale));
  const wctx = work.getContext('2d');
  if (!wctx) throw new Error('Canvas no disponible');
  wctx.imageSmoothingQuality = 'high';
  wctx.drawImage(canvas, 0, 0, work.width, work.height);
  const result = await ocrImage(invert ? invertedCopy(work) : work);
  const k = 1 / scale;
  return {
    text: result.text,
    lines: result.lines.map((l) => ({ str: l.str, x: l.x * k, y: l.y * k, w: l.w * k, h: l.h * k })),
    words: result.words.map((wd) => ({
      str: wd.str,
      x: wd.x * k,
      y0: wd.y0 * k,
      y1: wd.y1 * k,
      w: wd.w * k,
      h: wd.h * k,
      confidence: wd.confidence,
    })),
  };
}

function overlapsMostly(a: OcrWord, b: OcrWord): boolean {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy;
  const smaller = Math.min(a.w * a.h, b.w * b.h);
  return smaller > 0 && inter / smaller > 0.3;
}

/* ------------------------------------------------------------------ */
/* Principal                                                           */
/* ------------------------------------------------------------------ */

export async function translateImageToCanvas(
  blob: Blob,
  to: Lang = 'es'
): Promise<{ canvas: HTMLCanvasElement; text: string; ocrText: string }> {
  const img = await loadImage(blob);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width || 800;
  canvas.height = img.naturalHeight || img.height || 600;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas no disponible');
  ctx.drawImage(img, 0, 0);

  // Pasada normal + pasada invertida (ayuda con texto blanco sobre fondo oscuro/foto).
  const normal = await ocrAtScale(canvas, false);
  const inverted = await ocrAtScale(canvas, true);
  const words: OcrWord[] = [...normal.words];
  for (const candidate of inverted.words) {
    if (!words.some((existing) => overlapsMostly(existing, candidate))) words.push(candidate);
  }
  const ocrText = normal.lines.length ? normal.lines.map((l) => l.str).join('\n') : normal.text;
  const translated: string[] = [];

  if (words.length > 0) {
    const paragraphs = groupWordLines(words);

    // Espacio libre debajo de cada párrafo (el español suele ser más largo).
    for (const p of paragraphs) {
      const below = paragraphs
        .filter((o) => o !== p && o.y0 >= p.y1 - 2 && Math.min(o.x1, p.x1) - Math.max(o.x, p.x) > 0)
        .sort((a, b) => a.y0 - b.y0)[0];
      const free = below ? below.y0 - p.y1 - 2 : canvas.height - p.y1;
      p.maxH = Math.max(0, Math.min(p.h * 1.2, free));
    }

    interface Job {
      boxX: number; boxY: number; boxW: number; boxH: number;
      textTop: number; textMaxH: number; base: number; font: FontMaker;
      draws: Array<{ text: string; x: number; width: number; ink: Color }>;
    }
    const jobs: Job[] = [];

    for (const p of paragraphs) {
      const full = p.items.map((word) => word.str).join(' ').replace(/\s+/g, ' ').trim();
      if ((full.match(/\p{L}/gu) ?? []).length < 3) continue; // ruido: "EF", "o", símbolos…

      const segments = colorSegments(p, ctx);
      // eslint-disable-next-line no-await-in-loop
      for (const segment of segments) segment.out = await translateText(segment.text, to);
      if (!segments.some((segment) => segment.out.trim() && segment.out.trim() !== segment.text.trim())) continue;

      const upper = isMostlyUpper(full);
      const paraH = p.y1 - p.y0;
      const pad = 3;
      const boxX = Math.max(0, p.x - pad);
      const boxY = Math.max(0, p.y0 - pad);
      const boxW = Math.min(p.x1 - p.x + pad * 2, canvas.width - boxX);
      const boxH = Math.min(paraH + pad * 2, canvas.height - boxY);

      const paraW = Math.max(24, p.x1 - p.x);
      const weights = segments.map((segment) => Math.max(12, segment.x1 - segment.x0));
      const sumW = Math.max(1, weights.reduce((a, b) => a + b, 0));
      const draws: Job['draws'] = [];
      let cursor = p.x;
      segments.forEach((segment, index) => {
        const segW = Math.max(weights[index], (paraW * weights[index]) / sumW);
        const out = segment.out || segment.text;
        draws.push({ text: upper ? out.toUpperCase() : out, x: cursor, width: segW, ink: segment.color });
        cursor += segW + 2;
        translated.push(out);
      });

      const headline = upper && p.h >= 26;
      jobs.push({
        boxX, boxY, boxW, boxH,
        textTop: p.y0,
        textMaxH: paraH + p.maxH,
        base: Math.max(9, p.h * 0.9),
        font: headline ? FONT_HEADLINE : (s) => FONT_NORMAL(s, p.h >= 24),
        draws,
      });
    }

    // 1) Borrar todos los originales. 2) Dibujar todas las traducciones.
    const backgrounds = jobs.map((job) => eraseBox(ctx, job.boxX, job.boxY, job.boxW, job.boxH));
    jobs.forEach((job, index) => {
      for (const draw of job.draws) {
        drawFitted(ctx, draw.text, draw.x, job.textTop, draw.width, job.textMaxH, job.base, pickInk(draw.ink, backgrounds[index]), job.font);
      }
    });
  }

  // Respaldo SOLO si no se pudo traducir nada por palabras (antes se repetía siempre
  // y dibujaba una segunda capa encima de la primera).
  if (!translated.length && normal.lines.length > 0) {
    for (const line of normal.lines) {
      if (!line.str || (line.str.match(/\p{L}/gu) ?? []).length < 3) continue;
      // eslint-disable-next-line no-await-in-loop
      const text = await translateText(line.str, to);
      if (!text.trim() || text.trim() === line.str.trim()) continue;
      replaceLine(ctx, line, text);
      translated.push(text);
    }
  }

  if (!translated.length) {
    throw new Error('No se pudo traducir la imagen: no se encontró texto legible o la traducción no cambió el texto.');
  }

  return { canvas, text: translated.join('\n'), ocrText };
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen'))), type || 'image/png');
  });
}
