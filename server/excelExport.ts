import ExcelJS from 'exceljs';
import type {
  ApplicantProfile,
  DocumentRecord,
  FailedDocumentRecord,
  PostuladoAreaRecord,
  PostuladoRegistro,
  ProfileMatchStatus,
  RequirementsProfile,
  VacancyApplicantLink,
  VacancyRecord,
} from '../src/types/documents.ts';
import {
  formatShortDateCo,
  matchAreaToVacanciesAndApplicants,
} from '../src/utils/postuladosUtils.ts';
import { evaluateApplicantAgainstVacancy } from '../src/utils/vacancyUtils.ts';
import {
  categorizeApplicantDocuments,
  classifyLaborExperience,
  computeDurationYMD,
  EDUCATION_LEVEL_LABEL,
  extractCourseHoursNumber,
  formatDisplayDate,
  getCourseTypeLabel,
  isAvaCourseDocument,
  isCompetencyStandardDocument,
  parseFlexibleDateUTC,
  sumDurationsYMD,
  type DurationYMD,
} from '../src/utils/dossierClassification.ts';

const MATCH_LABELS: Record<ProfileMatchStatus, string> = {
  cumple: 'CUMPLE PERFIL',
  parcial: 'CUMPLE PARCIALMENTE',
  no_cumple: 'NO CUMPLE',
  sin_perfil: 'Por evaluar',
};

const FAILED_REASON_LABELS: Record<FailedDocumentRecord['motivo'], string> = {
  formato_no_compatible: 'Formato no compatible',
  archivo_vacio_o_danado: 'Archivo vacío o dañado',
  error_ocr: 'Error de lectura OCR',
  cuota_api: 'Detenido por límite de cuota API',
  omitido_lote: 'Omitido en lote',
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF334155' } },
  bottom: { style: 'thin', color: { argb: 'FF334155' } },
  right: { style: 'thin', color: { argb: 'FF334155' } },
};

