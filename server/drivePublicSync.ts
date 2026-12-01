import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  PostuladoAreaRecord,
  PostuladoRegistro,
  PostuladosSyncMeta,
  VacanciesSyncMeta,
  VacancyRecord,
} from '../src/types/documents.ts';
import {
  buildProgramSummaryFromRegistros,
  DEFAULT_POSTULADOS_DRIVE_FOLDER_ID,
  DEFAULT_POSTULADOS_DRIVE_URL,
  parsePostuladosRegistrosFromExcelBuffer,
} from '../src/utils/postuladosUtils.ts';
import {
  DEFAULT_VACANCIES_DRIVE_FOLDER_ID,
  parseVacanciesFromExcelBuffer,
} from '../src/utils/vacancyUtils.ts';
import {
  getPostuladosMeta,
  getPostuladosRegistros,
  getVacancies,
  getVacanciesMeta,
  savePostuladosMeta,
  saveVacanciesMeta,
  syncDriveVacanciesWithManual,
  upsertPostuladosRegistros,
} from './database.ts';

const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,80}$/;
const SAFE_CONFIRM_TOKEN_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const MIN_CHECK_INTERVAL_MS = 45 * 1000;

interface DiscoveredDriveSpreadsheet {
  id: string;
  name: string;
}

interface DriveFallbackSeedPayload {
  postuladosRegistros?: PostuladoRegistro[];
  postulados?: PostuladoAreaRecord[];
  postuladosMeta?: Partial<PostuladosSyncMeta>;
  vacancies?: VacancyRecord[];
  vacanciesMeta?: Partial<VacanciesSyncMeta>;
}

let inFlightPostuladosSync: Promise<void> | null = null;
let lastPostuladosCheckedEpochMs = 0;

let inFlightVacanciesSync: Promise<void> | null = null;
let lastVacanciesCheckedEpochMs = 0;

function isValidDriveId(id: string): boolean {
  return VALID_DRIVE_ID_RE.test(id);
}

function isAllowedGoogleHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'drive.google.com' ||
    h === 'docs.google.com' ||
    h === 'drive.usercontent.google.com' ||
    h.endsWith('.googleusercontent.com')
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function looksLikeSpreadsheetBytes(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) {
    return true;
  }
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
    return true;
  }
  const head = buf.subarray(0, Math.min(buf.length, 256)).toString('utf8').trimStart().toLowerCase();
  if (head.startsWith('<!doctype') || head.startsWith('<html')) {
    return false;
  }
  return head.includes(',') || head.includes(';');
}

