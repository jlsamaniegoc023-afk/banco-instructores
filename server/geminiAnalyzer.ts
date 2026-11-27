import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import type {
  AuthenticityVerdict,
  DocumentCategory,
  DocumentRecord,
  ForensicSignal,
} from '../src/types/documents.ts';

export class GeminiApiError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 500, code = 'GEMINI_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiApiError(
      'La clave GEMINI_API_KEY no está configurada. Configúrala en el panel Settings > Secrets.',
      400,
      'API_KEY_MISSING'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface RawExtractedDoc {
  itemId: string;
  categoria: DocumentCategory;
  aspiranteNombre: string;
  aspiranteIdentificacion: string;
  institucionOEmpresa: string;
  tituloOCargo: string;
  carreraOProfesion: string;
  nivelAcademico: string;
  fechaEmision: string;
  fechaInicio: string;
  fechaFin: string;
  duracionTexto: string;
  ubicacion: string;
  folioORegistro: string;
  firmanteOCargoEmisor: string;
  funcionesOLogros: string[];
  veredicto: AuthenticityVerdict;
  indiceConfianza: number;
  resumenForense: string;
  senalesVerificadas: ForensicSignal[];
  anomaliasDetectadas: string[];
  textoOcrExtraido: string;
}

const SINGLE_DOC_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    itemId: {
      type: Type.STRING,
      description: 'El identificador exacto itemId entregado en el encabezado del archivo.',
    },
    categoria: {
      type: Type.STRING,
      description:
        'Uno de: "hoja_de_vida" (CV / Currículum / Hoja de Vida del aspirante), "academico" (títulos, diplomas, actas, certificados de estudio), "laboral" (certificados o constancias laborales, contratos), "otro" (cédula, tarjeta profesional, antecedentes, otros).',
    },
    aspiranteNombre: {
      type: Type.STRING,
      description: 'Nombre completo del titular o "No especificado".',
    },
    aspiranteIdentificacion: {
      type: Type.STRING,
      description: 'Cédula, DNI, T.I., pasaporte o "No especificado".',
    },
    institucionOEmpresa: {
      type: Type.STRING,
      description: 'Institución educativa, entidad o empresa emisora.',
    },
    tituloOCargo: {
      type: Type.STRING,
      description:
        'Nombre completo y exacto del título obtenido (académico), nombre completo del curso/diplomado (nunca solo "Curso"), cargo desempeñado (laboral) o tipo de documento.',
    },
    carreraOProfesion: {
      type: Type.STRING,
      description: 'Carrera, profesión o área de especialidad.',
    },
    nivelAcademico: {
      type: Type.STRING,
      description:
        'Exactamente uno de: "Doctorado", "Maestría", "Especialización", "Pregrado", "Tecnólogo", "Técnico", "Bachiller", "Diplomado", "Curso", "Norma de Competencia", o "No aplica".',
    },
    fechaEmision: {
      type: Type.STRING,
      description: 'Fecha de emisión (YYYY-MM-DD o legible) o "No especificada".',
    },
    fechaInicio: {
      type: Type.STRING,
      description: 'Fecha de inicio o vacío si no aplica.',
    },
    fechaFin: {
      type: Type.STRING,
      description: 'Fecha de fin o "Actualidad", o vacío si no aplica.',
    },
    duracionTexto: {
      type: Type.STRING,
      description: 'Duración o intensidad horaria exacta visible (ej. "40 horas", "120 horas", "2 años y 3 meses").',
    },
    ubicacion: {
      type: Type.STRING,
      description: 'Ciudad o país de emisión.',
    },
    folioORegistro: {
      type: Type.STRING,
      description: 'Acta, libro, folio, registro o código QR/verificación.',
    },
    firmanteOCargoEmisor: {
      type: Type.STRING,
      description: 'Nombre y cargo del firmante.',
    },
    funcionesOLogros: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Máximo 4 puntos concisos con funciones laborales o menciones clave.',
    },
    veredicto: {
      type: Type.STRING,
      description: 'Uno de: "autentico", "revision", "sospechoso".',
    },
    indiceConfianza: {
      type: Type.INTEGER,
      description: 'Entero de 0 a 100.',
    },
    resumenForense: {
      type: Type.STRING,
      description: 'Frase breve (máx 120 caracteres) sobre la legibilidad y validez OCR.',
    },
    senalesVerificadas: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          criterio: { type: Type.STRING },
          estado: { type: Type.STRING },
          detalle: { type: Type.STRING },
        },
        required: ['criterio', 'estado', 'detalle'],
      },
      description: 'Máximo 3 criterios breves (Legibilidad, Membrete/Firmas, Coherencia).',
    },
    anomaliasDetectadas: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Inconsistencias detectadas o lista vacía.',
    },
    textoOcrExtraido: {
      type: Type.STRING,
      description: 'Extracto OCR directo con los datos clave del documento (máximo 250 caracteres).',
    },
  },
  required: [
    'itemId',
    'categoria',
    'aspiranteNombre',
    'aspiranteIdentificacion',
    'institucionOEmpresa',
    'tituloOCargo',
    'carreraOProfesion',
    'nivelAcademico',
    'fechaEmision',
    'fechaInicio',
    'fechaFin',
    'duracionTexto',
    'ubicacion',
    'folioORegistro',
    'firmanteOCargoEmisor',
    'funcionesOLogros',
    'veredicto',
    'indiceConfianza',
    'resumenForense',
    'senalesVerificadas',
    'anomaliasDetectadas',
    'textoOcrExtraido',
  ],
};

