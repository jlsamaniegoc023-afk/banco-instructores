import type {
  ApplicantProfile,
  AuthenticityVerdict,
  DocumentCategory,
  DocumentRecord,
  ProfileEvaluation,
  RequirementCriterionCheck,
  RequirementsProfile,
} from '../types/documents.ts';
import {
  categorizeApplicantDocuments,
  EDUCATION_LEVEL_LABEL,
  isTrainingDocument,
} from './dossierClassification.ts';

export const DEFAULT_REQUIREMENTS_PROFILE: RequirementsProfile = {
  activo: false,
  convocatoria: '',
  nombreCargo: '',
  nivelAcademicoMinimo: 'cualquiera',
  carrerasRequeridas: '',
  experienciaMinimaAnos: 0,
  palabrasClave: '',
  requiereHojaDeVida: false,
  requiereCertAcademico: true,
  requiereCertLaboral: true,
};

export function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractCoreId(identificacion: string): string {
  const lower = identificacion.toLowerCase();
  if (lower.includes('no especificado') || lower.includes('no aplica')) {
    return '';
  }
  const digitsOnly = identificacion.replace(/\D/g, '');
  if (digitsOnly.length >= 6) {
    return digitsOnly;
  }
  const alphaNum = identificacion.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().trim();
  return alphaNum.length >= 5 ? alphaNum : '';
}

const NAME_LEADING_NOISE_RX =
  /^(?:que|el|la|los|las|al|del|de|a|us|sr|sra|senor|senora|don|dona|aprendiz|estudiante|egresado|egresada|graduado|graduada|titulado|titulada|participante|asistente|aspirante|candidato|candidata|trabajador|trabajadora|contratista|ciudadano|ciudadana|portador|portadora|profesional|tecnologo|tecnologa|tecnico|tecnica|doctor|doctora|dr|dra|ingeniero|ingeniera|ing|psicologo|psicologa|licenciado|licenciada|abogado|abogada|contador|contadora|administrador|administradora)\b\s*/i;

const NAME_TRAILING_NOISE_RX =
  /\s*\b(?:que|en|formacion|identificado|identificada|portador|portadora|aprendiz|estudiante|mayor|edad|colombian[oa]|cc|ti|ce|nuip|nit)\b$/i;

export function sanitizeApplicantName(raw?: string): string {
  if (!raw) return 'No especificado';
  let cleaned = raw
    .replace(/\ben\s+formaci[oó]n\b/gi, ' ')
    .replace(/\bse[nñ]or\s*\(\s*a\s*\)/gi, ' ')
    .replace(/\bel\s*\(\s*la\s*\)/gi, ' ')
    .replace(/\bel\s*\/\s*la\b/gi, ' ')
    .replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Iteratively strip leading/trailing noise words (match ASCII-normalized copy too)
  let prev = '';
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    const normHead = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const leadMatch = normHead.match(NAME_LEADING_NOISE_RX);
    if (leadMatch) {
      cleaned = cleaned.slice(leadMatch[0].length).trim();
    }
    const normTail = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const tailMatch = normTail.match(NAME_TRAILING_NOISE_RX);
    if (tailMatch && tailMatch.index !== undefined) {
      cleaned = cleaned.slice(0, tailMatch.index).trim();
    }
  }

  const n = normalizeKey(cleaned);
  if (
    !n ||
    n === 'no especificado' ||
    n === 'desconocido' ||
    n === 'aspirante sin nombre' ||
    /\b(certifica|colombia|republica|ministerio|servicio nacional|universidad|formacion)\b/.test(n)
  ) {
    return 'No especificado';
  }
  const words = cleaned.split(' ').filter((w) => w.length >= 2);
  if (words.length < 2) {
    return 'No especificado';
  }
  return cleaned;
}

