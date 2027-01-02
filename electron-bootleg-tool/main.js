/**
 * main.js — Proceso Principal de Electron
 *
 * - Crea la ventana principal con aislamiento estricto (contextIsolation: true,
 *   nodeIntegration: false, sandbox: true).
 * - Expone canales IPC seguros para:
 *     1) Seleccionar archivos .gba y .sav/.srm/.dsv/.raw/.dat via dialogos nativos
 *     2) Analizar ROMs GBA (diagnostico de cabecera, tipo de guardado, parches disponibles)
 *     3) Parchear ROMs en Modo Emulador/Original o Modo Cartucho Pirata (Bootleg)
 *        y exportar el .gba resultante (y opcionalmente .ips) sin sobrescribir la original
 *     4) Analizar archivos .sav y inyectarlos en el offset NOR battery-less de una ROM .gba
 */

const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const { analyzeGbaRomQuick } = require('./src/core/romAnalyzer');
const { patchGbaRomUnified } = require('./src/core/bootlegPatcher');
const { analyzeSaveFile, injectSaveIntoRom } = require('./src/core/saveInjector');
const { analyzeBiosSourceFile, extractBiosBufferFromFile } = require('./src/core/biosExtractor');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: '#0b0f1e',
    title: 'Murphy Games — GBA & Bootleg Studio v1.1.0',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

/* ============================================================================
 * IPC HANDLERS — MODULO 1 (PARCHEADOR GBA: ORIGINAL/EMULADOR Y BOOTLEG)
 * ============================================================================ */

ipcMain.handle('dialog:openRom', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Seleccionar ROM de Game Boy Advance (.gba)',
    properties: ['openFile'],
    filters: [
      { name: 'ROM Game Boy Advance (*.gba)', extensions: ['gba'] },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return { canceled: true };
  }
  return { canceled: false, filePath: res.filePaths[0] };
});

ipcMain.handle('dialog:openSave', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Seleccionar partida guardada (.sav / .srm / .dsv)',
    properties: ['openFile'],
    filters: [
      {
        name: 'Partidas GBA / Emulador (*.sav, *.srm, *.dsv, *.raw, *.dat)',
        extensions: ['sav', 'srm', 'dsv', 'raw', 'dat'],
      },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return { canceled: true };
  }
  return { canceled: false, filePath: res.filePaths[0] };
});

ipcMain.handle('rom:analyze', async (_event, filePath) => {
  try {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Ruta de ROM invalida.');
    }
    const analysis = analyzeGbaRomQuick(filePath);
    return { ok: true, data: analysis };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('rom:patchAndSave', async (_event, payload) => {
  try {
    const { inputPath, options } = payload || {};
    if (typeof inputPath !== 'string' || !inputPath.trim()) {
      throw new Error('Selecciona primero una ROM .gba de entrada.');
    }

    // Ejecuta el parcheo en memoria sin mutar nunca el archivo original en disco
    const result = patchGbaRomUnified(inputPath, options || {});

    const inputDir = path.dirname(inputPath);
    const defaultOutputPath = path.join(inputDir, result.suggestedFileName);

    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Guardar ROM .gba parcheada (sin sobrescribir la original)',
      defaultPath: defaultOutputPath,
      filters: [{ name: 'ROM Game Boy Advance (*.gba)', extensions: ['gba'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: true, canceled: true };
    }

    // Proteccion adicional: impedir sobrescribir accidentalmente la ROM original
    if (path.resolve(saveRes.filePath) === path.resolve(inputPath)) {
      throw new Error(
        'Por seguridad, elige un nombre o carpeta distinta para no sobrescribir la ROM original.'
      );
    }

    fs.writeFileSync(saveRes.filePath, result.patchedBuffer);

    return {
      ok: true,
      canceled: false,
      outputPath: saveRes.filePath,
      summary: result.summary,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/* ============================================================================
 * IPC HANDLERS — MODULO 2 (INYECTOR DE PARTIDAS .SAV A ROMs BOOTLEG)
 * ============================================================================ */

ipcMain.handle('save:analyze', async (_event, filePath) => {
  try {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Ruta de archivo .sav invalida.');
    }
    const info = analyzeSaveFile(filePath);
    return { ok: true, data: info };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('save:injectAndSave', async (_event, payload) => {
  try {
    const { romPath, savePath, options } = payload || {};
    if (typeof romPath !== 'string' || !romPath.trim()) {
      throw new Error('Selecciona primero la ROM .gba destino.');
    }
    if (typeof savePath !== 'string' || !savePath.trim()) {
      throw new Error('Selecciona primero el archivo de partida .sav/.dsv.');
    }

    const result = injectSaveIntoRom(romPath, savePath, options || {});

    const romDir = path.dirname(romPath);
    const defaultOut = path.join(romDir, result.suggestedFileName);

    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Guardar ROM .gba con partida inyectada',
      defaultPath: defaultOut,
      filters: [{ name: 'ROM Game Boy Advance (*.gba)', extensions: ['gba'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: true, canceled: true };
    }

    if (path.resolve(saveRes.filePath) === path.resolve(romPath)) {
      throw new Error(
        'Por seguridad, elige otro nombre o carpeta para no sobrescribir la ROM original.'
      );
    }

    fs.writeFileSync(saveRes.filePath, result.outputBuffer);

    return {
      ok: true,
      canceled: false,
      outputPath: saveRes.filePath,
      summary: result.summary,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/* ============================================================================
 * IPC HANDLERS — MODULO 3 (EXTRACTOR DE BIOS GBA -> gba_bios.bin)
 * ============================================================================ */

ipcMain.handle('dialog:openBiosSource', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Seleccionar volcado de gba-bios-dumper (.gba / .sav / .bin)',
    properties: ['openFile'],
    filters: [
      {
        name: 'Volcados GBA BIOS Dumper (*.gba, *.sav, *.srm, *.dsv, *.raw, *.bin)',
        extensions: ['gba', 'sav', 'srm', 'dsv', 'raw', 'bin'],
      },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return { canceled: true };
  }
  return { canceled: false, filePath: res.filePaths[0] };
});

ipcMain.handle('bios:analyze', async (_event, filePath) => {
  try {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Ruta de volcado invalida.');
    }
    const data = analyzeBiosSourceFile(filePath);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('bios:extractAndSave', async (_event, filePath) => {
  try {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Selecciona primero un volcado .gba o .sav de gba-bios-dumper.');
    }

    const { biosBuffer, analysis } = extractBiosBufferFromFile(filePath);
    const defaultOut = path.join(path.dirname(filePath), 'gba_bios.bin');

    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Guardar BIOS de GBA verificada (gba_bios.bin — 16 KB)',
      defaultPath: defaultOut,
      filters: [{ name: 'BIOS GBA (*.bin)', extensions: ['bin'] }],
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: true, canceled: true };
    }

    if (path.resolve(saveRes.filePath) === path.resolve(filePath)) {
      throw new Error(
        'Por seguridad, elige otro nombre o carpeta para no sobrescribir el volcado original.'
      );
    }

    fs.writeFileSync(saveRes.filePath, biosBuffer);

    return {
      ok: true,
      canceled: false,
      outputPath: saveRes.filePath,
      summary: analysis,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
