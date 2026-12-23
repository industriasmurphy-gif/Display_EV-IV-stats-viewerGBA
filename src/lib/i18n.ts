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
  eggCensorLabel: string;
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
  verifiedLabels: {
    handleInput: string;
    enterSkills: string;
    redrawSkills: string;
    getCurrentMon: string;
    coloredText: string;
    menuFuncs: string;
    monData: string;
  };
  previewTabs: {
    page2: string;
    pokemon: string;
    egg: string;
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
}

export const UI_COPY: Record<UiLang, UiCopy> = {
  es: {
    bannerTitle: 'Pantalla de EV-IV',
    langSelectLabel: 'Idioma de la aplicación',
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
      '100 % local en tu navegador · Solo recursos originales de Rubí y Zafiro · Sin paletas ni texturas extra',
    scanningRom: (label) => `Analizando ROM ${label}...`,
    dropzoneTitle: (code) => `Coloca aquí tu ROM limpia ${code} (.gba)`,
    dropzoneHint: (code) =>
      `Solo acepta archivos ${code} para mantener cada juego y región totalmente separados. Detecta los 22 símbolos nativos y el espacio libre 0xFF.`,
    selectRomBtn: (code) => `Seleccionar ROM ${code} (.gba)`,
    anotherRomBtn: 'Cambiar ROM',
    nativeCheckTitle: (label) => `Verificación nativa · ${label}`,
    readyBadge: '22/22 LISTO',
    missingBadge: (count) => `Faltan ${count}`,
    freeSpaceLabel: 'Espacio libre (0xFF)',
    eggCensorLabel: "Censurar EV, IV y BS en Huevos con '?' (mostrar solo pasos de eclosión)",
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
    verifiedLabels: {
      handleInput: 'SummaryScreen_HandleInput (Botón A)',
      enterSkills: 'SummaryScreen_EnterSkillsPage (Aviso A)',
      redrawSkills: 'SummaryScreen_RedrawSkillsPage',
      getCurrentMon: 'SummaryScreen_GetCurrentMon (Equipo/PC)',
      coloredText: 'SummaryScreen_PrintColoredText (4-arg)',
      menuFuncs: 'Menu_BlankWindowRect / Menu_PrintText',
      monData: 'GetMonData + gBaseStats + Naturalezas',
    },
    previewTabs: {
      page2: 'Página 2',
      pokemon: 'Pokémon (A)',
      egg: 'Huevo (A)',
    },
    errors: {
      invalidSize:
        'El archivo no parece una ROM de GBA válida (debe pesar entre 1 MB y 32 MB).',
      regionMismatch: (uploadedGame, uploadedLabel, expectedGame, expectedLabel) =>
        `Esta ROM es ${uploadedGame} ${uploadedLabel}, pero abriste ${expectedGame} ${expectedLabel}. Cambia a ${uploadedGame} y abre ${uploadedLabel} para mantener todo separado.`,
      wrongGame: (gameCode, expectedGame, expectedLabel) =>
        `La ROM cargada (${gameCode}) no es ${expectedGame} ${expectedLabel}. Sube una ROM limpia correspondiente a esta sección.`,
      readFailed: 'No se pudo leer el archivo binario. Verifica que sea una ROM .gba válida.',
      copyFailed: 'No se pudo copiar al portapapeles. Usa el botón .txt.',
      patchFailed: 'Ocurrió un error al inyectar el código en la ROM.',
    },
    editions: {
      RUBY: {
        id: 'RUBY',
        name: 'Pokémon Rubí',
        bannerSubtitle: 'Pokémon GBA · Rubí',
        toolbarBrand: 'Ruby EV-IV Patcher',
        accordionPrompt: 'Elige la región de tu ROM limpia de Pokémon Rubí para abrir su parcheador',
        targets: ['AXVS', 'AXVE'],
      },
      SAPPHIRE: {
        id: 'SAPPHIRE',
        name: 'Pokémon Zafiro',
        bannerSubtitle: 'Pokémon GBA · Zafiro',
        toolbarBrand: 'Sapphire EV-IV Patcher',
        accordionPrompt:
          'Elige la región de tu ROM limpia de Pokémon Zafiro para abrir su parcheador aparte',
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
        'Cómo parchear tu ROM de Pokémon Rubí o Zafiro y usar la pantalla EV-IV en tu emulador.',
      stepsHeading: 'Pasos para parchear',
      steps: [
        {
          num: '01',
          title: 'Elige tu edición (Rubí o Zafiro) y región',
          body: 'Selecciona primero Pokémon Rubí o Pokémon Zafiro y abre el acordeón de tu idioma: Español (AXVS/AXPS) o Inglés (AXVE/AXPE).',
        },
        {
          num: '02',
          title: 'Sube tu ROM limpia (.gba)',
          body: 'Arrastra o selecciona una ROM original sin modificar. La app comprueba automáticamente que coincida con el juego y la región abiertos.',
        },
        {
          num: '03',
          title: 'Verifica los símbolos y parchea',
          body: 'Confirma que marque 22/22 LISTO, elige si quieres ocultar EV/IV/BS en Huevos con "?" (dejando visibles los pasos de eclosión) y pulsa Parchear ROM.',
        },
        {
          num: '04',
          title: 'Descarga y juega en tu emulador',
          body: 'Descarga la ROM parcheada (.gba) o el parche (.ips) y ábrela en My Boy!, mGBA, RetroArch o VBA-M. Guarda siempre una copia de tu ROM limpia.',
        },
      ],
      controlsHeading: 'Controles dentro del juego',
      controls: [
        {
          keyLabel: 'Página 2 + Botón A',
          desc: 'En HABIL. POKÉMON (ES) o POKéMON SKILLS (EN), pulsa A para abrir Base Stats, EVs, IVs, Naturaleza, Felicidad y Poder Oculto.',
        },
        {
          keyLabel: 'Huevo (Página 1) + A',
          desc: 'Pulsa A sobre cualquier Huevo en el resumen para ver cuántos pasos exactos faltan para que eclosione.',
        },
        {
          keyLabel: 'Arriba / Abajo',
          desc: 'Dentro de la pantalla EV-IV, cambia al Pokémon o Huevo anterior/siguiente de tu equipo sin salir.',
        },
        {
          keyLabel: 'Botón A o B',
          desc: 'Cierra la pantalla EV-IV suavemente y vuelve al resumen normal.',
        },
      ],
      privacyNote:
        'Todo el proceso corre 100 % en tu navegador (PC o celular). Tu archivo .gba nunca se sube a ningún servidor.',
      closeBtn: 'Entendido',
    },
  },
  en: {
    bannerTitle: 'EV-IV Screen',
    langSelectLabel: 'Application language',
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
      '100% local in your browser · Uses only original Ruby & Sapphire assets · Zero custom palettes or tilesets',
    scanningRom: (label) => `Analyzing ${label} ROM...`,
    dropzoneTitle: (code) => `Drop your clean ${code} ROM here (.gba)`,
    dropzoneHint: (code) =>
      `Only accepts ${code} ROMs so each game and region stays strictly separate. Locates all 22 native symbols and 0xFF free space.`,
    selectRomBtn: (code) => `Select ${code} ROM (.gba)`,
    anotherRomBtn: 'Change ROM',
    nativeCheckTitle: (label) => `Native engine check · ${label}`,
    readyBadge: '22/22 READY',
    missingBadge: (count) => `Missing ${count}`,
    freeSpaceLabel: 'Free space (0xFF)',
    eggCensorLabel: "Censor Egg EV, IV & BS values with '?' (show Hatch Steps only)",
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
    verifiedLabels: {
      handleInput: 'SummaryScreen_HandleInput (A Button)',
      enterSkills: 'SummaryScreen_EnterSkillsPage (A Prompt)',
      redrawSkills: 'SummaryScreen_RedrawSkillsPage',
      getCurrentMon: 'SummaryScreen_GetCurrentMon (Party/PC)',
      coloredText: 'SummaryScreen_PrintColoredText (4-arg)',
      menuFuncs: 'Menu_BlankWindowRect / Menu_PrintText',
      monData: 'GetMonData + gBaseStats + Natures',
    },
    previewTabs: {
      page2: 'Page 2',
      pokemon: 'Pokémon (A)',
      egg: 'Egg (A)',
    },
    errors: {
      invalidSize:
        'This file does not look like a valid GBA ROM (must be between 1 MB and 32 MB).',
      regionMismatch: (uploadedGame, uploadedLabel, expectedGame, expectedLabel) =>
        `This ROM is ${uploadedGame} ${uploadedLabel}, but you opened ${expectedGame} ${expectedLabel}. Switch to ${uploadedGame} and open ${uploadedLabel} to keep versions separate.`,
      wrongGame: (gameCode, expectedGame, expectedLabel) =>
        `The uploaded ROM (${gameCode}) is not ${expectedGame} ${expectedLabel}. Please upload a clean ROM matching this section.`,
      readFailed: 'Could not read the binary file. Make sure it is a valid .gba ROM.',
      copyFailed: 'Could not copy to clipboard. Use the .txt button instead.',
      patchFailed: 'An error occurred while injecting the code into the ROM.',
    },
    editions: {
      RUBY: {
        id: 'RUBY',
        name: 'Pokémon Ruby',
        bannerSubtitle: 'Pokémon GBA · Ruby',
        toolbarBrand: 'Ruby EV-IV Patcher',
        accordionPrompt: 'Choose your clean Pokémon Ruby region to open its patcher',
        targets: ['AXVS', 'AXVE'],
      },
      SAPPHIRE: {
        id: 'SAPPHIRE',
        name: 'Pokémon Sapphire',
        bannerSubtitle: 'Pokémon GBA · Sapphire',
        toolbarBrand: 'Sapphire EV-IV Patcher',
        accordionPrompt:
          'Choose your clean Pokémon Sapphire region to open its separate patcher',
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
        'How to patch your Pokémon Ruby or Sapphire ROM and use the native EV-IV screen.',
      stepsHeading: 'How to patch',
      steps: [
        {
          num: '01',
          title: 'Choose your edition (Ruby or Sapphire) & region',
          body: 'Select Pokémon Ruby or Pokémon Sapphire first, then expand your language accordion: Spanish (AXVS/AXPS) or English (AXVE/AXPE).',
        },
        {
          num: '02',
          title: 'Upload your clean .gba ROM',
          body: 'Drop or select an unmodified ROM. The app verifies that it matches the open game edition and region automatically.',
        },
        {
          num: '03',
          title: 'Verify symbols & patch',
          body: 'Check that the scan shows 22/22 READY, choose whether to censor Egg stats with "?" (still showing Hatch Steps), and tap Patch ROM.',
        },
        {
          num: '04',
          title: 'Download & play',
          body: 'Download the patched .gba ROM (or .ips patch) and open it in My Boy!, mGBA, RetroArch, or VBA-M. Always keep a backup of your clean ROM.',
        },
      ],
      controlsHeading: 'In-game controls',
      controls: [
        {
          keyLabel: 'Page 2 + A Button',
          desc: 'On POKéMON SKILLS (EN) or HABIL. POKÉMON (ES), press A to view Base Stats, EVs, IVs, Nature, Happiness, and Hidden Power.',
        },
        {
          keyLabel: 'Egg (Page 1) + A',
          desc: 'Press A on any Egg in the Summary Screen to view its exact remaining Hatch Steps.',
        },
        {
          keyLabel: 'D-Pad Up / Down',
          desc: 'Inside the EV-IV screen, switch directly to the previous or next Pokémon or Egg in your party without leaving.',
        },
        {
          keyLabel: 'A or B Button',
          desc: 'Smoothly closes the EV-IV screen and returns to the standard Summary Screen.',
        },
      ],
      privacyNote:
        'Everything runs 100% locally in your browser (PC or mobile). Your .gba file is never uploaded to any server.',
      closeBtn: 'Got it',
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