export function extractZipApplicantHints(zipSource?: string): { nombre?: string; id?: string } {
  if (!zipSource || normalizeKey(zipSource) === 'carga directa') return {};
  const base = zipSource.replace(/\.zip$/i, '');
  const idMatch =
    base.match(/(?:CC|TI|CE|ID|DNI)[-_.\s]*([\d]{6,12})/i) || base.match(/\b(\d{7,12})\b/);
  const id = idMatch ? idMatch[1] : undefined;
  const prefixMatch = base.match(
    /^([A-Za-zÁÉÍÓÚÑáéíóúñ]+(?:[-_\s]+[A-Za-zÁÉÍÓÚÑáéíóúñ]+){1,4})(?:[-_](?:CC|TI|CE|ID|\d))/i
  );
  const nombre = prefixMatch
    ? sanitizeApplicantName(prefixMatch[1].replace(/[-_]+/g, ' '))
    : undefined;
  return {
    nombre: nombre && normalizeKey(nombre) !== 'no especificado' ? nombre : undefined,
    id,
  };
}

function getNameTokens(name?: string): string[] {
  const sanitized = sanitizeApplicantName(name);
  if (normalizeKey(sanitized) === 'no especificado') return [];
  return normalizeKey(sanitized)
    .split(' ')
    .filter((w) => w.length >= 2);
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

export function areSamePersonNames(nameA?: string, nameB?: string): boolean {
  const tokensA = getNameTokens(nameA);
  const tokensB = getNameTokens(nameB);
  if (tokensA.length < 2 || tokensB.length < 2) return false;

  // Exact sorted-token match (catches "ANA FELISIA OLAYA MONTERO" == "OLAYA MONTERO ANA FELISIA")
  const sortedA = [...tokensA].sort().join(' ');
  const sortedB = [...tokensB].sort().join(' ');
  if (sortedA === sortedB) return true;

  // Shorter subset match (e.g. "ANA OLAYA" vs "ANA FELISIA OLAYA MONTERO" or "CLAUDIA BARON" vs "CLAUDIA PATRICIA BARON PUENTES")
  const [shorter, longer] =
    tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];

  let exactMatches = 0;
  let fuzzyMatches = 0;
  const usedLonger = new Set<number>();

  for (const sTok of shorter) {
    const exactIdx = longer.findIndex((lTok, idx) => !usedLonger.has(idx) && lTok === sTok);
    if (exactIdx !== -1) {
      usedLonger.add(exactIdx);
      exactMatches += 1;
    } else {
      const fuzzyIdx = longer.findIndex(
        (lTok, idx) => !usedLonger.has(idx) && sTok.length >= 4 && editDistanceAtMostOne(sTok, lTok)
      );
      if (fuzzyIdx !== -1) {
        usedLonger.add(fuzzyIdx);
        fuzzyMatches += 1;
      }
    }
  }

  // All tokens of shorter name matched (max 1 minor OCR typo if >=3 tokens match)
  if (exactMatches === shorter.length && shorter.length >= 2) return true;
  if (exactMatches + fuzzyMatches === shorter.length && exactMatches >= 2 && fuzzyMatches <= 1) {
    return true;
  }
  return false;
}

export function computeApplicantKey(nombre: string, identificacion: string): string {
  const coreId = extractCoreId(identificacion);
  if (coreId) {
    return `id_${coreId}`;
  }
  const cleanName = normalizeKey(sanitizeApplicantName(nombre));
  if (cleanName && cleanName !== 'no especificado' && cleanName !== 'desconocido') {
    return `name_${cleanName.replace(/\s+/g, '_')}`;
  }
  return `doc_${Date.now()}`;
}

function scoreRecordQuality(doc: DocumentRecord): number {
  let score = 0;
  if (extractCoreId(doc.aspiranteIdentificacion)) score += 10;
  const nName = normalizeKey(doc.aspiranteNombre || '');
  if (nName && nName !== 'no especificado') score += 10;
  if (doc.fechaEmision && !normalizeKey(doc.fechaEmision).includes('no espec')) score += 5;
  if (doc.fechaInicio) score += 4;
  if (doc.fechaFin) score += 4;
  if (doc.duracionTexto) score += 3;
  score += Math.min(20, Math.floor((doc.textoOcrExtraido || '').length / 20));
  score += (doc.indiceConfianza || 0) / 100;
  return score;
}

