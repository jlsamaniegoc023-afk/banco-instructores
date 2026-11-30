import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Briefcase,
  Eye,
  FileCheck2,
  FileText,
  GraduationCap,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DocumentCategory, DocumentRecord } from '../types/documents';

interface ClassifiedDocumentsViewProps {
  documents: DocumentRecord[];
  onSelectDocument: (doc: DocumentRecord) => void;
  onDeleteDocument: (docId: string) => void;
  onNavigateToUpload: () => void;
}

type SortKey = 'zip_archivo' | 'aspirante' | 'fecha_desc' | 'fecha_asc' | 'categoria';

const CATEGORY_LABEL: Record<DocumentCategory, string> = {
  hoja_de_vida: 'Hoja de Vida / CV',
  academico: 'Certificado Académico',
  laboral: 'Certificación Laboral',
  otro: 'Otro Documento',
};

const CATEGORY_RANK: Record<DocumentCategory, number> = {
  hoja_de_vida: 0,
  academico: 1,
  laboral: 2,
  otro: 3,
};

function getSortableDate(d: DocumentRecord): string {
  const candidate = d.fechaFin || d.fechaEmision || d.fechaInicio || '';
  return candidate.toLowerCase().includes('no ') ? '' : candidate;
}

export function ClassifiedDocumentsView({
  documents,
  onSelectDocument,
  onDeleteDocument,
  onNavigateToUpload,
}: ClassifiedDocumentsViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'todos' | DocumentCategory>('todos');
  const [sortBy, setSortBy] = useState<SortKey>('zip_archivo');

  const counts = useMemo(() => {
    return {
      todos: documents.length,
      hoja_de_vida: documents.filter((d) => d.categoria === 'hoja_de_vida').length,
      academico: documents.filter((d) => d.categoria === 'academico').length,
      laboral: documents.filter((d) => d.categoria === 'laboral').length,
      otro: documents.filter((d) => d.categoria === 'otro').length,
    };
  }, [documents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = documents.filter((d) => {
      if (categoryFilter !== 'todos' && d.categoria !== categoryFilter) return false;
      if (!q) return true;
      return (
        d.archivoOrigen.toLowerCase().includes(q) ||
        (d.archivoContenedorZip || '').toLowerCase().includes(q) ||
        d.aspiranteNombre.toLowerCase().includes(q) ||
        d.aspiranteIdentificacion.toLowerCase().includes(q) ||
        d.institucionOEmpresa.toLowerCase().includes(q) ||
        d.tituloOCargo.toLowerCase().includes(q) ||
        d.carreraOProfesion.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'aspirante') {
        return a.aspiranteNombre.localeCompare(b.aspiranteNombre, 'es', { sensitivity: 'base' });
      }
      if (sortBy === 'fecha_desc') {
        return getSortableDate(b).localeCompare(getSortableDate(a));
      }
      if (sortBy === 'fecha_asc') {
        return getSortableDate(a).localeCompare(getSortableDate(b));
      }
      if (sortBy === 'categoria') {
        const catDiff = CATEGORY_RANK[a.categoria] - CATEGORY_RANK[b.categoria];
        if (catDiff !== 0) return catDiff;
        return a.aspiranteNombre.localeCompare(b.aspiranteNombre, 'es', { sensitivity: 'base' });
      }
      // zip_archivo default natural order
      const zipA = a.archivoContenedorZip || 'Carga directa';
      const zipB = b.archivoContenedorZip || 'Carga directa';
      const zipCmp = zipA.localeCompare(zipB, 'es', { numeric: true, sensitivity: 'base' });
      if (zipCmp !== 0) return zipCmp;
      return (a.rutaInterna || a.archivoOrigen).localeCompare(
        b.rutaInterna || b.archivoOrigen,
        'es',
        { numeric: true, sensitivity: 'base' }
      );
    });
  }, [documents, search, categoryFilter, sortBy]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Todos los Documentos Clasificados
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Inventario ordenado de todos los archivos PDF e imágenes leídos, analizados por OCR y
          clasificados por categoría documental.
        </p>
      </div>

      {/* Search, Sort & Classification Tabs */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'todos', label: `Todos (${counts.todos})` },
                { id: 'hoja_de_vida', label: `Hojas de Vida (${counts.hoja_de_vida})` },
                { id: 'academico', label: `Académicos (${counts.academico})` },
                { id: 'laboral', label: `Laborales (${counts.laboral})` },
                { id: 'otro', label: `Otros (${counts.otro})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === tab.id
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
                placeholder="Buscar documento, ZIP o aspirante..."
                className="w-full pl-4 pr-10 py-2 text-sm bg-white border border-[#D8E1EE] rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0B479D]"
              />
              <Search className="h-4 w-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-[#D8E1EE] rounded-full text-xs text-slate-600 shrink-0">
              <ArrowUpDown className="h-3.5 w-3.5 text-[#0B479D] shrink-0" />
              <label htmlFor="sort-classified" className="sr-only">
                Ordenar documentos
              </label>
              <select
                id="sort-classified"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="bg-transparent text-slate-800 font-medium focus:outline-none cursor-pointer"
              >
                <option value="zip_archivo">Ordenar: Paquete ZIP y Archivo</option>
                <option value="aspirante">Ordenar: Aspirante (A-Z)</option>
                <option value="categoria">Ordenar: Clasificación</option>
                <option value="fecha_desc">Ordenar: Fecha más reciente</option>
                <option value="fecha_asc">Ordenar: Fecha más antigua</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {documents.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EBF3FE] text-[#0B479D]">
            <FileText className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Aún no hay documentos clasificados
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Carga uno o varios archivos comprimidos (.zip), PDFs o imágenes para leerlos,
            ordenarlos y clasificarlos automáticamente.
          </p>
          <button
            type="button"
            onClick={onNavigateToUpload}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] transition-colors cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>Cargar Documentos</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            Sin documentos que coincidan con el filtro seleccionado
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5EAF2] bg-[#F8FAFD] text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Archivo / Paquete ZIP</th>
                  <th className="py-3 px-4">Clasificación</th>
                  <th className="py-3 px-4">Aspirante</th>
                  <th className="py-3 px-4">Institución / Empresa</th>
                  <th className="py-3 px-4">Título / Cargo y Carrera</th>
                  <th className="py-3 px-4">Fechas / Duración</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((doc) => {
                  const Icon =
                    doc.categoria === 'hoja_de_vida'
                      ? FileCheck2
                      : doc.categoria === 'academico'
                        ? GraduationCap
                        : doc.categoria === 'laboral'
                          ? Briefcase
                          : FileText;
                  return (
                    <tr
                      key={doc.id}
                      onClick={() => onSelectDocument(doc)}
                      className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 max-w-[220px]">
                        <p className="font-medium text-slate-900 truncate" title={doc.archivoOrigen}>
                          {doc.archivoOrigen}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {doc.archivoContenedorZip ? `ZIP: ${doc.archivoContenedorZip}` : 'Carga directa'}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                          <Icon className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          <span>{CATEGORY_LABEL[doc.categoria]}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 max-w-[200px]">
                        <p className="text-slate-900 truncate">{doc.aspiranteNombre}</p>
                        <p className="text-xs font-mono text-slate-500 tabular-nums truncate">
                          {doc.aspiranteIdentificacion}
                        </p>
                      </td>
                      <td className="py-3 px-4 max-w-[210px]">
                        <p className="text-slate-900 truncate">{doc.institucionOEmpresa}</p>
                        {doc.ubicacion && (
                          <p className="text-xs text-slate-500 truncate">{doc.ubicacion}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-[230px]">
                        <p className="text-slate-900 truncate">{doc.tituloOCargo}</p>
                        <p className="text-xs text-slate-500 truncate">{doc.carreraOProfesion}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {doc.fechaInicio || doc.fechaFin ? (
                          <div>
                            <p className="font-mono text-slate-800">
                              {doc.fechaInicio || '?'} — {doc.fechaFin || doc.fechaEmision}
                            </p>
                            {doc.duracionTexto && (
                              <p className="text-slate-500">{doc.duracionTexto}</p>
                            )}
                          </div>
                        ) : (
                          <span className="font-mono text-slate-800">{doc.fechaEmision}</span>
                        )}
                      </td>
                      <td
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectDocument(doc)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#0B479D] border border-[#BBD0F0] hover:bg-[#EEF4FC] rounded-full transition-colors cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Detalle</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteDocument(doc.id)}
                            aria-label={`Eliminar ${doc.archivoOrigen}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-full transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
