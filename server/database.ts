import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ApplicantProfile,
  DocumentRecord,
  FailedDocumentRecord,
  PostuladoAreaRecord,
  PostuladoRegistro,
  PostuladosSyncMeta,
  RequirementsProfile,
  VacanciesSyncMeta,
  VacancyApplicantLink,
  VacancyRecord,
} from '../src/types/documents.ts';
import {
  computeApplicantKey,
  consolidateApplicants as consolidatePure,
  deduplicateDocuments,
  DEFAULT_REQUIREMENTS_PROFILE,
  evaluateApplicantAgainstProfile,
  extractCoreId,
  findDuplicateDocumentIndex,
  normalizeKey,
  resolveApplicantIdForNewDocument,
} from '../src/utils/applicantConsolidation.ts';
import { DEFAULT_POSTULADOS_SYNC_META } from '../src/utils/postuladosUtils.ts';
import { DEFAULT_VACANCIES_SYNC_META } from '../src/utils/vacancyUtils.ts';

export {
  computeApplicantKey,
  evaluateApplicantAgainstProfile,
  extractCoreId,
  normalizeKey,
};

const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
const DATA_DIR = IS_VERCEL
  ? path.join('/tmp', 'veridoc-data')
  : path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'veridoc-db.json');

interface PersistedDatabase {
  documents: DocumentRecord[];
  failedDocuments?: FailedDocumentRecord[];
  requirementsProfile?: RequirementsProfile;
  vacancies?: VacancyRecord[];
  vacanciesMeta?: VacanciesSyncMeta;
  vacancyLinks?: VacancyApplicantLink[];
  postulados?: PostuladoAreaRecord[];
  postuladosRegistros?: PostuladoRegistro[];
  postuladosMeta?: PostuladosSyncMeta;
}

function ensureDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

function readDb(): PersistedDatabase {
  ensureDirectories();
  if (!fs.existsSync(DB_FILE)) {
    return {
      documents: [],
      failedDocuments: [],
      requirementsProfile: DEFAULT_REQUIREMENTS_PROFILE,
      vacancies: [],
      vacanciesMeta: DEFAULT_VACANCIES_SYNC_META,
      vacancyLinks: [],
      postulados: [],
      postuladosRegistros: [],
      postuladosMeta: DEFAULT_POSTULADOS_SYNC_META,
    };
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedDatabase;
    const rawDocs = Array.isArray(parsed.documents) ? parsed.documents : [];
    const dedupedDocs = deduplicateDocuments(rawDocs);
    const dbState: PersistedDatabase = {
      documents: dedupedDocs,
      failedDocuments: Array.isArray(parsed.failedDocuments) ? parsed.failedDocuments : [],
      requirementsProfile: parsed.requirementsProfile
        ? { ...DEFAULT_REQUIREMENTS_PROFILE, ...parsed.requirementsProfile }
        : DEFAULT_REQUIREMENTS_PROFILE,
      vacancies: Array.isArray(parsed.vacancies) ? parsed.vacancies : [],
      vacanciesMeta: parsed.vacanciesMeta
        ? { ...DEFAULT_VACANCIES_SYNC_META, ...parsed.vacanciesMeta }
        : DEFAULT_VACANCIES_SYNC_META,
      vacancyLinks: Array.isArray(parsed.vacancyLinks) ? parsed.vacancyLinks : [],
      postulados: Array.isArray(parsed.postulados) ? parsed.postulados : [],
      postuladosRegistros: Array.isArray(parsed.postuladosRegistros)
        ? parsed.postuladosRegistros
        : [],
      postuladosMeta: parsed.postuladosMeta
        ? { ...DEFAULT_POSTULADOS_SYNC_META, ...parsed.postuladosMeta }
        : DEFAULT_POSTULADOS_SYNC_META,
    };
    if (dedupedDocs.length < rawDocs.length) {
      writeDb(dbState);
    }
    return dbState;
  } catch {
    return {
      documents: [],
      failedDocuments: [],
      requirementsProfile: DEFAULT_REQUIREMENTS_PROFILE,
      vacancies: [],
      vacanciesMeta: DEFAULT_VACANCIES_SYNC_META,
      vacancyLinks: [],
      postulados: [],
      postuladosRegistros: [],
      postuladosMeta: DEFAULT_POSTULADOS_SYNC_META,
    };
  }
}

