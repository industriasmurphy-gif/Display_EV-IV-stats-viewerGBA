import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function scanPreviewFiles(rootDir: string): string[] {
  const previewsDir = path.resolve(rootDir, 'public/previews');
  if (!fs.existsSync(previewsDir)) return [];
  const results: string[] = [];
  const imageExtRe = /\.(png|jpe?g|webp|gif|bmp)$/i;

  const walk = (dir: string, relPrefix: string) => {
    const entries = fs.readdirSync(dir, {withFileTypes: true});
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile() && imageExtRe.test(entry.name)) {
        results.push(relPath);
      }
    }
  };

  walk(previewsDir, '');
  results.sort();
  return results;
}

export default defineConfig(() => {
  const virtualManifestId = 'virtual:preview-manifest';
  const resolvedVirtualManifestId = `\0${virtualManifestId}`;

  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Automatically discovers all emulator preview images placed inside
      // public/previews/ (any extension, any case, region or edition folders)
      // so dropping a file and building/deploying picks it up automatically.
      {
        name: 'auto-preview-manifest',
        resolveId(id: string) {
          if (id === virtualManifestId) return resolvedVirtualManifestId;
          return null;
        },
        load(id: string) {
          if (id === resolvedVirtualManifestId) {
            const files = scanPreviewFiles(__dirname);
            return `export const PREVIEW_FILES = ${JSON.stringify(files)};`;
          }
          return null;
        },
        configureServer(server) {
          const previewsDir = path.resolve(__dirname, 'public/previews');
          const invalidate = (changedPath: string) => {
            if (!changedPath.startsWith(previewsDir)) return;
            const mod = server.moduleGraph.getModuleById(resolvedVirtualManifestId);
            if (mod) {
              server.moduleGraph.invalidateModule(mod);
            }
          };
          server.watcher.on('add', invalidate);
          server.watcher.on('unlink', invalidate);
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
