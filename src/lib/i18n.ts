import { GameEditionId, RubyTargetId } from './gbaRomEngine';

export type UiLang = 'es' | 'en';

export interface RegionDisplayMeta {
  code: RubyTargetId;
  edition: GameEditionId;
  label: string;
  gameTitle: string;
  revisions: string;
  statusLabel: string;
  skillsPageName: string;
  infoPageName: string;
  description: string;
}

export interface EditionDisplayMeta {
  id: GameEditionId;
  name: string;
  bannerSubtitle: string;
  toolbarBrand: string;
  accordionPrompt: string;
  targets: readonly [RubyTargetId, RubyTargetId];
}

export interface GuideStepItem {
  num: string;
  title: string;
  body: string;
}

export interface GuideControlItem {
  keyLabel: string;
  desc: string;
}

export interface UiCopy {
  bannerTitle: string;
  langSelectLabel: string;
  previewButton: string;
  previewButtonShort: string;
  guideButton: string;
  gameSelectLabel: string;
  leafGreenButton: {
    label: string;
    subtitle: string;
    cta: string;
  };
  accordionCollapsedHint: string;
  accordionOpenHint: string;
  stepsBar: [string, string, string];
  footerNote: string;
  scanningRom: (label: string) => string;
  dropzoneTitle: (code: string) => string;
  dropzoneHint: (code: string) => string;
  selectRomBtn: (code: string) => string;
  anotherRomBtn: string;
  nativeCheckTitle: (label: string) => string;
  readyBadge: string;
  missingBadge: (count: number) => string;
  freeSpaceLabel: string;
  evIvScreenLabel: string;
  evIvScreenDesc: string;
  eggCensorLabel: string;
  reusableRepelLabel: string;
  reusableRepelDesc: string;
  reusableRepelMissing: string;
  autoRtcClockLabel: string;
  autoRtcClockDesc: string;
  autoRtcClockMissing: string;
  trainerCardSidLabel: string;
  trainerCardSidDesc: string;
  trainerCardSidMissing: string;
  patchingBtn: (code: string) => string;
  patchBtn: (code: string) => string;
  patchedTitle: (code: string) => string;
  hideAsm: string;
  showAsm: string;
  downloadGba: string;
  downloadIps: string;
  previewTitle: string;
  previewDesc: () => {
    beforePage: string;
    betweenPageAndPrompt: string;
    afterPrompt: string;
    betweenAAndDpad: string;
    betweenDpadAndExit: string;
    afterExit: string;
    dpadLabel: string;
    orLabel: string;
  };
  dissectorTitle: string;
  copied: string;
  copyAnalysis: string;
  patchedModules: {
    evIvOn: string;
    evIvOff: string;
    natures: string;
    repelOn: string;
    repelOff: string;
    rtcOn: string;
    rtcOff: string;
    sidOn: string;
    sidOff: string;
    hooksCount: (count: number) => string;
  };
  verifiedLabels: {
    handleInput: string;
    enterSkills: string;
    redrawSkills: string;
    getCurrentMon: string;
    coloredText: string;
    menuFuncs: string;
    monData: string;
    repelEngine: string;
    wallClockRtc: string;
    trainerCardSid: string;
  };
  previewTabs: {
    page2: string;
    pokemon: string;
    egg: string;
    repel: string;
    clock: string;
    card: string;
  };
  errors: {
    invalidSize: string;
    regionMismatch: (
      uploadedGame: string,
      uploadedLabel: string,
      expectedGame: string,
      expectedLabel: string
    ) => string;
    wrongGame: (gameCode: string, expectedGame: string, expectedLabel: string) => string;
    readFailed: string;
    copyFailed: string;
    patchFailed: string;
  };
  editions: Record<GameEditionId, EditionDisplayMeta>;
  regions: Record<RubyTargetId, RegionDisplayMeta>;
  guideModal: {
    title: string;
    subtitle: string;
    stepsHeading: string;
    steps: GuideStepItem[];
    controlsHeading: string;
    controls: GuideControlItem[];
    privacyNote: string;
    closeBtn: string;
  };
  previewModal: {
    title: string;
    subtitle: string;
    gameLabel: string;
    gameHoenn: string;
    gameLeafGreen: string;
    romLangLabel: string;
    langEs: string;
    langEn: string;
    hoennCaption: string;
    leafGreenCaption: string;
    closeBtn: string;
  };
}

