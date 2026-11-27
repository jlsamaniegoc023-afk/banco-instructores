import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Briefcase,
  Download,
  FileText,
  FileUp,
  FileWarning,
  GraduationCap,
  Menu,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ApplicantsView } from './components/ApplicantsView';
import { CertificatesTableView } from './components/CertificatesTableView';
import { ClassifiedDocumentsView } from './components/ClassifiedDocumentsView';
import { IngestionWorkspace } from './components/IngestionWorkspace';
import { InspectorDrawer } from './components/InspectorDrawer';
import { UnreadableReportView } from './components/UnreadableReportView';
import type {
  ApplicantProfile,
  BatchQueueItem,
  DocumentRecord,
  FailedDocumentReason,
  FailedDocumentRecord,
  RequirementsProfile,
} from './types/documents';
import {
  computeApplicantKey,
  consolidateApplicants,
  deduplicateDocuments,
  DEFAULT_REQUIREMENTS_PROFILE,
  findDuplicateDocumentIndex,
  resolveApplicantIdForNewDocument,
} from './utils/applicantConsolidation';

type ActiveSection = 'upload' | 'applicants' | 'academic' | 'labor' | 'classified' | 'unreadable';
type AppRuntime = 'node' | 'vercel';

interface DatabaseStats {
  totalAspirantes: number;
  totalDocumentos: number;
  hojasDeVida: number;
  academicos: number;
  laborales: number;
  otros: number;
  noLeidos: number;
}

const LS_DOCS_KEY = 'veridoc_docs_v1';
const LS_FAILED_KEY = 'veridoc_failed_v1';
const LS_PROFILE_KEY = 'veridoc_profile_v1';

const SECTION_LABELS: Record<ActiveSection, string> = {
  upload: 'Carga y Análisis',
  applicants: 'Hojas de Vida y Perfil',
  academic: 'Certificados Académicos',
  labor: 'Certificaciones Laborales',
  classified: 'Todos los Documentos',
  unreadable: 'Informe No Leídos',
};

function computeStats(
  applicantsList: ApplicantProfile[],
  docsList: DocumentRecord[],
  failedList: FailedDocumentRecord[]
): DatabaseStats {
  return {
    totalAspirantes: applicantsList.length,
    totalDocumentos: docsList.length,
    hojasDeVida: docsList.filter((d) => d.categoria === 'hoja_de_vida').length,
    academicos: docsList.filter((d) => d.categoria === 'academico').length,
    laborales: docsList.filter((d) => d.categoria === 'laboral').length,
    otros: docsList.filter((d) => d.categoria === 'otro').length,
    noLeidos: failedList.length,
  };
}

function loadLocalDocs(): DocumentRecord[] {
  try {
    const raw = localStorage.getItem(LS_DOCS_KEY);
    return raw ? (JSON.parse(raw) as DocumentRecord[]) : [];
  } catch {
    return [];
  }
}

function loadLocalFailed(): FailedDocumentRecord[] {
  try {
    const raw = localStorage.getItem(LS_FAILED_KEY);
    return raw ? (JSON.parse(raw) as FailedDocumentRecord[]) : [];
  } catch {
    return [];
  }
}

function loadLocalProfile(): RequirementsProfile {
  try {
    const raw = localStorage.getItem(LS_PROFILE_KEY);
    return raw
      ? { ...DEFAULT_REQUIREMENTS_PROFILE, ...(JSON.parse(raw) as RequirementsProfile) }
      : DEFAULT_REQUIREMENTS_PROFILE;
  } catch {
    return DEFAULT_REQUIREMENTS_PROFILE;
  }
}

function saveLocalDocs(docs: DocumentRecord[]): void {
  try {
    const stripped = docs.map(({ previewDataUrl: _ignored, ...rest }) => rest);
    localStorage.setItem(LS_DOCS_KEY, JSON.stringify(stripped));
  } catch {
    // ignore storage quota overflow
  }
}

function saveLocalFailed(failed: FailedDocumentRecord[]): void {
  try {
    localStorage.setItem(LS_FAILED_KEY, JSON.stringify(failed));
  } catch {
    // ignore
  }
}

