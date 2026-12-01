import type {
  DocumentRecord,
  FailedDocumentRecord,
  PostuladoAreaRecord,
  PostuladoRegistro,
  PostuladosSyncMeta,
  RequirementsProfile,
  VacanciesSyncMeta,
  VacancyApplicantLink,
  VacancyRecord,
} from '../types/documents';
import { DEFAULT_REQUIREMENTS_PROFILE } from './applicantConsolidation';
import { DEFAULT_POSTULADOS_SYNC_META } from './postuladosUtils';
import { DEFAULT_VACANCIES_SYNC_META } from './vacancyUtils';

const DB_NAME = 'veridoc_local_db';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_BLOBS = 'blobs';

const LS_DOCS_KEY = 'veridoc_docs_v1';
const LS_FAILED_KEY = 'veridoc_failed_v1';
const LS_PROFILE_KEY = 'veridoc_profile_v1';

export interface ClientDbSnapshot {
  documents: DocumentRecord[];
  failedDocuments: FailedDocumentRecord[];
  requirementsProfile: RequirementsProfile;
  pendingSyncIds: string[];
  vacancies: VacancyRecord[];
  vacanciesMeta: VacanciesSyncMeta;
  vacancyLinks: VacancyApplicantLink[];
  postulados: PostuladoAreaRecord[];
  postuladosRegistros: PostuladoRegistro[];
  postuladosMeta: PostuladosSyncMeta;
}

let openDbPromise: Promise<IDBDatabase | null> | null = null;

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (openDbPromise) return openDbPromise;

  openDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return openDbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openIdb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function idbSet(storeName: string, key: string, value: unknown): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearStore(storeName: string): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readLegacyLocalStorage(): Partial<ClientDbSnapshot> {
  try {
    const rawDocs = localStorage.getItem(LS_DOCS_KEY);
    const rawFailed = localStorage.getItem(LS_FAILED_KEY);
    const rawProfile = localStorage.getItem(LS_PROFILE_KEY);
    return {
      documents: rawDocs ? (JSON.parse(rawDocs) as DocumentRecord[]) : undefined,
      failedDocuments: rawFailed ? (JSON.parse(rawFailed) as FailedDocumentRecord[]) : undefined,
      requirementsProfile: rawProfile
        ? { ...DEFAULT_REQUIREMENTS_PROFILE, ...(JSON.parse(rawProfile) as RequirementsProfile) }
        : undefined,
    };
  } catch {
    return {};
  }
}

export async function loadClientDbState(): Promise<ClientDbSnapshot> {
  const [
    docs,
    failed,
    profile,
    pendingSyncIds,
    vacancies,
    vacanciesMeta,
    vacancyLinks,
    postulados,
    postuladosRegistros,
    postuladosMeta,
  ] = await Promise.all([
    idbGet<DocumentRecord[]>(STORE_KV, 'documents'),
    idbGet<FailedDocumentRecord[]>(STORE_KV, 'failedDocuments'),
    idbGet<RequirementsProfile>(STORE_KV, 'requirementsProfile'),
    idbGet<string[]>(STORE_KV, 'pendingSyncIds'),
    idbGet<VacancyRecord[]>(STORE_KV, 'vacancies'),
    idbGet<VacanciesSyncMeta>(STORE_KV, 'vacanciesMeta'),
    idbGet<VacancyApplicantLink[]>(STORE_KV, 'vacancyLinks'),
    idbGet<PostuladoAreaRecord[]>(STORE_KV, 'postulados'),
    idbGet<PostuladoRegistro[]>(STORE_KV, 'postuladosRegistros'),
    idbGet<PostuladosSyncMeta>(STORE_KV, 'postuladosMeta'),
  ]);

  if (
    docs !== undefined ||
    failed !== undefined ||
    profile !== undefined ||
    vacancies !== undefined ||
    vacanciesMeta !== undefined ||
    vacancyLinks !== undefined ||
    postulados !== undefined ||
    postuladosRegistros !== undefined ||
    postuladosMeta !== undefined
  ) {
    return {
      documents: Array.isArray(docs) ? docs : [],
      failedDocuments: Array.isArray(failed) ? failed : [],
      requirementsProfile: profile
        ? { ...DEFAULT_REQUIREMENTS_PROFILE, ...profile }
        : DEFAULT_REQUIREMENTS_PROFILE,
      pendingSyncIds: Array.isArray(pendingSyncIds) ? pendingSyncIds : [],
      vacancies: Array.isArray(vacancies) ? vacancies : [],
      vacanciesMeta: vacanciesMeta
        ? { ...DEFAULT_VACANCIES_SYNC_META, ...vacanciesMeta }
        : DEFAULT_VACANCIES_SYNC_META,
      vacancyLinks: Array.isArray(vacancyLinks) ? vacancyLinks : [],
      postulados: Array.isArray(postulados) ? postulados : [],
      postuladosRegistros: Array.isArray(postuladosRegistros) ? postuladosRegistros : [],
      postuladosMeta: postuladosMeta
        ? { ...DEFAULT_POSTULADOS_SYNC_META, ...postuladosMeta }
        : DEFAULT_POSTULADOS_SYNC_META,
    };
  }

  // Migrate once from legacy localStorage if present
  const legacy = readLegacyLocalStorage();
  const snapshot: ClientDbSnapshot = {
    documents: legacy.documents ?? [],
    failedDocuments: legacy.failedDocuments ?? [],
    requirementsProfile: legacy.requirementsProfile ?? DEFAULT_REQUIREMENTS_PROFILE,
    pendingSyncIds: [],
    vacancies: [],
    vacanciesMeta: DEFAULT_VACANCIES_SYNC_META,
    vacancyLinks: [],
    postulados: [],
    postuladosRegistros: [],
    postuladosMeta: DEFAULT_POSTULADOS_SYNC_META,
  };
  if (snapshot.documents.length > 0 || snapshot.failedDocuments.length > 0) {
    await saveClientDbState(snapshot);
  }
  return snapshot;
}

