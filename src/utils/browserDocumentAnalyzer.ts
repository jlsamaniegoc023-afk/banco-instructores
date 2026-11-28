import * as pdfjsLib from 'pdfjs-dist';
import { createWorker, PSM, type Worker as TesseractWorker } from 'tesseract.js';
import type { DocumentRecord } from '../types/documents';
import {
  buildDocumentRecordFromExtractedText,
  hasRecognizedInstitutionText,
  isLegibleEmbeddedPdfText,
  normalizeOcrArtifacts,
  scoreSpanishText,
  stripPdfGeneratorNoise,
} from './documentTextParser';

function getOrigin(): string {
  return typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : '';
}

// Configure PDF.js worker using absolute same-origin URL (never relative inside workers)
pdfjsLib.GlobalWorkerOptions.workerSrc = `${getOrigin()}/ocr/pdf.worker.min.mjs`;

// Shared PDFWorker pool (recycled periodically so 300+ PDFs don't spawn 300+ web workers)
let sharedPdfWorker: pdfjsLib.PDFWorker | null = null;
let sharedPdfWorkerUses = 0;
const MAX_PDF_WORKER_USES = 40;

function acquirePdfWorker(): pdfjsLib.PDFWorker {
  if (sharedPdfWorker && sharedPdfWorkerUses >= MAX_PDF_WORKER_USES) {
    try {
      sharedPdfWorker.destroy();
    } catch {
      // ignore
    }
    sharedPdfWorker = null;
    sharedPdfWorkerUses = 0;
  }
  if (!sharedPdfWorker) {
    sharedPdfWorker = pdfjsLib.PDFWorker.create({ name: 'veridoc-pdf-worker' });
    sharedPdfWorkerUses = 0;
  }
  sharedPdfWorkerUses += 1;
  return sharedPdfWorker;
}

function resetPdfWorker(): void {
  if (sharedPdfWorker) {
    try {
      sharedPdfWorker.destroy();
    } catch {
      // ignore
    }
    sharedPdfWorker = null;
    sharedPdfWorkerUses = 0;
  }
}

// Self-healing, recycled Tesseract worker pool (prevents WASM OOM / crashed worker poisoning)
interface PooledBrowserWorker {
  worker: TesseractWorker;
  uses: number;
}

const MAX_BROWSER_TESS_WORKERS = 2;
const MAX_USES_PER_WORKER = 14;
const OCR_TIMEOUT_MS = 35_000;

const idleWorkers: PooledBrowserWorker[] = [];
const waitQueue: Array<(pw: PooledBrowserWorker) => void> = [];
let activeWorkerCount = 0;

function detectSimdSupport(): boolean {
  try {
    return (
      typeof WebAssembly !== 'undefined' &&
      WebAssembly.validate(
        new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
          253, 15, 253, 98, 11,
        ])
      )
    );
  } catch {
    return false;
  }
}

async function createFreshTesseractWorker(): Promise<TesseractWorker> {
  const origin = getOrigin();
  const coreFile = detectSimdSupport()
    ? `${origin}/ocr/tesseract-core-simd-lstm.wasm.js`
    : `${origin}/ocr/tesseract-core-lstm.wasm.js`;

  try {
    return await createWorker('spa', 1, {
      workerPath: `${origin}/ocr/worker.min.js`,
      workerBlobURL: false,
      corePath: coreFile,
      langPath: `${origin}/ocr/lang`,
      gzip: true,
      cacheMethod: 'write',
      logger: () => {},
      errorHandler: () => {},
    });
  } catch {
    // Fallback without SIMD or via default options if same-origin asset failed
    try {
      return await createWorker('spa', 1, {
        workerPath: `${origin}/ocr/worker.min.js`,
        workerBlobURL: false,
        corePath: `${origin}/ocr/tesseract-core-lstm.wasm.js`,
        langPath: `${origin}/ocr/lang`,
        gzip: true,
        cacheMethod: 'write',
        logger: () => {},
        errorHandler: () => {},
      });
    } catch {
      return await createWorker('spa', 1, {
        cacheMethod: 'write',
        logger: () => {},
        errorHandler: () => {},
      });
    }
  }
}