function saveLocalProfile(profile: RequirementsProfile): void {
  try {
    localStorage.setItem(LS_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

function detectClientMimeType(fileName: string, providedMime?: string): string | null {
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx !== -1 ? lower.slice(dotIdx) : '';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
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
      'image/heic',
      'image/heif',
    ].includes(providedMime)
  ) {
    return providedMime;
  }
  return null;
}

function isIgnorableClientZipEntry(entryPath: string): boolean {
  const parts = entryPath.split('/');
  const baseName = parts[parts.length - 1] || '';
  if (!baseName) return true;
  if (entryPath.includes('__MACOSX/')) return true;
  return baseName.startsWith('._') || baseName === '.DS_Store' || baseName === 'Thumbs.db';
}

interface ExtractedClientFile {
  tempId: string;
  file: File;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  zipSource?: string;
  rutaInterna?: string;
}

interface ClientSkippedRecord {
  archivoOrigen: string;
  archivoContenedorZip: string;
  rutaInterna: string;
  tamanoBytes: number;
  motivo: FailedDocumentReason;
  detalleError: string;
}

async function extractZipInBrowserRecursive(
  zipData: ArrayBuffer,
  zipLabel: string,
  extracted: ExtractedClientFile[],
  skipped: ClientSkippedRecord[],
  depth = 0
): Promise<void> {
  if (depth > 3) return;
  const zip = await JSZip.loadAsync(zipData);
  const entries = Object.values(zip.files);

  for (const entry of entries) {
    if (entry.dir || isIgnorableClientZipEntry(entry.name)) continue;

    const parts = entry.name.split('/');
    const baseName = parts[parts.length - 1] || entry.name;
    const dotIdx = baseName.lastIndexOf('.');
    const ext = dotIdx !== -1 ? baseName.slice(dotIdx).toLowerCase() : '';

    if (ext === '.zip') {
      try {
        const nestedBuf = await entry.async('arraybuffer');
        await extractZipInBrowserRecursive(nestedBuf, zipLabel, extracted, skipped, depth + 1);
      } catch (err: unknown) {
        skipped.push({
          archivoOrigen: baseName,
          archivoContenedorZip: zipLabel,
          rutaInterna: entry.name,
          tamanoBytes: 0,
          motivo: 'archivo_vacio_o_danado',
          detalleError:
            err instanceof Error
              ? `ZIP interno dañado o cifrado: ${err.message}`
              : 'Archivo ZIP interno dañado o ilegible.',
        });
      }
      continue;
    }

    const mimeType = detectClientMimeType(baseName);
    if (!mimeType) {
      skipped.push({
        archivoOrigen: baseName,
        archivoContenedorZip: zipLabel,
        rutaInterna: entry.name,
        tamanoBytes: 0,
        motivo: 'formato_no_compatible',
        detalleError: `Extensión no compatible (${ext || 'sin extensión'}). Solo se leen PDF, PNG, JPG, JPEG, WEBP, GIF, HEIC.`,
      });
      continue;
    }

    const blob = await entry.async('blob');
    if (blob.size === 0) {
      skipped.push({
        archivoOrigen: baseName,
        archivoContenedorZip: zipLabel,
        rutaInterna: entry.name,
        tamanoBytes: 0,
        motivo: 'archivo_vacio_o_danado',
        detalleError: 'El archivo tiene 0 bytes (vacío o dañado).',
      });
      continue;
    }

    const fileObj = new File([blob], baseName, { type: mimeType });
    extracted.push({
      tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${baseName}`,
      file: fileObj,
      fileName: baseName,
      mimeType,
      sizeBytes: fileObj.size,
      zipSource: zipLabel,
      rutaInterna: entry.name,
    });
  }
}

async function runWithConcurrency<T>(
  tasks: T[],
  concurrency: number,
  worker: (task: T) => Promise<void>,
  shouldStop?: () => boolean
): Promise<void> {
  if (tasks.length === 0) return;
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, tasks.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < tasks.length) {
        if (shouldStop && shouldStop()) return;
        const idx = nextIdx++;
        if (idx >= tasks.length) return;
        await worker(tasks[idx]);
      }
    })
  );
}

export default function App() {
  const [section, setSection] = useState<ActiveSection>('upload');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [runtime, setRuntime] = useState<AppRuntime>('node');

  const [applicants, setApplicants] = useState<ApplicantProfile[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [failedDocuments, setFailedDocuments] = useState<FailedDocumentRecord[]>([]);
  const [requirementsProfile, setRequirementsProfile] =
    useState<RequirementsProfile>(DEFAULT_REQUIREMENTS_PROFILE);
  const [stats, setStats] = useState<DatabaseStats>({
    totalAspirantes: 0,
    totalDocumentos: 0,
    hojasDeVida: 0,
    academicos: 0,
    laborales: 0,
    otros: 0,
    noLeidos: 0,
  });
  const [isLoadingDb, setIsLoadingDb] = useState(true);

  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [skippedNotice, setSkippedNotice] = useState<string | null>(null);

  const [inspectedApplicantId, setInspectedApplicantId] = useState<string | null>(null);
  const [inspectedDocId, setInspectedDocId] = useState<string | null>(null);

  // In-memory preview object URLs for Vercel stateless sessions
  const sessionPreviewUrlsRef = useRef<Map<string, string>>(new Map());
  const localDocsRef = useRef<DocumentRecord[]>([]);
  const localFailedRef = useRef<FailedDocumentRecord[]>([]);
  const localProfileRef = useRef<RequirementsProfile>(DEFAULT_REQUIREMENTS_PROFILE);

  const applyVercelState = useCallback(
    (
      nextDocs: DocumentRecord[],
      nextFailed: FailedDocumentRecord[],
      nextProfile: RequirementsProfile
    ) => {
      const deduped = deduplicateDocuments(nextDocs);
      const hydrated = deduped.map((d) => ({
        ...d,
        previewDataUrl: d.previewDataUrl || sessionPreviewUrlsRef.current.get(d.id),
      }));
      localDocsRef.current = hydrated;
      localFailedRef.current = nextFailed;
      localProfileRef.current = nextProfile;

      saveLocalDocs(hydrated);
      saveLocalFailed(nextFailed);
      saveLocalProfile(nextProfile);

      const consolidated = consolidateApplicants(hydrated, nextProfile);
      setDocuments(hydrated);
      setFailedDocuments(nextFailed);
      setRequirementsProfile(nextProfile);
      setApplicants(consolidated);
      setStats(computeStats(consolidated, hydrated, nextFailed));
    },
    []
  );

  const refreshDatabase = useCallback(async () => {
    try {
      const res = await fetch('/api/database');
      if (!res.ok) throw new Error('No se pudo cargar la base de datos.');
      const data = (await res.json()) as {
        applicants: ApplicantProfile[];
        documents: DocumentRecord[];
        failedDocuments?: FailedDocumentRecord[];
        requirementsProfile?: RequirementsProfile;
        stats: DatabaseStats;
        runtime?: AppRuntime;
      };

      if (data.runtime === 'vercel') {
        setRuntime('vercel');
        const docs = loadLocalDocs();
        const failed = loadLocalFailed();
        const profile = loadLocalProfile();
        applyVercelState(docs, failed, profile);
        return;
      }

      setRuntime('node');
      setApplicants(data.applicants);
      setDocuments(data.documents);
      setFailedDocuments(data.failedDocuments ?? []);
      if (data.requirementsProfile) {
        setRequirementsProfile(data.requirementsProfile);
      }
      setStats({
        totalAspirantes: data.stats.totalAspirantes ?? 0,
        totalDocumentos: data.stats.totalDocumentos ?? 0,
        hojasDeVida: data.stats.hojasDeVida ?? 0,
        academicos: data.stats.academicos ?? 0,
        laborales: data.stats.laborales ?? 0,
        otros: data.stats.otros ?? 0,
        noLeidos: data.stats.noLeidos ?? (data.failedDocuments?.length ?? 0),
      });
    } catch (err: unknown) {
      setGlobalError(
        err instanceof Error ? err.message : 'Error al sincronizar la base de datos.'
      );
    } finally {
      setIsLoadingDb(false);
    }
  }, [applyVercelState]);

  useEffect(() => {
    refreshDatabase();
  }, [refreshDatabase]);

  const buildSmartChunks = <T extends { sizeBytes: number }>(
    list: T[],
    maxItems: number,
    maxBytes: number
  ): T[][] => {
    const chunks: T[][] = [];
    let current: T[] = [];
    let currentBytes = 0;

    for (const item of list) {
      if (
        current.length > 0 &&
        (current.length >= maxItems || currentBytes + item.sizeBytes > maxBytes)
      ) {
        chunks.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push(item);
      currentBytes += item.sizeBytes;
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  };

  const upsertFailedClientRecords = (records: ClientSkippedRecord[]) => {
    if (records.length === 0) return;
    const nextFailed = [...localFailedRef.current];
    for (const rec of records) {
      const entry: FailedDocumentRecord = {
        ...rec,
        id: crypto.randomUUID(),
        fechaIntento: new Date().toISOString(),
      };
      const idx = nextFailed.findIndex(
        (f) =>
          f.archivoContenedorZip === entry.archivoContenedorZip &&
          ((entry.rutaInterna && f.rutaInterna === entry.rutaInterna) ||
            f.archivoOrigen === entry.archivoOrigen)
      );
      if (idx !== -1) nextFailed[idx] = entry;
      else nextFailed.push(entry);
    }
    applyVercelState(localDocsRef.current, nextFailed, localProfileRef.current);
  };

  const processBatchItems = async (
    itemsToRun: Array<{ batchId: string; itemId: string; queueId: string; sizeBytes: number }>
  ) => {
    const byBatch = new Map<
      string,
      Array<{ batchId: string; itemId: string; queueId: string; sizeBytes: number }>
    >();
    for (const item of itemsToRun) {
      const list = byBatch.get(item.batchId) ?? [];
      list.push(item);
      byBatch.set(item.batchId, list);
    }

    const allChunks: Array<
      Array<{ batchId: string; itemId: string; queueId: string; sizeBytes: number }>
    > = [];
    for (const batchList of byBatch.values()) {
      allChunks.push(...buildSmartChunks(batchList, 8, 12 * 1024 * 1024));
    }

    let abortedByQuota = false;

    await runWithConcurrency(
      allChunks,
      4,
      async (chunk) => {
        if (abortedByQuota) return;
        const chunkQueueIds = new Set(chunk.map((c) => c.queueId));
        setQueue((prev) =>
          prev.map((q) =>
            chunkQueueIds.has(q.id) ? { ...q, status: 'analizando', errorMessage: undefined } : q
          )
        );

        try {
          const batchId = chunk[0].batchId;
          const procRes = await fetch('/api/process-batch-chunk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              batchId,
              itemIds: chunk.map((c) => c.itemId),
              readerMode: 'local_free',
            }),
          });

          const procData = await procRes.json();
          const returnedDocs = (procData.documents || []) as Array<{
            itemId: string;
            document: DocumentRecord;
          }>;
          const docByItemId = new Map(returnedDocs.map((d) => [d.itemId, d.document]));
          const itemErrors = (procData.errors || []) as Array<{
            itemId: string;
            error: string;
          }>;
          const errByItemId = new Map(itemErrors.map((e) => [e.itemId, e.error]));

          if (!procRes.ok) {
            const errMsg = procData.error || 'Error al procesar lote documental.';
            setQueue((prev) =>
              prev.map((q) => {
                if (!chunkQueueIds.has(q.id)) return q;
                const matchedDoc = docByItemId.get(q.itemId || q.id);
                if (matchedDoc) {
                  return { ...q, status: 'completado', documentRecord: matchedDoc };
                }
                return { ...q, status: 'error', errorMessage: errMsg };
              })
            );

            if (procRes.status === 429 || procRes.status === 403) {
              abortedByQuota = true;
              setGlobalError(errMsg);
              setQueue((prev) =>
                prev.map((q) =>
                  q.status === 'en_cola'
                    ? { ...q, status: 'error', errorMessage: 'Detenido por límite de cuota API.' }
                    : q
                )
              );
            }
            await refreshDatabase();
            return;
          }

          setQueue((prev) =>
            prev.map((q) => {
              if (!chunkQueueIds.has(q.id)) return q;
              const matchedDoc = docByItemId.get(q.itemId || q.id);
              if (matchedDoc) {
                return { ...q, status: 'completado', documentRecord: matchedDoc };
              }
              const itemErr = errByItemId.get(q.itemId || q.id);
              return {
                ...q,
                status: 'error',
                errorMessage: itemErr || 'No se recibió resultado para este archivo.',
              };
            })
          );

          await refreshDatabase();
        } catch (chunkErr: unknown) {
          const msg =
            chunkErr instanceof Error ? chunkErr.message : 'Error de red al procesar lote.';
          setQueue((prev) =>
            prev.map((q) =>
              chunkQueueIds.has(q.id) ? { ...q, status: 'error', errorMessage: msg } : q
            )
          );
        }
      },
      () => abortedByQuota
    );

    await refreshDatabase();
  };

  const processDirectChunks = async (
    itemsToProcess: ExtractedClientFile[],
    maxItems: number,
    maxBytes: number
  ) => {
    const chunks = buildSmartChunks(itemsToProcess, maxItems, maxBytes);
    let aborted = false;

    await runWithConcurrency(
      chunks,
      4,
      async (chunk) => {
        if (aborted) return;
        const chunkIds = new Set(chunk.map((c) => c.tempId));
        setQueue((prev) =>
          prev.map((q) => (chunkIds.has(q.id) ? { ...q, status: 'analizando' } : q))
        );

        try {
          const formData = new FormData();
          const metaList = chunk.map((c) => ({
            zipSource: c.zipSource,
            rutaInterna: c.rutaInterna || c.fileName,
          }));
          for (const item of chunk) {
            formData.append('files', item.file);
          }
          formData.append('meta', JSON.stringify(metaList));
          formData.append('readerMode', 'local_free');

          const res = await fetch('/api/analyze-files', {
            method: 'POST',
            body: formData,
          });
          const data = await res.json();

          if (!res.ok) {
            const errMsg =
              res.status === 413
                ? 'El archivo supera el límite de tamaño por solicitud de Vercel (4.5 MB).'
                : data.error || 'Error analizando archivos.';

            setQueue((prev) =>
              prev.map((q) =>
                chunkIds.has(q.id) ? { ...q, status: 'error', errorMessage: errMsg } : q
              )
            );

            if (runtime === 'vercel') {
              const reason: FailedDocumentReason =
                res.status === 429 ? 'cuota_api' : 'error_ocr';
              upsertFailedClientRecords(
                chunk.map((c) => ({
                  archivoOrigen: c.fileName,
                  archivoContenedorZip: c.zipSource || 'Carga directa',
                  rutaInterna: c.rutaInterna || c.fileName,
                  tamanoBytes: c.sizeBytes,
                  motivo: reason,
                  detalleError: errMsg,
                }))
              );
            }

            if (res.status === 429 || res.status === 403) {
              aborted = true;
              setGlobalError(errMsg);
              setQueue((prev) =>
                prev.map((q) =>
                  q.status === 'en_cola'
                    ? { ...q, status: 'error', errorMessage: 'Detenido por límite de cuota API.' }
                    : q
                )
              );
            }
            if (runtime === 'node') await refreshDatabase();
            return;
          }

          const docs = (data.documents || []) as DocumentRecord[];
          const errors = (data.errors || []) as Array<{ fileName: string; error: string }>;

          if (runtime === 'vercel') {
            const mergedDocs = [...localDocsRef.current];
            const nextFailed = [...localFailedRef.current];

            for (const doc of docs) {
              const resolvedId = resolveApplicantIdForNewDocument(mergedDocs, doc);
              const srcItem = chunk.find(
                (c) =>
                  c.fileName === doc.archivoOrigen &&
                  (!doc.archivoContenedorZip || c.zipSource === doc.archivoContenedorZip)
              );
              if (srcItem) {
                const url = URL.createObjectURL(srcItem.file);
                sessionPreviewUrlsRef.current.set(doc.id, url);
                doc.previewDataUrl = url;
              }
              doc.applicantId = resolvedId;
              const dupIdx = findDuplicateDocumentIndex(mergedDocs, doc);
              if (dupIdx !== -1) {
                const keptId = mergedDocs[dupIdx].id;
                if (doc.previewDataUrl) {
                  sessionPreviewUrlsRef.current.set(keptId, doc.previewDataUrl);
                }
                mergedDocs[dupIdx] = { ...doc, id: keptId };
              } else {
                mergedDocs.push(doc);
              }

              // Clear prior failed entry for same file on success
              const targetZip = doc.archivoContenedorZip || 'Carga directa';
              for (let i = nextFailed.length - 1; i >= 0; i--) {
                const f = nextFailed[i];
                if (
                  f.archivoContenedorZip === targetZip &&
                  ((doc.rutaInterna && f.rutaInterna === doc.rutaInterna) ||
                    f.archivoOrigen === doc.archivoOrigen)
                ) {
                  nextFailed.splice(i, 1);
                }
              }
            }

            for (const errItem of errors) {
              const srcItem = chunk.find((c) => c.fileName === errItem.fileName);
              nextFailed.push({
                id: crypto.randomUUID(),
                archivoOrigen: errItem.fileName,
                archivoContenedorZip: srcItem?.zipSource || 'Carga directa',
                rutaInterna: srcItem?.rutaInterna || errItem.fileName,
                tamanoBytes: srcItem?.sizeBytes ?? 0,
                motivo: 'error_ocr',
                detalleError: errItem.error,
                fechaIntento: new Date().toISOString(),
              });
            }

            applyVercelState(mergedDocs, nextFailed, localProfileRef.current);
          }

          setQueue((prev) =>
            prev.map((q) => {
              if (!chunkIds.has(q.id)) return q;
              const matched = docs.find((d) => d.archivoOrigen === q.fileName);
              if (matched) {
                return { ...q, status: 'completado', documentRecord: matched };
              }
              const errMatch = errors.find((e) => e.fileName === q.fileName);
              return {
                ...q,
                status: 'error',
                errorMessage: errMatch?.error || 'No se pudo extraer este archivo.',
              };
            })
          );

          if (runtime === 'node') await refreshDatabase();
        } catch (chunkErr: unknown) {
          const msg = chunkErr instanceof Error ? chunkErr.message : 'Error de red';
          setQueue((prev) =>
            prev.map((q) =>
              chunkIds.has(q.id) ? { ...q, status: 'error', errorMessage: msg } : q
            )
          );
          if (runtime === 'vercel') {
            upsertFailedClientRecords(
              chunk.map((c) => ({
                archivoOrigen: c.fileName,
                archivoContenedorZip: c.zipSource || 'Carga directa',
                rutaInterna: c.rutaInterna || c.fileName,
                tamanoBytes: c.sizeBytes,
                motivo: 'error_ocr',
                detalleError: msg,
              }))
            );
          }
        }
      },
      () => aborted
    );
  };

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    setGlobalError(null);
    setSkippedNotice(null);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsProcessing(true);

    try {
      const zipFiles: File[] = [];
      const looseFiles: File[] = [];

      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (
          lower.endsWith('.zip') ||
          file.type === 'application/zip' ||
          file.type === 'application/x-zip-compressed'
        ) {
          zipFiles.push(file);
        } else {
          looseFiles.push(file);
        }
      }

      const sortedZips = [...zipFiles].sort((a, b) =>
        a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })
      );

      if (runtime === 'vercel') {
        // Browser-side recursive ZIP unpacking (no 4.5 MB ZIP upload cap, no cross-container /tmp loss)
        const extractedAll: ExtractedClientFile[] = [];
        const skippedAll: ClientSkippedRecord[] = [];
        const unpackErrors: string[] = [];

        for (const zipFile of sortedZips) {
          try {
            const buf = await zipFile.arrayBuffer();
            const extractedPerZip: ExtractedClientFile[] = [];
            await extractZipInBrowserRecursive(buf, zipFile.name, extractedPerZip, skippedAll);
            if (extractedPerZip.length === 0) {
              unpackErrors.push(`${zipFile.name}: Sin documentos PDF o imágenes compatibles.`);
            } else {
              extractedPerZip.sort((a, b) =>
                (a.rutaInterna || a.fileName).localeCompare(b.rutaInterna || b.fileName, 'es', {
                  numeric: true,
                  sensitivity: 'base',
                })
              );
              extractedAll.push(...extractedPerZip);
            }
          } catch (err: unknown) {
            const detail =
              err instanceof Error
                ? `No se pudo abrir el ZIP (${err.message}).`
                : 'Archivo ZIP corrupto o cifrado.';
            unpackErrors.push(`${zipFile.name}: ${detail}`);
            skippedAll.push({
              archivoOrigen: zipFile.name,
              archivoContenedorZip: zipFile.name,
              rutaInterna: zipFile.name,
              tamanoBytes: zipFile.size,
              motivo: 'archivo_vacio_o_danado',
              detalleError: detail,
            });
          }
        }

        for (const lf of looseFiles) {
          const mime = detectClientMimeType(lf.name, lf.type);
          if (!mime) {
            skippedAll.push({
              archivoOrigen: lf.name,
              archivoContenedorZip: 'Carga directa',
              rutaInterna: lf.name,
              tamanoBytes: lf.size,
              motivo: 'formato_no_compatible',
              detalleError: 'Formato no soportado. Usa PDF, PNG, JPG, JPEG o WEBP.',
            });
            continue;
          }
          if (lf.size === 0) {
            skippedAll.push({
              archivoOrigen: lf.name,
              archivoContenedorZip: 'Carga directa',
              rutaInterna: lf.name,
              tamanoBytes: 0,
              motivo: 'archivo_vacio_o_danado',
              detalleError: 'El archivo está vacío (0 bytes).',
            });
            continue;
          }
          extractedAll.push({
            tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${lf.name}`,
            file: lf,
            fileName: lf.name,
            mimeType: mime,
            sizeBytes: lf.size,
          });
        }

        if (skippedAll.length > 0) {
          upsertFailedClientRecords(skippedAll);
          setSkippedNotice(
            `Se registraron ${skippedAll.length} archivo(s) omitido(s) o dañados en Informe No Leídos.`
          );
        }
        if (unpackErrors.length > 0) {
          setGlobalError(
            `Advertencia al descomprimir: ${unpackErrors.slice(0, 3).join(' · ')}`
          );
        }

        if (extractedAll.length > 0) {
          setQueue((prev) => [
            ...prev,
            ...extractedAll.map((t) => ({
              id: t.tempId,
              fileName: t.fileName,
              zipSource: t.zipSource,
              rutaInterna: t.rutaInterna,
              mimeType: t.mimeType,
              sizeBytes: t.sizeBytes,
              status: 'en_cola' as const,
            })),
          ]);
          // Keep payload under Vercel 4.5 MB request cap (3.2 MB max chunk)
          await processDirectChunks(extractedAll, 6, 3.2 * 1024 * 1024);
        }
        return;
      }

      // Node runtime path: concurrent /api/unpack-zip + /api/process-batch-chunk
      type UnpackedBatch = {
        batchId: string;
        zipName: string;
        items: Array<{
          itemId: string;
          fileName: string;
          mimeType: string;
          sizeBytes: number;
          zipSource: string;
          rutaInterna?: string;
        }>;
      };

      const unpackedResults: Array<UnpackedBatch | null> = new Array(sortedZips.length).fill(null);
      const allSkipped: string[] = [];
      const unpackErrors: string[] = [];

      await runWithConcurrency(
        sortedZips.map((file, idx) => ({ file, idx })),
        4,
        async ({ file, idx }) => {
          try {
            const formData = new FormData();
            formData.append('file', file);

            const unpackRes = await fetch('/api/unpack-zip', {
              method: 'POST',
              body: formData,
            });
            const unpackData = await unpackRes.json();

            if (!unpackRes.ok) {
              unpackErrors.push(`${file.name}: ${unpackData.error || 'Error descomprimiendo'}`);
              return;
            }

            const skippedFiles = (unpackData.skippedFiles as string[]) || [];
            if (skippedFiles.length > 0) {
              allSkipped.push(...skippedFiles.map((s) => `${file.name}/${s}`));
            }

            unpackedResults[idx] = {
              batchId: unpackData.batchId as string,
              zipName: file.name,
              items: unpackData.items as UnpackedBatch['items'],
            };
          } catch (err: unknown) {
            unpackErrors.push(
              `${file.name}: ${err instanceof Error ? err.message : 'Error de red'}`
            );
          }
        }
      );

      const unpackedBatches = unpackedResults.filter((b): b is UnpackedBatch => b !== null);

      if (unpackErrors.length > 0) {
        setGlobalError(
          `No se pudieron abrir ${unpackErrors.length} paquete(s) ZIP (registrados en Informe No Leídos): ${unpackErrors.slice(0, 3).join(' · ')}`
        );
        await refreshDatabase();
      }

      if (allSkipped.length > 0) {
        setSkippedNotice(
          `Se omitieron ${allSkipped.length} archivo(s) no compatibles (registrados en Informe No Leídos): ${allSkipped
            .slice(0, 5)
            .join(', ')}${allSkipped.length > 5 ? '...' : ''}`
        );
        await refreshDatabase();
      }

      if (unpackedBatches.length > 0) {
        const allNewQueueItems: BatchQueueItem[] = unpackedBatches.flatMap((batch) =>
          batch.items.map((it) => ({
            id: it.itemId,
            batchId: batch.batchId,
            itemId: it.itemId,
            fileName: it.fileName,
            zipSource: it.zipSource,
            rutaInterna: it.rutaInterna,
            mimeType: it.mimeType,
            sizeBytes: it.sizeBytes,
            status: 'en_cola',
          }))
        );

        setQueue((prev) => [...prev, ...allNewQueueItems]);

        const allBatchInputs = unpackedBatches.flatMap((batch) =>
          batch.items.map((it) => ({
            batchId: batch.batchId,
            itemId: it.itemId,
            queueId: it.itemId,
            sizeBytes: it.sizeBytes,
          }))
        );

        await processBatchItems(allBatchInputs);
      }

      if (looseFiles.length > 0) {
        const taggedLoose: ExtractedClientFile[] = looseFiles.map((file) => ({
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${file.name}`,
          file,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
        }));

        setQueue((prev) => [
          ...prev,
          ...taggedLoose.map((t) => ({
            id: t.tempId,
            fileName: t.fileName,
            mimeType: t.mimeType,
            sizeBytes: t.sizeBytes,
            status: 'en_cola' as const,
          })),
        ]);

        await processDirectChunks(taggedLoose, 8, 12 * 1024 * 1024);
      }
    } catch (err: unknown) {
      setGlobalError(err instanceof Error ? err.message : 'Error procesando archivos.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRetryFailed = async () => {
    const retryable = queue.filter(
      (q) => q.status === 'error' && q.batchId && q.itemId
    );
    if (retryable.length === 0) return;

    setGlobalError(null);
    setIsProcessing(true);
    try {
      await processBatchItems(
        retryable.map((q) => ({
          batchId: q.batchId!,
          itemId: q.itemId!,
          queueId: q.id,
          sizeBytes: q.sizeBytes,
        }))
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveDocumentEdits = async (id: string, updates: Partial<DocumentRecord>) => {
    if (runtime === 'vercel') {
      const nextDocs = localDocsRef.current.map((d) => {
        if (d.id !== id) return d;
        const updated: DocumentRecord = { ...d, ...updates, id: d.id };
        if (updates.aspiranteNombre !== undefined || updates.aspiranteIdentificacion !== undefined) {
          updated.applicantId = computeApplicantKey(
            updated.aspiranteNombre,
            updated.aspiranteIdentificacion
          );
        }
        return updated;
      });
      applyVercelState(nextDocs, localFailedRef.current, localProfileRef.current);
      return;
    }

    const res = await fetch(`/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const data = await res.json();
      setGlobalError(data.error || 'No se pudieron guardar los cambios.');
      return;
    }
    await refreshDatabase();
  };

  const handleDeleteDocument = async (id: string) => {
    if (runtime === 'vercel') {
      const nextDocs = localDocsRef.current.filter((d) => d.id !== id);
      if (inspectedDocId === id) setInspectedDocId(null);
      applyVercelState(nextDocs, localFailedRef.current, localProfileRef.current);
      return;
    }

    const res = await fetch(`/api/documents/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (inspectedDocId === id) {
        setInspectedDocId(null);
      }
      await refreshDatabase();
    }
  };

  const handleDeleteApplicant = async (applicantId: string) => {
    if (runtime === 'vercel') {
      const nextDocs = localDocsRef.current.filter((d) => d.applicantId !== applicantId);
      if (inspectedApplicantId === applicantId) {
        setInspectedApplicantId(null);
        setInspectedDocId(null);
      }
      applyVercelState(nextDocs, localFailedRef.current, localProfileRef.current);
      return;
    }

    const res = await fetch(`/api/applicants/${applicantId}`, { method: 'DELETE' });
    if (res.ok) {
      if (inspectedApplicantId === applicantId) {
        setInspectedApplicantId(null);
        setInspectedDocId(null);
      }
      await refreshDatabase();
    }
  };

  const handleClearDatabase = async () => {
    if (runtime === 'vercel') {
      setInspectedApplicantId(null);
      setInspectedDocId(null);
      setQueue([]);
      applyVercelState([], [], localProfileRef.current);
      return;
    }

    const res = await fetch('/api/database', { method: 'DELETE' });
    if (res.ok) {
      setInspectedApplicantId(null);
      setInspectedDocId(null);
      setQueue([]);
      await refreshDatabase();
    }
  };

  const handleSaveRequirements = async (profile: RequirementsProfile) => {
    if (runtime === 'vercel') {
      applyVercelState(localDocsRef.current, localFailedRef.current, profile);
      return;
    }

    const res = await fetch('/api/requirements', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    });
    const data = await res.json();
    if (!res.ok) {
      setGlobalError(data.error || 'No se pudo actualizar el perfil de requisitos.');
      return;
    }
    if (data.requirementsProfile) {
      setRequirementsProfile(data.requirementsProfile);
    }
    if (data.applicants) {
      setApplicants(data.applicants);
    }
  };

  const handleRetryFailedRecord = async (item: FailedDocumentRecord) => {
    if (!item.batchId || !item.itemId) return;
    setIsProcessing(true);
    try {
      const res = await fetch('/api/process-batch-item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: item.batchId, itemId: item.itemId, readerMode: 'local_free' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGlobalError(data.error || `No se pudo reintentar ${item.archivoOrigen}.`);
      }
      await refreshDatabase();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteFailedRecord = async (id: string) => {
    if (runtime === 'vercel') {
      const nextFailed = localFailedRef.current.filter((f) => f.id !== id);
      applyVercelState(localDocsRef.current, nextFailed, localProfileRef.current);
      return;
    }

    const res = await fetch(`/api/failed-documents/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await refreshDatabase();
    }
  };

  const handleClearFailedRecords = async () => {
    if (runtime === 'vercel') {
      applyVercelState(localDocsRef.current, [], localProfileRef.current);
      return;
    }

    const res = await fetch('/api/failed-documents', { method: 'DELETE' });
    if (res.ok) {
      await refreshDatabase();
    }
  };

  const handleDownloadExport = async (format: 'xlsx' | 'csv') => {
    const endpoint = format === 'xlsx' ? '/api/export/xlsx' : '/api/export/csv';
    const fileName =
      format === 'xlsx'
        ? 'Revision_Aspirantes_Banco_Instructores.xlsx'
        : 'Aspirantes_Banco_Instructores.csv';

    if (runtime === 'node') {
      const link = document.createElement('a');
      link.href = endpoint;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }

    try {
      const strippedDocs = documents.map(({ previewDataUrl: _ignored, ...rest }) => rest);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documents: strippedDocs,
          failedDocuments,
          requirementsProfile,
        }),
      });
      if (!res.ok) {
        throw new Error('No se pudo generar el archivo de exportación.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      setGlobalError(
        err instanceof Error ? err.message : 'Error descargando el reporte.'
      );
    }
  };

  const inspectedApplicant = inspectedApplicantId
    ? applicants.find((a) => a.id === inspectedApplicantId) ?? null
    : null;
  const inspectedDoc = inspectedDocId
    ? documents.find((d) => d.id === inspectedDocId) ?? null
    : null;

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    count?: number;
    Icon: typeof FileUp;
  }> = [
    { id: 'upload', label: 'Carga y Análisis', Icon: FileUp },
    { id: 'applicants', label: 'Hojas de Vida y Perfil', count: stats.totalAspirantes, Icon: Users },
    { id: 'classified', label: 'Todos los Documentos', count: stats.totalDocumentos, Icon: FileText },
    {
      id: 'academic',
      label: 'Certificados Académicos',
      count: stats.academicos,
      Icon: GraduationCap,
    },
    { id: 'labor', label: 'Certificaciones Laborales', count: stats.laborales, Icon: Briefcase },
    { id: 'unreadable', label: 'Informe No Leídos', count: stats.noLeidos, Icon: FileWarning },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="min-h-16 px-5 py-3 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => setSection('upload')}
            className="font-display text-sm font-bold leading-snug tracking-tight text-slate-900 text-left cursor-pointer"
          >
            Base de Aspirantes Banco de Instructores
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Navegación principal">
          {navItems.map(({ id, label, count, Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </span>
                {typeof count === 'number' && (
                  <span className="font-mono text-xs tabular-nums text-slate-400 shrink-0">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-slate-600">
              <span>Aspirantes registrados</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {stats.totalAspirantes}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Documentos analizados</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {stats.totalDocumentos}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Hojas de vida (CV)</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {stats.hojasDeVida}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Académicos / Laborales</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {stats.academicos} / {stats.laborales}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>No leídos / error</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {stats.noLeidos}
              </span>
            </div>
          </div>

          {(stats.totalDocumentos > 0 || stats.noLeidos > 0) && (
            <button
              type="button"
              onClick={handleClearDatabase}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 border border-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Vaciar base de datos</span>
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-72 h-full bg-white border-r border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-h-14 px-5 py-2.5 flex items-center justify-between gap-2 border-b border-slate-200">
              <span className="font-display text-sm font-bold leading-snug tracking-tight text-slate-900">
                Base de Aspirantes Banco de Instructores
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Cerrar menú"
                className="p-2 text-slate-500 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map(({ id, label, count, Icon }) => {
                const active = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setSection(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{label}</span>
                    </span>
                    {typeof count === 'number' && (
                      <span className="font-mono text-xs tabular-nums text-slate-400">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-6 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir navegación"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                Base Documental
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-900 truncate">
                {SECTION_LABELS[section]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {stats.totalDocumentos > 0 && (
              <button
                type="button"
                onClick={() => handleDownloadExport('xlsx')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar Excel</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSection('upload')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>Subir Documentos</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1360px] w-full mx-auto">
          {section === 'upload' && (
            <IngestionWorkspace
              queue={queue}
              isProcessing={isProcessing}
              globalError={globalError}
              skippedNotice={skippedNotice}
              onDismissError={() => setGlobalError(null)}
              onFilesSelected={handleFilesSelected}
              onRetryFailed={handleRetryFailed}
              onClearQueue={() => setQueue([])}
              onInspectDocument={(doc) => {
                setInspectedApplicantId(null);
                setInspectedDocId(doc.id);
              }}
            />
          )}

          {section === 'classified' && (
            <ClassifiedDocumentsView
              documents={documents}
              onSelectDocument={(doc) => {
                setInspectedApplicantId(null);
                setInspectedDocId(doc.id);
              }}
              onDeleteDocument={handleDeleteDocument}
              onNavigateToUpload={() => setSection('upload')}
            />
          )}

          {section === 'applicants' && (
            <ApplicantsView
              applicants={applicants}
              requirementsProfile={requirementsProfile}
              isLoading={isLoadingDb}
              onSaveRequirements={handleSaveRequirements}
              onSelectApplicant={(applicant) => {
                setInspectedApplicantId(applicant.id);
                setInspectedDocId(applicant.documentos[0]?.id ?? null);
              }}
              onSelectDocument={(applicant, doc) => {
                setInspectedApplicantId(applicant.id);
                setInspectedDocId(doc.id);
              }}
              onDeleteApplicant={handleDeleteApplicant}
              onExportExcel={() => handleDownloadExport('xlsx')}
              onExportCsv={() => handleDownloadExport('csv')}
              onNavigateToUpload={() => setSection('upload')}
            />
          )}

          {section === 'academic' && (
            <CertificatesTableView
              mode="academico"
              documents={documents}
              onSelectDocument={(doc) => {
                setInspectedApplicantId(null);
                setInspectedDocId(doc.id);
              }}
              onDeleteDocument={handleDeleteDocument}
              onNavigateToUpload={() => setSection('upload')}
            />
          )}

          {section === 'labor' && (
            <CertificatesTableView
              mode="laboral"
              documents={documents}
              onSelectDocument={(doc) => {
                setInspectedApplicantId(null);
                setInspectedDocId(doc.id);
              }}
              onDeleteDocument={handleDeleteDocument}
              onNavigateToUpload={() => setSection('upload')}
            />
          )}

          {section === 'unreadable' && (
            <UnreadableReportView
              failedDocuments={failedDocuments}
              isRetrying={isProcessing}
              onRetryItem={handleRetryFailedRecord}
              onDeleteItem={handleDeleteFailedRecord}
              onClearAll={handleClearFailedRecords}
              onExportExcel={() => handleDownloadExport('xlsx')}
              onNavigateToUpload={() => setSection('upload')}
            />
          )}
        </main>
      </div>

      {/* Inspector Drawer */}
      <InspectorDrawer
        applicant={inspectedApplicant}
        document={inspectedDoc}
        onClose={() => {
          setInspectedApplicantId(null);
          setInspectedDocId(null);
        }}
        onSelectDocument={(doc) => setInspectedDocId(doc.id)}
        onSaveDocumentEdits={handleSaveDocumentEdits}
        onDeleteDocument={handleDeleteDocument}
      />
    </div>
  );
}
