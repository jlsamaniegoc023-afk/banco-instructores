import * as XLSX from 'xlsx';
import type {
  ApplicantProfile,
  ProfileEvaluation,
  RequirementsProfile,
  VacanciesSyncMeta,
  VacancyApplicantLink,
  VacancyRecord,
  VacancyStatus,
} from '../types/documents.ts';
import { evaluateApplicantAgainstProfile, normalizeKey } from './applicantConsolidation.ts';

export const DEFAULT_VACANCIES_DRIVE_URL =
  'https://drive.google.com/drive/folders/1Wm01DTEA_ZxySgTcYmlQbzUmTbuQ_lku?usp=sharing';
export const DEFAULT_VACANCIES_DRIVE_FOLDER_ID = '1Wm01DTEA_ZxySgTcYmlQbzUmTbuQ_lku';

export const DEFAULT_VACANCIES_SYNC_META: VacanciesSyncMeta = {
  driveFolderId: DEFAULT_VACANCIES_DRIVE_FOLDER_ID,
  source: 'drive',
};

const STOP_WORDS = new Set([
  'instructor',
  'instructora',
  'para',
  'del',
  'de',
  'la',
  'las',
  'el',
  'los',
  'en',
  'con',
  'por',
  'una',
  'uno',
  'unos',
  'unas',
  'al',
  'y',
  'o',
  'e',
  'a',
  'nivel',
  'basico',
  'medio',
  'avanzado',
  'general',
  'aplicacion',
  'ejecucion',
  'operaciones',
  'manejo',
  'integral',
  'sistema',
  'sistemas',
  'procesos',
  'proceso',
  'formacion',
  'profesional',
  'trabajo',
  'presencial',
  'virtual',
  'curso',
  'programa',
]);

function cleanCellString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val)
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseExcelDate(val: unknown): string {
  if (val === null || val === undefined || val === '') {
    return new Date().toISOString();
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    // Excel serial date
    const utcDays = Math.floor(val - 25569);
    const ms = utcDays * 86400 * 1000;
    const dt = new Date(ms);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }
  const str = cleanCellString(val);
  const parsed = Date.parse(str);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return str;
}

function parseNonNegativeInt(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.round(val));
  }
  const cleaned = cleanCellString(val).replace(/[^\d.-]/g, '');
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : fallback;
}

function normalizeVacancyStatus(raw: string): VacancyStatus {
  const n = normalizeKey(raw);
  if (n.includes('cerrad') || n.includes('inactiv') || n.includes('finaliz')) return 'cerrada';
  if (n.includes('borrador') || n.includes('pendiente')) return 'borrador';
  return 'activa';
}

export function formatVacancyDate(raw?: string): string {
  if (!raw) return 'Sin fecha';
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw;
  try {
    return new Date(parsed).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return raw.slice(0, 10);
  }
}

export function formatModalidadContratacion(raw?: string): string {
  const clean = cleanCellString(raw);
  if (!clean) return 'Prestación de servicios por período fijo';
  const n = normalizeKey(clean);
  if (n === 'termino fijo' || n === 'termino_fijo') {
    return 'Prestación de servicios por período fijo';
  }
  return clean;
}

type ColumnFieldKey =
  | 'codigo'
  | 'titulo'
  | 'programa'
  | 'competencia'
  | 'divulgacion'
  | 'educacion'
  | 'experiencia'
  | 'estado'
  | 'tipoFormacion'
  | 'modalidadContratacion'
  | 'municipioCobertura'
  | 'departamentoCobertura'
  | 'fechaPublicacion'
  | 'instructoresRequeridos'
  | 'numeroInscritos'
  | 'perfilesCumplenExcel'
  | 'tipoNecesidad';