async function acquireBrowserTesseractWorker(): Promise<PooledBrowserWorker> {
  if (idleWorkers.length > 0) {
    return idleWorkers.pop()!;
  }
  if (activeWorkerCount < MAX_BROWSER_TESS_WORKERS) {
    activeWorkerCount += 1;
    try {
      const worker = await createFreshTesseractWorker();
      return { worker, uses: 0 };
    } catch (err) {
      activeWorkerCount = Math.max(0, activeWorkerCount - 1);
      throw err;
    }
  }
  return new Promise<PooledBrowserWorker>((resolve) => {
    waitQueue.push(resolve);
  });
}

function releaseOrRecycleTesseractWorker(pw: PooledBrowserWorker, damaged: boolean): void {
  const shouldRecycle = damaged || pw.uses >= MAX_USES_PER_WORKER;
  if (shouldRecycle) {
    void pw.worker.terminate().catch(() => {});
    activeWorkerCount = Math.max(0, activeWorkerCount - 1);
    const nextWaiter = waitQueue.shift();
    if (nextWaiter) {
      activeWorkerCount += 1;
      void createFreshTesseractWorker()
        .then((fresh) => nextWaiter({ worker: fresh, uses: 0 }))
        .catch(() => {
          activeWorkerCount = Math.max(0, activeWorkerCount - 1);
          // Re-enqueue replacement attempt if still waiters
          void acquireBrowserTesseractWorker().then(nextWaiter).catch(() => {});
        });
    }
    return;
  }

  const next = waitQueue.shift();
  if (next) {
    next(pw);
  } else {
    idleWorkers.push(pw);
  }
}

