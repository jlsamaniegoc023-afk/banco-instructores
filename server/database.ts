import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ApplicantProfile,
  DocumentRecord,
  FailedDocumentRecord,
  RequirementsProfile,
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
  vacancyLinks?: VacancyApplicantLink[];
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
      vacancyLinks: [],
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
      vacancyLinks: Array.isArray(parsed.vacancyLinks) ? parsed.vacancyLinks : [],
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
      vacancyLinks: [],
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
    vacancyLinks: [],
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

export function upsertVacancies(
  incoming: VacancyRecord[],
  replaceAll = false
): VacancyRecord[] {
  const db = readDb();
  if (replaceAll) {
    const validIds = new Set(incoming.map((v) => v.id));
    db.vacancies = incoming;
    db.vacancyLinks = (db.vacancyLinks ?? []).filter((l) => validIds.has(l.vacancyId));
    writeDb(db);
    return incoming;
  }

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
  writeDb(db);
  return next;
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

