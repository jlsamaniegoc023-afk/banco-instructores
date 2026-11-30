import { useMemo, useState } from 'react';
import { ArrowUpDown, Briefcase, Eye, GraduationCap, Search, Trash2, Upload } from 'lucide-react';
import type { DocumentRecord } from '../types/documents';

interface CertificatesTableViewProps {
  mode: 'academico' | 'laboral';
  documents: DocumentRecord[];
  onSelectDocument: (doc: DocumentRecord) => void;
  onDeleteDocument: (docId: string) => void;
  onNavigateToUpload: () => void;
}

type CertSortKey = 'zip_archivo' | 'aspirante' | 'fecha_desc' | 'fecha_asc' | 'entidad';

function getSortableDate(d: DocumentRecord): string {
  const candidate = d.fechaFin || d.fechaEmision || d.fechaInicio || '';
  return candidate.toLowerCase().includes('no ') ? '' : candidate;
}

export function CertificatesTableView({
  mode,
  documents,
  onSelectDocument,
  onDeleteDocument,
  onNavigateToUpload,
}: CertificatesTableViewProps) {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<CertSortKey>('aspirante');

  const scopedDocs = useMemo(
    () => documents.filter((d) => d.categoria === mode),
    [documents, mode]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? scopedDocs
      : scopedDocs.filter(
          (d) =>
            d.aspiranteNombre.toLowerCase().includes(q) ||
            d.institucionOEmpresa.toLowerCase().includes(q) ||
            d.tituloOCargo.toLowerCase().includes(q) ||
            d.carreraOProfesion.toLowerCase().includes(q) ||
            (d.archivoContenedorZip || '').toLowerCase().includes(q) ||
            (d.folioORegistro || '').toLowerCase().includes(q)
        );

    return [...list].sort((a, b) => {
      if (sortBy === 'fecha_desc') return getSortableDate(b).localeCompare(getSortableDate(a));
      if (sortBy === 'fecha_asc') return getSortableDate(a).localeCompare(getSortableDate(b));
      if (sortBy === 'entidad') {
        return a.institucionOEmpresa.localeCompare(b.institucionOEmpresa, 'es', {
          sensitivity: 'base',
        });
      }
      if (sortBy === 'zip_archivo') {
        const z = (a.archivoContenedorZip || 'Carga directa').localeCompare(
          b.archivoContenedorZip || 'Carga directa',
          'es',
          { numeric: true, sensitivity: 'base' }
        );
        if (z !== 0) return z;
        return (a.rutaInterna || a.archivoOrigen).localeCompare(
          b.rutaInterna || b.archivoOrigen,
          'es',
          { numeric: true, sensitivity: 'base' }
        );
      }
      const nameCmp = a.aspiranteNombre.localeCompare(b.aspiranteNombre, 'es', {
        sensitivity: 'base',
      });
      if (nameCmp !== 0) return nameCmp;
      return getSortableDate(b).localeCompare(getSortableDate(a));
    });
  }, [scopedDocs, search, sortBy]);

  const isAcademic = mode === 'academico';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {isAcademic ? 'Certificados Académicos' : 'Certificaciones Laborales'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {isAcademic
            ? 'Títulos, diplomas, actas de grado y constancias educativas extraídas con institución, carrera, fechas y registro.'
            : 'Constancias y certificados de experiencia laboral en PDF o imagen con empresa, cargo, periodo, duración y funciones.'}
        </p>
      </div>

      {/* Search & Sort */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between bg-white p-3 border border-[#E5EAF2] rounded-2xl">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isAcademic
                  ? 'Buscar por aspirante, universidad, título o registro...'
                  : 'Buscar por aspirante, empresa, cargo o profesión...'
              }
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-[#D8E1EE] rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0B479D]"
            />
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-1.5 bg-white border border-[#D8E1EE] rounded-full text-xs text-slate-600 shrink-0">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <label htmlFor={`sort-${mode}`} className="sr-only">
              Ordenar certificados
            </label>
            <select
              id={`sort-${mode}`}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CertSortKey)}
              className="bg-transparent text-slate-800 font-medium focus:outline-none cursor-pointer"
            >
              <option value="aspirante">Ordenar: Aspirante (A-Z)</option>
              <option value="fecha_desc">Ordenar: Fecha más reciente</option>
              <option value="fecha_asc">Ordenar: Fecha más antigua</option>
              <option value="entidad">
                Ordenar: {isAcademic ? 'Institución (A-Z)' : 'Empresa (A-Z)'}
              </option>
              <option value="zip_archivo">Ordenar: Paquete ZIP y Archivo</option>
            </select>
          </div>
        </div>
        <div className="text-xs text-slate-500 tabular-nums px-2">
          {filtered.length} registro{filtered.length === 1 ? '' : 's'}
        </div>
      </div>

      {scopedDocs.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EBF3FE] text-[#0B479D] border border-[#CFE0FA]">
            {isAcademic ? <GraduationCap className="h-5 w-5" /> : <Briefcase className="h-5 w-5" />}
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            {isAcademic
              ? 'No hay certificados académicos registrados'
              : 'No hay certificaciones laborales registradas'}
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            {isAcademic
              ? 'Sube uno o varios paquetes ZIP con diplomas o actas en PDF para extraer automáticamente la institución, carrera y fechas.'
              : 'Sube constancias laborales en PDF o imagen para extraer empresa, cargo, duración y verificación OCR.'}
          </p>
          <button
            type="button"
            onClick={onNavigateToUpload}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] transition-colors cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>Cargar Documentos</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            Sin coincidencias para la búsqueda actual
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5EAF2] bg-[#F8FAFD] text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Aspirante</th>
                  <th className="py-3 px-4">
                    {isAcademic ? 'Institución Educativa' : 'Empresa / Entidad'}
                  </th>
                  <th className="py-3 px-4">
                    {isAcademic ? 'Título y Carrera' : 'Cargo y Área'}
                  </th>
                  <th className="py-3 px-4">
                    {isAcademic ? 'Emisión / Folio' : 'Periodo y Duración'}
                  </th>
                  <th className="py-3 px-4">Archivo / ZIP</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F7] text-sm">
                {filtered.map((doc) => (
                  <tr
                    key={doc.id}
                    onClick={() => onSelectDocument(doc)}
                    className="hover:bg-[#F8FAFD] transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{doc.aspiranteNombre}</p>
                      <p className="text-xs font-mono text-slate-500 tabular-nums">
                        {doc.aspiranteIdentificacion}
                      </p>
                    </td>
                    <td className="py-3 px-4 max-w-[220px]">
                      <p className="font-medium text-slate-900 truncate">
                        {doc.institucionOEmpresa}
                      </p>
                      {doc.ubicacion && (
                        <p className="text-xs text-slate-500 truncate">{doc.ubicacion}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 max-w-[240px]">
                      <p className="text-slate-900 truncate">{doc.tituloOCargo}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {doc.carreraOProfesion}
                        {isAcademic && doc.nivelAcademico ? ` · ${doc.nivelAcademico}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                      {isAcademic ? (
                        <div>
                          <p className="font-mono text-slate-800">{doc.fechaEmision}</p>
                          <p className="text-slate-500 truncate max-w-[160px]">
                            {doc.folioORegistro || 'Sin folio'}
                          </p>
                        </div>
                      ) : (
                        <div>
                          <p className="font-mono text-slate-800">
                            {doc.fechaInicio || '?'} — {doc.fechaFin || doc.fechaEmision}
                          </p>
                          <p className="text-slate-500">
                            {doc.duracionTexto || 'Duración no especificada'}
                          </p>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 max-w-[200px]">
                      <p className="text-xs text-slate-800 truncate" title={doc.archivoOrigen}>
                        {doc.archivoOrigen}
                      </p>
                      {doc.archivoContenedorZip && (
                        <p className="text-[11px] text-slate-400 truncate">
                          ZIP: {doc.archivoContenedorZip}
                        </p>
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
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B479D] border border-[#BBD0F0] hover:bg-[#EEF4FC] rounded-full transition-colors cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Detalle</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDocument(doc.id)}
                          aria-label={`Eliminar certificado ${doc.archivoOrigen}`}
                          className="inline-flex h-8 w-8 items-center justify-center text-slate-400 border border-[#E5EAF2] hover:text-red-700 hover:bg-red-50 hover:border-red-200 rounded-full transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
