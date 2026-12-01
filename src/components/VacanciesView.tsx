import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  GraduationCap,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlink,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ApplicantProfile,
  PostuladoRegistro,
  VacanciesSyncMeta,
  VacancyApplicantLink,
  VacancyRecord,
  VacancyStatus,
} from '../types/documents';
import { extractCoreId, normalizeKey } from '../utils/applicantConsolidation';
import { isSafeHttpUrl } from '../utils/postuladosUtils';
import {
  downloadVacanciesExcelExport,
  downloadVacanciesTemplateXlsx,
  evaluateApplicantAgainstVacancy,
  formatModalidadContratacion,
  formatVacancyDate,
  makeVacancyId,
  parseVacanciesFromExcelBuffer,
} from '../utils/vacancyUtils';

interface VacanciesViewProps {
  vacancies: VacancyRecord[];
  vacanciesMeta?: VacanciesSyncMeta;
  applicants: ApplicantProfile[];
  postuladosRegistros: PostuladoRegistro[];
  vacancyLinks: VacancyApplicantLink[];
  onImportVacancies: (vacancies: VacancyRecord[], replaceAll: boolean) => Promise<void>;
  onRefreshSync?: () => Promise<void>;
  onSaveVacancy: (vacancy: VacancyRecord) => Promise<void>;
  onClearVacancies: () => Promise<void>;
  onLinkApplicant: (vacancyId: string, applicantId: string) => Promise<void>;
  onUnlinkApplicant: (vacancyId: string, applicantId: string) => Promise<void>;
  onSelectApplicant: (applicant: ApplicantProfile) => void;
}

type VacancyFilterTab = 'todos' | 'activa' | 'cerrada' | 'borrador' | 'vinculadas';
type VacancySortKey = 'codigo' | 'fecha_desc' | 'cumplen_desc' | 'vinculados_desc';

interface VacancyDraft {
  id?: string;
  codigo: string;
  titulo: string;
  programa: string;
  educacion: string;
  experiencia: string;
  estado: VacancyStatus;
  tipoFormacion: string;
  fechaPublicacion: string;
  instructoresRequeridos: number;
  numeroInscritos: number;
  perfilesCumplenExcel: number;
  tipoNecesidad: string;
}

function createEmptyDraft(): VacancyDraft {
  return {
    codigo: '',
    titulo: '',
    programa: '',
    educacion: '',
    experiencia: '',
    estado: 'activa',
    tipoFormacion: 'Formación para el trabajo - Presencial',
    fechaPublicacion: new Date().toISOString().slice(0, 10),
    instructoresRequeridos: 1,
    numeroInscritos: 0,
    perfilesCumplenExcel: 0,
    tipoNecesidad: 'General',
  };
}

function StatusDotLabel({ estado }: { estado: VacancyStatus }) {
  if (estado === 'activa') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D]">
        <span className="h-2 w-2 rounded-full bg-[#16A34A]" aria-hidden="true" />
        <span>Activa</span>
      </span>
    );
  }
  if (estado === 'cerrada') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
        <span className="h-2 w-2 rounded-full bg-red-600" aria-hidden="true" />
        <span>Cerrada</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
      <span className="h-2 w-2 rounded-full bg-slate-400" aria-hidden="true" />
      <span>Borrador</span>
    </span>
  );
}

