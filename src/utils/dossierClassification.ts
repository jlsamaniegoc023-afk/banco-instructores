import type { DocumentRecord } from '../types/documents.ts';

export type DossierMainTab = 'educacion' | 'capacitaciones' | 'laboral' | 'otros';

export type EducationLevelKey =
  | 'bachillerato'
  | 'tecnico'
  | 'tecnologo'
  | 'profesional'
  | 'especializacion'
  | 'maestria';

export interface EducationLevelMeta {
  key: EducationLevelKey;
  label: string;
  order: number;
}

export const EDUCATION_LEVELS: EducationLevelMeta[] = [
  { key: 'bachillerato', label: 'Bachillerato', order: 1 },
  { key: 'tecnico', label: 'Técnico', order: 2 },
  { key: 'tecnologo', label: 'Tecnólogo', order: 3 },
  { key: 'profesional', label: 'Profesional', order: 4 },
  { key: 'especializacion', label: 'Especialización', order: 5 },
  { key: 'maestria', label: 'Maestría', order: 6 },
];

export const EDUCATION_LEVEL_LABEL: Record<EducationLevelKey, string> = {
  bachillerato: 'Bachillerato',
  tecnico: 'Técnico',
  tecnologo: 'Tecnólogo',
  profesional: 'Profesional',
  especializacion: 'Especialización',
  maestria: 'Maestría',
};

export const EDUCATION_LEVEL_ORDER: Record<EducationLevelKey, number> = {
  bachillerato: 1,
  tecnico: 2,
  tecnologo: 3,
  profesional: 4,
  especializacion: 5,
  maestria: 6,
};