function makeUniqueSheetName(rawName: string, usedLower: Set<string>, fallbackIndex: number): string {
  // Excel sheet names: max 31 chars, cannot contain \ / ? * [ ] :
  const sanitized = (rawName || '')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const base = sanitized || `Aspirante ${fallbackIndex}`;
  let candidate = base.slice(0, 31).trim();
  if (!usedLower.has(candidate.toLowerCase())) {
    usedLower.add(candidate.toLowerCase());
    return candidate;
  }

  let suffixNum = 2;
  while (suffixNum < 1000) {
    const suffix = ` (${suffixNum})`;
    const cutLen = Math.max(1, 31 - suffix.length);
    candidate = `${base.slice(0, cutLen).trim()}${suffix}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    suffixNum += 1;
  }
  const emergency = `Aspirante_${fallbackIndex}`.slice(0, 31);
  usedLower.add(emergency.toLowerCase());
  return emergency;
}

function cleanText(val?: string, fallback = ''): string {
  if (!val) return fallback;
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower === 'no especificado' ||
    lower === 'no especificada' ||
    lower === 'no aplica'
  ) {
    return fallback;
  }
  return trimmed;
}

function displayCourseTitle(doc: DocumentRecord): string {
  const raw = cleanText(doc.tituloOCargo);
  if (!raw || raw.toLowerCase() === 'curso') {
    const cleanFile = doc.archivoOrigen.replace(/\.[^.]+$/, '').replace(/^\d+\.\s*/, '');
    return cleanFile || cleanText(doc.carreraOProfesion, 'Curso / Capacitación');
  }
  return raw;
}

function computeCompetencyVigencia(doc: DocumentRecord): string {
  const textNorm = `${doc.textoOcrExtraido || ''} ${doc.resumenForense || ''}`.toLowerCase();
  if (textNorm.includes('no vigente') || textNorm.includes('vencid')) {
    return 'NO';
  }
  const emission = parseFlexibleDateUTC(doc.fechaEmision);
  if (emission) {
    // Colombian SENA NCL certificates are typically valid 3 years from issue
    const threeYearsMs = 3 * 365.25 * 24 * 60 * 60 * 1000;
    return Date.now() - emission.getTime() <= threeYearsMs ? 'SI (Vigente)' : 'Vencida (>3 años)';
  }
  if (textNorm.includes('vigente')) return 'SI';
  return 'Por verificar';
}

function buildDetailedObservation(
  applicant: ApplicantProfile,
  requirementsProfile?: RequirementsProfile,
  counts?: {
    formalCount: number;
    courseCount: number;
    docenteTotal: DurationYMD;
    senaTotal: DurationYMD;
    tecnicaTotal: DurationYMD;
    normasCount: number;
    otrosCount: number;
  }
): string {
  const parts: string[] = [];

  if (requirementsProfile?.activo && applicant.evaluacionPerfil) {
    const ev = applicant.evaluacionPerfil;
    parts.push(`${MATCH_LABELS[ev.estado]} (${ev.puntaje}%): ${ev.observacionResumen}`);
    const details = ev.criterios.map((c) => `${c.cumple ? '✓' : '✗'} ${c.criterio}: ${c.detalle}`);
    if (details.length > 0) parts.push(details.join(' | '));
  } else {
    parts.push(
      `Revisión documental de ${applicant.totalDocumentos} soporte(s). Nivel máximo: ${applicant.nivelAcademicoMaximo} (${applicant.profesionPrincipal}).`
    );
  }

  if (counts) {
    const summaryBits: string[] = [];
    if (counts.formalCount > 0) summaryBits.push(`${counts.formalCount} título(s) formal(es)`);
    if (counts.courseCount > 0) summaryBits.push(`${counts.courseCount} curso(s)`);
    if (counts.docenteTotal.totalDays > 0) {
      summaryBits.push(`Exp. Docente: ${counts.docenteTotal.formatted}`);
    }
    if (counts.senaTotal.totalDays > 0) {
      summaryBits.push(`Exp. Instrucción SENA: ${counts.senaTotal.formatted}`);
    }
    if (counts.tecnicaTotal.totalDays > 0) {
      summaryBits.push(`Exp. Técnica: ${counts.tecnicaTotal.formatted}`);
    }
    if (counts.normasCount > 0) {
      summaryBits.push(`${counts.normasCount} norma(s) de competencia`);
    }
    if (summaryBits.length > 0) {
      parts.push(`Soportes consolidados: ${summaryBits.join(' · ')}.`);
    }
  }

  return parts.join(' ');
}

function styleCell(
  cell: ExcelJS.Cell,
  options: {
    bold?: boolean;
    size?: number;
    color?: string;
    fill?: string;
    align?: 'left' | 'center' | 'right';
    wrapText?: boolean;
    border?: boolean;
  }
): void {
  cell.font = {
    name: 'Calibri',
    size: options.size ?? 10,
    bold: options.bold ?? false,
    color: { argb: options.color ?? 'FF0F172A' },
  };
  if (options.fill) {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: options.fill },
    };
  }
  cell.alignment = {
    horizontal: options.align ?? 'left',
    vertical: 'middle',
    wrapText: options.wrapText ?? true,
  };
  if (options.border !== false) {
    cell.border = THIN_BORDER;
  }
}

function estimateRowHeight(values: string[], colWidths: number[], baseHeight = 20): number {
  let maxLines = 1;
  for (let i = 0; i < values.length; i++) {
    const text = values[i] || '';
    if (!text) continue;
    const width = Math.max(8, (colWidths[i] || 15) - 2);
    const explicitLines = text.split('\n');
    let lineCount = 0;
    for (const line of explicitLines) {
      lineCount += Math.max(1, Math.ceil(line.length / width));
    }
    if (lineCount > maxLines) maxLines = lineCount;
  }
  return Math.max(baseHeight, maxLines * 14 + 6);
}

export async function buildApplicantsWorkbookBuffer(
  applicants: ApplicantProfile[],
  _documents: DocumentRecord[],
  requirementsProfile?: RequirementsProfile,
  failedDocuments: FailedDocumentRecord[] = [],
  vacancies: VacancyRecord[] = [],
  vacancyLinks: VacancyApplicantLink[] = [],
  postulados: PostuladoAreaRecord[] = [],
  postuladosRegistros: PostuladoRegistro[] = []
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Base de Aspirantes Banco de Instructores';
  wb.created = new Date();

  const usedSheetNames = new Set<string>();

  if (vacancies.length > 0) {
    const vacSheet = wb.addWorksheet('Vacantes_Banco');
    usedSheetNames.add('vacantes_banco');
    const vacHeaders = [
      'CÓDIGO',
      'TÍTULO DE LA NECESIDAD',
      'NOMBRE DEL PROGRAMA',
      'Educacion',
      'Experiencia',
      'ESTADO',
      'TIPO DE FORMACIÓN',
      'FECHA DE PUBLICACIÓN',
      'INSTRUCTORES REQUERIDOS',
      'NÚMERO DE INSCRITOS',
      'PERFILES QUE CUMPLEN',
      'TIPO DE NECESIDAD',
      'ASPIRANTES VINCULADOS',
    ];
    const vacWidths = [16, 36, 32, 26, 20, 12, 28, 22, 14, 14, 14, 18, 42];
    vacWidths.forEach((w, i) => {
      vacSheet.getColumn(i + 1).width = w;
    });
    const headerRow = vacSheet.getRow(1);
    headerRow.height = 24;
    vacHeaders.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      styleCell(cell, {
        bold: true,
        size: 10,
        color: 'FFFFFFFF',
        fill: 'FF0B479D',
        align: 'center',
      });
    });

    const applicantMap = new Map(applicants.map((a) => [a.id, a]));
    vacancies.forEach((v, rIdx) => {
      const linked = vacancyLinks
        .filter((l) => l.vacancyId === v.id)
        .map((l) => applicantMap.get(l.applicantId))
        .filter((a): a is ApplicantProfile => Boolean(a));
      const compatCount = applicants.filter(
        (a) => evaluateApplicantAgainstVacancy(a, v).estado === 'cumple'
      ).length;

      const rowVals = [
        v.codigo,
        v.titulo,
        v.programa,
        v.educacion || '',
        v.experiencia || '',
        v.estado,
        v.tipoFormacion,
        v.fechaPublicacion,
        String(v.instructoresRequeridos),
        String(v.numeroInscritos),
        String(compatCount),
        v.tipoNecesidad,
        linked.map((a) => `${a.nombreCompleto} (${a.identificacion})`).join(' | '),
      ];
      const row = vacSheet.getRow(rIdx + 2);
      rowVals.forEach((val, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        cell.value = val;
        styleCell(cell, {
          size: 9.5,
          align: cIdx >= 8 && cIdx <= 10 ? 'center' : 'left',
        });
      });
      row.height = estimateRowHeight(rowVals, vacWidths, 20);
    });
    vacSheet.views = [{ state: 'frozen', ySplit: 1 }];
  }

  if (postuladosRegistros.length > 0) {
    const regSheet = wb.addWorksheet('Aspirantes_Postulados');
    usedSheetNames.add('aspirantes_postulados');
    const headers = [
      'Id Inscripción',
      'Código Contratación',
      'Programa',
      'Competencia Laboral',
      'Nivel Educación',
      'Tipo de Formación',
      'Identificación',
      'Nombre',
      'Correo',
      'Celular',
      'Departamento',
      'Municipio',
      'Estado',
      'Fecha Inscripción',
    ];
    const widths = [18, 18, 38, 42, 24, 30, 16, 30, 28, 16, 18, 18, 12, 16];
    widths.forEach((w, i) => {
      regSheet.getColumn(i + 1).width = w;
    });
    const hRow = regSheet.getRow(1);
    hRow.height = 24;
    headers.forEach((h, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = h;
      styleCell(cell, {
        bold: true,
        size: 10,
        color: 'FFFFFFFF',
        fill: 'FF0B479D',
        align: 'center',
      });
    });

    postuladosRegistros.forEach((r, idx) => {
      const row = regSheet.getRow(idx + 2);
      const vals = [
        r.idInscripcion,
        r.codigoContratacion,
        r.programa,
        r.competenciaLaboral,
        r.nivelEducacion,
        r.tipoFormacion,
        r.identificacion,
        r.nombre,
        r.correo,
        r.celular,
        r.departamento,
        r.municipio,
        r.estado,
        formatShortDateCo(r.fechaCreacion),
      ];
      vals.forEach((val, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        cell.value = val;
        styleCell(cell, {
          size: 9.5,
          align: cIdx === 0 || cIdx === 1 || cIdx === 6 || cIdx === 12 || cIdx === 13 ? 'center' : 'left',
        });
      });
      row.height = 20;
    });
    regSheet.views = [{ state: 'frozen', ySplit: 1 }];
  } else if (postulados.length > 0) {
    const postSheet = wb.addWorksheet('Postulados_Areas');
    usedSheetNames.add('postulados_areas');
    const postHeaders = [
      'Etiquetas de fila',
      'Suma de NÚMERO DE INSCRITOS',
      'Participación (%)',
      'Vacantes Relacionadas',
      'Aspirantes en Banco',
      'Origen',
      'Archivo Origen',
    ];
    const postWidths = [34, 26, 18, 22, 20, 16, 28];
    postWidths.forEach((w, i) => {
      postSheet.getColumn(i + 1).width = w;
    });
    const pHeaderRow = postSheet.getRow(1);
    pHeaderRow.height = 24;
    postHeaders.forEach((h, i) => {
      const cell = pHeaderRow.getCell(i + 1);
      cell.value = h;
      styleCell(cell, {
        bold: true,
        size: 10,
        color: 'FFFFFFFF',
        fill: 'FF0B479D',
        align: 'center',
      });
    });

    const totalInscritos = postulados.reduce((acc, p) => acc + p.numeroInscritos, 0);
    postulados.forEach((p, idx) => {
      const { matchedVacancies, matchedApplicants } = matchAreaToVacanciesAndApplicants(
        p.etiqueta,
        vacancies,
        applicants
      );
      const pct = totalInscritos > 0 ? `${((p.numeroInscritos / totalInscritos) * 100).toFixed(1)}%` : '0.0%';
      const row = postSheet.getRow(idx + 2);
      const vals = [
        p.etiqueta,
        String(p.numeroInscritos),
        pct,
        String(matchedVacancies.length),
        String(matchedApplicants.length),
        p.origen === 'drive' ? 'Google Drive' : p.origen === 'excel' ? 'Excel manual' : 'Manual',
        p.archivoOrigen || '',
      ];
      vals.forEach((val, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        cell.value = val;
        styleCell(cell, {
          size: 9.5,
          align: cIdx >= 1 && cIdx <= 4 ? 'center' : 'left',
        });
      });
      row.height = 20;
    });

    const totalRow = postSheet.getRow(postulados.length + 2);
    const totalVals = [
      'Total general',
      String(totalInscritos),
      '100.0%',
      String(vacancies.length),
      String(applicants.length),
      '',
      '',
    ];
    totalVals.forEach((val, cIdx) => {
      const cell = totalRow.getCell(cIdx + 1);
      cell.value = val;
      styleCell(cell, {
        bold: true,
        size: 10,
        fill: 'FFEAF1FB',
        align: cIdx >= 1 && cIdx <= 4 ? 'center' : 'left',
      });
    });
    totalRow.height = 22;
    postSheet.views = [{ state: 'frozen', ySplit: 1 }];
  }

  if (applicants.length === 0) {
    const ws = wb.addWorksheet('Sin_Aspirantes');
    ws.getCell('A1').value = 'No hay aspirantes procesados en la base de datos.';
    styleCell(ws.getCell('A1'), { bold: true, size: 12, border: false });
    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  // 30 columns across the 7 requested matrix sections:
  // A-D (1-4):   EDUCACIÓN FORMAL (Estudios, Título, Institución, Fecha)
  // E-I (5-9):   CURSOS / CAPACITACIONES (Curso, Duración Horas, Fecha, Tipo, Institución)
  // J-N (10-14): Experiencia Docente (Institución, Observación, Inicio, Fin, Duración)
  // O-S (15-19): Experiencia Instrucción SENA (Centro/Regional, Observación, Inicio, Fin, Duración)
  // T-X (20-24): Experiencia Técnica (Lugar/Empresa, Observación, Inicio, Fin, Duración)
  // Y-AA (25-27):Certificado de Normas de Competencias (Norma, Entidad / Fecha, Vigente)
  // AB-AD (28-30):Otros (Tipo / Documento, Institución / Detalle, Fecha)
  const colWidths = [
    // A-D: Educación Formal
    16, 32, 30, 13,
    // E-I: Cursos / Capacitación
    32, 16, 13, 18, 28,
    // J-N: Experiencia Docente
    26, 26, 13, 13, 24,
    // O-S: Experiencia Instrucción SENA
    26, 26, 13, 13, 24,
    // T-X: Experiencia Técnica
    26, 26, 13, 13, 24,
    // Y-AA: Normas de Competencias
    32, 24, 14,
    // AB-AD: Otros
    24, 28, 13,
  ];

  applicants.forEach((applicant, idx) => {
    const sheetName = makeUniqueSheetName(applicant.nombreCompleto, usedSheetNames, idx + 1);
    const ws = wb.addWorksheet(sheetName, {
      pageSetup: {
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    colWidths.forEach((w, cIdx) => {
      ws.getColumn(cIdx + 1).width = w;
    });

    // Partition applicant documents into the 7 exact requested sections
    const categorized = categorizeApplicantDocuments(applicant.documentos);

    const competencyDocs: DocumentRecord[] = [];
    const formalEdu: Array<{ doc: DocumentRecord; levelLabel: string }> = [];
    const courses: DocumentRecord[] = [];
    const otrosDocs: DocumentRecord[] = [];

    for (const entry of categorized.educacion) {
      if (isCompetencyStandardDocument(entry.doc)) {
        competencyDocs.push(entry.doc);
      } else {
        formalEdu.push({
          doc: entry.doc,
          levelLabel: EDUCATION_LEVEL_LABEL[entry.level],
        });
      }
    }

    for (const c of categorized.capacitaciones) {
      if (isCompetencyStandardDocument(c)) {
        competencyDocs.push(c);
      } else {
        courses.push(c);
      }
    }

    for (const o of categorized.otros) {
      if (isCompetencyStandardDocument(o)) {
        competencyDocs.push(o);
      } else {
        otrosDocs.push(o);
      }
    }

    const docenteItems: Array<{ doc: DocumentRecord; duration: DurationYMD }> = [];
    const senaItems: Array<{ doc: DocumentRecord; duration: DurationYMD }> = [];
    const tecnicaItems: Array<{ doc: DocumentRecord; duration: DurationYMD }> = [];

    for (const lab of categorized.laboral) {
      if (isCompetencyStandardDocument(lab)) {
        competencyDocs.push(lab);
        continue;
      }
      const duration = computeDurationYMD(lab);
      const labType = classifyLaborExperience(lab);
      if (labType === 'instruccion_sena') {
        senaItems.push({ doc: lab, duration });
      } else if (labType === 'docente') {
        docenteItems.push({ doc: lab, duration });
      } else {
        tecnicaItems.push({ doc: lab, duration });
      }
    }

    const docenteTotal = sumDurationsYMD(docenteItems.map((i) => i.duration));
    const senaTotal = sumDurationsYMD(senaItems.map((i) => i.duration));
    const tecnicaTotal = sumDurationsYMD(tecnicaItems.map((i) => i.duration));
    const allLaborTotal = sumDurationsYMD([docenteTotal, senaTotal, tecnicaTotal]);

    const totalCourseHours = courses.reduce((sum, c) => sum + (extractCourseHoursNumber(c) ?? 0), 0);
    const hasAva = courses.some((c) => isAvaCourseDocument(c));

    const evalPerfil = applicant.evaluacionPerfil;
    const isProfileActive = Boolean(requirementsProfile?.activo);
    const expCriterion = evalPerfil?.criterios.find((c) =>
      c.criterio.toLowerCase().includes('experiencia')
    );

    const linkedVacancies = vacancyLinks
      .filter((l) => l.applicantId === applicant.id)
      .map((l) => vacancies.find((v) => v.id === l.vacancyId))
      .filter((v): v is VacancyRecord => Boolean(v));

    const linkedVacanciesText = linkedVacancies
      .map((v) => `${v.codigo} - ${v.titulo}`)
      .join(' | ');

    const convocatoriaText =
      linkedVacanciesText ||
      cleanText(requirementsProfile?.convocatoria) ||
      cleanText(requirementsProfile?.nombreCargo) ||
      'Convocatoria General / Sin especificar';
    const perfilText =
      cleanText(requirementsProfile?.nombreCargo) ||
      linkedVacancies[0]?.titulo ||
      cleanText(applicant.profesionPrincipal, 'Sin definir');

    const calificacionText = isProfileActive && evalPerfil
      ? `${MATCH_LABELS[evalPerfil.estado]} (${evalPerfil.puntaje}%)`
      : `Revisado (${applicant.totalDocumentos} documento(s))`;

    const criterioSeleccionText = isProfileActive && evalPerfil
      ? MATCH_LABELS[evalPerfil.estado]
      : 'Sin perfil configurado';

    const observacionText = buildDetailedObservation(applicant, requirementsProfile, {
      formalCount: formalEdu.length,
      courseCount: courses.length,
      docenteTotal,
      senaTotal,
      tecnicaTotal,
      normasCount: competencyDocs.length,
      otrosCount: otrosDocs.length,
    });

    // =========================================================================
    // HEADER BLOCK (Rows 1–6) — Mirrored cleanly from user reference
    // =========================================================================
    const HEADER_LABEL_FILL = 'FFF1F5F9';

    // Row 1: ASPIRANTE:
    ws.mergeCells('B1:I1');
    ws.getCell('A1').value = 'ASPIRANTE:';
    ws.getCell('B1').value = applicant.nombreCompleto;
    for (let c = 1; c <= 9; c++) {
      styleCell(ws.getRow(1).getCell(c), {
        bold: c === 1 || c === 2,
        size: c === 2 ? 11 : 10,
        fill: c === 1 ? HEADER_LABEL_FILL : undefined,
      });
    }
    ws.getRow(1).height = 22;

    // Row 2: DOCUMENTO IDENTIDAD:
    ws.mergeCells('B2:I2');
    ws.getCell('A2').value = 'DOCUMENTO IDENTIDAD:';
    ws.getCell('B2').value = applicant.identificacion;
    for (let c = 1; c <= 9; c++) {
      styleCell(ws.getRow(2).getCell(c), {
        bold: c === 1,
        fill: c === 1 ? HEADER_LABEL_FILL : undefined,
      });
    }
    ws.getRow(2).height = 20;

    // Row 3: CONVOCATORIA: | ALTERNATIVA 1 | ALTERNATIVA 2
    ws.mergeCells('B3:I3');
    ws.mergeCells('J3:L3');
    ws.mergeCells('M3:O3');
    ws.getCell('A3').value = 'CONVOCATORIA:';
    ws.getCell('B3').value = convocatoriaText;
    ws.getCell('J3').value = 'ALTERNATIVA 1';
    ws.getCell('M3').value = 'ALTERNATIVA 2';
    for (let c = 1; c <= 15; c++) {
      styleCell(ws.getRow(3).getCell(c), {
        bold: c === 1 || c >= 10,
        align: c >= 10 ? 'center' : 'left',
        fill: c === 1 || c >= 10 ? HEADER_LABEL_FILL : undefined,
      });
    }
    ws.getRow(3).height = 20;

    // Row 4: PERFIL: | EXPERIENCIA LABORAL | total | cumple | nivel | CURSO AVA | SI/NO
    ws.mergeCells('B4:D4');
    ws.mergeCells('E4:F4');
    ws.mergeCells('G4:H4');
    ws.mergeCells('J4:L4');
    ws.mergeCells('M4:N4');
    ws.getCell('A4').value = 'PERFIL:';
    ws.getCell('B4').value = perfilText;
    ws.getCell('E4').value = 'EXPERIENCIA LABORAL:';
    ws.getCell('G4').value =
      allLaborTotal.totalDays > 0 ? allLaborTotal.formatted : applicant.experienciaTotalEstimada;
    ws.getCell('I4').value = isProfileActive && expCriterion
      ? expCriterion.cumple
        ? 'SI'
        : 'NO'
      : allLaborTotal.totalDays > 0
        ? 'SI'
        : 'NO';
    ws.getCell('J4').value = applicant.nivelAcademicoMaximo;
    ws.getCell('M4').value = 'CURSO AVA:';
    ws.getCell('O4').value = hasAva ? 'SI' : 'NO';

    for (let c = 1; c <= 15; c++) {
      const isLabel = c === 1 || c === 5 || c === 6 || c === 13 || c === 14;
      let cellFill = isLabel ? HEADER_LABEL_FILL : undefined;
      if (c === 9) {
        cellFill = ws.getCell('I4').value === 'SI' ? 'FFDCFCE7' : 'FFFEE2E2';
      }
      styleCell(ws.getRow(4).getCell(c), {
        bold: isLabel || c === 9 || c === 15,
        align: c === 9 || c === 15 ? 'center' : 'left',
        fill: cellFill,
      });
    }
    ws.getRow(4).height = 24;

    // Row 5: CALIFICACIÓN: | CRITERIO SELECCIÓN
    ws.mergeCells('B5:I5');
    ws.mergeCells('J5:L5');
    ws.mergeCells('M5:O5');
    ws.getCell('A5').value = 'CALIFICACIÓN:';
    ws.getCell('B5').value = calificacionText;
    ws.getCell('J5').value = 'CRITERIO SELECCIÓN:';
    ws.getCell('M5').value = criterioSeleccionText;

    let statusFill: string | undefined;
    let statusColor = 'FF0F172A';
    if (isProfileActive && evalPerfil) {
      if (evalPerfil.estado === 'cumple') {
        statusFill = 'FFDCFCE7';
        statusColor = 'FF166534';
      } else if (evalPerfil.estado === 'parcial') {
        statusFill = 'FFFEF3C7';
        statusColor = 'FF92400E';
      } else if (evalPerfil.estado === 'no_cumple') {
        statusFill = 'FFFEE2E2';
        statusColor = 'FF991B1B';
      }
    }
    for (let c = 1; c <= 15; c++) {
      const isLabel = c === 1 || (c >= 10 && c <= 12);
      const isStatus = c >= 13 || (c >= 2 && c <= 9 && isProfileActive);
      styleCell(ws.getRow(5).getCell(c), {
        bold: isLabel || isStatus,
        align: c >= 10 ? 'center' : 'left',
        fill: isLabel ? HEADER_LABEL_FILL : isStatus ? statusFill : undefined,
        color: isStatus ? statusColor : 'FF0F172A',
      });
    }
    ws.getRow(5).height = 22;

    // Row 6: OBSERVACIÓN:
    ws.mergeCells('B6:O6');
    ws.getCell('A6').value = 'OBSERVACIÓN:';
    ws.getCell('B6').value = observacionText;
    for (let c = 1; c <= 15; c++) {
      styleCell(ws.getRow(6).getCell(c), {
        bold: c === 1,
        fill: c === 1 ? HEADER_LABEL_FILL : undefined,
      });
    }
    const obsWidth = colWidths.slice(1, 15).reduce((a, b) => a + b, 0);
    ws.getRow(6).height = Math.max(28, Math.ceil(observacionText.length / Math.max(60, obsWidth - 4)) * 15 + 10);

    // =========================================================================
    // ROW 7: SECTION GROUP HEADERS | ROW 8: COLUMN SUBHEADERS
    // =========================================================================
    const sectionBlocks = [
      {
        startCol: 1,
        endCol: 4,
        title: 'EDUCACIÓN FORMAL',
        fill: 'FFE2E8F0',
        subheaders: ['Estudios', 'Título', 'Institución', 'Fecha'],
      },
      {
        startCol: 5,
        endCol: 9,
        title: 'CURSOS Y CAPACITACIONES',
        fill: 'FFDBEAFE',
        subheaders: ['Curso', 'Duración (Horas)', 'Fecha', 'Tipo', 'Institución'],
      },
      {
        startCol: 10,
        endCol: 14,
        title: 'Experiencia Docente (Años, Meses, Días)',
        fill: 'FFE0E7FF',
        subheaders: ['Institución', 'Observación / Cargo', 'Inicio', 'Fin', 'Duración (Años, Meses, Días)'],
      },
      {
        startCol: 15,
        endCol: 19,
        title: 'Experiencia Instrucción SENA (Años, Meses, Días)',
        fill: 'FFDCFCE7',
        subheaders: ['Centro / Regional SENA', 'Observación / Cargo', 'Inicio', 'Fin', 'Duración (Años, Meses, Días)'],
      },
      {
        startCol: 20,
        endCol: 24,
        title: 'Experiencia Técnica (Años, Meses, Días)',
        fill: 'FFFEF3C7',
        subheaders: ['Lugar / Empresa', 'Observación / Cargo', 'Inicio', 'Fin', 'Duración (Años, Meses, Días)'],
      },
      {
        startCol: 25,
        endCol: 27,
        title: 'CERTIFICADO DE NORMAS DE COMPETENCIAS',
        fill: 'FFF3E8FF',
        subheaders: ['Norma / Competencia', 'Entidad / Fecha', 'Vigente'],
      },
      {
        startCol: 28,
        endCol: 30,
        title: 'OTROS',
        fill: 'FFF1F5F9',
        subheaders: ['Documento / Tipo', 'Institución / Detalle', 'Fecha'],
      },
    ];

    const groupRow = ws.getRow(7);
    const subRow = ws.getRow(8);
    groupRow.height = 24;
    subRow.height = 24;

    for (const block of sectionBlocks) {
      ws.mergeCells(7, block.startCol, 7, block.endCol);
      groupRow.getCell(block.startCol).value = block.title;
      for (let c = block.startCol; c <= block.endCol; c++) {
        styleCell(groupRow.getCell(c), {
          bold: true,
          size: 10,
          align: 'center',
          fill: block.fill,
        });
        const subLabel = block.subheaders[c - block.startCol] || '';
        subRow.getCell(c).value = subLabel;
        styleCell(subRow.getCell(c), {
          bold: true,
          size: 10,
          align: 'center',
          fill: 'FFF8FAFC',
        });
      }
    }

    // =========================================================================
    // DATA ROWS (Row 9 .. 9 + matrixRowCount - 1)
    // =========================================================================
    const matrixRowCount = Math.max(
      10,
      formalEdu.length,
      courses.length,
      docenteItems.length,
      senaItems.length,
      tecnicaItems.length,
      competencyDocs.length,
      otrosDocs.length
    );

    const START_DATA_ROW = 9;
    const CENTER_COLS = new Set([1, 4, 6, 7, 8, 12, 13, 17, 18, 22, 23, 27, 30]);

    for (let r = 0; r < matrixRowCount; r++) {
      const rowValues: string[] = new Array(30).fill('');

      // 1. Educación Formal (cols 1..4)
      const edu = formalEdu[r];
      if (edu) {
        rowValues[0] = edu.levelLabel;
        rowValues[1] = cleanText(edu.doc.tituloOCargo, cleanText(edu.doc.carreraOProfesion, 'Título académico'));
        rowValues[2] = cleanText(edu.doc.institucionOEmpresa);
        rowValues[3] = formatDisplayDate(edu.doc.fechaEmision) || cleanText(edu.doc.fechaEmision);
      }

      // 2. Cursos y Capacitaciones (cols 5..9)
      const course = courses[r];
      if (course) {
        const hrsNum = extractCourseHoursNumber(course);
        rowValues[4] = displayCourseTitle(course);
        rowValues[5] = hrsNum !== null ? `${hrsNum} horas` : cleanText(course.duracionTexto, 'No especificada');
        rowValues[6] = formatDisplayDate(course.fechaEmision) || cleanText(course.fechaEmision);
        rowValues[7] = getCourseTypeLabel(course);
        rowValues[8] = cleanText(course.institucionOEmpresa);
      }

      // 3. Experiencia Docente (cols 10..14)
      const docItem = docenteItems[r];
      if (docItem) {
        rowValues[9] = cleanText(docItem.doc.institucionOEmpresa);
        rowValues[10] = cleanText(docItem.doc.tituloOCargo, 'Docente');
        rowValues[11] = formatDisplayDate(docItem.doc.fechaInicio) || cleanText(docItem.doc.fechaInicio);
        rowValues[12] = formatDisplayDate(docItem.doc.fechaFin) || cleanText(docItem.doc.fechaFin);
        rowValues[13] = docItem.duration.formatted;
      }

      // 4. Experiencia Instrucción SENA (cols 15..19)
      const senaItem = senaItems[r];
      if (senaItem) {
        rowValues[14] = cleanText(senaItem.doc.institucionOEmpresa, 'SENA');
        rowValues[15] = cleanText(senaItem.doc.tituloOCargo, 'Instructor SENA');
        rowValues[16] = formatDisplayDate(senaItem.doc.fechaInicio) || cleanText(senaItem.doc.fechaInicio);
        rowValues[17] = formatDisplayDate(senaItem.doc.fechaFin) || cleanText(senaItem.doc.fechaFin);
        rowValues[18] = senaItem.duration.formatted;
      }

      // 5. Experiencia Técnica (cols 20..24)
      const tecItem = tecnicaItems[r];
      if (tecItem) {
        rowValues[19] = cleanText(tecItem.doc.institucionOEmpresa);
        rowValues[20] = cleanText(tecItem.doc.tituloOCargo);
        rowValues[21] = formatDisplayDate(tecItem.doc.fechaInicio) || cleanText(tecItem.doc.fechaInicio);
        rowValues[22] = formatDisplayDate(tecItem.doc.fechaFin) || cleanText(tecItem.doc.fechaFin);
        rowValues[23] = tecItem.duration.formatted;
      }

      // 6. Certificado de Normas de Competencias (cols 25..27)
      const norma = competencyDocs[r];
      if (norma) {
        const datePart = formatDisplayDate(norma.fechaEmision) || cleanText(norma.fechaEmision);
        const entPart = cleanText(norma.institucionOEmpresa);
        rowValues[24] = cleanText(norma.tituloOCargo, norma.archivoOrigen);
        rowValues[25] = [entPart, datePart].filter(Boolean).join(' · ');
        rowValues[26] = computeCompetencyVigencia(norma);
      }

      // 7. Otros (cols 28..30)
      const otro = otrosDocs[r];
      if (otro) {
        rowValues[27] =
          otro.categoria === 'hoja_de_vida'
            ? 'Hoja de Vida / CV'
            : cleanText(otro.tituloOCargo, otro.archivoOrigen);
        rowValues[28] =
          cleanText(otro.institucionOEmpresa) ||
          cleanText(otro.folioORegistro) ||
          otro.archivoOrigen;
        rowValues[29] = formatDisplayDate(otro.fechaEmision) || cleanText(otro.fechaEmision);
      }

      const excelRow = ws.getRow(START_DATA_ROW + r);
      for (let c = 1; c <= 30; c++) {
        const cell = excelRow.getCell(c);
        cell.value = rowValues[c - 1];
        styleCell(cell, {
          size: 9.5,
          align: CENTER_COLS.has(c) ? 'center' : 'left',
        });
      }
      excelRow.height = estimateRowHeight(rowValues, colWidths, 20);
    }

    // =========================================================================
    // TOTAL ROW
    // =========================================================================
    const totalRowIndex = START_DATA_ROW + matrixRowCount;
    const totalRow = ws.getRow(totalRowIndex);
    totalRow.height = 24;

    ws.getCell(totalRowIndex, 1).value = 'TOTAL';
    ws.getCell(totalRowIndex, 2).value = `${formalEdu.length} título(s)`;
    ws.getCell(totalRowIndex, 5).value = `${courses.length} curso(s)`;
    ws.getCell(totalRowIndex, 6).value = `${totalCourseHours} horas`;
    ws.getCell(totalRowIndex, 10).value = `${docenteItems.length} cert.`;
    ws.getCell(totalRowIndex, 14).value = docenteTotal.formatted;
    ws.getCell(totalRowIndex, 15).value = `${senaItems.length} cert.`;
    ws.getCell(totalRowIndex, 19).value = senaTotal.formatted;
    ws.getCell(totalRowIndex, 20).value = `${tecnicaItems.length} cert.`;
    ws.getCell(totalRowIndex, 24).value = tecnicaTotal.formatted;
    ws.getCell(totalRowIndex, 25).value = `${competencyDocs.length} norma(s)`;
    ws.getCell(totalRowIndex, 28).value = `${otrosDocs.length} soporte(s)`;

    for (let c = 1; c <= 30; c++) {
      const isRedHighlight = c === 1 || c === 6 || c === 14 || c === 19 || c === 24;
      styleCell(totalRow.getCell(c), {
        bold: true,
        size: 10,
        align: c === 1 || c === 6 || c === 10 || c === 14 || c === 15 || c === 19 || c === 20 || c === 24 ? 'center' : 'left',
        color: isRedHighlight ? 'FFDC2626' : 'FF0F172A',
        fill: 'FFF8FAFC',
      });
    }

    // Optional traceability note if this applicant's ZIP package had unreadable files
    const applicantZips = new Set(
      applicant.documentos
        .map((d) => d.archivoContenedorZip)
        .filter((z): z is string => Boolean(z))
    );
    const relatedFailed = failedDocuments.filter(
      (f) => f.archivoContenedorZip && applicantZips.has(f.archivoContenedorZip)
    );
    if (relatedFailed.length > 0) {
      const noteRowIdx = totalRowIndex + 2;
      ws.mergeCells(noteRowIdx, 1, noteRowIdx, 15);
      const summary = relatedFailed
        .map((f) => `${f.archivoOrigen} (${FAILED_REASON_LABELS[f.motivo]})`)
        .join('; ');
      ws.getCell(noteRowIdx, 1).value = `Documentos no leídos en el paquete del aspirante: ${summary}`;
      styleCell(ws.getCell(noteRowIdx, 1), {
        bold: true,
        size: 9,
        color: 'FF92400E',
        fill: 'FFFEF3C7',
      });
      ws.getRow(noteRowIdx).height = 22;
    }

    ws.views = [{ state: 'frozen', ySplit: 8 }];
  });

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
