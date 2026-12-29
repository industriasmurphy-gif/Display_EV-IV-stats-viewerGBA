import { useEffect, useState } from 'react';

export type PreviewGameFolder = 'hoenn' | 'emerald' | 'kanto';
export type PreviewLangCode = 'es' | 'en';

/**
 * Resolves a preview PNG inside `public/previews/<folder>/<lang>-<view>.png`
 * using `import.meta.env.BASE_URL` so paths work identically in local dev,
 * AI Studio preview, and GitHub Pages (`base: './'`).
 */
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
 * Probes whether a custom emulator capture exists in `public/previews/<folder>/<lang>-<view>.png`.
 * Returns the verified image URL when available, or `null` so the caller renders its crisp
 * 240x160 pixel-art `<canvas>` fallback with zero broken-image icons.
 */
export function useCustomPreviewImage(
  folder: PreviewGameFolder,
  lang: PreviewLangCode,
  view: string
): string | null {
  const candidateUrl = buildPreviewAssetUrl(folder, lang, view);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setResolvedUrl(null);

    const img = new Image();
    img.onload = () => {
      if (active && img.naturalWidth > 0) {
        setResolvedUrl(candidateUrl);
      }
    };
    img.onerror = () => {
      if (active) {
        setResolvedUrl(null);
      }
    };
    img.src = candidateUrl;

    return () => {
      active = false;
    };
  }, [candidateUrl]);

  return resolvedUrl;
}
