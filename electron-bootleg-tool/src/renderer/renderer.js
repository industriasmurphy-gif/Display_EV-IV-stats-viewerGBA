/**
 * src/renderer/renderer.js
 *
 * Logica de interfaz del proceso Renderer.
 * Se comunica exclusivamente mediante window.bootlegApi (expuesto por preload.js con
 * contextIsolation: true), sin acceso directo al sistema de archivos ni Node.js.
 */

(function () {
  const api = window.bootlegApi;
  if (!api) {
    console.error('window.bootlegApi no disponible (revisa preload.js).');
    return;
  }

  // Estado local de los 3 modulos
  const state = {
    m1RomPath: null,
    m1RomInfo: null,
    m2RomPath: null,
    m2RomInfo: null,
    m2SavePath: null,
    m2SaveInfo: null,
    m3SourcePath: null,
    m3BiosInfo: null,
  };

  const $ = (id) => document.getElementById(id);

  /* ==========================================================================
   * NAVEGACION ENTRE MODULOS
   * ========================================================================== */
  const navItems = document.querySelectorAll('.nav-item');
  const views = {
    patcher: $('tab-patcher'),
    injector: $('tab-injector'),
    bios: $('tab-bios'),
  };

  navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      navItems.forEach((b) => b.classList.toggle('active', b === btn));
      Object.entries(views).forEach(([key, el]) => {
        el.classList.toggle('active', key === tab);
      });
    });
  });

  /* ==========================================================================
   * MODULO 1 — PARCHEADOR DE ROM GBA (ORIGINAL/EMULADOR Y BOOTLEG)
   * ========================================================================== */
  const targetModeRadios = document.querySelectorAll('input[name="targetMode"]');
  const storageModeRadios = document.querySelectorAll('input[name="storageMode"]');
  const rtcModeRadios = document.querySelectorAll('input[name="rtcMode"]');

  function getSelectedRadio(name) {
    const checked = document.querySelector(`input[name="${name}"]:checked`);
    return checked ? checked.value : null;
  }

  function setRadioValue(name, value) {
    const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
  }

  function setBadge(id, text, cls) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.className = `mini-badge ${cls || ''}`.trim();
  }

  function syncModeUi() {
    const targetMode = getSelectedRadio('targetMode');
    const rtcMode = getSelectedRadio('rtcMode');

    $('card-mode-original').classList.toggle('selected', targetMode === 'original');
    $('card-mode-bootleg').classList.toggle('selected', targetMode === 'bootleg');
    $('bootleg-options-panel').classList.toggle('hidden', targetMode !== 'bootleg');

    // Sincronizar disponibilidad del Reloj Auto-RTC segun ROM y modo No-RTC
    const rom = state.m1RomInfo;
    const autoRtcInput = $('opt-autortc');
    const autoRtcTile = $('tile-autortc');

    if (targetMode === 'bootleg' && rtcMode === 'nortc') {
      autoRtcInput.checked = false;
      autoRtcInput.disabled = true;
      autoRtcTile.classList.add('disabled');
      setBadge('badge-autortc', 'Desactivado (No-RTC)', 'badge-warn');
    } else if (rom && !rom.isHoenn) {
      autoRtcInput.checked = false;
      autoRtcInput.disabled = true;
      autoRtcTile.classList.add('disabled');
      setBadge('badge-autortc', 'Solo Hoenn', '');
    } else if (rom && rom.webFeatures && rom.webFeatures.wallClockReady) {
      autoRtcInput.disabled = false;
      autoRtcTile.classList.remove('disabled');
      setBadge('badge-autortc', 'Listo', 'badge-ok');
    } else {
      autoRtcInput.disabled = false;
      autoRtcTile.classList.remove('disabled');
      setBadge('badge-autortc', rom ? 'No detectado' : 'Sin ROM', '');
    }

    // Sub-opcion censura de huevos depende de Pantalla EV/IV
    const evIvChecked = $('opt-eviv').checked;
    $('opt-egg').disabled = !evIvChecked;

    updateM1ActionState();
  }

  function updateM1ActionState() {
    const btn = $('btn-run-patch');
    const status = $('m1-status-text');
    if (!state.m1RomPath || !state.m1RomInfo) {
      btn.disabled = true;
      status.textContent = 'Carga una ROM .gba para comenzar.';
      status.className = 'status-text';
      return;
    }

    const targetMode = getSelectedRadio('targetMode');
    const storageMode = getSelectedRadio('storageMode');
    const rtcMode = getSelectedRadio('rtcMode');

    btn.disabled = false;
    if (targetMode === 'original') {
      status.textContent = `Listo para generar ROM Original/Emulador (${state.m1RomInfo.gameCode}).`;
    } else {
      status.textContent = `Listo para generar ROM Bootleg (${storageMode.toUpperCase()} · ${rtcMode.toUpperCase()}).`;
    }
    status.className = 'status-text';
  }

  targetModeRadios.forEach((r) => r.addEventListener('change', syncModeUi));
  storageModeRadios.forEach((r) => r.addEventListener('change', syncModeUi));
  rtcModeRadios.forEach((r) => r.addEventListener('change', syncModeUi));
  $('opt-eviv').addEventListener('change', syncModeUi);

  // Perfiles rapidos (presets) para cartuchos piratas
  document.querySelectorAll('.btn-chip[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset;
      setRadioValue('targetMode', 'bootleg');
      if (preset === 'nor_nortc') {
        setRadioValue('storageMode', 'batteryless');
        setRadioValue('rtcMode', 'nortc');
      } else if (preset === 'sram_nortc') {
        setRadioValue('storageMode', 'sram');
        setRadioValue('rtcMode', 'nortc');
      } else if (preset === 'flash_nortc') {
        setRadioValue('storageMode', 'flash1m');
        setRadioValue('rtcMode', 'nortc');
      }
      syncModeUi();
    });
  });

  // Abrir y analizar ROM en Modulo 1
  $('btn-pick-rom-m1').addEventListener('click', async () => {
    const picked = await api.openRomDialog();
    if (!picked || picked.canceled || !picked.filePath) return;

    $('m1-status-text').textContent = 'Analizando ROM .gba...';
    $('m1-status-text').className = 'status-text';

    const res = await api.analyzeRom(picked.filePath);
    if (!res.ok) {
      $('m1-diag-alert').textContent = `Error al analizar la ROM: ${res.error}`;
      $('m1-diag-alert').className = 'alert error';
      $('m1-diag-grid').classList.add('hidden');
      state.m1RomPath = null;
      state.m1RomInfo = null;
      updateM1ActionState();
      return;
    }

    const info = res.data;
    state.m1RomPath = info.filePath;
    state.m1RomInfo = info;

    $('m1-file-path').textContent = info.filePath;
    $('m1-file-path').classList.remove('empty');
    $('m1-diag-grid').classList.remove('hidden');

    $('m1-diag-game').textContent = info.gameName;
    $('m1-diag-id').textContent = `${info.title} · ${info.gameCode} (Maker ${info.makerCode}, Rev ${info.version})`;
    $('m1-diag-size').textContent = `${info.sizeMB} MB (${info.sizeBytes.toLocaleString()} B) · CRC ${info.crc32}`;
    $('m1-diag-save').textContent = `${info.saveSig.type} [${info.saveSig.tag}]`;
    $('m1-diag-header').textContent =
      info.logoValid && info.checksumValid
        ? `Valida (Logo OK · Chk ${info.headerChecksumHex})`
        : `Aviso (${info.logoValid ? 'Logo OK' : 'Logo invalido'} · ${info.checksumValid ? 'Chk OK' : 'Chk invalido'})`;
    $('m1-diag-bl').textContent = info.batteryless.isBatterylessPatched
      ? `Ya parcheada (${info.batteryless.saveOffsetHex})`
      : 'Limpia / Estandar';

    // Actualizar badges de funciones web
    const wf = info.webFeatures || {};
    setBadge('badge-eviv', wf.evIvReady ? 'Listo' : 'No disponible', wf.evIvReady ? 'badge-ok' : 'badge-warn');
    setBadge('badge-repel', wf.repelReady ? 'Listo' : 'No disponible', wf.repelReady ? 'badge-ok' : 'badge-warn');
    setBadge('badge-sid', wf.trainerCardSidReady ? 'Listo' : 'No disponible', wf.trainerCardSidReady ? 'badge-ok' : 'badge-warn');

    // Alertas preventivas
    const alertEl = $('m1-diag-alert');
    if (wf.bundleError) {
      alertEl.textContent = wf.bundleError;
      alertEl.className = 'alert error';
    } else if (info.batteryless.isFactoryReproBoot) {
      alertEl.textContent = `Atencion: esta ROM tiene un loader batteryless de fabrica en el arranque (${info.batteryless.bootTargetHex}). Para evitar conflictos al aplicar NOR sin pila, usa una ROM base limpia.`;
      alertEl.className = 'alert warn';
    } else if (!wf.supportedGen3) {
      alertEl.textContent = `ROM GBA generica (${info.gameCode}): los parches exclusivos de Pokemon Gen 3 se omitiran, pero puedes usar la conversion Bootleg si contiene agb_flash 1M.`;
      alertEl.className = 'alert warn';
    } else {
      alertEl.className = 'alert hidden';
    }

    $('m1-result-card').classList.add('hidden');
    syncModeUi();
  });

  // Ejecutar parcheo y guardar .gba
  $('btn-run-patch').addEventListener('click', async () => {
    if (!state.m1RomPath) return;

    const btn = $('btn-run-patch');
    const status = $('m1-status-text');
    btn.disabled = true;
    status.textContent = 'Generando ROM parcheada...';
    status.className = 'status-text';

    const options = {
      targetMode: getSelectedRadio('targetMode'),
      storageMode: getSelectedRadio('storageMode'),
      rtcMode: getSelectedRadio('rtcMode'),
      enableEvIvScreen: $('opt-eviv').checked,
      censorEggIv: $('opt-egg').checked,
      enableReusableRepel: $('opt-repel').checked,
      enableAutoRtcClock: $('opt-autortc').checked,
      enableTrainerCardSid: $('opt-sid').checked,
    };

    const res = await api.patchAndSaveRom(state.m1RomPath, options);
    btn.disabled = false;

    if (!res.ok) {
      status.textContent = `Error: ${res.error}`;
      status.className = 'status-text error';
      return;
    }

    if (res.canceled) {
      status.textContent = 'Guardado cancelado por el usuario.';
      status.className = 'status-text';
      return;
    }

    const s = res.summary;
    status.textContent = 'ROM parcheada y guardada correctamente.';
    status.className = 'status-text ok';

    $('m1-result-card').classList.remove('hidden');
    $('m1-result-title').textContent =
      s.targetMode === 'bootleg'
        ? `ROM Bootleg lista (${s.storageMode.toUpperCase()} · ${s.rtcMode.toUpperCase()})`
        : 'ROM Original / Emulador lista';
    $('m1-result-crc').textContent = `CRC ${s.originalCrc32} -> ${s.patchedCrc32}`;
    $('m1-result-meta').textContent = `Guardado en: ${res.outputPath} | Banco guardado: ${s.saveOffsetHex} | Respaldo: ${s.backupOffsetHex}`;

    const warnBox = $('m1-result-warnings');
    if (s.warnings && s.warnings.length > 0) {
      warnBox.innerHTML = '';
      s.warnings.forEach((w) => {
        const div = document.createElement('div');
        div.textContent = `• ${w}`;
        warnBox.appendChild(div);
      });
      warnBox.classList.remove('hidden');
    } else {
      warnBox.classList.add('hidden');
    }

    $('m1-result-log').textContent = (s.logs || []).join('\n');
  });

  /* ==========================================================================
   * MODULO 2 — INYECTOR DE PARTIDAS (.SAV / .DSV) A ROMs BOOTLEG
   * ========================================================================== */
  function updateM2ActionState() {
    const btn = $('btn-run-inject');
    const status = $('m2-status-text');
    if (!state.m2RomPath || !state.m2SavePath) {
      btn.disabled = true;
      status.textContent = 'Selecciona la ROM .gba y el archivo .sav para continuar.';
      status.className = 'status-text';
      return;
    }
    btn.disabled = false;
    status.textContent = 'Listo para inyectar la partida en la ROM y exportar el nuevo .gba.';
    status.className = 'status-text';
  }

  $('btn-pick-rom-m2').addEventListener('click', async () => {
    const picked = await api.openRomDialog();
    if (!picked || picked.canceled || !picked.filePath) return;

    const res = await api.analyzeRom(picked.filePath);
    if (!res.ok) {
      $('m2-rom-alert').textContent = `Error al leer ROM: ${res.error}`;
      $('m2-rom-alert').className = 'alert error';
      state.m2RomPath = null;
      state.m2RomInfo = null;
      updateM2ActionState();
      return;
    }

    const info = res.data;
    state.m2RomPath = info.filePath;
    state.m2RomInfo = info;

    $('m2-rom-path').textContent = info.filePath;
    $('m2-rom-path').classList.remove('empty');
    $('m2-rom-grid').classList.remove('hidden');

    $('m2-rom-game').textContent = `${info.gameName} [${info.gameCode}]`;
    $('m2-rom-size').textContent = `${info.sizeMB} MB · CRC ${info.crc32}`;
    $('m2-rom-bl').textContent = info.batteryless.isBatterylessPatched
      ? 'Detectado (lista para inyeccion NOR)'
      : 'No detectado';
    $('m2-rom-offset').textContent = `${info.batteryless.saveOffsetHex} (respaldo ${info.batteryless.backupOffsetHex})`;

    const alertEl = $('m2-rom-alert');
    if (!info.batteryless.isBatterylessPatched) {
      alertEl.textContent =
        'Aviso: esta ROM no parece tener el parche Batteryless NOR aplicado todavia. Puedes inyectar igualmente, pero para que funcione en un cartucho sin pila debes parchearla primero en el Modulo 1 -> Cartucho Pirata -> NOR sin pila.';
      alertEl.className = 'alert warn';
    } else if (info.batteryless.existingSaveSectors > 0) {
      alertEl.textContent = `Esta ROM ya contiene una partida previa en ${info.batteryless.saveOffsetHex} (${info.batteryless.existingSaveSectors} sectores Gen 3). El nuevo .gba exportado la reemplazara sin tocar tu archivo original.`;
      alertEl.className = 'alert warn';
    } else {
      alertEl.className = 'alert hidden';
    }

    $('m2-result-card').classList.add('hidden');
    updateM2ActionState();
  });

  $('btn-pick-save-m2').addEventListener('click', async () => {
    const picked = await api.openSaveDialog();
    if (!picked || picked.canceled || !picked.filePath) return;

    const res = await api.analyzeSave(picked.filePath);
    if (!res.ok) {
      $('m2-status-text').textContent = `Error al leer partida: ${res.error}`;
      $('m2-status-text').className = 'status-text error';
      state.m2SavePath = null;
      state.m2SaveInfo = null;
      updateM2ActionState();
      return;
    }

    const info = res.data;
    state.m2SavePath = info.filePath;
    state.m2SaveInfo = info;

    $('m2-save-path').textContent = info.filePath;
    $('m2-save-path').classList.remove('empty');
    $('m2-save-grid').classList.remove('hidden');

    $('m2-save-size').textContent = info.sizeLabel;
    $('m2-save-format').textContent = `${info.wasDesmumeDsv ? 'DeSmuME (.dsv -> RAW)' : 'RAW (.sav/.srm)'} · CRC ${info.crc32}`;
    $('m2-save-sectors').textContent = info.isEmpty
      ? `VACIO (${info.emptyFillType})`
      : `${info.gen3.validSectors} / ${info.gen3.totalScannedSectors} validos (A:${info.gen3.slotASectors} · B:${info.gen3.slotBSectors} · HoF:${info.gen3.hofSectors})`;
    $('m2-save-slot').textContent = info.gen3.activeSlot;

    const warnBox = $('m2-save-warnings');
    if (info.warnings && info.warnings.length > 0) {
      warnBox.innerHTML = '';
      info.warnings.forEach((w) => {
        const div = document.createElement('div');
        div.textContent = `• ${w}`;
        warnBox.appendChild(div);
      });
      warnBox.classList.remove('hidden');
    } else {
      warnBox.classList.add('hidden');
    }

    $('m2-result-card').classList.add('hidden');
    updateM2ActionState();
  });

  $('btn-run-inject').addEventListener('click', async () => {
    if (!state.m2RomPath || !state.m2SavePath) return;

    const btn = $('btn-run-inject');
    const status = $('m2-status-text');
    btn.disabled = true;
    status.textContent = 'Inyectando partida en bloque NOR...';
    status.className = 'status-text';

    const offsetChoice = $('m2-offset-mode').value;
    const options = {
      targetOffsetMode: offsetChoice === 'auto' ? 'auto' : 'manual',
      manualOffsetHex: offsetChoice === 'auto' ? null : offsetChoice,
      pad64Mode: $('m2-pad64-mode').value,
      clearBackupBank: $('m2-clear-backup').checked,
      allowEmptySave: $('m2-allow-empty').checked,
    };

    const res = await api.injectAndSave(state.m2RomPath, state.m2SavePath, options);
    btn.disabled = false;

    if (!res.ok) {
      status.textContent = `Error: ${res.error}`;
      status.className = 'status-text error';
      return;
    }

    if (res.canceled) {
      status.textContent = 'Exportacion cancelada por el usuario.';
      status.className = 'status-text';
      return;
    }

    const s = res.summary;
    status.textContent = 'Partida inyectada y .gba exportado correctamente.';
    status.className = 'status-text ok';

    $('m2-result-card').classList.remove('hidden');
    $('m2-result-title').textContent = `Partida inyectada @ ${s.saveOffsetHex}`;
    $('m2-result-crc').textContent = `CRC ${s.originalRomCrc32} -> ${s.outputRomCrc32}`;
    $('m2-result-meta').textContent = `Exportado en: ${res.outputPath} | Sectores Gen 3: ${s.validGen3Sectors} | Ranura activa: ${s.activeSlot}`;

    const warnBox = $('m2-result-warnings');
    if (s.warnings && s.warnings.length > 0) {
      warnBox.innerHTML = '';
      s.warnings.forEach((w) => {
        const div = document.createElement('div');
        div.textContent = `• ${w}`;
        warnBox.appendChild(div);
      });
      warnBox.classList.remove('hidden');
    } else {
      warnBox.classList.add('hidden');
    }

    $('m2-result-log').textContent = (s.logs || []).join('\n');
  });

  /* ==========================================================================
   * MODULO 3 — EXTRACTOR DE BIOS GBA (gba_bios.bin — 16 KB)
   * ========================================================================== */
  function updateM3ActionState() {
    const btn = $('btn-extract-bios');
    const status = $('m3-status-text');
    if (!state.m3SourcePath || !state.m3BiosInfo) {
      btn.disabled = true;
      status.textContent =
        'Carga un volcado .gba (NOR sin pila) o .sav (SRAM/Flash) de gba-bios-dumper.';
      status.className = 'status-text';
      return;
    }
    btn.disabled = false;
    status.textContent = `BIOS lista para exportar como gba_bios.bin (${state.m3BiosInfo.crc32Hex}).`;
    status.className = 'status-text ok';
  }

  $('btn-pick-bios-m3').addEventListener('click', async () => {
    const picked = await api.openBiosSourceDialog();
    if (!picked || picked.canceled || !picked.filePath) return;

    $('m3-status-text').textContent = 'Analizando volcado de BIOS...';
    $('m3-status-text').className = 'status-text';

    const res = await api.analyzeBiosSource(picked.filePath);
    if (!res.ok) {
      $('m3-diag-alert').textContent = `Error: ${res.error}`;
      $('m3-diag-alert').className = 'alert error';
      $('m3-diag-grid').classList.add('hidden');
      $('m3-result-card').classList.add('hidden');
      state.m3SourcePath = null;
      state.m3BiosInfo = null;
      updateM3ActionState();
      return;
    }

    const info = res.data;
    state.m3SourcePath = info.filePath;
    state.m3BiosInfo = info;

    $('m3-source-path').textContent = info.filePath;
    $('m3-source-path').classList.remove('empty');
    $('m3-diag-grid').classList.remove('hidden');

    $('m3-diag-source').textContent = info.sourceKind;
    $('m3-diag-console').textContent = info.consoleDetected;
    $('m3-diag-status').textContent = info.statusLabel;
    $('m3-diag-crc').textContent = info.crc32Hex;
    $('m3-diag-swi').textContent = info.wordSumHex;
    $('m3-diag-sha').textContent = info.sha256;

    const alertEl = $('m3-diag-alert');
    if (info.warnings && info.warnings.length > 0) {
      alertEl.textContent = info.warnings.join(' ');
      alertEl.className = 'alert warn';
    } else {
      alertEl.className = 'alert hidden';
    }

    $('m3-result-card').classList.add('hidden');
    updateM3ActionState();
  });

  $('btn-extract-bios').addEventListener('click', async () => {
    if (!state.m3SourcePath) return;

    const btn = $('btn-extract-bios');
    const status = $('m3-status-text');
    btn.disabled = true;
    status.textContent = 'Extrayendo gba_bios.bin (16,384 bytes)...';
    status.className = 'status-text';

    const res = await api.extractAndSaveBios(state.m3SourcePath);
    btn.disabled = false;

    if (!res.ok) {
      status.textContent = `Error: ${res.error}`;
      status.className = 'status-text error';
      return;
    }

    if (res.canceled) {
      status.textContent = 'Guardado cancelado por el usuario.';
      status.className = 'status-text';
      return;
    }

    const s = res.summary;
    status.textContent = 'gba_bios.bin (16 KB) guardado y verificado correctamente.';
    status.className = 'status-text ok';

    $('m3-result-card').classList.remove('hidden');
    $('m3-result-title').textContent = `gba_bios.bin verificado · ${s.consoleDetected}`;
    $('m3-result-crc').textContent = `CRC ${s.crc32Hex} · 16,384 B`;
    $('m3-result-meta').textContent = `Guardado en: ${res.outputPath} | SWI 0x0D: ${s.wordSumHex}`;

    const warnBox = $('m3-result-warnings');
    if (s.warnings && s.warnings.length > 0) {
      warnBox.innerHTML = '';
      s.warnings.forEach((w) => {
        const div = document.createElement('div');
        div.textContent = `• ${w}`;
        warnBox.appendChild(div);
      });
      warnBox.classList.remove('hidden');
    } else {
      warnBox.classList.add('hidden');
    }

    $('m3-result-log').textContent = (s.logs || []).join('\n');
  });

  // Inicializar estado UI
  syncModeUi();
  updateM2ActionState();
  updateM3ActionState();
})();