function resolveDriveFallbackSeedPath(): string | null {
  const candidates = [path.join(process.cwd(), 'server', 'driveFallbackSeed.json')];
  try {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.resolve(thisDir, 'driveFallbackSeed.json'));
  } catch {
    // ignore
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function readDriveFallbackSeed(): DriveFallbackSeedPayload | null {
  try {
    const seedPath = resolveDriveFallbackSeedPath();
    if (!seedPath) return null;
    const raw = fs.readFileSync(seedPath, 'utf-8');
    return JSON.parse(raw) as DriveFallbackSeedPayload;
  } catch {
    return null;
  }
}

function loadPostuladosSeedFallbackIfEmpty(): boolean {
  if (getPostuladosRegistros().length > 0) return false;
  const seed = readDriveFallbackSeed();
  if (!seed || !Array.isArray(seed.postuladosRegistros) || seed.postuladosRegistros.length === 0) {
    return false;
  }
  const programSummary =
    Array.isArray(seed.postulados) && seed.postulados.length > 0
      ? seed.postulados
      : buildProgramSummaryFromRegistros(seed.postuladosRegistros);

  upsertPostuladosRegistros(
    seed.postuladosRegistros,
    true,
    {
      ...(seed.postuladosMeta ?? {}),
      driveFolderUrl: DEFAULT_POSTULADOS_DRIVE_URL,
      driveFolderId: DEFAULT_POSTULADOS_DRIVE_FOLDER_ID,
      driveFileHash: undefined,
      autoSyncEnabled: true,
      source: 'drive',
      totalGeneralExcel: seed.postuladosRegistros.length,
    },
    programSummary
  );
  return true;
}

function loadVacanciesSeedFallbackIfEmpty(): boolean {
  if (getVacancies().length > 0) return false;
  const seed = readDriveFallbackSeed();
  if (!seed || !Array.isArray(seed.vacancies) || seed.vacancies.length === 0) {
    return false;
  }
  syncDriveVacanciesWithManual(seed.vacancies, {
    ...(seed.vacanciesMeta ?? {}),
    driveFolderId: DEFAULT_VACANCIES_DRIVE_FOLDER_ID,
    driveFileHash: undefined,
    source: 'drive',
  });
  return true;
}

async function listPublicDriveFolderSpreadsheets(
  folderId: string
): Promise<DiscoveredDriveSpreadsheet[]> {
  if (!isValidDriveId(folderId)) {
    throw new Error('Identificador de carpeta de Drive no válido.');
  }

  const folderUrl = `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}?usp=sharing`;
  const res = await fetch(folderUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'es-CO,es;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`No se pudo consultar la carpeta pública (${res.status}).`);
  }

  const html = await res.text();
  const byId = new Map<string, string>();
  const cardRe = /data-id="([a-zA-Z0-9_-]{15,80})"[^>]*>([\s\S]{0,1400})/g;
  let match: RegExpExecArray | null;

  while ((match = cardRe.exec(html)) !== null) {
    const fileId = match[1];
    if (!isValidDriveId(fileId) || fileId === folderId) continue;

    const plainSnippet = decodeHtmlEntities(
      match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    );
    const extNameMatch = plainSnippet.match(
      /([A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._() -]+\.(?:xlsx|xls|xlsm|csv))/i
    );
    if (extNameMatch?.[1]) {
      const candidateName = extNameMatch[1].trim();
      const prev = byId.get(fileId);
      if (!prev || candidateName.length > prev.length) {
        byId.set(fileId, candidateName);
      }
    } else if (!byId.has(fileId) && /google sheets|hoja de c[aá]lculo/i.test(plainSnippet)) {
      byId.set(fileId, `${fileId}.xlsx`);
    }
  }

  // Secondary fallback scan on Drive embedded metadata if card attributes differ
  if (byId.size === 0) {
    const normalizedHtml = decodeHtmlEntities(html.replace(/\\x22|\\u0022/g, '"').replace(/\\x27/g, "'"));
    const scriptPairRe =
      /"([a-zA-Z0-9_-]{20,80})"[\s\S]{0,220}?"([A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._() -]+\.(?:xlsx|xls|xlsm|csv))"/gi;
    let scriptMatch: RegExpExecArray | null;
    while ((scriptMatch = scriptPairRe.exec(normalizedHtml)) !== null) {
      const fileId = scriptMatch[1];
      const fileName = scriptMatch[2].trim();
      if (!isValidDriveId(fileId) || fileId === folderId) continue;
      if (!byId.has(fileId)) {
        byId.set(fileId, fileName);
      }
    }
  }

  const items = Array.from(byId.entries()).map(([id, name]) => ({ id, name }));
  items.sort((a, b) => b.name.localeCompare(a.name, 'es', { numeric: true, sensitivity: 'base' }));
  return items;
}

async function fetchValidatedGoogleDownload(url: string): Promise<Buffer> {
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== 'https:' || !isAllowedGoogleHost(parsedUrl.hostname)) {
    throw new Error('Host de descarga no permitido.');
  }

  const res = await fetch(parsedUrl.toString(), {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (res.url) {
    const finalUrl = new URL(res.url);
    if (finalUrl.protocol !== 'https:' || !isAllowedGoogleHost(finalUrl.hostname)) {
      throw new Error('Destino de redirección no permitido.');
    }
  }

  if (!res.ok) {
    throw new Error(`Error descargando archivo público (${res.status}).`);
  }

  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_DOWNLOAD_BYTES) {
    throw new Error('El archivo de Drive excede el límite máximo permitido.');
  }

  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > MAX_DOWNLOAD_BYTES) {
    throw new Error('El archivo descargado excede el límite de tamaño permitido.');
  }

  return Buffer.from(arrBuf);
}