function mapHeaderToField(rawHeader: string): ColumnFieldKey | null {
  const h = normalizeKey(rawHeader);
  if (!h) return null;

  if (h === 'codigo' || h === 'cod' || h.includes('codigo necesidad') || h.includes('id necesidad')) {
    return 'codigo';
  }
  if (
    h.includes('titulo de la necesidad') ||
    h.includes('titulo necesidad') ||
    h === 'titulo' ||
    h === 'necesidad' ||
    h === 'cargo' ||
    h === 'vacante'
  ) {
    return 'titulo';
  }
  if (h.includes('nombre del programa') || h === 'programa' || h.includes('programa formacion')) {
    return 'programa';
  }
  if (h === 'competencia' || h.includes('competencia laboral')) {
    return 'competencia';
  }
  if (h === 'divulgacion' || h.includes('convocatoria')) {
    return 'divulgacion';
  }
  if (
    h === 'educacion' ||
    h.includes('formacion academica') ||
    h.includes('nivel academico') ||
    h.includes('requisito educacion') ||
    h.includes('perfil academico')
  ) {
    return 'educacion';
  }
  if (h === 'experiencia' || h.includes('experiencia requerida') || h.includes('tiempo experiencia')) {
    return 'experiencia';
  }
  if (h === 'estado' || h.includes('estado necesidad') || h.includes('estado vacante')) {
    return 'estado';
  }
  if (h.includes('modalidad de contratacion') || h.includes('modalidad contratacion')) {
    return 'modalidadContratacion';
  }
  if (h.includes('municipio de cobertura') || h === 'municipio cobertura') {
    return 'municipioCobertura';
  }
  if (h.includes('departamento de cobertura') || h === 'departamento cobertura') {
    return 'departamentoCobertura';
  }
  if (h.includes('tipo de formacion') || h.includes('tipo formacion') || h === 'modalidad') {
    return 'tipoFormacion';
  }
  if (h.includes('fecha de publicacion') || h.includes('fecha publicacion') || h === 'fecha') {
    return 'fechaPublicacion';
  }
  if (
    h.includes('instructores requeridos') ||
    h.includes('instructor requerido') ||
    h === 'requeridos' ||
    h === 'vacantes' ||
    h === 'cupos'
  ) {
    return 'instructoresRequeridos';
  }
  if (h.includes('numero de inscritos') || h.includes('numero inscritos') || h === 'inscritos') {
    return 'numeroInscritos';
  }
  if (h.includes('perfiles que cumplen') || h.includes('cumplen perfil') || h === 'cumplen') {
    return 'perfilesCumplenExcel';
  }
  if (h.includes('tipo de necesidad') || h.includes('tipo necesidad') || h === 'tipo') {
    return 'tipoNecesidad';
  }
  return null;
}

export function makeVacancyId(codigo: string, fallbackIndex: number): string {
  const cleanCode = normalizeKey(codigo).replace(/\s+/g, '_');
  if (cleanCode && cleanCode !== 'sin_codigo') {
    return `vac_${cleanCode}`;
  }
  return `vac_row_${Date.now()}_${fallbackIndex}`;
}

export function parseVacanciesFromExcelBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  origen: 'drive' | 'excel' = 'excel'
): { vacancies: VacancyRecord[]; warnings: string[] } {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const warnings: string[] = [];
  const allVacancies: VacancyRecord[] = [];
  const seenCodes = new Set<string>();

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    if (matrix.length === 0) continue;

    // Locate header row (first row containing at least 2 recognized columns)
    let headerRowIdx = -1;
    let colMap = new Map<number, ColumnFieldKey>();

    for (let r = 0; r < Math.min(matrix.length, 20); r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;
      const candidateMap = new Map<number, ColumnFieldKey>();
      row.forEach((cellVal, cIdx) => {
        const mapped = mapHeaderToField(cleanCellString(cellVal));
        if (mapped && !Array.from(candidateMap.values()).includes(mapped)) {
          candidateMap.set(cIdx, mapped);
        }
      });
      if (
        candidateMap.size >= 2 &&
        (Array.from(candidateMap.values()).includes('titulo') ||
          Array.from(candidateMap.values()).includes('programa') ||
          Array.from(candidateMap.values()).includes('codigo'))
      ) {
        headerRowIdx = r;
        colMap = candidateMap;
        break;
      }
    }

    if (headerRowIdx === -1) {
      warnings.push(`Hoja "${sheetName}": no se detectaron encabezados de vacantes compatibles.`);
      continue;
    }

    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;

      const recordFields: Partial<Record<ColumnFieldKey, unknown>> = {};
      for (const [colIdx, field] of colMap.entries()) {
        recordFields[field] = row[colIdx];
      }

      const rawCodigo = cleanCellString(recordFields.codigo);
      const rawTitulo = cleanCellString(recordFields.titulo);
      const rawPrograma = cleanCellString(recordFields.programa);

      // Skip repeated headers or blank lines
      if (
        normalizeKey(rawCodigo) === 'codigo' ||
        normalizeKey(rawTitulo) === 'titulo de la necesidad' ||
        (!rawCodigo && !rawTitulo && !rawPrograma)
      ) {
        continue;
      }

      const codigo =
        rawCodigo || `NEC-${new Date().getFullYear()}-${String(allVacancies.length + 1).padStart(4, '0')}`;
      const titulo = rawTitulo || (rawPrograma ? `Instructor - ${rawPrograma}` : codigo);
      const programa =
        rawPrograma || titulo.replace(/^instructor\s*[-–:]\s*/i, '').trim() || titulo;

      const dedupCode = normalizeKey(codigo);
      if (seenCodes.has(dedupCode)) continue;
      seenCodes.add(dedupCode);

      allVacancies.push({
        id: makeVacancyId(codigo, allVacancies.length + 1),
        codigo,
        titulo,
        programa,
        competencia: cleanCellString(recordFields.competencia) || undefined,
        divulgacion: cleanCellString(recordFields.divulgacion) || undefined,
        educacion: cleanCellString(recordFields.educacion),
        experiencia: cleanCellString(recordFields.experiencia),
        estado: normalizeVacancyStatus(cleanCellString(recordFields.estado) || 'activa'),
        tipoFormacion:
          cleanCellString(recordFields.tipoFormacion) || 'Formación para el trabajo - Presencial',
        modalidadContratacion: cleanCellString(recordFields.modalidadContratacion) || undefined,
        municipioCobertura: cleanCellString(recordFields.municipioCobertura) || undefined,
        departamentoCobertura: cleanCellString(recordFields.departamentoCobertura) || undefined,
        fechaPublicacion: parseExcelDate(recordFields.fechaPublicacion),
        instructoresRequeridos: parseNonNegativeInt(recordFields.instructoresRequeridos, 1),
        numeroInscritos: parseNonNegativeInt(recordFields.numeroInscritos, 0),
        perfilesCumplenExcel: parseNonNegativeInt(recordFields.perfilesCumplenExcel, 0),
        tipoNecesidad: cleanCellString(recordFields.tipoNecesidad) || 'General',
        origen,
        archivoOrigen: fileName,
        fechaCarga: new Date().toISOString(),
      });
    }
  }

  return { vacancies: allVacancies, warnings };
}

function inferAcademicMinLevelFromText(text: string): string {
  const n = normalizeKey(text);
  if (!n) return 'cualquiera';
  if (n.includes('doctorado') || n.includes('phd')) return 'doctorado';
  if (n.includes('maestria') || n.includes('magister') || n.includes('master')) return 'maestria';
  if (n.includes('especializacion') || n.includes('especialista')) return 'especializacion';
  if (
    n.includes('profesional') ||
    n.includes('pregrado') ||
    n.includes('universitario') ||
    n.includes('ingenier') ||
    n.includes('licenc')
  ) {
    return 'pregrado';
  }
  if (n.includes('tecnolog')) return 'tecnologo';
  if (n.includes('tecnic')) return 'tecnico';
  if (n.includes('bachiller')) return 'bachiller';
  return 'cualquiera';
}

function inferExperienceYearsFromText(text: string): number {
  const n = normalizeKey(text);
  if (!n) return 0;
  const yearsMatch = n.match(/(\d+(?:[.,]\d+)?)\s*(?:ano|anos|year|years)/);
  if (yearsMatch) {
    const val = Number(yearsMatch[1].replace(',', '.'));
    return Number.isFinite(val) ? val : 0;
  }
  const monthsMatch = n.match(/(\d+(?:[.,]\d+)?)\s*(?:mes|meses|month|months)/);
  if (monthsMatch) {
    const months = Number(monthsMatch[1].replace(',', '.'));
    return Number.isFinite(months) ? Number((months / 12).toFixed(2)) : 0;
  }
  const bareNum = n.match(/^(\d+(?:[.,]\d+)?)$/);
  if (bareNum) {
    const val = Number(bareNum[1].replace(',', '.'));
    if (Number.isFinite(val)) {
      return val >= 6 ? Number((val / 12).toFixed(2)) : val;
    }
  }
  return 0;
}

