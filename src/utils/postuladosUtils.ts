import * as XLSX from 'xlsx';
import type {
  ApplicantProfile,
  PostuladoAreaRecord,
  PostuladoRegistro,
  PostuladosSyncMeta,
  VacancyRecord,
} from '../types/documents.ts';
import { extractCoreId, normalizeKey } from './applicantConsolidation.ts';

export const DEFAULT_POSTULADOS_DRIVE_URL =
  'https://drive.google.com/drive/folders/1BO6I9X3jYVpXASOXidwk6ETpaUVCVEEL?usp=sharing';
export const DEFAULT_POSTULADOS_DRIVE_FOLDER_ID = '1BO6I9X3jYVpXASOXidwk6ETpaUVCVEEL';

export const DEFAULT_POSTULADOS_SYNC_META: PostuladosSyncMeta = {
  driveFolderUrl: DEFAULT_POSTULADOS_DRIVE_URL,
  driveFolderId: DEFAULT_POSTULADOS_DRIVE_FOLDER_ID,
  autoSyncEnabled: true,
  syncIntervalSeconds: 60,
  source: 'drive',
};

function cleanCellText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function cleanSingleLine(val: unknown): string {
  return cleanCellText(val).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanPhoneText(val: unknown): string {
  return cleanSingleLine(val).replace(/^'+/, '').trim();
}

function cleanDateIso(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  const s = cleanSingleLine(val);
  if (!s) return '';
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return s;
}

function parseIntSafe(val: unknown, fallback = 1): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.round(val));
  }
  const str = cleanSingleLine(val).replace(/[^\d.-]/g, '');
  if (!str) return fallback;
  const num = Number(str);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : fallback;
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function makePostuladoId(etiqueta: string, fallbackIdx = 0): string {
  const slug = normalizeKey(etiqueta)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug ? `post_${slug}` : `post_area_${fallbackIdx}`;
}

interface RawColIndexMap {
  regional: number;
  identCentro: number;
  centroFormacion: number;
  dependencia: number;
  codigoContratacion: number;
  codigoPrograma: number;
  programa: number;
  codigoCompetencia: number;
  competenciaLaboral: number;
  perfil: number;
  tipoFormacion: number;
  nivelEducacion: number;
  cantidadInstructores: number;
  idInscripcion: number;
  fechaCreacion: number;
  tipoIdentificacion: number;
  identificacion: number;
  nombre: number;
  correo: number;
  celular: number;
  celularAlterno: number;
  departamento: number;
  municipio: number;
  estado: number;
  fechaEstado: number;
  link: number;
}

function detectDetailedHeaderMap(matrix: unknown[][]): {
  headerRowIdx: number;
  cols: RawColIndexMap;
} | null {
  const maxScan = Math.min(matrix.length, 20);
  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;

    const cols: RawColIndexMap = {
      regional: -1,
      identCentro: -1,
      centroFormacion: -1,
      dependencia: -1,
      codigoContratacion: -1,
      codigoPrograma: -1,
      programa: -1,
      codigoCompetencia: -1,
      competenciaLaboral: -1,
      perfil: -1,
      tipoFormacion: -1,
      nivelEducacion: -1,
      cantidadInstructores: -1,
      idInscripcion: -1,
      fechaCreacion: -1,
      tipoIdentificacion: -1,
      identificacion: -1,
      nombre: -1,
      correo: -1,
      celular: -1,
      celularAlterno: -1,
      departamento: -1,
      municipio: -1,
      estado: -1,
      fechaEstado: -1,
      link: -1,
    };

    for (let c = 0; c < row.length; c++) {
      const h = normalizeKey(cleanSingleLine(row[c]));
      if (!h) continue;

      if (h === 'regional') cols.regional = c;
      else if (h.includes('ident centro')) cols.identCentro = c;
      else if (h === 'centro de formacion') cols.centroFormacion = c;
      else if (h === 'dependencia') cols.dependencia = c;
      else if (h.includes('codigo contratacion')) cols.codigoContratacion = c;
      else if (h.includes('codigo programa')) cols.codigoPrograma = c;
      else if (h === 'programa' || h === 'nombre programa') cols.programa = c;
      else if (h.includes('codigo competencia')) cols.codigoCompetencia = c;
      else if (h.includes('competencia laboral') || h === 'competencia') cols.competenciaLaboral = c;
      else if (h === 'perfil') cols.perfil = c;
      else if (h.includes('tipo de formacion')) cols.tipoFormacion = c;
      else if (h.includes('nivel educacion') || h.includes('nivel educativo')) cols.nivelEducacion = c;
      else if (h.includes('cantidad de instructores')) cols.cantidadInstructores = c;
      else if (h.includes('id inscripcion')) cols.idInscripcion = c;
      else if (h.includes('fecha_creacion') || h.includes('fecha creacion')) cols.fechaCreacion = c;
      else if (h.includes('tipo identificacion')) cols.tipoIdentificacion = c;
      else if (
        h.includes('numero de identificacion') ||
        h.includes('identificacion asp') ||
        h === 'cedula'
      ) {
        cols.identificacion = c;
      } else if (h.includes('nombre asp') || h === 'nombre aspirante' || h === 'aspirante') {
        cols.nombre = c;
      } else if (h.includes('correo')) cols.correo = c;
      else if (h === 'numero celular' || h === 'celular') cols.celular = c;
      else if (h.includes('cel alterno')) cols.celularAlterno = c;
      else if (h.includes('departamento')) cols.departamento = c;
      else if (h.includes('municipio')) cols.municipio = c;
      else if (h.includes('estado en el banco') || h === 'estado') cols.estado = c;
      else if (h.includes('fecha estado')) cols.fechaEstado = c;
      else if (h === 'link' || h === 'enlace') cols.link = c;
    }

    const hasIdentity = cols.idInscripcion !== -1 || cols.identificacion !== -1 || cols.nombre !== -1;
    const hasOffer = cols.programa !== -1 || cols.codigoContratacion !== -1;
    if (hasIdentity && hasOffer) {
      return { headerRowIdx: r, cols };
    }
  }
  return null;
}

export function parsePostuladosRegistrosFromExcelBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  options?: {
    origen?: 'drive' | 'excel';
  }
): {
  registros: PostuladoRegistro[];
  detectedSheet: string;
} {
  const origen = options?.origen ?? 'excel';
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('El archivo Excel no contiene hojas legibles.');
  }

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    const detected = detectDetailedHeaderMap(matrix);
    if (!detected) continue;

    const { headerRowIdx, cols } = detected;
    const nowIso = new Date().toISOString();
    const seenIds = new Set<string>();
    const registros: PostuladoRegistro[] = [];

    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;

      const getSingle = (idx: number) => (idx !== -1 ? cleanSingleLine(row[idx]) : '');
      const getMulti = (idx: number) => (idx !== -1 ? cleanCellText(row[idx]) : '');

      const idInscripcion = getSingle(cols.idInscripcion);
      const identificacion = getSingle(cols.identificacion);
      const nombre = getSingle(cols.nombre);
      const programa = getSingle(cols.programa);
      const codigoContratacion = getSingle(cols.codigoContratacion);

      if (!idInscripcion && !identificacion && !nombre && !programa) continue;

      const firstNorm = normalizeKey(cleanSingleLine(row[0]));
      if (firstNorm === 'total general' || firstNorm === 'total') continue;

      const dedupeKey = idInscripcion
        ? idInscripcion.toUpperCase()
        : `${identificacion}|${codigoContratacion}|${r}`;
      if (seenIds.has(dedupeKey)) continue;
      seenIds.add(dedupeKey);

      const rawLink = getSingle(cols.link);

      registros.push({
        id: idInscripcion ? `reg_${idInscripcion}` : `reg_row_${r + 1}`,
        idInscripcion: idInscripcion || `ROW-${r + 1}`,
        regional: getSingle(cols.regional),
        identCentro: getSingle(cols.identCentro),
        centroFormacion: getSingle(cols.centroFormacion),
        dependencia: getSingle(cols.dependencia) || undefined,
        codigoContratacion,
        codigoPrograma: getSingle(cols.codigoPrograma),
        programa: programa || 'Sin programa especificado',
        codigoCompetencia: getSingle(cols.codigoCompetencia),
        competenciaLaboral: getSingle(cols.competenciaLaboral),
        perfil: getMulti(cols.perfil),
        tipoFormacion: getSingle(cols.tipoFormacion) || 'No especificado',
        nivelEducacion: getSingle(cols.nivelEducacion) || 'No especificado',
        cantidadInstructores:
          cols.cantidadInstructores !== -1 ? parseIntSafe(row[cols.cantidadInstructores], 1) : 1,
        fechaCreacion: cols.fechaCreacion !== -1 ? cleanDateIso(row[cols.fechaCreacion]) : '',
        tipoIdentificacion: getSingle(cols.tipoIdentificacion) || 'Cédula',
        identificacion,
        nombre: nombre || 'Sin nombre',
        correo: getSingle(cols.correo),
        celular: cols.celular !== -1 ? cleanPhoneText(row[cols.celular]) : '',
        celularAlterno:
          cols.celularAlterno !== -1 ? cleanPhoneText(row[cols.celularAlterno]) || undefined : undefined,
        departamento: getSingle(cols.departamento) || 'No especificado',
        municipio: getSingle(cols.municipio) || 'No especificado',
        estado: getSingle(cols.estado) || 'Inscrito',
        fechaEstado: cols.fechaEstado !== -1 ? cleanDateIso(row[cols.fechaEstado]) : '',
        link: isSafeHttpUrl(rawLink) ? rawLink : undefined,
        origen,
        archivoOrigen: fileName,
        fechaSincronizacion: nowIso,
      });
    }

    if (registros.length > 0) {
      return { registros, detectedSheet: sheetName };
    }
  }

  throw new Error(
    'El archivo Excel no contiene las columnas esperadas del reporte de Banco de Instructores (Programa, Nombre asp, Identificación, Código Contratación).'
  );
}

