import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Award,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FolderOpen,
  GraduationCap,
  Link2,
  Search,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Upload,
  User,
  XCircle,
} from 'lucide-react';
import type {
  ApplicantProfile,
  DocumentRecord,
  ProfileMatchStatus,
  RequirementsProfile,
  VacancyApplicantLink,
  VacancyRecord,
} from '../types/documents';
import {
  categorizeApplicantDocuments,
  EDUCATION_LEVEL_LABEL,
  EDUCATION_LEVELS,
  type DossierMainTab,
  type EducationLevelKey,
} from '../utils/dossierClassification';
import {
  evaluateApplicantAgainstVacancy,
  vacancyToRequirementsProfile,
} from '../utils/vacancyUtils';

interface ApplicantsViewProps {
  applicants: ApplicantProfile[];
  requirementsProfile: RequirementsProfile;
  vacancies: VacancyRecord[];
  vacancyLinks: VacancyApplicantLink[];
  isLoading: boolean;
  onSaveRequirements: (profile: RequirementsProfile) => Promise<void>;
  onLinkVacancy: (vacancyId: string, applicantId: string) => Promise<void>;
  onUnlinkVacancy: (vacancyId: string, applicantId: string) => Promise<void>;
  onSelectApplicant: (applicant: ApplicantProfile) => void;
  onSelectDocument: (applicant: ApplicantProfile, doc: DocumentRecord) => void;
  onDeleteApplicant: (applicantId: string) => void;
  onExportExcel: () => void;
  onExportCsv: () => void;
  onNavigateToUpload: () => void;
}

type ExtendedDossierTab = DossierMainTab | 'vacantes';

type ApplicantSortKey = 'nombre_asc' | 'cumplimiento' | 'docs_desc' | 'exp_desc';
type EducationSubTab = 'todos' | EducationLevelKey;

function ProfileMatchIndicator({
  status,
  score,
}: {
  status: ProfileMatchStatus;
  score: number;
}) {
  if (status === 'sin_perfil') {
    return <span className="text-xs text-slate-400">Sin perfil activo</span>;
  }
  if (status === 'cumple') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Cumple perfil</span>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <span className="font-mono tabular-nums text-slate-600">{score}%</span>
      </span>
    );
  }
  if (status === 'parcial') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>Cumple parcial</span>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <span className="font-mono tabular-nums text-slate-600">{score}%</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
      <XCircle className="h-3.5 w-3.5 shrink-0" />
      <span>No cumple</span>
      <span className="text-slate-300" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums text-slate-600">{score}%</span>
    </span>
  );
}

function formatDocumentDate(doc: DocumentRecord): string {
  const hasStart = Boolean(doc.fechaInicio && !doc.fechaInicio.toLowerCase().includes('no '));
  const hasEnd = Boolean(doc.fechaFin && !doc.fechaFin.toLowerCase().includes('no '));
  const hasEmission = Boolean(doc.fechaEmision && !doc.fechaEmision.toLowerCase().includes('no '));

  if (hasStart || hasEnd) {
    const span = `${hasStart ? doc.fechaInicio : '?'} — ${hasEnd ? doc.fechaFin : 'Actualidad'}`;
    if (hasEmission && doc.fechaEmision !== doc.fechaFin) {
      return `${span} (Emisión: ${doc.fechaEmision})`;
    }
    return span;
  }
  return doc.fechaEmision || 'No especificada';
}

function displayCourseTitle(doc: DocumentRecord): string {
  const cleanTitle = (doc.tituloOCargo || '').trim();
  if (!cleanTitle || cleanTitle.toLowerCase() === 'curso' || cleanTitle.toLowerCase() === 'no especificado') {
    const cleanFile = doc.archivoOrigen.replace(/\.[^.]+$/, '').replace(/^\d+\.\s*/, '');
    return cleanFile || doc.carreraOProfesion || 'Curso / Capacitación';
  }
  return cleanTitle;
}

