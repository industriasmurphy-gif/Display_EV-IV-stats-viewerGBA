import { useEffect, useMemo, useState } from 'react';
import { PREVIEW_FILES } from 'virtual:preview-manifest';

export type PreviewGameFolder = 'hoenn' | 'emerald' | 'kanto';
export type PreviewEditionFolder = 'ruby' | 'sapphire' | 'emerald' | 'firered' | 'leafgreen';
export type PreviewLangCode = 'es' | 'en';
export type PreviewViewKey = 'page2' | 'window' | 'egg' | 'repel' | 'clock' | 'card';

const EDITION_FOLDER_ALIASES: Record<PreviewEditionFolder, string[]> = {
  ruby: ['ruby', 'rubi'],
  sapphire: ['sapphire', 'zafiro'],
  emerald: ['emerald', 'esmeralda'],
  firered: ['firered', 'rojofuego'],
  leafgreen: ['leafgreen', 'verdehoja'],
};

const REGION_FOLDER_ALIASES: Record<PreviewGameFolder, string[]> = {
  hoenn: ['hoenn', 'rubizafiro', 'rubysapphire', 'rs'],
  emerald: ['emerald', 'esmeralda'],
  kanto: ['kanto', 'frlg', 'rfvh'],
};

const VIEW_ALIASES: Record<PreviewViewKey, string[]> = {
  page2: ['page2', 'pagina2', 'pag2', 'p2', 'pantalla2', 'habilidades', 'skills'],
  window: ['window', 'eviv', 'pantalla', 'pantallaeviv', 'ventana', 'pokemon', 'stats', 'estadisticas'],
  egg: ['egg', 'huevo', 'huevos'],
  repel: ['repel', 'repelente', 'repelentes'],
  clock: ['clock', 'reloj', 'rtc', 'relojrtc'],
  card: ['card', 'ficha', 'sid', 'fichasid', 'trainercard', 'tarjeta'],
};

function normalizeToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function splitLangAndView(stemRaw: string): {
  lang: PreviewLangCode | 'neutral';
  viewToken: string;
} {
  const clean = stemRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  // Check explicit language prefix: es-, es_, esp-, es ..., en-, en_, eng-
  const prefixMatch = clean.match(/^(es|esp|spanish|espanol|en|eng|english)[\s._-]+(.+)$/);
  if (prefixMatch) {
    const langTag = prefixMatch[1].startsWith('es') ? 'es' : 'en';
    return { lang: langTag, viewToken: normalizeToken(prefixMatch[2]) };
  }

  // Check explicit language suffix: -es, _es, -en, _en
  const suffixMatch = clean.match(/^(.+)[\s._-]+(es|esp|spanish|espanol|en|eng|english)$/);
  if (suffixMatch) {
    const langTag = suffixMatch[2].startsWith('es') ? 'es' : 'en';
    return { lang: langTag, viewToken: normalizeToken(suffixMatch[1]) };
  }

  return { lang: 'neutral', viewToken: normalizeToken(clean) };
}

function encodePreviewUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const encodedPath = relPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${normalizedBase}previews/${encodedPath}`;
}

/**
 * Resolves a preview image inside `public/previews/` automatically from the
 * build/dev manifest (`virtual:preview-manifest`).
 *
 * Supports:
 * - Any image format (.png, .jpg, .jpeg, .webp, .gif, .bmp) in any case
 * - Edition folders (`ruby/`, `sapphire/`, `emerald/`, `firered/`, `leafgreen/`
 *   and Spanish equivalents `rubi/`, `zafiro/`, `esmeralda/`, `rojo-fuego/`, `verde-hoja/`)
 *   OR shared region folders (`hoenn/`, `emerald/`, `kanto/`)
 * - Language-prefixed (`es-page2.png`, `en-window.jpg`) OR neutral (`page2.png`, `pagina2.png`)
 * - Spanish & English filename aliases for every tab
 */
export function resolvePreviewFromManifest(
  folder: PreviewGameFolder,
  lang: PreviewLangCode,
  view: string,
  edition?: PreviewEditionFolder
): string | null {
  const viewKey = (view in VIEW_ALIASES ? view : 'window') as PreviewViewKey;
  const acceptedViewTokens = new Set(VIEW_ALIASES[viewKey]);
  const editionAliases = edition ? new Set(EDITION_FOLDER_ALIASES[edition]) : null;
  const regionAliases = new Set(REGION_FOLDER_ALIASES[folder]);

  let bestScore = -1;
  let bestRelPath: string | null = null;

  for (const relPath of PREVIEW_FILES) {
    const parts = relPath.split('/');
    if (parts.length < 2) continue;

    const folderToken = normalizeToken(parts[0]);
    const isEditionMatch = editionAliases ? editionAliases.has(folderToken) : false;
    const isRegionMatch = regionAliases.has(folderToken);
    if (!isEditionMatch && !isRegionMatch) continue;

    const fileName = parts[parts.length - 1];
    const dotIdx = fileName.lastIndexOf('.');
    const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;

    // Also allow nested language subfolder like `public/previews/kanto/es/page2.png`
    let parsed = splitLangAndView(stem);
    if (parts.length >= 3 && parsed.lang === 'neutral') {
      const subToken = normalizeToken(parts[1]);
      if (subToken === 'es' || subToken === 'esp' || subToken === 'espanol') {
        parsed = { lang: 'es', viewToken: parsed.viewToken };
      } else if (subToken === 'en' || subToken === 'eng' || subToken === 'english') {
        parsed = { lang: 'en', viewToken: parsed.viewToken };
      }
    }

    if (!acceptedViewTokens.has(parsed.viewToken)) continue;

    // Language rule: exact language match > language-neutral filename; never show wrong-language screenshot
    if (parsed.lang !== lang && parsed.lang !== 'neutral') continue;

    let score = 0;
    if (isEditionMatch) score += 100;
    else if (isRegionMatch) score += 50;

    if (parsed.lang === lang) score += 40;
    else score += 20; // neutral

    if (parsed.viewToken === viewKey) score += 10;

    // Prefer lossless PNG when both PNG and JPG exist with the same name
    if (fileName.toLowerCase().endsWith('.png')) score += 2;

    if (score > bestScore) {
      bestScore = score;
      bestRelPath = relPath;
    }
  }

  return bestRelPath ? encodePreviewUrl(bestRelPath) : null;
}

export function buildPreviewAssetUrl(
  folder: PreviewGameFolder,
  lang: PreviewLangCode,
  view: string
): string {
  const base = import.meta.env.BASE_URL || './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}previews/${folder}/${lang}-${view}.png`;
}

/**
 * Returns the automatically discovered preview image URL from `public/previews/`
 * (supporting .png/.jpg/.webp, case-insensitive, Spanish/English aliases, and
 * edition or region folders). Falls back to `null` so the caller renders its
 * crisp 240x160 pixel-art `<canvas>` with zero broken icons or 404 spam.
 */
export function useCustomPreviewImage(
  folder: PreviewGameFolder,
  lang: PreviewLangCode,
  view: string,
  edition?: PreviewEditionFolder
): string | null {
  const manifestUrl = useMemo(
    () => resolvePreviewFromManifest(folder, lang, view, edition),
    [folder, lang, view, edition]
  );

  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    setFailedUrl(null);
  }, [manifestUrl]);

  if (!manifestUrl || failedUrl === manifestUrl) {
    return null;
  }

  return manifestUrl;
}
