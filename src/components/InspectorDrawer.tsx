import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Pencil,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ApplicantProfile,
  AuthenticityVerdict,
  DocumentCategory,
  DocumentRecord,
} from '../types/documents';
import { StatusIndicator } from './StatusIndicator';

interface InspectorDrawerProps {
  applicant: ApplicantProfile | null;
  document: DocumentRecord | null;
  onClose: () => void;
  onSelectDocument: (doc: DocumentRecord) => void;
  onSaveDocumentEdits: (id: string, updates: Partial<DocumentRecord>) => Promise<void>;
  onDeleteDocument: (id: string) => Promise<void>;
}

export function InspectorDrawer({
  applicant,
  document,
  onClose,
  onSelectDocument,
  onSaveDocumentEdits,
  onDeleteDocument,
}: InspectorDrawerProps) {
  const [activeTab, setActiveTab] = useState<'resumen' | 'forense' | 'preview' | 'ocr'>('resumen');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedOcr, setCopiedOcr] = useState(false);

  // Editable form state
  const [formState, setFormState] = useState({
    categoria: 'academico' as DocumentCategory,
    aspiranteNombre: '',
    aspiranteIdentificacion: '',
    institucionOEmpresa: '',
    tituloOCargo: '',
    carreraOProfesion: '',
    nivelAcademico: '',
    fechaEmision: '',
    fechaInicio: '',
    fechaFin: '',
    duracionTexto: '',
    ubicacion: '',
    folioORegistro: '',
    firmanteOCargoEmisor: '',
    veredicto: 'autentico' as AuthenticityVerdict,
  });

  useEffect(() => {
    if (document) {
      setFormState({
        categoria: document.categoria,
        aspiranteNombre: document.aspiranteNombre,
        aspiranteIdentificacion: document.aspiranteIdentificacion,
        institucionOEmpresa: document.institucionOEmpresa,
        tituloOCargo: document.tituloOCargo,
        carreraOProfesion: document.carreraOProfesion,
        nivelAcademico: document.nivelAcademico || '',
        fechaEmision: document.fechaEmision,
        fechaInicio: document.fechaInicio || '',
        fechaFin: document.fechaFin || '',
        duracionTexto: document.duracionTexto || '',
        ubicacion: document.ubicacion || '',
        folioORegistro: document.folioORegistro || '',
        firmanteOCargoEmisor: document.firmanteOCargoEmisor || '',
        veredicto: document.veredicto,
      });
      setIsEditing(false);
    }
  }, [document]);

  if (!applicant && !document) return null;

  const activeDoc = document ?? applicant?.documentos[0] ?? null;

  const handleSave = async () => {
    if (!activeDoc) return;
    setIsSaving(true);
    try {
      await onSaveDocumentEdits(activeDoc.id, formState);
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyOcr = async () => {
    if (!activeDoc?.textoOcrExtraido) return;
    await navigator.clipboard.writeText(activeDoc.textoOcrExtraido);
    setCopiedOcr(true);
    setTimeout(() => setCopiedOcr(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        className="relative w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        aria-label="Panel de inspección documental"
      >
        {/* Top bar */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">
              {applicant ? 'Ficha Consolidada del Aspirante' : 'Auditoría de Documento'}
            </p>
            <h2 className="text-lg font-semibold text-slate-900 truncate">
              {applicant ? applicant.nombreCompleto : activeDoc?.aspiranteNombre}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de inspección"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Applicant summary strip if applicant selected */}
        {applicant && (
          <div className="px-6 py-3.5 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block">Identificación</span>
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {applicant.identificacion}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Profesión Principal</span>
                <span className="font-medium text-slate-900 line-clamp-1">
                  {applicant.profesionPrincipal}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Nivel Máximo</span>
                <span className="font-medium text-slate-900">{applicant.nivelAcademicoMaximo}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Soportes Clasificados</span>
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {applicant.totalDocumentos} ({applicant.tieneHojaDeVida ? 'CV · ' : ''}
                  {applicant.documentosAcademicos} acad. · {applicant.documentosLaborales} lab.)
                </span>
              </div>
            </div>

            {applicant.evaluacionPerfil && applicant.evaluacionPerfil.estado !== 'sin_perfil' && (
              <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  <span className="font-medium text-slate-900">Verificación de Perfil: </span>
                  {applicant.evaluacionPerfil.observacionResumen}
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    applicant.evaluacionPerfil.estado === 'cumple'
                      ? 'text-emerald-700'
                      : applicant.evaluacionPerfil.estado === 'parcial'
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {applicant.evaluacionPerfil.estado === 'cumple'
                    ? 'Cumple perfil'
                    : applicant.evaluacionPerfil.estado === 'parcial'
                      ? 'Cumple parcial'
                      : 'No cumple'}{' '}
                  ({applicant.evaluacionPerfil.puntaje}%)
                </span>
              </div>
            )}

            {applicant.documentos.length > 1 && (
              <div className="pt-2 border-t border-slate-200/80">
                <p className="text-xs font-medium text-slate-500 mb-1.5">
                  Documentos vinculados ({applicant.documentos.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {applicant.documentos.map((d) => {
                    const selected = activeDoc?.id === d.id;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => onSelectDocument(d)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <FileText className="h-3 w-3 shrink-0" />
                        <span className="max-w-[170px] truncate">{d.archivoOrigen}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Active document tabs */}
        {activeDoc && (
          <>
            <div className="px-6 pt-3 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
              <div className="flex items-center gap-4 overflow-x-auto">
                {(
                  [
                    { id: 'resumen', label: 'Datos Extraídos' },
                    { id: 'forense', label: 'Análisis Forense' },
                    { id: 'preview', label: 'Documento Original' },
                    { id: 'ocr', label: 'Texto OCR' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeTab === tab.id
                        ? 'border-blue-700 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="pb-2 shrink-0">
                <StatusIndicator
                  verdict={activeDoc.veredicto}
                  confidence={activeDoc.indiceConfianza}
                  showConfidence
                />
              </div>
            </div>

            {/* Tab content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {activeTab === 'resumen' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-slate-500">
                      <span>Archivo: </span>
                      <span className="font-medium text-slate-800">{activeDoc.archivoOrigen}</span>
                      {activeDoc.archivoContenedorZip && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>ZIP: {activeDoc.archivoContenedorZip}</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {!isEditing ? (
                        <button
                          type="button"
                          onClick={() => setIsEditing(true)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Editar datos</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setIsEditing(false)}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={handleSave}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>{isSaving ? 'Guardando...' : 'Guardar'}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <label className="block">
                        <span className="text-slate-600 font-medium">Categoría</span>
                        <select
                          value={formState.categoria}
                          onChange={(e) =>
                            setFormState({
                              ...formState,
                              categoria: e.target.value as DocumentCategory,
                            })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-900"
                        >
                          <option value="hoja_de_vida">Hoja de Vida / CV</option>
                          <option value="academico">Certificado Académico</option>
                          <option value="laboral">Certificación Laboral</option>
                          <option value="otro">Otro Documento</option>
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Veredicto de Autenticidad</span>
                        <select
                          value={formState.veredicto}
                          onChange={(e) =>
                            setFormState({
                              ...formState,
                              veredicto: e.target.value as AuthenticityVerdict,
                            })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-900"
                        >
                          <option value="autentico">Auténtico</option>
                          <option value="revision">Revisión Requerida</option>
                          <option value="sospechoso">Sospechoso</option>
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Nombre del Aspirante</span>
                        <input
                          type="text"
                          value={formState.aspiranteNombre}
                          onChange={(e) =>
                            setFormState({ ...formState, aspiranteNombre: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Identificación</span>
                        <input
                          type="text"
                          value={formState.aspiranteIdentificacion}
                          onChange={(e) =>
                            setFormState({
                              ...formState,
                              aspiranteIdentificacion: e.target.value,
                            })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 font-mono"
                        />
                      </label>

                      <label className="block sm:col-span-2">
                        <span className="text-slate-600 font-medium">
                          Institución Educativa / Empresa Emisora
                        </span>
                        <input
                          type="text"
                          value={formState.institucionOEmpresa}
                          onChange={(e) =>
                            setFormState({ ...formState, institucionOEmpresa: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Título / Cargo</span>
                        <input
                          type="text"
                          value={formState.tituloOCargo}
                          onChange={(e) =>
                            setFormState({ ...formState, tituloOCargo: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Carrera / Profesión</span>
                        <input
                          type="text"
                          value={formState.carreraOProfesion}
                          onChange={(e) =>
                            setFormState({ ...formState, carreraOProfesion: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Fecha de Emisión</span>
                        <input
                          type="text"
                          value={formState.fechaEmision}
                          onChange={(e) =>
                            setFormState({ ...formState, fechaEmision: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 font-mono"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Duración</span>
                        <input
                          type="text"
                          value={formState.duracionTexto}
                          onChange={(e) =>
                            setFormState({ ...formState, duracionTexto: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Fecha Inicio</span>
                        <input
                          type="text"
                          value={formState.fechaInicio}
                          onChange={(e) =>
                            setFormState({ ...formState, fechaInicio: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 font-mono"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Fecha Fin</span>
                        <input
                          type="text"
                          value={formState.fechaFin}
                          onChange={(e) =>
                            setFormState({ ...formState, fechaFin: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 font-mono"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Folio / Registro</span>
                        <input
                          type="text"
                          value={formState.folioORegistro}
                          onChange={(e) =>
                            setFormState({ ...formState, folioORegistro: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 font-mono"
                        />
                      </label>

                      <label className="block">
                        <span className="text-slate-600 font-medium">Firmante</span>
                        <input
                          type="text"
                          value={formState.firmanteOCargoEmisor}
                          onChange={(e) =>
                            setFormState({ ...formState, firmanteOCargoEmisor: e.target.value })
                          }
                          className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                        />
                      </label>
                    </div>
                  ) : (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm border border-slate-200 rounded-xl p-4 bg-slate-50/40">
                      <div>
                        <dt className="text-xs text-slate-500">Tipo de Documento</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {activeDoc.categoria === 'hoja_de_vida'
                            ? 'Hoja de Vida / CV'
                            : activeDoc.categoria === 'academico'
                              ? 'Certificado Académico'
                              : activeDoc.categoria === 'laboral'
                                ? 'Certificación Laboral'
                                : 'Otro Soporte'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Identificación del Titular</dt>
                        <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                          {activeDoc.aspiranteIdentificacion}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs text-slate-500">Dónde se certificó (Institución / Empresa)</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {activeDoc.institucionOEmpresa}
                          {activeDoc.ubicacion ? ` · ${activeDoc.ubicacion}` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">
                          {activeDoc.categoria === 'academico' ? 'Título Otorgado' : 'Cargo Desempeñado'}
                        </dt>
                        <dd className="mt-0.5 font-medium text-slate-900">{activeDoc.tituloOCargo}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Carrera / Profesión</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">
                          {activeDoc.carreraOProfesion}
                          {activeDoc.nivelAcademico &&
                          activeDoc.nivelAcademico.toLowerCase() !== 'no aplica'
                            ? ` (${activeDoc.nivelAcademico})`
                            : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Fecha de Emisión</dt>
                        <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                          {activeDoc.fechaEmision}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Periodo y Duración</dt>
                        <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                          {activeDoc.fechaInicio || activeDoc.fechaFin
                            ? `${activeDoc.fechaInicio || '?'} → ${activeDoc.fechaFin || 'Actualidad'}`
                            : 'No especificado'}
                          {activeDoc.duracionTexto ? ` (${activeDoc.duracionTexto})` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Folio / Registro / Verificación</dt>
                        <dd className="mt-0.5 font-mono text-xs text-slate-800 break-all">
                          {activeDoc.folioORegistro || 'No registrado'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-slate-500">Firmante / Autoridad</dt>
                        <dd className="mt-0.5 text-slate-800">
                          {activeDoc.firmanteOCargoEmisor || 'No identificado'}
                        </dd>
                      </div>
                    </dl>
                  )}

                  {activeDoc.funcionesOLogros && activeDoc.funcionesOLogros.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold text-slate-700 mb-2">
                        {activeDoc.categoria === 'laboral'
                          ? 'Funciones, Responsabilidades y Logros Extraídos'
                          : 'Competencias y Menciones Extraídas'}
                      </h3>
                      <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5">
                        {activeDoc.funcionesOLogros.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'forense' && (
                <div className="space-y-5">
                  <div className="p-4 border border-slate-200 rounded-xl bg-slate-50/50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-500">Dictamen Forense OCR</span>
                      <StatusIndicator
                        verdict={activeDoc.veredicto}
                        confidence={activeDoc.indiceConfianza}
                        showConfidence
                      />
                    </div>
                    <p className="text-sm text-slate-800 leading-relaxed">
                      {activeDoc.resumenForense}
                    </p>
                  </div>

                  {activeDoc.anomaliasDetectadas.length > 0 && (
                    <div className="p-4 border border-red-200 bg-red-50/60 rounded-xl space-y-2">
                      <h3 className="text-xs font-semibold text-red-900">
                        Anomalías o Alertas Detectadas
                      </h3>
                      <ul className="space-y-1.5 text-sm text-red-800 list-disc pl-5">
                        {activeDoc.anomaliasDetectadas.map((anomalia, i) => (
                          <li key={i}>{anomalia}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <h3 className="text-xs font-semibold text-slate-700 mb-2.5">
                      Matriz de Verificación Documental
                    </h3>
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
                      {activeDoc.senalesVerificadas.map((signal, idx) => {
                        const Icon =
                          signal.estado === 'valido'
                            ? CheckCircle2
                            : signal.estado === 'advertencia'
                              ? AlertTriangle
                              : ShieldAlert;
                        const color =
                          signal.estado === 'valido'
                            ? 'text-emerald-700'
                            : signal.estado === 'advertencia'
                              ? 'text-amber-700'
                              : 'text-red-700';

                        return (
                          <div key={idx} className="p-3.5 flex items-start gap-3">
                            <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${color}`} />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900">
                                {signal.criterio}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-600">{signal.detalle}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'preview' && (() => {
                const fileUrl = activeDoc.previewDataUrl || `/api/documents/${activeDoc.id}/file`;
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-slate-500">
                        Vista original del soporte ({activeDoc.mimeType})
                      </p>
                      <a
                        href={fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-900"
                      >
                        <span>Abrir archivo completo</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-100">
                      {activeDoc.mimeType === 'application/pdf' ? (
                        <iframe
                          src={fileUrl}
                          title={activeDoc.archivoOrigen}
                          className="w-full h-[520px] bg-white"
                        />
                      ) : (
                        <img
                          src={fileUrl}
                          alt={`Certificado ${activeDoc.archivoOrigen}`}
                          className="w-full max-h-[540px] object-contain mx-auto"
                        />
                      )}
                    </div>
                  </div>
                );
              })()}

              {activeTab === 'ocr' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-700">
                      Transcripción OCR literal extraída del documento
                    </p>
                    <button
                      type="button"
                      onClick={handleCopyOcr}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedOcr ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copiar texto</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-4 bg-slate-900 text-slate-100 rounded-xl text-xs font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[500px]">
                    {activeDoc.textoOcrExtraido || 'Sin texto OCR disponible.'}
                  </pre>
                </div>
              )}
            </div>

            {/* Footer actions */}
            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                Procesado: {new Date(activeDoc.fechaProcesamiento).toLocaleString('es-ES')}
              </span>
              <button
                type="button"
                onClick={async () => {
                  await onDeleteDocument(activeDoc.id);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Eliminar este soporte</span>
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
