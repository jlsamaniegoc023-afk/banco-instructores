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
import { analyzeDocumentInBrowser, prewarmBrowserOcr } from './utils/browserDocumentAnalyzer';
import { downloadClientCsv, downloadClientWorkbookXlsx } from './utils/clientExport';
import {
  clearClientDb,
  deleteClientDocumentBlob,
  getClientDocumentBlob,
  loadClientDbState,
  saveClientDbState,
  saveClientDocumentBlob,
} from './utils/localStorageDb';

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

async function safeFetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(input, init);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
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

function sniffMimeFromHeader(bytes: Uint8Array): { mimeType: string; isZip?: boolean } | null {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    return { mimeType: 'application/zip', isZip: true };
  }
  let headStr = '';
  const limit = Math.min(bytes.length, 1024);
  for (let i = 0; i < limit; i++) {
    headStr += String.fromCharCode(bytes[i]);
  }
  if (headStr.includes('%PDF-')) {
    return { mimeType: 'application/pdf' };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mimeType: 'image/png' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg' };
  }
  if (headStr.startsWith('GIF87a') || headStr.startsWith('GIF89a')) {
    return { mimeType: 'image/gif' };
  }
  if (
    bytes.length >= 12 &&
    headStr.slice(0, 4) === 'RIFF' &&
    headStr.slice(8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp' };
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mimeType: 'image/bmp' };
  }
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return { mimeType: 'image/tiff' };
  }
  if (bytes.length >= 12 && headStr.slice(4, 8) === 'ftyp') {
    const brand = headStr.slice(8, 12);
    if (['heic', 'heix', 'hevc', 'mif1'].includes(brand)) {
      return { mimeType: 'image/heic' };
    }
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

    let mimeType = detectClientMimeType(baseName);
    if (!mimeType) {
      const headBuf = await blob.slice(0, 1024).arrayBuffer();
      const sniffed = sniffMimeFromHeader(new Uint8Array(headBuf));
      if (sniffed?.isZip) {
        try {
          const nestedBuf = await blob.arrayBuffer();
          await extractZipInBrowserRecursive(nestedBuf, zipLabel, extracted, skipped, depth + 1);
        } catch (err: unknown) {
          skipped.push({
            archivoOrigen: baseName,
            archivoContenedorZip: zipLabel,
            rutaInterna: entry.name,
            tamanoBytes: blob.size,
            motivo: 'archivo_vacio_o_danado',
            detalleError:
              err instanceof Error
                ? `ZIP interno dañado o cifrado: ${err.message}`
                : 'Archivo ZIP interno dañado o ilegible.',
          });
        }
        continue;
      }
      mimeType = sniffed?.mimeType ?? null;
    }

    if (!mimeType) {
      skipped.push({
        archivoOrigen: baseName,
        archivoContenedorZip: zipLabel,
        rutaInterna: entry.name,
        tamanoBytes: blob.size,
        motivo: 'formato_no_compatible',
        detalleError: `Formato no compatible (${ext || 'sin extensión'}). Solo se leen PDF, PNG, JPG, JPEG, WEBP, GIF, BMP, TIFF o HEIC.`,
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
  worker: (task: T) => Promise<void>
): Promise<void> {
  if (tasks.length === 0) return;
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, tasks.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < tasks.length) {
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

  const sessionPreviewUrlsRef = useRef<Map<string, string>>(new Map());
  const localDocsRef = useRef<DocumentRecord[]>([]);
  const localFailedRef = useRef<FailedDocumentRecord[]>([]);
  const localProfileRef = useRef<RequirementsProfile>(DEFAULT_REQUIREMENTS_PROFILE);
  const pendingSyncIdsRef = useRef<string[]>([]);
  const queuedFilesRef = useRef<Map<string, ExtractedClientFile>>(new Map());
  const runtimeRef = useRef<AppRuntime>('node');
  const serverSessionReachableRef = useRef<boolean>(true);
  const persistTimerRef = useRef<number | null>(null);

  const flushClientDbPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    void saveClientDbState({
      documents: localDocsRef.current,
      failedDocuments: localFailedRef.current,
      requirementsProfile: localProfileRef.current,
      pendingSyncIds: pendingSyncIdsRef.current,
    });
  }, []);

  const scheduleClientDbPersist = useCallback(() => {
    if (persistTimerRef.current !== null) return;
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      void saveClientDbState({
        documents: localDocsRef.current,
        failedDocuments: localFailedRef.current,
        requirementsProfile: localProfileRef.current,
        pendingSyncIds: pendingSyncIdsRef.current,
      });
    }, 1500);
  }, []);

  const applyClientState = useCallback(
    (
      nextDocs: DocumentRecord[],
      nextFailed: FailedDocumentRecord[],
      nextProfile: RequirementsProfile,
      nextPendingSyncIds?: string[],
      persistImmediately = true
    ) => {
      const deduped = deduplicateDocuments(nextDocs);
      const hydrated = deduped.map((d) => ({
        ...d,
        previewDataUrl: d.previewDataUrl || sessionPreviewUrlsRef.current.get(d.id),
      }));
      localDocsRef.current = hydrated;
      localFailedRef.current = nextFailed;
      localProfileRef.current = nextProfile;
      if (nextPendingSyncIds !== undefined) {
        pendingSyncIdsRef.current = nextPendingSyncIds;
      }

      if (persistImmediately) {
        flushClientDbPersist();
      } else {
        scheduleClientDbPersist();
      }

      const consolidated = consolidateApplicants(hydrated, nextProfile);
      setDocuments(hydrated);
      setFailedDocuments(nextFailed);
      setRequirementsProfile(nextProfile);
      setApplicants(consolidated);
      setStats(computeStats(consolidated, hydrated, nextFailed));
    },
    [flushClientDbPersist, scheduleClientDbPersist]
  );

  const syncRecordToNodeBackend = useCallback(
    async (record: DocumentRecord, file?: File): Promise<boolean> => {
      if (runtimeRef.current !== 'node') return true;
      if (!serverSessionReachableRef.current) return false;
      try {
        const { previewDataUrl: _ignored, ...cleanRecord } = record;
        let res: Response;
        if (file && file.size <= 3.5 * 1024 * 1024) {
          const formData = new FormData();
          formData.append('record', JSON.stringify(cleanRecord));
          formData.append('file', file, file.name);
          res = await fetch('/api/documents/save', {
            method: 'POST',
            body: formData,
          });
        } else {
          res = await fetch('/api/documents/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: cleanRecord }),
          });
        }
        const contentType = res.headers.get('content-type') || '';
        if (res.status === 401 || res.status === 403 || contentType.includes('text/html')) {
          serverSessionReachableRef.current = false;
          return false;
        }
        return res.ok && contentType.includes('application/json');
      } catch {
        return false;
      }
    },
    []
  );

  const refreshDatabase = useCallback(async () => {
    try {
      serverSessionReachableRef.current = true;
      const localSnapshot = await loadClientDbState();
      const serverData = await safeFetchJson<{
        applicants: ApplicantProfile[];
        documents: DocumentRecord[];
        failedDocuments?: FailedDocumentRecord[];
        requirementsProfile?: RequirementsProfile;
        stats: DatabaseStats;
        runtime?: AppRuntime;
      }>('/api/database');

      if (!serverData || serverData.runtime === 'vercel') {
        const detectedRuntime: AppRuntime = serverData?.runtime === 'vercel' ? 'vercel' : runtimeRef.current;
        runtimeRef.current = detectedRuntime;
        setRuntime(detectedRuntime);
        applyClientState(
          localSnapshot.documents,
          localSnapshot.failedDocuments,
          localSnapshot.requirementsProfile,
          localSnapshot.pendingSyncIds
        );
        return;
      }

      runtimeRef.current = 'node';
      setRuntime('node');

      // Flush any locally analyzed docs that hadn't synced while proxy/network was offline
      const pendingSet = new Set(localSnapshot.pendingSyncIds);
      const stillPending: string[] = [];
      if (pendingSet.size > 0) {
        for (const doc of localSnapshot.documents) {
          if (!pendingSet.has(doc.id)) continue;
          const blob = await getClientDocumentBlob(doc.id);
          const fileObj = blob ? new File([blob], doc.archivoOrigen, { type: doc.mimeType }) : undefined;
          const ok = await syncRecordToNodeBackend(doc, fileObj);
          if (!ok) stillPending.push(doc.id);
        }
      }

      // Merge server DB with any pending local docs so nothing is ever lost
      const pendingDocs = localSnapshot.documents.filter((d) => stillPending.includes(d.id));
      const mergedDocs = deduplicateDocuments([...serverData.documents, ...pendingDocs]);
      const mergedProfile = serverData.requirementsProfile
        ? { ...DEFAULT_REQUIREMENTS_PROFILE, ...serverData.requirementsProfile }
        : localSnapshot.requirementsProfile;
      const mergedFailed = serverData.failedDocuments ?? localSnapshot.failedDocuments;

      applyClientState(mergedDocs, mergedFailed, mergedProfile, stillPending);
    } catch {
      // Never block UI if backend refresh fails; local IndexedDB holds full data
    } finally {
      setIsLoadingDb(false);
    }
  }, [applyClientState, syncRecordToNodeBackend]);

  useEffect(() => {
    prewarmBrowserOcr();
    void refreshDatabase();
  }, [refreshDatabase]);

  // Lazily hydrate preview ObjectURL from IndexedDB when opening a locally analyzed document
  useEffect(() => {
    if (!inspectedDocId) return;
    const doc = localDocsRef.current.find((d) => d.id === inspectedDocId);
    if (!doc || doc.previewDataUrl || sessionPreviewUrlsRef.current.has(doc.id)) return;

    let cancelled = false;
    void getClientDocumentBlob(doc.id).then((blob) => {
      if (cancelled || !blob) return;
      const url = URL.createObjectURL(blob);
      sessionPreviewUrlsRef.current.set(doc.id, url);
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, previewDataUrl: url } : d))
      );
      setApplicants((prev) =>
        consolidateApplicants(
          localDocsRef.current.map((d) => (d.id === doc.id ? { ...d, previewDataUrl: url } : d)),
          localProfileRef.current
        )
      );
      localDocsRef.current = localDocsRef.current.map((d) =>
        d.id === doc.id ? { ...d, previewDataUrl: url } : d
      );
    });

    return () => {
      cancelled = true;
    };
  }, [inspectedDocId]);

  const upsertFailedRecords = useCallback(
    (records: ClientSkippedRecord[]) => {
      if (records.length === 0) return;
      const nextFailed = [...localFailedRef.current];
      const newEntries: FailedDocumentRecord[] = [];
      for (const rec of records) {
        const entry: FailedDocumentRecord = {
          ...rec,
          id: crypto.randomUUID(),
          fechaIntento: new Date().toISOString(),
        };
        newEntries.push(entry);
        const idx = nextFailed.findIndex(
          (f) =>
            f.archivoContenedorZip === entry.archivoContenedorZip &&
            ((entry.rutaInterna && f.rutaInterna === entry.rutaInterna) ||
              f.archivoOrigen === entry.archivoOrigen)
        );
        if (idx !== -1) nextFailed[idx] = entry;
        else nextFailed.push(entry);
      }
      applyClientState(localDocsRef.current, nextFailed, localProfileRef.current);

      if (runtimeRef.current === 'node') {
        void safeFetchJson('/api/failed-documents/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: records }),
        });
      }
    },
    [applyClientState]
  );

  const analyzeFilesLocallyInBrowser = useCallback(
    async (itemsToProcess: ExtractedClientFile[]) => {
      if (itemsToProcess.length === 0) return;

      try {
        await runWithConcurrency(itemsToProcess, 2, async (item) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.tempId ? { ...q, status: 'analizando', errorMessage: undefined } : q
            )
          );

          try {
            const tryFreeServerFallback = async (): Promise<DocumentRecord | null> => {
              if (!serverSessionReachableRef.current) return null;
              const canTryServer =
                runtimeRef.current === 'node' || item.file.size <= 3.8 * 1024 * 1024;
              if (!canTryServer) return null;
              try {
                const formData = new FormData();
                formData.append('file', item.file, item.fileName);
                formData.append('readerMode', 'local_free');
                const fallbackRes = await fetch('/api/analyze-file', {
                  method: 'POST',
                  body: formData,
                });
                const ct = fallbackRes.headers.get('content-type') || '';
                if (
                  fallbackRes.status === 401 ||
                  fallbackRes.status === 403 ||
                  ct.includes('text/html')
                ) {
                  serverSessionReachableRef.current = false;
                  return null;
                }
                if (!fallbackRes.ok || !ct.includes('application/json')) {
                  return null;
                }
                const fallbackJson = (await fallbackRes.json()) as { document?: DocumentRecord };
                if (!fallbackJson.document) return null;
                return {
                  ...fallbackJson.document,
                  archivoContenedorZip: item.zipSource || fallbackJson.document.archivoContenedorZip,
                  rutaInterna: item.rutaInterna || fallbackJson.document.rutaInterna,
                };
              } catch {
                return null;
              }
            };

            let doc: DocumentRecord;
            try {
              doc = await analyzeDocumentInBrowser({
                file: item.file,
                fileName: item.fileName,
                mimeType: item.mimeType,
                zipSource: item.zipSource,
                rutaInterna: item.rutaInterna,
              });
              const extractedChars = (doc.textoOcrExtraido || '').replace(
                /[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]/g,
                ''
              ).length;
              const isWeakRead =
                extractedChars < 35 ||
                (doc.aspiranteNombre === 'No especificado' &&
                  doc.institucionOEmpresa === 'No especificada');
              if (isWeakRead) {
                const serverDoc = await tryFreeServerFallback();
                if (
                  serverDoc &&
                  (serverDoc.textoOcrExtraido || '').length > (doc.textoOcrExtraido || '').length
                ) {
                  doc = serverDoc;
                }
              }
            } catch (browserErr) {
              const serverDoc = await tryFreeServerFallback();
              if (!serverDoc) {
                throw browserErr;
              }
              doc = serverDoc;
            }

            const mergedDocs = [...localDocsRef.current];
            const nextFailed = [...localFailedRef.current];

            const resolvedApplicantId = resolveApplicantIdForNewDocument(mergedDocs, doc);
            doc.applicantId = resolvedApplicantId;

            const dupIdx = findDuplicateDocumentIndex(mergedDocs, doc);
            const finalId = dupIdx !== -1 ? mergedDocs[dupIdx].id : doc.id;
            doc.id = finalId;

            // Keep memory light during 300+ file batches: store blob in IndexedDB and load ObjectURL lazily in InspectorDrawer
            const oldUrl = sessionPreviewUrlsRef.current.get(finalId);
            if (oldUrl) {
              URL.revokeObjectURL(oldUrl);
              sessionPreviewUrlsRef.current.delete(finalId);
            }

            if (dupIdx !== -1) {
              mergedDocs[dupIdx] = doc;
            } else {
              mergedDocs.push(doc);
            }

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

            // Persist blob safely without crashing on IndexedDB quota pressure
            await saveClientDocumentBlob(finalId, item.file).catch(() => {});

            // Commit state in memory immediately and debounce full IndexedDB serialization
            applyClientState(mergedDocs, nextFailed, localProfileRef.current, undefined, false);

            setQueue((prev) =>
              prev.map((q) =>
                q.id === item.tempId ? { ...q, status: 'completado', documentRecord: doc } : q
              )
            );

            // Background-sync to Node server when reachable; never fail/abort batch if token expired
            if (runtimeRef.current === 'node') {
              const synced = await syncRecordToNodeBackend(doc, item.file);
              if (!synced && !pendingSyncIdsRef.current.includes(finalId)) {
                pendingSyncIdsRef.current = [...pendingSyncIdsRef.current, finalId];
                scheduleClientDbPersist();
              }
            }
          } catch (err: unknown) {
            const msg =
              err instanceof Error ? err.message : 'No se pudo leer el documento localmente.';
            setQueue((prev) =>
              prev.map((q) =>
                q.id === item.tempId ? { ...q, status: 'error', errorMessage: msg } : q
              )
            );
            upsertFailedRecords([
              {
                archivoOrigen: item.fileName,
                archivoContenedorZip: item.zipSource || 'Carga directa',
                rutaInterna: item.rutaInterna || item.fileName,
                tamanoBytes: item.sizeBytes,
                motivo: 'error_ocr',
                detalleError: msg,
              },
            ]);
          }
        });
      } finally {
        flushClientDbPersist();
      }
    },
    [
      applyClientState,
      flushClientDbPersist,
      scheduleClientDbPersist,
      syncRecordToNodeBackend,
      upsertFailedRecords,
    ]
  );

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    setGlobalError(null);
    setSkippedNotice(null);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsProcessing(true);

    try {
      const zipFiles: File[] = [];
      const looseFiles: Array<{ file: File; sniffedMime: string | null }> = [];

      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (
          lower.endsWith('.zip') ||
          file.type === 'application/zip' ||
          file.type === 'application/x-zip-compressed'
        ) {
          zipFiles.push(file);
          continue;
        }
        const directMime = detectClientMimeType(file.name, file.type);
        if (directMime) {
          looseFiles.push({ file, sniffedMime: directMime });
          continue;
        }
        if (file.size > 0) {
          const headBuf = await file.slice(0, 1024).arrayBuffer();
          const sniffed = sniffMimeFromHeader(new Uint8Array(headBuf));
          if (sniffed?.isZip) {
            zipFiles.push(file);
            continue;
          }
          looseFiles.push({ file, sniffedMime: sniffed?.mimeType ?? null });
        } else {
          looseFiles.push({ file, sniffedMime: null });
        }
      }

      const sortedZips = [...zipFiles].sort((a, b) =>
        a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })
      );

      // 100% browser-local recursive ZIP unpacking for ALL runtimes (zero batch expiration, zero upload cap)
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

      for (const { file: lf, sniffedMime } of looseFiles) {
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
        if (!sniffedMime) {
          skippedAll.push({
            archivoOrigen: lf.name,
            archivoContenedorZip: 'Carga directa',
            rutaInterna: lf.name,
            tamanoBytes: lf.size,
            motivo: 'formato_no_compatible',
            detalleError:
              'Formato no soportado. Usa PDF, PNG, JPG, JPEG, WEBP, GIF, BMP, TIFF o HEIC.',
          });
          continue;
        }
        extractedAll.push({
          tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${lf.name}`,
          file: lf,
          fileName: lf.name,
          mimeType: sniffedMime,
          sizeBytes: lf.size,
        });
      }

      if (skippedAll.length > 0) {
        upsertFailedRecords(skippedAll);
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
        for (const item of extractedAll) {
          queuedFilesRef.current.set(item.tempId, item);
        }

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

        await analyzeFilesLocallyInBrowser(extractedAll);
      }
    } catch (err: unknown) {
      setGlobalError(err instanceof Error ? err.message : 'Error procesando archivos.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRetryFailed = async () => {
    const retryItems = queue
      .filter((q) => q.status === 'error')
      .map((q) => queuedFilesRef.current.get(q.id))
      .filter((item): item is ExtractedClientFile => Boolean(item));
    if (retryItems.length === 0) return;

    setGlobalError(null);
    setIsProcessing(true);
    try {
      await analyzeFilesLocallyInBrowser(retryItems);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveDocumentEdits = async (id: string, updates: Partial<DocumentRecord>) => {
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
    applyClientState(nextDocs, localFailedRef.current, localProfileRef.current);

    if (runtime === 'node') {
      await safeFetchJson(`/api/documents/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
    }
  };

  const handleDeleteDocument = async (id: string) => {
    const nextDocs = localDocsRef.current.filter((d) => d.id !== id);
    if (inspectedDocId === id) setInspectedDocId(null);
    await deleteClientDocumentBlob(id);
    applyClientState(
      nextDocs,
      localFailedRef.current,
      localProfileRef.current,
      pendingSyncIdsRef.current.filter((pid) => pid !== id)
    );

    if (runtime === 'node') {
      await safeFetchJson(`/api/documents/${id}`, { method: 'DELETE' });
    }
  };

  const handleDeleteApplicant = async (applicantId: string) => {
    const removedIds = localDocsRef.current
      .filter((d) => d.applicantId === applicantId)
      .map((d) => d.id);
    const nextDocs = localDocsRef.current.filter((d) => d.applicantId !== applicantId);
    if (inspectedApplicantId === applicantId) {
      setInspectedApplicantId(null);
      setInspectedDocId(null);
    }
    await Promise.all(removedIds.map((rid) => deleteClientDocumentBlob(rid)));
    const removedSet = new Set(removedIds);
    applyClientState(
      nextDocs,
      localFailedRef.current,
      localProfileRef.current,
      pendingSyncIdsRef.current.filter((pid) => !removedSet.has(pid))
    );

    if (runtime === 'node') {
      await safeFetchJson(`/api/applicants/${applicantId}`, { method: 'DELETE' });
    }
  };

  const handleClearDatabase = async () => {
    setInspectedApplicantId(null);
    setInspectedDocId(null);
    setQueue([]);
    queuedFilesRef.current.clear();
    await clearClientDb(localProfileRef.current);
    applyClientState([], [], localProfileRef.current, []);

    if (runtime === 'node') {
      await safeFetchJson('/api/database', { method: 'DELETE' });
    }
  };

  const handleSaveRequirements = async (profile: RequirementsProfile) => {
    applyClientState(localDocsRef.current, localFailedRef.current, profile);

    if (runtime === 'node') {
      await safeFetchJson('/api/requirements', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });
    }
  };

  const handleRetryFailedRecord = async (item: FailedDocumentRecord) => {
    const matched = Array.from(queuedFilesRef.current.values()).find(
      (f) =>
        (f.zipSource || 'Carga directa') === item.archivoContenedorZip &&
        ((item.rutaInterna && f.rutaInterna === item.rutaInterna) ||
          f.fileName === item.archivoOrigen)
    );
    if (!matched) {
      setGlobalError(
        `Vuelve a seleccionar ${item.archivoOrigen} para reintentar su lectura local.`
      );
      return;
    }

    setIsProcessing(true);
    try {
      await analyzeFilesLocallyInBrowser([matched]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteFailedRecord = async (id: string) => {
    const nextFailed = localFailedRef.current.filter((f) => f.id !== id);
    applyClientState(localDocsRef.current, nextFailed, localProfileRef.current);

    if (runtime === 'node') {
      await safeFetchJson(`/api/failed-documents/${id}`, { method: 'DELETE' });
    }
  };

  const handleClearFailedRecords = async () => {
    applyClientState(localDocsRef.current, [], localProfileRef.current);

    if (runtime === 'node') {
      await safeFetchJson('/api/failed-documents', { method: 'DELETE' });
    }
  };

  const handleDownloadExport = async (format: 'xlsx' | 'csv') => {
    const endpoint = format === 'xlsx' ? '/api/export/xlsx' : '/api/export/csv';
    const fileName =
      format === 'xlsx'
        ? 'Revision_Aspirantes_Banco_Instructores.xlsx'
        : 'Aspirantes_Banco_Instructores.csv';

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
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && !contentType.includes('text/html') && !contentType.includes('application/json')) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
    } catch {
      // Fall back seamlessly to local browser export
    }

    if (format === 'xlsx') {
      downloadClientWorkbookXlsx(applicants, documents, requirementsProfile, failedDocuments);
    } else {
      downloadClientCsv(applicants);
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
              onClearQueue={() => {
                setQueue([]);
                queuedFilesRef.current.clear();
              }}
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