export async function saveClientDbState(snapshot: Partial<ClientDbSnapshot>): Promise<void> {
  const tasks: Array<Promise<void>> = [];
  if (snapshot.documents !== undefined) {
    const stripped = snapshot.documents.map(({ previewDataUrl: _ignored, ...rest }) => rest);
    tasks.push(idbSet(STORE_KV, 'documents', stripped));
  }
  if (snapshot.failedDocuments !== undefined) {
    tasks.push(idbSet(STORE_KV, 'failedDocuments', snapshot.failedDocuments));
  }
  if (snapshot.requirementsProfile !== undefined) {
    tasks.push(idbSet(STORE_KV, 'requirementsProfile', snapshot.requirementsProfile));
  }
  if (snapshot.pendingSyncIds !== undefined) {
    tasks.push(idbSet(STORE_KV, 'pendingSyncIds', snapshot.pendingSyncIds));
  }
  if (snapshot.vacancies !== undefined) {
    tasks.push(idbSet(STORE_KV, 'vacancies', snapshot.vacancies));
  }
  if (snapshot.vacanciesMeta !== undefined) {
    tasks.push(idbSet(STORE_KV, 'vacanciesMeta', snapshot.vacanciesMeta));
  }
  if (snapshot.vacancyLinks !== undefined) {
    tasks.push(idbSet(STORE_KV, 'vacancyLinks', snapshot.vacancyLinks));
  }
  if (snapshot.postulados !== undefined) {
    tasks.push(idbSet(STORE_KV, 'postulados', snapshot.postulados));
  }
  if (snapshot.postuladosRegistros !== undefined) {
    tasks.push(idbSet(STORE_KV, 'postuladosRegistros', snapshot.postuladosRegistros));
  }
  if (snapshot.postuladosMeta !== undefined) {
    tasks.push(idbSet(STORE_KV, 'postuladosMeta', snapshot.postuladosMeta));
  }
  await Promise.all(tasks);
}

export async function saveClientDocumentBlob(docId: string, blob: Blob): Promise<void> {
  await idbSet(STORE_BLOBS, docId, blob);
}

export async function getClientDocumentBlob(docId: string): Promise<Blob | null> {
  const blob = await idbGet<Blob>(STORE_BLOBS, docId);
  return blob instanceof Blob ? blob : null;
}

export async function deleteClientDocumentBlob(docId: string): Promise<void> {
  await idbDelete(STORE_BLOBS, docId);
}

export async function clearClientDb(keepProfile?: RequirementsProfile): Promise<void> {
  await Promise.all([
    idbSet(STORE_KV, 'documents', []),
    idbSet(STORE_KV, 'failedDocuments', []),
    idbSet(STORE_KV, 'pendingSyncIds', []),
    idbClearStore(STORE_BLOBS),
  ]);
  if (keepProfile) {
    await idbSet(STORE_KV, 'requirementsProfile', keepProfile);
  }
  try {
    localStorage.removeItem(LS_DOCS_KEY);
    localStorage.removeItem(LS_FAILED_KEY);
  } catch {
    // ignore
  }
}
