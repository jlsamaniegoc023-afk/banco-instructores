import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  clearAllPostulados,
  clearAllPostuladosRegistros,
  clearAllRecords,
  clearAllVacancies,
  clearFailedDocuments,
  consolidateApplicants,
  deleteApplicantRecords,
  deleteDocumentRecord,
  deleteFailedDocumentRecord,
  deletePostuladoRecord,
  deleteVacancyRecord,
  getAllDocuments,
  getDocumentById,
  getDocumentFilePath,
  getFailedDocuments,
  getPostulados,
  getPostuladosMeta,
  getPostuladosRegistros,
  getRequirementsProfile,
  getVacancies,
  getVacanciesMeta,
  getVacancyLinks,
  linkApplicantToVacancy,
  saveDocumentRecord,
  saveFailedDocumentRecord,
  savePostuladosMeta,
  saveRequirementsProfile,
  saveSinglePostulado,
  saveSingleVacancy,
  unlinkApplicantFromVacancy,
  updateDocumentRecord,
  upsertPostulados,
  upsertPostuladosRegistros,
  upsertVacancies,
} from './database.ts';
import type {
  DocumentRecord,
  FailedDocumentReason,
  FailedDocumentRecord,
  PostuladoAreaRecord,
  PostuladoRegistro,
  PostuladosSyncMeta,
  ReaderMode,
  RequirementsProfile,
  VacancyApplicantLink,
  VacancyRecord,
} from '../src/types/documents.ts';
import {
  analyzeDocumentsChunkWithGemini,
  analyzeDocumentWithGemini,
  type BatchInputItem,
  GeminiApiError,
} from './geminiAnalyzer.ts';
import { buildApplicantsWorkbookBuffer } from './excelExport.ts';
import {
  syncPublicPostuladosDriveFolder,
  syncPublicVacanciesDriveFolder,
} from './drivePublicSync.ts';
import { DEFAULT_POSTULADOS_DRIVE_FOLDER_ID } from '../src/utils/postuladosUtils.ts';
import { DEFAULT_VACANCIES_DRIVE_FOLDER_ID } from '../src/utils/vacancyUtils.ts';

function resolveReaderMode(_raw?: unknown): ReaderMode {
  return 'local_free';
}

function isQuotaOrKeyFallbackError(err: unknown): boolean {
  if (!(err instanceof GeminiApiError)) return false;
  return err.statusCode === 429 || err.statusCode === 403 || err.code === 'API_KEY_MISSING';
}

async function analyzeChunkWithMode(
  inputs: BatchInputItem[],
  mode: ReaderMode
): Promise<{ results: Array<{ itemId: string; record: DocumentRecord }>; usedLocalFallback: boolean }> {
  if (mode === 'local_free') {
    const { analyzeDocumentsChunkLocally } = await import('./localDocumentAnalyzer.ts');
    return {
      results: await analyzeDocumentsChunkLocally(inputs),
      usedLocalFallback: false,
    };
  }
  try {
    return {
      results: await analyzeDocumentsChunkWithGemini(inputs),
      usedLocalFallback: false,
    };
  } catch (err) {
    if (mode === 'hybrid' && isQuotaOrKeyFallbackError(err)) {
      const { analyzeDocumentsChunkLocally } = await import('./localDocumentAnalyzer.ts');
      return {
        results: await analyzeDocumentsChunkLocally(inputs),
        usedLocalFallback: true,
      };
    }
    throw err;
  }
}

async function analyzeSingleWithMode(
  input: BatchInputItem,
  mode: ReaderMode
): Promise<{ record: DocumentRecord; usedLocalFallback: boolean }> {
  if (mode === 'local_free') {
    const { analyzeDocumentLocally } = await import('./localDocumentAnalyzer.ts');
    return {
      record: await analyzeDocumentLocally(input),
      usedLocalFallback: false,
    };
  }
  try {
    return {
      record: await analyzeDocumentWithGemini(input),
      usedLocalFallback: false,
    };
  } catch (err) {
    if (mode === 'hybrid' && isQuotaOrKeyFallbackError(err)) {
      const { analyzeDocumentLocally } = await import('./localDocumentAnalyzer.ts');
      return {
        record: await analyzeDocumentLocally(input),
        usedLocalFallback: true,
      };
    }
    throw err;
  }
}

export const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

const TMP_BATCHES_DIR = IS_VERCEL
  ? path.join('/tmp', 'veridoc-tmp-batches')
  : path.resolve(process.cwd(), 'data', 'tmp_batches');

interface StagedItemMeta {
  itemId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  zipSource: string;
  rutaInterna: string;
  filePath: string;
}

function ensureTmpBatchesDir(): void {
  if (!fs.existsSync(TMP_BATCHES_DIR)) {
    fs.mkdirSync(TMP_BATCHES_DIR, { recursive: true });
  }
}