export function findDuplicateDocumentIndex(
  existingDocs: DocumentRecord[],
  candidate: DocumentRecord
): number {
  const candidateKey =
    candidate.applicantId ||
    computeApplicantKey(candidate.aspiranteNombre, candidate.aspiranteIdentificacion);
  const candidateName = normalizeKey(candidate.archivoOrigen);
  const candidateZip = normalizeKey(candidate.archivoContenedorZip || '');
  const candidatePath = normalizeKey(candidate.rutaInterna || candidate.archivoOrigen);

  return existingDocs.findIndex((existing) => {
    if (existing.contentHash && candidate.contentHash && existing.contentHash === candidate.contentHash) {
      return true;
    }
    const existingKey =
      existing.applicantId ||
      computeApplicantKey(existing.aspiranteNombre, existing.aspiranteIdentificacion);

    if (
      existingKey === candidateKey &&
      candidate.tamanoBytes > 0 &&
      existing.tamanoBytes === candidate.tamanoBytes &&
      normalizeKey(existing.archivoOrigen) === candidateName
    ) {
      return true;
    }

    if (
      candidateZip &&
      candidateZip !== 'carga directa' &&
      normalizeKey(existing.archivoContenedorZip || '') === candidateZip &&
      normalizeKey(existing.rutaInterna || existing.archivoOrigen) === candidatePath &&
      candidate.tamanoBytes > 0 &&
      existing.tamanoBytes === candidate.tamanoBytes
    ) {
      return true;
    }

    return false;
  });
}

export function deduplicateDocuments(documents: DocumentRecord[]): DocumentRecord[] {
  const result: DocumentRecord[] = [];
  for (const doc of documents) {
    const idx = findDuplicateDocumentIndex(result, doc);
    if (idx === -1) {
      result.push(doc);
    } else {
      const current = result[idx];
      const keepNew =
        scoreRecordQuality(doc) > scoreRecordQuality(current) ||
        (scoreRecordQuality(doc) === scoreRecordQuality(current) &&
          doc.fechaProcesamiento.localeCompare(current.fechaProcesamiento) > 0);
      if (keepNew) {
        result[idx] = { ...doc, id: current.id };
      }
    }
  }
  return result;
}

const ACADEMIC_RANK: Record<string, number> = {
  doctorado: 7,
  phd: 7,
  maestria: 6,
  master: 6,
  magister: 6,
  posgrado: 5,
  especializacion: 5,
  pregrado: 4,
  profesional: 4,
  licenciatura: 4,
  ingenieria: 4,
  universitario: 4,
  psicologia: 4,
  tecnologo: 3,
  tecnico: 2,
  bachiller: 1,
};

const REQUIRED_LEVEL_RANK: Record<string, number> = {
  cualquiera: 0,
  bachiller: 1,
  tecnico: 2,
  tecnologo: 3,
  pregrado: 4,
  especializacion: 5,
  maestria: 6,
  doctorado: 7,
};

const REQUIRED_LEVEL_LABEL: Record<string, string> = {
  cualquiera: 'Cualquier nivel',
  bachiller: 'Bachiller',
  tecnico: 'Técnico',
  tecnologo: 'Tecnólogo',
  pregrado: 'Profesional / Pregrado',
  especializacion: 'Especialización',
  maestria: 'Maestría',
  doctorado: 'Doctorado',
};

function rankAcademicLevel(level?: string, doc?: DocumentRecord): number {
  if (doc && isTrainingDocument(doc)) return 0;
  if (!level) return 0;
  const norm = normalizeKey(level);
  if (
    norm.includes('curso') ||
    norm.includes('diplomado') ||
    norm.includes('taller') ||
    norm.includes('seminario')
  ) {
    return 0;
  }
  let best = 0;
  for (const [key, score] of Object.entries(ACADEMIC_RANK)) {
    if (norm.includes(key) && score > best) {
      best = score;
    }
  }
  return best;
}

const CATEGORY_ORDER: Record<DocumentCategory, number> = {
  hoja_de_vida: 0,
  academico: 1,
  laboral: 2,
  otro: 3,
};

