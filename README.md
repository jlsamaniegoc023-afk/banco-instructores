# Base de Aspirantes Banco de Instructores

Aplicación web full-stack (React + Vite + Express) para analizar paquetes comprimidos (`.zip`), documentos PDF e imágenes de hojas de vida, certificados académicos, cursos, normas de competencias y certificaciones laborales mediante extracción local y OCR automático gratuito.

## Características principales

- **Carga masiva paralela**: admite múltiples paquetes `.zip` (incluso ZIPs anidados) y archivos PDF/imagen sueltos.
- **Lector Gratuito Sin Límites (por defecto)**: extrae texto digital de PDF al instante y aplica OCR local (Tesseract en español) sobre PDFs escaneados e imágenes sin depender de cuotas diarias ni claves de API.
- **Modo Híbrido y Gemini IA opcional**: puedes activar el análisis multimodal con Gemini y respaldo automático al lector gratuito si se agota la cuota.
- **Hojas de Vida y Perfil de Requisitos**: organiza a cada aspirante por pestañas (**Educación** por nivel de Bachillerato a Maestría, **Capacitaciones**, **Experiencia Laboral** y **Otros**) y evalúa cumplimiento contra un perfil de cargo/convocatoria configurable.
- **Informe de Documentos No Leídos**: registra archivos incompatibles, vacíos, dañados o con errores de lectura.
- **Exportación a Excel por aspirante (`.xlsx`)**: genera una hoja por cada aspirante revisado con encabezado (`ASPIRANTE`, `DOCUMENTO IDENTIDAD`, `CONVOCATORIA`, `PERFIL`, `CALIFICACIÓN`, `OBSERVACIÓN`) y tabla consolidada de Educación Formal, Cursos/Capacitaciones, Experiencia Docente (diferente al SENA), Experiencia Instrucción SENA, Experiencia Técnica (años, meses, días), Certificado de Normas de Competencias y Otros.

## Requisitos previos

- Node.js 20 o superior
- *(Opcional)* Una clave de Google Gemini (`GEMINI_API_KEY`) si deseas usar el modo **Híbrido** o **Solo Gemini IA**. El **Lector Gratuito Sin Límites** funciona sin ninguna clave ni facturación.

## Desarrollo local

```bash
npm install
cp .env.example .env
# Opcional: edita .env y agrega GEMINI_API_KEY para modos IA
npm run dev
```

La aplicación se iniciará en `http://localhost:3000`.

## Despliegue en Vercel desde GitHub

1. Sube este repositorio a tu cuenta de GitHub (`git init`, `git add .`, `git commit -m "Initial commit"`, `git push`).
2. Ingresa a [Vercel](https://vercel.com), selecciona **Add New Project** e importa el repositorio desde GitHub.
3. Vercel detectará automáticamente la configuración de `vercel.json`:
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - **Serverless Function**: `api/index.ts` (con `maxDuration: 60s` y rewrites `/api/*`)
4. *(Opcional)* En **Settings > Environment Variables**, agrega `GEMINI_API_KEY` si quieres habilitar los modos **Híbrido** o **Solo Gemini IA**.
5. Haz clic en **Deploy**.

> **Nota sobre Vercel Serverless**: en despliegue serverless, los archivos `.zip` se descomprimen directamente en el navegador y se envían en lotes optimizados (menores a 4.5 MB por petición), manteniendo la sesión en el navegador y generando la exportación `.xlsx` bajo demanda desde el servidor.
