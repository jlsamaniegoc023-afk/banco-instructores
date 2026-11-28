import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as mupdf from 'mupdf';
import { createWorker, PSM, type Worker as TesseractWorker } from 'tesseract.js';
import type { DocumentRecord } from '../src/types/documents.ts';
import type { BatchInputItem } from './geminiAnalyzer.ts';
import {
  buildDocumentRecordFromExtractedText,
  hasRecognizedInstitutionText,
  isLegibleEmbeddedPdfText,
  normalizeOcrArtifacts,
  scoreSpanishText,
  stripPdfGeneratorNoise,
} from '../src/utils/documentTextParser.ts';

const TESS_CACHE_DIR = path.join(os.tmpdir(), 'veridoc-tess-cache');

// Silence MuPDF C/WASM stderr warnings on malformed/oddly-encoded PDFs (e.g. "image width is zero")
let mupdfLogConfigured = false;
function ensureSilentMupdfLog(): void {
  if (mupdfLogConfigured) return;
  mupdfLogConfigured = true;
  try {
    if (typeof mupdf.setLog === 'function') {
      mupdf.setLog({
        error: () => {},
        warning: () => {},
      });
    }
  } catch {
    // Ignore if setLog is unavailable
  }
}

interface PooledServerWorker {
  worker: TesseractWorker;
  uses: number;
}

const MAX_TESS_WORKERS = 2;
const MAX_USES_PER_WORKER = 20;
const OCR_TIMEOUT_MS = 40_000;

const idleWorkers: PooledServerWorker[] = [];
const waitQueue: Array<{
  resolve: (pw: PooledServerWorker) => void;
  reject: (err: unknown) => void;
}> = [];
let activeWorkerCount = 0;

function terminateServerWorker(worker: TesseractWorker): void {
  try {
    void worker.terminate();
  } catch {
    // ignore
  }
}

async function createFreshServerWorker(): Promise<TesseractWorker> {
  if (!fs.existsSync(TESS_CACHE_DIR)) {
    fs.mkdirSync(TESS_CACHE_DIR, { recursive: true });
  }
  const localTrainedData = path.join(process.cwd(), 'spa.traineddata');
  const hasLocalTrainedData = fs.existsSync(localTrainedData);
  return createWorker('spa', 1, {
    cachePath: TESS_CACHE_DIR,
    ...(hasLocalTrainedData ? { langPath: process.cwd(), gzip: false } : {}),
    logger: () => {},
    errorHandler: () => {},
  });
}

function pumpWaitQueue(): void {
  while (waitQueue.length > 0 && idleWorkers.length > 0) {
    const waiter = waitQueue.shift()!;
    const pw = idleWorkers.pop()!;
    waiter.resolve(pw);
  }
  while (waitQueue.length > 0 && activeWorkerCount < MAX_TESS_WORKERS) {
    const waiter = waitQueue.shift()!;
    activeWorkerCount += 1;
    createFreshServerWorker()
      .then((worker) => waiter.resolve({ worker, uses: 0 }))
      .catch((err) => {
        activeWorkerCount = Math.max(0, activeWorkerCount - 1);
        pumpWaitQueue();
        waiter.reject(err);
      });
  }
}

async function acquireTesseractWorker(): Promise<PooledServerWorker> {
  if (idleWorkers.length > 0) {
    return idleWorkers.pop()!;
  }
  if (activeWorkerCount < MAX_TESS_WORKERS) {
    activeWorkerCount += 1;
    try {
      const worker = await createFreshServerWorker();
      return { worker, uses: 0 };
    } catch (err) {
      activeWorkerCount = Math.max(0, activeWorkerCount - 1);
      pumpWaitQueue();
      throw err;
    }
  }
  return new Promise<PooledServerWorker>((resolve, reject) => {
    waitQueue.push({ resolve, reject });
  });
}