function parseApproxDateMs(raw?: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower.includes('no espec') || lower.includes('no aplica')) return null;
  if (lower.includes('actual') || lower.includes('vigente') || lower.includes('presente')) {
    return Date.now();
  }
  const isoMatch = trimmed.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2] || 1) - 1;
    const d = Number(isoMatch[3] || 1);
    return Date.UTC(y, m, d);
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function estimateLaborMonths(doc: DocumentRecord): number {
  const startMs = parseApproxDateMs(doc.fechaInicio);
  const endMs = parseApproxDateMs(doc.fechaFin);
  if (startMs !== null && endMs !== null && endMs >= startMs) {
    return Math.max(1, Math.round((endMs - startMs) / (1000 * 60 * 60 * 24 * 30.4375)));
  }

  if (doc.duracionTexto) {
    const norm = normalizeKey(doc.duracionTexto);
    let months = 0;
    const yearMatch = norm.match(/(\d+(?:\.\d+)?)\s*(?:ano|anos|year|years)/);
    if (yearMatch) months += Math.round(Number(yearMatch[1]) * 12);
    const monthMatch = norm.match(/(\d+(?:\.\d+)?)\s*(?:mes|meses|month|months)/);
    if (monthMatch) months += Math.round(Number(monthMatch[1]));
    const daysMatch = norm.match(/(\d+)\s*(?:dia|dias)/);
    if (daysMatch && months === 0) months += Math.max(1, Math.round(Number(daysMatch[1]) / 30));
    if (months > 0) return months;
  }

  return 0;
}

