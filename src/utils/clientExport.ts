import * as XLSX from 'xlsx';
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
} from '../types/documents';
import {
  categorizeApplicantDocuments,
  classifyLaborExperience,
  computeDurationYMD,
  EDUCATION_LEVEL_LABEL,
  extractCourseHoursNumber,
  formatDisplayDate,
  getCourseTypeLabel,
  isCompetencyStandardDocument,
  sumDurationsYMD,
} from './dossierClassification';
import { formatShortDateCo, matchAreaToVacanciesAndApplicants } from './postuladosUtils';
import { evaluateApplicantAgainstVacancy } from './vacancyUtils';

const MATCH_LABELS: Record<ProfileMatchStatus, string> = {
  cumple: 'CUMPLE PERFIL',
  parcial: 'CUMPLE PARCIALMENTE',
  no_cumple: 'NO CUMPLE',
  sin_perfil: 'Por evaluar',
};

function makeUniqueSheetName(rawName: string, usedLower: Set<string>, fallbackIndex: number): string {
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
    candidate = `${base.slice(0, Math.max(1, 31 - suffix.length)).trim()}${suffix}`;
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

function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadClientWorkbookXlsx(
  applicants: ApplicantProfile[],
  _documents: DocumentRecord[],
  requirementsProfile: RequirementsProfile,
  failedDocuments: FailedDocumentRecord[],
  vacancies: VacancyRecord[] = [],
  vacancyLinks: VacancyApplicantLink[] = [],
  postulados: PostuladoAreaRecord[] = [],
  postuladosRegistros: PostuladoRegistro[] = []
): void {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  const vacancyMap = new Map(vacancies.map((v) => [v.id, v]));

  const summaryRows = applicants.map((a, idx) => {
    const linkedVacancies = vacancyLinks
      .filter((l) => l.applicantId === a.id)
      .map((l) => vacancyMap.get(l.vacancyId))
      .filter((v): v is VacancyRecord => Boolean(v))
      .map((v) => `${v.codigo} - ${v.titulo}`);

    return {
      'No.': idx + 1,
      Aspirante: a.nombreCompleto,
      Identificacion: a.identificacion,
      Profesion: a.profesionPrincipal,
      'Nivel Academico Maximo': a.nivelAcademicoMaximo,
      'Educacion Formal': a.documentosAcademicos,
      'Experiencia Laboral': a.experienciaTotalEstimada,
      'Vacantes Vinculadas': linkedVacancies.join(' | ') || 'Sin vincular',
      'Evaluacion Perfil': MATCH_LABELS[a.evaluacionPerfil?.estado || 'sin_perfil'],
      'Perfil Buscado': requirementsProfile.nombreCargo || 'Sin definir',
      'Total Documentos': a.totalDocumentos,
    };
  });

  const summarySheet = XLSX.utils.json_to_sheet(
    summaryRows.length > 0 ? summaryRows : [{ Mensaje: 'Sin aspirantes registrados' }]
  );
  usedNames.add('resumen general');
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Resumen General');

  if (vacancies.length > 0) {
    const applicantMap = new Map(applicants.map((a) => [a.id, a]));
    const vacRows = vacancies.map((v) => {
      const linked = vacancyLinks
        .filter((l) => l.vacancyId === v.id)
        .map((l) => applicantMap.get(l.applicantId))
        .filter((a): a is ApplicantProfile => Boolean(a))
        .map((a) => `${a.nombreCompleto} (${a.identificacion})`);
      const compat = applicants.filter(
        (a) => evaluateApplicantAgainstVacancy(a, v).estado === 'cumple'
      ).length;
      return {
        CÓDIGO: v.codigo,
        'TÍTULO DE LA NECESIDAD': v.titulo,
        'NOMBRE DEL PROGRAMA': v.programa,
        Educacion: v.educacion,
        Experiencia: v.experiencia,
        ESTADO: v.estado,
        'TIPO DE FORMACIÓN': v.tipoFormacion,
        'FECHA DE PUBLICACIÓN': v.fechaPublicacion,
        'INSTRUCTORES REQUERIDOS': v.instructoresRequeridos,
        'NÚMERO DE INSCRITOS': v.numeroInscritos,
        'PERFILES QUE CUMPLEN': compat,
        'TIPO DE NECESIDAD': v.tipoNecesidad,
        'ASPIRANTES VINCULADOS': linked.join(' | '),
      };
    });
    const vacSheet = XLSX.utils.json_to_sheet(vacRows);
    usedNames.add('vacantes_banco');
    XLSX.utils.book_append_sheet(wb, vacSheet, 'Vacantes_Banco');
  }

  if (postuladosRegistros.length > 0) {
    const regRows = postuladosRegistros.map((r) => ({
      'Id Inscripción': r.idInscripcion,
      'Código Contratación': r.codigoContratacion,
      Programa: r.programa,
      'Competencia Laboral': r.competenciaLaboral,
      'Nivel Educación': r.nivelEducacion,
      'Tipo de Formación': r.tipoFormacion,
      Identificación: r.identificacion,
      Nombre: r.nombre,
      Correo: r.correo,
      Celular: r.celular,
      Departamento: r.departamento,
      Municipio: r.municipio,
      Estado: r.estado,
      'Fecha Inscripción': formatShortDateCo(r.fechaCreacion),
    }));
    const regSheet = XLSX.utils.json_to_sheet(regRows);
    usedNames.add('aspirantes_postulados');
    XLSX.utils.book_append_sheet(wb, regSheet, 'Aspirantes_Postulados');
  } else if (postulados.length > 0) {
    const totalInscritos = postulados.reduce((acc, p) => acc + p.numeroInscritos, 0);
    const postRows = postulados.map((p) => {
      const { matchedVacancies, matchedApplicants } = matchAreaToVacanciesAndApplicants(
        p.etiqueta,
        vacancies,
        applicants
      );
      return {
        'Etiquetas de fila': p.etiqueta,
        'Suma de NÚMERO DE INSCRITOS': p.numeroInscritos,
        'Participación (%)':
          totalInscritos > 0 ? `${((p.numeroInscritos / totalInscritos) * 100).toFixed(1)}%` : '0.0%',
        'Vacantes Relacionadas': matchedVacancies.length,
        'Aspirantes en Banco': matchedApplicants.length,
        Origen:
          p.origen === 'drive' ? 'Google Drive' : p.origen === 'excel' ? 'Excel manual' : 'Manual',
      };
    });
    postRows.push({
      'Etiquetas de fila': 'Total general',
      'Suma de NÚMERO DE INSCRITOS': totalInscritos,
      'Participación (%)': '100.0%',
      'Vacantes Relacionadas': vacancies.length,
      'Aspirantes en Banco': applicants.length,
      Origen: '',
    });
    const postSheet = XLSX.utils.json_to_sheet(postRows);
    usedNames.add('postulados_areas');
    XLSX.utils.book_append_sheet(wb, postSheet, 'Postulados_Areas');
  }

  if (failedDocuments.length > 0) {
    const failedRows = failedDocuments.map((f, idx) => ({
      'No.': idx + 1,
      Archivo: f.archivoOrigen,
      Paquete: f.archivoContenedorZip,
      Motivo: f.motivo,
      Detalle: f.detalleError,
    }));
    const failedSheet = XLSX.utils.json_to_sheet(failedRows);
    usedNames.add('no leidos');
    XLSX.utils.book_append_sheet(wb, failedSheet, 'No Leídos');
  }

  applicants.forEach((applicant, idx) => {
    const categorized = categorizeApplicantDocuments(applicant.documentos);
    const formalEducationItems = categorized.educacion;
    const competencyDocs = categorized.capacitaciones.filter((d) =>
      isCompetencyStandardDocument(d)
    );
    const courseDocs = categorized.capacitaciones.filter(
      (d) => !isCompetencyStandardDocument(d)
    );
    const laborDocs = categorized.laboral;
    const otrosDocs = categorized.otros;

    const docenteItems: DocumentRecord[] = [];
    const senaItems: DocumentRecord[] = [];
    const tecnicaItems: DocumentRecord[] = [];

    for (const d of laborDocs) {
      const cat = classifyLaborExperience(d);
      if (cat === 'instruccion_sena') senaItems.push(d);
      else if (cat === 'docente') docenteItems.push(d);
      else tecnicaItems.push(d);
    }

    const totalCursosHrs = courseDocs.reduce<number>(
      (acc, d) => acc + (extractCourseHoursNumber(d) ?? 0),
      0
    );
    const docenteTotal = sumDurationsYMD(docenteItems.map(computeDurationYMD));
    const senaTotal = sumDurationsYMD(senaItems.map(computeDurationYMD));
    const tecnicaTotal = sumDurationsYMD(tecnicaItems.map(computeDurationYMD));

    const maxRows = Math.max(
      formalEducationItems.length,
      courseDocs.length,
      docenteItems.length,
      senaItems.length,
      tecnicaItems.length,
      competencyDocs.length,
      otrosDocs.length,
      1
    );

    const sheetRows: Array<Record<string, string | number>> = [];
    for (let r = 0; r < maxRows; r++) {
      const ed = formalEducationItems[r];
      const cu = courseDocs[r];
      const doc = docenteItems[r];
      const sena = senaItems[r];
      const tec = tecnicaItems[r];
      const comp = competencyDocs[r];
      const otro = otrosDocs[r];

      const docDur = doc ? computeDurationYMD(doc) : null;
      const senaDur = sena ? computeDurationYMD(sena) : null;
      const tecDur = tec ? computeDurationYMD(tec) : null;

      sheetRows.push({
        Aspirante: r === 0 ? applicant.nombreCompleto : '',
        Cedula: r === 0 ? applicant.identificacion : '',
        'Nivel Educacion': ed ? EDUCATION_LEVEL_LABEL[ed.level] || ed.level : '',
        'Titulo Obtenido': ed ? ed.doc.tituloOCargo : '',
        'Institucion Educativa': ed ? ed.doc.institucionOEmpresa : '',
        'Fecha Grado': ed ? formatDisplayDate(ed.doc.fechaEmision) : '',
        'Curso / Capacitacion': cu ? cu.tituloOCargo : '',
        'Tipo Curso': cu ? getCourseTypeLabel(cu) : '',
        'Institucion Curso': cu ? cu.institucionOEmpresa : '',
        'Horas Curso': cu ? extractCourseHoursNumber(cu) || cu.duracionTexto || '' : '',
        'Docencia - Entidad': doc ? doc.institucionOEmpresa : '',
        'Docencia - Cargo': doc ? doc.tituloOCargo : '',
        'Docencia - Duracion': docDur ? docDur.formatted : '',
        'SENA - Cargo': sena ? sena.tituloOCargo : '',
        'SENA - Duracion': senaDur ? senaDur.formatted : '',
        'Tecnica - Empresa': tec ? tec.institucionOEmpresa : '',
        'Tecnica - Cargo': tec ? tec.tituloOCargo : '',
        'Tecnica - Duracion': tecDur ? tecDur.formatted : '',
        'Normas Competencia': comp ? comp.tituloOCargo : '',
        'Otros Soportes': otro ? `${otro.tituloOCargo} (${otro.archivoOrigen})` : '',
      });
    }

    sheetRows.push({
      Aspirante: 'TOTALES',
      Cedula: applicant.identificacion,
      'Nivel Educacion': `${formalEducationItems.length} títulos`,
      'Curso / Capacitacion': `${courseDocs.length} cursos`,
      'Horas Curso': totalCursosHrs > 0 ? `${totalCursosHrs} hrs` : '',
      'Docencia - Duracion': docenteTotal.formatted,
      'SENA - Duracion': senaTotal.formatted,
      'Tecnica - Duracion': tecnicaTotal.formatted,
      'Normas Competencia': `${competencyDocs.length} normas`,
      'Otros Soportes': `${otrosDocs.length} soportes`,
    });

    const sheetName = makeUniqueSheetName(applicant.nombreCompleto, usedNames, idx + 1);
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });

  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, 'Revision_Aspirantes_Banco_Instructores.xlsx');
}

export function downloadClientCsv(applicants: ApplicantProfile[]): void {
  const rows = applicants.map((a) => ({
    Nombre: a.nombreCompleto,
    Identificacion: a.identificacion,
    Profesion: a.profesionPrincipal,
    NivelAcademico: a.nivelAcademicoMaximo,
    UltimaEmpresa: a.ultimaEmpresa,
    UltimoCargo: a.ultimoCargo,
    Experiencia: a.experienciaTotalEstimada,
    DocsAcademicos: a.documentosAcademicos,
    DocsLaborales: a.documentosLaborales,
    TotalDocumentos: a.totalDocumentos,
  }));
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Mensaje: 'Sin registros' }]);
  const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv; charset=utf-8' });
  triggerDownload(blob, 'Aspirantes_Banco_Instructores.csv');
}