const BATCH_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentos: {
      type: Type.ARRAY,
      items: SINGLE_DOC_SCHEMA,
      description: 'Un objeto por cada archivo adjunto, en el mismo orden y con su itemId exacto.',
    },
  },
  required: ['documentos'],
};

const SYSTEM_PROMPT = `Eres un motor experto de OCR y extracción estructurada para expedientes de aspirantes.

Recibirás varios documentos (PDF o imágenes) etiquetados con "itemId" y nombre de archivo. Analiza TODOS sin omitir ninguno y devuelve exactamente un objeto en "documentos" por cada archivo con su "itemId" exacto.

Reglas de extracción fiel y rápida:
1. Clasifica en: "hoja_de_vida", "academico" (títulos formales, cursos, diplomados, normas de competencia), "laboral" (certificados de trabajo/contratos de docencia, instructor SENA o experiencia técnica) u "otro".
2. Extrae exactamente lo visible sin inventar datos: aspirante, identificación, institución/empresa exacta (distinguiendo si es SENA, universidad, colegio o empresa), título obtenido o cargo exacto (en cursos pon el nombre real y en duracionTexto incluye la intensidad en horas; en Normas de Competencia usa nivelAcademico "Norma de Competencia"), fechas (emisión, inicio, fin en YYYY-MM-DD cuando aplique, duración), ubicación, folio/registro, firmante y hasta 4 funciones clave.
3. Mantén resumenForense (máx 120 chars) y textoOcrExtraido (máx 250 chars) concisos para máxima velocidad sin perder precisión en los campos principales.

Responde en español según el esquema JSON.`;

function extractRetrySeconds(msg: string): number | null {
  const match = msg.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i);
  if (match) return Number(match[1]);
  const inMatch = msg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (inMatch) {
    const h = Number(inMatch[1] || 0);
    const m = Number(inMatch[2] || 0);
    const s = Number(inMatch[3] || 0);
    return h * 3600 + m * 60 + s;
  }
  return null;
}