export function extractVacancyKeywords(vacancy: VacancyRecord): string[] {
  const raw = `${vacancy.programa} ${vacancy.titulo} ${vacancy.competencia || ''} ${vacancy.educacion}`;
  const tokens = normalizeKey(raw)
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  return Array.from(new Set(tokens));
}

export function vacancyToRequirementsProfile(vacancy: VacancyRecord): RequirementsProfile {
  const keywords = extractVacancyKeywords(vacancy);
  const careerSeeds = [vacancy.programa, vacancy.educacion]
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    activo: true,
    convocatoria: `${vacancy.codigo} — ${vacancy.tipoNecesidad}`,
    nombreCargo: vacancy.titulo,
    nivelAcademicoMinimo: inferAcademicMinLevelFromText(vacancy.educacion),
    carrerasRequeridas:
      careerSeeds.length > 0 ? careerSeeds.join(', ') : keywords.slice(0, 4).join(', '),
    experienciaMinimaAnos: inferExperienceYearsFromText(vacancy.experiencia),
    palabrasClave: keywords.join(', '),
    requiereHojaDeVida: false,
    requiereCertAcademico: true,
    requiereCertLaboral: false,
  };
}

export function evaluateApplicantAgainstVacancy(
  applicant: ApplicantProfile,
  vacancy: VacancyRecord
): ProfileEvaluation {
  const minLevel = inferAcademicMinLevelFromText(vacancy.educacion);
  const minYears = inferExperienceYearsFromText(vacancy.experiencia);
  const keywords = extractVacancyKeywords(vacancy);

  // If the Excel row has explicit Educacion/Experiencia, evaluate with full profile checks.
  // When those columns are blank (like in the initial SENA report), evaluate domain affinity
  // against the programa/titulo keywords + academic support presence.
  const fullTextCorpus = normalizeKey(
    [
      applicant.profesionPrincipal,
      applicant.ultimoCargo,
      applicant.ultimaEmpresa,
      applicant.resumenCv,
      ...applicant.documentos.map(
        (d) =>
          `${d.tituloOCargo} ${d.carreraOProfesion} ${d.institucionOEmpresa} ${(
            d.funcionesOLogros || []
          ).join(' ')} ${d.textoOcrExtraido}`
      ),
    ].join(' ')
  );

  if (minLevel !== 'cualquiera' || minYears > 0 || vacancy.educacion.trim()) {
    return evaluateApplicantAgainstProfile(applicant, {
      activo: true,
      convocatoria: vacancy.codigo,
      nombreCargo: vacancy.titulo,
      nivelAcademicoMinimo: minLevel,
      carrerasRequeridas: vacancy.educacion || vacancy.programa,
      experienciaMinimaAnos: minYears,
      palabrasClave: keywords.join(', '),
      requiereHojaDeVida: false,
      requiereCertAcademico: true,
      requiereCertLaboral: minYears > 0,
    });
  }

  const matched = keywords.filter((kw) => fullTextCorpus.includes(kw));
  const ratio = keywords.length > 0 ? matched.length / keywords.length : 0;
  const hasEdu = applicant.documentosAcademicos > 0;
  const hasExp = applicant.documentosLaborales > 0;

  let score = Math.round(ratio * 70 + (hasEdu ? 15 : 0) + (hasExp ? 15 : 0));
  score = Math.min(100, Math.max(0, score));

  const estado =
    matched.length > 0 && ratio >= 0.45 && hasEdu
      ? 'cumple'
      : matched.length > 0 || (hasEdu && hasExp)
        ? 'parcial'
        : 'no_cumple';

  return {
    estado,
    puntaje: score,
    criterios: [
      {
        criterio: `Afinidad con programa (${vacancy.programa})`,
        cumple: matched.length > 0 && ratio >= 0.45,
        detalle:
          matched.length > 0
            ? `Coincidencias (${matched.length}/${keywords.length}): ${matched.join(', ')}`
            : `Sin coincidencias directas para: ${keywords.slice(0, 5).join(', ')}`,
      },
      {
        criterio: 'Soportes académicos y laborales',
        cumple: hasEdu,
        detalle: `${applicant.documentosAcademicos} acad. · ${applicant.documentosLaborales} lab.`,
      },
    ],
    observacionResumen:
      matched.length > 0
        ? `Afinidad con "${vacancy.programa}": ${matched.join(', ')}.`
        : `Sin coincidencia temática directa con "${vacancy.programa}".`,
  };
}