export function VacanciesView({
  vacancies,
  vacanciesMeta,
  applicants,
  postuladosRegistros,
  vacancyLinks,
  onImportVacancies,
  onRefreshSync,
  onSaveVacancy,
  onClearVacancies,
  onLinkApplicant,
  onUnlinkApplicant,
  onSelectApplicant,
}: VacanciesViewProps) {
  const [filterTab, setFilterTab] = useState<VacancyFilterTab>('todos');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<VacancySortKey>('codigo');

  const [showExcelPanel, setShowExcelPanel] = useState(false);
  const [replaceOnImport, setReplaceOnImport] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [showManualForm, setShowManualForm] = useState(false);
  const [draft, setDraft] = useState<VacancyDraft>(createEmptyDraft);
  const [isSavingManual, setIsSavingManual] = useState(false);

  const [expandedVacancyId, setExpandedVacancyId] = useState<string | null>(null);
  const [applicantPickerSearch, setApplicantPickerSearch] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const linksByVacancy = useMemo(() => {
    const map = new Map<string, VacancyApplicantLink[]>();
    for (const l of vacancyLinks) {
      const arr = map.get(l.vacancyId) ?? [];
      arr.push(l);
      map.set(l.vacancyId, arr);
    }
    return map;
  }, [vacancyLinks]);

  const postuladosByVacancyCode = useMemo(() => {
    const map = new Map<string, PostuladoRegistro[]>();
    for (const reg of postuladosRegistros) {
      const key = normalizeKey(reg.codigoContratacion);
      if (!key) continue;
      const arr = map.get(key) ?? [];
      arr.push(reg);
      map.set(key, arr);
    }
    return map;
  }, [postuladosRegistros]);

  const applicantByCoreId = useMemo(() => {
    const map = new Map<string, ApplicantProfile>();
    for (const a of applicants) {
      const cid = extractCoreId(a.identificacion);
      if (cid) map.set(cid, a);
    }
    return map;
  }, [applicants]);

  const applicantEvaluations = useMemo(() => {
    const map = new Map<
      string,
      Array<{ applicant: ApplicantProfile; evalResult: ReturnType<typeof evaluateApplicantAgainstVacancy> }>
    >();
    for (const vac of vacancies) {
      const evaluated = applicants
        .map((a) => ({
          applicant: a,
          evalResult: evaluateApplicantAgainstVacancy(a, vac),
        }))
        .sort((a, b) => b.evalResult.puntaje - a.evalResult.puntaje);
      map.set(vac.id, evaluated);
    }
    return map;
  }, [vacancies, applicants]);

  const tabCounts = useMemo(() => {
    return {
      todos: vacancies.length,
      activa: vacancies.filter((v) => v.estado === 'activa').length,
      cerrada: vacancies.filter((v) => v.estado === 'cerrada').length,
      borrador: vacancies.filter((v) => v.estado === 'borrador').length,
      vinculadas: vacancies.filter(
        (v) =>
          (postuladosByVacancyCode.get(normalizeKey(v.codigo))?.length ?? 0) > 0 ||
          (linksByVacancy.get(v.id)?.length ?? 0) > 0
      ).length,
    };
  }, [vacancies, linksByVacancy, postuladosByVacancyCode]);

  const filteredVacancies = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = vacancies.filter((v) => {
      if (filterTab === 'activa' || filterTab === 'cerrada' || filterTab === 'borrador') {
        if (v.estado !== filterTab) return false;
      } else if (filterTab === 'vinculadas') {
        const hasPosts = (postuladosByVacancyCode.get(normalizeKey(v.codigo))?.length ?? 0) > 0;
        const hasLinks = (linksByVacancy.get(v.id)?.length ?? 0) > 0;
        if (!hasPosts && !hasLinks) return false;
      }
      if (!q) return true;
      return (
        v.codigo.toLowerCase().includes(q) ||
        v.titulo.toLowerCase().includes(q) ||
        v.programa.toLowerCase().includes(q) ||
        (v.competencia || '').toLowerCase().includes(q) ||
        (v.divulgacion || '').toLowerCase().includes(q) ||
        (v.municipioCobertura || '').toLowerCase().includes(q) ||
        (v.departamentoCobertura || '').toLowerCase().includes(q) ||
        v.educacion.toLowerCase().includes(q) ||
        v.experiencia.toLowerCase().includes(q) ||
        v.tipoNecesidad.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'fecha_desc') {
        return b.fechaPublicacion.localeCompare(a.fechaPublicacion);
      }
      if (sortBy === 'vinculados_desc') {
        const aCount =
          (postuladosByVacancyCode.get(normalizeKey(a.codigo))?.length ?? 0) +
          (linksByVacancy.get(a.id)?.length ?? 0);
        const bCount =
          (postuladosByVacancyCode.get(normalizeKey(b.codigo))?.length ?? 0) +
          (linksByVacancy.get(b.id)?.length ?? 0);
        return bCount - aCount;
      }
      if (sortBy === 'cumplen_desc') {
        const aComp =
          applicantEvaluations.get(a.id)?.filter((e) => e.evalResult.estado === 'cumple').length ??
          0;
        const bComp =
          applicantEvaluations.get(b.id)?.filter((e) => e.evalResult.estado === 'cumple').length ??
          0;
        return bComp - aComp;
      }
      return a.codigo.localeCompare(b.codigo, 'es', { numeric: true, sensitivity: 'base' });
    });
  }, [
    vacancies,
    filterTab,
    search,
    sortBy,
    linksByVacancy,
    postuladosByVacancyCode,
    applicantEvaluations,
  ]);

  const processExcelFile = async (file: File) => {
    setImportFeedback(null);
    setIsImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const { vacancies: parsed, warnings } = parseVacanciesFromExcelBuffer(buffer, file.name);
      if (parsed.length === 0) {
        setImportFeedback({
          type: 'error',
          message:
            warnings[0] ||
            'No se encontraron filas válidas en el Excel. Verifica que incluya columnas como CÓDIGO, TÍTULO DE LA NECESIDAD o NOMBRE DEL PROGRAMA.',
        });
        return;
      }
      await onImportVacancies(parsed, replaceOnImport);
      setImportFeedback({
        type: 'success',
        message: `Se cargaron ${parsed.length} vacante(s) desde "${file.name}".${
          warnings.length > 0 ? ` (${warnings[0]})` : ''
        }`,
      });
      setShowExcelPanel(false);
    } catch (err: unknown) {
      setImportFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? `Error leyendo el archivo Excel: ${err.message}`
            : 'No se pudo procesar el archivo Excel.',
      });
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleOpenCreate = () => {
    setDraft(createEmptyDraft());
    setShowManualForm(true);
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = draft.titulo.trim() || (draft.programa ? `Instructor - ${draft.programa}` : '');
    if (!cleanTitle) return;

    const cleanCode =
      draft.codigo.trim() ||
      `NEC-${new Date().getFullYear()}-${String(vacancies.length + 1).padStart(4, '0')}`;
    const cleanProgram =
      draft.programa.trim() || cleanTitle.replace(/^instructor\s*[-–:]\s*/i, '').trim() || cleanTitle;

    setIsSavingManual(true);
    try {
      const record: VacancyRecord = {
        id: draft.id || makeVacancyId(cleanCode, vacancies.length + 1),
        codigo: cleanCode,
        titulo: cleanTitle,
        programa: cleanProgram,
        educacion: draft.educacion.trim(),
        experiencia: draft.experiencia.trim(),
        estado: draft.estado,
        tipoFormacion: draft.tipoFormacion.trim() || 'Formación para el trabajo - Presencial',
        fechaPublicacion: draft.fechaPublicacion
          ? new Date(draft.fechaPublicacion).toISOString()
          : new Date().toISOString(),
        instructoresRequeridos: Math.max(1, Number(draft.instructoresRequeridos) || 1),
        numeroInscritos: Math.max(0, Number(draft.numeroInscritos) || 0),
        perfilesCumplenExcel: Math.max(0, Number(draft.perfilesCumplenExcel) || 0),
        tipoNecesidad: draft.tipoNecesidad.trim() || 'General',
        origen: 'manual',
        fechaCarga: new Date().toISOString(),
      };
      await onSaveVacancy(record);
      setShowManualForm(false);
      setDraft(createEmptyDraft());
    } finally {
      setIsSavingManual(false);
    }
  };

  const handleManualSyncRefresh = async () => {
    if (!onRefreshSync) return;
    setIsRefreshing(true);
    try {
      await onRefreshSync();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Title & Actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Necesidades y Vacantes del Banco
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Listado actualizado de necesidades de contratación para relacionarlas y evaluarlas con
            los aspirantes del banco.
            {vacanciesMeta?.driveFileName && (
              <span className="ml-2 text-xs text-slate-400 font-mono">
                · {vacanciesMeta.driveFileName}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onRefreshSync && (
            <button
              type="button"
              onClick={() => void handleManualSyncRefresh()}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0B479D] bg-white border border-[#BBD0F0] rounded-full hover:bg-[#EEF4FC] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Actualizando...' : 'Actualizar'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Crear necesidad</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExcelPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0B479D] bg-white border border-[#0B479D] rounded-full hover:bg-[#EEF4FC] transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{showExcelPanel ? 'Ocultar carga manual' : 'Subir Excel manual'}</span>
          </button>

          <button
            type="button"
            onClick={downloadVacanciesTemplateXlsx}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Plantilla Excel</span>
          </button>

          {vacancies.length > 0 && (
            <button
              type="button"
              onClick={() => downloadVacanciesExcelExport(vacancies, applicants, vacancyLinks)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Exportar vacantes</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {importFeedback && (
        <div
          className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 text-xs ${
            importFeedback.type === 'success'
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {importFeedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span className="font-medium">{importFeedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportFeedback(null)}
            className="p-1 rounded-full hover:bg-black/5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Excel Upload Panel */}
      {showExcelPanel && (
        <section className="bg-white border border-[#E5EAF2] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Importar Vacantes desde Excel (.xlsx, .xls, .csv)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compatible con las columnas: CÓDIGO, TÍTULO DE LA NECESIDAD, NOMBRE DEL PROGRAMA,
                Educacion, Experiencia, ESTADO, TIPO DE FORMACIÓN, FECHA DE PUBLICACIÓN,
                INSTRUCTORES REQUERIDOS, NÚMERO DE INSCRITOS, PERFILES QUE CUMPLEN y TIPO DE NECESIDAD.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={replaceOnImport}
                onChange={(e) => setReplaceOnImport(e.target.checked)}
                className="rounded border-slate-300 text-[#0B479D]"
              />
              <span>Reemplazar listado actual al importar</span>
            </label>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void processExcelFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-7 text-center transition-colors cursor-pointer ${
              isDragging
                ? 'border-[#0B479D] bg-[#EEF4FC]'
                : 'border-[#CBD7EA] bg-[#F8FAFD] hover:border-[#0B479D] hover:bg-[#F3F8FF]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processExcelFile(file);
              }}
            />
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#EBF3FE] text-[#0B479D]">
              <Upload className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {isImporting
                ? 'Leyendo archivo Excel...'
                : 'Arrastra aquí tu Excel de necesidades o haz clic para seleccionarlo'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Si un código (ej. NEC-2026-8849) ya existe, se actualizará automáticamente sin duplicarse.
            </p>
          </div>
        </section>
      )}

      {/* Manual Create / Edit Vacancy Form */}
      {showManualForm && (
        <section className="bg-white border border-[#E5EAF2] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5EAF2]">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {draft.id ? `Editar Vacante (${draft.codigo})` : 'Registrar Nueva Vacante Manualmente'}
              </h2>
              <p className="text-xs text-slate-500">
                Completa los datos de la necesidad para publicarla en el banco y relacionar aspirantes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowManualForm(false)}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-full cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSaveDraft} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="block">
              <span className="font-medium text-slate-700">Código</span>
              <input
                type="text"
                value={draft.codigo}
                onChange={(e) => setDraft({ ...draft, codigo: e.target.value })}
                placeholder="Ej. NEC-2026-8849"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 font-mono focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block lg:col-span-2">
              <span className="font-medium text-slate-700">Título de la Necesidad *</span>
              <input
                type="text"
                required
                value={draft.titulo}
                onChange={(e) => setDraft({ ...draft, titulo: e.target.value })}
                placeholder="Ej. Instructor - supervision de procesos mineros"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">Estado</span>
              <select
                value={draft.estado}
                onChange={(e) => setDraft({ ...draft, estado: e.target.value as VacancyStatus })}
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              >
                <option value="activa">Activa</option>
                <option value="cerrada">Cerrada</option>
                <option value="borrador">Borrador</option>
              </select>
            </label>

            <label className="block lg:col-span-2">
              <span className="font-medium text-slate-700">Nombre del Programa</span>
              <input
                type="text"
                value={draft.programa}
                onChange={(e) => setDraft({ ...draft, programa: e.target.value })}
                placeholder="Ej. supervision de procesos mineros"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">Tipo de Formación</span>
              <input
                type="text"
                value={draft.tipoFormacion}
                onChange={(e) => setDraft({ ...draft, tipoFormacion: e.target.value })}
                placeholder="Formación para el trabajo - Presencial"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">Tipo de Necesidad</span>
              <input
                type="text"
                value={draft.tipoNecesidad}
                onChange={(e) => setDraft({ ...draft, tipoNecesidad: e.target.value })}
                placeholder="General / Proyecto víctimas"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block lg:col-span-2">
              <span className="font-medium text-slate-700">Educación Requerida</span>
              <input
                type="text"
                value={draft.educacion}
                onChange={(e) => setDraft({ ...draft, educacion: e.target.value })}
                placeholder="Ej. Tecnólogo o Profesional en Minas, Software, SST..."
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-slate-700">Experiencia Requerida</span>
              <input
                type="text"
                value={draft.experiencia}
                onChange={(e) => setDraft({ ...draft, experiencia: e.target.value })}
                placeholder="Ej. 24 meses / 2 años"
                className="mt-1 w-full px-3 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 focus:bg-white focus:border-[#0B479D] focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="font-medium text-slate-700">Requeridos</span>
                <input
                  type="number"
                  min={1}
                  value={draft.instructoresRequeridos}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      instructoresRequeridos: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="mt-1 w-full px-2.5 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 font-mono tabular-nums focus:bg-white focus:border-[#0B479D] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="font-medium text-slate-700">Inscritos</span>
                <input
                  type="number"
                  min={0}
                  value={draft.numeroInscritos}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      numeroInscritos: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="mt-1 w-full px-2.5 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 font-mono tabular-nums focus:bg-white focus:border-[#0B479D] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="font-medium text-slate-700">Fecha</span>
                <input
                  type="date"
                  value={draft.fechaPublicacion}
                  onChange={(e) => setDraft({ ...draft, fechaPublicacion: e.target.value })}
                  className="mt-1 w-full px-2 py-2 bg-[#F8FAFD] border border-[#D8E1EE] rounded-xl text-slate-900 font-mono focus:bg-white focus:border-[#0B479D] focus:outline-none"
                />
              </label>
            </div>

            <div className="md:col-span-2 lg:col-span-4 flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowManualForm(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-full cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSavingManual}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isSavingManual ? 'Guardando...' : draft.id ? 'Guardar Cambios' : 'Guardar Vacante'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter pills & Search Bar matching reference screenshot */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'todos', label: `Todos (${tabCounts.todos})` },
              { id: 'activa', label: `Activas (${tabCounts.activa})` },
              { id: 'cerrada', label: `Cerradas (${tabCounts.cerrada})` },
              { id: 'borrador', label: `Borrador (${tabCounts.borrador})` },
              { id: 'vinculadas', label: `Con postulados (${tabCounts.vinculadas})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`px-4 py-1.5 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filterTab === tab.id
                  ? 'bg-[#0B479D] border-[#0B479D] text-white'
                  : 'bg-white border-[#0B479D] text-[#0B479D] hover:bg-[#EEF4FC]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative sm:w-72">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar necesidad, código o programa..."
              className="w-full pl-4 pr-10 py-2 text-sm bg-white border border-[#D8E1EE] rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0B479D]"
            />
            <Search className="h-4 w-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-[#D8E1EE] rounded-full text-xs text-slate-600 shrink-0">
            <ArrowUpDown className="h-3.5 w-3.5 text-[#0B479D] shrink-0" />
            <label htmlFor="sort-vacancies" className="sr-only">
              Ordenar vacantes
            </label>
            <select
              id="sort-vacancies"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as VacancySortKey)}
              className="bg-transparent text-slate-800 font-medium focus:outline-none cursor-pointer"
            >
              <option value="codigo">Ordenar: Código</option>
              <option value="fecha_desc">Ordenar: Más recientes</option>
              <option value="cumplen_desc">Ordenar: Más perfiles cumplen</option>
              <option value="vinculados_desc">Ordenar: Más vinculados</option>
            </select>
          </div>

          {vacancies.length > 0 && (
            <button
              type="button"
              onClick={() => void onClearVacancies()}
              title="Vaciar listado de vacantes"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-600 bg-white border border-[#D8E1EE] rounded-full hover:text-red-700 hover:bg-red-50 hover:border-red-200 transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Vaciar vacantes</span>
            </button>
          )}
        </div>
      </div>

      {/* Vacancy Cards List matching reference screenshot */}
      {vacancies.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EBF3FE] text-[#0B479D]">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Aún no hay vacantes cargadas en el banco
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-lg mx-auto">
            Importa tu archivo Excel de necesidades (con códigos NEC y programas) o crea una
            vacante manualmente arriba para empezar a relacionar aspirantes.
          </p>
        </div>
      ) : filteredVacancies.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No hay necesidades que coincidan con el filtro o búsqueda actual
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredVacancies.map((vac) => {
            const links = linksByVacancy.get(vac.id) ?? [];
            const linkedIds = new Set(links.map((l) => l.applicantId));
            const evals = applicantEvaluations.get(vac.id) ?? [];
            const compatibleCount = evals.filter((e) => e.evalResult.estado === 'cumple').length;
            const isExpanded = expandedVacancyId === vac.id;
            const postuladosForVacancy =
              postuladosByVacancyCode.get(normalizeKey(vac.codigo)) ?? [];

            const pickerFilter = applicantPickerSearch.trim().toLowerCase();
            const filteredPostuladosForVacancy = postuladosForVacancy.filter((reg) => {
              if (!pickerFilter) return true;
              return (
                reg.nombre.toLowerCase().includes(pickerFilter) ||
                reg.identificacion.toLowerCase().includes(pickerFilter) ||
                reg.idInscripcion.toLowerCase().includes(pickerFilter) ||
                reg.nivelEducacion.toLowerCase().includes(pickerFilter) ||
                reg.municipio.toLowerCase().includes(pickerFilter) ||
                reg.correo.toLowerCase().includes(pickerFilter)
              );
            });

            const unlinkedCandidates = evals.filter((item) => {
              if (linkedIds.has(item.applicant.id)) return false;
              if (!pickerFilter) return true;
              return (
                item.applicant.nombreCompleto.toLowerCase().includes(pickerFilter) ||
                item.applicant.identificacion.toLowerCase().includes(pickerFilter) ||
                item.applicant.profesionPrincipal.toLowerCase().includes(pickerFilter)
              );
            });

            const linkedItems = evals.filter((item) => linkedIds.has(item.applicant.id));
            const displayInscritosCount =
              postuladosForVacancy.length > 0 ? postuladosForVacancy.length : vac.numeroInscritos;

            return (
              <article
                key={vac.id}
                className="bg-white border border-[#E5EAF2] rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]"
              >
                <div
                  onClick={() => {
                    setExpandedVacancyId(isExpanded ? null : vac.id);
                    setApplicantPickerSearch('');
                  }}
                  className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#F8FAFD] transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-xs font-mono text-slate-500 tabular-nums">
                        {vac.codigo}
                      </span>
                      <StatusDotLabel estado={vac.estado} />
                      {links.length > 0 && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0B479D]">
                            <Link2 className="h-3 w-3" />
                            <span>
                              {links.length} vinculado{links.length === 1 ? '' : 's'}
                            </span>
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="text-[15px] font-semibold text-slate-900 leading-snug">
                      {vac.titulo}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs pt-0.5">
                      {vac.divulgacion && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF4FC] text-[#0B479D] font-medium">
                          <BookOpen className="h-3 w-3 shrink-0" />
                          <span>{vac.divulgacion}</span>
                        </span>
                      )}
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#EEF4FC] text-[#0B479D] font-medium">
                        {vac.tipoNecesidad || 'General'}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF4FC] text-[#0B479D] font-medium">
                        <GraduationCap className="h-3 w-3 shrink-0" />
                        <span>{vac.tipoFormacion}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF4FC] text-[#0B479D] font-medium">
                        <Building2 className="h-3 w-3 shrink-0" />
                        <span>{formatModalidadContratacion(vac.modalidadContratacion)}</span>
                      </span>
                      {(vac.municipioCobertura || vac.departamentoCobertura) && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F1F5F9] text-slate-700 font-medium">
                          <MapPin className="h-3 w-3 shrink-0 text-slate-500" />
                          <span>
                            Cobertura:{' '}
                            {[vac.municipioCobertura, vac.departamentoCobertura]
                              .filter(Boolean)
                              .join(' — ')}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 pt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 shrink-0" />
                        <span>Publicada el {formatVacancyDate(vac.fechaPublicacion)}</span>
                      </span>
                      {vac.competencia && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span>
                            <strong className="font-medium text-slate-700">Competencia:</strong>{' '}
                            {vac.competencia}
                          </span>
                        </>
                      )}
                    </div>

                    {(vac.educacion || vac.experiencia) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 pt-0.5">
                        {vac.educacion && (
                          <span>
                            <strong className="font-medium text-slate-700">Educación:</strong>{' '}
                            {vac.educacion}
                          </span>
                        )}
                        {vac.educacion && vac.experiencia && (
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                        )}
                        {vac.experiencia && (
                          <span>
                            <strong className="font-medium text-slate-700">Experiencia:</strong>{' '}
                            {vac.experiencia}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right stats + view postulados action */}
                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-6 shrink-0">
                    <div className="flex items-center gap-6 text-xs">
                      <div>
                        <p className="font-mono font-semibold text-slate-900 tabular-nums text-sm">
                          {vac.instructoresRequeridos}
                        </p>
                        <p className="text-slate-500 whitespace-nowrap">
                          {vac.instructoresRequeridos === 1 ? 'instructor' : 'instructores'}
                        </p>
                      </div>
                      <div>
                        <p className="font-mono font-semibold text-slate-900 tabular-nums text-sm">
                          {displayInscritosCount}
                        </p>
                        <p className="text-slate-500 whitespace-nowrap">inscritos</p>
                        <p className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                          {compatibleCount} cumplen el perfil
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedVacancyId(isExpanded ? null : vac.id);
                          setApplicantPickerSearch('');
                        }}
                        title="Ver postulados inscritos en esta vacante"
                        aria-label={`Ver postulados de ${vac.codigo}`}
                        className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                          isExpanded
                            ? 'bg-[#0B479D] border-[#0B479D] text-white'
                            : 'bg-white border-[#BBD0F0] text-[#0B479D] hover:bg-[#EEF4FC]'
                        }`}
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Expanded Panel: Numbered Postulados from Drive + Bank Cross-Match */}
                {isExpanded && (
                  <div className="border-t border-[#E5EAF2] bg-[#F8FAFD] p-5 space-y-4">
                    {/* Primary Card: Registered Postulados from Drive Excel */}
                    <div className="bg-white border border-[#E5EAF2] rounded-xl p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Users className="h-4 w-4 text-[#0B479D]" />
                          <h4 className="text-xs font-semibold text-slate-900">
                            Aspirantes Postulados ({postuladosForVacancy.length})
                          </h4>
                          <span className="text-[11px] font-mono text-slate-400">
                            · {vac.codigo}
                          </span>
                        </div>

                        {postuladosForVacancy.length > 0 && (
                          <div className="relative sm:w-64">
                            <input
                              type="search"
                              value={applicantPickerSearch}
                              onChange={(e) => setApplicantPickerSearch(e.target.value)}
                              placeholder="Filtrar por número o nombre..."
                              className="w-full pl-3 pr-7 py-1.5 text-xs bg-[#F8FAFD] border border-[#D8E1EE] rounded-full focus:bg-white focus:border-[#0B479D] focus:outline-none"
                            />
                            <Search className="h-3 w-3 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          </div>
                        )}
                      </div>

                      {postuladosForVacancy.length === 0 ? (
                        <p className="text-xs text-slate-500 py-3">
                          No se registran postulados inscritos para {vac.codigo} en el corte actual.
                        </p>
                      ) : filteredPostuladosForVacancy.length === 0 ? (
                        <p className="text-xs text-slate-500 py-3">
                          Ningún postulado coincide con "{applicantPickerSearch}".
                        </p>
                      ) : (
                        <div className="overflow-x-auto max-h-80 overflow-y-auto border border-[#EEF2F7] rounded-xl">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-[#F8FAFD] text-[11px] font-semibold text-slate-600 sticky top-0 border-b border-[#EEF2F7]">
                              <tr>
                                <th className="py-2.5 px-3 w-12">N.º</th>
                                <th className="py-2.5 px-3">Inscripción / Documento</th>
                                <th className="py-2.5 px-3">Nombre del Postulado</th>
                                <th className="py-2.5 px-3">Nivel Educativo</th>
                                <th className="py-2.5 px-3">Ubicación y Contacto</th>
                                <th className="py-2.5 px-3 text-right">Estado / Soporte</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EEF2F7]">
                              {filteredPostuladosForVacancy.map((reg, idx) => {
                                const bankMatch = applicantByCoreId.get(
                                  extractCoreId(reg.identificacion)
                                );
                                return (
                                  <tr key={reg.id} className="hover:bg-[#F8FAFD] transition-colors">
                                    <td className="py-2.5 px-3 font-mono font-semibold text-[#0B479D] tabular-nums">
                                      {idx + 1}
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap">
                                      <p className="font-mono font-medium text-slate-900">
                                        {reg.idInscripcion || 'Sin número'}
                                      </p>
                                      <p className="font-mono text-[11px] text-slate-500">
                                        {reg.tipoIdentificacion ? `${reg.tipoIdentificacion} ` : ''}
                                        {reg.identificacion}
                                      </p>
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <p className="font-semibold text-slate-900">{reg.nombre}</p>
                                      {reg.municipio && (
                                        <p className="text-[11px] text-slate-500">
                                          {[reg.municipio, reg.departamento]
                                            .filter(Boolean)
                                            .join(', ')}
                                        </p>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-700">
                                      {reg.nivelEducacion || '—'}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <p className="text-slate-700 truncate max-w-[200px]">
                                        {reg.correo || 'Sin correo'}
                                      </p>
                                      <p className="font-mono text-[11px] text-slate-500">
                                        {reg.celular || 'Sin celular'}
                                      </p>
                                    </td>
                                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center justify-end gap-2">
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F0FDF4] text-[#15803D]">
                                          {reg.estado || 'Inscrito'}
                                        </span>
                                        {bankMatch && (
                                          <button
                                            type="button"
                                            onClick={() => onSelectApplicant(bankMatch)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#EEF4FC] text-[#0B479D] hover:bg-[#DCE9FB] transition-colors cursor-pointer"
                                          >
                                            <UserCheck className="h-3 w-3" />
                                            <span>Ver soportes</span>
                                          </button>
                                        )}
                                        {isSafeHttpUrl(reg.link) && (
                                          <a
                                            href={reg.link}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title="Abrir inscripción en portal"
                                            className="p-1.5 rounded-full border border-[#D8E1EE] text-[#0B479D] hover:bg-[#EEF4FC] transition-colors"
                                          >
                                            <ExternalLink className="h-3 w-3" />
                                          </a>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Secondary Card: Only shown when local PDF/document dossiers exist or applicants are linked */}
                    {(applicants.length > 0 || linkedItems.length > 0) && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="bg-white border border-[#E5EAF2] rounded-xl p-4 space-y-3">
                          <h4 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                            <UserCheck className="h-3.5 w-3.5 text-[#0B479D]" />
                            <span>Aspirantes Vinculados del Banco ({linkedItems.length})</span>
                          </h4>

                          {linkedItems.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">
                              No hay aspirantes con soportes documentales vinculados a {vac.codigo}.
                            </p>
                          ) : (
                            <div className="divide-y divide-[#EEF2F7]">
                              {linkedItems.map(({ applicant, evalResult }) => (
                                <div
                                  key={applicant.id}
                                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <button
                                      type="button"
                                      onClick={() => onSelectApplicant(applicant)}
                                      className="font-semibold text-slate-900 hover:text-[#0B479D] truncate block text-left cursor-pointer"
                                    >
                                      {applicant.nombreCompleto}
                                    </button>
                                    <p className="text-slate-500 truncate">
                                      ID: {applicant.identificacion} · {applicant.nivelAcademicoMaximo} ·{' '}
                                      <span
                                        className={`font-semibold tabular-nums ${
                                          evalResult.estado === 'cumple'
                                            ? 'text-[#15803D]'
                                            : evalResult.estado === 'parcial'
                                              ? 'text-amber-700'
                                              : 'text-red-700'
                                        }`}
                                      >
                                        {evalResult.puntaje}% afinidad
                                      </span>
                                    </p>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => void onUnlinkApplicant(vac.id, applicant.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 border border-[#D8E1EE] rounded-full hover:text-red-700 hover:bg-red-50 hover:border-red-200 transition-colors shrink-0 cursor-pointer"
                                  >
                                    <Unlink className="h-3 w-3" />
                                    <span>Desvincular</span>
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="bg-white border border-[#E5EAF2] rounded-xl p-4 space-y-3">
                          <h4 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                            <UserPlus className="h-3.5 w-3.5 text-[#0B479D]" />
                            <span>Relacionar desde Soportes Revisados ({unlinkedCandidates.length})</span>
                          </h4>

                          {unlinkedCandidates.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">
                              Todos los aspirantes con soportes revisados ya están vinculados.
                            </p>
                          ) : (
                            <div className="divide-y divide-[#EEF2F7] max-h-56 overflow-y-auto pr-1">
                              {unlinkedCandidates.map(({ applicant, evalResult }) => (
                                <div
                                  key={applicant.id}
                                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <button
                                      type="button"
                                      onClick={() => onSelectApplicant(applicant)}
                                      className="font-semibold text-slate-900 hover:text-[#0B479D] truncate block text-left cursor-pointer"
                                    >
                                      {applicant.nombreCompleto}
                                    </button>
                                    <p className="text-slate-500 truncate">
                                      {applicant.profesionPrincipal} · {applicant.experienciaTotalEstimada} ·{' '}
                                      <span
                                        className={`font-semibold tabular-nums ${
                                          evalResult.estado === 'cumple'
                                            ? 'text-[#15803D]'
                                            : evalResult.estado === 'parcial'
                                              ? 'text-amber-700'
                                              : 'text-slate-500'
                                        }`}
                                      >
                                        {evalResult.puntaje}% ({evalResult.estado === 'cumple' ? 'Cumple' : evalResult.estado === 'parcial' ? 'Parcial' : 'Baja afinidad'})
                                      </span>
                                    </p>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => void onLinkApplicant(vac.id, applicant.id)}
                                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-[#0B479D] border border-[#BBD0F0] bg-white rounded-full hover:bg-[#EEF4FC] transition-colors shrink-0 cursor-pointer"
                                  >
                                    <Link2 className="h-3 w-3" />
                                    <span>Vincular</span>
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
