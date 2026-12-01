import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Filter,
  GraduationCap,
  Layers,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  ApplicantProfile,
  PostuladoRegistro,
  PostuladosSyncMeta,
  VacancyRecord,
} from '../types/documents';
import {
  downloadPostuladosRegistrosExcelExport,
  extractIsoDayKey,
  formatShortDateCo,
  isSafeHttpUrl,
  matchPostuladoRegistro,
  parsePostuladosRegistrosFromExcelBuffer,
} from '../utils/postuladosUtils';

interface PostuladosViewProps {
  registros: PostuladoRegistro[];
  postuladosMeta: PostuladosSyncMeta;
  vacancies: VacancyRecord[];
  applicants: ApplicantProfile[];
  onImportRegistros: (
    registros: PostuladoRegistro[],
    replaceAll: boolean,
    metaUpdates?: Partial<PostuladosSyncMeta>
  ) => Promise<void>;
  onRefreshSync: () => Promise<void>;
  onSelectApplicant: (applicant: ApplicantProfile) => void;
  onNavigateToVacancies: () => void;
}

type DemandDimension = 'programa' | 'codigoContratacion' | 'competenciaLaboral';
type GeoDimension = 'municipio' | 'departamento';
type QueryTab = 'registros' | 'agrupado';
type GroupDimension =
  | 'programa'
  | 'codigoContratacion'
  | 'competenciaLaboral'
  | 'municipio'
  | 'nivelEducacion';
type SortKey = 'fecha_desc' | 'fecha_asc' | 'nombre_asc' | 'programa_asc';

interface CountBucket {
  label: string;
  sublabel?: string;
  count: number;
}