let cleanupIntervalStarted = false;
function startCleanupTimerIfNode(): void {
  if (IS_VERCEL || cleanupIntervalStarted) return;
  cleanupIntervalStarted = true;
  const timer = setInterval(() => {
    ensureTmpBatchesDir();
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    try {
      for (const entry of fs.readdirSync(TMP_BATCHES_DIR)) {
        const fullPath = path.join(TMP_BATCHES_DIR, entry);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory() && stat.mtimeMs < cutoff) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }, 15 * 60 * 1000);
  timer.unref();
}

function detectMimeType(fileName: string, providedMime?: string): string | null {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.bmp') return 'image/bmp';
  if (ext === '.tif' || ext === '.tiff') return 'image/tiff';
  if (ext === '.heic') return 'image/heic';
  if (ext === '.heif') return 'image/heif';
  if (
    providedMime &&
    [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/bmp',
      'image/tiff',
      'image/heic',
      'image/heif',
    ].includes(providedMime)
  ) {
    return providedMime;
  }
  return null;
}

function sniffMimeFromBuffer(buf: Buffer): { mimeType: string; isZip?: boolean } | null {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) {
    return { mimeType: 'application/zip', isZip: true };
  }
  const headStr = buf.subarray(0, Math.min(buf.length, 1024)).toString('latin1');
  if (headStr.includes('%PDF-')) {
    return { mimeType: 'application/pdf' };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { mimeType: 'image/png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg' };
  }
  if (headStr.startsWith('GIF87a') || headStr.startsWith('GIF89a')) {
    return { mimeType: 'image/gif' };
  }
  if (
    buf.length >= 12 &&
    headStr.slice(0, 4) === 'RIFF' &&
    headStr.slice(8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp' };
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return { mimeType: 'image/bmp' };
  }
  if (
    (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
    (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
  ) {
    return { mimeType: 'image/tiff' };
  }
  if (buf.length >= 12 && headStr.slice(4, 8) === 'ftyp') {
    const brand = headStr.slice(8, 12);
    if (['heic', 'heix', 'hevc', 'mif1'].includes(brand)) {
      return { mimeType: 'image/heic' };
    }
  }
  return null;
}

function isIgnorableZipEntry(entryPath: string): boolean {
  const baseName = path.basename(entryPath);
  if (!baseName) return true;
  if (entryPath.includes('__MACOSX/')) return true;
  if (baseName.startsWith('._') || baseName === '.DS_Store' || baseName === 'Thumbs.db') {
    return true;
  }
  return false;
}

interface SkippedZipItem {
  fileName: string;
  zipSource: string;
  rutaInterna: string;
  sizeBytes: number;
  motivo: FailedDocumentReason;
  detalleError: string;
}

async function extractZipRecursive(
  buffer: Buffer,
  zipLabel: string,
  batchDir: string,
  stagedList: StagedItemMeta[],
  skippedItems: SkippedZipItem[],
  depth = 0
): Promise<void> {
  if (depth > 3) return;
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files);

  for (const entry of entries) {
    if (entry.dir || isIgnorableZipEntry(entry.name)) {
      continue;
    }

    const baseName = path.basename(entry.name);
    const ext = path.extname(baseName).toLowerCase();

    if (ext === '.zip') {
      try {
        const nestedBuffer = await entry.async('nodebuffer');
        await extractZipRecursive(
          nestedBuffer,
          zipLabel,
          batchDir,
          stagedList,
          skippedItems,
          depth + 1
        );
      } catch (zipErr: unknown) {
        skippedItems.push({
          fileName: baseName,
          zipSource: zipLabel,
          rutaInterna: entry.name,
          sizeBytes: 0,
          motivo: 'archivo_vacio_o_danado',
          detalleError:
            zipErr instanceof Error
              ? `ZIP interno dañado o cifrado: ${zipErr.message}`
              : 'Archivo ZIP interno dañado o ilegible.',
        });
      }
      continue;
    }

    const fileBuffer = await entry.async('nodebuffer');
    if (fileBuffer.length === 0) {
      skippedItems.push({
        fileName: baseName,
        zipSource: zipLabel,
        rutaInterna: entry.name,
        sizeBytes: 0,
        motivo: 'archivo_vacio_o_danado',
        detalleError: 'El archivo tiene 0 bytes (vacío o dañado).',
      });
      continue;
    }

    let mimeType = detectMimeType(entry.name);
    if (!mimeType) {
      const sniffed = sniffMimeFromBuffer(fileBuffer);
      if (sniffed?.isZip) {
        try {
          await extractZipRecursive(
            fileBuffer,
            zipLabel,
            batchDir,
            stagedList,
            skippedItems,
            depth + 1
          );
        } catch (zipErr: unknown) {
          skippedItems.push({
            fileName: baseName,
            zipSource: zipLabel,
            rutaInterna: entry.name,
            sizeBytes: fileBuffer.length,
            motivo: 'archivo_vacio_o_danado',
            detalleError:
              zipErr instanceof Error
                ? `ZIP interno dañado o cifrado: ${zipErr.message}`
                : 'Archivo ZIP interno dañado o ilegible.',
          });
        }
        continue;
      }
      mimeType = sniffed?.mimeType ?? null;
    }

    if (!mimeType) {
      skippedItems.push({
        fileName: baseName,
        zipSource: zipLabel,
        rutaInterna: entry.name,
        sizeBytes: fileBuffer.length,
        motivo: 'formato_no_compatible',
        detalleError: `Formato no compatible (${ext || 'sin extensión'}). Solo se leen PDF, PNG, JPG, JPEG, WEBP, GIF, BMP, TIFF o HEIC.`,
      });
      continue;
    }

    const itemId = crypto.randomUUID();
    const filePath = path.join(batchDir, `${itemId}${ext || '.bin'}`);
    fs.writeFileSync(filePath, fileBuffer);

    stagedList.push({
      itemId,
      fileName: baseName,
      mimeType,
      sizeBytes: fileBuffer.length,
      zipSource: zipLabel,
      rutaInterna: entry.name,
      filePath,
    });
  }
}

export function createApiApp(): express.Express {
  startCleanupTimerIfNode();

  if (!IS_VERCEL) {
    const initialMeta = getPostuladosMeta();
    const needsInitialSync =
      getPostuladosRegistros().length === 0 ||
      !initialMeta.driveFileHash ||
      initialMeta.driveFolderId !== DEFAULT_POSTULADOS_DRIVE_FOLDER_ID;
    void syncPublicPostuladosDriveFolder(needsInitialSync);

    const initialVacMeta = getVacanciesMeta();
    const needsInitialVacSync =
      getVacancies().length === 0 ||
      !initialVacMeta.driveFileHash ||
      initialVacMeta.driveFolderId !== DEFAULT_VACANCIES_DRIVE_FOLDER_ID;
    void syncPublicVacanciesDriveFolder(needsInitialVacSync);

    const driveSyncTimer = setInterval(() => {
      void syncPublicPostuladosDriveFolder(false);
      void syncPublicVacanciesDriveFolder(false);
    }, 2 * 60 * 1000);
    driveSyncTimer.unref();
  }

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 150 * 1024 * 1024,
    },
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: IS_VERCEL ? 'vercel' : 'node',
    });
  });

  app.get('/api/database', async (_req, res) => {
    const preMeta = getPostuladosMeta();
    const preVacMeta = getVacanciesMeta();
    const needsPostuladosAwait =
      getPostuladosRegistros().length === 0 ||
      !preMeta.driveFileHash ||
      preMeta.driveFolderId !== DEFAULT_POSTULADOS_DRIVE_FOLDER_ID;
    const needsVacanciesAwait =
      getVacancies().length === 0 ||
      !preVacMeta.driveFileHash ||
      preVacMeta.driveFolderId !== DEFAULT_VACANCIES_DRIVE_FOLDER_ID;

    const initialSyncTasks: Array<Promise<unknown>> = [];
    if (needsPostuladosAwait) {
      initialSyncTasks.push(syncPublicPostuladosDriveFolder(true));
    } else if (!IS_VERCEL) {
      void syncPublicPostuladosDriveFolder(false);
    }

    if (needsVacanciesAwait) {
      initialSyncTasks.push(syncPublicVacanciesDriveFolder(true));
    } else if (!IS_VERCEL) {
      void syncPublicVacanciesDriveFolder(false);
    }

    if (initialSyncTasks.length > 0) {
      await Promise.all(initialSyncTasks);
    }

    const documents = getAllDocuments();
    const failedDocuments = getFailedDocuments();
    const requirementsProfile = getRequirementsProfile();
    const vacancies = getVacancies();
    const vacanciesMeta = getVacanciesMeta();
    const vacancyLinks = getVacancyLinks();
    const postulados = getPostulados();
    const postuladosRegistros = getPostuladosRegistros();
    const postuladosMeta = getPostuladosMeta();
    const applicants = consolidateApplicants(documents, requirementsProfile);
    const stats = {
      totalAspirantes: applicants.length,
      totalDocumentos: documents.length,
      hojasDeVida: documents.filter((d) => d.categoria === 'hoja_de_vida').length,
      academicos: documents.filter((d) => d.categoria === 'academico').length,
      laborales: documents.filter((d) => d.categoria === 'laboral').length,
      otros: documents.filter((d) => d.categoria === 'otro').length,
      noLeidos: failedDocuments.length,
    };
    res.json({
      applicants,
      documents,
      failedDocuments,
      vacancies,
      vacanciesMeta,
      vacancyLinks,
      postulados,
      postuladosRegistros,
      postuladosMeta,
      stats,
      requirementsProfile,
      runtime: IS_VERCEL ? 'vercel' : 'node',
    });
  });

  app.put('/api/requirements', (req, res) => {
    const updated = saveRequirementsProfile(req.body || {});
    const documents = getAllDocuments();
    const applicants = consolidateApplicants(documents, updated);
    res.json({ requirementsProfile: updated, applicants });
  });

  app.post('/api/vacancies/bulk', (req, res) => {
    const body = (req.body || {}) as { vacancies?: VacancyRecord[]; replaceAll?: boolean };
    const list = Array.isArray(body.vacancies) ? body.vacancies : [];
    const saved = upsertVacancies(list, Boolean(body.replaceAll), {
      source: 'excel',
      lastSyncAt: new Date().toISOString(),
    });
    res.json({
      vacancies: saved,
      vacancyLinks: getVacancyLinks(),
      vacanciesMeta: getVacanciesMeta(),
    });
  });

  app.post('/api/vacancies/sync', async (_req, res) => {
    await syncPublicVacanciesDriveFolder(true);
    res.json({
      vacancies: getVacancies(),
      vacancyLinks: getVacancyLinks(),
      vacanciesMeta: getVacanciesMeta(),
    });
  });

  app.post('/api/vacancies', (req, res) => {
    const vacancy = req.body as VacancyRecord;
    if (!vacancy || !vacancy.id || !vacancy.titulo) {
      res.status(400).json({ error: 'Datos de vacante incompletos.' });
      return;
    }
    const saved = saveSingleVacancy(vacancy);
    res.json({ vacancies: saved, vacanciesMeta: getVacanciesMeta() });
  });

  app.delete('/api/vacancies/:id', (req, res) => {
    const ok = deleteVacancyRecord(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Vacante no encontrada.' });
      return;
    }
    res.json({
      ok: true,
      vacancies: getVacancies(),
      vacancyLinks: getVacancyLinks(),
      vacanciesMeta: getVacanciesMeta(),
    });
  });

  app.delete('/api/vacancies', (_req, res) => {
    clearAllVacancies();
    res.json({
      ok: true,
      vacancies: [],
      vacancyLinks: [],
      vacanciesMeta: getVacanciesMeta(),
    });
  });

  app.post('/api/vacancy-links', (req, res) => {
    const { vacancyId, applicantId, nota } = (req.body || {}) as {
      vacancyId?: string;
      applicantId?: string;
      nota?: string;
    };
    if (!vacancyId || !applicantId) {
      res.status(400).json({ error: 'Faltan vacancyId o applicantId.' });
      return;
    }
    const links = linkApplicantToVacancy(vacancyId, applicantId, nota);
    res.json({ vacancyLinks: links });
  });

  app.delete('/api/vacancy-links', (req, res) => {
    const { vacancyId, applicantId } = (req.body || {}) as {
      vacancyId?: string;
      applicantId?: string;
    };
    if (!vacancyId || !applicantId) {
      res.status(400).json({ error: 'Faltan vacancyId o applicantId.' });
      return;
    }
    const links = unlinkApplicantFromVacancy(vacancyId, applicantId);
    res.json({ vacancyLinks: links });
  });

  app.post('/api/postulados/bulk', (req, res) => {
    const body = (req.body || {}) as {
      postulados?: PostuladoAreaRecord[];
      replaceAll?: boolean;
      meta?: Partial<PostuladosSyncMeta>;
    };
    const list = Array.isArray(body.postulados) ? body.postulados : [];
    const saved = upsertPostulados(list, body.replaceAll !== false, body.meta);
    res.json(saved);
  });

  app.post('/api/postulados', (req, res) => {
    const item = req.body as PostuladoAreaRecord;
    if (!item || !item.id || !item.etiqueta || typeof item.numeroInscritos !== 'number') {
      res.status(400).json({ error: 'Datos de postulados incompletos.' });
      return;
    }
    const postulados = saveSinglePostulado(item);
    res.json({ postulados });
  });

  app.patch('/api/postulados/meta', (req, res) => {
    const updates = (req.body || {}) as Partial<PostuladosSyncMeta>;
    const postuladosMeta = savePostuladosMeta(updates);
    res.json({ postuladosMeta });
  });

  app.delete('/api/postulados/:id', (req, res) => {
    const ok = deletePostuladoRecord(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Área de postulados no encontrada.' });
      return;
    }
    res.json({ ok: true, postulados: getPostulados() });
  });

  app.post('/api/postulados/registros/bulk', (req, res) => {
    const body = (req.body || {}) as {
      registros?: PostuladoRegistro[];
      replaceAll?: boolean;
      meta?: Partial<PostuladosSyncMeta>;
    };
    const list = Array.isArray(body.registros) ? body.registros : [];
    const saved = upsertPostuladosRegistros(list, body.replaceAll !== false, body.meta);
    res.json(saved);
  });

  app.post('/api/postulados/sync', async (_req, res) => {
    await syncPublicPostuladosDriveFolder(true);
    res.json({
      postulados: getPostulados(),
      postuladosRegistros: getPostuladosRegistros(),
      postuladosMeta: getPostuladosMeta(),
    });
  });

  app.delete('/api/postulados/registros', (_req, res) => {
    clearAllPostuladosRegistros();
    res.json({
      ok: true,
      postulados: [],
      postuladosRegistros: [],
      postuladosMeta: getPostuladosMeta(),
    });
  });

  app.delete('/api/postulados', (_req, res) => {
    clearAllPostulados();
    res.json({
      ok: true,
      postulados: [],
      postuladosRegistros: [],
      postuladosMeta: getPostuladosMeta(),
    });
  });

  // Unpack a .zip archive recursively and stage ALL PDFs & images on disk
  app.post('/api/unpack-zip', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No se recibió ningún archivo comprimido.' });
        return;
      }

      ensureTmpBatchesDir();
      const batchId = crypto.randomUUID();
      const batchDir = path.join(TMP_BATCHES_DIR, batchId);
      fs.mkdirSync(batchDir, { recursive: true });

      const stagedList: StagedItemMeta[] = [];
      const skippedItems: SkippedZipItem[] = [];

      try {
        await extractZipRecursive(
          file.buffer,
          file.originalname,
          batchDir,
          stagedList,
          skippedItems
        );
      } catch (zipErr: unknown) {
        fs.rmSync(batchDir, { recursive: true, force: true });
        const detail =
          zipErr instanceof Error
            ? `No se pudo abrir el ZIP (${zipErr.message}).`
            : 'Archivo ZIP corrupto o cifrado.';
        saveFailedDocumentRecord({
          archivoOrigen: file.originalname,
          archivoContenedorZip: file.originalname,
          rutaInterna: file.originalname,
          mimeType: file.mimetype || 'application/zip',
          tamanoBytes: file.size || 0,
          motivo: 'archivo_vacio_o_danado',
          detalleError: detail,
        });
        res.status(400).json({ error: detail });
        return;
      }

      for (const skipped of skippedItems) {
        saveFailedDocumentRecord({
          archivoOrigen: skipped.fileName,
          archivoContenedorZip: skipped.zipSource,
          rutaInterna: skipped.rutaInterna,
          tamanoBytes: skipped.sizeBytes,
          motivo: skipped.motivo,
          detalleError: skipped.detalleError,
        });
      }

      const skippedFiles = skippedItems.map((s) => s.fileName);

      if (stagedList.length === 0) {
        fs.rmSync(batchDir, { recursive: true, force: true });
        res.status(400).json({
          error:
            'El archivo ZIP no contiene documentos PDF o imágenes compatibles (PDF, PNG, JPG, WEBP).',
          skippedFiles,
        });
        return;
      }

      stagedList.sort((a, b) => {
        const z = a.zipSource.localeCompare(b.zipSource, undefined, {
          numeric: true,
          sensitivity: 'base',
        });
        if (z !== 0) return z;
        return a.rutaInterna.localeCompare(b.rutaInterna, undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      });

      const manifestPath = path.join(batchDir, 'manifest.json');
      fs.writeFileSync(manifestPath, JSON.stringify(stagedList, null, 2), 'utf-8');

      res.json({
        batchId,
        zipName: file.originalname,
        items: stagedList.map(({ itemId, fileName, mimeType, sizeBytes, zipSource, rutaInterna }) => ({
          itemId,
          fileName,
          mimeType,
          sizeBytes,
          zipSource,
          rutaInterna,
        })),
        skippedFiles,
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'No se pudo descomprimir el archivo ZIP.';
      res.status(500).json({ error: message });
    }
  });

  // Process a chunk of staged ZIP items according to selected readerMode
  app.post('/api/process-batch-chunk', async (req, res) => {
    try {
      const { batchId, itemIds, readerMode: rawMode } = req.body as {
        batchId?: string;
        itemIds?: string[];
        readerMode?: ReaderMode;
      };
      const readerMode = resolveReaderMode(rawMode);
      if (!batchId || !Array.isArray(itemIds) || itemIds.length === 0) {
        res.status(400).json({ error: 'Faltan batchId o itemIds.' });
        return;
      }

      const safeBatchId = path.basename(batchId);
      const batchDir = path.join(TMP_BATCHES_DIR, safeBatchId);
      const manifestPath = path.join(batchDir, 'manifest.json');

      if (!fs.existsSync(manifestPath)) {
        res.status(404).json({
          error: 'El lote temporal expiró. Vuelve a cargar el archivo comprimido.',
        });
        return;
      }

      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as StagedItemMeta[];
      const inputs = itemIds
        .map((id) => manifest.find((m) => m.itemId === id))
        .filter((m): m is StagedItemMeta => Boolean(m && fs.existsSync(m.filePath)))
        .map((m) => ({
          itemId: m.itemId,
          fileName: m.fileName,
          mimeType: m.mimeType,
          zipSource: m.zipSource,
          rutaInterna: m.rutaInterna,
          filePath: m.filePath,
          fileBuffer: fs.readFileSync(m.filePath),
        }));

      if (inputs.length === 0) {
        res.status(404).json({ error: 'Los archivos del lote ya fueron procesados o expiraron.' });
        return;
      }

      const savedDocs: Array<{ itemId: string; document: ReturnType<typeof saveDocumentRecord> }> =
        [];
      const itemErrors: Array<{ itemId: string; error: string }> = [];
      let usedLocalFallback = false;

      try {
        const chunkOut = await analyzeChunkWithMode(inputs, readerMode);
        usedLocalFallback = chunkOut.usedLocalFallback;
        const chunkResults = chunkOut.results;
        const matchedIds = new Set(chunkResults.map((r) => r.itemId));

        for (const result of chunkResults) {
          const src = inputs.find((i) => i.itemId === result.itemId);
          const saved = saveDocumentRecord(result.record, src?.fileBuffer);
          savedDocs.push({ itemId: result.itemId, document: saved });
          if (src) {
            try {
              fs.unlinkSync(src.filePath);
            } catch {
              // ignore
            }
          }
        }

        const missingInputs = inputs.filter((i) => !matchedIds.has(i.itemId));
        if (missingInputs.length > 0) {
          await Promise.all(
            missingInputs.map(async (missing) => {
              try {
                const effectiveMode = usedLocalFallback ? 'local_free' : readerMode;
                const singleOut = await analyzeSingleWithMode(missing, effectiveMode);
                if (singleOut.usedLocalFallback) usedLocalFallback = true;
                const saved = saveDocumentRecord(singleOut.record, missing.fileBuffer);
                savedDocs.push({ itemId: missing.itemId, document: saved });
                try {
                  fs.unlinkSync(missing.filePath);
                } catch {
                  // ignore
                }
              } catch (singleErr: unknown) {
                if (singleErr instanceof GeminiApiError && singleErr.statusCode === 429) {
                  throw singleErr;
                }
                const msg =
                  singleErr instanceof Error ? singleErr.message : 'Error analizando archivo.';
                itemErrors.push({ itemId: missing.itemId, error: msg });
                saveFailedDocumentRecord({
                  archivoOrigen: missing.fileName,
                  archivoContenedorZip: missing.zipSource || 'Carga directa',
                  rutaInterna: missing.rutaInterna,
                  mimeType: missing.mimeType,
                  tamanoBytes: missing.fileBuffer.length,
                  motivo: 'error_ocr',
                  detalleError: msg,
                  batchId: safeBatchId,
                  itemId: missing.itemId,
                });
              }
            })
          );
        }
      } catch (chunkErr: unknown) {
        if (chunkErr instanceof GeminiApiError && chunkErr.statusCode === 429) {
          for (const inp of inputs) {
            if (!savedDocs.some((s) => s.itemId === inp.itemId)) {
              saveFailedDocumentRecord({
                archivoOrigen: inp.fileName,
                archivoContenedorZip: inp.zipSource || 'Carga directa',
                rutaInterna: inp.rutaInterna,
                mimeType: inp.mimeType,
                tamanoBytes: inp.fileBuffer.length,
                motivo: 'cuota_api',
                detalleError: chunkErr.message,
                batchId: safeBatchId,
                itemId: inp.itemId,
              });
            }
          }
          res.status(429).json({
            error: chunkErr.message,
            code: chunkErr.code,
            documents: savedDocs,
          });
          return;
        }
        if (chunkErr instanceof GeminiApiError && chunkErr.statusCode === 403) {
          res.status(403).json({
            error: chunkErr.message,
            code: chunkErr.code,
          });
          return;
        }

        if (inputs.length > 1) {
          const settled = await Promise.allSettled(
            inputs.map(async (singleInput) => {
              const singleOut = await analyzeSingleWithMode(singleInput, readerMode);
              if (singleOut.usedLocalFallback) usedLocalFallback = true;
              const saved = saveDocumentRecord(singleOut.record, singleInput.fileBuffer);
              savedDocs.push({ itemId: singleInput.itemId, document: saved });
              try {
                fs.unlinkSync(singleInput.filePath);
              } catch {
                // ignore
              }
            })
          );

          for (let idx = 0; idx < settled.length; idx++) {
            const outcome = settled[idx];
            if (outcome.status === 'rejected') {
              const singleErr = outcome.reason;
              const singleInput = inputs[idx];
              if (singleErr instanceof GeminiApiError && singleErr.statusCode === 429) {
                res.status(429).json({
                  error: singleErr.message,
                  code: singleErr.code,
                  documents: savedDocs,
                });
                return;
              }
              const msg =
                singleErr instanceof Error ? singleErr.message : 'Error analizando archivo.';
              itemErrors.push({ itemId: singleInput.itemId, error: msg });
              saveFailedDocumentRecord({
                archivoOrigen: singleInput.fileName,
                archivoContenedorZip: singleInput.zipSource || 'Carga directa',
                rutaInterna: singleInput.rutaInterna,
                mimeType: singleInput.mimeType,
                tamanoBytes: singleInput.fileBuffer.length,
                motivo: 'error_ocr',
                detalleError: msg,
                batchId: safeBatchId,
                itemId: singleInput.itemId,
              });
            }
          }
        } else {
          const singleInput = inputs[0];
          const msg = chunkErr instanceof Error ? chunkErr.message : 'Error analizando archivo.';
          itemErrors.push({ itemId: singleInput.itemId, error: msg });
          saveFailedDocumentRecord({
            archivoOrigen: singleInput.fileName,
            archivoContenedorZip: singleInput.zipSource || 'Carga directa',
            rutaInterna: singleInput.rutaInterna,
            mimeType: singleInput.mimeType,
            tamanoBytes: singleInput.fileBuffer.length,
            motivo: 'error_ocr',
            detalleError: msg,
            batchId: safeBatchId,
            itemId: singleInput.itemId,
          });
        }
      }

      res.json({ documents: savedDocs, errors: itemErrors, usedLocalFallback });
    } catch (error: unknown) {
      if (error instanceof GeminiApiError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error al procesar el lote.';
      res.status(500).json({ error: message });
    }
  });

  // Process a single staged ZIP item via Gemini OCR
  app.post('/api/process-batch-item', async (req, res) => {
    try {
      const { batchId, itemId, readerMode: rawMode } = req.body as {
        batchId?: string;
        itemId?: string;
        readerMode?: ReaderMode;
      };
      const readerMode = resolveReaderMode(rawMode);
      if (!batchId || !itemId) {
        res.status(400).json({ error: 'Faltan batchId o itemId.' });
        return;
      }

      const safeBatchId = path.basename(batchId);
      const batchDir = path.join(TMP_BATCHES_DIR, safeBatchId);
      const manifestPath = path.join(batchDir, 'manifest.json');

      if (!fs.existsSync(manifestPath)) {
        res.status(404).json({
          error: 'El lote temporal expiró. Vuelve a cargar el archivo comprimido.',
        });
        return;
      }

      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as StagedItemMeta[];
      const item = manifest.find((m) => m.itemId === itemId);

      if (!item || !fs.existsSync(item.filePath)) {
        res.status(404).json({
          error: 'El archivo temporal ya fue procesado o no está disponible.',
        });
        return;
      }

      const buffer = fs.readFileSync(item.filePath);

      const analyzedOut = await analyzeSingleWithMode(
        {
          itemId: item.itemId,
          fileBuffer: buffer,
          fileName: item.fileName,
          mimeType: item.mimeType,
          zipSource: item.zipSource,
          rutaInterna: item.rutaInterna,
        },
        readerMode
      );

      const saved = saveDocumentRecord(analyzedOut.record, buffer);

      try {
        fs.unlinkSync(item.filePath);
      } catch {
        // Ignore temp file cleanup error
      }

      res.json({ document: saved, usedLocalFallback: analyzedOut.usedLocalFallback });
    } catch (error: unknown) {
      if (error instanceof GeminiApiError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Error al analizar el documento.';
      res.status(500).json({ error: message });
    }
  });

  // Stateless multi-file PDF/image batch upload & OCR analysis (works identically on Vercel & Node)
  app.post('/api/analyze-files', upload.array('files', 12), async (req, res) => {
    try {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'No se recibieron archivos.' });
        return;
      }
      const readerMode = resolveReaderMode(req.body?.readerMode);

      let metaList: Array<{ zipSource?: string; rutaInterna?: string }> = [];
      if (typeof req.body?.meta === 'string') {
        try {
          const parsed = JSON.parse(req.body.meta);
          if (Array.isArray(parsed)) metaList = parsed;
        } catch {
          // ignore malformed meta
        }
      }

      const inputs: BatchInputItem[] = [];
      const rejected: Array<{
        fileName: string;
        zipSource: string;
        rutaInterna: string;
        error: string;
        motivo: FailedDocumentReason;
        tamanoBytes: number;
      }> = [];

      files.forEach((file, idx) => {
        const meta = metaList[idx] || {};
        const zipSource = meta.zipSource || 'Carga directa';
        const rutaInterna = meta.rutaInterna || file.originalname;
        const detectedMime =
          detectMimeType(file.originalname, file.mimetype) ||
          sniffMimeFromBuffer(file.buffer)?.mimeType ||
          null;
        const mimeType = detectedMime === 'application/zip' ? null : detectedMime;

        if (!mimeType) {
          const errText = 'Formato no soportado. Usa PDF, PNG, JPG, JPEG o WEBP.';
          rejected.push({
            fileName: file.originalname,
            zipSource,
            rutaInterna,
            error: errText,
            motivo: 'formato_no_compatible',
            tamanoBytes: file.size || 0,
          });
          saveFailedDocumentRecord({
            archivoOrigen: file.originalname,
            archivoContenedorZip: zipSource,
            rutaInterna,
            mimeType: file.mimetype,
            tamanoBytes: file.size || 0,
            motivo: 'formato_no_compatible',
            detalleError: errText,
          });
          return;
        }
        if (file.buffer.length === 0) {
          const errText = 'El archivo está vacío (0 bytes).';
          rejected.push({
            fileName: file.originalname,
            zipSource,
            rutaInterna,
            error: errText,
            motivo: 'archivo_vacio_o_danado',
            tamanoBytes: 0,
          });
          saveFailedDocumentRecord({
            archivoOrigen: file.originalname,
            archivoContenedorZip: zipSource,
            rutaInterna,
            mimeType,
            tamanoBytes: 0,
            motivo: 'archivo_vacio_o_danado',
            detalleError: errText,
          });
          return;
        }
        inputs.push({
          itemId: file.originalname + '_' + crypto.randomUUID().slice(0, 6),
          fileBuffer: file.buffer,
          fileName: file.originalname,
          mimeType,
          zipSource: meta.zipSource,
          rutaInterna,
        });
      });

      if (inputs.length === 0) {
        res.status(400).json({
          error: rejected[0]?.error || 'Ningún archivo compatible.',
          rejected,
        });
        return;
      }

      const savedDocs: DocumentRecord[] = [];
      const itemErrors: Array<{
        fileName: string;
        zipSource: string;
        rutaInterna: string;
        error: string;
      }> = [];

      let usedLocalFallback = false;

      try {
        const chunkOut = await analyzeChunkWithMode(inputs, readerMode);
        usedLocalFallback = chunkOut.usedLocalFallback;
        const chunkResults = chunkOut.results;
        const matchedIds = new Set(chunkResults.map((r) => r.itemId));

        for (const r of chunkResults) {
          const src = inputs.find((i) => i.itemId === r.itemId);
          savedDocs.push(saveDocumentRecord(r.record, src?.fileBuffer));
        }

        const missingInputs = inputs.filter((i) => !matchedIds.has(i.itemId));
        if (missingInputs.length > 0) {
          await Promise.all(
            missingInputs.map(async (missing) => {
              try {
                const effectiveMode = usedLocalFallback ? 'local_free' : readerMode;
                const singleOut = await analyzeSingleWithMode(missing, effectiveMode);
                if (singleOut.usedLocalFallback) usedLocalFallback = true;
                savedDocs.push(saveDocumentRecord(singleOut.record, missing.fileBuffer));
              } catch (singleErr: unknown) {
                if (singleErr instanceof GeminiApiError && singleErr.statusCode === 429) {
                  throw singleErr;
                }
                const msg =
                  singleErr instanceof Error
                    ? singleErr.message
                    : 'El archivo no pudo ser leído por el motor OCR.';
                itemErrors.push({
                  fileName: missing.fileName,
                  zipSource: missing.zipSource || 'Carga directa',
                  rutaInterna: missing.rutaInterna || missing.fileName,
                  error: msg,
                });
                saveFailedDocumentRecord({
                  archivoOrigen: missing.fileName,
                  archivoContenedorZip: missing.zipSource || 'Carga directa',
                  rutaInterna: missing.rutaInterna || missing.fileName,
                  mimeType: missing.mimeType,
                  tamanoBytes: missing.fileBuffer.length,
                  motivo: 'error_ocr',
                  detalleError: msg,
                });
              }
            })
          );
        }
      } catch (chunkErr: unknown) {
        if (chunkErr instanceof GeminiApiError && (chunkErr.statusCode === 429 || chunkErr.statusCode === 403)) {
          throw chunkErr;
        }
        if (inputs.length > 1) {
          const settled = await Promise.allSettled(
            inputs.map(async (inp) => {
              const singleOut = await analyzeSingleWithMode(inp, readerMode);
              if (singleOut.usedLocalFallback) usedLocalFallback = true;
              savedDocs.push(saveDocumentRecord(singleOut.record, inp.fileBuffer));
            })
          );
          settled.forEach((outcome, idx) => {
            if (outcome.status === 'rejected') {
              const inp = inputs[idx];
              const msg =
                outcome.reason instanceof Error
                  ? outcome.reason.message
                  : 'Error analizando archivo.';
              itemErrors.push({
                fileName: inp.fileName,
                zipSource: inp.zipSource || 'Carga directa',
                rutaInterna: inp.rutaInterna || inp.fileName,
                error: msg,
              });
              saveFailedDocumentRecord({
                archivoOrigen: inp.fileName,
                archivoContenedorZip: inp.zipSource || 'Carga directa',
                rutaInterna: inp.rutaInterna || inp.fileName,
                mimeType: inp.mimeType,
                tamanoBytes: inp.fileBuffer.length,
                motivo: 'error_ocr',
                detalleError: msg,
              });
            }
          });
        } else {
          const inp = inputs[0];
          const msg = chunkErr instanceof Error ? chunkErr.message : 'Error analizando archivo.';
          itemErrors.push({
            fileName: inp.fileName,
            zipSource: inp.zipSource || 'Carga directa',
            rutaInterna: inp.rutaInterna || inp.fileName,
            error: msg,
          });
          saveFailedDocumentRecord({
            archivoOrigen: inp.fileName,
            archivoContenedorZip: inp.zipSource || 'Carga directa',
            rutaInterna: inp.rutaInterna || inp.fileName,
            mimeType: inp.mimeType,
            tamanoBytes: inp.fileBuffer.length,
            motivo: 'error_ocr',
            detalleError: msg,
          });
        }
      }

      res.json({ documents: savedDocs, rejected, errors: itemErrors, usedLocalFallback });
    } catch (error: unknown) {
      if (error instanceof GeminiApiError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error al analizar los archivos.';
      res.status(500).json({ error: message });
    }
  });

  // Direct single-file PDF or image upload & OCR analysis
  app.post('/api/analyze-file', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No se recibió ningún archivo.' });
        return;
      }
      const detectedMime =
        detectMimeType(file.originalname, file.mimetype) ||
        sniffMimeFromBuffer(file.buffer)?.mimeType ||
        null;
      const mimeType = detectedMime === 'application/zip' ? null : detectedMime;
      if (!mimeType) {
        res.status(400).json({
          error: 'Formato no soportado. Sube archivos PDF, PNG, JPG, JPEG, WEBP o ZIP.',
        });
        return;
      }

      const readerMode = resolveReaderMode(req.body?.readerMode);
      const analyzedOut = await analyzeSingleWithMode(
        {
          itemId: crypto.randomUUID(),
          fileBuffer: file.buffer,
          fileName: file.originalname,
          mimeType,
        },
        readerMode
      );

      const saved = saveDocumentRecord(analyzedOut.record, file.buffer);
      res.json({ document: saved, usedLocalFallback: analyzedOut.usedLocalFallback });
    } catch (error: unknown) {
      if (error instanceof GeminiApiError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error al analizar el archivo.';
      res.status(500).json({ error: message });
    }
  });

  // Save a locally analyzed document record (+ optional source file) into persistent DB
  app.post('/api/documents/save', upload.single('file'), (req, res) => {
    try {
      let rawRecord: unknown = req.body?.record ?? req.body;
      if (typeof rawRecord === 'string') {
        rawRecord = JSON.parse(rawRecord);
      }
      if (!rawRecord || typeof rawRecord !== 'object') {
        res.status(400).json({ error: 'Registro documental inválido.' });
        return;
      }
      const record = rawRecord as DocumentRecord;
      if (!record.archivoOrigen || !record.categoria) {
        res.status(400).json({ error: 'Faltan campos obligatorios del documento.' });
        return;
      }
      const saved = saveDocumentRecord(
        {
          ...record,
          id: record.id || crypto.randomUUID(),
          fechaProcesamiento: record.fechaProcesamiento || new Date().toISOString(),
        },
        req.file?.buffer
      );
      res.json({ document: saved });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el documento.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/failed-documents/save', (req, res) => {
    try {
      const body = req.body as
        | { items?: Array<Omit<FailedDocumentRecord, 'id' | 'fechaIntento'>> }
        | Omit<FailedDocumentRecord, 'id' | 'fechaIntento'>;
      const list = Array.isArray((body as { items?: unknown }).items)
        ? (body as { items: Array<Omit<FailedDocumentRecord, 'id' | 'fechaIntento'>> }).items
        : [body as Omit<FailedDocumentRecord, 'id' | 'fechaIntento'>];
      const saved = list
        .filter((it) => it && it.archivoOrigen && it.motivo)
        .map((it) => saveFailedDocumentRecord(it));
      res.json({ failedDocuments: saved });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudieron registrar los archivos omitidos.';
      res.status(500).json({ error: msg });
    }
  });

  // Serve original uploaded PDF/image file for visual inspection
  app.get('/api/documents/:id/file', (req, res) => {
    const doc = getDocumentById(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    const filePath = getDocumentFilePath(doc.id);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Archivo binario no disponible.' });
      return;
    }
    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(doc.archivoOrigen)}"`
    );
    fs.createReadStream(filePath).pipe(res);
  });

  app.patch('/api/documents/:id', (req, res) => {
    const updated = updateDocumentRecord(req.params.id, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    res.json({ document: updated });
  });

  app.delete('/api/documents/:id', (req, res) => {
    const ok = deleteDocumentRecord(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/applicants/:id', (req, res) => {
    const removed = deleteApplicantRecords(req.params.id);
    if (removed === 0) {
      res.status(404).json({ error: 'Aspirante no encontrado.' });
      return;
    }
    res.json({ ok: true, removed });
  });

  app.delete('/api/database', (_req, res) => {
    clearAllRecords();
    res.json({ ok: true });
  });

  app.delete('/api/failed-documents/:id', (req, res) => {
    const ok = deleteFailedDocumentRecord(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Registro no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/failed-documents', (_req, res) => {
    clearFailedDocuments();
    res.json({ ok: true });
  });

  // Export structured database as a multi-sheet XLSX workbook (1 sheet per applicant)
  async function handleXlsxExport(
    documents: DocumentRecord[],
    failedDocuments: FailedDocumentRecord[],
    requirementsProfile: RequirementsProfile,
    vacancies: VacancyRecord[],
    vacancyLinks: VacancyApplicantLink[],
    postulados: PostuladoAreaRecord[],
    postuladosRegistros: PostuladoRegistro[],
    res: express.Response
  ): Promise<void> {
    const applicants = consolidateApplicants(documents, requirementsProfile);
    const buffer = await buildApplicantsWorkbookBuffer(
      applicants,
      documents,
      requirementsProfile,
      failedDocuments,
      vacancies,
      vacancyLinks,
      postulados,
      postuladosRegistros
    );

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Revision_Aspirantes_Banco_Instructores.xlsx"'
    );
    res.send(buffer);
  }

  app.get('/api/export/xlsx', async (_req, res) => {
    try {
      await handleXlsxExport(
        getAllDocuments(),
        getFailedDocuments(),
        getRequirementsProfile(),
        getVacancies(),
        getVacancyLinks(),
        getPostulados(),
        getPostuladosRegistros(),
        res
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error generando el archivo Excel.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/export/xlsx', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        documents?: DocumentRecord[];
        failedDocuments?: FailedDocumentRecord[];
        requirementsProfile?: RequirementsProfile;
        vacancies?: VacancyRecord[];
        vacancyLinks?: VacancyApplicantLink[];
        postulados?: PostuladoAreaRecord[];
        postuladosRegistros?: PostuladoRegistro[];
      };
      const documents = Array.isArray(body.documents) ? body.documents : getAllDocuments();
      const failedDocuments = Array.isArray(body.failedDocuments)
        ? body.failedDocuments
        : getFailedDocuments();
      const requirementsProfile = body.requirementsProfile ?? getRequirementsProfile();
      const vacancies = Array.isArray(body.vacancies) ? body.vacancies : getVacancies();
      const vacancyLinks = Array.isArray(body.vacancyLinks) ? body.vacancyLinks : getVacancyLinks();
      const postulados = Array.isArray(body.postulados) ? body.postulados : getPostulados();
      const postuladosRegistros = Array.isArray(body.postuladosRegistros)
        ? body.postuladosRegistros
        : getPostuladosRegistros();

      await handleXlsxExport(
        documents,
        failedDocuments,
        requirementsProfile,
        vacancies,
        vacancyLinks,
        postulados,
        postuladosRegistros,
        res
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error generando el archivo Excel.';
      res.status(500).json({ error: msg });
    }
  });

  function handleCsvExport(
    documents: DocumentRecord[],
    requirementsProfile: RequirementsProfile | undefined,
    res: express.Response
  ): void {
    const applicants = consolidateApplicants(documents, requirementsProfile);
    const rows = applicants.map((a) => ({
      Nombre: a.nombreCompleto,
      Identificacion: a.identificacion,
      Profesion: a.profesionPrincipal,
      NivelAcademico: a.nivelAcademicoMaximo,
      UltimaEmpresa: a.ultimaEmpresa,
      UltimoCargo: a.ultimoCargo,
      Experiencia: a.experienciaTotalEstimada,
      DocsAcademicos: a.documentosAcademicos,
      DocsLaborales: a.documentosLaborales,
      TotalDocumentos: a.totalDocumentos,
    }));

    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Mensaje: 'Sin registros' }]);
    const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Aspirantes_Banco_Instructores.csv"'
    );
    res.send(csv);
  }

  app.get('/api/export/csv', (_req, res) => {
    handleCsvExport(getAllDocuments(), getRequirementsProfile(), res);
  });

  app.post('/api/export/csv', (req, res) => {
    const body = (req.body || {}) as {
      documents?: DocumentRecord[];
      requirementsProfile?: RequirementsProfile;
    };
    const documents = Array.isArray(body.documents) ? body.documents : getAllDocuments();
    handleCsvExport(documents, body.requirementsProfile ?? getRequirementsProfile(), res);
  });

  app.get('/api/export/json', (_req, res) => {
    const documents = getAllDocuments();
    const applicants = consolidateApplicants(documents, getRequirementsProfile());
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Base_Aspirantes_Banco_Instructores.json"'
    );
    res.send(JSON.stringify({ generatedAt: new Date().toISOString(), applicants, documents }, null, 2));
  });

  return app;
}
