/**
 * preload.js — Puente IPC Seguro (contextIsolation: true)
 *
 * Expone unicamente metodos especificos bajo window.bootlegApi sin dar acceso
 * directo a Node.js (fs, child_process, etc.) al codigo del renderer.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bootlegApi', {
  openRomDialog: () => ipcRenderer.invoke('dialog:openRom'),
  openSaveDialog: () => ipcRenderer.invoke('dialog:openSave'),
  analyzeRom: (filePath) => ipcRenderer.invoke('rom:analyze', filePath),
  patchAndSaveRom: (inputPath, options) =>
    ipcRenderer.invoke('rom:patchAndSave', { inputPath, options }),
  analyzeSave: (filePath) => ipcRenderer.invoke('save:analyze', filePath),
  injectAndSave: (romPath, savePath, options) =>
    ipcRenderer.invoke('save:injectAndSave', { romPath, savePath, options }),
  openBiosSourceDialog: () => ipcRenderer.invoke('dialog:openBiosSource'),
  analyzeBiosSource: (filePath) => ipcRenderer.invoke('bios:analyze', filePath),
  extractAndSaveBios: (filePath) => ipcRenderer.invoke('bios:extractAndSave', filePath),
});