function buildBuckets(
  items: PostuladoRegistro[],
  keyFn: (r: PostuladoRegistro) => string,
  sublabelFn?: (r: PostuladoRegistro) => string
): CountBucket[] {
  const map = new Map<string, CountBucket>();
  for (const r of items) {
    const key = keyFn(r) || 'No especificado';
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, {
        label: key,
        sublabel: sublabelFn ? sublabelFn(r) : undefined,
        count: 1,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

export function PostuladosView({
  registros,
  postuladosMeta,
  vacancies,
  applicants,
  onImportRegistros,
  onRefreshSync,
  onSelectApplicant,
  onNavigateToVacancies,
}: PostuladosViewProps) {
  // Dashboard dimension toggles
  const [demandTab, setDemandTab] = useState<DemandDimension>('programa');
  const [geoTab, setGeoTab] = useState<GeoDimension>('municipio');

  // Query filters
  const [search, setSearch] = useState('');
  const [filterPrograma, setFilterPrograma] = useState('');
  const [filterNec, setFilterNec] = useState('');
  const [filterCompetencia, setFilterCompetencia] = useState('');
  const [filterNivel, setFilterNivel] = useState('');
  const [filterModalidad, setFilterModalidad] = useState('');
  const [filterDepto, setFilterDepto] = useState('');
  const [filterMunicipio, setFilterMunicipio] = useState('');
  const [filterFechaDia, setFilterFechaDia] = useState('');
  const [onlyCrossMatched, setOnlyCrossMatched] = useState(false);

  // Query view state
  const [queryTab, setQueryTab] = useState<QueryTab>('registros');
  const [groupDim, setGroupDim] = useState<GroupDimension>('programa');
  const [sortBy, setSortBy] = useState<SortKey>('fecha_desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedRegistro, setSelectedRegistro] = useState<PostuladoRegistro | null>(null);

  // Manual upload & refresh feedback
  const [showManualExcel, setShowManualExcel] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Precompute cross-reference matches once
  const crossRefMap = useMemo(() => {
    const map = new Map<
      string,
      {
        matchedVacancy?: VacancyRecord;
        matchedApplicant?: ApplicantProfile;
      }
    >();
    for (const r of registros) {
      map.set(r.id, matchPostuladoRegistro(r, vacancies, applicants));
    }
    return map;
  }, [registros, vacancies, applicants]);

  // Distinct dropdown options
  const filterOptions = useMemo(() => {
    const programas = buildBuckets(registros, (r) => r.programa).map((b) => b.label);
    const necs = buildBuckets(
      registros,
      (r) => r.codigoContratacion,
      (r) => r.programa
    );
    const niveles = buildBuckets(registros, (r) => r.nivelEducacion).map((b) => b.label);
    const modalidades = buildBuckets(registros, (r) => r.tipoFormacion).map((b) => b.label);
    const deptos = buildBuckets(registros, (r) => r.departamento).map((b) => b.label);
    const municipios = buildBuckets(
      filterDepto ? registros.filter((r) => r.departamento === filterDepto) : registros,
      (r) => r.municipio
    ).map((b) => b.label);
    const competencias = buildBuckets(registros, (r) => r.competenciaLaboral).map((b) => b.label);

    return {
      programas,
      necs,
      niveles,
      modalidades,
      deptos,
      municipios,
      competencias,
    };
  }, [registros, filterDepto]);

  // Filtered query results
  const filteredRegistros = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = registros.filter((r) => {
      if (filterPrograma && r.programa !== filterPrograma) return false;
      if (filterNec && r.codigoContratacion !== filterNec) return false;
      if (filterCompetencia && r.competenciaLaboral !== filterCompetencia) return false;
      if (filterNivel && r.nivelEducacion !== filterNivel) return false;
      if (filterModalidad && r.tipoFormacion !== filterModalidad) return false;
      if (filterDepto && r.departamento !== filterDepto) return false;
      if (filterMunicipio && r.municipio !== filterMunicipio) return false;
      if (filterFechaDia && extractIsoDayKey(r.fechaCreacion) !== filterFechaDia) return false;

      if (onlyCrossMatched) {
        const match = crossRefMap.get(r.id);
        if (!match?.matchedApplicant && !match?.matchedVacancy) return false;
      }

      if (q) {
        const hay =
          `${r.idInscripcion} ${r.nombre} ${r.identificacion} ${r.codigoContratacion} ${r.programa} ${r.codigoPrograma} ${r.competenciaLaboral} ${r.municipio} ${r.departamento} ${r.correo} ${r.nivelEducacion} ${r.perfil}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'fecha_desc') return b.fechaCreacion.localeCompare(a.fechaCreacion);
      if (sortBy === 'fecha_asc') return a.fechaCreacion.localeCompare(b.fechaCreacion);
      if (sortBy === 'nombre_asc')
        return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
      return a.programa.localeCompare(b.programa, 'es', { sensitivity: 'base' });
    });
  }, [
    registros,
    search,
    filterPrograma,
    filterNec,
    filterCompetencia,
    filterNivel,
    filterModalidad,
    filterDepto,
    filterMunicipio,
    filterFechaDia,
    onlyCrossMatched,
    crossRefMap,
    sortBy,
  ]);

  // Reset to page 1 when filters change cleanly via derived totalPages clamp
  const totalPages = Math.max(1, Math.ceil(filteredRegistros.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRegistros = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRegistros.slice(start, start + pageSize);
  }, [filteredRegistros, safePage, pageSize]);

  // Dashboard summary stats (reflects full dataset with metadata + cross counts)
  const dashboardStats = useMemo(() => {
    const source = registros;
    const uniqueProgramas = new Set(source.map((r) => r.programa).filter(Boolean)).size;
    const uniqueNec = new Set(source.map((r) => r.codigoContratacion).filter(Boolean)).size;
    const uniqueCompetencias = new Set(source.map((r) => r.competenciaLaboral).filter(Boolean))
      .size;
    const uniqueMunicipios = new Set(source.map((r) => r.municipio).filter(Boolean)).size;
    const uniqueDeptos = new Set(source.map((r) => r.departamento).filter(Boolean)).size;

    const nivelBuckets = buildBuckets(source, (r) => r.nivelEducacion);
    const modalidadBuckets = buildBuckets(source, (r) => r.tipoFormacion);
    const geoBuckets = buildBuckets(source, (r) =>
      geoTab === 'municipio' ? r.municipio : r.departamento
    );

    const demandBuckets = buildBuckets(
      source,
      (r) =>
        demandTab === 'programa'
          ? r.programa
          : demandTab === 'codigoContratacion'
            ? r.codigoContratacion
            : r.competenciaLaboral,
      demandTab === 'codigoContratacion' ? (r) => r.programa : undefined
    );

    // Daily timeline sorted chronologically
    const dayMap = new Map<string, number>();
    for (const r of source) {
      const day = extractIsoDayKey(r.fechaCreacion);
      if (!day) continue;
      dayMap.set(day, (dayMap.get(day) || 0) + 1);
    }
    const timeline = Array.from(dayMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, count]) => ({ day, count }));

    let matchedInBank = 0;
    let matchedInVacancies = 0;
    for (const r of source) {
      const m = crossRefMap.get(r.id);
      if (m?.matchedApplicant) matchedInBank += 1;
      if (m?.matchedVacancy) matchedInVacancies += 1;
    }

    const centro = source.find((r) => r.centroFormacion)?.centroFormacion || '';
    const regional = source.find((r) => r.regional)?.regional || '';

    return {
      total: source.length,
      uniqueProgramas,
      uniqueNec,
      uniqueCompetencias,
      uniqueMunicipios,
      uniqueDeptos,
      topNivel: nivelBuckets[0],
      nivelBuckets,
      modalidadBuckets,
      geoBuckets,
      demandBuckets,
      timeline,
      matchedInBank,
      matchedInVacancies,
      centro,
      regional,
    };
  }, [registros, demandTab, geoTab, crossRefMap]);

  // Grouped query table computation
  const groupedQueryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        label: string;
        sublabel: string;
        count: number;
        presencial: number;
        virtual: number;
        instructoresReq: number;
      }
    >();

    for (const r of filteredRegistros) {
      const key =
        groupDim === 'programa'
          ? r.programa
          : groupDim === 'codigoContratacion'
            ? r.codigoContratacion
            : groupDim === 'competenciaLaboral'
              ? r.competenciaLaboral
              : groupDim === 'municipio'
                ? r.municipio
                : r.nivelEducacion;
      const safeKey = key || 'No especificado';
      const sub =
        groupDim === 'codigoContratacion'
          ? r.programa
          : groupDim === 'municipio'
            ? r.departamento
            : groupDim === 'programa'
              ? `Cód. ${r.codigoPrograma || '—'}`
              : '';

      const isVirtual = r.tipoFormacion.toLowerCase().includes('virtual');
      const existing = map.get(safeKey);
      if (existing) {
        existing.count += 1;
        if (isVirtual) existing.virtual += 1;
        else existing.presencial += 1;
        existing.instructoresReq = Math.max(existing.instructoresReq, r.cantidadInstructores);
      } else {
        map.set(safeKey, {
          label: safeKey,
          sublabel: sub,
          count: 1,
          presencial: isVirtual ? 0 : 1,
          virtual: isVirtual ? 1 : 0,
          instructoresReq: r.cantidadInstructores,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [filteredRegistros, groupDim]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      filterPrograma ||
      filterNec ||
      filterCompetencia ||
      filterNivel ||
      filterModalidad ||
      filterDepto ||
      filterMunicipio ||
      filterFechaDia ||
      onlyCrossMatched
  );

  const clearAllFilters = () => {
    setSearch('');
    setFilterPrograma('');
    setFilterNec('');
    setFilterCompetencia('');
    setFilterNivel('');
    setFilterModalidad('');
    setFilterDepto('');
    setFilterMunicipio('');
    setFilterFechaDia('');
    setOnlyCrossMatched(false);
    setPage(1);
  };

  const handleManualExcelFile = async (file: File) => {
    setFeedback(null);
    setIsImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = parsePostuladosRegistrosFromExcelBuffer(buf, file.name, { origen: 'excel' });
      await onImportRegistros(parsed.registros, true, {
        source: 'excel',
        driveFileName: file.name,
        lastSyncAt: new Date().toISOString(),
        totalGeneralExcel: parsed.registros.length,
      });
      clearAllFilters();
      setFeedback({
        type: 'success',
        message: `Se cargaron ${parsed.registros.length} inscripciones reales desde "${file.name}" (hoja "${parsed.detectedSheet}").`,
      });
      setShowManualExcel(false);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo leer el archivo Excel de postulados.',
      });
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRefreshNow = async () => {
    setIsRefreshing(true);
    setFeedback(null);
    try {
      await onRefreshSync();
    } finally {
      setIsRefreshing(false);
    }
  };

  const toggleDemandFilter = (label: string) => {
    setPage(1);
    if (demandTab === 'programa') {
      setFilterPrograma((prev) => (prev === label ? '' : label));
    } else if (demandTab === 'codigoContratacion') {
      setFilterNec((prev) => (prev === label ? '' : label));
    } else {
      setFilterCompetencia((prev) => (prev === label ? '' : label));
    }
  };

  const activeDemandValue =
    demandTab === 'programa'
      ? filterPrograma
      : demandTab === 'codigoContratacion'
        ? filterNec
        : filterCompetencia;

  const toggleGeoFilter = (label: string) => {
    setPage(1);
    if (geoTab === 'municipio') {
      setFilterMunicipio((prev) => (prev === label ? '' : label));
    } else {
      setFilterDepto((prev) => (prev === label ? '' : label));
      setFilterMunicipio('');
    }
  };

  const activeGeoValue = geoTab === 'municipio' ? filterMunicipio : filterDepto;

  const formatTimelineDayLabel = (dayIso: string) => {
    const [, m, d] = dayIso.split('-');
    const months = [
      '',
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sep',
      'oct',
      'nov',
      'dic',
    ];
    return `${d} ${months[Number(m)] || m}`;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Aspirantes Postulados
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {dashboardStats.centro
              ? `${dashboardStats.centro}${dashboardStats.regional ? ` · ${dashboardStats.regional}` : ''} · Panel analítico y módulo de consultas sobre ${dashboardStats.total.toLocaleString('es-CO')} postulados reales.`
              : 'Panel analítico y módulo de consultas del reporte de aspirantes postulados.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void handleRefreshNow()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-[#D8E1EE] rounded-full hover:border-[#0B479D] hover:text-[#0B479D] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Actualizando...' : 'Actualizar'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowManualExcel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0B479D] bg-white border border-[#0B479D] rounded-full hover:bg-[#EEF4FC] transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{showManualExcel ? 'Ocultar carga Excel' : 'Subir Excel manual'}</span>
          </button>

          {registros.length > 0 && (
            <button
              type="button"
              onClick={() =>
                downloadPostuladosRegistrosExcelExport(
                  filteredRegistros,
                  hasActiveFilters
                    ? 'Consulta_Filtrada_Postulados.xlsx'
                    : 'Aspirantes_Postulados_Completo.xlsx'
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {hasActiveFilters
                  ? `Exportar consulta (${filteredRegistros.length})`
                  : 'Exportar Excel'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 text-xs ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span className="font-medium">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded-full hover:bg-black/5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Optional Manual Excel Upload Panel */}
      {showManualExcel && (
        <section className="bg-white border border-[#E5EAF2] rounded-2xl p-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Cargar archivo Excel de postulados (.xlsx, .xls, .csv)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Lee las columnas originales del reporte (Programa, Competencia Laboral, Código
              Contratación, Nivel Educación, Tipo de formación, Identificación, Nombre, Municipio,
              etc.).
            </p>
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
              if (file) void handleManualExcelFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition-colors cursor-pointer ${
              isDragging
                ? 'border-[#0B479D] bg-[#EEF4FC]'
                : 'border-[#CBD7EA] bg-[#F8FAFD] hover:border-[#0B479D] hover:bg-[#F3F8FF]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.xlsm"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleManualExcelFile(f);
              }}
            />
            <Upload className="h-7 w-7 mx-auto text-[#0B479D] mb-2" />
            <p className="text-sm font-medium text-slate-900">
              {isImporting
                ? 'Procesando archivo Excel...'
                : 'Arrastra el archivo Excel aquí o haz clic para seleccionarlo'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Archivo actual: {postuladosMeta.driveFileName || 'Sin especificar'}
            </p>
          </div>
        </section>
      )}

      {registros.length === 0 ? (
        <section className="bg-white border border-[#E5EAF2] rounded-2xl p-10 text-center space-y-3">
          <Users className="h-9 w-9 mx-auto text-[#0B479D]/70" />
          <h2 className="text-base font-semibold text-slate-900">
            No hay registros de postulados cargados aún
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Haz clic en Actualizar o sube el archivo Excel del Banco de Instructores para visualizar
            el dashboard y realizar consultas.
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshNow()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] cursor-pointer"
            >
              Actualizar datos
            </button>
            <button
              type="button"
              onClick={() => setShowManualExcel(true)}
              className="px-4 py-2 text-xs font-semibold text-[#0B479D] bg-white border border-[#0B479D] rounded-full hover:bg-[#EEF4FC] cursor-pointer"
            >
              Subir Excel manual
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* KPI Summary Strip */}
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-3.5" aria-label="Indicadores generales">
            <div className="bg-white border border-[#E5EAF2] rounded-2xl p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Total postulados</span>
                <Users className="h-4 w-4 text-[#0B479D]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                  {dashboardStats.total.toLocaleString('es-CO')}
                </p>
                {hasActiveFilters && (
                  <span className="text-xs font-semibold text-[#0B479D] font-mono tabular-nums">
                    ({filteredRegistros.length} en consulta)
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-[#15803D] font-medium">
                {dashboardStats.matchedInBank > 0
                  ? `${dashboardStats.matchedInBank} ya revisados en Banco`
                  : 'Inscripciones únicas verificadas'}
              </p>
            </div>

            <div className="bg-white border border-[#E5EAF2] rounded-2xl p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Programas y Necesidades</span>
                <BookOpen className="h-4 w-4 text-[#0B479D]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                  {dashboardStats.uniqueProgramas}
                </p>
                <span className="text-xs text-slate-500">programas</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                {dashboardStats.uniqueNec} códigos NEC · {dashboardStats.uniqueCompetencias} competencias
              </p>
            </div>

            <div className="bg-white border border-[#E5EAF2] rounded-2xl p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Nivel educativo principal</span>
                <GraduationCap className="h-4 w-4 text-[#0B479D]" />
              </div>
              <p
                className="mt-2 text-sm font-semibold text-slate-900 truncate"
                title={dashboardStats.topNivel?.label}
              >
                {dashboardStats.topNivel?.label || '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                {dashboardStats.topNivel
                  ? `${dashboardStats.topNivel.count} (${((dashboardStats.topNivel.count / dashboardStats.total) * 100).toFixed(1)}%) · ${dashboardStats.nivelBuckets.length} niveles`
                  : '—'}
              </p>
            </div>

            <div className="bg-white border border-[#E5EAF2] rounded-2xl p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Cobertura geográfica</span>
                <MapPin className="h-4 w-4 text-[#16A34A]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                  {dashboardStats.uniqueMunicipios}
                </p>
                <span className="text-xs text-slate-500">
                  municipios · {dashboardStats.uniqueDeptos} deptos
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                {dashboardStats.modalidadBuckets
                  .map((m) => `${m.label.replace('Formación para el trabajo - ', '')}: ${m.count}`)
                  .join(' · ')}
              </p>
            </div>
          </section>

          {/* Interactive Dashboard Charts */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4" aria-label="Dashboard analítico">
            {/* Panel 1: Top Programas / NEC / Competencias */}
            <div className="lg:col-span-7 bg-white border border-[#E5EAF2] rounded-2xl p-5 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EEF2F7]">
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-[#0B479D]" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Distribución por{' '}
                    {demandTab === 'programa'
                      ? 'Programa'
                      : demandTab === 'codigoContratacion'
                        ? 'Código Contratación (NEC)'
                        : 'Competencia Laboral'}
                  </h2>
                </div>
                <div className="inline-flex rounded-full bg-[#F4F7FB] p-0.5 border border-[#E5EAF2] text-[11px]">
                  {(
                    [
                      ['programa', 'Programas'],
                      ['codigoContratacion', 'Códigos NEC'],
                      ['competenciaLaboral', 'Competencias'],
                    ] as Array<[DemandDimension, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDemandTab(key)}
                      className={`px-3 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                        demandTab === key
                          ? 'bg-[#0B479D] text-white'
                          : 'text-slate-600 hover:text-[#0B479D]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-[11px] text-slate-500 mt-2.5 mb-3">
                Haz clic en cualquier barra para consultar directamente los aspirantes de esa línea.
              </p>

              <div className="space-y-2.5 flex-1">
                {dashboardStats.demandBuckets.slice(0, 8).map((item) => {
                  const maxCount = dashboardStats.demandBuckets[0]?.count || 1;
                  const barPct = (item.count / maxCount) * 100;
                  const sharePct = (item.count / dashboardStats.total) * 100;
                  const isSelected = activeDemandValue === item.label;

                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => toggleDemandFilter(item.label)}
                      className={`w-full text-left rounded-xl px-2.5 py-1.5 transition-colors cursor-pointer border ${
                        isSelected
                          ? 'bg-[#EEF4FC] border-[#0B479D]'
                          : 'border-transparent hover:bg-[#F8FAFD]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-xs mb-1">
                        <span className="font-medium text-slate-800 truncate" title={item.label}>
                          {item.label}
                          {item.sublabel ? (
                            <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                              · {item.sublabel}
                            </span>
                          ) : null}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-slate-900 tabular-nums shrink-0">
                          {item.count} <span className="text-slate-400 font-normal">({sharePct.toFixed(1)}%)</span>
                        </span>
                      </div>
                      <div className="h-2 bg-[#EEF2F7] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isSelected ? 'bg-[#16A34A]' : 'bg-[#0B479D]'
                          }`}
                          style={{ width: `${Math.max(3, barPct)}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Panel 2: Nivel Educativo & Tipo de Formación */}
            <div className="lg:col-span-5 bg-white border border-[#E5EAF2] rounded-2xl p-5 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center gap-2 pb-3 border-b border-[#EEF2F7]">
                  <GraduationCap className="h-4 w-4 text-[#0B479D]" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Nivel Educativo y Modalidad
                  </h2>
                </div>

                <div className="mt-3 space-y-2">
                  {dashboardStats.nivelBuckets.map((lvl) => {
                    const pct = (lvl.count / dashboardStats.total) * 100;
                    const isSelected = filterNivel === lvl.label;
                    return (
                      <button
                        key={lvl.label}
                        type="button"
                        onClick={() => {
                          setPage(1);
                          setFilterNivel((prev) => (prev === lvl.label ? '' : lvl.label));
                        }}
                        className={`w-full text-left rounded-xl px-2.5 py-1.5 transition-colors cursor-pointer border ${
                          isSelected
                            ? 'bg-[#EEF4FC] border-[#0B479D]'
                            : 'border-transparent hover:bg-[#F8FAFD]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-medium text-slate-800 truncate">{lvl.label}</span>
                          <span className="font-mono text-[11px] font-semibold text-slate-900 tabular-nums">
                            {lvl.count} ({pct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-2 bg-[#EEF2F7] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isSelected ? 'bg-[#16A34A]' : 'bg-[#0B479D]'
                            }`}
                            style={{ width: `${Math.max(2, pct)}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-[#EEF2F7]">
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Tipo de formación (clic para filtrar)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {dashboardStats.modalidadBuckets.map((mod) => {
                    const pct = (mod.count / dashboardStats.total) * 100;
                    const isSelected = filterModalidad === mod.label;
                    const shortName = mod.label.replace('Formación para el trabajo - ', '');
                    return (
                      <button
                        key={mod.label}
                        type="button"
                        onClick={() => {
                          setPage(1);
                          setFilterModalidad((prev) => (prev === mod.label ? '' : mod.label));
                        }}
                        className={`text-left rounded-xl px-3 py-2.5 border transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#EEF4FC] border-[#0B479D]'
                            : 'bg-[#F8FAFD] border-[#E5EAF2] hover:border-[#0B479D]'
                        }`}
                      >
                        <span className="block text-[11px] text-slate-500">{shortName}</span>
                        <div className="mt-0.5 flex items-baseline justify-between">
                          <span className="text-base font-semibold font-mono text-slate-900 tabular-nums">
                            {mod.count}
                          </span>
                          <span className="text-[11px] font-mono text-[#0B479D] tabular-nums">
                            {pct.toFixed(1)}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Panel 3: Cobertura Geográfica (Municipios / Departamentos) */}
            <div className="lg:col-span-6 bg-white border border-[#E5EAF2] rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EEF2F7]">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#16A34A]" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Residencia de Postulados
                  </h2>
                </div>
                <div className="inline-flex rounded-full bg-[#F4F7FB] p-0.5 border border-[#E5EAF2] text-[11px]">
                  {(
                    [
                      ['municipio', 'Top Municipios'],
                      ['departamento', 'Departamentos'],
                    ] as Array<[GeoDimension, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setGeoTab(key)}
                      className={`px-3 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                        geoTab === key
                          ? 'bg-[#16A34A] text-white'
                          : 'text-slate-600 hover:text-[#15803D]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {dashboardStats.geoBuckets.slice(0, 8).map((geo) => {
                  const pct = (geo.count / dashboardStats.total) * 100;
                  const isSelected = activeGeoValue === geo.label;
                  return (
                    <button
                      key={geo.label}
                      type="button"
                      onClick={() => toggleGeoFilter(geo.label)}
                      className={`text-left rounded-xl px-3 py-2 border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#F0FDF4] border-[#16A34A]'
                          : 'bg-[#F8FAFD] border-[#E5EAF2] hover:border-[#16A34A]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 truncate">{geo.label}</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                          {geo.count}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-[#E5EAF2] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#16A34A] rounded-full"
                            style={{ width: `${Math.max(4, (geo.count / (dashboardStats.geoBuckets[0]?.count || 1)) * 100)}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                          {pct.toFixed(1)}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Panel 4: Evolución diaria de inscripciones */}
            <div className="lg:col-span-6 bg-white border border-[#E5EAF2] rounded-2xl p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEF2F7]">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-[#0B479D]" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Inscripciones por Fecha
                  </h2>
                </div>
                {filterFechaDia && (
                  <button
                    type="button"
                    onClick={() => {
                      setPage(1);
                      setFilterFechaDia('');
                    }}
                    className="text-[11px] font-medium text-[#0B479D] hover:underline cursor-pointer"
                  >
                    Ver todas las fechas
                  </button>
                )}
              </div>

              {dashboardStats.timeline.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  No hay fechas de inscripción disponibles.
                </p>
              ) : (
                <div className="mt-4 flex items-end gap-2 h-40 pt-4 overflow-x-auto pb-1">
                  {dashboardStats.timeline.map((pt) => {
                    const maxDay = Math.max(...dashboardStats.timeline.map((t) => t.count), 1);
                    const heightPct = Math.max(12, Math.round((pt.count / maxDay) * 100));
                    const isSelected = filterFechaDia === pt.day;
                    return (
                      <button
                        key={pt.day}
                        type="button"
                        onClick={() => {
                          setPage(1);
                          setFilterFechaDia((prev) => (prev === pt.day ? '' : pt.day));
                        }}
                        title={`${formatTimelineDayLabel(pt.day)}: ${pt.count} postulados`}
                        className="flex-1 min-w-[44px] h-full flex flex-col items-center justify-end gap-1 group cursor-pointer"
                      >
                        <span
                          className={`text-[10px] font-mono tabular-nums ${
                            isSelected
                              ? 'font-bold text-[#15803D]'
                              : 'text-slate-600 group-hover:text-[#0B479D]'
                          }`}
                        >
                          {pt.count}
                        </span>
                        <div className="w-full flex-1 flex items-end justify-center">
                          <div
                            className={`w-full max-w-[34px] rounded-t-lg transition-all ${
                              isSelected
                                ? 'bg-[#16A34A]'
                                : 'bg-[#0B479D]/85 group-hover:bg-[#0B479D]'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span
                          className={`text-[10px] whitespace-nowrap ${
                            isSelected ? 'font-semibold text-[#15803D]' : 'text-slate-500'
                          }`}
                        >
                          {formatTimelineDayLabel(pt.day)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Interactive Query Console */}
          <section className="bg-white border border-[#E5EAF2] rounded-2xl overflow-hidden">
            {/* Query Header & Filters */}
            <div className="p-5 border-b border-[#E5EAF2] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-[#0B479D]" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Consultas de Aspirantes Postulados
                  </h2>
                  <span className="px-2.5 py-0.5 text-xs font-mono font-semibold bg-[#EEF4FC] text-[#0B479D] rounded-full tabular-nums">
                    {filteredRegistros.length} de {registros.length}
                  </span>
                </div>

                <div className="inline-flex rounded-full bg-[#F4F7FB] p-0.5 border border-[#E5EAF2] text-xs self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setQueryTab('registros')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-medium transition-colors cursor-pointer ${
                      queryTab === 'registros'
                        ? 'bg-[#0B479D] text-white'
                        : 'text-slate-600 hover:text-[#0B479D]'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>Listado individual</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueryTab('agrupado')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-medium transition-colors cursor-pointer ${
                      queryTab === 'agrupado'
                        ? 'bg-[#0B479D] text-white'
                        : 'text-slate-600 hover:text-[#0B479D]'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>Resumen agrupado</span>
                  </button>
                </div>
              </div>

              {/* Search Input + Multi-Filter Selects */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="relative md:col-span-2">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Consultar por nombre, cédula, Id inscripción, NEC, programa, competencia o municipio..."
                    className="w-full pl-9 pr-4 py-2 text-xs border border-[#D8E1EE] rounded-full focus:outline-none focus:border-[#0B479D]"
                  />
                </div>

                <select
                  value={filterPrograma}
                  onChange={(e) => {
                    setFilterPrograma(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filtrar por programa"
                  className="px-3 py-2 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700 focus:outline-none focus:border-[#0B479D]"
                >
                  <option value="">Todos los programas ({filterOptions.programas.length})</option>
                  {filterOptions.programas.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                <select
                  value={filterNec}
                  onChange={(e) => {
                    setFilterNec(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filtrar por código contratación"
                  className="px-3 py-2 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700 focus:outline-none focus:border-[#0B479D]"
                >
                  <option value="">Todos los códigos NEC ({filterOptions.necs.length})</option>
                  {filterOptions.necs.map((n) => (
                    <option key={n.label} value={n.label}>
                      {n.label} ({n.count}) — {n.sublabel?.slice(0, 28)}
                    </option>
                  ))}
                </select>

                <select
                  value={filterNivel}
                  onChange={(e) => {
                    setFilterNivel(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filtrar por nivel educativo"
                  className="px-3 py-2 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700 focus:outline-none focus:border-[#0B479D]"
                >
                  <option value="">Todos los niveles educativos</option>
                  {filterOptions.niveles.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>

                <select
                  value={filterModalidad}
                  onChange={(e) => {
                    setFilterModalidad(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filtrar por tipo de formación"
                  className="px-3 py-2 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700 focus:outline-none focus:border-[#0B479D]"
                >
                  <option value="">Todas las modalidades</option>
                  {filterOptions.modalidades.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>

                <select
                  value={filterMunicipio}
                  onChange={(e) => {
                    setFilterMunicipio(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filtrar por municipio"
                  className="px-3 py-2 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700 focus:outline-none focus:border-[#0B479D]"
                >
                  <option value="">Todos los municipios ({filterOptions.municipios.length})</option>
                  {filterOptions.municipios.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>

                <select
                  value={filterCompetencia}
                  onChange={(e) => {
                    setFilterCompetencia(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filtrar por competencia laboral"
                  className="px-3 py-2 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700 focus:outline-none focus:border-[#0B479D]"
                >
                  <option value="">Todas las competencias ({filterOptions.competencias.length})</option>
                  {filterOptions.competencias.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {/* Active Filters & Controls Row */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {(applicants.length > 0 || vacancies.length > 0) && (
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-[#F8FAFD] border border-[#E5EAF2] rounded-full text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlyCrossMatched}
                        onChange={(e) => {
                          setOnlyCrossMatched(e.target.checked);
                          setPage(1);
                        }}
                        className="rounded border-slate-300 text-[#0B479D]"
                      />
                      <span>Con cruce en Banco revisado o Vacantes</span>
                    </label>
                  )}

                  {filterDepto && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] rounded-full font-medium">
                      Depto: {filterDepto}
                      <button
                        type="button"
                        onClick={() => setFilterDepto('')}
                        className="hover:text-red-700 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}

                  {filterFechaDia && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#EEF4FC] border border-[#BBD0F0] text-[#0B479D] rounded-full font-medium">
                      Fecha: {formatTimelineDayLabel(filterFechaDia)}
                      <button
                        type="button"
                        onClick={() => setFilterFechaDia('')}
                        className="hover:text-red-700 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-full hover:bg-red-100 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      <span>Limpiar consulta</span>
                    </button>
                  )}
                </div>

                {queryTab === 'registros' ? (
                  <div className="flex items-center gap-2">
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortKey)}
                      aria-label="Ordenar consulta"
                      className="px-3 py-1.5 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700"
                    >
                      <option value="fecha_desc">Más recientes primero</option>
                      <option value="fecha_asc">Más antiguos primero</option>
                      <option value="nombre_asc">Nombre (A - Z)</option>
                      <option value="programa_asc">Programa (A - Z)</option>
                    </select>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500">Agrupar por:</span>
                    <select
                      value={groupDim}
                      onChange={(e) => setGroupDim(e.target.value as GroupDimension)}
                      aria-label="Agrupar resultados"
                      className="px-3 py-1.5 text-xs border border-[#D8E1EE] rounded-full bg-white text-slate-700"
                    >
                      <option value="programa">Programa</option>
                      <option value="codigoContratacion">Código Contratación (NEC)</option>
                      <option value="competenciaLaboral">Competencia Laboral</option>
                      <option value="municipio">Municipio de Residencia</option>
                      <option value="nivelEducacion">Nivel Educación</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Tab 1: Individual Records Table */}
            {queryTab === 'registros' ? (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFD] border-b border-[#E5EAF2] text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <th className="py-3 px-4">Inscripción</th>
                        <th className="py-3 px-4">Aspirante</th>
                        <th className="py-3 px-4">Programa y Competencia</th>
                        <th className="py-3 px-4">Contratación / Modalidad</th>
                        <th className="py-3 px-4">Educación / Residencia</th>
                        <th className="py-3 px-4">Contacto</th>
                        <th className="py-3 px-4 text-right">Detalle</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF2F7] text-xs">
                      {paginatedRegistros.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-slate-500">
                            No se encontraron postulados que coincidan con los criterios de búsqueda.
                          </td>
                        </tr>
                      ) : (
                        paginatedRegistros.map((r) => {
                          const match = crossRefMap.get(r.id);
                          return (
                            <tr key={r.id} className="hover:bg-[#F8FAFD]/80 transition-colors">
                              <td className="py-3 px-4 whitespace-nowrap align-top">
                                <span className="font-mono font-semibold text-[#0B479D] block">
                                  {r.idInscripcion}
                                </span>
                                <span className="text-[11px] text-slate-500 block mt-0.5">
                                  {formatShortDateCo(r.fechaCreacion)}
                                </span>
                              </td>

                              <td className="py-3 px-4 align-top">
                                <span className="font-semibold text-slate-900 block">
                                  {r.nombre}
                                </span>
                                <span className="font-mono text-[11px] text-slate-600 block mt-0.5 tabular-nums">
                                  {r.tipoIdentificacion === 'Cédula de extranjería' ? 'CE' : 'CC'}{' '}
                                  {r.identificacion}
                                </span>
                                {match?.matchedApplicant && (
                                  <button
                                    type="button"
                                    onClick={() => onSelectApplicant(match.matchedApplicant!)}
                                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] hover:underline cursor-pointer"
                                  >
                                    <UserCheck className="h-3 w-3" />
                                    <span>En Banco revisado</span>
                                  </button>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top max-w-[290px]">
                                <span className="font-medium text-slate-900 block">
                                  {r.programa}
                                </span>
                                {r.competenciaLaboral && (
                                  <span
                                    className="text-[11px] text-slate-500 line-clamp-2 mt-0.5"
                                    title={r.competenciaLaboral}
                                  >
                                    {r.competenciaLaboral}
                                  </span>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top whitespace-nowrap">
                                <span className="font-mono font-medium text-slate-800 block">
                                  {r.codigoContratacion}
                                </span>
                                <span className="text-[11px] text-slate-500 block mt-0.5">
                                  {r.tipoFormacion.replace('Formación para el trabajo - ', '')} ·{' '}
                                  {r.cantidadInstructores} req.
                                </span>
                                {match?.matchedVacancy && (
                                  <button
                                    type="button"
                                    onClick={onNavigateToVacancies}
                                    className="mt-1 text-[11px] font-medium text-[#0B479D] hover:underline cursor-pointer"
                                  >
                                    Vacante cargada
                                  </button>
                                )}
                              </td>

                              <td className="py-3 px-4 align-top">
                                <span className="text-slate-800 font-medium block">
                                  {r.nivelEducacion}
                                </span>
                                <span className="text-[11px] text-slate-500 block mt-0.5">
                                  {r.municipio}, {r.departamento}
                                </span>
                              </td>

                              <td className="py-3 px-4 align-top">
                                {r.celular && (
                                  <span className="font-mono text-[11px] text-slate-800 block">
                                    {r.celular}
                                  </span>
                                )}
                                {r.correo && (
                                  <span
                                    className="text-[11px] text-slate-500 block truncate max-w-[175px]"
                                    title={r.correo}
                                  >
                                    {r.correo}
                                  </span>
                                )}
                              </td>

                              <td className="py-3 px-4 text-right align-top whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedRegistro(r)}
                                    title="Ver ficha completa"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#0B479D] bg-[#EEF4FC] rounded-full hover:bg-[#DCEAFE] cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>Ver</span>
                                  </button>
                                  {isSafeHttpUrl(r.link) && (
                                    <a
                                      href={r.link}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title="Abrir inscripción en portal SENA"
                                      className="p-1.5 text-slate-400 hover:text-[#0B479D] rounded-full hover:bg-[#EEF4FC]"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                <div className="px-5 py-3 border-t border-[#E5EAF2] bg-[#F8FAFD] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <span>
                      Mostrando{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {filteredRegistros.length === 0 ? 0 : (safePage - 1) * pageSize + 1}
                      </span>
                      –
                      <span className="font-mono font-semibold text-slate-900">
                        {Math.min(safePage * pageSize, filteredRegistros.length)}
                      </span>{' '}
                      de{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {filteredRegistros.length}
                      </span>
                    </span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                      aria-label="Registros por página"
                      className="px-2 py-1 border border-[#D8E1EE] rounded-lg bg-white text-xs"
                    >
                      <option value={25}>25 / pág.</option>
                      <option value={50}>50 / pág.</option>
                      <option value={100}>100 / pág.</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-[#D8E1EE] rounded-full hover:border-[#0B479D] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Anterior</span>
                    </button>
                    <span className="px-2 font-mono text-slate-700">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-[#D8E1EE] rounded-full hover:border-[#0B479D] disabled:opacity-40 cursor-pointer"
                    >
                      <span>Siguiente</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              /* Tab 2: Grouped Dynamic Summary */
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F8FAFD] border-b border-[#E5EAF2] text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <th className="py-3 px-4">Agrupación</th>
                      <th className="py-3 px-4 text-right">Postulados</th>
                      <th className="py-3 px-4 w-44">Participación</th>
                      <th className="py-3 px-4 text-center">Presencial / Virtual</th>
                      <th className="py-3 px-4 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F7] text-xs">
                    {groupedQueryRows.map((grp) => {
                      const pct =
                        filteredRegistros.length > 0
                          ? (grp.count / filteredRegistros.length) * 100
                          : 0;
                      return (
                        <tr key={grp.label} className="hover:bg-[#F8FAFD]/80 transition-colors">
                          <td className="py-3 px-4">
                            <span className="font-medium text-slate-900 block">{grp.label}</span>
                            {grp.sublabel && (
                              <span className="text-[11px] text-slate-500 block">
                                {grp.sublabel}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {grp.count.toLocaleString('es-CO')}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 bg-[#EEF2F7] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#0B479D] rounded-full"
                                  style={{ width: `${Math.min(100, Math.max(3, pct * 2.5))}%` }}
                                />
                              </div>
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums w-11 text-right">
                                {pct.toFixed(1)}%
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-center font-mono text-[11px] text-slate-600 tabular-nums">
                            {grp.presencial} / {grp.virtual}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setPage(1);
                                if (groupDim === 'programa') setFilterPrograma(grp.label);
                                else if (groupDim === 'codigoContratacion') setFilterNec(grp.label);
                                else if (groupDim === 'competenciaLaboral')
                                  setFilterCompetencia(grp.label);
                                else if (groupDim === 'municipio') setFilterMunicipio(grp.label);
                                else if (groupDim === 'nivelEducacion') setFilterNivel(grp.label);
                                setQueryTab('registros');
                              }}
                              className="text-[#0B479D] hover:underline font-medium cursor-pointer"
                            >
                              Consultar ({grp.count})
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#EEF4FC]/70 border-t border-[#D8E1EE] text-xs font-semibold text-slate-900">
                      <td className="py-3 px-4">
                        Total ({groupedQueryRows.length} grupos)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {filteredRegistros.length.toLocaleString('es-CO')}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">100.0%</td>
                      <td colSpan={2} className="py-3 px-4" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Full Record Inspector Modal */}
      {selectedRegistro && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setSelectedRegistro(null)}
        >
          <div
            className="bg-white border border-[#E5EAF2] rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#E5EAF2] flex items-start justify-between gap-4">
              <div>
                <span className="text-xs font-mono font-semibold text-[#0B479D]">
                  {selectedRegistro.idInscripcion} · {selectedRegistro.codigoContratacion}
                </span>
                <h3 className="text-lg font-semibold text-slate-900 mt-0.5">
                  {selectedRegistro.nombre}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedRegistro.tipoIdentificacion}:{' '}
                  <span className="font-mono text-slate-800">
                    {selectedRegistro.identificacion}
                  </span>{' '}
                  · Estado: <span className="font-medium text-[#15803D]">{selectedRegistro.estado}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRegistro(null)}
                aria-label="Cerrar detalle"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-full hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-[#F8FAFD] border border-[#E5EAF2] rounded-xl p-3 space-y-1">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-[#0B479D]" />
                    Centro / Regional
                  </span>
                  <p className="font-medium text-slate-900">
                    {selectedRegistro.centroFormacion || '—'}{' '}
                    {selectedRegistro.identCentro ? `(${selectedRegistro.identCentro})` : ''}
                  </p>
                  <p className="text-slate-600">{selectedRegistro.regional || '—'}</p>
                </div>

                <div className="bg-[#F8FAFD] border border-[#E5EAF2] rounded-xl p-3 space-y-1">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#16A34A]" />
                    Residencia y Contacto
                  </span>
                  <p className="font-medium text-slate-900">
                    {selectedRegistro.municipio}, {selectedRegistro.departamento}
                  </p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-600">
                    {selectedRegistro.celular && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="h-3 w-3" />
                        {selectedRegistro.celular}
                      </span>
                    )}
                    {selectedRegistro.correo && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="h-3 w-3" />
                        {selectedRegistro.correo}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-[#F8FAFD] border border-[#E5EAF2] rounded-xl p-3.5 space-y-2">
                <div>
                  <span className="text-slate-500 block">Programa de formación</span>
                  <p className="font-semibold text-slate-900">
                    {selectedRegistro.codigoPrograma ? `${selectedRegistro.codigoPrograma} — ` : ''}
                    {selectedRegistro.programa}
                  </p>
                </div>
                {selectedRegistro.competenciaLaboral && (
                  <div>
                    <span className="text-slate-500 block">Competencia laboral</span>
                    <p className="text-slate-800">
                      {selectedRegistro.codigoCompetencia
                        ? `${selectedRegistro.codigoCompetencia} — `
                        : ''}
                      {selectedRegistro.competenciaLaboral}
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div>
                    <span className="text-slate-500 block">Modalidad</span>
                    <span className="font-medium text-slate-800">
                      {selectedRegistro.tipoFormacion}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Nivel educativo</span>
                    <span className="font-medium text-slate-800">
                      {selectedRegistro.nivelEducacion}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Fecha inscripción</span>
                    <span className="font-medium text-slate-800">
                      {formatShortDateCo(selectedRegistro.fechaCreacion)}
                    </span>
                  </div>
                </div>
              </div>

              {selectedRegistro.perfil && (
                <div className="bg-white border border-[#E5EAF2] rounded-xl p-3.5">
                  <span className="font-semibold text-slate-800 block mb-1.5">
                    Perfil requerido en la necesidad
                  </span>
                  <p className="text-slate-700 whitespace-pre-line leading-relaxed">
                    {selectedRegistro.perfil}
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-[#E5EAF2] bg-[#F8FAFD] flex items-center justify-between gap-3">
              {crossRefMap.get(selectedRegistro.id)?.matchedApplicant ? (
                <button
                  type="button"
                  onClick={() => {
                    const matched = crossRefMap.get(selectedRegistro.id)?.matchedApplicant;
                    setSelectedRegistro(null);
                    if (matched) onSelectApplicant(matched);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] cursor-pointer"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>Ver documentos revisados en Banco</span>
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Instructores requeridos en esta NEC: {selectedRegistro.cantidadInstructores}
                </span>
              )}

              <div className="flex items-center gap-2">
                {isSafeHttpUrl(selectedRegistro.link) && (
                  <a
                    href={selectedRegistro.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82]"
                  >
                    <span>Abrir ficha SENA</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRegistro(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#D8E1EE] rounded-full hover:bg-slate-50 cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
