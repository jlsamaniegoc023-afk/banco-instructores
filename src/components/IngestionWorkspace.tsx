import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  FileArchive,
  FileImage,
  FileText,
  FolderArchive,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BatchQueueItem, DocumentRecord } from '../types/documents';

interface IngestionWorkspaceProps {
  queue: BatchQueueItem[];
  isProcessing: boolean;
  globalError: string | null;
  skippedNotice: string | null;
  onDismissError: () => void;
  onFilesSelected: (files: FileList | File[]) => void;
  onRetryFailed: () => void;
  onClearQueue: () => void;
  onInspectDocument: (doc: DocumentRecord) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function IngestionWorkspace({
  queue,
  isProcessing,
  globalError,
  skippedNotice,
  onDismissError,
  onFilesSelected,
  onRetryFailed,
  onClearQueue,
  onInspectDocument,
}: IngestionWorkspaceProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  const completedCount = queue.filter((q) => q.status === 'completado').length;
  const errorCount = queue.filter((q) => q.status === 'error').length;
  const pendingCount = queue.filter(
    (q) => q.status === 'en_cola' || q.status === 'analizando'
  ).length;
  const progressPct =
    queue.length > 0 ? Math.round(((completedCount + errorCount) / queue.length) * 100) : 0;

  // Group queue cleanly by ZIP package (ordered naturally)
  const groupedQueue = useMemo(() => {
    const map = new Map<string, BatchQueueItem[]>();
    for (const item of queue) {
      const key = item.zipSource || 'Carga directa';
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }))
      .map(([groupName, items]) => ({
        groupName,
        items: [...items].sort((a, b) =>
          (a.rutaInterna || a.fileName).localeCompare(b.rutaInterna || b.fileName, 'es', {
            numeric: true,
            sensitivity: 'base',
          })
        ),
      }));
  }, [queue]);

  const toggleGroup = (name: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Carga y Análisis Documental
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Sube múltiples archivos comprimidos (.zip) o documentos en PDF e imagen al mismo tiempo.
            Todos los paquetes se ordenan por lote y archivo para extraer y clasificar su
            información automáticamente.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {errorCount > 0 && !isProcessing && (
            <button
              type="button"
              onClick={onRetryFailed}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reintentar fallidos ({errorCount})</span>
            </button>
          )}
          {queue.length > 0 && !isProcessing && (
            <button
              type="button"
              onClick={onClearQueue}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar historial de carga</span>
            </button>
          )}
        </div>
      </div>

      {globalError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-4 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-red-900">Aviso durante el procesamiento</p>
              <p className="mt-0.5 text-red-700">{globalError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="text-xs font-medium text-red-700 hover:text-red-900 whitespace-nowrap cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {skippedNotice && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
          {skippedNotice}
        </div>
      )}

      {/* Dropzone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative rounded-xl border-2 border-dashed transition-colors bg-white p-8 md:p-10 text-center ${
          isDragging
            ? 'border-blue-600 bg-blue-50/40'
            : 'border-slate-300 hover:border-slate-400'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".zip,.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,application/zip,application/pdf,image/*"
          className="sr-only"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onFilesSelected(e.target.files);
              e.target.value = '';
            }
          }}
        />

        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
          <Upload className="h-5 w-5" />
        </div>

        <h2 className="mt-4 text-base font-semibold text-slate-900">
          Arrastra aquí uno o varios archivos comprimidos (.zip) o certificados en PDF / imagen
        </h2>
        <p className="mt-1.5 text-sm text-slate-500">
          Soporta carga múltiple simultánea de paquetes ZIP con subcarpetas, archivos PDF e
          imágenes PNG, JPG o WEBP.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileArchive className="h-4 w-4" />
            <span>Seleccionar Varios ZIP o Documentos</span>
          </button>
        </div>

        <div className="mt-6 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-slate-500">
          <span>Descompresión simultánea de múltiples ZIP</span>
          <span aria-hidden="true">·</span>
          <span>Ordenamiento automático por lote y carpeta</span>
          <span aria-hidden="true">·</span>
          <span>Procesamiento en bloque de alta velocidad</span>
          <span aria-hidden="true">·</span>
          <span>Reporte estructurado por Hoja de Vida</span>
        </div>
      </div>

      {/* Live Grouped Queue */}
      {queue.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Lotes y Documentos Ordenados ({groupedQueue.length} paquete
                  {groupedQueue.length === 1 ? '' : 's'} · {queue.length} archivos)
                </h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {completedCount} clasificados · {pendingCount} pendientes
                  {errorCount > 0 ? ` · ${errorCount} con error` : ''}
                </span>
              </div>
              {isProcessing && (
                <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-700 tabular-nums">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    Procesando {completedCount + errorCount} de {queue.length} archivos (
                    {progressPct}%)
                  </span>
                </div>
              )}
            </div>

            {isProcessing && (
              <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-700 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-200">
            {groupedQueue.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.groupName]);
              const doneInGroup = group.items.filter((i) => i.status === 'completado').length;
              const errInGroup = group.items.filter((i) => i.status === 'error').length;

              return (
                <div key={group.groupName}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.groupName)}
                    className="w-full px-5 py-2.5 bg-slate-50/50 hover:bg-slate-100/70 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                      )}
                      <FolderArchive className="h-4 w-4 text-blue-700 shrink-0" />
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {group.groupName}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                      {doneInGroup}/{group.items.length} clasificados
                      {errInGroup > 0 ? ` · ${errInGroup} error` : ''}
                    </div>
                  </button>

                  {!isCollapsed && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-y border-slate-100 text-xs font-medium text-slate-500 bg-white">
                            <th className="py-2 px-4 w-12 text-right">#</th>
                            <th className="py-2 px-4">Archivo / Ruta</th>
                            <th className="py-2 px-4 text-right">Tamaño</th>
                            <th className="py-2 px-4">Clasificación y Datos</th>
                            <th className="py-2 px-4">Estado</th>
                            <th className="py-2 px-4 text-right">Acción</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {group.items.map((item, idx) => {
                            const isPdf = item.mimeType === 'application/pdf';
                            const doc = item.documentRecord;
                            return (
                              <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                                <td className="py-2 px-4 text-right font-mono text-xs text-slate-400 tabular-nums">
                                  {idx + 1}
                                </td>
                                <td className="py-2 px-4">
                                  <div className="flex items-center gap-2.5 max-w-[300px]">
                                    {isPdf ? (
                                      <FileText className="h-4 w-4 text-slate-400 shrink-0" />
                                    ) : (
                                      <FileImage className="h-4 w-4 text-slate-400 shrink-0" />
                                    )}
                                    <div className="min-w-0">
                                      <p
                                        className="font-medium text-slate-900 truncate"
                                        title={item.rutaInterna || item.fileName}
                                      >
                                        {item.fileName}
                                      </p>
                                      {item.rutaInterna && item.rutaInterna !== item.fileName && (
                                        <p className="text-[11px] text-slate-400 truncate">
                                          {item.rutaInterna}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="py-2 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                  {formatBytes(item.sizeBytes)}
                                </td>
                                <td className="py-2 px-4">
                                  {doc ? (
                                    <div className="text-xs">
                                      <p className="font-medium text-slate-900">
                                        {doc.categoria === 'hoja_de_vida'
                                          ? 'Hoja de Vida / CV'
                                          : doc.categoria === 'academico'
                                            ? 'Certificado Académico'
                                            : doc.categoria === 'laboral'
                                              ? 'Certificación Laboral'
                                              : 'Otro Documento'}{' '}
                                        · {doc.aspiranteNombre}
                                      </p>
                                      <p className="text-slate-500 truncate max-w-[300px]">
                                        {doc.institucionOEmpresa} · {doc.tituloOCargo}
                                      </p>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-400">
                                      Pendiente de lectura
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-4">
                                  {item.status === 'en_cola' && (
                                    <span className="text-xs text-slate-500">En cola</span>
                                  )}
                                  {item.status === 'analizando' && (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      <span>Analizando OCR...</span>
                                    </span>
                                  )}
                                  {item.status === 'completado' && (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                      <span>Clasificado</span>
                                    </span>
                                  )}
                                  {item.status === 'error' && (
                                    <span
                                      className="inline-flex items-center gap-1.5 text-xs text-red-700 max-w-[240px] truncate"
                                      title={item.errorMessage}
                                    >
                                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                      <span>{item.errorMessage || 'Error en análisis'}</span>
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-4 text-right">
                                  {doc ? (
                                    <button
                                      type="button"
                                      onClick={() => onInspectDocument(doc)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:text-blue-900 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                      <span>Inspeccionar</span>
                                    </button>
                                  ) : (
                                    <span className="text-xs text-slate-300">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