/**
 * Legacy helper kept for compatibility with existing exports / manual summary tables.
 */
export function matchAreaToVacanciesAndApplicants(
  etiqueta: string,
  vacancies: VacancyRecord[],
  applicants: ApplicantProfile[]
): {
  matchedVacancies: VacancyRecord[];
  matchedApplicants: ApplicantProfile[];
} {
  const norm = normalizeKey(etiqueta);
  const words = norm.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  if (words.length === 0) return { matchedVacancies: [], matchedApplicants: [] };
  const matchedVacancies = vacancies.filter((v) =>
    words.some((kw) => normalizeKey(`${v.titulo} ${v.programa}`).includes(kw))
  );
  const matchedApplicants = applicants.filter((a) =>
    words.some((kw) => normalizeKey(`${a.profesionPrincipal} ${a.ultimoCargo}`).includes(kw))
  );
  return { matchedVacancies, matchedApplicants };
}

export function matchPostuladoRegistro(
  reg: PostuladoRegistro,
  vacancies: VacancyRecord[],
  applicants: ApplicantProfile[]
): {
  matchedVacancy?: VacancyRecord;
  matchedApplicant?: ApplicantProfile;
} {
  const codeNorm = normalizeKey(reg.codigoContratacion);
  const matchedVacancy = codeNorm
    ? vacancies.find((v) => normalizeKey(v.codigo) === codeNorm)
    : undefined;

  const coreCedula = extractCoreId(reg.identificacion);
  const normName = normalizeKey(reg.nombre);
  const matchedApplicant = applicants.find((a) => {
    if (coreCedula && extractCoreId(a.identificacion) === coreCedula) return true;
    if (normName.length >= 8 && normalizeKey(a.nombreCompleto) === normName) return true;
    return false;
  });

  return { matchedVacancy, matchedApplicant };
}

export function formatShortDateCo(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-CO', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function extractIsoDayKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function downloadPostuladosRegistrosExcelExport(
  registros: PostuladoRegistro[],
  fileName = 'Consulta_Aspirantes_Postulados.xlsx'
): void {
  const rows = registros.map((r) => ({
    'Id inscripción': r.idInscripcion,
    'Código Contratación': r.codigoContratacion,
    'Código Programa': r.codigoPrograma,
    Programa: r.programa,
    'Código Competencia': r.codigoCompetencia,
    'Competencia Laboral': r.competenciaLaboral,
    'Tipo de formación': r.tipoFormacion,
    'Nivel Educación': r.nivelEducacion,
    'Tipo identificación': r.tipoIdentificacion,
    'Número identificación': r.identificacion,
    Nombre: r.nombre,
    Correo: r.correo,
    Celular: r.celular,
    Departamento: r.departamento,
    Municipio: r.municipio,
    Estado: r.estado,
    'Fecha inscripción': formatShortDateCo(r.fechaCreacion),
    'Fecha estado': formatShortDateCo(r.fechaEstado),
    Regional: r.regional,
    'Centro de Formación': r.centroFormacion,
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length > 0 ? rows : [{ Mensaje: 'Sin registros para la consulta actual' }]
  );
  ws['!cols'] = [
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 40 },
    { wch: 16 },
    { wch: 42 },
    { wch: 30 },
    { wch: 24 },
    { wch: 20 },
    { wch: 16 },
    { wch: 32 },
    { wch: 30 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 12 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Aspirantes_Postulados');
  XLSX.writeFile(wb, fileName);
}

// Keep legacy function signatures unused/back-compat if referenced cleanly
export function buildProgramSummaryFromRegistros(
  registros: PostuladoRegistro[]
): PostuladoAreaRecord[] {
  const map = new Map<string, PostuladoAreaRecord>();
  for (const r of registros) {
    const key = normalizeKey(r.programa);
    const prev = map.get(key);
    if (prev) {
      prev.numeroInscritos += 1;
    } else {
      map.set(key, {
        id: makePostuladoId(r.programa, map.size + 1),
        etiqueta: r.programa,
        numeroInscritos: 1,
        origen: r.origen,
        archivoOrigen: r.archivoOrigen,
        fechaActualizacion: r.fechaSincronizacion,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.numeroInscritos - a.numeroInscritos);
}