function releaseTesseractWorker(pw: PooledServerWorker, damaged: boolean): void {
  pw.uses += 1;
  if (damaged || pw.uses >= MAX_USES_PER_WORKER) {
    terminateServerWorker(pw.worker);
    activeWorkerCount = Math.max(0, activeWorkerCount - 1);
    pumpWaitQueue();
    return;
  }

  const next = waitQueue.shift();
  if (next) {
    next.resolve(pw);
  } else {
    idleWorkers.push(pw);
  }
}

function withOcrTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Tiempo de espera agotado en el motor OCR del servidor.'));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function runTesseractOcrOnce(
  imageBuffer: Buffer,
  psm?: PSM
): Promise<{ text: string; confidence: number }> {
  const pw = await acquireTesseractWorker();
  let damaged = false;
  try {
    if (psm !== undefined) {
      await withOcrTimeout(pw.worker.setParameters({ tessedit_pageseg_mode: psm }), 10_000);
    }
    const result = await withOcrTimeout(pw.worker.recognize(imageBuffer), OCR_TIMEOUT_MS);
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
        await withOcrTimeout(pw.worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO }), 10_000);
      } catch {
        damaged = true;
      }
    }
    releaseTesseractWorker(pw, damaged);
  }
}

async function runTesseractOcr(
  imageBuffer: Buffer,
  psm?: PSM
): Promise<{ text: string; confidence: number }> {
  if (!imageBuffer || imageBuffer.length === 0) {
    return { text: '', confidence: 0 };
  }
  try {
    return await runTesseractOcrOnce(imageBuffer, psm);
  } catch {
    return await runTesseractOcrOnce(imageBuffer, psm);
  }
}

function renderPageToPng(
  page: mupdf.Page,
  scale: number,
  deg: number,
  colorSpace: 'gray' | 'rgb'
): Buffer | null {
  let pixmap: mupdf.Pixmap | null = null;
  try {
    const bounds = page.getBounds();
    const pageWidth = bounds[2] - bounds[0];
    const pageHeight = bounds[3] - bounds[1];
    if (!(pageWidth > 0 && pageHeight > 0)) {
      return null;
    }

    const matrix =
      deg === 0
        ? mupdf.Matrix.scale(scale, scale)
        : mupdf.Matrix.concat(mupdf.Matrix.scale(scale, scale), mupdf.Matrix.rotate(deg));

    pixmap = page.toPixmap(
      matrix,
      colorSpace === 'gray' ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB,
      false,
      true
    );
    if (pixmap.getWidth() <= 0 || pixmap.getHeight() <= 0) {
      return null;
    }
    return Buffer.from(pixmap.asPNG());
  } catch {
    return null;
  } finally {
    try {
      pixmap?.destroy();
    } catch {
      // ignore
    }
  }
}