function extractDriveConfirmDownloadUrl(htmlBuf: Buffer, fileId: string): string | null {
  const html = htmlBuf.subarray(0, Math.min(htmlBuf.length, 32768)).toString('utf8');
  if (!html.includes('<html') && !html.includes('<!DOCTYPE')) return null;

  const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i) || html.match(/confirm=([a-zA-Z0-9_-]+)/i);
  const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);

  const confirmToken = confirmMatch?.[1];
  if (confirmToken && SAFE_CONFIRM_TOKEN_RE.test(confirmToken)) {
    let target = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=${encodeURIComponent(confirmToken)}`;
    if (uuidMatch?.[1] && SAFE_CONFIRM_TOKEN_RE.test(uuidMatch[1])) {
      target += `&uuid=${encodeURIComponent(uuidMatch[1])}`;
    }
    return target;
  }

  return null;
}

async function downloadPublicSpreadsheetBuffer(fileId: string): Promise<Buffer> {
  if (!isValidDriveId(fileId)) {
    throw new Error('Identificador de archivo de Drive no válido.');
  }

  const directUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  const directBuf = await fetchValidatedGoogleDownload(directUrl);
  if (looksLikeSpreadsheetBytes(directBuf)) {
    return directBuf;
  }

  const confirmedUrl = extractDriveConfirmDownloadUrl(directBuf, fileId);
  if (confirmedUrl) {
    const confirmedBuf = await fetchValidatedGoogleDownload(confirmedUrl);
    if (looksLikeSpreadsheetBytes(confirmedBuf)) {
      return confirmedBuf;
    }
  }

  const userContentUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  try {
    const userContentBuf = await fetchValidatedGoogleDownload(userContentUrl);
    if (looksLikeSpreadsheetBytes(userContentBuf)) {
      return userContentBuf;
    }
  } catch {
    // Fall through to Google Sheets export URL
  }

  const sheetsExportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=xlsx`;
  const exportBuf = await fetchValidatedGoogleDownload(sheetsExportUrl);
  if (looksLikeSpreadsheetBytes(exportBuf)) {
    return exportBuf;
  }

  throw new Error('El recurso público no devolvió un archivo Excel o CSV válido.');
}

export async function syncPublicPostuladosDriveFolder(force = false): Promise<{
  updated: boolean;
  totalInscritos: number;
}> {
  const nowMs = Date.now();
  const folderId = DEFAULT_POSTULADOS_DRIVE_FOLDER_ID;
  const currentRegistros = getPostuladosRegistros();
  const currentMeta = getPostuladosMeta();
  const folderChanged = currentMeta.driveFolderId !== folderId;

  if (
    !force &&
    !folderChanged &&
    currentRegistros.length > 0 &&
    nowMs - lastPostuladosCheckedEpochMs < MIN_CHECK_INTERVAL_MS
  ) {
    return {
      updated: false,
      totalInscritos: currentRegistros.length,
    };
  }

  if (inFlightPostuladosSync) {
    await inFlightPostuladosSync;
    return {
      updated: false,
      totalInscritos: getPostuladosRegistros().length,
    };
  }

  let updated = false;
  inFlightPostuladosSync = (async () => {
    try {
      const files = await listPublicDriveFolderSpreadsheets(folderId);
      if (files.length === 0) {
        if (loadPostuladosSeedFallbackIfEmpty()) {
          updated = true;
        }
        return;
      }

      const target = files[0];
      const buffer = await downloadPublicSpreadsheetBuffer(target.id);
      const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

      const existingMeta = getPostuladosMeta();
      const existingList = getPostuladosRegistros();

      if (
        !force &&
        existingMeta.driveFolderId === folderId &&
        existingList.length > 0 &&
        existingMeta.driveFileId === target.id &&
        existingMeta.driveFileHash === fileHash
      ) {
        savePostuladosMeta({
          driveFolderUrl: DEFAULT_POSTULADOS_DRIVE_URL,
          driveFolderId: folderId,
          lastSyncAt: new Date().toISOString(),
        });
        return;
      }

      const arrayBuffer = Uint8Array.from(buffer).buffer;
      const parsed = parsePostuladosRegistrosFromExcelBuffer(arrayBuffer, target.name, {
        origen: 'drive',
      });

      const programSummary = buildProgramSummaryFromRegistros(parsed.registros);

      upsertPostuladosRegistros(
        parsed.registros,
        true,
        {
          driveFolderUrl: DEFAULT_POSTULADOS_DRIVE_URL,
          driveFolderId: folderId,
          driveFileId: target.id,
          driveFileName: target.name,
          driveFileHash: fileHash,
          lastSyncAt: new Date().toISOString(),
          autoSyncEnabled: true,
          source: 'drive',
          totalGeneralExcel: parsed.registros.length,
        },
        programSummary
      );
      updated = true;
    } catch {
      if (loadPostuladosSeedFallbackIfEmpty()) {
        updated = true;
      }
    } finally {
      lastPostuladosCheckedEpochMs = Date.now();
    }
  })();

  try {
    await inFlightPostuladosSync;
  } finally {
    inFlightPostuladosSync = null;
  }

  return {
    updated,
    totalInscritos: getPostuladosRegistros().length,
  };
}