function writeDb(db: PersistedDatabase): void {
  ensureDirectories();
  const tempFile = `${DB_FILE}.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 7)}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tempFile, DB_FILE);
}

export function consolidateApplicants(
  documents: DocumentRecord[],
  requirementsProfile?: RequirementsProfile
): ApplicantProfile[] {
  const activeProfile = requirementsProfile ?? getRequirementsProfile();
  return consolidatePure(documents, activeProfile);
}

export function getRequirementsProfile(): RequirementsProfile {
  return readDb().requirementsProfile ?? DEFAULT_REQUIREMENTS_PROFILE;
}

export function saveRequirementsProfile(
  updates: Partial<RequirementsProfile>
): RequirementsProfile {
  const db = readDb();
  const next: RequirementsProfile = {
    ...(db.requirementsProfile ?? DEFAULT_REQUIREMENTS_PROFILE),
    ...updates,
  };
  db.requirementsProfile = next;
  writeDb(db);
  return next;
}

export function getAllDocuments(): DocumentRecord[] {
  return readDb().documents;
}

export function getDocumentById(id: string): DocumentRecord | undefined {
  return readDb().documents.find((d) => d.id === id);
}

export function getDocumentFilePath(id: string): string | null {
  ensureDirectories();
  const files = fs.readdirSync(UPLOADS_DIR);
  const match = files.find((f) => f.startsWith(`${id}.`));
  return match ? path.join(UPLOADS_DIR, match) : null;
}

function extensionFromMime(mimeType: string, fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext && ['.pdf', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    return ext;
  }
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  return '.jpg';
}

export function saveDocumentRecord(
  doc: DocumentRecord,
  fileBuffer?: Buffer
): DocumentRecord {
  const db = readDb();
  const resolvedApplicantId = resolveApplicantIdForNewDocument(db.documents, doc);
  const contentHash = fileBuffer
    ? crypto.createHash('sha256').update(fileBuffer).digest('hex')
    : doc.contentHash;

  const finalDoc: DocumentRecord = {
    ...doc,
    applicantId: resolvedApplicantId,
    contentHash,
  };

  const dupIdx = findDuplicateDocumentIndex(db.documents, finalDoc);
  const persistedId = dupIdx !== -1 ? db.documents[dupIdx].id : finalDoc.id;
  const recordToSave: DocumentRecord = {
    ...finalDoc,
    id: persistedId,
  };

  if (fileBuffer && !IS_VERCEL) {
    ensureDirectories();
    const ext = extensionFromMime(recordToSave.mimeType, recordToSave.archivoOrigen);
    const targetPath = path.join(UPLOADS_DIR, `${recordToSave.id}${ext}`);
    fs.writeFileSync(targetPath, fileBuffer);
  }

  if (dupIdx !== -1) {
    db.documents[dupIdx] = recordToSave;
  } else {
    db.documents.push(recordToSave);
  }

  if (db.failedDocuments && db.failedDocuments.length > 0) {
    const targetZip = recordToSave.archivoContenedorZip || 'Carga directa';
    db.failedDocuments = db.failedDocuments.filter(
      (f) =>
        !(
          f.archivoContenedorZip === targetZip &&
          ((recordToSave.rutaInterna && f.rutaInterna === recordToSave.rutaInterna) ||
            f.archivoOrigen === recordToSave.archivoOrigen)
        )
    );
  }
  writeDb(db);
  return recordToSave;
}

export function updateDocumentRecord(
  id: string,
  updates: Partial<DocumentRecord>
): DocumentRecord | null {
  const db = readDb();
  const index = db.documents.findIndex((d) => d.id === id);
  if (index === -1) return null;

  const updated: DocumentRecord = {
    ...db.documents[index],
    ...updates,
    id: db.documents[index].id,
  };

  if (updates.aspiranteNombre !== undefined || updates.aspiranteIdentificacion !== undefined) {
    updated.applicantId = computeApplicantKey(
      updated.aspiranteNombre,
      updated.aspiranteIdentificacion
    );
  }

  db.documents[index] = updated;
  writeDb(db);
  return updated;
}

export function deleteDocumentRecord(id: string): boolean {
  const db = readDb();
  const nextDocs = db.documents.filter((d) => d.id !== id);
  if (nextDocs.length === db.documents.length) return false;
  writeDb({ ...db, documents: nextDocs });

  const filePath = getDocumentFilePath(id);
  if (filePath && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  return true;
}

export function deleteApplicantRecords(applicantId: string): number {
  const db = readDb();
  const toDelete = db.documents.filter((d) => d.applicantId === applicantId);
  if (toDelete.length === 0) return 0;

  for (const doc of toDelete) {
    const filePath = getDocumentFilePath(doc.id);
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  writeDb({
    ...db,
    documents: db.documents.filter((d) => d.applicantId !== applicantId),
    vacancyLinks: (db.vacancyLinks ?? []).filter((l) => l.applicantId !== applicantId),
  });
  return toDelete.length;
}

export function clearAllRecords(): void {
  const db = readDb();
  writeDb({
    documents: [],
    failedDocuments: [],
    requirementsProfile: db.requirementsProfile,
    vacancies: db.vacancies ?? [],
    vacanciesMeta: db.vacanciesMeta ?? DEFAULT_VACANCIES_SYNC_META,
    vacancyLinks: [],
    postulados: db.postulados ?? [],
    postuladosRegistros: db.postuladosRegistros ?? [],
    postuladosMeta: db.postuladosMeta ?? DEFAULT_POSTULADOS_SYNC_META,
  });
  ensureDirectories();
  const files = fs.readdirSync(UPLOADS_DIR);
  for (const file of files) {
    fs.unlinkSync(path.join(UPLOADS_DIR, file));
  }
}

export function getFailedDocuments(): FailedDocumentRecord[] {
  return readDb().failedDocuments ?? [];
}

export function saveFailedDocumentRecord(
  record: Omit<FailedDocumentRecord, 'id' | 'fechaIntento'>
): FailedDocumentRecord {
  const db = readDb();
  const failed = db.failedDocuments ?? [];
  const entry: FailedDocumentRecord = {
    ...record,
    id: crypto.randomUUID(),
    fechaIntento: new Date().toISOString(),
  };

  const existingIdx = failed.findIndex(
    (f) =>
      f.archivoContenedorZip === entry.archivoContenedorZip &&
      ((entry.rutaInterna && f.rutaInterna === entry.rutaInterna) ||
        f.archivoOrigen === entry.archivoOrigen)
  );
  if (existingIdx !== -1) {
    failed[existingIdx] = entry;
  } else {
    failed.push(entry);
  }

  db.failedDocuments = failed;
  writeDb(db);
  return entry;
}

export function deleteFailedDocumentRecord(id: string): boolean {
  const db = readDb();
  const failed = db.failedDocuments ?? [];
  const next = failed.filter((f) => f.id !== id);
  if (next.length === failed.length) return false;
  db.failedDocuments = next;
  writeDb(db);
  return true;
}

export function clearFailedDocuments(): void {
  const db = readDb();
  db.failedDocuments = [];
  writeDb(db);
}

export function getVacancies(): VacancyRecord[] {
  return readDb().vacancies ?? [];
}

export function getVacanciesMeta(): VacanciesSyncMeta {
  return readDb().vacanciesMeta ?? DEFAULT_VACANCIES_SYNC_META;
}

export function saveVacanciesMeta(updates: Partial<VacanciesSyncMeta>): VacanciesSyncMeta {
  const db = readDb();
  const next: VacanciesSyncMeta = {
    ...(db.vacanciesMeta ?? DEFAULT_VACANCIES_SYNC_META),
    ...updates,
  };
  db.vacanciesMeta = next;
  writeDb(db);
  return next;
}

export function upsertVacancies(
  incoming: VacancyRecord[],
  replaceAll = false,
  metaUpdates?: Partial<VacanciesSyncMeta>
): VacancyRecord[] {
  const db = readDb();
  if (replaceAll) {
    const validIds = new Set(incoming.map((v) => v.id));
    db.vacancies = incoming;
    db.vacancyLinks = (db.vacancyLinks ?? []).filter((l) => validIds.has(l.vacancyId));
  } else {
    const next = [...(db.vacancies ?? [])];
    for (const vac of incoming) {
      const idx = next.findIndex(
        (existing) =>
          existing.id === vac.id ||
          normalizeKey(existing.codigo) === normalizeKey(vac.codigo)
      );
      if (idx !== -1) {
        next[idx] = { ...vac, id: next[idx].id };
      } else {
        next.push(vac);
      }
    }
    db.vacancies = next;
  }
  if (metaUpdates) {
    db.vacanciesMeta = {
      ...(db.vacanciesMeta ?? DEFAULT_VACANCIES_SYNC_META),
      ...metaUpdates,
      totalVacancies: db.vacancies.length,
    };
  }
  writeDb(db);
  return db.vacancies;
}

export function syncDriveVacanciesWithManual(
  driveVacancies: VacancyRecord[],
  metaUpdates: Partial<VacanciesSyncMeta>
): VacancyRecord[] {
  const db = readDb();
  const manualOnly = (db.vacancies ?? []).filter((v) => v.origen === 'manual');
  const merged = [...driveVacancies];
  for (const m of manualOnly) {
    const existsIdx = merged.findIndex(
      (d) => d.id === m.id || normalizeKey(d.codigo) === normalizeKey(m.codigo)
    );
    if (existsIdx === -1) {
      merged.push(m);
    }
  }
  const validIds = new Set(merged.map((v) => v.id));
  db.vacancies = merged;
  db.vacancyLinks = (db.vacancyLinks ?? []).filter((l) => validIds.has(l.vacancyId));
  db.vacanciesMeta = {
    ...(db.vacanciesMeta ?? DEFAULT_VACANCIES_SYNC_META),
    ...metaUpdates,
    totalVacancies: merged.length,
  };
  writeDb(db);
  return merged;
}

export function saveSingleVacancy(vacancy: VacancyRecord): VacancyRecord[] {
  return upsertVacancies([vacancy], false);
}

export function deleteVacancyRecord(id: string): boolean {
  const db = readDb();
  const current = db.vacancies ?? [];
  const next = current.filter((v) => v.id !== id);
  if (next.length === current.length) return false;
  db.vacancies = next;
  db.vacancyLinks = (db.vacancyLinks ?? []).filter((l) => l.vacancyId !== id);
  writeDb(db);
  return true;
}

export function clearAllVacancies(): void {
  const db = readDb();
  db.vacancies = [];
  db.vacancyLinks = [];
  if (db.vacanciesMeta) {
    db.vacanciesMeta = {
      ...db.vacanciesMeta,
      totalVacancies: 0,
    };
  }
  writeDb(db);
}

export function getVacancyLinks(): VacancyApplicantLink[] {
  return readDb().vacancyLinks ?? [];
}

export function linkApplicantToVacancy(
  vacancyId: string,
  applicantId: string,
  nota?: string
): VacancyApplicantLink[] {
  const db = readDb();
  const links = [...(db.vacancyLinks ?? [])];
  const existsIdx = links.findIndex(
    (l) => l.vacancyId === vacancyId && l.applicantId === applicantId
  );
  const entry: VacancyApplicantLink = {
    vacancyId,
    applicantId,
    fechaVinculacion: new Date().toISOString(),
    nota,
  };
  if (existsIdx !== -1) {
    links[existsIdx] = entry;
  } else {
    links.push(entry);
  }
  db.vacancyLinks = links;
  writeDb(db);
  return links;
}

export function unlinkApplicantFromVacancy(
  vacancyId: string,
  applicantId: string
): VacancyApplicantLink[] {
  const db = readDb();
  const links = (db.vacancyLinks ?? []).filter(
    (l) => !(l.vacancyId === vacancyId && l.applicantId === applicantId)
  );
  db.vacancyLinks = links;
  writeDb(db);
  return links;
}

export function getPostulados(): PostuladoAreaRecord[] {
  return readDb().postulados ?? [];
}

export function getPostuladosMeta(): PostuladosSyncMeta {
  return readDb().postuladosMeta ?? DEFAULT_POSTULADOS_SYNC_META;
}

export function savePostuladosMeta(
  updates: Partial<PostuladosSyncMeta>
): PostuladosSyncMeta {
  const db = readDb();
  const next: PostuladosSyncMeta = {
    ...(db.postuladosMeta ?? DEFAULT_POSTULADOS_SYNC_META),
    ...updates,
  };
  db.postuladosMeta = next;
  writeDb(db);
  return next;
}

export function upsertPostulados(
  incoming: PostuladoAreaRecord[],
  replaceAll = true,
  metaUpdates?: Partial<PostuladosSyncMeta>
): { postulados: PostuladoAreaRecord[]; postuladosMeta: PostuladosSyncMeta } {
  const db = readDb();
  let nextList: PostuladoAreaRecord[];
  if (replaceAll) {
    nextList = incoming;
  } else {
    nextList = [...(db.postulados ?? [])];
    for (const item of incoming) {
      const idx = nextList.findIndex(
        (existing) =>
          existing.id === item.id ||
          normalizeKey(existing.etiqueta) === normalizeKey(item.etiqueta)
      );
      if (idx !== -1) {
        nextList[idx] = { ...item, id: nextList[idx].id };
      } else {
        nextList.push(item);
      }
    }
  }
  const nextMeta: PostuladosSyncMeta = {
    ...(db.postuladosMeta ?? DEFAULT_POSTULADOS_SYNC_META),
    ...(metaUpdates ?? {}),
  };
  db.postulados = nextList;
  db.postuladosMeta = nextMeta;
  writeDb(db);
  return { postulados: nextList, postuladosMeta: nextMeta };
}

export function saveSinglePostulado(record: PostuladoAreaRecord): PostuladoAreaRecord[] {
  return upsertPostulados([record], false).postulados;
}

export function deletePostuladoRecord(id: string): boolean {
  const db = readDb();
  const current = db.postulados ?? [];
  const next = current.filter((p) => p.id !== id);
  if (next.length === current.length) return false;
  db.postulados = next;
  writeDb(db);
  return true;
}

export function clearAllPostulados(): void {
  const db = readDb();
  db.postulados = [];
  db.postuladosRegistros = [];
  if (db.postuladosMeta) {
    db.postuladosMeta = {
      ...db.postuladosMeta,
      totalGeneralExcel: undefined,
    };
  }
  writeDb(db);
}

export function getPostuladosRegistros(): PostuladoRegistro[] {
  return readDb().postuladosRegistros ?? [];
}

export function upsertPostuladosRegistros(
  incoming: PostuladoRegistro[],
  replaceAll = true,
  metaUpdates?: Partial<PostuladosSyncMeta>,
  summaryAreas?: PostuladoAreaRecord[]
): {
  postuladosRegistros: PostuladoRegistro[];
  postulados: PostuladoAreaRecord[];
  postuladosMeta: PostuladosSyncMeta;
} {
  const db = readDb();
  let nextRegistros: PostuladoRegistro[];
  if (replaceAll) {
    nextRegistros = incoming;
  } else {
    nextRegistros = [...(db.postuladosRegistros ?? [])];
    for (const item of incoming) {
      const idx = nextRegistros.findIndex(
        (existing) =>
          existing.id === item.id ||
          (item.idInscripcion && existing.idInscripcion === item.idInscripcion)
      );
      if (idx !== -1) {
        nextRegistros[idx] = { ...item, id: nextRegistros[idx].id };
      } else {
        nextRegistros.push(item);
      }
    }
  }
  const nextMeta: PostuladosSyncMeta = {
    ...(db.postuladosMeta ?? DEFAULT_POSTULADOS_SYNC_META),
    ...(metaUpdates ?? {}),
    totalGeneralExcel: nextRegistros.length,
  };
  const nextAreas = summaryAreas ?? db.postulados ?? [];
  db.postuladosRegistros = nextRegistros;
  db.postulados = nextAreas;
  db.postuladosMeta = nextMeta;
  writeDb(db);
  return {
    postuladosRegistros: nextRegistros,
    postulados: nextAreas,
    postuladosMeta: nextMeta,
  };
}

export function clearAllPostuladosRegistros(): void {
  clearAllPostulados();
}