function ApplicantDossierCard({
  applicant,
  isExpanded,
  requirementsActive,
  vacancies,
  linkedVacancyIds,
  onToggleExpand,
  onLinkVacancy,
  onUnlinkVacancy,
  onSelectApplicant,
  onSelectDocument,
  onDeleteApplicant,
}: {
  applicant: ApplicantProfile;
  isExpanded: boolean;
  requirementsActive: boolean;
  vacancies: VacancyRecord[];
  linkedVacancyIds: Set<string>;
  onToggleExpand: () => void;
  onLinkVacancy: (vacancyId: string, applicantId: string) => Promise<void>;
  onUnlinkVacancy: (vacancyId: string, applicantId: string) => Promise<void>;
  onSelectApplicant: (applicant: ApplicantProfile) => void;
  onSelectDocument: (applicant: ApplicantProfile, doc: DocumentRecord) => void;
  onDeleteApplicant: (applicantId: string) => void;
}) {
  const categorized = useMemo(
    () => categorizeApplicantDocuments(applicant.documentos),
    [applicant.documentos]
  );

  const [mainTab, setMainTab] = useState<ExtendedDossierTab>(() => {
    if (categorized.educacion.length > 0) return 'educacion';
    if (categorized.capacitaciones.length > 0) return 'capacitaciones';
    if (categorized.laboral.length > 0) return 'laboral';
    return 'otros';
  });
  const [eduLevelTab, setEduLevelTab] = useState<EducationSubTab>('todos');
  const [selectedVacancyToAdd, setSelectedVacancyToAdd] = useState('');

  const linkedVacancies = useMemo(
    () => vacancies.filter((v) => linkedVacancyIds.has(v.id)),
    [vacancies, linkedVacancyIds]
  );

  const vacancyEvaluations = useMemo(() => {
    return vacancies
      .map((vac) => ({
        vacancy: vac,
        evalResult: evaluateApplicantAgainstVacancy(applicant, vac),
        isLinked: linkedVacancyIds.has(vac.id),
      }))
      .sort((a, b) => {
        if (a.isLinked !== b.isLinked) return a.isLinked ? -1 : 1;
        return b.evalResult.puntaje - a.evalResult.puntaje;
      });
  }, [vacancies, applicant, linkedVacancyIds]);

  const eduCounts = useMemo(() => {
    const counts: Record<EducationLevelKey, number> = {
      bachillerato: 0,
      tecnico: 0,
      tecnologo: 0,
      profesional: 0,
      especializacion: 0,
      maestria: 0,
    };
    for (const item of categorized.educacion) {
      counts[item.level] += 1;
    }
    return counts;
  }, [categorized.educacion]);

  const visibleEducation = useMemo(() => {
    if (eduLevelTab === 'todos') return categorized.educacion;
    return categorized.educacion.filter((item) => item.level === eduLevelTab);
  }, [categorized.educacion, eduLevelTab]);

  const evalPerfil = applicant.evaluacionPerfil;
  const cvDocument = applicant.documentos.find((d) => d.categoria === 'hoja_de_vida');

  return (
    <article className="bg-white border border-[#E5EAF2] rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
      {/* Applicant Header Row matching reference card layout */}
      <div
        onClick={onToggleExpand}
        className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#F8FAFD] transition-colors cursor-pointer"
      >
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <button
            type="button"
            aria-label={isExpanded ? 'Contraer resumen' : 'Expandir resumen'}
            className="mt-1 p-1 text-slate-400 hover:text-[#0B479D] rounded-full cursor-pointer shrink-0"
          >
            {isExpanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                ID: {applicant.identificacion}
              </span>
              {requirementsActive && evalPerfil && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <ProfileMatchIndicator status={evalPerfil.estado} score={evalPerfil.puntaje} />
                </>
              )}
            </div>

            <h3 className="text-[15px] font-semibold text-slate-900 leading-snug">
              {applicant.nombreCompleto}
            </h3>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
              <span className="font-medium text-[#0B479D]">{applicant.profesionPrincipal}</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span>Nivel: {applicant.nivelAcademicoMaximo}</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="truncate max-w-[260px]">{applicant.ultimaEmpresa}</span>
              {linkedVacancies.length > 0 && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                    <Link2 className="h-3 w-3 shrink-0" />
                    <span className="truncate max-w-[260px]">
                      {linkedVacancies.map((v) => v.codigo).join(', ')}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-5 pl-8 lg:pl-0 shrink-0">
          <div className="flex items-center gap-6 text-xs">
            <div>
              <p className="font-mono font-semibold text-slate-900 tabular-nums text-sm">
                {applicant.totalDocumentos}
              </p>
              <p className="text-slate-500 whitespace-nowrap">
                {applicant.totalDocumentos === 1 ? 'documento' : 'documentos'}
              </p>
            </div>
            <div>
              <p className="font-mono font-semibold text-slate-900 tabular-nums text-sm">
                {categorized.educacion.length} / {categorized.capacitaciones.length} /{' '}
                {categorized.laboral.length}
              </p>
              <p className="text-slate-500 whitespace-nowrap">
                educ. · cap. · lab. ({applicant.experienciaTotalEstimada})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={onToggleExpand}
              title={isExpanded ? 'Ocultar pestañas' : 'Ver pestañas'}
              aria-label={isExpanded ? 'Ocultar pestañas' : 'Ver pestañas'}
              className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                isExpanded
                  ? 'bg-[#0B479D] border-[#0B479D] text-white'
                  : 'bg-white border-[#BBD0F0] text-[#0B479D] hover:bg-[#EEF4FC]'
              }`}
            >
              <Eye className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onSelectApplicant(applicant)}
              title="Abrir ficha completa"
              aria-label={`Abrir ficha completa de ${applicant.nombreCompleto}`}
              className="w-9 h-9 rounded-full border border-[#BBD0F0] bg-white text-[#0B479D] hover:bg-[#EEF4FC] flex items-center justify-center transition-colors cursor-pointer"
            >
              <User className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteApplicant(applicant.id)}
              title="Eliminar aspirante"
              aria-label={`Eliminar aspirante ${applicant.nombreCompleto}`}
              className="w-9 h-9 rounded-full border border-[#E5EAF2] bg-white text-slate-400 hover:text-red-700 hover:border-red-200 hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Expanded Dossier: Summary + Requirements + 4 Structured Tabs */}
      {isExpanded && (
        <div className="border-t border-[#E5EAF2] bg-[#F8FAFD] p-5 space-y-4">
          {/* Executive CV Summary + Profile Checklist */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-[#E5EAF2] rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800">Resumen de Hoja de Vida</p>
                {cvDocument && (
                  <button
                    type="button"
                    onClick={() => onSelectDocument(applicant, cvDocument)}
                    className="text-xs font-medium text-[#0B479D] hover:underline cursor-pointer"
                  >
                    Ver archivo CV
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">{applicant.resumenCv}</p>
            </div>

            <div className="bg-white border border-[#E5EAF2] rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-700">
                  Verificación contra Perfil de Requisitos
                </p>
                {evalPerfil && (
                  <ProfileMatchIndicator status={evalPerfil.estado} score={evalPerfil.puntaje} />
                )}
              </div>

              {requirementsActive && evalPerfil ? (
                <div className="space-y-1.5">
                  {evalPerfil.criterios.map((c, idx) => (
                    <div key={idx} className="flex items-start gap-2 text-xs">
                      {c.cumple ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 text-red-700 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-medium text-slate-800">{c.criterio}: </span>
                        <span className="text-slate-600">{c.detalle}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Activa el botón &ldquo;Definir Perfil de Requisitos&rdquo; arriba para contrastar
                  automáticamente estos documentos contra un cargo.
                </p>
              )}
            </div>
          </div>

          {/* 4 Main Dossier Tabs: Educación | Capacitaciones | Experiencia Laboral | Otros */}
          <div className="bg-white border border-[#E5EAF2] rounded-xl overflow-hidden">
            <div className="px-4 pt-3 border-b border-[#E5EAF2] bg-[#F8FAFD] flex items-center gap-1 sm:gap-2 overflow-x-auto">
              {(
                [
                  {
                    id: 'educacion',
                    label: 'Educación',
                    count: categorized.educacion.length,
                    Icon: GraduationCap,
                  },
                  {
                    id: 'capacitaciones',
                    label: 'Capacitaciones',
                    count: categorized.capacitaciones.length,
                    Icon: Award,
                  },
                  {
                    id: 'laboral',
                    label: 'Experiencia Laboral',
                    count: categorized.laboral.length,
                    Icon: Briefcase,
                  },
                  {
                    id: 'otros',
                    label: 'Otros',
                    count: categorized.otros.length,
                    Icon: FileText,
                  },
                  {
                    id: 'vacantes',
                    label: 'Vacantes',
                    count: linkedVacancies.length,
                    Icon: Link2,
                  },
                ] as const
              ).map(({ id, label, count, Icon }) => {
                const active = mainTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMainTab(id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-[#0B479D] text-[#0B479D] bg-white rounded-t-lg'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{label}</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400">
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>

            {/* TAB 1: EDUCACIÓN (Bachillerato, Técnico, Tecnólogo, Profesional, Especialización, Maestría) */}
            {mainTab === 'educacion' && (
              <div>
                <div className="px-4 py-2.5 border-b border-[#E5EAF2] bg-white flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEduLevelTab('todos')}
                    className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                      eduLevelTab === 'todos'
                        ? 'bg-[#0B479D] text-white'
                        : 'bg-white border border-[#BBD0F0] text-[#0B479D] hover:bg-[#EEF4FC]'
                    }`}
                  >
                    Todos ({categorized.educacion.length})
                  </button>
                  {EDUCATION_LEVELS.map((lvl) => {
                    const cnt = eduCounts[lvl.key];
                    const active = eduLevelTab === lvl.key;
                    return (
                      <button
                        key={lvl.key}
                        type="button"
                        onClick={() => setEduLevelTab(lvl.key)}
                        className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#0B479D] text-white'
                            : cnt > 0
                              ? 'bg-[#EEF4FC] text-[#0B479D] hover:bg-[#DCE9FC]'
                              : 'bg-slate-50 text-slate-400 hover:text-slate-600'
                        }`}
                      >
                        {lvl.label}{' '}
                        <span className="font-mono tabular-nums opacity-80">({cnt})</span>
                      </button>
                    );
                  })}
                </div>

                {visibleEducation.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    {eduLevelTab === 'todos'
                      ? 'No se encontraron certificados de educación formal para este aspirante.'
                      : `No hay soportes registrados en nivel ${EDUCATION_LEVEL_LABEL[eduLevelTab]}.`}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-medium text-slate-500">
                          <th className="py-2.5 px-4">Nivel</th>
                          <th className="py-2.5 px-4">Título Obtenido</th>
                          <th className="py-2.5 px-4">De Dónde (Institución)</th>
                          <th className="py-2.5 px-4">Fecha</th>
                          <th className="py-2.5 px-4 text-right">Documento</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {visibleEducation.map(({ doc, level }) => (
                          <tr
                            key={doc.id}
                            onClick={() => onSelectDocument(applicant, doc)}
                            className="hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <td className="py-2.5 px-4 font-medium text-slate-700 whitespace-nowrap">
                              {EDUCATION_LEVEL_LABEL[level]}
                            </td>
                            <td className="py-2.5 px-4 max-w-[280px]">
                              <p className="font-medium text-slate-900">{doc.tituloOCargo}</p>
                              {doc.carreraOProfesion &&
                                doc.carreraOProfesion.toLowerCase() !==
                                  doc.tituloOCargo.toLowerCase() && (
                                  <p className="text-[11px] text-slate-500 truncate">
                                    Área: {doc.carreraOProfesion}
                                  </p>
                                )}
                            </td>
                            <td className="py-2.5 px-4 max-w-[260px]">
                              <p className="text-slate-900">{doc.institucionOEmpresa}</p>
                              {doc.ubicacion && (
                                <p className="text-[11px] text-slate-500">{doc.ubicacion}</p>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                              {formatDocumentDate(doc)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectDocument(applicant, doc);
                                }}
                                className="text-[#0B479D] hover:underline font-medium cursor-pointer"
                              >
                                Ver soporte
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: CAPACITACIONES (Todos los cursos, diplomados, talleres, seminarios) */}
            {mainTab === 'capacitaciones' && (
              <div>
                {categorized.capacitaciones.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No se encontraron certificados de cursos o capacitaciones para este aspirante.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-medium text-slate-500">
                          <th className="py-2.5 px-4 w-10 text-right">#</th>
                          <th className="py-2.5 px-4">Curso / Capacitación</th>
                          <th className="py-2.5 px-4">Tipo</th>
                          <th className="py-2.5 px-4">Institución / Entidad</th>
                          <th className="py-2.5 px-4">Duración</th>
                          <th className="py-2.5 px-4">Fecha</th>
                          <th className="py-2.5 px-4 text-right">Documento</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {categorized.capacitaciones.map((doc, idx) => (
                          <tr
                            key={doc.id}
                            onClick={() => onSelectDocument(applicant, doc)}
                            className="hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <td className="py-2.5 px-4 text-right font-mono text-slate-400 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-4 max-w-[300px]">
                              <p className="font-medium text-slate-900">
                                {displayCourseTitle(doc)}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {doc.carreraOProfesion}
                              </p>
                            </td>
                            <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                              {doc.nivelAcademico || 'Curso'}
                            </td>
                            <td className="py-2.5 px-4 max-w-[230px] text-slate-900">
                              {doc.institucionOEmpresa}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                              {doc.duracionTexto || 'No especificada'}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                              {formatDocumentDate(doc)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectDocument(applicant, doc);
                                }}
                                className="text-[#0B479D] hover:underline font-medium cursor-pointer"
                              >
                                Ver soporte
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: EXPERIENCIA LABORAL */}
            {mainTab === 'laboral' && (
              <div>
                {categorized.laboral.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No se encontraron certificaciones laborales para este aspirante.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-medium text-slate-500">
                          <th className="py-2.5 px-4 w-10 text-right">#</th>
                          <th className="py-2.5 px-4">Cargo / Rol</th>
                          <th className="py-2.5 px-4">Empresa / Entidad</th>
                          <th className="py-2.5 px-4">Periodo</th>
                          <th className="py-2.5 px-4">Duración</th>
                          <th className="py-2.5 px-4">Fecha Emisión</th>
                          <th className="py-2.5 px-4 text-right">Documento</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {categorized.laboral.map((doc, idx) => (
                          <tr
                            key={doc.id}
                            onClick={() => onSelectDocument(applicant, doc)}
                            className="hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <td className="py-2.5 px-4 text-right font-mono text-slate-400 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-4 max-w-[260px]">
                              <p className="font-medium text-slate-900">{doc.tituloOCargo}</p>
                              {doc.funcionesOLogros && doc.funcionesOLogros.length > 0 && (
                                <p className="text-[11px] text-slate-500 truncate">
                                  {doc.funcionesOLogros[0]}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 px-4 max-w-[220px]">
                              <p className="text-slate-900">{doc.institucionOEmpresa}</p>
                              {doc.ubicacion && (
                                <p className="text-[11px] text-slate-500">{doc.ubicacion}</p>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                              {doc.fechaInicio || doc.fechaFin
                                ? `${doc.fechaInicio || '?'} — ${doc.fechaFin || 'Actualidad'}`
                                : 'No especificado'}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                              {doc.duracionTexto || '—'}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                              {doc.fechaEmision}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectDocument(applicant, doc);
                                }}
                                className="text-[#0B479D] hover:underline font-medium cursor-pointer"
                              >
                                Ver soporte
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: OTROS (Cédula, tarjeta profesional, hoja de vida, otros soportes) */}
            {mainTab === 'otros' && (
              <div>
                {categorized.otros.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No se encontraron otros documentos o soportes adicionales para este aspirante.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-medium text-slate-500">
                          <th className="py-2.5 px-4 w-10 text-right">#</th>
                          <th className="py-2.5 px-4">Documento</th>
                          <th className="py-2.5 px-4">Entidad / Emisor</th>
                          <th className="py-2.5 px-4">Folio / Registro</th>
                          <th className="py-2.5 px-4">Fecha</th>
                          <th className="py-2.5 px-4">Archivo</th>
                          <th className="py-2.5 px-4 text-right">Ver</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {categorized.otros.map((doc, idx) => (
                          <tr
                            key={doc.id}
                            onClick={() => onSelectDocument(applicant, doc)}
                            className="hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <td className="py-2.5 px-4 text-right font-mono text-slate-400 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-4 max-w-[240px]">
                              <p className="font-medium text-slate-900">
                                {doc.categoria === 'hoja_de_vida'
                                  ? 'Hoja de Vida / CV'
                                  : doc.tituloOCargo}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {doc.carreraOProfesion}
                              </p>
                            </td>
                            <td className="py-2.5 px-4 max-w-[210px] text-slate-900">
                              {doc.institucionOEmpresa}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                              {doc.folioORegistro || '—'}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                              {formatDocumentDate(doc)}
                            </td>
                            <td className="py-2.5 px-4 max-w-[170px] truncate text-slate-500">
                              {doc.archivoOrigen}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectDocument(applicant, doc);
                                }}
                                className="text-[#0B479D] hover:underline font-medium cursor-pointer"
                              >
                                Ver soporte
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: VACANTES RELACIONADAS */}
            {mainTab === 'vacantes' && (
              <div className="p-4 space-y-4">
                {vacancies.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-4">
                    No hay vacantes cargadas en el banco aún. Ve a &ldquo;Necesidades / Vacantes&rdquo;
                    en el menú para subir tu Excel o crear vacantes manualmente.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <select
                        value={selectedVacancyToAdd}
                        onChange={(e) => setSelectedVacancyToAdd(e.target.value)}
                        className="flex-1 px-3.5 py-2 text-xs bg-[#F8FAFD] border border-[#D8E1EE] rounded-full text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
                      >
                        <option value="">Selecciona una vacante del banco para vincular...</option>
                        {vacancyEvaluations
                          .filter((item) => !item.isLinked)
                          .map(({ vacancy, evalResult }) => (
                            <option key={vacancy.id} value={vacancy.id}>
                              {vacancy.codigo} — {vacancy.titulo} ({evalResult.puntaje}% afinidad)
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedVacancyToAdd}
                        onClick={async () => {
                          if (!selectedVacancyToAdd) return;
                          await onLinkVacancy(selectedVacancyToAdd, applicant.id);
                          setSelectedVacancyToAdd('');
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        <span>Relacionar vacante</span>
                      </button>
                    </div>

                    {linkedVacancies.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-700">
                          Vacantes vinculadas a este aspirante ({linkedVacancies.length})
                        </p>
                        <div className="divide-y divide-[#EEF2F7] border border-[#E5EAF2] rounded-xl">
                          {vacancyEvaluations
                            .filter((item) => item.isLinked)
                            .map(({ vacancy, evalResult }) => (
                              <div
                                key={vacancy.id}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-slate-900 truncate">
                                    <span className="font-mono text-[#0B479D] mr-1.5">
                                      {vacancy.codigo}
                                    </span>
                                    {vacancy.titulo}
                                  </p>
                                  <p className="text-slate-500 truncate">
                                    Programa: {vacancy.programa} ·{' '}
                                    <span className="font-semibold text-[#15803D] tabular-nums">
                                      {evalResult.puntaje}% afinidad
                                    </span>
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void onUnlinkVacancy(vacancy.id, applicant.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 border border-[#D8E1EE] rounded-full hover:text-red-700 hover:bg-red-50 hover:border-red-200 transition-colors shrink-0 cursor-pointer"
                                >
                                  <Unlink className="h-3 w-3" />
                                  <span>Desvincular</span>
                                </button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        Vacantes compatibles sugeridas automáticamente
                      </p>
                      <div className="divide-y divide-[#EEF2F7] border border-[#E5EAF2] rounded-xl max-h-56 overflow-y-auto">
                        {vacancyEvaluations
                          .filter((item) => !item.isLinked)
                          .slice(0, 8)
                          .map(({ vacancy, evalResult }) => (
                            <div
                              key={vacancy.id}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 truncate">
                                  <span className="font-mono text-slate-500 mr-1.5">
                                    {vacancy.codigo}
                                  </span>
                                  {vacancy.titulo}
                                </p>
                                <p className="text-slate-500 truncate">
                                  {evalResult.observacionResumen} ·{' '}
                                  <span
                                    className={`font-semibold tabular-nums ${
                                      evalResult.estado === 'cumple'
                                        ? 'text-[#15803D]'
                                        : evalResult.estado === 'parcial'
                                          ? 'text-amber-700'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    {evalResult.puntaje}%
                                  </span>
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void onLinkVacancy(vacancy.id, applicant.id)}
                                className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-[#0B479D] border border-[#BBD0F0] bg-white rounded-full hover:bg-[#EEF4FC] transition-colors shrink-0 cursor-pointer"
                              >
                                <Link2 className="h-3 w-3" />
                                <span>Vincular</span>
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export function ApplicantsView({
  applicants,
  requirementsProfile,
  vacancies,
  vacancyLinks,
  isLoading,
  onSaveRequirements,
  onLinkVacancy,
  onUnlinkVacancy,
  onSelectApplicant,
  onSelectDocument,
  onDeleteApplicant,
  onExportExcel,
  onExportCsv,
  onNavigateToUpload,
}: ApplicantsViewProps) {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<ApplicantSortKey>('nombre_asc');
  const [matchFilter, setMatchFilter] = useState<'todos' | 'cumple' | 'parcial' | 'no_cumple'>('todos');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [showProfileForm, setShowProfileForm] = useState(requirementsProfile.activo);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [draftProfile, setDraftProfile] = useState<RequirementsProfile>(requirementsProfile);

  useEffect(() => {
    setDraftProfile(requirementsProfile);
  }, [requirementsProfile]);

  const toggleExpand = (id: string, currentlyExpanded: boolean) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !currentlyExpanded }));
  };

  const handleApplyProfile = async (activate: boolean) => {
    setIsSavingProfile(true);
    try {
      const next = { ...draftProfile, activo: activate };
      await onSaveRequirements(next);
      if (!activate) setMatchFilter('todos');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = applicants.filter((a) => {
      if (
        requirementsProfile.activo &&
        matchFilter !== 'todos' &&
        a.evaluacionPerfil?.estado !== matchFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        a.nombreCompleto.toLowerCase().includes(q) ||
        a.identificacion.toLowerCase().includes(q) ||
        a.profesionPrincipal.toLowerCase().includes(q) ||
        a.ultimaEmpresa.toLowerCase().includes(q) ||
        a.ultimoCargo.toLowerCase().includes(q) ||
        a.nivelAcademicoMaximo.toLowerCase().includes(q) ||
        a.documentos.some(
          (d) =>
            d.tituloOCargo.toLowerCase().includes(q) ||
            d.institucionOEmpresa.toLowerCase().includes(q)
        )
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'cumplimiento') {
        return (b.evaluacionPerfil?.puntaje ?? 0) - (a.evaluacionPerfil?.puntaje ?? 0);
      }
      if (sortBy === 'docs_desc') {
        return b.totalDocumentos - a.totalDocumentos;
      }
      if (sortBy === 'exp_desc') {
        return b.experienciaMesesCertificada - a.experienciaMesesCertificada;
      }
      return a.nombreCompleto.localeCompare(b.nombreCompleto, 'es', { sensitivity: 'base' });
    });
  }, [applicants, search, sortBy, matchFilter, requirementsProfile.activo]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Hojas de Vida y Verificación de Perfil
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Cada aspirante organizado por pestañas de Educación (Bachillerato a Maestría),
            Capacitaciones, Experiencia Laboral y Otros soportes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowProfileForm((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap cursor-pointer ${
              requirementsProfile.activo
                ? 'bg-[#0B479D] text-white border-[#0B479D] hover:bg-[#093A82]'
                : 'bg-white text-[#0B479D] border-[#0B479D] hover:bg-[#EEF4FC]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              {showProfileForm
                ? 'Ocultar Perfil de Requisitos'
                : requirementsProfile.activo
                  ? `Perfil Activo: ${requirementsProfile.nombreCargo || 'Configurado'}`
                  : 'Definir Perfil de Requisitos'}
            </span>
          </button>

          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar aspirantes</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* Requirements Profile Configuration Panel */}
      {showProfileForm && (
        <section className="bg-white border border-[#E5EAF2] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5EAF2]">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Perfil de Requisitos del Cargo
              </h2>
              <p className="text-xs text-slate-500">
                Define los requisitos mínimos para contrastar automáticamente los documentos de cada
                aspirante.
              </p>
            </div>
            {requirementsProfile.activo && (
              <button
                type="button"
                disabled={isSavingProfile}
                onClick={() => handleApplyProfile(false)}
                className="text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
              >
                Desactivar evaluación
              </button>
            )}
          </div>

          {vacancies.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 pb-2 border-b border-[#EEF2F7] text-xs">
              <span className="font-medium text-slate-700 whitespace-nowrap">
                Cargar requisitos desde vacante:
              </span>
              <select
                defaultValue=""
                onChange={(e) => {
                  const chosen = vacancies.find((v) => v.id === e.target.value);
                  if (chosen) {
                    setDraftProfile(vacancyToRequirementsProfile(chosen));
                  }
                }}
                className="flex-1 max-w-xl px-3 py-1.5 bg-[#F8FAFD] border border-[#D8E1EE] rounded-full text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              >
                <option value="">Selecciona una necesidad del Excel/banco...</option>
                {vacancies.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.codigo} — {v.titulo}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="block">
              <span className="font-medium text-slate-700">Convocatoria</span>
              <input
                type="text"
                value={draftProfile.convocatoria || ''}
                onChange={(e) =>
                  setDraftProfile({ ...draftProfile, convocatoria: e.target.value })
                }
                placeholder="Ej. Administración Documental en el Entorno Laboral"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">Perfil / Nombre del Cargo</span>
              <input
                type="text"
                value={draftProfile.nombreCargo}
                onChange={(e) =>
                  setDraftProfile({ ...draftProfile, nombreCargo: e.target.value })
                }
                placeholder="Ej. Instructor SENA / Psicólogo"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">Nivel Académico Mínimo</span>
              <select
                value={draftProfile.nivelAcademicoMinimo}
                onChange={(e) =>
                  setDraftProfile({ ...draftProfile, nivelAcademicoMinimo: e.target.value })
                }
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              >
                <option value="cualquiera">Cualquier nivel</option>
                <option value="bachiller">Bachillerato</option>
                <option value="tecnico">Técnico</option>
                <option value="tecnologo">Tecnólogo</option>
                <option value="pregrado">Profesional / Pregrado</option>
                <option value="especializacion">Especialización</option>
                <option value="maestria">Maestría</option>
                <option value="doctorado">Doctorado</option>
              </select>
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">
                Carreras / Áreas Aceptadas (separadas por coma)
              </span>
              <input
                type="text"
                value={draftProfile.carrerasRequeridas}
                onChange={(e) =>
                  setDraftProfile({ ...draftProfile, carrerasRequeridas: e.target.value })
                }
                placeholder="Ej. Psicología, Talento Humano, Administración"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">
                Experiencia Laboral Mínima (años)
              </span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={draftProfile.experienciaMinimaAnos}
                onChange={(e) =>
                  setDraftProfile({
                    ...draftProfile,
                    experienciaMinimaAnos: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 font-mono tabular-nums focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block md:col-span-2 lg:col-span-3">
              <span className="font-medium text-slate-700">
                Competencias, Cargos o Palabras Clave (separadas por coma)
              </span>
              <input
                type="text"
                value={draftProfile.palabrasClave}
                onChange={(e) =>
                  setDraftProfile({ ...draftProfile, palabrasClave: e.target.value })
                }
                placeholder="Ej. selección, clima laboral, bienestar, SST"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <div className="md:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="flex flex-wrap items-center gap-4 pt-2">
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftProfile.requiereHojaDeVida}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, requiereHojaDeVida: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0B479D]"
                  />
                  <span>Exige Hoja de Vida</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftProfile.requiereCertAcademico}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, requiereCertAcademico: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0B479D]"
                  />
                  <span>Exige Cert. Académico</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftProfile.requiereCertLaboral}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, requiereCertLaboral: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0B479D]"
                  />
                  <span>Exige Cert. Laboral</span>
                </label>
              </div>

              <button
                type="button"
                disabled={isSavingProfile}
                onClick={() => handleApplyProfile(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>{isSavingProfile ? 'Evaluando...' : 'Aplicar y Evaluar Aspirantes'}</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Search, Sort & Compliance Filter toolbar matching reference screenshot */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {requirementsProfile.activo ? (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'cumple', label: 'Cumplen' },
                { id: 'parcial', label: 'Parcial' },
                { id: 'no_cumple', label: 'No cumplen' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMatchFilter(tab.id)}
                className={`px-4 py-1.5 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  matchFilter === tab.id
                    ? 'bg-[#0B479D] border-[#0B479D] text-white'
                    : 'bg-white border-[#0B479D] text-[#0B479D] hover:bg-[#EEF4FC]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-xs font-medium text-slate-500 tabular-nums">
            {filtered.length} aspirante{filtered.length === 1 ? '' : 's'} registrado
            {filtered.length === 1 ? '' : 's'}
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative sm:w-72">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar aspirante..."
              className="w-full pl-4 pr-10 py-2 text-sm bg-white border border-[#D8E1EE] rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0B479D]"
            />
            <Search className="h-4 w-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-[#D8E1EE] rounded-full text-xs text-slate-600 shrink-0">
            <ArrowUpDown className="h-3.5 w-3.5 text-[#0B479D] shrink-0" />
            <label htmlFor="sort-applicants" className="sr-only">
              Ordenar aspirantes
            </label>
            <select
              id="sort-applicants"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ApplicantSortKey)}
              className="bg-transparent text-slate-800 font-medium focus:outline-none cursor-pointer"
            >
              <option value="nombre_asc">Ordenar: Nombre (A-Z)</option>
              {requirementsProfile.activo && (
                <option value="cumplimiento">Ordenar: Mayor cumplimiento</option>
              )}
              <option value="exp_desc">Ordenar: Mayor experiencia</option>
              <option value="docs_desc">Ordenar: Más documentos</option>
            </select>
          </div>
        </div>
      </div>

      {/* Ordered Applicant Dossier List */}
      {isLoading ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-6 space-y-3">
          {[1, 2, 3].map((row) => (
            <div key={row} className="h-14 bg-slate-100 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : applicants.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EBF3FE] text-[#0B479D]">
            <FolderOpen className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Aún no hay aspirantes en la base de datos
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Carga uno o varios archivos comprimidos (.zip) o documentos en PDF e imagen para
            analizar la hoja de vida y todos los soportes de cada aspirante.
          </p>
          <button
            type="button"
            onClick={onNavigateToUpload}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] transition-colors cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>Ir a Carga de Documentos</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No se encontraron aspirantes con los filtros actuales
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((applicant) => {
            const isExpanded = expandedIds[applicant.id] ?? filtered.length === 1;
            const linkedSet = new Set(
              vacancyLinks
                .filter((l) => l.applicantId === applicant.id)
                .map((l) => l.vacancyId)
            );
            return (
              <ApplicantDossierCard
                key={applicant.id}
                applicant={applicant}
                isExpanded={isExpanded}
                requirementsActive={requirementsProfile.activo}
                vacancies={vacancies}
                linkedVacancyIds={linkedSet}
                onToggleExpand={() => toggleExpand(applicant.id, isExpanded)}
                onLinkVacancy={onLinkVacancy}
                onUnlinkVacancy={onUnlinkVacancy}
                onSelectApplicant={onSelectApplicant}
                onSelectDocument={onSelectDocument}
                onDeleteApplicant={onDeleteApplicant}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