function classifyAndWrapError(err: unknown): GeminiApiError {
  if (err instanceof GeminiApiError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return new GeminiApiError(
      'La clave de API no es válida o no tiene permisos. Verifica tu clave en el panel Settings > Secrets.',
      403,
      'API_KEY_INVALID'
    );
  }

  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const isDaily =
      lower.includes('perday') ||
      lower.includes('per day') ||
      lower.includes('free_tier_requests');
    const retrySec = extractRetrySeconds(msg);

    if (isDaily || (retrySec !== null && retrySec > 30)) {
      return new GeminiApiError(
        'Se alcanzó el límite diario de solicitudes gratuitas de la API de Gemini. Para procesar más lotes sin pausas, selecciona una clave con facturación habilitada en Settings > Secrets.',
        429,
        'QUOTA_DAILY_EXCEEDED'
      );
    }

    return new GeminiApiError(
      'Límite temporal de solicitudes por minuto alcanzado. Intenta nuevamente en unos segundos.',
      429,
      'RATE_LIMIT_MINUTE'
    );
  }

  return new GeminiApiError(msg || 'Error al analizar el documento con Gemini.', 500, 'GEMINI_ERROR');
}

async function callWithShortRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      const wrapped = classifyAndWrapError(err);
      lastError = wrapped;

      // Never retry daily quota errors or invalid API keys!
      if (
        wrapped.code === 'QUOTA_DAILY_EXCEEDED' ||
        wrapped.code === 'API_KEY_INVALID' ||
        wrapped.code === 'API_KEY_MISSING'
      ) {
        throw wrapped;
      }

      const lower = wrapped.message.toLowerCase();
      const canRetry =
        wrapped.code === 'RATE_LIMIT_MINUTE' ||
        lower.includes('503') ||
        lower.includes('500') ||
        lower.includes('unavailable') ||
        lower.includes('deadline_exceeded') ||
        lower.includes('econnreset') ||
        lower.includes('fetch failed') ||
        lower.includes('json');

      if (!canRetry || attempt === maxRetries) {
        throw wrapped;
      }

      const delayMs = wrapped.code === 'RATE_LIMIT_MINUTE' ? 4000 : 1500 * (attempt + 1);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw classifyAndWrapError(lastError);
}

function parseBatchJson(rawText: string): RawExtractedDoc[] {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  try {
    const obj = JSON.parse(cleaned) as { documentos?: RawExtractedDoc[] };
    if (Array.isArray(obj.documentos)) return obj.documentos;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        const obj = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as {
          documentos?: RawExtractedDoc[];
        };
        if (Array.isArray(obj.documentos)) return obj.documentos;
      } catch {
        // fall through
      }
    }
  }
  throw new Error('La respuesta OCR del lote no pudo interpretarse como JSON válido.');
}

export interface BatchInputItem {
  itemId: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  zipSource?: string;
  rutaInterna?: string;
}

function toDocumentRecord(raw: RawExtractedDoc, input: BatchInputItem): DocumentRecord {
  const validCategory: DocumentCategory =
    raw.categoria === 'hoja_de_vida' ||
    raw.categoria === 'academico' ||
    raw.categoria === 'laboral'
      ? raw.categoria
      : 'otro';

  const validVerdict: AuthenticityVerdict =
    raw.veredicto === 'autentico' ||
    raw.veredicto === 'revision' ||
    raw.veredicto === 'sospechoso'
      ? raw.veredicto
      : 'revision';

  const normalizedSignals: ForensicSignal[] = Array.isArray(raw.senalesVerificadas)
    ? raw.senalesVerificadas.map((s) => ({
        criterio: s.criterio || 'Criterio documental',
        estado:
          s.estado === 'valido' || s.estado === 'advertencia' || s.estado === 'alerta'
            ? s.estado
            : 'advertencia',
        detalle: s.detalle || '',
      }))
    : [];

  return {
    id: crypto.randomUUID(),
    applicantId: '',
    archivoOrigen: input.fileName,
    archivoContenedorZip: input.zipSource,
    rutaInterna: input.rutaInterna,
    mimeType: input.mimeType,
    tamanoBytes: input.fileBuffer.length,
    fechaProcesamiento: new Date().toISOString(),
    categoria: validCategory,
    aspiranteNombre: raw.aspiranteNombre || 'No especificado',
    aspiranteIdentificacion: raw.aspiranteIdentificacion || 'No especificado',
    institucionOEmpresa: raw.institucionOEmpresa || 'No especificada',
    tituloOCargo: raw.tituloOCargo || 'No especificado',
    carreraOProfesion: raw.carreraOProfesion || 'No especificada',
    nivelAcademico:
      raw.nivelAcademico || (validCategory === 'academico' ? 'Certificado' : 'No aplica'),
    fechaEmision: raw.fechaEmision || 'No especificada',
    fechaInicio: raw.fechaInicio || '',
    fechaFin: raw.fechaFin || '',
    duracionTexto: raw.duracionTexto || '',
    ubicacion: raw.ubicacion || '',
    folioORegistro: raw.folioORegistro || '',
    firmanteOCargoEmisor: raw.firmanteOCargoEmisor || '',
    funcionesOLogros: Array.isArray(raw.funcionesOLogros) ? raw.funcionesOLogros : [],
    veredicto: validVerdict,
    indiceConfianza: Math.max(0, Math.min(100, Math.round(Number(raw.indiceConfianza) || 0))),
    resumenForense: raw.resumenForense || '',
    senalesVerificadas: normalizedSignals,
    anomaliasDetectadas: Array.isArray(raw.anomaliasDetectadas) ? raw.anomaliasDetectadas : [],
    textoOcrExtraido: raw.textoOcrExtraido || '',
  };
}