function triggerXlsxDownload(wb: XLSX.WorkBook, filename: string): void {
  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadVacanciesTemplateXlsx(): void {
  const sampleRows = [
    {
      CÓDIGO: 'NEC-2026-8849',
      'TÍTULO DE LA NECESIDAD': 'Instructor - supervision de procesos mineros',
      'NOMBRE DEL PROGRAMA': 'supervision de procesos mineros',
      Educacion: 'Tecnólogo o Profesional en Ingeniería de Minas o afines',
      Experiencia: '24 meses de experiencia relacionada',
      ESTADO: 'activa',
      'TIPO DE FORMACIÓN': 'Formación para el trabajo - Presencial',
      'FECHA DE PUBLICACIÓN': '2026-11-18T20:54:34Z',
      'INSTRUCTORES REQUERIDOS': 1,
      'NÚMERO DE INSCRITOS': 4,
      'PERFILES QUE CUMPLEN': 0,
      'TIPO DE NECESIDAD': 'General',
    },
    {
      CÓDIGO: 'NEC-2026-8281',
      'TÍTULO DE LA NECESIDAD': 'Instructor - analisis y desarrollo de software.',
      'NOMBRE DEL PROGRAMA': 'analisis y desarrollo de software.',
      Educacion: 'Ingeniero de Sistemas o Tecnólogo en Análisis y Desarrollo de Software',
      Experiencia: '12 meses',
      ESTADO: 'activa',
      'TIPO DE FORMACIÓN': 'Formación para el trabajo - Presencial',
      'FECHA DE PUBLICACIÓN': '2026-11-18T18:54:29Z',
      'INSTRUCTORES REQUERIDOS': 7,
      'NÚMERO DE INSCRITOS': 1,
      'PERFILES QUE CUMPLEN': 0,
      'TIPO DE NECESIDAD': 'General',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Necesidades_Vacantes');
  triggerXlsxDownload(wb, 'Plantilla_Vacantes_Banco_Instructores.xlsx');
}

export function downloadVacanciesExcelExport(
  vacancies: VacancyRecord[],
  applicants: ApplicantProfile[],
  links: VacancyApplicantLink[]
): void {
  const applicantMap = new Map(applicants.map((a) => [a.id, a]));
  const rows = vacancies.map((v) => {
    const linkedIds = links.filter((l) => l.vacancyId === v.id).map((l) => l.applicantId);
    const linkedNames = linkedIds
      .map((id) => applicantMap.get(id))
      .filter((a): a is ApplicantProfile => Boolean(a))
      .map((a) => `${a.nombreCompleto} (${a.identificacion})`);

    const compatibleCount = applicants.filter(
      (a) => evaluateApplicantAgainstVacancy(a, v).estado === 'cumple'
    ).length;

    return {
      CÓDIGO: v.codigo,
      'TÍTULO DE LA NECESIDAD': v.titulo,
      'NOMBRE DEL PROGRAMA': v.programa,
      COMPETENCIA: v.competencia || '',
      DIVULGACIÓN: v.divulgacion || '',
      Educacion: v.educacion,
      Experiencia: v.experiencia,
      ESTADO: v.estado,
      'TIPO DE FORMACIÓN': v.tipoFormacion,
      'MODALIDAD DE CONTRATACIÓN': formatModalidadContratacion(v.modalidadContratacion),
      'MUNICIPIO DE COBERTURA': v.municipioCobertura || '',
      'DEPARTAMENTO DE COBERTURA': v.departamentoCobertura || '',
      'FECHA DE PUBLICACIÓN': v.fechaPublicacion,
      'INSTRUCTORES REQUERIDOS': v.instructoresRequeridos,
      'NÚMERO DE INSCRITOS': v.numeroInscritos,
      'PERFILES QUE CUMPLEN': compatibleCount,
      'TIPO DE NECESIDAD': v.tipoNecesidad,
      'ASPIRANTES VINCULADOS': linkedNames.length,
      'NOMBRES VINCULADOS': linkedNames.join(' | '),
    };
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length > 0 ? rows : [{ Mensaje: 'Sin vacantes registradas' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, 'Vacantes_Banco');
  triggerXlsxDownload(wb, 'Vacantes_Banco_Instructores.xlsx');
}
