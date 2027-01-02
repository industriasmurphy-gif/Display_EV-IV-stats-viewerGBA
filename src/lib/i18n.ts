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
      'v2.4 Estable · 100 % local en tu navegador · Regiones Hoenn y Kanto (GBA) · Usa siempre una ROM base limpia sin modificación',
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
    trainerCardSidLabel: 'Mostrar ID Secreto en la Ficha de Entrenador (Beta)',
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
      title: 'Guía paso a paso · v2.4',
      subtitle:
        'Cómo parchear tu ROM base limpia (Hoenn y Kanto) para emulador, cartucho original o cartucho pirata sin pila (Batteryless NOR), además del estado Estable y Beta de cada módulo.',
      stepsHeading: 'Pasos para parchear',
      steps: [
        {
          num: '01',
          title: 'Elige tu región (Hoenn o Kanto), edición e idioma',
          body: 'En Hoenn encontrarás Rubí (AXVS/AXVE), Zafiro (AXPS/AXPE) y Esmeralda (BPES/BPEE). En Kanto encontrarás Verde Hoja (BPGS/BPGE) y Rojo Fuego (BPRS/BPRE). Las 10 ROMs están en estado Estable (v2.4).',
        },
        {
          num: '02',
          title: 'Sube tu ROM base limpia sin modificación (.gba)',
          body: 'Arrastra o selecciona una ROM base limpia de 16 MB. La herramienta comprueba automáticamente el código de juego y el CRC32 para evitar mezclar versiones.',
        },
        {
          num: '03',
          title: 'Elige tus módulos (Estable vs Beta) y parchea',
          body: 'Estables (verificados en hardware real/emulador): Pantalla EV-IV + Naturalezas rojo/azul, Censura de Huevos, Repelentes reutilizables Sí/No, Reloj Auto-RTC (Hoenn) y parcheo Batteryless NOR para cartuchos piratas. En Beta: ID Secreto (SID) en Ficha de Entrenador.',
        },
        {
          num: '04',
          title: 'Descarga para Emulador / Original o Cartucho Pirata sin pila',
          body: 'Usa el botón verde (.gba / .ips) para emuladores o cartuchos originales. Para cartuchos pirata sin pila (227E SWP, M29EW, Macronix, Intel 28F), usa el botón ámbar "Opción 2" y copia el .gba a /murphysync/ROM/ en tu R4 para grabarlo con murphy-gba-flasher.nds v2.4.',
        },
      ],
      controlsHeading: 'Controles, funciones y ecosistema',
      controls: [
        {
          keyLabel: 'Página 2 + Botón A',
          desc: 'En HABIL. POKÉMON (ES) o POKéMON SKILLS (EN) pulsa A para ver EVs, IVs, Totales, signos + rojo (+10 %) / - azul (-10 %) por Naturaleza y Poder Oculto. (Estable v2.4)',
        },
        {
          keyLabel: 'Huevo + A',
          desc: 'Pulsa A sobre cualquier Huevo en el resumen para ver cuántos pasos o ciclos exactos faltan para que eclosione. (Estable v2.4)',
        },
        {
          keyLabel: 'Arriba / Abajo · A / B',
          desc: 'Dentro de la pantalla EV-IV cambia al Pokémon o Huevo anterior/siguiente (Hoenn y Kanto) y pulsa A o B para volver al resumen normal en 1 frame. (Estable v2.4)',
        },
        {
          keyLabel: 'Repelentes y Reloj RTC',
          desc: 'Repelentes reutilizables Sí/No en las 10 ROMs y Reloj del cuarto Auto-RTC en Hoenn (con caída segura a 10:00 AM si no hay pila). (Estable v2.4)',
        },
        {
          keyLabel: 'Cartucho Pirata (NOR)',
          desc: 'Opción 2: guardado Batteryless 128 KB en NOR (0x08FC0000 + respaldo atómico 0x08FA0000), No-RTC y soporte Spansion 227E SWP / M29EW / Macronix / Intel 28F. (Estable v2.4)',
        },
        {
          keyLabel: 'Ficha SID · BIOS · App PC',
          desc: 'En fase Beta: ID Secreto (SID) en Ficha de Entrenador, gba-bios-dumper.gba v2.0 (extracción de BIOS GBA 16 KB en DS Lite), Murphy GBA Studio v1.1.0 (PC) y soporte Slot-1 en DSi/DSi XL.',
        },
      ],
      privacyNote:
        'Todo el proceso corre 100 % en tu navegador (PC o celular). Tu archivo .gba nunca se sube a ningún servidor. Conserva siempre una copia de tu ROM base limpia.',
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
      'v2.4 Stable · 100% local in your browser · Hoenn & Kanto Regions (GBA) · Always use a clean unmodified base ROM',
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
    trainerCardSidLabel: 'Show Secret ID (SID) on Trainer Card (Beta)',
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
      title: 'Step-by-Step Guide · v2.4',
      subtitle:
        'How to patch your clean unmodified base ROM (Hoenn & Kanto) for emulators, original carts, or batteryless repro carts (NOR Flash), plus Stable vs Beta module status.',
      stepsHeading: 'How to patch',
      steps: [
        {
          num: '01',
          title: 'Choose your region (Hoenn or Kanto), edition & language',
          body: 'Under Hoenn you have Ruby (AXVS/AXVE), Sapphire (AXPS/AXPE), and Emerald (BPES/BPEE). Under Kanto you have LeafGreen (BPGS/BPGE) and FireRed (BPRS/BPRE). All 10 ROMs are Stable (v2.4).',
        },
        {
          num: '02',
          title: 'Upload your clean unmodified base .gba ROM',
          body: 'Drop or select a clean unmodified 16 MB base ROM. The app checks the internal Game Code and CRC32 automatically so versions never mix.',
        },
        {
          num: '03',
          title: 'Select modules (Stable vs Beta) & patch',
          body: 'Stable (verified on real hardware/emulator): EV-IV screen + Nature colors, Egg censoring, Reusable Yes/No Repels, Auto-RTC Wall Clock (Hoenn), and Batteryless NOR repro patching. Beta: Trainer Card Secret ID (SID).',
        },
        {
          num: '04',
          title: 'Download for Emulator / Original or Batteryless Repro Cart',
          body: 'Use the green button (.gba / .ips) for emulators or original carts. For batteryless bootleg carts (227E SWP, M29EW, Macronix, Intel 28F), use the amber "Option 2" button and copy the .gba into /murphysync/ROM/ on your R4 to flash with murphy-gba-flasher.nds v2.4.',
        },
      ],
      controlsHeading: 'Controls, features & ecosystem',
      controls: [
        {
          keyLabel: 'Page 2 + A Button',
          desc: 'On POKéMON SKILLS (EN) or HABIL. POKÉMON (ES) press A for EVs, IVs, Totals, red + (+10%) / blue - (-10%) Nature signs, and Hidden Power. (Stable v2.4)',
        },
        {
          keyLabel: 'Egg + A',
          desc: 'Press A on any Egg in the Summary Screen to view its exact remaining Hatch Steps or Egg Cycles. (Stable v2.4)',
        },
        {
          keyLabel: 'Up / Down · A / B',
          desc: 'Switch directly to the previous or next Pokémon/Egg inside EV-IV (Hoenn & Kanto) and press A or B to return to the Summary Screen in 1 frame. (Stable v2.4)',
        },
        {
          keyLabel: 'Repels & Auto-RTC Clock',
          desc: 'Reusable Yes/No Repels across all 10 ROMs and Auto-RTC Wall Clock on Hoenn (safely falls back to 10:00 AM if RTC is dry/disabled). (Stable v2.4)',
        },
        {
          keyLabel: 'Batteryless Repro (NOR)',
          desc: 'Option 2: 128 KB NOR Flash save (0x08FC0000 + atomic backup 0x08FA0000), No-RTC patch, and Spansion 227E SWP / M29EW / Macronix / Intel 28F support. (Stable v2.4)',
        },
        {
          keyLabel: 'Card SID · BIOS · PC App',
          desc: 'In Beta: Trainer Card Secret ID (SID), gba-bios-dumper.gba v2.0 (16 KB GBA BIOS dumper on DS Lite), Murphy GBA Studio v1.1.0 (desktop), and DSi/DSi XL Slot-1 support.',
        },
      ],
      privacyNote:
        'Everything runs 100% locally in your browser (PC or mobile). Your .gba file is never uploaded to any server. Always keep a backup of your clean unmodified base ROM.',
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
