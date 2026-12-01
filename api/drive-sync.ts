import type { IncomingMessage, ServerResponse } from 'http';
import {
  consolidateApplicants,
  getAllDocuments,
  getFailedDocuments,
  getPostulados,
  getPostuladosMeta,
  getPostuladosRegistros,
  getRequirementsProfile,
  getVacancies,
  getVacanciesMeta,
  getVacancyLinks,
} from '../server/database.ts';
import {
  syncPublicPostuladosDriveFolder,
  syncPublicVacanciesDriveFolder,
} from '../server/drivePublicSync.ts';
import { DEFAULT_POSTULADOS_DRIVE_FOLDER_ID } from '../src/utils/postuladosUtils.ts';
import { DEFAULT_VACANCIES_DRIVE_FOLDER_ID } from '../src/utils/vacancyUtils.ts';

type ReqWithQuery = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
};

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(payload));
}

function resolveAction(req: ReqWithQuery): 'database' | 'postulados-sync' | 'vacancies-sync' {
  const queryAction = req.query?.action;
  const rawAction = Array.isArray(queryAction) ? queryAction[0] : queryAction;
  if (rawAction === 'postulados-sync' || rawAction === 'vacancies-sync' || rawAction === 'database') {
    return rawAction;
  }

  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const urlAction = parsedUrl.searchParams.get('action');
    if (
      urlAction === 'postulados-sync' ||
      urlAction === 'vacancies-sync' ||
      urlAction === 'database'
    ) {
      return urlAction;
    }
    if (parsedUrl.pathname.endsWith('/postulados/sync')) {
      return 'postulados-sync';
    }
    if (parsedUrl.pathname.endsWith('/vacancies/sync')) {
      return 'vacancies-sync';
    }
  } catch {
    // ignore malformed URL
  }
  return 'database';
}

export default async function handler(req: ReqWithQuery, res: ServerResponse): Promise<void> {
  try {
    const action = resolveAction(req);

    if (action === 'postulados-sync') {
      await syncPublicPostuladosDriveFolder(true);
      sendJson(res, 200, {
        postulados: getPostulados(),
        postuladosRegistros: getPostuladosRegistros(),
        postuladosMeta: getPostuladosMeta(),
      });
      return;
    }

    if (action === 'vacancies-sync') {
      await syncPublicVacanciesDriveFolder(true);
      sendJson(res, 200, {
        vacancies: getVacancies(),
        vacancyLinks: getVacancyLinks(),
        vacanciesMeta: getVacanciesMeta(),
      });
      return;
    }

    const preMeta = getPostuladosMeta();
    const preVacMeta = getVacanciesMeta();
    const needsPostuladosForce =
      getPostuladosRegistros().length === 0 ||
      !preMeta.driveFileHash ||
      preMeta.driveFolderId !== DEFAULT_POSTULADOS_DRIVE_FOLDER_ID;
    const needsVacanciesForce =
      getVacancies().length === 0 ||
      !preVacMeta.driveFileHash ||
      preVacMeta.driveFolderId !== DEFAULT_VACANCIES_DRIVE_FOLDER_ID;

    await Promise.all([
      syncPublicPostuladosDriveFolder(needsPostuladosForce),
      syncPublicVacanciesDriveFolder(needsVacanciesForce),
    ]);

    const documents = getAllDocuments();
    const failedDocuments = getFailedDocuments();
    const requirementsProfile = getRequirementsProfile();
    const vacancies = getVacancies();
    const vacanciesMeta = getVacanciesMeta();
    const vacancyLinks = getVacancyLinks();
    const postulados = getPostulados();
    const postuladosRegistros = getPostuladosRegistros();
    const postuladosMeta = getPostuladosMeta();
    const applicants = consolidateApplicants(documents, requirementsProfile);
    const stats = {
      totalAspirantes: applicants.length,
      totalDocumentos: documents.length,
      hojasDeVida: documents.filter((d) => d.categoria === 'hoja_de_vida').length,
      academicos: documents.filter((d) => d.categoria === 'academico').length,
      laborales: documents.filter((d) => d.categoria === 'laboral').length,
      otros: documents.filter((d) => d.categoria === 'otro').length,
      noLeidos: failedDocuments.length,
    };

    sendJson(res, 200, {
      applicants,
      documents,
      failedDocuments,
      vacancies,
      vacanciesMeta,
      vacancyLinks,
      postulados,
      postuladosRegistros,
      postuladosMeta,
      stats,
      requirementsProfile,
      runtime: 'vercel',
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Error sincronizando datos desde Google Drive.';
    sendJson(res, 500, { error: message });
  }
}