function norm(value?: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TRAINING_KEYWORDS = [
  'curso',
  'diplomado',
  'taller',
  'seminario',
  'congreso',
  'capacitacion',
  'simposio',
  'webinar',
  'entrenamiento',
  'formacion continua',
  'formacion complementaria',
  'actualizacion',
  'mooc',
  'jornada academica',
  'foro',
];

const FORMAL_LEVEL_KEYWORDS = [
  'bachiller',
  'bachillerato',
  'secundaria',
  'tecnico',
  'tecnica',
  'tecnologo',
  'tecnologia',
  'pregrado',
  'profesional',
  'universitario',
  'licenciatura',
  'especializacion',
  'especialista',
  'posgrado',
  'postgrado',
  'maestria',
  'magister',
  'master',
  'doctorado',
  'phd',
];

const FORMAL_DEGREE_EXACT_RX =
  /\b(doctorado|phd|maestria|magister|master|especializacion|especialista|posgrado|postgrado|bachiller|bachillerato|tecnolog[oa]|tecnologia\s+en|tecnic[oa]\s+(?:laboral|profesional|en|industrial|administrativ|contable|agropecuari|sistem|mecanic|electric|enfermeri|salud|sena)|certificado\s+de\s+aptitud\s+profesional|pregrado|ingenier[oa]|psicolog[oa]|licenciad[oa]|abogad[oa]|contador[a]?|administrador[a]?|medic[oa]|enfermer[oa]|arquitect[oa])\b/;

export function isTrainingDocument(doc: DocumentRecord): boolean {
  if (doc.categoria !== 'academico') return false;

  const nivelNorm = norm(doc.nivelAcademico);
  const tituloNorm = norm(doc.tituloOCargo);
  const carreraNorm = norm(doc.carreraOProfesion);
  const archivoNorm = norm(doc.archivoOrigen);
  const ocrNorm = norm(doc.textoOcrExtraido);

  // Explicit short-course / diplomado / workshop title takes precedence
  const titleAndFile = `${tituloNorm} ${archivoNorm}`;
  if (
    /\b(diplomado|seminario|taller|congreso|simposio|webinar|mooc|formacion complementaria)\b/.test(
      titleAndFile
    ) ||
    /^(?:curso|capacitacion)\b/.test(tituloNorm)
  ) {
    return true;
  }

  // Formal degree title/career/filename/text ALWAYS goes to Educación (even if nivelAcademico was "Curso")
  const titleCareerFile = `${tituloNorm} ${carreraNorm} ${archivoNorm}`;
  if (FORMAL_DEGREE_EXACT_RX.test(titleCareerFile) || FORMAL_DEGREE_EXACT_RX.test(nivelNorm)) {
    return false;
  }

  // If OCR text clearly states a formal degree (e.g. Tecnólogo) and not complementaria, keep in Educación
  if (
    !ocrNorm.includes('formacion complementaria') &&
    /\b(tecnolog[oa]|tecnologia\s+en|tecnic[oa]\s+(?:laboral|profesional)|bachiller|especializacion|maestria|magister|doctorado)\b/.test(
      ocrNorm
    )
  ) {
    return false;
  }

  // Explicit training level from OCR
  if (TRAINING_KEYWORDS.some((kw) => nivelNorm.includes(kw))) {
    return true;
  }

  // Formal degree explicitly indicated in nivelAcademico
  if (FORMAL_LEVEL_KEYWORDS.some((kw) => nivelNorm.includes(kw))) {
    return false;
  }

  // Fallback check on title/filename when nivelAcademico is generic
  const combined = `${tituloNorm} ${archivoNorm}`;
  if (TRAINING_KEYWORDS.some((kw) => combined.includes(kw))) {
    return true;
  }

  return false;
}

export function classifyEducationLevel(doc: DocumentRecord): EducationLevelKey {
  const nivelNorm = norm(doc.nivelAcademico);
  const tituloNorm = norm(doc.tituloOCargo);
  const carreraNorm = norm(doc.carreraOProfesion);
  const instNorm = norm(doc.institucionOEmpresa);
  const archivoNorm = norm(doc.archivoOrigen);
  const combined = `${nivelNorm} ${tituloNorm} ${carreraNorm} ${archivoNorm}`;

  // 1. Maestría / Doctorado
  if (
    nivelNorm.includes('maestria') ||
    nivelNorm.includes('magister') ||
    nivelNorm.includes('master') ||
    nivelNorm.includes('doctorado') ||
    nivelNorm.includes('phd') ||
    tituloNorm.includes('maestria') ||
    tituloNorm.includes('magister') ||
    tituloNorm.includes('master') ||
    tituloNorm.includes('doctorado')
  ) {
    return 'maestria';
  }

  // 2. Especialización / Posgrado
  if (
    nivelNorm.includes('especializacion') ||
    nivelNorm.includes('especialista') ||
    nivelNorm.includes('posgrado') ||
    nivelNorm.includes('postgrado') ||
    tituloNorm.includes('especialista') ||
    tituloNorm.includes('especializacion')
  ) {
    return 'especializacion';
  }

  // 3. Bachillerato (check BEFORE tecnico so "Bachiller Técnico" stays in Bachillerato)
  if (
    nivelNorm.includes('bachiller') ||
    nivelNorm.includes('secundaria') ||
    nivelNorm.includes('media') ||
    tituloNorm.startsWith('bachiller') ||
    tituloNorm.includes('bachillerato') ||
    archivoNorm.includes('bachiller')
  ) {
    return 'bachillerato';
  }

  // 4. Tecnólogo
  if (
    /\btecnolog[oa]\b|\btecnologia\s+en\b/.test(nivelNorm) ||
    /\btecnolog[oa]\b|\btecnologia\s+en\b/.test(tituloNorm) ||
    /\btecnolog[oa]\b|\btecnologia\s+en\b/.test(carreraNorm) ||
    /\btecnolog[oa]\b|\btecnologia\s+en\b/.test(archivoNorm)
  ) {
    return 'tecnologo';
  }

  // 5. Técnico
  if (
    nivelNorm.includes('tecnico') ||
    nivelNorm.includes('tecnica') ||
    tituloNorm.includes('tecnico') ||
    tituloNorm.includes('tecnica') ||
    archivoNorm.includes('tecnico')
  ) {
    return 'tecnico';
  }

  // 6. Profesional / Pregrado
  if (
    nivelNorm.includes('pregrado') ||
    nivelNorm.includes('profesional') ||
    nivelNorm.includes('universitar') ||
    nivelNorm.includes('licenc') ||
    combined.includes('psicolog') ||
    combined.includes('ingenier') ||
    combined.includes('abogad') ||
    combined.includes('contad') ||
    combined.includes('administrad') ||
    combined.includes('medic') ||
    combined.includes('enfermer') ||
    combined.includes('arquitect') ||
    instNorm.includes('universidad')
  ) {
    return 'profesional';
  }

  if (instNorm.includes('colegio') || instNorm.includes('escuela normal')) {
    return 'bachillerato';
  }

  return 'profesional';
}

export function getDossierMainTab(doc: DocumentRecord): DossierMainTab {
  if (doc.categoria === 'laboral') return 'laboral';
  if (doc.categoria === 'otro' || doc.categoria === 'hoja_de_vida') return 'otros';
  if (isTrainingDocument(doc)) return 'capacitaciones';
  return 'educacion';
}

export interface CategorizedApplicantDocs {
  educacion: Array<{ doc: DocumentRecord; level: EducationLevelKey }>;
  capacitaciones: DocumentRecord[];
  laboral: DocumentRecord[];
  otros: DocumentRecord[];
}

function scoreDocRichness(doc: DocumentRecord): number {
  let score = 0;
  if (doc.aspiranteIdentificacion && !norm(doc.aspiranteIdentificacion).includes('no espec')) {
    score += 10;
  }
  if (doc.aspiranteNombre && !norm(doc.aspiranteNombre).includes('no espec')) {
    score += 10;
  }
  if (doc.fechaEmision && !norm(doc.fechaEmision).includes('no espec')) score += 5;
  if (doc.fechaInicio) score += 4;
  if (doc.fechaFin) score += 4;
  if (doc.duracionTexto) score += 3;
  if (doc.folioORegistro) score += 2;
  score += Math.min(20, Math.floor((doc.textoOcrExtraido || '').length / 20));
  score += (doc.indiceConfianza || 0) / 100;
  return score;
}

function pickBestDocument(a: DocumentRecord, b: DocumentRecord): DocumentRecord {
  const diff = scoreDocRichness(b) - scoreDocRichness(a);
  if (Math.abs(diff) > 0.05) return diff > 0 ? b : a;
  return b.fechaProcesamiento.localeCompare(a.fechaProcesamiento) > 0 ? b : a;
}

function normDateField(raw?: string): string {
  const n = norm(raw);
  if (!n || n.includes('no espec') || n.includes('no aplica')) return '';
  return n;
}

export function categorizeApplicantDocuments(docs: DocumentRecord[]): CategorizedApplicantDocs {
  // 1. Exact file deduplication (same hash or same filename + byte size)
  const uniqueByFile = new Map<string, DocumentRecord>();
  for (const doc of docs) {
    const fileKey = doc.contentHash
      ? `hash:${doc.contentHash}`
      : doc.tamanoBytes > 0
        ? `file:${norm(doc.archivoOrigen)}|${doc.tamanoBytes}`
        : `id:${doc.id}`;
    const existing = uniqueByFile.get(fileKey);
    uniqueByFile.set(fileKey, existing ? pickBestDocument(existing, doc) : doc);
  }

  const educacionMap = new Map<string, { doc: DocumentRecord; level: EducationLevelKey }>();
  const capacitacionesMap = new Map<string, DocumentRecord>();
  const laboralMap = new Map<string, DocumentRecord>();
  const otros: DocumentRecord[] = [];

  for (const doc of uniqueByFile.values()) {
    const tab = getDossierMainTab(doc);

    if (tab === 'educacion') {
      const level = classifyEducationLevel(doc);
      const tNorm = norm(doc.tituloOCargo);
      const iNorm = norm(doc.institucionOEmpresa);
      const fNorm = normDateField(doc.fechaEmision);
      const hasSemanticIdentity =
        tNorm.length >= 4 &&
        iNorm.length >= 4 &&
        !iNorm.includes('no espec') &&
        !tNorm.includes('documento ilegible');

      const dedupKey = hasSemanticIdentity
        ? `edu:${level}|${tNorm}|${iNorm}|${fNorm}`
        : `edu_id:${doc.id}`;
      const existing = educacionMap.get(dedupKey);
      if (existing) {
        educacionMap.set(dedupKey, {
          doc: pickBestDocument(existing.doc, doc),
          level,
        });
      } else {
        educacionMap.set(dedupKey, { doc, level });
      }
    } else if (tab === 'capacitaciones') {
      const rawTitle = norm(doc.tituloOCargo);
      const cleanFile = norm(doc.archivoOrigen.replace(/\.[^.]+$/, '').replace(/^\d+\.\s*/, ''));
      const titleKey = !rawTitle || rawTitle === 'curso' ? cleanFile : rawTitle;
      const iNorm = norm(doc.institucionOEmpresa);
      const fNorm = normDateField(doc.fechaEmision);
      const dNorm = normDateField(doc.duracionTexto);

      const hasSemanticIdentity =
        titleKey.length >= 4 && iNorm.length >= 3 && !iNorm.includes('no espec');
      const dedupKey = hasSemanticIdentity
        ? `cap:${titleKey}|${iNorm}|${fNorm}|${dNorm}`
        : `cap_id:${doc.id}`;
      const existing = capacitacionesMap.get(dedupKey);
      capacitacionesMap.set(dedupKey, existing ? pickBestDocument(existing, doc) : doc);
    } else if (tab === 'laboral') {
      const roleNorm = norm(doc.tituloOCargo);
      const empNorm = norm(doc.institucionOEmpresa);
      const iniNorm = normDateField(doc.fechaInicio);
      const finNorm = normDateField(doc.fechaFin);
      const emiNorm = normDateField(doc.fechaEmision);
      const durNorm = normDateField(doc.duracionTexto);

      const hasPeriod = Boolean(iniNorm || finNorm);
      const hasSemanticIdentity =
        roleNorm.length >= 3 &&
        empNorm.length >= 3 &&
        !empNorm.includes('no espec') &&
        (hasPeriod || Boolean(emiNorm || durNorm));

      const dedupKey = hasSemanticIdentity
        ? hasPeriod
          ? `lab:${roleNorm}|${empNorm}|${iniNorm}|${finNorm}`
          : `lab:${roleNorm}|${empNorm}|${emiNorm}|${durNorm}`
        : `lab_id:${doc.id}`;
      const existing = laboralMap.get(dedupKey);
      laboralMap.set(dedupKey, existing ? pickBestDocument(existing, doc) : doc);
    } else {
      otros.push(doc);
    }
  }

  const educacion = Array.from(educacionMap.values());
  const capacitaciones = Array.from(capacitacionesMap.values());
  const laboral = Array.from(laboralMap.values());

  // Sort formal education by academic level ascending (Bachillerato -> Maestría), then newest date
  educacion.sort((a, b) => {
    const lvlDiff = EDUCATION_LEVEL_ORDER[a.level] - EDUCATION_LEVEL_ORDER[b.level];
    if (lvlDiff !== 0) return lvlDiff;
    const dA = a.doc.fechaEmision || a.doc.fechaFin || '';
    const dB = b.doc.fechaEmision || b.doc.fechaFin || '';
    return dB.localeCompare(dA);
  });

  const byDateDesc = (a: DocumentRecord, b: DocumentRecord) => {
    const dA = a.fechaFin || a.fechaEmision || a.fechaInicio || '';
    const dB = b.fechaFin || b.fechaEmision || b.fechaInicio || '';
    return dB.localeCompare(dA);
  };

  capacitaciones.sort(byDateDesc);
  laboral.sort(byDateDesc);
  // Put hoja_de_vida first inside otros
  otros.sort((a, b) => {
    if (a.categoria === 'hoja_de_vida' && b.categoria !== 'hoja_de_vida') return -1;
    if (b.categoria === 'hoja_de_vida' && a.categoria !== 'hoja_de_vida') return 1;
    return byDateDesc(a, b);
  });

  return { educacion, capacitaciones, laboral, otros };
}

export type LaborExperienceType = 'docente' | 'instruccion_sena' | 'tecnica';

export interface DurationYMD {
  years: number;
  months: number;
  days: number;
  totalDays: number;
  formatted: string;
}

const COMPETENCY_KEYWORDS = [
  'norma de competencia',
  'normas de competencia',
  'competencia laboral',
  'competencias laborales',
  'evaluacion y certificacion de competencias',
  'certificado de competencia',
  'certificacion de competencia',
  'norma sectorial',
  'mesa sectorial',
  'nscl',
];

export function isCompetencyStandardDocument(doc: DocumentRecord): boolean {
  const combined = norm(
    `${doc.nivelAcademico || ''} ${doc.tituloOCargo} ${doc.carreraOProfesion} ${doc.archivoOrigen} ${doc.textoOcrExtraido}`
  );
  if (COMPETENCY_KEYWORDS.some((kw) => combined.includes(kw))) {
    // Make sure a general CV or labor cert mentioning "competencias" casually is not misclassified
    if (doc.categoria === 'hoja_de_vida') return false;
    if (
      doc.categoria === 'laboral' &&
      !combined.includes('norma') &&
      !combined.includes('evaluacion y certificacion')
    ) {
      return false;
    }
    return true;
  }
  return false;
}

const SENA_ENTITY_KEYWORDS = [
  'sena',
  'servicio nacional de aprendizaje',
  'centro nacional de',
  'centro de gestion',
  'centro de servicios',
  'centro agropecuario',
  'centro industrial',
  'centro de comercio',
  'centro de diseno',
  'centro metalmecanico',
  'centro de electricidad',
  'centro de tecnologia',
];

const TEACHING_KEYWORDS = [
  'instructor',
  'instructora',
  'docente',
  'profesor',
  'profesora',
  'catedratico',
  'catedra',
  'maestro',
  'maestra',
  'tutor',
  'tutora',
  'formador',
  'formadora',
  'capacitador',
  'capacitadora',
  'facilitador',
  'impartir formacion',
  'orientar formacion',
  'formacion titulada',
  'formacion complementaria',
  'dictar clases',
  'ensenanza',
  'pedagogic',
];

export function classifyLaborExperience(doc: DocumentRecord): LaborExperienceType {
  const entityNorm = norm(doc.institucionOEmpresa);
  const roleAndBodyNorm = norm(
    `${doc.tituloOCargo} ${doc.carreraOProfesion} ${(doc.funcionesOLogros || []).join(' ')} ${doc.textoOcrExtraido}`
  );
  const fullNorm = `${entityNorm} ${roleAndBodyNorm}`;

  const mentionsSena =
    /\bsena\b/.test(fullNorm) || SENA_ENTITY_KEYWORDS.some((kw) => fullNorm.includes(kw));
  const mentionsTeaching = TEACHING_KEYWORDS.some((kw) => roleAndBodyNorm.includes(kw));

  if (mentionsSena && (mentionsTeaching || /\binstructor\b/.test(fullNorm))) {
    return 'instruccion_sena';
  }
  if (mentionsTeaching) {
    return 'docente';
  }
  return 'tecnica';
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

export function parseFlexibleDateUTC(raw?: string): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower.includes('no espec') || lower.includes('no aplica') || lower === '?') {
    return null;
  }
  if (lower.includes('actual') || lower.includes('vigente') || lower.includes('presente')) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]) - 1;
    const d = Number(isoMatch[3] || 1);
    return new Date(Date.UTC(y, m, d));
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]) - 1;
    const y = Number(dmyMatch[3]);
    return new Date(Date.UTC(y, m, d));
  }

  // Spanish "20 de febrero de 2009"
  const esMatch = norm(trimmed).match(/(\d{1,2})\s+de\s+([a-z]+)\s+(?:de|del)\s+(\d{4})/);
  if (esMatch && SPANISH_MONTHS[esMatch[2]]) {
    const d = Number(esMatch[1]);
    const m = SPANISH_MONTHS[esMatch[2]] - 1;
    const y = Number(esMatch[3]);
    return new Date(Date.UTC(y, m, d));
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const dt = new Date(parsed);
    return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  }
  return null;
}

