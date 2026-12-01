export type DocumentCategory = 'hoja_de_vida' | 'academico' | 'laboral' | 'otro';

export type AuthenticityVerdict = 'autentico' | 'revision' | 'sospechoso';

export type ProfileMatchStatus = 'cumple' | 'parcial' | 'no_cumple' | 'sin_perfil';

export type ReaderMode = 'local_free' | 'hybrid' | 'gemini';

export interface ForensicSignal {
  criterio: string;
  estado: 'valido' | 'advertencia' | 'alerta';
  detalle: string;
}

export interface DocumentRecord {
  id: string;
  applicantId: string;
  archivoOrigen: string;
  archivoContenedorZip?: string;
  rutaInterna?: string;
  mimeType: string;
  tamanoBytes: number;
  contentHash?: string;
  fechaProcesamiento: string;
  categoria: DocumentCategory;
  aspiranteNombre: string;
  aspiranteIdentificacion: string;
  institucionOEmpresa: string;
  tituloOCargo: string;
  carreraOProfesion: string;
  nivelAcademico?: string;
  fechaEmision: string;
  fechaInicio?: string;
  fechaFin?: string;
  duracionTexto?: string;
  ubicacion?: string;
  folioORegistro?: string;
  firmanteOCargoEmisor?: string;
  funcionesOLogros?: string[];
  veredicto: AuthenticityVerdict;
  indiceConfianza: number;
  resumenForense: string;
  senalesVerificadas: ForensicSignal[];
  anomaliasDetectadas: string[];
  textoOcrExtraido: string;
  previewDataUrl?: string;
}

export interface RequirementsProfile {
  activo: boolean;
  convocatoria?: string;
  nombreCargo: string;
  nivelAcademicoMinimo: string; // 'cualquiera' | 'bachiller' | 'tecnico' | 'tecnologo' | 'pregrado' | 'especializacion' | 'maestria' | 'doctorado'
  carrerasRequeridas: string; // comma-separated keywords
  experienciaMinimaAnos: number;
  palabrasClave: string; // comma-separated skills/roles
  requiereHojaDeVida: boolean;
  requiereCertAcademico: boolean;
  requiereCertLaboral: boolean;
}

export interface RequirementCriterionCheck {
  criterio: string;
  cumple: boolean;
  detalle: string;
}

export interface ProfileEvaluation {
  estado: ProfileMatchStatus;
  puntaje: number; // 0-100
  criterios: RequirementCriterionCheck[];
  observacionResumen: string;
}

export interface ApplicantProfile {
  id: string;
  nombreCompleto: string;
  identificacion: string;
  profesionPrincipal: string;
  nivelAcademicoMaximo: string;
  nivelAcademicoRank: number;
  ultimaEmpresa: string;
  ultimoCargo: string;
  experienciaTotalEstimada: string;
  experienciaMesesCertificada: number;
  tieneHojaDeVida: boolean;
  totalDocumentos: number;
  documentosAcademicos: number;
  documentosLaborales: number;
  documentosOtros: number;
  veredictoGlobal: AuthenticityVerdict;
  confianzaPromedio: number;
  ultimaActualizacion: string;
  resumenCv: string;
  documentos: DocumentRecord[];
  evaluacionPerfil?: ProfileEvaluation;
}

export interface BatchQueueItem {
  id: string;
  batchId?: string;
  itemId?: string;
  fileName: string;
  zipSource?: string;
  rutaInterna?: string;
  mimeType: string;
  sizeBytes: number;
  status: 'en_cola' | 'analizando' | 'completado' | 'error';
  errorMessage?: string;
  documentRecord?: DocumentRecord;
}

export type FailedDocumentReason =
  | 'formato_no_compatible'
  | 'archivo_vacio_o_danado'
  | 'error_ocr'
  | 'cuota_api'
  | 'omitido_lote';

export interface FailedDocumentRecord {
  id: string;
  archivoOrigen: string;
  archivoContenedorZip: string;
  rutaInterna?: string;
  mimeType?: string;
  tamanoBytes: number;
  motivo: FailedDocumentReason;
  detalleError: string;
  fechaIntento: string;
  batchId?: string;
  itemId?: string;
}

export type VacancyStatus = 'activa' | 'cerrada' | 'borrador';

export interface VacancyRecord {
  id: string;
  codigo: string;
  titulo: string;
  programa: string;
  competencia?: string;
  divulgacion?: string;
  educacion: string;
  experiencia: string;
  estado: VacancyStatus;
  tipoFormacion: string;
  modalidadContratacion?: string;
  municipioCobertura?: string;
  departamentoCobertura?: string;
  fechaPublicacion: string;
  instructoresRequeridos: number;
  numeroInscritos: number;
  perfilesCumplenExcel: number;
  tipoNecesidad: string;
  origen: 'drive' | 'excel' | 'manual';
  archivoOrigen?: string;
  fechaCarga: string;
}

export interface VacanciesSyncMeta {
  driveFolderId: string;
  driveFileId?: string;
  driveFileName?: string;
  driveFileHash?: string;
  lastSyncAt?: string;
  source: 'drive' | 'excel' | 'manual';
  totalVacancies?: number;
}

export interface VacancyApplicantLink {
  vacancyId: string;
  applicantId: string;
  fechaVinculacion: string;
  nota?: string;
}

export interface PostuladoDetalleItem {
  idInscripcion: string;
  codigoContratacion: string;
  programa: string;
  competenciaLaboral?: string;
  nombre: string;
  identificacion: string;
  correo?: string;
  celular?: string;
  municipio?: string;
  estado?: string;
}

export interface PostuladoRegistro {
  id: string;
  idInscripcion: string;
  regional: string;
  identCentro: string;
  centroFormacion: string;
  dependencia?: string;
  codigoContratacion: string;
  codigoPrograma: string;
  programa: string;
  codigoCompetencia: string;
  competenciaLaboral: string;
  perfil: string;
  tipoFormacion: string;
  nivelEducacion: string;
  cantidadInstructores: number;
  fechaCreacion: string;
  tipoIdentificacion: string;
  identificacion: string;
  nombre: string;
  correo: string;
  celular: string;
  celularAlterno?: string;
  departamento: string;
  municipio: string;
  estado: string;
  fechaEstado: string;
  link?: string;
  origen: 'drive' | 'excel' | 'manual';
  archivoOrigen?: string;
  fechaSincronizacion: string;
}

export interface PostuladoAreaRecord {
  id: string;
  etiqueta: string;
  numeroInscritos: number;
  origen: 'drive' | 'excel' | 'manual';
  archivoOrigen?: string;
  driveFileId?: string;
  driveModifiedTime?: string;
  fechaActualizacion: string;
  detalles?: PostuladoDetalleItem[];
}

export interface PostuladosSyncMeta {
  driveFolderUrl: string;
  driveFolderId: string;
  driveFileId?: string;
  driveFileName?: string;
  driveFileHash?: string;
  driveModifiedTime?: string;
  lastSyncAt?: string;
  autoSyncEnabled: boolean;
  syncIntervalSeconds: number;
  source: 'drive' | 'excel' | 'manual';
  totalGeneralExcel?: number;
}