export async function analyzeDocumentsChunkWithGemini(
  items: BatchInputItem[]
): Promise<Array<{ itemId: string; record: DocumentRecord }>> {
  if (items.length === 0) return [];
  const ai = getAiClient();

  const uploadedNames: string[] = [];
  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { fileUri: string; mimeType: string } }
  > = [];

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      parts.push({
        text: `--- DOCUMENTO ${i + 1} | itemId="${item.itemId}" | archivo="${item.fileName}" ---`,
      });

      if (item.fileBuffer.length > 9 * 1024 * 1024) {
        const blob = new Blob([new Uint8Array(item.fileBuffer)], { type: item.mimeType });
        const uploaded = await ai.files.upload({
          file: blob,
          config: { mimeType: item.mimeType, displayName: item.fileName },
        });
        if (uploaded.name) uploadedNames.push(uploaded.name);
        if (!uploaded.uri) {
          throw new Error(`No se pudo cargar el archivo grande ${item.fileName}.`);
        }
        parts.push({
          fileData: {
            fileUri: uploaded.uri,
            mimeType: uploaded.mimeType || item.mimeType,
          },
        });
      } else {
        parts.push({
          inlineData: {
            mimeType: item.mimeType,
            data: item.fileBuffer.toString('base64'),
          },
        });
      }
    }

    parts.push({
      text: `Analiza y clasifica los ${items.length} documentos anteriores y devuelve exactamente ${items.length} objetos en "documentos" con su "itemId" correspondiente.`,
    });

    const parsedList = await callWithShortRetry(async () => {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: { parts },
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseSchema: BATCH_RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MINIMAL,
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('El motor OCR no devolvió contenido analizable para el lote.');
      }
      return parseBatchJson(rawText);
    });

    const results: Array<{ itemId: string; record: DocumentRecord }> = [];
    const usedIndices = new Set<number>();

    for (let i = 0; i < items.length; i++) {
      const input = items[i];
      let matchIdx = parsedList.findIndex(
        (r, idx) => !usedIndices.has(idx) && r.itemId === input.itemId
      );
      if (matchIdx === -1 && i < parsedList.length && !usedIndices.has(i)) {
        matchIdx = i;
      }
      if (matchIdx !== -1) {
        usedIndices.add(matchIdx);
        results.push({
          itemId: input.itemId,
          record: toDocumentRecord(parsedList[matchIdx], input),
        });
      }
    }

    return results;
  } finally {
    for (const name of uploadedNames) {
      try {
        await ai.files.delete({ name });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export async function analyzeDocumentWithGemini(params: {
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  zipSource?: string;
}): Promise<DocumentRecord> {
  const itemId = crypto.randomUUID();
  const res = await analyzeDocumentsChunkWithGemini([{ itemId, ...params }]);
  if (res.length === 0) {
    throw new GeminiApiError('No se obtuvo resultado del análisis para el documento.', 500);
  }
  return res[0].record;
}
