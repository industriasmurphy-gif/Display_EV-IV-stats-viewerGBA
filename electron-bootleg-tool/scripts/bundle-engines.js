/**
 * scripts/bundle-engines.js
 *
 * Compila en ~50 ms los motores TypeScript existentes del repositorio principal (../src/lib/*)
 * en un unico archivo CommonJS autocontenido:
 *   src/core/webEngines.bundle.cjs
 *
 * - NO modifica ningun archivo fuera de electron-bootleg-tool/.
 * - El bundle resultante queda incluido dentro del .exe portable generado por electron-builder,
 *   de modo que la aplicacion empaquetada funciona 100% offline y sin dependencias externas.
 */

const fs = require('fs');
const path = require('path');

async function main() {
  const toolRoot = path.resolve(__dirname, '..');
  const entryFile = path.join(toolRoot, 'src', 'core', 'webEnginesEntry.ts');
  const outFile = path.join(toolRoot, 'src', 'core', 'webEngines.bundle.cjs');
  const parentSrcLib = path.resolve(toolRoot, '..', 'src', 'lib');

  if (!fs.existsSync(parentSrcLib)) {
    if (fs.existsSync(outFile)) {
      console.log('[bundle-engines] Usando bundle precompilado existente:', outFile);
      return;
    }
    throw new Error(
      `No se encontro la carpeta ../src/lib ni un bundle precompilado en ${outFile}. ` +
        'Ejecuta este script con electron-bootleg-tool/ dentro de la raiz del repositorio.'
    );
  }

  let esbuild;
  try {
    esbuild = require('esbuild');
  } catch (err) {
    throw new Error(
      'esbuild no esta instalado todavia. Ejecuta "npm install" dentro de electron-bootleg-tool/.'
    );
  }

  await esbuild.build({
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    sourcemap: false,
    minify: false,
    logLevel: 'info',
  });

  const stat = fs.statSync(outFile);
  console.log(
    `[bundle-engines] OK -> ${path.relative(toolRoot, outFile)} (${(stat.size / 1024).toFixed(1)} KB)`
  );
}

main().catch((err) => {
  console.error('[bundle-engines] ERROR:', err.message || err);
  process.exit(1);
});