export function formatDisplayDate(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower.includes('no espec') || lower.includes('no aplica')) return '';
  if (lower.includes('actual') || lower.includes('vigente') || lower.includes('presente')) {
    return 'Actualidad';
  }
  const dt = parseFlexibleDateUTC(trimmed);
  if (!dt) return trimmed;
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = dt.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDurationYMD(d: { years: number; months: number; days: number }): string {
  if (d.years === 0 && d.months === 0 && d.days === 0) {
    return '0 años, 0 meses, 0 días';
  }
  return `${d.years} año${d.years === 1 ? '' : 's'}, ${d.months} mes${d.months === 1 ? '' : 'es'}, ${d.days} día${d.days === 1 ? '' : 's'}`;
}

export function computeDurationYMD(doc: DocumentRecord): DurationYMD {
  const start = parseFlexibleDateUTC(doc.fechaInicio);
  const end = parseFlexibleDateUTC(doc.fechaFin);

  if (start && end && end.getTime() >= start.getTime()) {
    // Inclusive end (+1 day) so 01/01/2021 to 31/12/2021 equals 1 año, 0 meses, 0 días
    const endPlus = new Date(end.getTime() + 24 * 60 * 60 * 1000);
    let years = endPlus.getUTCFullYear() - start.getUTCFullYear();
    let months = endPlus.getUTCMonth() - start.getUTCMonth();
    let days = endPlus.getUTCDate() - start.getUTCDate();

    if (days < 0) {
      const prevMonthDays = new Date(
        Date.UTC(endPlus.getUTCFullYear(), endPlus.getUTCMonth(), 0)
      ).getUTCDate();
      days += prevMonthDays;
      months -= 1;
    }
    if (months < 0) {
      months += 12;
      years -= 1;
    }

    const totalDays = years * 360 + months * 30 + days;
    return {
      years,
      months,
      days,
      totalDays,
      formatted: formatDurationYMD({ years, months, days }),
    };
  }

  // Fallback to parsing explicit duration string
  if (doc.duracionTexto) {
    const dNorm = norm(doc.duracionTexto);
    let years = 0;
    let months = 0;
    let days = 0;

    const yMatch = dNorm.match(/(\d+(?:\.\d+)?)\s*(?:ano|anos|year|years)/);
    if (yMatch) {
      const val = Number(yMatch[1]);
      years = Math.floor(val);
      months += Math.round((val - years) * 12);
    }
    const mMatch = dNorm.match(/(\d+(?:\.\d+)?)\s*(?:mes|meses|month|months)/);
    if (mMatch) {
      months += Math.floor(Number(mMatch[1]));
    }
    const dMatch = dNorm.match(/(\d+)\s*(?:dia|dias|day|days)/);
    if (dMatch) {
      days += Number(dMatch[1]);
    }
    const wMatch = dNorm.match(/(\d+)\s*(?:semana|semanas)/);
    if (wMatch) {
      days += Number(wMatch[1]) * 7;
    }

    if (days >= 30) {
      months += Math.floor(days / 30);
      days = days % 30;
    }
    if (months >= 12) {
      years += Math.floor(months / 12);
      months = months % 12;
    }

    if (years > 0 || months > 0 || days > 0) {
      return {
        years,
        months,
        days,
        totalDays: years * 360 + months * 30 + days,
        formatted: formatDurationYMD({ years, months, days }),
      };
    }
  }

  return { years: 0, months: 0, days: 0, totalDays: 0, formatted: 'Por definir' };
}