let prewarmStarted = false;
export function prewarmBrowserOcr(): void {
  if (prewarmStarted || typeof window === 'undefined') return;
  prewarmStarted = true;
  void (async () => {
    try {
      const pw = await acquireBrowserTesseractWorker();
      releaseOrRecycleTesseractWorker(pw, false);
      await fetch(`${getOrigin()}/ocr/pdf.worker.min.mjs`).catch(() => {});
    } catch {
      // Ignore silent warmup errors
    }
  })();
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Tiempo agotado (${Math.round(ms / 1000)}s) en ${label}`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function runBrowserOcrOnce(
  input: HTMLCanvasElement | Blob,
  psm?: PSM
): Promise<{ text: string; confidence: number }> {
  const pw = await acquireBrowserTesseractWorker();
  let damaged = false;
  try {
    pw.uses += 1;
    if (psm !== undefined) {
      await withTimeout(
        pw.worker.setParameters({ tessedit_pageseg_mode: psm }),
        10_000,
        'setParameters'
      );
    }
    const result = await withTimeout(pw.worker.recognize(input), OCR_TIMEOUT_MS, 'OCR');
    return {
      text: (result.data.text || '').trim(),
      confidence: Math.round(result.data.confidence || 0),
    };
  } catch (err) {
    damaged = true;
    throw err;
  } finally {
    if (!damaged && psm !== undefined) {
      try {
        await pw.worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
      } catch {
        damaged = true;
      }
    }
    releaseOrRecycleTesseractWorker(pw, damaged);
  }
}

async function runBrowserOcr(
  input: HTMLCanvasElement | Blob,
  psm?: PSM
): Promise<{ text: string; confidence: number }> {
  try {
    return await runBrowserOcrOnce(input, psm);
  } catch {
    // Retry once on a brand-new healthy worker if a WASM/worker hiccup occurred
    return await runBrowserOcrOnce(input, psm);
  }
}

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  return `sz_${buffer.byteLength}_${Date.now()}`;
}

function toGrayscaleCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const grayCanvas = document.createElement('canvas');
  grayCanvas.width = source.width;
  grayCanvas.height = source.height;
  const ctx = grayCanvas.getContext('2d', { willReadFrequently: true });
  const srcCtx = source.getContext('2d', { willReadFrequently: true });
  if (!ctx || !srcCtx) return source;

  try {
    const imgData = srcCtx.getImageData(0, 0, source.width, source.height);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      const boosted = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.12 + 128)));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);
    return grayCanvas;
  } catch {
    ctx.drawImage(source, 0, 0);
    return grayCanvas;
  }
}

function toBinarizedContrastCanvas(
  source: HTMLCanvasElement,
  invert = false
): HTMLCanvasElement {
  const binCanvas = document.createElement('canvas');
  binCanvas.width = source.width;
  binCanvas.height = source.height;
  const ctx = binCanvas.getContext('2d', { willReadFrequently: true });
  const srcCtx = source.getContext('2d', { willReadFrequently: true });
  if (!ctx || !srcCtx) return source;

  try {
    const imgData = srcCtx.getImageData(0, 0, source.width, source.height);
    const data = imgData.data;
    let sum = 0;
    const totalPixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const mean = totalPixels > 0 ? sum / totalPixels : 165;
    const threshold = Math.max(85, Math.min(215, mean * 0.86));

    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      let val = lum < threshold ? 0 : 255;
      if (invert) val = 255 - val;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    }
    ctx.putImageData(imgData, 0, 0);
    return binCanvas;
  } catch {
    return source;
  }
}

async function renderPdfPageToCanvas(
  page: pdfjsLib.PDFPageProxy,
  scale: number,
  deg: number,
  colorSpace: 'gray' | 'rgb' | 'binary' | 'binary_inv'
): Promise<HTMLCanvasElement | null> {
  let rawCanvas: HTMLCanvasElement | null = null;
  try {
    const rotation = ((page.rotate || 0) + deg) % 360;
    const viewport = page.getViewport({ scale, rotation });
    if (!(viewport.width > 0 && viewport.height > 0)) {
      return null;
    }

    // 2000px max dimension gives crisp 180-240 DPI OCR while slashing WASM/RAM overhead by >2.5x
    const maxDim = 2000;
    const clampRatio = Math.min(1, maxDim / Math.max(viewport.width, viewport.height));
    const effectiveViewport =
      clampRatio < 1
        ? page.getViewport({ scale: scale * clampRatio, rotation })
        : viewport;

    rawCanvas = document.createElement('canvas');
    rawCanvas.width = Math.max(1, Math.floor(effectiveViewport.width));
    rawCanvas.height = Math.max(1, Math.floor(effectiveViewport.height));
    const ctx = rawCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!ctx) {
      releaseCanvas(rawCanvas);
      return null;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);

    await page.render({
      canvas: rawCanvas,
      canvasContext: ctx,
      viewport: effectiveViewport,
    }).promise;

    if (colorSpace === 'binary') {
      const out = toBinarizedContrastCanvas(rawCanvas, false);
      if (out !== rawCanvas) releaseCanvas(rawCanvas);
      return out;
    }
    if (colorSpace === 'binary_inv') {
      const out = toBinarizedContrastCanvas(rawCanvas, true);
      if (out !== rawCanvas) releaseCanvas(rawCanvas);
      return out;
    }
    if (colorSpace === 'gray') {
      const out = toGrayscaleCanvas(rawCanvas);
      if (out !== rawCanvas) releaseCanvas(rawCanvas);
      return out;
    }
    return rawCanvas;
  } catch {
    releaseCanvas(rawCanvas);
    return null;
  }
}

async function extractEmbeddedTextFromPage(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const content = await page.getTextContent();
  const lines: string[] = [];
  let currentLine = '';
  let lastY: number | null = null;

  for (const item of content.items) {
    if (!('str' in item)) continue;
    const textItem = item as { str: string; transform?: number[]; hasEOL?: boolean };
    const y = Array.isArray(textItem.transform) ? textItem.transform[5] : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 3.5) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = '';
    }
    currentLine +=
      (currentLine && textItem.str && !currentLine.endsWith(' ') ? ' ' : '') + textItem.str;
    if (textItem.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = '';
    }
    if (y !== null) lastY = y;
  }
  if (currentLine.trim()) lines.push(currentLine.trim());
  return lines.join('\n');
}

async function ocrPdfPageSmart(
  page: pdfjsLib.PDFPageProxy,
  pageIndex: number
): Promise<{ text: string; confidence: number }> {
  let canvas0: HTMLCanvasElement | null = null;
  let best = { text: '', confidence: 0 };
  let bestDeg = 0;

  try {
    canvas0 = await renderPdfPageToCanvas(page, 1.75, 0, 'gray');
    if (!canvas0) return { text: '', confidence: 0 };
    best = await runBrowserOcr(canvas0);
  } finally {
    releaseCanvas(canvas0);
  }

  let bestScore = scoreSpanishText(best.text, best.confidence);

  if (best.confidence < 62 || bestScore.anchors < 5) {
    for (const deg of [270, 90]) {
      let canvasRot: HTMLCanvasElement | null = null;
      try {
        canvasRot = await renderPdfPageToCanvas(page, 1.75, deg, 'gray');
        if (!canvasRot) continue;
        const resRot = await runBrowserOcr(canvasRot);
        const scoreRot = scoreSpanishText(resRot.text, resRot.confidence);
        if (scoreRot.score > bestScore.score) {
          best = resRot;
          bestDeg = deg;
          bestScore = scoreRot;
        }
        if (resRot.confidence >= 64 && scoreRot.anchors >= 7) {
          break;
        }
      } finally {
        releaseCanvas(canvasRot);
      }
    }

    if (bestScore.anchors < 4) {
      let canvas180: HTMLCanvasElement | null = null;
      try {
        canvas180 = await renderPdfPageToCanvas(page, 1.75, 180, 'gray');
        if (canvas180) {
          const res180 = await runBrowserOcr(canvas180);
          const score180 = scoreSpanishText(res180.text, res180.confidence);
          if (score180.score > bestScore.score) {
            best = res180;
            bestDeg = 180;
            bestScore = score180;
          }
        }
      } finally {
        releaseCanvas(canvas180);
      }
    }
  }

  if (bestScore.alnum < 40 || bestScore.anchors < 3) {
    let canvasBin: HTMLCanvasElement | null = null;
    try {
      canvasBin = await renderPdfPageToCanvas(page, 2.0, bestDeg, 'binary');
      if (canvasBin) {
        const resBin = await runBrowserOcr(canvasBin);
        const scoreBin = scoreSpanishText(resBin.text, resBin.confidence);
        if (scoreBin.score > bestScore.score || scoreBin.alnum > bestScore.alnum + 15) {
          best = resBin;
          bestScore = scoreBin;
        }
      }
    } finally {
      releaseCanvas(canvasBin);
    }
  }

  // Inverted dark-background rescue if still nearly blank
  if (bestScore.alnum < 12) {
    let canvasInv: HTMLCanvasElement | null = null;
    try {
      canvasInv = await renderPdfPageToCanvas(page, 2.0, bestDeg, 'binary_inv');
      if (canvasInv) {
        const resInv = await runBrowserOcr(canvasInv);
        const scoreInv = scoreSpanishText(resInv.text, resInv.confidence);
        if (scoreInv.alnum > bestScore.alnum + 10) {
          best = resInv;
          bestScore = scoreInv;
        }
      }
    } finally {
      releaseCanvas(canvasInv);
    }
  }

  const titlePattern =
    /\b(bachiller|machiller|ingenier[oa]|ingenter[oa]|especialista|licenciad[oa]|tecn[oó]log[oa]|t[eé]cnic[oa]|c[eé]rnico|diplomad[oa]|seminario|congreso|capacitaci[oó]n|contrato|certifica)\b/i;
  let hasRecognizableTitle = titlePattern.test(best.text);

  if (pageIndex === 0 && (bestScore.anchors < 5 || !hasRecognizableTitle)) {
    let canvasRgb: HTMLCanvasElement | null = null;
    try {
      canvasRgb = await renderPdfPageToCanvas(page, 1.85, bestDeg, 'rgb');
      if (canvasRgb) {
        const resRgb = await runBrowserOcr(canvasRgb);
        const scoreRgb = scoreSpanishText(resRgb.text, resRgb.confidence);
        const rgbHasTitle = titlePattern.test(resRgb.text);
        if (scoreRgb.score > bestScore.score + 2 || (!hasRecognizableTitle && rgbHasTitle)) {
          best = resRgb;
          hasRecognizableTitle = rgbHasTitle;
        }
      }
    } finally {
      releaseCanvas(canvasRgb);
    }
  }

  const hasSpecificDegreeOrRole =
    /\b(bachiller\s+(?:t[eé]cnico|acad[eé]mico)|ingenier[oa]|ingenter[oa]|ing\s+[a-z]\s+ambiental|especialista|licenciad[oa]|tecn[oó]log[oa]|t[eé]cnic[oa]\s+(?:laboral|en)|c[eé]rnico|mag[ií]ster|doctor[a]?|diplomad[oa]|seminario|congreso)\b/i.test(
      best.text
    );
  if (pageIndex === 0 && !hasSpecificDegreeOrRole) {
    let canvasSparse: HTMLCanvasElement | null = null;
    try {
      canvasSparse = await renderPdfPageToCanvas(page, 2.2, bestDeg, 'rgb');
      if (canvasSparse) {
        const resSparse = await runBrowserOcr(canvasSparse, PSM.SPARSE_TEXT);
        const normalizedSparse = normalizeOcrArtifacts(resSparse.text);
        if (
          /\b(bachiller|ingenier[oa]|especialista|licenciad[oa]|tecn[oó]log[oa]|t[eé]cnic[oa]\s+(?:laboral|en)|mag[ií]ster|doctor[a]?|diplomad[oa]|seminario|congreso)\b/i.test(
            normalizedSparse
          )
        ) {
          best = {
            text: `${best.text}\n${normalizedSparse}`,
            confidence: Math.max(best.confidence, resSparse.confidence),
          };
        }
      }
    } finally {
      releaseCanvas(canvasSparse);
    }
  }

  return best;
}

async function decodeImageBlobToCanvas(blob: Blob, deg = 0): Promise<HTMLCanvasElement | null> {
  const clampScale = (w: number, h: number): { targetW: number; targetH: number } => {
    const maxDim = 2200;
    const ratio = Math.min(1, maxDim / Math.max(w, h));
    return {
      targetW: Math.max(1, Math.round(w * ratio)),
      targetH: Math.max(1, Math.round(h * ratio)),
    };
  };

  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const { targetW, targetH } = clampScale(bitmap.width, bitmap.height);
      const canvas = document.createElement('canvas');
      const swap = deg === 90 || deg === 270;
      canvas.width = swap ? targetH : targetW;
      canvas.height = swap ? targetW : targetH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        bitmap.close();
        releaseCanvas(canvas);
        return null;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.drawImage(bitmap, -targetW / 2, -targetH / 2, targetW, targetH);
      bitmap.close();
      return canvas;
    }
  } catch {
    // Fallback to HTMLImageElement below
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!(w > 0 && h > 0)) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        const { targetW, targetH } = clampScale(w, h);
        const canvas = document.createElement('canvas');
        const swap = deg === 90 || deg === 270;
        canvas.width = swap ? targetH : targetW;
        canvas.height = swap ? targetW : targetH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          URL.revokeObjectURL(url);
          releaseCanvas(canvas);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((deg * Math.PI) / 180);
        ctx.drawImage(img, -targetW / 2, -targetH / 2, targetW, targetH);
        URL.revokeObjectURL(url);
        resolve(canvas);
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

async function extractTextFromImageInBrowser(
  file: Blob
): Promise<{ text: string; method: 'ocr_image'; confidence: number }> {
  let uprightCanvas: HTMLCanvasElement | null = null;
  let best = { text: '', confidence: 0 };
  let bestDeg = 0;

  try {
    uprightCanvas = await decodeImageBlobToCanvas(file, 0);
    best = await runBrowserOcr(uprightCanvas || file);
  } finally {
    releaseCanvas(uprightCanvas);
  }

  let bestScore = scoreSpanishText(best.text, best.confidence);

  if (best.confidence < 62 || bestScore.anchors < 5) {
    for (const deg of [270, 90, 180]) {
      let rotated: HTMLCanvasElement | null = null;
      try {
        rotated = await decodeImageBlobToCanvas(file, deg);
        if (!rotated) continue;
        const resRot = await runBrowserOcr(rotated);
        const scoreRot = scoreSpanishText(resRot.text, resRot.confidence);
        if (scoreRot.score > bestScore.score) {
          best = resRot;
          bestDeg = deg;
          bestScore = scoreRot;
        }
        if (resRot.confidence >= 64 && scoreRot.anchors >= 7) {
          break;
        }
      } finally {
        releaseCanvas(rotated);
      }
    }
  }

  if (bestScore.alnum < 40 || bestScore.anchors < 3) {
    let baseCanvas: HTMLCanvasElement | null = null;
    let binCanvas: HTMLCanvasElement | null = null;
    try {
      baseCanvas = await decodeImageBlobToCanvas(file, bestDeg);
      if (baseCanvas) {
        binCanvas = toBinarizedContrastCanvas(baseCanvas, false);
        const resBin = await runBrowserOcr(binCanvas);
        const scoreBin = scoreSpanishText(resBin.text, resBin.confidence);
        if (scoreBin.score > bestScore.score || scoreBin.alnum > bestScore.alnum + 15) {
          best = resBin;
        }
      }
    } finally {
      if (binCanvas && binCanvas !== baseCanvas) releaseCanvas(binCanvas);
      releaseCanvas(baseCanvas);
    }
  }

  return {
    text: normalizeOcrArtifacts(best.text),
    method: 'ocr_image',
    confidence: Math.max(60, Math.min(98, best.confidence || 78)),
  };
}

async function extractTextFromPdfInBrowser(
  arrayBuffer: ArrayBuffer
): Promise<{ text: string; method: 'pdf_text' | 'ocr_pdf'; confidence: number }> {
  const origin = getOrigin();
  let loadingTask: pdfjsLib.PDFDocumentLoadingTask;
  let pdfDoc: pdfjsLib.PDFDocumentProxy;

  try {
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      worker: acquirePdfWorker(),
      cMapUrl: `${origin}/ocr/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${origin}/ocr/standard_fonts/`,
      verbosity: 0,
    });
    pdfDoc = await loadingTask.promise;
  } catch {
    resetPdfWorker();
    throw new Error('El archivo PDF está dañado, cifrado o tiene una estructura inválida.');
  }

  try {
    const pageCount = pdfDoc.numPages;
    if (pageCount <= 0) {
      throw new Error('El archivo PDF no contiene páginas legibles.');
    }

    const pagesToRead = Math.min(pageCount, 8);
    let embeddedText = '';

    for (let i = 1; i <= pagesToRead; i++) {
      try {
        const page = await pdfDoc.getPage(i);
        const raw = await extractEmbeddedTextFromPage(page);
        if (raw) embeddedText += raw + '\n';
        page.cleanup();
      } catch {
        // Skip malformed page text
      }
    }

    const cleanedEmbedded = stripPdfGeneratorNoise(embeddedText);
    const embeddedIsLegible = isLegibleEmbeddedPdfText(cleanedEmbedded);

    if (embeddedIsLegible) {
      const alnumCount = cleanedEmbedded.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]/g, '').length;
      if (alnumCount < 900 && !hasRecognizedInstitutionText(cleanedEmbedded)) {
        try {
          const page0 = await pdfDoc.getPage(1);
          const headerOcr = await ocrPdfPageSmart(page0, 0);
          page0.cleanup();
          if (headerOcr.text) {
            return {
              text: normalizeOcrArtifacts(`${cleanedEmbedded}\n${headerOcr.text}`),
              method: 'pdf_text',
              confidence: 94,
            };
          }
        } catch {
          // fallback to embedded text
        }
      }

      return {
        text: normalizeOcrArtifacts(cleanedEmbedded),
        method: 'pdf_text',
        confidence: 96,
      };
    }

    const maxScanPages = Math.min(pageCount, 6);
    const ocrTexts: string[] = [];
    let confSum = 0;
    let confCount = 0;

    for (let i = 1; i <= maxScanPages; i++) {
      if (i > 4 && ocrTexts.join(' ').replace(/\s+/g, '').length >= 120) {
        break;
      }
      try {
        const page = await pdfDoc.getPage(i);
        const ocrRes = await ocrPdfPageSmart(page, i - 1);
        page.cleanup();
        if (ocrRes.text) ocrTexts.push(ocrRes.text);
        if (ocrRes.confidence > 0) {
          confSum += ocrRes.confidence;
          confCount += 1;
        }
      } catch {
        // Skip unrenderable page while continuing remaining pages
      }
    }

    const combinedOcr = normalizeOcrArtifacts(ocrTexts.filter(Boolean).join('\n').trim());
    const avgConf = confCount > 0 ? Math.round(confSum / confCount) : 78;
    return {
      text: combinedOcr,
      method: 'ocr_pdf',
      confidence: Math.max(60, Math.min(98, avgConf)),
    };
  } finally {
    try {
      await pdfDoc.cleanup();
      await loadingTask.destroy();
    } catch {
      // ignore
    }
  }
}

export interface BrowserAnalyzeInput {
  file: File;
  fileName: string;
  mimeType: string;
  zipSource?: string;
  rutaInterna?: string;
}

export async function analyzeDocumentInBrowser(
  input: BrowserAnalyzeInput
): Promise<DocumentRecord> {
  const arrayBuffer = await input.file.arrayBuffer();
  const contentHash = await computeSha256Hex(arrayBuffer);

  const extracted =
    input.mimeType === 'application/pdf'
      ? await extractTextFromPdfInBrowser(arrayBuffer)
      : await extractTextFromImageInBrowser(input.file);

  return buildDocumentRecordFromExtractedText({
    id: crypto.randomUUID(),
    fileName: input.fileName,
    mimeType: input.mimeType,
    sizeBytes: input.file.size,
    zipSource: input.zipSource,
    rutaInterna: input.rutaInterna,
    text: extracted.text,
    method: extracted.method,
    confidence: extracted.confidence,
    contentHash,
  });
}