async function ocrPageSmart(
  page: mupdf.Page,
  pageIndex: number
): Promise<{ text: string; confidence: number }> {
  const png0 = renderPageToPng(page, 2.0, 0, 'gray');
  if (!png0) return { text: '', confidence: 0 };

  let best = await runTesseractOcr(png0);
  let bestDeg = 0;
  let bestScore = scoreSpanishText(best.text, best.confidence);

  if (best.confidence < 62 || bestScore.anchors < 5) {
    for (const deg of [270, 90]) {
      const pngRot = renderPageToPng(page, 2.0, deg, 'gray');
      if (!pngRot) continue;
      const resRot = await runTesseractOcr(pngRot);
      const scoreRot = scoreSpanishText(resRot.text, resRot.confidence);
      if (scoreRot.score > bestScore.score) {
        best = resRot;
        bestDeg = deg;
        bestScore = scoreRot;
      }
      if (resRot.confidence >= 64 && scoreRot.anchors >= 7) {
        break;
      }
    }

    if (bestScore.anchors < 4) {
      const png180 = renderPageToPng(page, 2.0, 180, 'gray');
      if (png180) {
        const res180 = await runTesseractOcr(png180);
        const score180 = scoreSpanishText(res180.text, res180.confidence);
        if (score180.score > bestScore.score) {
          best = res180;
          bestDeg = 180;
          bestScore = score180;
        }
      }
    }
  }

  const titlePattern =
    /\b(bachiller|machiller|ingenier[oa]|ingenter[oa]|especialista|licenciad[oa]|tecn[oó]log[oa]|t[eé]cnic[oa]|c[eé]rnico|diplomad[oa]|seminario|congreso|capacitaci[oó]n|contrato|certifica)\b/i;
  let hasRecognizableTitle = titlePattern.test(best.text);

  if (pageIndex === 0 && (bestScore.anchors < 5 || !hasRecognizableTitle)) {
    const pngRgb = renderPageToPng(page, 2.0, bestDeg, 'rgb');
    if (pngRgb) {
      const resRgb = await runTesseractOcr(pngRgb);
      const scoreRgb = scoreSpanishText(resRgb.text, resRgb.confidence);
      const rgbHasTitle = titlePattern.test(resRgb.text);
      if (scoreRgb.score > bestScore.score + 2 || (!hasRecognizableTitle && rgbHasTitle)) {
        best = resRgb;
        hasRecognizableTitle = rgbHasTitle;
      }
    }
  }

  const hasSpecificDegreeOrRole =
    /\b(bachiller\s+(?:t[eé]cnico|acad[eé]mico)|ingenier[oa]|ingenter[oa]|ing\s+[a-z]\s+ambiental|especialista|licenciad[oa]|tecn[oó]log[oa]|t[eé]cnic[oa]\s+(?:laboral|en)|c[eé]rnico|mag[ií]ster|doctor[a]?|diplomad[oa]|seminario|congreso)\b/i.test(
      best.text
    );
  if (pageIndex === 0 && !hasSpecificDegreeOrRole) {
    const pngSparse = renderPageToPng(page, 3.0, bestDeg, 'rgb');
    if (pngSparse) {
      const resSparse = await runTesseractOcr(pngSparse, PSM.SPARSE_TEXT);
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
  }

  return best;
}

async function extractTextLocally(
  fileBuffer: Buffer,
  mimeType: string
): Promise<{ text: string; method: 'pdf_text' | 'ocr_pdf' | 'ocr_image'; confidence: number }> {
  if (mimeType === 'application/pdf') {
    ensureSilentMupdfLog();

    let doc: mupdf.Document;
    try {
      doc = mupdf.Document.openDocument(fileBuffer, 'application/pdf');
    } catch {
      throw new Error('El archivo PDF está dañado, cifrado o tiene una estructura inválida.');
    }

    try {
      const pageCount = doc.countPages();
      if (pageCount <= 0) {
        throw new Error('El archivo PDF no contiene páginas legibles.');
      }
      const pagesToRead = Math.min(pageCount, 6);

      let embeddedText = '';
      for (let i = 0; i < pagesToRead; i++) {
        let page: mupdf.Page | null = null;
        try {
          page = doc.loadPage(i);
          const raw = page.toStructuredText('preserve-whitespace').asText();
          if (raw) embeddedText += raw + '\n';
        } catch {
          // Skip malformed page text and allow OCR fallback
        } finally {
          try {
            page?.destroy();
          } catch {
            // ignore
          }
        }
      }

      const cleanedEmbedded = stripPdfGeneratorNoise(embeddedText);
      const embeddedIsLegible = isLegibleEmbeddedPdfText(cleanedEmbedded);

      if (embeddedIsLegible) {
        const alnumCount = cleanedEmbedded.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]/g, '').length;
        if (alnumCount < 900 && !hasRecognizedInstitutionText(cleanedEmbedded)) {
          let page0: mupdf.Page | null = null;
          try {
            page0 = doc.loadPage(0);
            const headerOcr = await ocrPageSmart(page0, 0);
            if (headerOcr.text) {
              return {
                text: normalizeOcrArtifacts(`${cleanedEmbedded}\n${headerOcr.text}`),
                method: 'pdf_text',
                confidence: 94,
              };
            }
          } catch {
            // fallback to embedded text
          } finally {
            try {
              page0?.destroy();
            } catch {
              // ignore
            }
          }
        }

        return {
          text: normalizeOcrArtifacts(cleanedEmbedded),
          method: 'pdf_text',
          confidence: 96,
        };
      }

      const ocrPages = Math.min(pageCount, 4);
      const ocrTexts: string[] = [];
      let confSum = 0;
      let confCount = 0;

      for (let i = 0; i < ocrPages; i++) {
        let page: mupdf.Page | null = null;
        try {
          page = doc.loadPage(i);
          const ocrRes = await ocrPageSmart(page, i);
          if (ocrRes.text) ocrTexts.push(ocrRes.text);
          if (ocrRes.confidence > 0) {
            confSum += ocrRes.confidence;
            confCount += 1;
          }
        } catch {
          // Skip unrenderable page while continuing remaining pages
        } finally {
          try {
            page?.destroy();
          } catch {
            // ignore
          }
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
        doc.destroy();
      } catch {
        // ignore
      }
    }
  }

  try {
    const ocrRes = await runTesseractOcr(fileBuffer);
    const metrics = scoreSpanishText(ocrRes.text, ocrRes.confidence);
    if (metrics.alnum >= 20 && ocrRes.confidence >= 60 && metrics.anchors >= 4) {
      return {
        text: normalizeOcrArtifacts(ocrRes.text),
        method: 'ocr_image',
        confidence: Math.max(60, Math.min(98, ocrRes.confidence || 78)),
      };
    }

    // Try MuPDF image decode + smart rotation/RGB/sparse recovery if sideways or unusual encoding
    ensureSilentMupdfLog();
    try {
      const imgDoc = mupdf.Document.openDocument(fileBuffer, mimeType);
      try {
        if (imgDoc.countPages() > 0) {
          const page = imgDoc.loadPage(0);
          try {
            const smart = await ocrPageSmart(page, 0);
            const smartMetrics = scoreSpanishText(smart.text, smart.confidence);
            if (smartMetrics.score >= metrics.score || smartMetrics.alnum > metrics.alnum) {
              return {
                text: normalizeOcrArtifacts(smart.text),
                method: 'ocr_image',
                confidence: Math.max(60, Math.min(98, smart.confidence || 78)),
              };
            }
          } finally {
            try {
              page.destroy();
            } catch {
              // ignore
            }
          }
        }
      } finally {
        try {
          imgDoc.destroy();
        } catch {
          // ignore
        }
      }
    } catch {
      // keep direct OCR result
    }

    return {
      text: normalizeOcrArtifacts(ocrRes.text),
      method: 'ocr_image',
      confidence: Math.max(60, Math.min(98, ocrRes.confidence || 78)),
    };
  } catch {
    ensureSilentMupdfLog();
    const imgDoc = mupdf.Document.openDocument(fileBuffer, mimeType);
    try {
      const page = imgDoc.loadPage(0);
      try {
        const smart = await ocrPageSmart(page, 0);
        return {
          text: normalizeOcrArtifacts(smart.text),
          method: 'ocr_image',
          confidence: Math.max(60, Math.min(98, smart.confidence || 78)),
        };
      } finally {
        try {
          page.destroy();
        } catch {
          // ignore
        }
      }
    } finally {
      try {
        imgDoc.destroy();
      } catch {
        // ignore
      }
    }
  }
}

export async function analyzeDocumentLocally(input: BatchInputItem): Promise<DocumentRecord> {
  const extracted = await extractTextLocally(input.fileBuffer, input.mimeType);
  return buildDocumentRecordFromExtractedText({
    id: crypto.randomUUID(),
    fileName: input.fileName,
    mimeType: input.mimeType,
    sizeBytes: input.fileBuffer.length,
    zipSource: input.zipSource,
    rutaInterna: input.rutaInterna,
    text: extracted.text,
    method: extracted.method,
    confidence: extracted.confidence,
  });
}

export async function analyzeDocumentsChunkLocally(
  items: BatchInputItem[]
): Promise<Array<{ itemId: string; record: DocumentRecord }>> {
  const settled = await Promise.allSettled(
    items.map(async (item) => ({
      itemId: item.itemId,
      record: await analyzeDocumentLocally(item),
    }))
  );

  const results: Array<{ itemId: string; record: DocumentRecord }> = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      results.push(outcome.value);
    }
  }
  return results;
}
