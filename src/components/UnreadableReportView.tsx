import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileWarning,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { FailedDocumentReason, FailedDocumentRecord } from '../types/documents';

interface UnreadableReportViewProps {
  failedDocuments: FailedDocumentRecord[];
  isRetrying: boolean;
  onRetryItem: (item: FailedDocumentRecord) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
  onExportExcel: () => void;
  onNavigateToUpload: () => void;
}

const REASON_LABEL: Record<FailedDocumentReason, string> = {
  formato_no_compatible: 'Formato no compatible',
  archivo_vacio_o_danado: 'Archivo vacío o dañado',
  error_ocr: 'Error de lectura OCR',
  cuota_api: 'Límite de cuota API',
  omitido_lote: 'Omitido en lote',
};

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UnreadableReportView({
  failedDocuments,
  isRetrying,
  onRetryItem,
  onDeleteItem,
  onClearAll,
  onExportExcel,
  onNavigateToUpload,
}: UnreadableReportViewProps) {
  const [search, setSearch] = useState('');
  const [reasonFilter, setReasonFilter] = useState<'todos' | FailedDocumentReason>('todos');

  const counts = useMemo(() => {
    const byReason: Record<FailedDocumentReason, number> = {
      formato_no_compatible: 0,
      archivo_vacio_o_danado: 0,
      error_ocr: 0,
      cuota_api: 0,
      omitido_lote: 0,
    };
    const packages = new Set<string>();
    for (const f of failedDocuments) {
      byReason[f.motivo] += 1;
      packages.add(f.archivoContenedorZip || 'Carga directa');
    }
    return { total: failedDocuments.length, packages: packages.size, byReason };
  }, [failedDocuments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...failedDocuments]
      .filter((item) => {
        if (reasonFilter !== 'todos' && item.motivo !== reasonFilter) return false;
        if (!q) return true;
        return (
          item.archivoOrigen.toLowerCase().includes(q) ||
          item.archivoContenedorZip.toLowerCase().includes(q) ||
          (item.rutaInterna || '').toLowerCase().includes(q) ||
          item.detalleError.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const pkgCmp = a.archivoContenedorZip.localeCompare(b.archivoContenedorZip, 'es', {
          numeric: true,
          sensitivity: 'base',
        });
        if (pkgCmp !== 0) return pkgCmp;
        return (a.rutaInterna || a.archivoOrigen).localeCompare(
          b.rutaInterna || b.archivoOrigen,
          'es',
          { numeric: true, sensitivity: 'base' }
        );
      });
  }, [failedDocuments, search, reasonFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Informe de Documentos No Leídos
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Registro consolidado de los archivos que no pudieron leerse por formato incompatible,
            archivo dañado, vacío o fallo durante la lectura OCR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {failedDocuments.length > 0 && (
            <>
              <button
                type="button"
                onClick={onExportExcel}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#15803D] bg-white border border-[#16A34A] rounded-full hover:bg-[#F0FDF4] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#D8E1EE] rounded-full hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Limpiar informe</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Summary Bar */}
      <div className="bg-white border border-[#E5EAF2] rounded-2xl px-5 py-3.5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
        <div>
          <span className="text-slate-500">Total no leídos: </span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {counts.total}
          </span>
        </div>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <div>
          <span className="text-slate-500">Paquetes afectados: </span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {counts.packages}
          </span>
        </div>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <div>
          <span className="text-slate-500">Error OCR: </span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {counts.byReason.error_ocr}
          </span>
        </div>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <div>
          <span className="text-slate-500">Formato no compatible: </span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {counts.byReason.formato_no_compatible}
          </span>
        </div>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <div>
          <span className="text-slate-500">Vacíos / dañados: </span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {counts.byReason.archivo_vacio_o_danado}
          </span>
        </div>
      </div>

      {/* Search & Reason Filter */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between bg-white p-3.5 border border-[#E5EAF2] rounded-2xl">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por paquete ZIP, nombre de archivo o motivo..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-[#D8E1EE] rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0B479D]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          {(
            [
              { id: 'todos', label: `Todos (${counts.total})` },
              { id: 'error_ocr', label: `Error OCR (${counts.byReason.error_ocr})` },
              {
                id: 'formato_no_compatible',
                label: `Formato (${counts.byReason.formato_no_compatible})`,
              },
              {
                id: 'archivo_vacio_o_danado',
                label: `Dañados (${counts.byReason.archivo_vacio_o_danado})`,
              },
              { id: 'cuota_api', label: `Cuota API (${counts.byReason.cuota_api})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setReasonFilter(tab.id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                reasonFilter === tab.id
                  ? 'bg-[#0B479D] border-[#0B479D] text-white'
                  : 'bg-white border-[#0B479D] text-[#0B479D] hover:bg-[#EEF4FC]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {failedDocuments.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0]">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Todos los documentos procesados se leyeron correctamente
          </h2>
          <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
            Si algún archivo dentro de tus paquetes ZIP está dañado, vacío, en formato no compatible
            o falla durante la lectura OCR, aparecerá registrado aquí con el detalle exacto.
          </p>
          <button
            type="button"
            onClick={onNavigateToUpload}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0B479D] rounded-full hover:bg-[#093A82] transition-colors cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>Ir a Carga de Documentos</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No hay registros que coincidan con el filtro actual
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E5EAF2] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5EAF2] bg-[#F8FAFD] text-xs font-medium text-slate-500">
                  <th className="py-3 px-4 w-10 text-right">#</th>
                  <th className="py-3 px-4">Paquete ZIP / Origen</th>
                  <th className="py-3 px-4">Archivo / Ruta Interna</th>
                  <th className="py-3 px-4">Motivo</th>
                  <th className="py-3 px-4">Detalle del Error</th>
                  <th className="py-3 px-4 text-right">Tamaño</th>
                  <th className="py-3 px-4">Fecha</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F7] text-xs">
                {filtered.map((item, idx) => {
                  const canRetry = Boolean(item.batchId && item.itemId);
                  return (
                    <tr key={item.id} className="hover:bg-[#F8FAFD] transition-colors">
                      <td className="py-3 px-4 text-right font-mono text-slate-400 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4 max-w-[210px] font-medium text-slate-900 truncate">
                        {item.archivoContenedorZip}
                      </td>
                      <td className="py-3 px-4 max-w-[240px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileWarning className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {item.archivoOrigen}
                            </p>
                            {item.rutaInterna && item.rutaInterna !== item.archivoOrigen && (
                              <p className="text-[11px] text-slate-400 truncate">
                                {item.rutaInterna}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>{REASON_LABEL[item.motivo]}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 max-w-[300px] text-slate-600">
                        {item.detalleError}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {formatBytes(item.tamanoBytes)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {new Date(item.fechaIntento).toLocaleString('es-ES')}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canRetry && (
                            <button
                              type="button"
                              disabled={isRetrying}
                              onClick={() => onRetryItem(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-[#0B479D] border border-[#BBD0F0] hover:bg-[#EEF4FC] rounded-full transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Reintentar</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteItem(item.id)}
                            aria-label={`Descartar ${item.archivoOrigen}`}
                            className="inline-flex h-8 w-8 items-center justify-center text-slate-400 border border-[#E5EAF2] hover:text-red-700 hover:bg-red-50 hover:border-red-200 rounded-full transition-colors cursor-pointer"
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