export async function syncPublicVacanciesDriveFolder(force = false): Promise<{
  updated: boolean;
  totalVacancies: number;
}> {
  const nowMs = Date.now();
  const folderId = DEFAULT_VACANCIES_DRIVE_FOLDER_ID;
  const currentVacancies = getVacancies();
  const currentMeta = getVacanciesMeta();
  const folderChanged = currentMeta.driveFolderId !== folderId;

  if (
    !force &&
    !folderChanged &&
    currentVacancies.length > 0 &&
    nowMs - lastVacanciesCheckedEpochMs < MIN_CHECK_INTERVAL_MS
  ) {
    return {
      updated: false,
      totalVacancies: currentVacancies.length,
    };
  }

  if (inFlightVacanciesSync) {
    await inFlightVacanciesSync;
    return {
      updated: false,
      totalVacancies: getVacancies().length,
    };
  }

  let updated = false;
  inFlightVacanciesSync = (async () => {
    try {
      const files = await listPublicDriveFolderSpreadsheets(folderId);
      if (files.length === 0) {
        if (loadVacanciesSeedFallbackIfEmpty()) {
          updated = true;
        }
        return;
      }

      const target = files[0];
      const buffer = await downloadPublicSpreadsheetBuffer(target.id);
      const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

      const existingMeta = getVacanciesMeta();
      const existingList = getVacancies();

      if (
        !force &&
        existingMeta.driveFolderId === folderId &&
        existingList.length > 0 &&
        existingMeta.driveFileId === target.id &&
        existingMeta.driveFileHash === fileHash
      ) {
        saveVacanciesMeta({
          driveFolderId: folderId,
          lastSyncAt: new Date().toISOString(),
        });
        return;
      }

      const arrayBuffer = Uint8Array.from(buffer).buffer;
      const parsed = parseVacanciesFromExcelBuffer(arrayBuffer, target.name, 'drive');
      if (parsed.vacancies.length === 0) {
        if (loadVacanciesSeedFallbackIfEmpty()) {
          updated = true;
        }
        return;
      }

      syncDriveVacanciesWithManual(parsed.vacancies, {
        driveFolderId: folderId,
        driveFileId: target.id,
        driveFileName: target.name,
        driveFileHash: fileHash,
        lastSyncAt: new Date().toISOString(),
        source: 'drive',
      });
      updated = true;
    } catch {
      if (loadVacanciesSeedFallbackIfEmpty()) {
        updated = true;
      }
    } finally {
      lastVacanciesCheckedEpochMs = Date.now();
    }
  })();

  try {
    await inFlightVacanciesSync;
  } finally {
    inFlightVacanciesSync = null;
  }

  return {
    updated,
    totalVacancies: getVacancies().length,
  };
}