export const UI_COPY: Record<UiLang, UiCopy> = {
  es: {
    bannerTitle: 'Pantalla de EV-IV',
    langSelectLabel: 'Idioma de la aplicación',
    previewButton: 'Vista previa',
    previewButtonShort: 'Previa',
    guideButton: 'Guía',
    gameSelectLabel: 'Edición del juego',
    leafGreenButton: {
      label: 'Verde Hoja',
      subtitle: 'Pokémon Verde Hoja · Español (BPGS) e Inglés (BPGE)',
      cta: 'Abrir página aparte',
    },
    accordionCollapsedHint: 'Toca para abrir',
    accordionOpenHint: 'Abierto',
    stepsBar: ['01. Subir ROM', '02. Parchear', '03. Descargar'],
    footerNote:
      '100 % local en tu navegador · Regiones Hoenn y Kanto (GBA) · Usa siempre una ROM base limpia sin modificación',
    scanningRom: (label) => `Analizando ROM ${label}...`,
    dropzoneTitle: (code) => `Coloca aquí tu ROM base limpia ${code} (.gba)`,
    dropzoneHint: (code) =>
      `Solo acepta archivos ${code} sin modificación para mantener cada juego y región totalmente separados. Detecta los 22 símbolos nativos y el espacio libre 0xFF.`,
    selectRomBtn: (code) => `Seleccionar ROM ${code} (.gba)`,
    anotherRomBtn: 'Cambiar ROM',
    nativeCheckTitle: (label) => `Verificación nativa · ${label}`,
    readyBadge: '22/22 LISTO',
    missingBadge: (count) => `Faltan ${count}`,
    freeSpaceLabel: 'Espacio libre (0xFF)',
    evIvScreenLabel: 'Incluir pantalla nativa EV-IV',
    evIvScreenDesc: 'Añade la pantalla EV-IV y sus colores de Naturaleza. Los módulos de Repelentes y reloj RTC se pueden configurar por separado.',
    eggCensorLabel: "Censurar EV, IV y BS en Huevos con '?' (mostrar solo pasos de eclosión)",
    reusableRepelLabel: 'Repelentes reutilizables al acabarse (aviso [!] Sí / No)',
    reusableRepelDesc:
      'Al terminarse cualquier repelente muestra un aviso corto para aplicar otro igual o el siguiente disponible en tu mochila.',
    reusableRepelMissing: 'No disponible en esta ROM (no se localizó UpdateRepelCounter).',
    autoRtcClockLabel: 'Hora automática en el reloj del cuarto (desde RTC)',
    autoRtcClockDesc:
      'Al abrir el reloj inicial ya muestra la hora y minutos exactos del emulador o consola (solo pulsas A para confirmar; si no hay RTC activo cae a las 10:00 AM).',
    autoRtcClockMissing: 'No disponible en esta ROM (no se localizó CB2_StartWallClock/RTC).',
    trainerCardSidLabel: 'Mostrar ID Secreto en la Ficha de Entrenador',
    trainerCardSidDesc:
      'Muestra ID SECRETO/ XXXXX (ES) o SECRET ID/ XXXXX (EN) justo debajo del N.º ID. con la misma fuente y color nativo de la ficha.',
    trainerCardSidMissing: 'No disponible en esta ROM (no se localizó la rutina de Ficha de Entrenador).',
    patchingBtn: (code) => `Compilando Thumb-1 (${code})...`,
    patchBtn: (code) => `Parchear ROM ${code} con pantalla (A) EV-IV`,
    patchedTitle: (code) => `ROM ${code} parcheada · Lista para My Boy! / mGBA`,
    hideAsm: 'Ocultar ASM',
    showAsm: 'Ver ASM',
    downloadGba: 'Descargar ROM (.gba)',
    downloadIps: 'Descargar .ips',
    previewTitle: 'Vista previa en emulador',
    previewDesc: () => ({
      beforePage: 'En la página 2 (',
      betweenPageAndPrompt: ') verás ',
      afterPrompt: ' arriba a la derecha. Pulsa ',
      betweenAAndDpad: ' para abrir, ',
      betweenDpadAndExit: ' para cambiar de Pokémon y ',
      afterExit: ' para salir.',
      dpadLabel: 'Arriba/Abajo',
      orLabel: ' o ',
    }),
    dissectorTitle: 'Ingeniería inversa profunda (volcado Thumb-1)',
    copied: 'Copiado',
    copyAnalysis: 'Copiar',
    patchedModules: {
      evIvOn: 'Pantalla EV-IV y Naturalezas: Incluidas',
      evIvOff: 'Pantalla EV-IV y Naturalezas: Omitidas',
      natures: 'Naturalezas rojo/azul: Incluido',
      repelOn: 'Repelentes Sí/No: Activado',
      repelOff: 'Repelentes Sí/No: Desactivado',
      rtcOn: 'Reloj RTC: Activado',
      rtcOff: 'Reloj RTC: Desactivado',
      sidOn: 'ID Secreto (Ficha): Activado',
      sidOff: 'ID Secreto (Ficha): Desactivado',
      hooksCount: (count) => `${count} hooks verificados`,
    },
    verifiedLabels: {
      handleInput: 'SummaryScreen_HandleInput (Botón A)',
      enterSkills: 'SummaryScreen_EnterSkillsPage (Aviso A)',
      redrawSkills: 'SummaryScreen_RedrawSkillsPage',
      getCurrentMon: 'SummaryScreen_GetCurrentMon (Equipo/PC)',
      coloredText: 'SummaryScreen_PrintColoredText (4-arg)',
      menuFuncs: 'Menu_BlankWindowRect / Menu_PrintText',
      monData: 'GetMonData + gBaseStats + Naturalezas',
      repelEngine: 'UpdateRepelCounter (Repelentes Sí/No)',
      wallClockRtc: 'CB2_StartWallClock (Hora automática RTC)',
      trainerCardSid: 'TrainerCard_PrintTextOnCardFront (ID Secreto)',
    },
    previewTabs: {
      page2: 'Página 2',
      pokemon: 'Pokémon (A)',
      egg: 'Huevo (A)',
      repel: 'Repelente',
      clock: 'Reloj RTC',
      card: 'Ficha SID',
    },
    errors: {
      invalidSize:
        'El archivo no parece una ROM de GBA válida (debe pesar entre 1 MB y 32 MB).',
      regionMismatch: (uploadedGame, uploadedLabel, expectedGame, expectedLabel) =>
        `Esta ROM es ${uploadedGame} ${uploadedLabel}, pero abriste ${expectedGame} ${expectedLabel}. Cambia a ${uploadedGame} y abre ${uploadedLabel} para mantener todo separado.`,
      wrongGame: (gameCode, expectedGame, expectedLabel) =>
        `La ROM cargada (${gameCode}) no es ${expectedGame} ${expectedLabel}. Sube una ROM base limpia sin modificación para esta sección.`,
      readFailed: 'No se pudo leer el archivo binario. Verifica que sea una ROM .gba válida.',
      copyFailed: 'No se pudo copiar al portapapeles. Usa el botón .txt.',
      patchFailed: 'Ocurrió un error al inyectar el código en la ROM.',
    },
    editions: {
      RUBY: {
        id: 'RUBY',
        name: 'Pokémon Rubí',
        bannerSubtitle: 'Región Hoenn · Pokémon Rubí',
        toolbarBrand: 'Ruby EV-IV Patcher',
        accordionPrompt: 'Elige el idioma de tu ROM base limpia sin modificación de Pokémon Rubí para abrir su parcheador',
        targets: ['AXVS', 'AXVE'],
      },
      SAPPHIRE: {
        id: 'SAPPHIRE',
        name: 'Pokémon Zafiro',
        bannerSubtitle: 'Región Hoenn · Pokémon Zafiro',
        toolbarBrand: 'Sapphire EV-IV Patcher',
        accordionPrompt:
          'Elige el idioma de tu ROM base limpia sin modificación de Pokémon Zafiro para abrir su parcheador aparte',
        targets: ['AXPS', 'AXPE'],
      },
    },
    regions: {
      AXVS: {
        code: 'AXVS',
        edition: 'RUBY',
        label: 'Español (AXVS)',
        gameTitle: 'Pokémon Edición Rubí',
        revisions: 'España · Rev 0 / Rev 1',
        statusLabel: 'Verificada y lista',
        skillsPageName: 'HABIL. POKÉMON',
        infoPageName: 'INFO. POKÉMON',
        description:
          'Parcheador bloqueado para Pokémon Edición Rubí en español (AXVS). Textos nativos en español, pasos de eclosión en Huevos y cambio fluido con Arriba/Abajo.',
      },
      AXVE: {
        code: 'AXVE',
        edition: 'RUBY',
        label: 'Inglés (AXVE)',
        gameTitle: 'Pokémon Ruby Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1 / Rev 2',
        statusLabel: 'Perfil aparte',
        skillsPageName: 'POKéMON SKILLS',
        infoPageName: 'POKéMON INFO',
        description:
          'Parcheador independiente para Pokémon Ruby en inglés (AXVE Rev 0, 1 y 2). Separado de la versión española para evitar mezclar configuraciones.',
      },
      AXPS: {
        code: 'AXPS',
        edition: 'SAPPHIRE',
        label: 'Español (AXPS)',
        gameTitle: 'Pokémon Edición Zafiro',
        revisions: 'España · Rev 0 / Rev 1',
        statusLabel: 'Zafiro aparte',
        skillsPageName: 'HABIL. POKÉMON',
        infoPageName: 'INFO. POKÉMON',
        description:
          'Parcheador dedicado y separado para Pokémon Edición Zafiro en español (AXPS). Escanea automáticamente los 22 símbolos nativos sin tocar Rubí.',
      },
      AXPE: {
        code: 'AXPE',
        edition: 'SAPPHIRE',
        label: 'Inglés (AXPE)',
        gameTitle: 'Pokémon Sapphire Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1 / Rev 2',
        statusLabel: 'Zafiro aparte',
        skillsPageName: 'POKéMON SKILLS',
        infoPageName: 'POKéMON INFO',
        description:
          'Parcheador dedicado y separado para Pokémon Sapphire en inglés (AXPE Rev 0, 1 y 2). Incluye verificación 4-arg nativa e inyección aislada.',
      },
    },
    guideModal: {
      title: 'Guía paso a paso',
      subtitle:
        'Cómo parchear tu ROM base limpia sin modificación por región (Hoenn y Kanto) y usar la pantalla EV-IV, el ID Secreto (SID) en la Ficha, Repelentes reutilizables y el Reloj RTC en tu emulador.',
      stepsHeading: 'Pasos para parchear',
      steps: [
        {
          num: '01',
          title: 'Elige tu región (Hoenn o Kanto), edición e idioma',
          body: 'En Hoenn encontrarás Rubí (AXVS/AXVE), Zafiro (AXPS/AXPE) y Esmeralda (BPES/BPEE). En Kanto encontrarás Verde Hoja (BPGS/BPGE) y Rojo Fuego (BPRS/BPRE). Las 5 ediciones (10 ROMs) tienen parcheador nativo activo. Abre el acordeón de tu idioma: Español o Inglés.',
        },
        {
          num: '02',
          title: 'Sube tu ROM base limpia sin modificación (.gba)',
          body: 'Arrastra o selecciona una ROM base limpia sin modificación (16 MB). La herramienta comprueba automáticamente el código de juego y el CRC32 para evitar mezclar versiones.',
        },
        {
          num: '03',
          title: 'Verifica los símbolos, elige tus módulos y parchea',
          body: 'Confirma que el escaneo marque LISTO (Rubí/Zafiro, Esmeralda o Kanto). Cada módulo es independiente: puedes activar o desactivar la pantalla EV-IV (con signos + en rojo y - en azul por Naturaleza), la censura de Huevos, los repelentes reutilizables Sí/No, el Reloj Auto-RTC (Hoenn completo) y el ID Secreto (SID) en la Ficha de Entrenador (todas las ROMs).',
        },
        {
          num: '04',
          title: 'Descarga y juega en tu emulador',
          body: 'Descarga la ROM parcheada (.gba) o el parche (.ips) y ábrela en My Boy!, mGBA, Pizza Boy, RetroArch o VBA-M. Conserva siempre una copia de tu ROM base limpia sin modificación.',
        },
      ],
      controlsHeading: 'Controles y funciones dentro del juego',
      controls: [
        {
          keyLabel: 'Página 2 + Botón A',
          desc: 'En HABIL. POKÉMON (ES) o POKéMON SKILLS (EN) —con botón nativo [A] EV-IV junto a +PÁG. en Kanto o círculo rojo (A) EV-IV en Hoenn— pulsa A para ver EVs, IVs, Totales, signos + rojo (+10 %) / - azul (-10 %) por Naturaleza y Poder Oculto.',
        },
        {
          keyLabel: 'Huevo + A',
          desc: 'Pulsa A sobre cualquier Huevo en el resumen para ver cuántos pasos o ciclos exactos faltan para que eclosione.',
        },
        {
          keyLabel: 'Arriba / Abajo',
          desc: 'Dentro de la pantalla EV-IV (en Hoenn y Kanto), cambia al Pokémon o Huevo anterior/siguiente de tu equipo o PC sin salir del visor.',
        },
        {
          keyLabel: 'Botón A o B',
          desc: 'Cierra la pantalla EV-IV al instante y vuelve al resumen normal conservando todos los sprites, colores y bordes.',
        },
        {
          keyLabel: 'Ficha de Entrenador (SID)',
          desc: 'Módulo opcional para las 5 ediciones (Hoenn y Kanto): muestra ID SECRETO/ XXXXX (ES) o SECRET ID/ XXXXX (EN) justo debajo del Nº ID usando la tipografía y colores nativos de la Ficha.',
        },
        {
          keyLabel: 'Repelentes (opcional)',
          desc: 'Si activaste la casilla al parchar, cuando se acabe un Repelente, Superrepel o Maxirrepel saldrá un aviso [!] con ventana Sí/No para aplicar otro igual o el siguiente disponible en la mochila.',
        },
        {
          keyLabel: 'Reloj RTC (Hoenn)',
          desc: 'Opción independiente en Rubí, Zafiro y Esmeralda: al iniciar partida y abrir el reloj del cuarto en Villa Raíz, las manecillas y AM/PM ya muestran la hora exacta del emulador o consola lista para confirmar con A (si el RTC está desactivado o sin pila, cae con seguridad a las 10:00 AM).',
        },
      ],
      privacyNote:
        'Todo el proceso corre 100 % en tu navegador (PC o celular). Tu archivo .gba nunca se sube a ningún servidor. Puedes usar el botón Vista previa en la barra superior para ver cómo quedará cada juego antes de parchear.',
      closeBtn: 'Entendido',
    },
    previewModal: {
      title: 'Vista previa de la ROM parcheada',
      subtitle:
        'Mira cómo quedará la pantalla EV-IV dentro del emulador en español o inglés antes de subir tu ROM.',
      gameLabel: 'Edición',
      gameHoenn: 'Rubí / Zafiro',
      gameLeafGreen: 'Verde Hoja / Rojo Fuego',
      romLangLabel: 'Idioma de la ROM',
      langEs: 'Español',
      langEn: 'Inglés',
      hoennCaption:
        'Rubí y Zafiro (AXVS / AXVE / AXPS / AXPE): diseño nativo con botón circular rojo (A) EV-IV, panel menta/dorado con bordes originales, signos + rojo y - azul por Naturaleza, Poder Oculto, totales y NAT/FEL bajo el nombre.',
      leafGreenCaption:
        'Kanto — Verde Hoja y Rojo Fuego (BPGS / BPGE / BPRS / BPRE): barra superior nativa [A] EV-IV junto a +PÁG. (estilo Página 1 sin cápsula gris), panel amarillo a rayas, signos + rojo y - azul por Naturaleza (estilo Hoenn) y cajas crema nativas.',
      closeBtn: 'Cerrar',
    },
  },
  en: {
    bannerTitle: 'EV-IV Screen',
    langSelectLabel: 'Application language',
    previewButton: 'Preview',
    previewButtonShort: 'Preview',
    guideButton: 'Guide',
    gameSelectLabel: 'Game edition',
    leafGreenButton: {
      label: 'LeafGreen',
      subtitle: 'Pokémon LeafGreen · Spanish (BPGS) & English (BPGE)',
      cta: 'Open separate page',
    },
    accordionCollapsedHint: 'Tap to open',
    accordionOpenHint: 'Open',
    stepsBar: ['01. Upload ROM', '02. Patch', '03. Download'],
    footerNote:
      '100% local in your browser · Hoenn & Kanto Regions (GBA) · Always use a clean unmodified base ROM',
    scanningRom: (label) => `Analyzing ${label} ROM...`,
    dropzoneTitle: (code) => `Drop your clean unmodified base ${code} ROM here (.gba)`,
    dropzoneHint: (code) =>
      `Only accepts clean unmodified ${code} ROMs so each game and region stays strictly separate. Locates all 22 native symbols and 0xFF free space.`,
    selectRomBtn: (code) => `Select ${code} ROM (.gba)`,
    anotherRomBtn: 'Change ROM',
    nativeCheckTitle: (label) => `Native engine check · ${label}`,
    readyBadge: '22/22 READY',
    missingBadge: (count) => `Missing ${count}`,
    freeSpaceLabel: 'Free space (0xFF)',
    evIvScreenLabel: 'Include native EV-IV screen',
    evIvScreenDesc: 'Adds the EV-IV screen and Nature colors. Repel and RTC modules can be configured independently.',
    eggCensorLabel: "Censor Egg EV, IV & BS values with '?' (show Hatch Steps only)",
    reusableRepelLabel: 'Reusable Repels when worn off ([!] Yes / No prompt)',
    reusableRepelDesc:
      'Shows a compact Yes/No warning when any Repel runs out to reuse the same kind or the next available in your Bag.',
    reusableRepelMissing: 'Unavailable in this ROM (UpdateRepelCounter was not found).',
    autoRtcClockLabel: 'Auto-fill bedroom wall clock from RTC',
    autoRtcClockDesc:
      'Opens the starting wall clock pre-set to your emulator or console RTC hour & minutes (just press A to confirm; safely falls back to 10:00 AM if RTC is disabled).',
    autoRtcClockMissing: 'Unavailable in this ROM (CB2_StartWallClock/RTC was not found).',
    trainerCardSidLabel: 'Show Secret ID (SID) on Trainer Card',
    trainerCardSidDesc:
      'Displays SECRET ID/ XXXXX (EN) or ID SECRETO/ XXXXX (ES) right below the Trainer ID using the card’s native font and colors.',
    trainerCardSidMissing: 'Unavailable in this ROM (Trainer Card print routine was not found).',
    patchingBtn: (code) => `Assembling Thumb-1 (${code})...`,
    patchBtn: (code) => `Patch ${code} ROM with (A) EV-IV screen`,
    patchedTitle: (code) => `${code} ROM patched · Ready for My Boy! / mGBA`,
    hideAsm: 'Hide ASM',
    showAsm: 'View ASM',
    downloadGba: 'Download ROM (.gba)',
    downloadIps: 'Download .ips',
    previewTitle: 'Emulator preview',
    previewDesc: () => ({
      beforePage: 'On Page 2 (',
      betweenPageAndPrompt: '), ',
      afterPrompt: ' appears at the top-right. Press ',
      betweenAAndDpad: ' to open, ',
      betweenDpadAndExit: ' to switch Pokémon, and ',
      afterExit: ' to exit.',
      dpadLabel: 'Up/Down',
      orLabel: ' or ',
    }),
    dissectorTitle: 'Deep reverse-engineering dump (Thumb-1)',
    copied: 'Copied',
    copyAnalysis: 'Copy',
    patchedModules: {
      evIvOn: 'EV-IV screen and Natures: Included',
      evIvOff: 'EV-IV screen and Natures: Omitted',
      natures: 'Red/blue natures: Built-in',
      repelOn: 'Yes/No Repels: Enabled',
      repelOff: 'Yes/No Repels: Disabled',
      rtcOn: 'Auto-RTC Clock: Enabled',
      rtcOff: 'Auto-RTC Clock: Disabled',
      sidOn: 'Trainer Card SID: Enabled',
      sidOff: 'Trainer Card SID: Disabled',
      hooksCount: (count) => `${count} verified hooks`,
    },
    verifiedLabels: {
      handleInput: 'SummaryScreen_HandleInput (A Button)',
      enterSkills: 'SummaryScreen_EnterSkillsPage (A Prompt)',
      redrawSkills: 'SummaryScreen_RedrawSkillsPage',
      getCurrentMon: 'SummaryScreen_GetCurrentMon (Party/PC)',
      coloredText: 'SummaryScreen_PrintColoredText (4-arg)',
      menuFuncs: 'Menu_BlankWindowRect / Menu_PrintText',
      monData: 'GetMonData + gBaseStats + Natures',
      repelEngine: 'UpdateRepelCounter (Yes/No Repels)',
      wallClockRtc: 'CB2_StartWallClock (Auto-RTC Clock)',
      trainerCardSid: 'TrainerCard_PrintTextOnCardFront (Secret ID)',
    },
    previewTabs: {
      page2: 'Page 2',
      pokemon: 'Pokémon (A)',
      egg: 'Egg (A)',
      repel: 'Repel',
      clock: 'RTC Clock',
      card: 'Card SID',
    },
    errors: {
      invalidSize:
        'This file does not look like a valid GBA ROM (must be between 1 MB and 32 MB).',
      regionMismatch: (uploadedGame, uploadedLabel, expectedGame, expectedLabel) =>
        `This ROM is ${uploadedGame} ${uploadedLabel}, but you opened ${expectedGame} ${expectedLabel}. Switch to ${uploadedGame} and open ${uploadedLabel} to keep versions separate.`,
      wrongGame: (gameCode, expectedGame, expectedLabel) =>
        `The uploaded ROM (${gameCode}) is not ${expectedGame} ${expectedLabel}. Please upload a clean unmodified base ROM matching this section.`,
      readFailed: 'Could not read the binary file. Make sure it is a valid .gba ROM.',
      copyFailed: 'Could not copy to clipboard. Use the .txt button instead.',
      patchFailed: 'An error occurred while injecting the code into the ROM.',
    },
    editions: {
      RUBY: {
        id: 'RUBY',
        name: 'Pokémon Ruby',
        bannerSubtitle: 'Hoenn Region · Pokémon Ruby',
        toolbarBrand: 'Ruby EV-IV Patcher',
        accordionPrompt: 'Choose the language of your clean unmodified base Pokémon Ruby ROM to open its patcher',
        targets: ['AXVS', 'AXVE'],
      },
      SAPPHIRE: {
        id: 'SAPPHIRE',
        name: 'Pokémon Sapphire',
        bannerSubtitle: 'Hoenn Region · Pokémon Sapphire',
        toolbarBrand: 'Sapphire EV-IV Patcher',
        accordionPrompt:
          'Choose the language of your clean unmodified base Pokémon Sapphire ROM to open its separate patcher',
        targets: ['AXPS', 'AXPE'],
      },
    },
    regions: {
      AXVS: {
        code: 'AXVS',
        edition: 'RUBY',
        label: 'Spanish (AXVS)',
        gameTitle: 'Pokémon Edición Rubí',
        revisions: 'Spain · Rev 0 / Rev 1',
        statusLabel: 'Verified & ready',
        skillsPageName: 'HABIL. POKÉMON',
        infoPageName: 'INFO. POKÉMON',
        description:
          'Locked patcher for Spanish Pokémon Ruby (AXVS). Native Spanish labels, Egg Hatch Steps, and smooth Up/Down party scrolling.',
      },
      AXVE: {
        code: 'AXVE',
        edition: 'RUBY',
        label: 'English (AXVE)',
        gameTitle: 'Pokémon Ruby Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1 / Rev 2',
        statusLabel: 'Separate profile',
        skillsPageName: 'POKéMON SKILLS',
        infoPageName: 'POKéMON INFO',
        description:
          'Independent patcher for English Pokémon Ruby (AXVE Rev 0, 1, and 2). Isolated from the Spanish build so settings never mix.',
      },
      AXPS: {
        code: 'AXPS',
        edition: 'SAPPHIRE',
        label: 'Spanish (AXPS)',
        gameTitle: 'Pokémon Edición Zafiro',
        revisions: 'Spain · Rev 0 / Rev 1',
        statusLabel: 'Separate Sapphire',
        skillsPageName: 'HABIL. POKÉMON',
        infoPageName: 'INFO. POKÉMON',
        description:
          'Dedicated isolated patcher for Spanish Pokémon Sapphire (AXPS). Scans all 22 native symbols automatically without touching Ruby.',
      },
      AXPE: {
        code: 'AXPE',
        edition: 'SAPPHIRE',
        label: 'English (AXPE)',
        gameTitle: 'Pokémon Sapphire Version',
        revisions: 'USA / Europe · Rev 0 / Rev 1 / Rev 2',
        statusLabel: 'Separate Sapphire',
        skillsPageName: 'POKéMON SKILLS',
        infoPageName: 'POKéMON INFO',
        description:
          'Dedicated isolated patcher for English Pokémon Sapphire (AXPE Rev 0, 1, and 2). Includes native 4-arg verification and isolated injection.',
      },
    },
    guideModal: {
      title: 'Step-by-Step Guide',
      subtitle:
        'How to patch your clean unmodified base ROM by region (Hoenn & Kanto) and use the EV-IV screen, Trainer Card Secret ID (SID), Reusable Repels, and Auto-RTC Wall Clock in your emulator.',
      stepsHeading: 'How to patch',
      steps: [
        {
          num: '01',
          title: 'Choose your region (Hoenn or Kanto), edition & language',
          body: 'Under Hoenn you have Ruby (AXVS/AXVE), Sapphire (AXPS/AXPE), and Emerald (BPES/BPEE). Under Kanto you have LeafGreen (BPGS/BPGE) and FireRed (BPRS/BPRE). All 5 editions (10 ROMs) have active native patchers. Open your language accordion: Spanish or English.',
        },
        {
          num: '02',
          title: 'Upload your clean unmodified base .gba ROM',
          body: 'Drop or select a clean unmodified base ROM (16 MB). The app checks the internal Game Code and CRC32 automatically so versions never mix.',
        },
        {
          num: '03',
          title: 'Verify symbols, choose modules & patch',
          body: 'Confirm the scan shows READY (Ruby/Sapphire, Emerald, or Kanto). Every module is independent: toggle the native EV-IV screen (with red + / blue - Nature indicators), Egg censoring, Reusable Yes/No Repels, Auto-RTC Wall Clock (all Hoenn games), and Trainer Card Secret ID (SID across all ROMs).',
        },
        {
          num: '04',
          title: 'Download & play',
          body: 'Download the patched .gba ROM or .ips patch and open it in My Boy!, mGBA, Pizza Boy, RetroArch, or VBA-M. Always keep a backup of your clean unmodified base ROM.',
        },
      ],
      controlsHeading: 'In-game controls & features',
      controls: [
        {
          keyLabel: 'Page 2 + A Button',
          desc: 'On POKéMON SKILLS (EN) or HABIL. POKÉMON (ES) —with the native [A] EV-IV button next to +PAGE on Kanto or the red circle (A) EV-IV on Hoenn— press A for EVs, IVs, Totals, red + (+10%) / blue - (-10%) Nature signs, and Hidden Power.',
        },
        {
          keyLabel: 'Egg + A',
          desc: 'Press A on any Egg in the Summary Screen to view its exact remaining Hatch Steps or Egg Cycles.',
        },
        {
          keyLabel: 'D-Pad Up / Down',
          desc: 'Inside the EV-IV screen (across Hoenn and Kanto), switch directly to the previous or next Pokémon or Egg in your party or PC without leaving.',
        },
        {
          keyLabel: 'A or B Button',
          desc: 'Instantly closes the EV-IV screen and returns to the standard Summary Screen with every sprite, color, and border intact.',
        },
        {
          keyLabel: 'Trainer Card (SID)',
          desc: 'Optional module for all 5 editions (Hoenn & Kanto): displays SECRET ID/ XXXXX (EN) or ID SECRETO/ XXXXX (ES) right below Trainer ID using the card’s native font and colors.',
        },
        {
          keyLabel: 'Repels (optional)',
          desc: 'When enabled at patch time, any worn-off Repel, Super Repel, or Max Repel opens a compact [!] Yes/No prompt to immediately apply the same type or the next available in your Bag.',
        },
        {
          keyLabel: 'Auto-RTC Clock (Hoenn)',
          desc: 'Optional toggle for Ruby, Sapphire, and Emerald: when opening the starting bedroom wall clock in Littleroot Town, hands and AM/PM are pre-set to your emulator/console real time ready to confirm with A (safely falls back to 10:00 AM if RTC is disabled or the battery is dry).',
        },
      ],
      privacyNote:
        'Everything runs 100% locally in your browser (PC or mobile). Your .gba file is never uploaded to any server. Use the Preview button in the top bar anytime to see how each patched ROM looks beforehand.',
      closeBtn: 'Got it',
    },
    previewModal: {
      title: 'Patched ROM Preview',
      subtitle:
        'Inspect how the native EV-IV screen looks in an emulator in Spanish or English before uploading your ROM.',
      gameLabel: 'Edition',
      gameHoenn: 'Ruby / Sapphire',
      gameLeafGreen: 'LeafGreen / FireRed',
      romLangLabel: 'ROM language',
      langEs: 'Spanish',
      langEn: 'English',
      hoennCaption:
        'Ruby & Sapphire (AXVS / AXVE / AXPS / AXPE): native mint/gold overlay with the red circle (A) EV-IV prompt, original outer borders, red + / blue - Nature indicators, Hidden Power, totals, and NAT/HAP below the name.',
      leafGreenCaption:
        'Kanto — LeafGreen & FireRed (BPGS / BPGE / BPRS / BPRE): native Page-1-style [A] EV-IV next to +PAGE on the blue bar (no gray capsule), yellow-striped background, Hoenn-style red + / blue - Nature indicators, and cream value boxes.',
      closeBtn: 'Close',
    },
  },
};

export function detectInitialUiLang(): UiLang {
  if (typeof window === 'undefined') return 'es';
  try {
    const saved = window.localStorage.getItem('rubyev_ui_lang');
    if (saved === 'es' || saved === 'en') return saved;
  } catch {
    // Ignore storage errors
  }
  const browserLang = window.navigator.language?.toLowerCase() ?? '';
  return browserLang.startsWith('en') ? 'en' : 'es';
}