export function sumDurationsYMD(items: DurationYMD[]): DurationYMD {
  let totalDays = 0;
  for (const it of items) {
    totalDays += it.totalDays;
  }
  const years = Math.floor(totalDays / 360);
  const remAfterYears = totalDays % 360;
  const months = Math.floor(remAfterYears / 30);
  const days = remAfterYears % 30;
  return {
    years,
    months,
    days,
    totalDays,
    formatted: formatDurationYMD({ years, months, days }),
  };
}

export function extractCourseHoursNumber(doc: DocumentRecord): number | null {
  const sources = [doc.duracionTexto || '', doc.textoOcrExtraido || ''];
  for (const src of sources) {
    const match = src.match(/(\d+(?:[.,]\d+)?)\s*(?:horas|hora|hrs|hr)\b/i);
    if (match) {
      const val = Number(match[1].replace(',', '.'));
      if (!Number.isNaN(val) && val > 0) return val;
    }
  }
  return null;
}

export function isAvaCourseDocument(doc: DocumentRecord): boolean {
  const combined = norm(
    `${doc.tituloOCargo} ${doc.carreraOProfesion} ${doc.institucionOEmpresa} ${doc.textoOcrExtraido} ${doc.archivoOrigen}`
  );
  return (
    /\bava\b/.test(combined) ||
    combined.includes('ambiente virtual de aprendizaje') ||
    combined.includes('ambientes virtuales') ||
    combined.includes('tutor virtual') ||
    combined.includes('formacion virtual')
  );
}

export function getCourseTypeLabel(doc: DocumentRecord): string {
  const combined = norm(`${doc.nivelAcademico || ''} ${doc.tituloOCargo} ${doc.archivoOrigen}`);
  if (isAvaCourseDocument(doc)) return 'Curso AVA / Virtual';
  if (combined.includes('diplomado')) return 'Diplomado';
  if (combined.includes('seminario')) return 'Seminario';
  if (combined.includes('taller')) return 'Taller';
  if (combined.includes('congreso') || combined.includes('simposio')) return 'Congreso / Simposio';
  return doc.nivelAcademico && norm(doc.nivelAcademico) !== 'no aplica'
    ? doc.nivelAcademico
    : 'Curso';
}