function formatMonthsAsDuration(totalMonths: number): string {
  if (totalMonths <= 0) return 'Sin duración calculable';
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} año${years > 1 ? 's' : ''}`);
  if (months > 0) parts.push(`${months} mes${months > 1 ? 'es' : ''}`);
  return parts.join(' y ');
}

export function evaluateApplicantAgainstProfile(
  applicant: Omit<ApplicantProfile, 'evaluacionPerfil'>,
  profile: RequirementsProfile
): ProfileEvaluation {
  if (!profile.activo) {
    return {
      estado: 'sin_perfil',
      puntaje: 0,
      criterios: [],
      observacionResumen: 'Configura un perfil de requisitos para evaluar el cumplimiento.',
    };
  }

  const criterios: RequirementCriterionCheck[] = [];

  const reqRank = REQUIRED_LEVEL_RANK[profile.nivelAcademicoMinimo] ?? 0;
  if (reqRank > 0) {
    const cumpleNivel = applicant.nivelAcademicoRank >= reqRank;
    criterios.push({
      criterio: `Nivel académico mínimo (${REQUIRED_LEVEL_LABEL[profile.nivelAcademicoMinimo] || profile.nivelAcademicoMinimo})`,
      cumple: cumpleNivel,
      detalle: cumpleNivel
        ? `Acreditado: ${applicant.nivelAcademicoMaximo}`
        : `Máximo acreditado: ${applicant.nivelAcademicoMaximo}`,
    });
  }

  const careerTerms = profile.carrerasRequeridas
    .split(/[,;\n]+/)
    .map((t) => normalizeKey(t))
    .filter(Boolean);

  if (careerTerms.length > 0) {
    const academicCorpus = normalizeKey(
      [
        applicant.profesionPrincipal,
        ...applicant.documentos.map(
          (d) => `${d.tituloOCargo} ${d.carreraOProfesion} ${d.textoOcrExtraido}`
        ),
      ].join(' ')
    );
    const matched = careerTerms.filter((term) => academicCorpus.includes(term));
    const cumpleCarrera = matched.length > 0;
    criterios.push({
      criterio: 'Carrera o área de formación requerida',
      cumple: cumpleCarrera,
      detalle: cumpleCarrera
        ? `Coincide con: ${matched.join(', ')}`
        : `No se halló coincidencia con: ${careerTerms.join(', ')}`,
    });
  }

  if (profile.experienciaMinimaAnos > 0) {
    const requiredMonths = Math.round(profile.experienciaMinimaAnos * 12);
    const cumpleExp = applicant.experienciaMesesCertificada >= requiredMonths;
    const certAnos = (applicant.experienciaMesesCertificada / 12).toFixed(1);
    criterios.push({
      criterio: `Experiencia laboral mínima (${profile.experienciaMinimaAnos} año${profile.experienciaMinimaAnos === 1 ? '' : 's'})`,
      cumple: cumpleExp,
      detalle:
        applicant.experienciaMesesCertificada > 0
          ? `Certificada: ${formatMonthsAsDuration(applicant.experienciaMesesCertificada)} (${certAnos} años)`
          : 'Sin experiencia laboral certificada en meses/fechas',
    });
  }

  const skillTerms = profile.palabrasClave
    .split(/[,;\n]+/)
    .map((t) => normalizeKey(t))
    .filter(Boolean);

  if (skillTerms.length > 0) {
    const fullCorpus = normalizeKey(
      applicant.documentos
        .map(
          (d) =>
            `${d.tituloOCargo} ${d.carreraOProfesion} ${(d.funcionesOLogros || []).join(' ')} ${d.textoOcrExtraido}`
        )
        .join(' ')
    );
    const matchedSkills = skillTerms.filter((t) => fullCorpus.includes(t));
    const ratio = matchedSkills.length / skillTerms.length;
    const cumpleSkills = ratio >= 0.5;
    criterios.push({
      criterio: 'Competencias y palabras clave del cargo',
      cumple: cumpleSkills,
      detalle:
        matchedSkills.length > 0
          ? `Acreditadas ${matchedSkills.length}/${skillTerms.length}: ${matchedSkills.join(', ')}`
          : `Sin coincidencias para: ${skillTerms.join(', ')}`,
    });
  }

  const missingDocs: string[] = [];
  if (profile.requiereHojaDeVida && !applicant.tieneHojaDeVida) {
    missingDocs.push('Hoja de Vida');
  }
  if (profile.requiereCertAcademico && applicant.documentosAcademicos === 0) {
    missingDocs.push('Certificado Académico');
  }
  if (profile.requiereCertLaboral && applicant.documentosLaborales === 0) {
    missingDocs.push('Certificación Laboral');
  }
  if (profile.requiereHojaDeVida || profile.requiereCertAcademico || profile.requiereCertLaboral) {
    const cumpleDocs = missingDocs.length === 0;
    criterios.push({
      criterio: 'Soportes documentales obligatorios',
      cumple: cumpleDocs,
      detalle: cumpleDocs
        ? 'Presenta todos los tipos de documento exigidos'
        : `Falta: ${missingDocs.join(', ')}`,
    });
  }

  if (criterios.length === 0) {
    return {
      estado: 'cumple',
      puntaje: 100,
      criterios: [
        {
          criterio: 'Perfil sin restricciones específicas',
          cumple: true,
          detalle: `${applicant.totalDocumentos} documento(s) presentado(s)`,
        },
      ],
      observacionResumen: 'Cumple con los criterios configurados.',
    };
  }

  const passed = criterios.filter((c) => c.cumple).length;
  const puntaje = Math.round((passed / criterios.length) * 100);
  const failed = criterios.filter((c) => !c.cumple);

  const estado =
    passed === criterios.length ? 'cumple' : passed > 0 ? 'parcial' : 'no_cumple';

  const observacionResumen =
    estado === 'cumple'
      ? `Cumple todos los requisitos (${passed}/${criterios.length}).`
      : `Cumple ${passed}/${criterios.length} requisitos. Pendiente: ${failed
          .map((f) => f.criterio)
          .join('; ')}.`;

  return {
    estado,
    puntaje,
    criterios,
    observacionResumen,
  };
}

export function consolidateApplicants(
  documents: DocumentRecord[],
  requirementsProfile: RequirementsProfile = DEFAULT_REQUIREMENTS_PROFILE
): ApplicantProfile[] {
  const cleanDocuments = deduplicateDocuments(documents);

  interface ApplicantGroup {
    canonicalKey: string;
    coreIds: Set<string>;
    names: string[];
    zips: Set<string>;
    docs: DocumentRecord[];
  }

  const groupList: ApplicantGroup[] = [];

  for (const doc of cleanDocuments) {
    const docId = extractCoreId(doc.aspiranteIdentificacion);
    const docName = sanitizeApplicantName(doc.aspiranteNombre);
    const docZip =
      doc.archivoContenedorZip && normalizeKey(doc.archivoContenedorZip) !== 'carga directa'
        ? normalizeKey(doc.archivoContenedorZip)
        : '';
    const zipHints = extractZipApplicantHints(doc.archivoContenedorZip);

    // Match against an existing consolidated group
    let targetGroup = groupList.find((g) => {
      // 1. Direct ID match
      if (docId && g.coreIds.has(docId)) return true;
      if (zipHints.id && g.coreIds.has(zipHints.id)) return true;

      // 2. Same applicant ZIP container (each ZIP folder is 1 applicant)
      if (docZip && g.zips.has(docZip)) {
        // Only split if document explicitly carries a DIFFERENT verified person name & ID
        const anyNameMatches =
          normalizeKey(docName) === 'no especificado' ||
          g.names.some((gn) => areSamePersonNames(gn, docName)) ||
          (zipHints.nombre ? areSamePersonNames(zipHints.nombre, docName) : false);
        if (anyNameMatches) return true;
      }

      // 3. Reordered or subset name match when IDs do not strictly conflict (or ZIP confirms identity)
      if (normalizeKey(docName) !== 'no especificado') {
        const nameMatches = g.names.some((gn) => areSamePersonNames(gn, docName));
        if (nameMatches) {
          if (!docId || g.coreIds.size === 0) return true;
          // Also merge if this doc had a signer's cédula instead of the applicant's ZIP cédula
          if (zipHints.id && g.coreIds.has(zipHints.id)) return true;
        }
      }

      return false;
    });

    if (!targetGroup) {
      const initialId = zipHints.id || docId;
      const initialKey = initialId
        ? `id_${initialId}`
        : doc.applicantId || computeApplicantKey(docName, doc.aspiranteIdentificacion);
      targetGroup = {
        canonicalKey: initialKey,
        coreIds: new Set(initialId ? [initialId] : []),
        names: [],
        zips: new Set(),
        docs: [],
      };
      groupList.push(targetGroup);
    }

    if (docId) targetGroup.coreIds.add(docId);
    if (zipHints.id) targetGroup.coreIds.add(zipHints.id);
    if (normalizeKey(docName) !== 'no especificado') targetGroup.names.push(docName);
    if (zipHints.nombre) targetGroup.names.push(zipHints.nombre);
    if (docZip) targetGroup.zips.add(docZip);
    targetGroup.docs.push(doc);
  }

  const profiles: ApplicantProfile[] = [];

  for (const group of groupList) {
    const applicantId = group.canonicalKey;
    const docs = group.docs;
    const orderedDocs = [...docs].sort((a, b) => {
      const catDiff = CATEGORY_ORDER[a.categoria] - CATEGORY_ORDER[b.categoria];
      if (catDiff !== 0) return catDiff;
      const dA = a.fechaFin || a.fechaEmision || a.fechaInicio || '';
      const dB = b.fechaFin || b.fechaEmision || b.fechaInicio || '';
      return dB.localeCompare(dA);
    });

    const zipHintsList = orderedDocs
      .map((d) => extractZipApplicantHints(d.archivoContenedorZip))
      .filter((h) => h.nombre || h.id);

    const zipNameFallback = zipHintsList.find((h) => h.nombre)?.nombre;
    const zipIdFallback = zipHintsList.find((h) => h.id)?.id;

    const nameCandidates = orderedDocs
      .map((d) => sanitizeApplicantName(d.aspiranteNombre))
      .filter((name) => normalizeKey(name) !== 'no especificado');

    // Count normalized full-name frequencies so typos ("ANA FELISTA") lose to real repeated names ("ANA FELISIA")
    const nameFreq = new Map<string, number>();
    for (const c of nameCandidates) {
      const k = normalizeKey(c);
      nameFreq.set(k, (nameFreq.get(k) || 0) + 1);
    }

    const bestName =
      [...nameCandidates].sort((a, b) => {
        const wordsDiff = b.split(' ').length - a.split(' ').length;
        if (wordsDiff !== 0) return wordsDiff;
        const freqDiff = (nameFreq.get(normalizeKey(b)) || 0) - (nameFreq.get(normalizeKey(a)) || 0);
        if (freqDiff !== 0) return freqDiff;
        return b.length - a.length;
      })[0] ??
      zipNameFallback ??
      'Aspirante sin nombre';

    // Prefer the cédula matching the ZIP hint or appearing most frequently across documents
    const idFreq = new Map<string, { count: number; display: string }>();
    for (const d of orderedDocs) {
      const core = extractCoreId(d.aspiranteIdentificacion);
      if (!core) continue;
      const prev = idFreq.get(core);
      if (prev) {
        prev.count += 1;
        if (d.aspiranteIdentificacion.length > prev.display.length) {
          prev.display = d.aspiranteIdentificacion;
        }
      } else {
        idFreq.set(core, { count: 1, display: d.aspiranteIdentificacion });
      }
    }

    let bestId = 'No especificado';
    if (zipIdFallback && idFreq.has(zipIdFallback)) {
      bestId = idFreq.get(zipIdFallback)!.display;
    } else if (idFreq.size > 0) {
      bestId = [...idFreq.values()].sort((a, b) => b.count - a.count)[0].display;
    } else if (zipIdFallback) {
      bestId = zipIdFallback;
    }

    const cvDocs = orderedDocs.filter((d) => d.categoria === 'hoja_de_vida');

    const categorized = categorizeApplicantDocuments(orderedDocs);
    const formalEduDocs = categorized.educacion.map((e) => e.doc);
    const trainingDocs = categorized.capacitaciones;
    const laborDocs = categorized.laboral;
    const otherDocs = categorized.otros;
    const academicDocs = [...formalEduDocs, ...trainingDocs];

    const rankedEducationDocs = [...formalEduDocs, ...cvDocs].sort(
      (a, b) => rankAcademicLevel(b.nivelAcademico, b) - rankAcademicLevel(a.nivelAcademico, a)
    );
    const topAcademic = rankedEducationDocs[0];
    const nivelAcademicoRank = topAcademic
      ? rankAcademicLevel(topAcademic.nivelAcademico, topAcademic)
      : 0;

    const latestLabor = [...laborDocs].sort((a, b) =>
      (b.fechaFin || b.fechaEmision || '').localeCompare(a.fechaFin || a.fechaEmision || '')
    )[0];

    const profesionPrincipal =
      topAcademic?.carreraOProfesion ||
      topAcademic?.tituloOCargo ||
      cvDocs[0]?.carreraOProfesion ||
      latestLabor?.carreraOProfesion ||
      latestLabor?.tituloOCargo ||
      orderedDocs[0]?.carreraOProfesion ||
      'Por definir';

    const topEduEntry = [...categorized.educacion]
      .sort((a, b) => b.level.localeCompare(a.level))
      .find((e) => e.doc.id === topAcademic?.id);

    const nivelAcademicoMaximo =
      topAcademic?.nivelAcademico &&
      normalizeKey(topAcademic.nivelAcademico) !== 'no aplica' &&
      !isTrainingDocument(topAcademic)
        ? topAcademic.nivelAcademico
        : topEduEntry
          ? EDUCATION_LEVEL_LABEL[topEduEntry.level]
          : trainingDocs.length > 0
            ? 'Capacitación / Cursos'
            : 'Sin soporte académico';

    const ultimaEmpresa =
      latestLabor?.institucionOEmpresa ||
      cvDocs[0]?.institucionOEmpresa ||
      'Sin registros laborales';
    const ultimoCargo =
      latestLabor?.tituloOCargo || cvDocs[0]?.tituloOCargo || 'Sin cargo registrado';

    const totalLaborMonths = laborDocs.reduce((sum, d) => sum + estimateLaborMonths(d), 0);
    const duracionesTexto = laborDocs
      .map((d) => d.duracionTexto)
      .filter((t): t is string => Boolean(t && normalizeKey(t) !== 'no especificada'));

    const experienciaTotalEstimada =
      totalLaborMonths > 0
        ? formatMonthsAsDuration(totalLaborMonths)
        : duracionesTexto.length > 0
          ? duracionesTexto.join(' + ')
          : laborDocs.length > 0
            ? `${laborDocs.length} cert. laboral${laborDocs.length > 1 ? 'es' : ''}`
            : 'Sin experiencia certificada';

    let veredictoGlobal: AuthenticityVerdict = 'autentico';
    if (orderedDocs.some((d) => d.veredicto === 'sospechoso')) {
      veredictoGlobal = 'sospechoso';
    } else if (orderedDocs.some((d) => d.veredicto === 'revision')) {
      veredictoGlobal = 'revision';
    }

    const confianzaPromedio = Math.round(
      orderedDocs.reduce((acc, d) => acc + (d.indiceConfianza || 0), 0) /
        Math.max(1, orderedDocs.length)
    );

    const resumenCvParts: string[] = [
      `${profesionPrincipal} (${nivelAcademicoMaximo}).`,
      formalEduDocs.length > 0
        ? `Educación formal (${formalEduDocs.length}): ${formalEduDocs
            .map((a) => `${a.tituloOCargo} - ${a.institucionOEmpresa} (${a.fechaEmision})`)
            .join('; ')}.`
        : 'Sin títulos de educación formal.',
      trainingDocs.length > 0
        ? `Capacitaciones/Cursos (${trainingDocs.length}): ${trainingDocs
            .map((c) => `${c.tituloOCargo} - ${c.institucionOEmpresa}`)
            .join('; ')}.`
        : 'Sin cursos adicionales.',
      laborDocs.length > 0
        ? `Experiencia laboral (${laborDocs.length}, ${experienciaTotalEstimada}): ${laborDocs
            .map((l) => `${l.tituloOCargo} en ${l.institucionOEmpresa}`)
            .join('; ')}.`
        : 'Sin certificaciones laborales.',
    ];

    const baseProfile: Omit<ApplicantProfile, 'evaluacionPerfil'> = {
      id: applicantId,
      nombreCompleto: bestName,
      identificacion: bestId,
      profesionPrincipal,
      nivelAcademicoMaximo,
      nivelAcademicoRank,
      ultimaEmpresa,
      ultimoCargo,
      experienciaTotalEstimada,
      experienciaMesesCertificada: totalLaborMonths,
      tieneHojaDeVida: cvDocs.length > 0,
      totalDocumentos: orderedDocs.length,
      documentosAcademicos: academicDocs.length,
      documentosLaborales: laborDocs.length,
      documentosOtros: otherDocs.length,
      veredictoGlobal,
      confianzaPromedio,
      ultimaActualizacion:
        [...orderedDocs].sort((a, b) =>
          b.fechaProcesamiento.localeCompare(a.fechaProcesamiento)
        )[0]?.fechaProcesamiento ?? new Date().toISOString(),
      resumenCv: resumenCvParts.join(' '),
      documentos: orderedDocs,
    };

    profiles.push({
      ...baseProfile,
      evaluacionPerfil: evaluateApplicantAgainstProfile(baseProfile, requirementsProfile),
    });
  }

  return profiles.sort((a, b) =>
    a.nombreCompleto.localeCompare(b.nombreCompleto, 'es', { sensitivity: 'base' })
  );
}

export function resolveApplicantIdForNewDocument(
  existingDocuments: DocumentRecord[],
  doc: DocumentRecord
): string {
  const idB = extractCoreId(doc.aspiranteIdentificacion);
  const zipHints = extractZipApplicantHints(doc.archivoContenedorZip);
  const effectiveIdB = zipHints.id || idB;
  const docZip =
    doc.archivoContenedorZip && normalizeKey(doc.archivoContenedorZip) !== 'carga directa'
      ? normalizeKey(doc.archivoContenedorZip)
      : '';

  const existingMatch = existingDocuments.find((existing) => {
    const idA = extractCoreId(existing.aspiranteIdentificacion);
    if (idA && effectiveIdB && idA === effectiveIdB) {
      return true;
    }
    if (
      docZip &&
      existing.archivoContenedorZip &&
      normalizeKey(existing.archivoContenedorZip) === docZip
    ) {
      if (areSamePersonNames(existing.aspiranteNombre, doc.aspiranteNombre)) {
        return true;
      }
      if (zipHints.nombre && areSamePersonNames(existing.aspiranteNombre, zipHints.nombre)) {
        return true;
      }
    }
    return areSamePersonNames(existing.aspiranteNombre, doc.aspiranteNombre);
  });

  return existingMatch
    ? existingMatch.applicantId
    : computeApplicantKey(doc.aspiranteNombre, effectiveIdB || doc.aspiranteIdentificacion);
}
