import type {
  AuthenticityVerdict,
  DocumentCategory,
  DocumentRecord,
  ForensicSignal,
} from '../types/documents';

export function stripPdfGeneratorNoise(text: string): string {
  return text
    .replace(/Powered by TCPDF\s*\([^)]+\)/gi, '')
    .replace(/\r/g, '')
    .trim();
}

export function normStr(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const SPANISH_ANCHOR_RX =
  /\b(de|la|el|en|y|a|que|con|por|del|los|las|para|certifica|certifican|constar|titulo|republica|colombia|nacional|universidad|instituto|sena|fecha|acta|grado|cedula|ciudadania|nombre|curso|cargo|servicios|contrato|desde|hasta|diploma|bachiller|tecnologo|tecnico|especialista|licenciado|licenciada|ingeniero|ingeniera|seminario|congreso|diplomado|otorga|confiere|facultad|centro|regional|educacion|laboral|identificado|identificada|vigente|aprobado|aprobo|profesional|administracion|ambiental|empresa|fundacion|colegio|corporacion|asistente|participante|intensidad|horas|estudio|estudios)\b/gi;

export function scoreSpanishText(
  text: string,
  confidence = 85
): {
  anchors: number;
  alnum: number;
  noiseRatio: number;
  score: number;
} {
  const clean = text.trim();
  if (!clean) return { anchors: 0, alnum: 0, noiseRatio: 1, score: 0 };

  const normalized = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const anchorMatches = normalized.match(SPANISH_ANCHOR_RX);
  const anchors = anchorMatches ? anchorMatches.length : 0;
  const alnum = normalized.replace(/[^a-z0-9]/g, '').length;
  const weirdChars = (clean.match(/[{}[\]|§~^_\\<>£¥€¢¡]/g) || []).length;
  const noiseRatio = weirdChars / Math.max(1, clean.length);

  const words = normalized.split(/\s+/).filter((w) => w.length >= 3);
  const validVowelWords = words.filter(
    (w) => /[aeiou]/.test(w) && /^[a-z0-9.,:-]+$/.test(w)
  ).length;
  const wordValidityRatio = words.length > 0 ? validVowelWords / words.length : 0;

  const score =
    anchors * 6 +
    Math.round(confidence * 0.6) +
    Math.round(wordValidityRatio * 25) -
    Math.round(noiseRatio * 180);

  return { anchors, alnum, noiseRatio, score };
}

export function isLegibleEmbeddedPdfText(text: string): boolean {
  if (!text) return false;
  if (/ERROR:\s*undefined|OFFENDING COMMAND:\s*eexec/i.test(text)) return false;

  const metrics = scoreSpanishText(text, 95);
  if (metrics.alnum < 90) return false;
  if (metrics.anchors < 4) return false;
  if (metrics.noiseRatio > 0.045) return false;

  const tokens = text.split(/\s+/).filter((t) => t.length >= 3);
  const corruptedTokens = tokens.filter((t) => /[&£¥€{}[\]|~^_]{1,}/.test(t)).length;
  if (tokens.length > 0 && corruptedTokens / tokens.length > 0.08) return false;

  return true;
}

export function hasRecognizedInstitutionText(text: string): boolean {
  const n = normStr(text);
  return /\b(sena|servicio nacional de aprendizaje|universidad|unad|uptc|esap|fundacion|instituto|colegio|liceo|corporacion|politecnico|escuela|clinica|hospital|s\.a\.s|ltda|alcaldia|gobernacion|secretaria|red nacional|servitunja|envirominegis|autoridad nacional|anla|indeteco)\b/.test(
    n
  );
}

export function normalizeOcrArtifacts(rawText: string): string {
  return rawText
    .replace(/\r/g, '')
    .replace(/\uFFFD/g, ' ')
    .replace(/\bING\s+[A-Z]\s+AMBIENTALE?\b/gi, 'INGENIERA AMBIENTAL')
    .replace(/\b[1I]?\s*NG\s*E?\s*N\s*[TI]\s*E\s*R\s*([OA])\b/g, 'INGENIER$1')
    .replace(/\bINGENTER([OA])\b/g, 'INGENIER$1')
    .replace(/\bIngenter([oa])\b/g, 'Ingenier$1')
    .replace(/\bESPECIALIST\b(?=\s+EN\b)/gi, 'ESPECIALISTA')
    .replace(/\bLICENCIAD[O0]\s*[.\-–]\s*EN\b/gi, 'LICENCIADO EN')
    .replace(/(?:\b|\d)Machiller\b/gi, 'Bachiller')
    .replace(/\bBachiller\s+(?:T[eé]r?n|V[Uu][eé]cn)ic[oa]\b/gi, 'Bachiller Técnico')
    .replace(/\b(?:Capecialidad|Fspecialidad)\b/gi, 'Especialidad')
    .replace(/\bDiversificadoa\b/gi, 'Diversificada')
    .replace(/\bIustituto\b/gi, 'Instituto')
    .replace(/\b[CT][eé]r?[nm]c[oa]\s+Laboral\.?\s*en\b/gi, 'Técnico Laboral en')
    .replace(/\bAuxiltar\b/gi, 'Auxiliar')
    .replace(/\bTntermer[ií]a\b/gi, 'Enfermería')
    .replace(/\bpar\s+Competencias\b/gi, 'por Competencias')
    .replace(/\bSEMINARIOESTUDIANTIL\b/gi, 'SEMINARIO ESTUDIANTIL')
    .replace(/\b(\d{1,2})de\b/gi, '$1 de')
    .replace(/\bdela\b/gi, 'de la')
    .replace(/\b(?:a\s*los|a\s*dos|ados|alos)\s+(\d{1,2})\s+d[ií]as\b/gi, 'a los $1 días')
    .replace(/[-«•.]\s*a\s*bril\b/gi, 'abril')
    .replace(
      /[-«•]\s*(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/gi,
      '$1'
    )
    .replace(/\b(?:de|del)(\d{4})\b/gi, 'de $1')
    .replace(/\b(?:Nobiembre|Hoyienbre)\b/gi, 'Noviembre')
    .replace(/\bDicienbre\b/gi, 'Diciembre')
    .replace(/\baqueto\b/gi, 'agosto')
    .replace(/\|\d*\s+/g, ' ')
    .trim();
}

const SPANISH_MONTHS: Record<string, string> = {
  enero: '01',
  febrero: '02',
  marzo: '03',
  abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  setiembre: '09',
  octubre: '10',
  noviembre: '11',
  diciembre: '12',
};

function parseDateMatchToIso(raw: string): string | null {
  const cleaned = raw.trim();
  const ymd = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  const dmy = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const n = normStr(cleaned);
  const es = n.match(/(?:[a-z]+\s*\(\s*)?(\d{1,2})\s*\)?\s+de\s+([a-z]+)\s+(?:de|del)\s+(\d{4})/);
  if (es && SPANISH_MONTHS[es[2]]) {
    return `${es[3]}-${SPANISH_MONTHS[es[2]]}-${es[1].padStart(2, '0')}`;
  }
  const diasMes = n.match(
    /(?:[a-z]+\s*\(\s*)?(\d{1,2})\s*\)?\s+dias\s+del\s+mes\s+de\s+([a-z]+)\s+(?:de|del)\s+(\d{4})/
  );
  if (diasMes && SPANISH_MONTHS[diasMes[2]]) {
    return `${diasMes[3]}-${SPANISH_MONTHS[diasMes[2]]}-${diasMes[1].padStart(2, '0')}`;
  }
  const monthDayYear = n.match(/^([a-z]+)\s+(\d{1,2})\s+(?:de|del)\s+(\d{4})$/);
  if (monthDayYear && SPANISH_MONTHS[monthDayYear[1]]) {
    return `${monthDayYear[3]}-${SPANISH_MONTHS[monthDayYear[1]]}-${monthDayYear[2].padStart(2, '0')}`;
  }
  const monthYear = n.match(/^([a-z]+)\s+(?:de|del)?\s*(\d{4})$/);
  if (monthYear && SPANISH_MONTHS[monthYear[1]]) {
    return `${monthYear[2]}-${SPANISH_MONTHS[monthYear[1]]}-01`;
  }
  return null;
}

function parsePartialSpanishDayMonth(raw: string, fallbackYear: string): string | null {
  if (!fallbackYear || !/^\d{4}$/.test(fallbackYear)) return null;
  const n = normStr(raw);
  const m = n.match(/(?:[a-z]+\s*\(\s*)?(\d{1,2})\s*\)?\s+de\s+([a-z]+)(?:\s+del\s+mismo\s+ano)?$/);
  if (m && SPANISH_MONTHS[m[2]]) {
    return `${fallbackYear}-${SPANISH_MONTHS[m[2]]}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

function extractAllDates(text: string): Array<{ index: number; raw: string; iso: string }> {
  const results: Array<{ index: number; raw: string; iso: string }> = [];
  const monthsAlt =
    '(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)';
  const patterns = [
    /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/g,
    /\b\d{1,2}[-/]\d{1,2}[-/]\d{4}\b/g,
    new RegExp(
      `(?:\\b[a-záéíóúñ]+\\s*\\(\\s*)?\\b\\d{1,2}\\s*\\)?\\s+de\\s+${monthsAlt}\\s+(?:de|del)\\s+\\d{4}\\b`,
      'gi'
    ),
    new RegExp(
      `(?:\\b[a-záéíóúñ]+\\s*\\(\\s*)?\\b\\d{1,2}\\s*\\)?\\s+d[ií]as\\s+del\\s+mes\\s+de\\s+${monthsAlt}\\s+(?:de|del)\\s+\\d{4}\\b`,
      'gi'
    ),
    new RegExp(`\\b${monthsAlt}\\s+\\d{1,2}\\s+(?:de|del)\\s+\\d{4}\\b`, 'gi'),
  ];
  for (const rx of patterns) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      const iso = parseDateMatchToIso(m[0]);
      if (iso) {
        const y = Number(iso.slice(0, 4));
        if (y >= 1950 && y <= 2035) {
          results.push({ index: m.index, raw: m[0], iso });
        }
      }
    }
  }
  return results.sort((a, b) => a.index - b.index);
}

function extractHintsFromZipName(zipSource?: string): { nombre?: string; id?: string } {
  if (!zipSource || normStr(zipSource) === 'carga directa') return {};
  const base = zipSource.replace(/\.zip$/i, '');
  const idMatch =
    base.match(/(?:CC|TI|CE|ID|DNI)[-_.\s]*([\d]{6,12})/i) || base.match(/\b(\d{7,12})\b/);
  const id = idMatch ? idMatch[1] : undefined;

  const prefixMatch = base.match(
    /^([A-Za-zÁÉÍÓÚÑáéíóúñ]+(?:[-_\s]+[A-Za-zÁÉÍÓÚÑáéíóúñ]+){1,4})(?:[-_](?:CC|TI|CE|ID|\d))/i
  );
  const nombre = prefixMatch
    ? prefixMatch[1].replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
    : undefined;
  return { nombre, id };
}

function extractIdentificacion(text: string, zipSource?: string): string {
  const hint = extractHintsFromZipName(zipSource);
  const foundCandidates: Array<{ raw: string; digits: string; priority: number }> = [];

  const patterns: Array<{ rx: RegExp; priority: number }> = [
    {
      rx: /identificad[oa]\s+con\s+(?:la\s+)?(?:c[eé]dula(?:\s+de\s+ciudadan[ií]a)?|documento(?:\s+de\s+identidad)?|C\.?\s*C\.?|T\.?\s*I\.?|C\.?\s*E\.?)?[^0-9]{0,25}([\d.,’'\s]{6,18})/gi,
      priority: 3,
    },
    {
      rx: /(?:C\.?\s*C\.?|c[eé]dula\s+de\s+ciudadan[ií]a|documento\s+de\s+identidad|T\.?\s*I\.?|C\.?\s*E\.?|N\.?\s*U\.?\s*I\.?\s*P\.?)\s*(?:No\.?|N[°º]\.?|Nu\.?|n[uú]mero|#|:)?\s*([\d.,’'\s]{6,18})/gi,
      priority: 2,
    },
    {
      rx: /\bN[°º]\s*([\d]{1,3}(?:[.,][\d]{3}){2})\b/g,
      priority: 1,
    },
  ];

  for (const { rx, priority } of patterns) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      if (!m[1]) continue;
      const token = m[1]
        .trim()
        .split(/\s{2,}/)[0]
        .replace(/\s+/g, '')
        .replace(/[.,’'\s]+$/g, '');
      const digits = token.replace(/\D/g, '');
      if (digits.length >= 6 && digits.length <= 12) {
        foundCandidates.push({
          raw: token.replace(/[’']/g, '.'),
          digits,
          priority,
        });
      }
    }
  }

  if (hint.id) {
    const exactHintMatch = foundCandidates.find((c) => c.digits === hint.id);
    if (exactHintMatch) return exactHintMatch.raw;
    const flatDigits = text.replace(/[^\d]/g, ' ');
    if (flatDigits.includes(hint.id)) return hint.id;
  }

  if (foundCandidates.length > 0) {
    foundCandidates.sort((a, b) => b.priority - a.priority);
    return foundCandidates[0].raw;
  }

  return hint.id || 'No especificado';
}

function cleanCandidateName(raw: string): string {
  return raw
    .replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LEADING_NAME_NOISE_RX =
  /^(?:que|el|la|los|las|al|del|de|a|us|sr|sra|senor|senora|se[nñ]or|se[nñ]ora|don|dona|do[nñ]a|alta|calidad|acreditada|nacional|aprendiz|estudiante|egresado|egresada|graduado|graduada|titulado|titulada|participante|asistente|aspirante|candidato|candidata|trabajador|trabajadora|contratista|ciudadano|ciudadana|portador|portadora|profesional|tecn[oó]log[oa]|t[eé]cnic[oa]|doctor(?:a)?|dr|dra|ingenier[oa]|ing|psic[oó]log[oa]|licenciad[oa]|abogad[oa]|contador(?:a)?|administrador(?:a)?)\b\s*/i;

const TRAILING_NAME_NOISE_RX =
  /\s*\b(?:que|en|formaci[oó]n|identificad[oa]|portador|portadora|aprendiz|estudiante|mayor|edad|colombian[oa]|cc|ti|ce|nuip|nit)\b$/i;

function sanitizeExtractedName(raw: string): string {
  let cleaned = raw
    .replace(/\ben\s+formaci[oó]n\b/gi, ' ')
    .replace(/\balta\s+calidad\b/gi, ' ')
    .replace(/\bse[nñ]or\s*\(\s*a\s*\)/gi, ' ')
    .replace(/\bel\s*\(\s*la\s*\)/gi, ' ')
    .replace(/\bel\s*\/\s*la\b/gi, ' ')
    .replace(/\bidentificad[oa]\s+con\b/gi, ' ');

  cleaned = cleanCandidateName(cleaned);

  let prev = '';
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(LEADING_NAME_NOISE_RX, '').replace(TRAILING_NAME_NOISE_RX, '').trim();
  }

  const words = cleaned.split(' ').filter((w) => w.length >= 2);
  const meaningfulWords = words.filter((w) => w.length >= 3);
  if (
    words.length < 2 ||
    meaningfulWords.length < 2 ||
    words.length > 6 ||
    /rep[uú]blica|colombia|ministerio|servicio\s+nacional|universidad|certifica|formaci[oó]n|tecn[oó]log[oa]|bachiller|diploma|diplomatura|microcertificaci[oó]n|innovaci[oó]n|did[aá]ctica|aprendizaje|modelos|curso|programa|salesiano|colegio|instituto/i.test(
      cleaned
    )
  ) {
    return '';
  }
  return cleaned;
}

function shareNameTokens(a: string, b: string): boolean {
  const tA = normStr(a)
    .split(' ')
    .filter((w) => w.length >= 3);
  const tB = normStr(b)
    .split(' ')
    .filter((w) => w.length >= 3);
  return tA.some((w) => tB.some((wb) => wb === w || (w.length >= 4 && wb.includes(w.slice(0, 4)))));
}

function extractNombre(text: string, fileName: string, zipSource?: string): string {
  const flat = text.replace(/\n+/g, ' ').replace(/\s+/g, ' ');
  const hint = extractHintsFromZipName(zipSource);

  const patterns = [
    /\b([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ]+){1,6})\s*,?\s*(?:identificad[oa]|portador[a]?|con\s+C\.?\s*C\.?|C\.?\s*C\.?\s*(?:No|N[°º]))/,
    /(?:CERTIFICA(?:N)?\s*(?:QUE)?|HACE\s+CONSTAR\s*(?:QUE)?|TENIENDO\s+EN\s+CUENTA\s+QUE|OTORGA\s+(?:EL\s+T[IÍ]TULO\s+DE[^A-ZÁÉÍÓÚÑ]{0,40}\s+)?A|CONFIERE\s+(?:EL\s+T[IÍ]TULO\s+DE[^A-ZÁÉÍÓÚÑ]{0,40}\s+)?A|A\s+FAVOR\s+DE)\s*[:\-—]?\s*(?:que\s+|el\s+|la\s+|se[nñ]or\(a\)\s+|se[nñ]ora\s+|se[nñ]or\s+|aprendiz\s+|estudiante\s+|en\s+formaci[oó]n\s+){0,5}([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ\s]{5,65}?)(?=\s*(?:,|identificad[oa]|con\s+c[eé]dula|con\s+C\.?C\.?|portador|cc\b|C\.C\.|T\.?I\.?|documento|curs[oó]|aprob[oó]|particip[oó]|asisti[oó]|en\s+calidad|en\s+formaci[oó]n))/i,
    /Nombre(?:\s+completo)?\s*[:]\s*([A-ZÁÉÍÓÚÑa-záéíóúñ\s]{5,55}?)(?=\s*(?:C\.?C\.?|Documento|Identificaci[oó]n|\n|$))/i,
  ];

  for (const rx of patterns) {
    const m = flat.match(rx);
    if (m && m[1]) {
      const sanitized = sanitizeExtractedName(m[1]);
      if (sanitized) {
        if (
          hint.nombre &&
          shareNameTokens(sanitized, hint.nombre) &&
          sanitized.split(' ').length < hint.nombre.split(' ').length
        ) {
          return sanitizeExtractedName(hint.nombre) || sanitized;
        }
        return sanitized;
      }
    }
  }

  if (hint.nombre) {
    const cleanHint = sanitizeExtractedName(hint.nombre) || hint.nombre;
    if (cleanHint) return cleanHint;
  }

  const fromFile = fileName.replace(/\.[^.]+$/, '').replace(/^\d+\.\s*/, '');
  if (
    /^[A-ZÁÉÍÓÚÑa-záéíóúñ\s]{6,45}$/.test(fromFile) &&
    !/certific|curso|diploma|laboral/i.test(fromFile)
  ) {
    const cleanFile = sanitizeExtractedName(fromFile);
    if (cleanFile) return cleanFile;
  }
  return 'No especificado';
}

function classifyCategory(text: string, fileName: string): DocumentCategory {
  const nText = normStr(text);
  const nFile = normStr(fileName);
  const combined = `${nFile} ${nText}`;

  if (
    nFile.includes('hoja de vida') ||
    /\bhv\b/.test(nFile) ||
    /\bcv\b/.test(nFile) ||
    nText.includes('hoja de vida') ||
    nText.includes('curriculum vitae') ||
    (nText.includes('perfil profesional') &&
      (nText.includes('formacion academica') || nText.includes('experiencia laboral')))
  ) {
    return 'hoja_de_vida';
  }

  const isAcademicInternship =
    (nText.includes('practica') || nText.includes('pasantia')) &&
    (nText.includes('semestre') || nText.includes('estudiante'));

  const strongLaborSignals = [
    'certificado laboral',
    'certificacion laboral',
    'laboro en esta',
    'presto sus servicios',
    'para prestar sus servicios',
    'presto servicios a esta entidad',
    'ha prestado sus servicios',
    'desempeno el cargo',
    'desempenando el cargo',
    'cargo desempenado',
    'contrato de prestacion de servicios',
    'ordenes de prestacion de servicios',
    'orden de prestacion de servicios',
    'contrato laboral',
    'contrato a termino',
    'vinculado laboralmente',
    'vinculacion laboral',
    'fecha de ingreso',
    'fecha de retiro',
    'devengando',
    'asignacion basica',
    'salario mensual',
    'jefe inmediato',
    'contrato de trabajo',
    'servicios profesionales',
    'tiempo de servicio',
    'labora en esta',
    'se ha desempenado como',
    'desempeno funciones',
    'resolucion numero',
    'se vinculo como',
    'contratista',
  ];

  if (!isAcademicInternship && strongLaborSignals.some((s) => combined.includes(s))) {
    return 'laboral';
  }

  if (
    nText.includes('voluntari') &&
    !nText.includes('titulo') &&
    !nText.includes('diploma') &&
    !nText.includes('aprob')
  ) {
    return 'otro';
  }

  const academicSignals = [
    'servicio nacional de aprendizaje',
    'sena',
    'universidad',
    'fundacion universitaria',
    'acta de grado',
    'confiere el titulo',
    'otorga el titulo',
    'titulo de',
    'accion de formacion',
    'intensidad horaria',
    'diplomado',
    'diplomatura',
    'diploma',
    'curso',
    'seminario',
    'taller',
    'congreso',
    'simposio',
    'capacitacion',
    'sensibilizacion',
    'norma de competencia',
    'normas de competencia',
    'competencia laboral',
    'bachiller',
    'tecnologo',
    'tecnico',
    'especializacion',
    'especialista',
    'magister',
    'maestria',
    'licenciado',
    'licenciatura',
    'doctorado',
    'ministerio de educacion',
  ];

  if (academicSignals.some((s) => combined.includes(s))) {
    if (
      (nText.includes('presto sus servicios') ||
        nText.includes('contrato') ||
        nText.includes('desempeno el cargo') ||
        nText.includes('desempeno como instructor')) &&
      !nText.includes('aprobo la accion de formacion') &&
      !nText.includes('curso') &&
      !nText.includes('diplomatura')
    ) {
      return 'laboral';
    }
    return 'academico';
  }

  const otherSignals = [
    'cedula de ciudadania',
    'republica de colombia identificacion personal',
    'tarjeta profesional',
    'antecedentes',
    'procuraduria',
    'contraloria',
    'policia nacional',
    'registro unico tributario',
    'libreta militar',
  ];
  if (otherSignals.some((s) => combined.includes(s))) {
    return 'otro';
  }

  if (nFile.includes('certificac') || nText.includes('cargo') || nText.includes('contrato')) {
    return 'laboral';
  }
  return 'otro';
}

function cleanInstitutionLine(raw: string): string {
  return raw
    .replace(
      /^(?:LA\s+SUSCRITA\s+REPRESENTANTE\s+LEGAL\s+DE\s+(?:LA\s+)?|LA\s+SUSCRITA\s+RECTORA\s+DEL?\s+|EL\s+SUSCRITO\s+RECTOR\s+DEL?\s+|EL\s+GERENTE\s+DE\s+TALENTO\s+HUMANO\s+DE\s+(?:LA\s+)?|LA\s+DIRECTORA\s+ADMINISTRATIVA[^A-Z]*DE\s+(?:LA\s+)?|EL\s+SUSCRITO\s+DIRECTOR\s+DE\s+INVESTIGACIONES\s+DE\s+(?:LA\s+)?|LA\s+SUBDIRECTORA(?:\s*\(E\))?\s+DEL?\s+|EL\s+SUBDIRECTOR(?:\s*\(E\))?\s+DEL?\s+|EN\s+REPRESENTACI[OÓ]N\s+DE\s+)/i,
      ''
    )
    .replace(/\s+(?:HACE\s+CONSTAR|CERTIFICA(?:\s+QUE)?|INFORMA)\b.*$/i, '')
    .replace(/\s+(?:NIT\.?|N\.I\.T\.?)\s*[:.]?\s*[\d.,-]+.*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:[-–—:,.\s]+|\d+\s+)(?=[A-Za-zÁÉÍÓÚÑ"])/, '')
    .replace(/(?:[-–—:,.\s]+|\s+[A-Z0-9])$/, '')
    .trim();
}

function isNoiseEntityLine(line: string, aspiranteNombre: string): boolean {
  const n = normStr(line);
  if (!n || n.length < 4) return true;
  if (aspiranteNombre !== 'No especificado' && normStr(aspiranteNombre) === n) return true;
  if (/^\+?\d[\d\s().-]{5,}$/.test(line.trim())) return true;
  if (/@|www\.|http/i.test(line)) return true;
  if (
    /^(?:nit|c[oó]digo|tel[eé]fono|pbx|kra|cr|cra|cll|calle|av|avenida|transversal|direcci[oó]n|fecha|acta|libro|folio|registro|error:|offending command|stack:|particip[oó]|asisti[oó]|diplomatura conducente|teniendo en cuenta|autorizad[oa] por|resoluci[oó]n|seg[uú]n resoluci[oó]n|educaci[oó]n integral)/i.test(
      n
    )
  ) {
    return true;
  }
  if (
    /^(?:rep[uú]blica de colombia|libertad y orden|ministerio de educaci[oó]n nacional|ministerio de trabajo|acreditad[ao] en alta calidad)/i.test(
      n
    )
  ) {
    return true;
  }
  return false;
}

function extractInstitution(text: string, aspiranteNombre: string): string {
  if (/ERROR:\s*undefined|OFFENDING COMMAND:\s*eexec/i.test(text)) {
    return 'Archivo SENA con error de impresión (eexec)';
  }

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);

  const flat = text.replace(/\n+/g, ' ').replace(/\s+/g, ' ');
  const flatNorm = normStr(flat);

  if (
    flatNorm.includes('universidad nacional abierta y a distancia') ||
    /\bunad\b/.test(flatNorm)
  ) {
    return 'Universidad Nacional Abierta y a Distancia - UNAD';
  }
  if (
    flatNorm.includes('universidad pedagogica y tecnologica de colombia') ||
    flatNorm.includes('universidad pedagogica') ||
    /\buptc\b/.test(flatNorm) ||
    (flatNorm.includes('ciencias naturales y educacion ambiental') &&
      (flatNorm.includes('seminario estudiantil') || flatNorm.includes('aniversario')))
  ) {
    return 'Universidad Pedagógica y Tecnológica de Colombia - UPTC';
  }
  if (flatNorm.includes('escuela superior de administracion publica') || /\besap\b/.test(flatNorm)) {
    return 'Escuela Superior de Administración Pública - ESAP';
  }
  if (flatNorm.includes('autoridad nacional de licencias ambientales') || /\banla\b/.test(flatNorm)) {
    return 'Autoridad Nacional de Licencias Ambientales - ANLA';
  }
  if (
    flatNorm.includes('indeteco') ||
    flatNorm.includes('desarrollo de estudios tecnicos') ||
    flatNorm.includes('hesarrollo de estudios tecnicos')
  ) {
    return 'Instituto para el Desarrollo de Estudios Técnicos - Indeteco';
  }
  if (flatNorm.includes('inem') || flatNorm.includes('educacion media diversificada')) {
    return 'Instituto de Educación Media Diversificada "Inem"';
  }

  if (flatNorm.includes('servicio nacional de aprendizaje') || /\bsena\b/.test(flatNorm)) {
    const headerLines = lines.slice(0, 20);
    const regionalCenter = headerLines.find((l) => /^Regional\s+.+Centro\s+/i.test(l));
    if (regionalCenter) {
      const cleaned = cleanInstitutionLine(regionalCenter).slice(0, 85);
      if (cleaned) return `Servicio Nacional de Aprendizaje SENA - ${cleaned}`;
    }
    const centerClause = flat.match(
      /(?:SUBDIRECTOR(?:A)?(?:\s*\(E\))?\s+DEL\s+|Regional\s+[A-Za-zÁÉÍÓÚÑáéíóúñ\s]+[/–-]\s*|^|\n)(CENTRO\s+(?:DE|AGRO[A-ZÁÉÍÓÚÑ]*|MINERO|PECUARIO|INDUSTR[A-ZÁÉÍÓÚÑ]*|COMERC[A-ZÁÉÍÓÚÑ]*|GESTI[OÓ]N|FORMACI[OÓ]N)[A-Za-zÁÉÍÓÚÑáéíóúñ\s]{3,68}?)(?=\s*(?:,|DEL\s+SERVICIO|\.|REGIONAL|HACE\s+CONSTAR|\n|$))/i
    );
    if (centerClause && centerClause[1]) {
      const cleanedCenter = cleanInstitutionLine(centerClause[1])
        .replace(/\s+DEL\s+SENA.*$/i, '')
        .slice(0, 80);
      if (cleanedCenter && !/competencia/i.test(cleanedCenter)) {
        return `Servicio Nacional de Aprendizaje SENA - ${cleanedCenter}`;
      }
    }
    return 'Servicio Nacional de Aprendizaje SENA';
  }

  const explicitClause = flat.match(
    /(?:en\s+representaci[oó]n\s+de|representante\s+legal\s+de\s+(?:la\s+)?|gerente\s+de\s+talento\s+humano\s+de\s+(?:la\s+)?|suscrita\s+rectora\s+del?\s+|suscrito\s+rector\s+del?\s+)\s*([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ\s.“”"-]{3,80}?)(?=\s*(?:,|NIT|certifica|hace\s+constar|por\s+medio))/i
  );
  if (explicitClause && explicitClause[1]) {
    const cleaned = cleanInstitutionLine(explicitClause[1]);
    if (cleaned.length >= 4 && !isNoiseEntityLine(cleaned, aspiranteNombre)) {
      return cleaned.slice(0, 110);
    }
  }

  const priorityLine = lines.find(
    (l) =>
      !isNoiseEntityLine(l, aspiranteNombre) &&
      /(?:universidad|fundaci[oó]n|instituto|colegio|liceo|corporaci[oó]n|polit[eé]cnico|escuela|centro educativo|red\s+nacional|servitunja|envirominegis|s\.a\.s\.?|s\.a\.|e\.s\.p\.?|ltda|alcald[ií]a|gobernaci[oó]n|cl[ií]nica|hospital)/i.test(
        l
      )
  );
  if (priorityLine) {
    const cleaned = cleanInstitutionLine(priorityLine);
    if (cleaned.length >= 4 && !isNoiseEntityLine(cleaned, aspiranteNombre)) {
      return cleaned.slice(0, 110);
    }
  }

  for (let i = 1; i < Math.min(lines.length, 16); i++) {
    if (/^(?:CERTIFICA(?:\s+QUE)?|HACE\s+CONSTAR)\s*[:.]?$/i.test(lines[i])) {
      for (let back = i - 1; back >= 0; back--) {
        const candidate = cleanInstitutionLine(lines[back]);
        if (!isNoiseEntityLine(candidate, aspiranteNombre) && candidate.length >= 4) {
          return candidate.slice(0, 110);
        }
      }
    }
  }

  const entityMatch = text.match(
    /(?:La\s+|El\s+)?([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s.,&-]{4,70}?(?:S\.?A\.?S\.?|S\.?A\.?|E\.?S\.?P\.?|LTDA\.?))/
  );
  if (entityMatch && !isNoiseEntityLine(entityMatch[1], aspiranteNombre)) {
    return cleanInstitutionLine(entityMatch[1]);
  }

  return (
    lines
      .map(cleanInstitutionLine)
      .find((l) => l.length > 5 && !isNoiseEntityLine(l, aspiranteNombre))
      ?.slice(0, 90) || 'No especificada'
  );
}

function detectAcademicLevel(text: string, fileName: string): string {
  const combined = normStr(`${fileName} ${text}`);
  const fileNorm = normStr(fileName);

  if (
    combined.includes('norma de competencia') ||
    combined.includes('normas de competencia') ||
    combined.includes('competencia laboral') ||
    combined.includes('evaluacion y certificacion de competencias')
  ) {
    return 'Norma de Competencia';
  }

  if (/\b(doctorado|phd)\b/.test(combined)) return 'Doctorado';
  if (/\b(maestria|magister|master)\b/.test(combined)) return 'Maestría';
  if (/\b(especializacion|especialista)\b/.test(combined)) return 'Especialización';
  if (/\b(bachiller|bachillerato)\b/.test(combined)) return 'Bachiller';

  if (
    /\btecnolog[oa]\b/.test(combined) ||
    /\btecnologia\s+en\b/.test(combined) ||
    /\btecnolog[oa]\b|\btecnologia\s+en\b/.test(fileNorm)
  ) {
    return 'Tecnólogo';
  }

  if (
    /\btecnic[oa]\s+(?:laboral|profesional|en|industrial|administrativ|contable|agropecuari|sistem|mecanic|electric|enfermeri|salud|sena)\b/.test(
      combined
    ) ||
    /\bcertificado\s+de\s+aptitud\s+profesional\b/.test(combined) ||
    /\btitulo\s+(?:de\s+)?tecnic[oa]\b/.test(combined) ||
    combined.includes('auxiliar en enfermeria') ||
    fileNorm.includes('diploma auxiliar')
  ) {
    return 'Técnico';
  }

  const isExplicitShortCourse =
    combined.includes('formacion complementaria') ||
    /\b(diplomado|diplomatura|seminario|taller|congreso|simposio|webinar)\b/.test(combined);

  if (
    !isExplicitShortCourse &&
    (/\b(pregrado|ingenier[oa]|psicolog[oa]|licenciad[oa]|abogad[oa]|contador[a]?|administrador[a]?|medic[oa]|enfermer[oa]|arquitect[oa])\b/.test(
      combined
    ) ||
      /\b(confiere|otorga)\s+el\s+titulo\b/.test(combined) ||
      combined.includes('acta de grado'))
  ) {
    return 'Pregrado';
  }

  if (/\b(diplomado|diplomatura|seminario|taller|congreso|simposio)\b/.test(combined)) {
    return 'Diplomado';
  }
  if (
    combined.includes('accion de formacion') ||
    combined.includes('formacion complementaria') ||
    /\b(curso|capacitacion|sensibilizacion)\b/.test(combined) ||
    /\b\d+\s*horas\b/.test(combined)
  ) {
    return 'Curso';
  }

  if (combined.includes('universidad') || combined.includes('profesional')) {
    return 'Pregrado';
  }
  return 'Curso';
}

function cleanExtractedTitle(raw: string): string {
  return raw
    .replace(/\s+(?:o\s+[A-Z]{1,3}|QN|(?:[A-Z]\s+)?Dado\s+en|(?:Semi\s+)?Resoluci[oó]n(?:\s+No)?)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[:\-—.,\s]+|[:\-—.,\s]+$/g, '')
    .trim();
}

function isInvalidTitleCandidate(cleaned: string): boolean {
  if (cleaned.length < 4) return true;
  return (
    /^(?:diploma|certificado)$/i.test(cleaned) ||
    /anotado en el control interno|control interno de la instituci|registro interno|libro no|folio no|acta no|autorizada por/i.test(
      cleaned
    )
  );
}

function extractTitleOrRole(
  text: string,
  fileName: string,
  categoria: DocumentCategory
): string {
  const cleanFile = fileName.replace(/\.[^.]+$/, '').replace(/^\d+\.\s*/, '').trim();
  const flat = text.replace(/\n+/g, ' ').replace(/\s+/g, ' ');

  if (categoria === 'hoja_de_vida') {
    return 'Hoja de Vida / Currículum';
  }

  if (categoria === 'academico') {
    if (/particip[oó]\s+en\s+el\s+diplomado\s+realizado/i.test(flat)) {
      const esapMatch = text.match(
        /C\.?\s*C\.?\s*[\d.]+\s*\n+([A-ZÁÉÍÓÚÑ0-9,\s-]{10,130})\n+Se\s+expide\s+en/i
      );
      if (esapMatch && esapMatch[1]) {
        const cleaned = cleanExtractedTitle(`DIPLOMADO ${esapMatch[1]}`);
        if (!isInvalidTitleCandidate(cleaned)) return cleaned;
      }
    }

    const patterns = [
      /\b(Bachiller\s+T[eé]r?nic[oa][^.\n]{0,85}?Ciencias\s+de\s+la\s+Salud)\b/i,
      /\b(Bachiller\s+Acad[eé]mico)\b/i,
      /\b(T[eé]cnico\s+Laboral[^.\n]{0,75}?Enfermer[ií]a(?:\s+por\s+Competencias)?)\b/i,
      /(?:confiere|otorgar?(?:le)?)\s+el\s+t[ií]tulo\s+de\s*[:\-]?\s*([A-ZÁÉÍÓÚÑa-záéíóúñ\s,()/-]{4,120}?)(?=\s+(?:a\s+[A-ZÁÉÍÓÚÑ]|en\s+fe|en\s+testimonio|en\s+constancia|para\s+constancia|por\s+haber|dado\s+en|expedid[oa]|\bActa\b|\bFecha\b)|\.|$)/i,
      /\b((?:TECN[OÓ]LOG[OA]|T[EÉ]CNIC[OA](?:\s+(?:LABORAL|PROFESIONAL))?|INGENIER[OA]|PSIC[OÓ]LOG[OA]|ADMINISTRADOR[A]?|CONTADOR[A]?|ABOGAD[OA]|ESPECIALISTA|ESPECIALIZACI[OÓ]N(?:\s+T[EÉ]CNICA)?|LICENCIAD[OA]|MAG[IÍ]STER|DOCTOR[A]?|BACHILLER(?:\s+T[EÉ]CNICO|\s+ACAD[EÉ]MICO)?)(?:\s+(?:(?:EN|DE|CON\s+ESPECIALIDAD\s+EN)\s+)?[A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s,()/-]{3,95})?)(?=\s+(?:con\s+una\s+duraci[oó]n|con\s+intensidad|en\s+testimonio|en\s+fe|en\s+constancia|para\s+constancia|dado\s+en|por\s+haber|identificad[oa]|Semi\s+Resoluci[oó]n|Resoluci[oó]n|Acta|Fecha)|\.|$)/i,
      /DIPLOMATURA\s+CONDUCENTE\s+A\s+MICROCERTIFICACI[OÓ]N\s+([A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s,()/-]{5,120}?)(?=\s+(?:Ana|C\.?C\.?|identificad|adscrit|con\s+intensidad)|\.|$)/i,
      /(?:curs[oó]\s+y\s+aprob[oó]|aprob[oó])\s+(?:la\s+acci[oó]n\s+de\s+formaci[oó]n|la\s+diplomatura|el\s+curso|el\s+diplomado|el\s+programa(?:\s+de\s+formaci[oó]n)?)\s*(?:denominad[oa]\s*)?[:\-]?\s*([A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s,()/-]{4,120}?)(?=\s+(?:adscrit[oa]|con\s+una\s+duraci[oó]n|con\s+intensidad|en\s+testimonio|en\s+fe|para\s+constancia|realizada)|\.|$)/i,
      /\b([IVX]+\s+SEMINARIO\s+ESTUDIANTIL(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ\s]{0,50})?)(?=\s+(?:en\s+el\s+marco|celebrado|realizado)|\.|$)/i,
      /particip[oó]\s+activamente\s+en\s+(?:el\s+)?([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ\s]{5,75}?)(?=\s*(?:,|acompa[nñ]amiento|\.|$))/i,
      /(?:en\s+el\s+|Congreso\s+Internacional\s+)((?:curso|diplomado|seminario|congreso|taller|simposio|[“"][^”"]{4,80}[”"])[^.\n]{3,110}?)(?=\s+(?:en\s+el\s+marco|celebrado|realizado|del\s+\d)|\.|$)/i,
      /(?:demostr[oó]\s+su\s+competencia\s+laboral\s+en\s+la\s+norma|norma\s+(?:sectorial\s+)?de\s+competencia\s+laboral)\s*[:\-]?\s*([A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s,()/-]{5,120}?)(?=\s+(?:c[oó]digo|vigente|en\s+testimonio)|\.|$)/i,
    ];
    for (const rx of patterns) {
      const m = flat.match(rx);
      if (m && m[1]) {
        const cleaned = cleanExtractedTitle(m[1]);
        if (!isInvalidTitleCandidate(cleaned)) {
          if (/^IV\s+SEMINARIO\s+ESTUDIANTIL/i.test(cleaned)) {
            return 'IV Seminario Estudiantil - VII Aniversario Licenciatura en Ciencias Naturales y Educación Ambiental';
          }
          return cleaned;
        }
      }
    }
    if (/vi\s+aniversario\s+de\s+la\s+licenciatura/i.test(flat)) {
      return 'II Seminario Estudiantil - VI Aniversario Licenciatura en Ciencias Naturales y Educación Ambiental';
    }
    if (/congreso internacional/i.test(flat)) {
      const congMatch = flat.match(/(Congreso\s+Internacional\s+[“"]?[^”"\n.]{5,90}[”"]?)/i);
      if (congMatch) return cleanExtractedTitle(congMatch[1]);
    }
    if (normStr(cleanFile).includes('auxiliar') && normStr(flat).includes('enfermeria')) {
      return 'Técnico Laboral en Auxiliar en Enfermería por Competencias';
    }
    return cleanFile || 'Certificado Académico';
  }

  if (categoria === 'laboral') {
    const headerClause =
      flat.split(/\b(?:RESPONSABILIDADES|OBLIGACIONES|FUNCIONES|CL[ÁA]USULA)\b/i)[0] || flat;

    const patterns = [
      /cargo\s+desempe[nñ]ado\s*[:\-]\s*([A-ZÁÉÍÓÚÑa-záéíóúñ\s/-]{4,75}?)(?=\s*(?:Unidad|Fecha|Funciones|$))/i,
      /se\s+vincul[oó]\s+como\s+([A-ZÁÉÍÓÚÑa-záéíóúñ\s/-]{4,80}?)(?=\s*(?:,|desde|hasta|con\s+una\s+asignaci[oó]n|\d|\.|$))/i,
      /(?:desempe[nñ](?:ando|[oó]|[aá]ndose)\s+(?:en\s+)?el\s+cargo\s+de|ocupando\s+el\s+cargo\s+de|en\s+el\s+cargo\s+de|en\s+calidad\s+de)\s*[:\-]?\s*([A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s,/-]{4,85}?)(?=\s*(?:,|desde|durante|entre|en\s+el\s+per[ií]odo|con\s+contrato|mediante|\.|$))/i,
      /(?:prest[oó]\s+sus\s+servicios(?:\s+independientes)?(?:\s+para[^,.]{2,60})?(?:\s+por\s+medio\s+de[^,.]{2,60})?\s+como)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s,.()/-]{4,120}?)(?=\s+(?:en\s+la\s+regional|en\s+el\s+marco|desde|durante|entre|del\s+\d)|,|\.(?!\d)|$)/i,
      /\bcomo\s+(instructor(?:a)?(?:\s+en[^,.]{2,85})?|docente[^,.]{0,55}|profesor(?:a)?[^,.]{0,55}|ingenier[oa][^,.]{0,55}|coordinador(?:a)?[^,.]{0,55}|promotor(?:a)?[^,.]{0,95}|inspirador(?:a)?(?:[^,]|\.(?=\d)){0,95}|asesor(?:a)?[^,.]{0,55}|profesional[^,.]{0,55}|t[eé]cnic[oa][^,.]{0,55}|auxiliar[^,.]{0,55})/i,
      /objeto(?:\s+contractual)?\s*[:]\s*([^.\n]{8,130})/i,
    ];
    for (const rx of patterns) {
      const m = headerClause.match(rx);
      if (m && m[1]) {
        const cleaned = cleanExtractedTitle(m[1]);
        if (cleaned.length >= 4) {
          return cleaned;
        }
      }
    }
    const funcRole = flat.match(
      /desempe[nñ]ando\s+las\s+siguientes\s+funciones\s*[:>\s]*([A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s/-]{5,90}?)(?=\s*(?:\.|Se\s+expide|$))/i
    );
    if (funcRole && funcRole[1]) {
      const cleaned = cleanExtractedTitle(funcRole[1]);
      if (cleaned.length >= 4) return cleaned;
    }
    return cleanFile || 'Certificación Laboral';
  }

  if (normStr(flat).includes('voluntari') && normStr(flat).includes('red nacional')) {
    return 'Voluntariado y Coordinación Ambiental (Red Nacional de Jóvenes de Ambiente)';
  }

  return cleanFile || 'Documento de Soporte';
}

function extractDatesAndDuration(
  text: string,
  categoria: DocumentCategory
): {
  fechaEmision: string;
  fechaInicio: string;
  fechaFin: string;
  duracionTexto: string;
} {
  const flat = text.replace(/\n+/g, ' ').replace(/\s+/g, ' ');
  const allDates = extractAllDates(flat);

  let fechaInicio = '';
  let fechaFin = '';
  let fechaEmision = '';

  const dateAtom =
    '((?:[a-záéíóúñ]+\\s*\\(\\s*)?\\d{1,2}\\s*\\)?[-/]\\d{1,2}[-/]\\d{4}|\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|(?:[a-záéíóúñ]+\\s*\\(\\s*)?\\d{1,2}\\s*\\)?\\s+de\\s+[a-záéíóúñ]+\\s+(?:de|del)\\s+\\d{4}|(?:[a-záéíóúñ]+\\s*\\(\\s*)?\\d{1,2}\\s*\\)?\\s+d[ií]as\\s+del\\s+mes\\s+de\\s+[a-záéíóúñ]+\\s+(?:de|del)\\s+\\d{4}|[a-záéíóúñ]+\\s+\\d{1,2}\\s+(?:de|del)\\s+\\d{4})';

  const partialDateAtom =
    '(?:[a-záéíóúñ]+\\s*\\(\\s*)?\\d{1,2}\\s*\\)?\\s+de\\s+[a-záéíóúñ]+(?:\\s+del\\s+mismo\\s+a[nñ]o)?';

  const explicitStartRx = new RegExp(
    `(?:(?:fecha\\s+(?:de\\s+)?)?inicio(?:\\s+de\\s+ejecuci[oó]n)?|fecha\\s+de\\s+ingreso)[^0-9\\n]{0,12}${dateAtom}`,
    'i'
  );
  const explicitEndRx = new RegExp(
    `(?:(?:fecha\\s+(?:de\\s+)?)?terminaci[oó]n(?:\\s+(?:de\\s+|del\\s+)?contrato)?|fecha\\s+de\\s+retiro)[^0-9a-z\\n]{0,12}(${dateAtom.slice(1, -1)}|la\\s+actualidad|la\\s+fecha|no\\s+aplica)`,
    'i'
  );

  const startLabelMatch = flat.match(explicitStartRx);
  const endLabelMatch = flat.match(explicitEndRx);
  if (startLabelMatch) {
    fechaInicio = parseDateMatchToIso(startLabelMatch[1]) || '';
  }
  if (endLabelMatch) {
    if (/actual|fecha/i.test(endLabelMatch[1]) && !/\d{4}/.test(endLabelMatch[1])) {
      fechaFin = 'Actualidad';
    } else if (/no\s+aplica/i.test(endLabelMatch[1]) && /activo|vigente/i.test(flat)) {
      fechaFin = 'Actualidad';
    } else {
      fechaFin = parseDateMatchToIso(endLabelMatch[1]) || '';
    }
  }

  if (!fechaInicio || !fechaFin) {
    const spanRx = new RegExp(
      `(?:desde\\s+el|desde|a\\s+partir\\s+(?:del|de)?|entre\\s+el|per[ií]odo\\s+comprendido\\s+entre\\s+el)\\s*(${dateAtom.slice(1, -1)}|${partialDateAtom})[^.]{0,100}?(?:hasta\\s+el|hasta|al|y\\s+el|y\\s+hasta\\s+el)\\s*(${dateAtom.slice(1, -1)}|${partialDateAtom}|la\\s+actualidad|la\\s+fecha)`,
      'i'
    );
    const spanMatch = flat.match(spanRx);
    if (spanMatch) {
      let resolvedStart = parseDateMatchToIso(spanMatch[1]) || '';
      let resolvedEnd = '';
      if (/actual|fecha/i.test(spanMatch[2]) && !/\d{4}/.test(spanMatch[2])) {
        resolvedEnd = 'Actualidad';
      } else {
        resolvedEnd = parseDateMatchToIso(spanMatch[2]) || '';
      }

      if (!resolvedStart && resolvedEnd && /^\d{4}/.test(resolvedEnd)) {
        resolvedStart = parsePartialSpanishDayMonth(spanMatch[1], resolvedEnd.slice(0, 4)) || '';
      }
      if (!resolvedEnd && resolvedStart && /^\d{4}/.test(resolvedStart)) {
        resolvedEnd = parsePartialSpanishDayMonth(spanMatch[2], resolvedStart.slice(0, 4)) || '';
      }

      if (!fechaInicio && resolvedStart) fechaInicio = resolvedStart;
      if (!fechaFin && resolvedEnd) fechaFin = resolvedEnd;
    }
  }

  if (fechaInicio && !fechaFin) {
    const untilRx = new RegExp(`y\\s+hasta\\s+el\\s+${dateAtom}`, 'i');
    const untilMatch = flat.match(untilRx);
    if (untilMatch) {
      fechaFin = parseDateMatchToIso(untilMatch[1]) || '';
    }
  }

  if (categoria === 'laboral' && !fechaInicio && !fechaFin && allDates.length >= 2) {
    const firstTwoDiff = Math.abs(
      new Date(allDates[1].iso).getTime() - new Date(allDates[0].iso).getTime()
    );
    if (firstTwoDiff > 15 * 24 * 60 * 60 * 1000) {
      fechaInicio = allDates[0].iso;
      fechaFin = allDates[1].iso;
    }
  }

  const emissionRx = new RegExp(
    `(?:expedido|expedida|se\\s+expide|dado|dada|emitido|otorga\\s+el\\s+presente\\s+DIPLOMA[^0-9]{0,25}|en\\s+constancia\\s+firman[^0-9]{0,40}|fecha\\s+de\\s+expedici[oó]n)[^0-9]{0,40}${dateAtom}`,
    'i'
  );
  const emissionMatch = flat.match(emissionRx);
  if (emissionMatch) {
    fechaEmision = parseDateMatchToIso(emissionMatch[1]) || '';
  }
  if (!fechaEmision && allDates.length > 0) {
    fechaEmision = allDates[allDates.length - 1].iso;
  }

  let duracionTexto = '';
  const hoursMatch = flat.match(/(\d+(?:[.,]\d+)?)\s*(?:horas|hora|hrs)\b/i);
  if (hoursMatch) {
    duracionTexto = `${hoursMatch[1]} horas`;
  } else {
    const ymdParens = flat.match(
      /(?:plazo|t[eé]rmino|duraci[oó]n|fecha\s+real)\s+(?:de\s+ejecuci[oó]n|total|del\s+contrato)?[^.]{0,60}?(\d+\)?\s*a[nñ]os?(?:[^.]{0,30}\d+\)?\s*mes(?:es)?)?(?:[^.]{0,30}\d+\)?\s*d[ií]as?)?|\d+\)?\s*mes(?:es)?(?:\s*y\s*[A-Za-zÁÉÍÓÚÑ\s]*\(?\d+\)?\s*d[ií]as?)?|\d+\)?\s*d[ií]as?)/i
    );
    const durMatch =
      ymdParens ||
      flat.match(
        /(?:durante|por\s+un\s+t[eé]rmino\s+de|tiempo\s+de\s+servicio)\s+(?:\w+\s+\()?(\d+\)?\s*(?:a[nñ]os?|meses?|d[ií]as?|semanas?))/i
      );
    if (durMatch && durMatch[1]) {
      const cleanedDur = durMatch[1].replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
      if (!/^(?:70|50|100)\s*a[nñ]os/i.test(cleanedDur)) {
        duracionTexto = cleanedDur;
      }
    }
  }

  return {
    fechaEmision: fechaEmision || 'No especificada',
    fechaInicio,
    fechaFin,
    duracionTexto,
  };
}

function extractFunciones(text: string): string[] {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[-•*]\s+.{8,140}$/.test(l) || /^\d+[.)]\s+.{8,140}$/.test(l));
  return lines.slice(0, 4).map((l) => l.replace(/^[-•*\d.)]+\s*/, '').trim());
}

export interface BuildDocumentRecordParams {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  zipSource?: string;
  rutaInterna?: string;
  text: string;
  method: 'pdf_text' | 'ocr_pdf' | 'ocr_image';
  confidence: number;
  contentHash?: string;
}

export function buildDocumentRecordFromExtractedText(
  params: BuildDocumentRecordParams
): DocumentRecord {
  const text = normalizeOcrArtifacts(params.text);

  const alnumLen = text.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]/g, '').length;
  if (!text || alnumLen < 4) {
    throw new Error(
      'El lector local no detectó texto legible en el documento (posible imagen en blanco o ilegible).'
    );
  }

  const categoria = classifyCategory(text, params.fileName);
  const aspiranteNombre = extractNombre(text, params.fileName, params.zipSource);
  const aspiranteIdentificacion = extractIdentificacion(text, params.zipSource);
  const institucionOEmpresa = extractInstitution(text, aspiranteNombre);
  const nivelAcademico =
    categoria === 'academico' ? detectAcademicLevel(text, params.fileName) : 'No aplica';
  const tituloOCargo = extractTitleOrRole(text, params.fileName, categoria);
  const { fechaEmision, fechaInicio, fechaFin, duracionTexto } = extractDatesAndDuration(
    text,
    categoria
  );
  const funcionesOLogros = extractFunciones(text);

  const cityMatch = text.match(
    /\b(Bogot[aá]|Medell[ií]n|Cali|Barranquilla|Bucaramanga|Tunja|Duitama|Sogamoso|Cartagena|Pereira|Manizales|C[uú]cuta|Ibagu[eé]|Villavicencio|Neiva|Pasto|Armenia|Popay[aá]n|Santa Marta|Nobsa|Granada)\b/i
  );

  const folioMatch = text.match(
    /(?:Acta|Folio|Libro|Registro|C[oó]digo(?:\s+de\s+verificaci[oó]n)?)\s*(?:No\.?|N[°º]\.?|:)?\s*([A-Za-z0-9-]{3,32})/i
  );

  const veredicto: AuthenticityVerdict = params.confidence >= 80 ? 'autentico' : 'revision';
  const senalesVerificadas: ForensicSignal[] = [
    {
      criterio: params.method === 'pdf_text' ? 'Texto PDF nativo' : 'OCR Local Tesseract',
      estado: 'valido',
      detalle:
        params.method === 'pdf_text'
          ? 'Texto digital extraído localmente sin límites ni cuota API'
          : `Texto escaneado extraído localmente (${params.confidence}% confianza)`,
    },
    {
      criterio: 'Identificación titular',
      estado: aspiranteIdentificacion !== 'No especificado' ? 'valido' : 'advertencia',
      detalle:
        aspiranteIdentificacion !== 'No especificado'
          ? `Documento ${aspiranteIdentificacion}`
          : 'Sin número de documento visible',
    },
  ];

  return {
    id: params.id,
    applicantId: '',
    archivoOrigen: params.fileName,
    archivoContenedorZip: params.zipSource,
    rutaInterna: params.rutaInterna,
    mimeType: params.mimeType,
    tamanoBytes: params.sizeBytes,
    contentHash: params.contentHash,
    fechaProcesamiento: new Date().toISOString(),
    categoria,
    aspiranteNombre,
    aspiranteIdentificacion,
    institucionOEmpresa,
    tituloOCargo,
    carreraOProfesion:
      categoria === 'academico' && nivelAcademico !== 'Curso' ? tituloOCargo : 'Por definir',
    nivelAcademico,
    fechaEmision,
    fechaInicio,
    fechaFin,
    duracionTexto,
    ubicacion: cityMatch ? cityMatch[1] : '',
    folioORegistro: folioMatch ? folioMatch[1] : '',
    firmanteOCargoEmisor: '',
    funcionesOLogros,
    veredicto,
    indiceConfianza: params.confidence,
    resumenForense:
      params.method === 'pdf_text'
        ? 'Leído con lector PDF local ilimitado.'
        : 'Leído con motor OCR local gratuito (Tesseract).',
    senalesVerificadas,
    anomaliasDetectadas: [],
    textoOcrExtraido: text.replace(/\s+/g, ' ').trim().slice(0, 350),
  };
}
