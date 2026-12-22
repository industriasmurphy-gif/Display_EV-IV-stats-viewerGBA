import { DiscoveredSymbol, formatHex, RubyTargetId } from './gbaRomEngine';

export type IntegrationMode = 'summary-toggle' | 'summary-page';
export type VisualTheme = 'bw-dark' | 'ruby-crimson' | 'vanilla-ruby';

export interface GeneratorConfig {
  target: RubyTargetId;
  freeSpaceAddr: number;
  integrationMode: IntegrationMode;
  visualTheme: VisualTheme;
  enableNatureColors: boolean;
  enableHiddenPower: boolean;
  enableEggCensor: boolean;
  enableBaseStats: boolean;
  symbols: DiscoveredSymbol[];
}

export interface GeneratedFile {
  path: string;
  language: 'c' | 'asm' | 'make' | 'markdown';
  summary: string;
  content: string;
}

function getSym(symbols: DiscoveredSymbol[], id: string, fallback: number): number {
  return symbols.find((s) => s.id === id)?.address ?? fallback;
}

export function generateRubyPortFiles(config: GeneratorConfig): GeneratedFile[] {
  const { target, freeSpaceAddr, integrationMode, visualTheme, symbols } = config;
  const isES = target === 'AXVS';
  const romName = isES ? 'rubi_es.gba' : 'ruby_en.gba';

  const addrBaseStats = getSym(symbols, 'gBaseStats', isES ? 0x081fec34 : 0x081fec18);
  const addrNatureTable = getSym(symbols, 'gNatureStatTable', isES ? 0x08207f64 : 0x08207f48);
  const addrGetMonData = getSym(symbols, 'GetMonData', isES ? 0x0803ceb4 : 0x0803ce8c);
  const addrConvertInt = getSym(symbols, 'ConvertIntToDecimalStringN', isES ? 0x08008e7c : 0x08008e78);
  const addrPrintSkills = getSym(symbols, 'SummaryScreen_PrintSkillsPage', isES ? 0x080a16b0 : 0x080a15e8);
  const addrHandleInput = getSym(symbols, 'SummaryScreen_HandleInput', isES ? 0x0809f680 : 0x0809f5c0);
  const addrTextInit = getSym(symbols, 'Text_InitWindow8002EB0', 0x08002eb0);
  const addrPlayerParty = getSym(symbols, 'gPlayerParty', 0x03004360);
  const addrStringVar4 = getSym(symbols, 'gStringVar4', 0x02021fc0);
  const addrSummaryRam = getSym(symbols, 'sSummaryScreen', 0x02018000);

  // 1. include/ruby_symbols.h
  const headerContent = `/*
 * ruby_symbols.h — Mapa de símbolos para Pokémon Ruby (${target})
 * Adaptación del sistema Custom-EV-IV-Display-Screen (Acimut) para motor Gen 3.0 (pokeruby)
 * Espacio libre de inyección: ${formatHex(freeSpaceAddr)}
 */

#ifndef GUARD_RUBY_EVIV_SYMBOLS_H
#define GUARD_RUBY_EVIV_SYMBOLS_H

#include <stdint.h>
#include <stdbool.h>

typedef uint8_t  u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef int8_t   s8;
typedef int16_t  s16;
typedef int32_t  s32;

/* Target ROM & Opciones de compilación */
#define TARGET_${target}          1
#define LANG_SPANISH              ${isES ? 1 : 0}
#define HOOK_MODE_TOGGLE_SELECT   ${integrationMode === 'summary-toggle' ? 1 : 0}
#define HOOK_MODE_NEW_PAGE        ${integrationMode === 'summary-page' ? 1 : 0}
#define ENABLE_NATURE_COLORS      ${config.enableNatureColors ? 1 : 0}
#define ENABLE_HIDDEN_POWER       ${config.enableHiddenPower ? 1 : 0}
#define ENABLE_EGG_CENSOR         ${config.enableEggCensor ? 1 : 0}
#define ENABLE_BASE_STATS         ${config.enableBaseStats ? 1 : 0}

/* Códigos de control Gen 3 text.c (Ruby 3.0) */
#define CHAR_SPACE                0x00
#define CHAR_SLASH                0xBA
#define CHAR_QUESTION             0xAC
#define CHAR_0                    0xA1
#define EXT_CTRL_CODE_BEGIN       0xFC
#define EXT_CTRL_CODE_COLOR       0x01
#define EOS                       0xFF

/* Colores de paleta de texto en Resumen (Ruby) */
#define TEXT_COLOR_WHITE          0x01
#define TEXT_COLOR_DARK_GRAY      0x02
#define TEXT_COLOR_RED_BOOST      0x04  /* Estadística favorecida por Naturaleza */
#define TEXT_COLOR_BLUE_DROP      0x06  /* Estadística desfavorecida por Naturaleza */
#define TEXT_COLOR_GOLD_MAX       0x08  /* IV = 31 o EV = 252 */

/* Constantes MON_DATA (idénticas en AXVE y AXVS) */
enum {
    MON_DATA_PERSONALITY = 0,
    MON_DATA_SPECIES     = 11,
    MON_DATA_HP_EV       = 26,
    MON_DATA_ATK_EV      = 27,
    MON_DATA_DEF_EV      = 28,
    MON_DATA_SPEED_EV    = 29,
    MON_DATA_SPATK_EV    = 30,
    MON_DATA_SPDEF_EV    = 31,
    MON_DATA_HP_IV       = 39,
    MON_DATA_ATK_IV      = 40,
    MON_DATA_DEF_IV      = 41,
    MON_DATA_SPEED_IV    = 42,
    MON_DATA_SPATK_IV    = 43,
    MON_DATA_SPDEF_IV    = 44,
    MON_DATA_IS_EGG      = 45,
    MON_DATA_FRIENDSHIP  = 20,
    MON_DATA_LEVEL       = 56,
    MON_DATA_HP          = 57,
    MON_DATA_MAX_HP      = 58,
    MON_DATA_ATK         = 59,
    MON_DATA_DEF         = 60,
    MON_DATA_SPEED       = 61,
    MON_DATA_SPATK       = 62,
    MON_DATA_SPDEF       = 63,
};

/* Estructuras núcleo de Pokémon Ruby */
struct BaseStats {
    u8 baseHP;
    u8 baseAttack;
    u8 baseDefense;
    u8 baseSpeed;
    u8 baseSpAttack;
    u8 baseSpDefense;
    u8 type1;
    u8 type2;
    u8 padding[20];
};

struct Pokemon {
    u32 personality;
    u32 otId;
    u8  rawData[92];
};

/* Estructura de estado del Resumen en EWRAM (compartida con gSharedMem) */
struct RubySummaryState {
    u8  filler_00[0x10];
    struct Pokemon currentMon; /* Copia activa (funciona en Equipo, PC y Combate) */
    u8  filler_74[0x08];
    u8  currPageIndex;         /* 0=Info, 1=Skills, 2=Moves, 3=EV/IV (si NEW_PAGE) */
    u8  evIvOverlayMode;       /* 0=Stats normales, 1=IVs/EVs/BS (si TOGGLE_SELECT) */
};

/* Punteros a RAM / Tablas ROM resueltos para ${target} */
#define gBaseStats                ((const struct BaseStats *)${formatHex(addrBaseStats)})
#define gNatureStatTable          ((const s8 (*)[5])${formatHex(addrNatureTable)})
#define gPlayerParty              ((struct Pokemon *)${formatHex(addrPlayerParty)})
#define gStringVar4               ((u8 *)${formatHex(addrStringVar4)})
#define eSummaryScreen            ((struct RubySummaryState *)${formatHex(addrSummaryRam)})
#define gMain_newKeys             (*(volatile u16 *)(0x03001770 + 0x2E))

#define KEY_SELECT                (1 << 2)
#define KEY_RIGHT                 (1 << 4)
#define KEY_LEFT                  (1 << 5)
#define KEY_R                     (1 << 8)
#define KEY_L                     (1 << 9)

/* Punteros a rutinas Thumb-1 de la ROM ${target} (bit 0 = 1 para modo Thumb) */
typedef u32  (*FnGetMonData)(struct Pokemon *mon, s32 field, u8 *data);
typedef u8 * (*FnConvertInt)(u8 *dest, s32 value, u8 mode, u8 n);
typedef void (*FnPrintSkills)(void);
typedef void (*FnMenuPrintText)(const u8 *str, u8 left, u8 top);

#define GetMonData                 ((FnGetMonData)(${formatHex(addrGetMonData | 1)}))
#define ConvertIntToDecimalStringN ((FnConvertInt)(${formatHex(addrConvertInt | 1)}))
#define Vanilla_PrintSkillsPage    ((FnPrintSkills)(${formatHex(addrPrintSkills | 1)}))
#define Ruby_TextPrintAt           ((FnMenuPrintText)(${formatHex(addrTextInit | 1)}))

#endif /* GUARD_RUBY_EVIV_SYMBOLS_H */
`;

  // 2. src/eviv_ruby_summary.c
  const cSourceContent = `/*
 * eviv_ruby_summary.c
 * Port de Acimut/Custom-EV-IV-Display-Screen para Pokémon Ruby (${target})
 *
 * Diferencia arquitectónica clave vs FireRed (BPRE) / Emerald (BPEE):
 * - Acimut original usa AddWindow / FillWindowPixelBuffer / PutWindowTilemap (window.c, Gen 3.5).
 * - Pokémon Ruby usa text.c (Text_InitWindow / Menu_PrintText) y escritura directa a BG tilemaps.
 * - Este módulo conserva toda la lógica de extracción de IVs, EVs, Base Stats, Naturaleza y
 *   Poder Oculto directamente sobre eSummaryScreen->currentMon (válido en Equipo, PC y Combate).
 */

#include "../include/ruby_symbols.h"

/* Orden visual en Resumen: HP, ATK, DEF, SPA, SPD, SPE */
static const u8 sEvFields[6] = {
    MON_DATA_HP_EV, MON_DATA_ATK_EV, MON_DATA_DEF_EV,
    MON_DATA_SPATK_EV, MON_DATA_SPDEF_EV, MON_DATA_SPEED_EV
};

static const u8 sIvFields[6] = {
    MON_DATA_HP_IV, MON_DATA_ATK_IV, MON_DATA_DEF_IV,
    MON_DATA_SPATK_IV, MON_DATA_SPDEF_IV, MON_DATA_SPEED_IV
};

/* Mapeo de fila visual (1..5) al índice de columna en gNatureStatTable [Atk, Def, Spe, SpA, SpD] */
static const u8 sNatureColMap[6] = { 0xFF, 0, 1, 3, 4, 2 };

#if ENABLE_HIDDEN_POWER
/* Cálculo exacto de Poder Oculto Gen 3 (retorna tipo 0..15 y escribe potencia 30..70) */
static u8 CalcHiddenPowerGen3(const u8 ivs[6], u8 *outPower) {
    /* Orden de bits Gen 3: HP(0), ATK(1), DEF(2), SPE(3), SPA(4), SPD(5) */
    u32 typeBits =
        ((ivs[0] & 1) << 0) | ((ivs[1] & 1) << 1) | ((ivs[2] & 1) << 2) |
        ((ivs[5] & 1) << 3) | ((ivs[3] & 1) << 4) | ((ivs[4] & 1) << 5);

    u32 powerBits =
        (((ivs[0] >> 1) & 1) << 0) | (((ivs[1] >> 1) & 1) << 1) | (((ivs[2] >> 1) & 1) << 2) |
        (((ivs[5] >> 1) & 1) << 3) | (((ivs[3] >> 1) & 1) << 4) | (((ivs[4] >> 1) & 1) << 5);

    *outPower = (u8)((powerBits * 40) / 63 + 30);
    return (u8)((typeBits * 15) / 63);
}
#endif

static u8 GetNatureColorForRow(u32 personality, u8 visualRow) {
#if ENABLE_NATURE_COLORS
    if (visualRow == 0) return TEXT_COLOR_WHITE;
    u8 nature = (u8)(personality % 25);
    u8 col = sNatureColMap[visualRow];
    s8 mod = gNatureStatTable[nature][col];
    if (mod > 0) return TEXT_COLOR_RED_BOOST;
    if (mod < 0) return TEXT_COLOR_BLUE_DROP;
#endif
    return TEXT_COLOR_WHITE;
}

static u8 *AppendColorCtrl(u8 *dst, u8 colorId) {
    *dst++ = EXT_CTRL_CODE_BEGIN;
    *dst++ = EXT_CTRL_CODE_COLOR;
    *dst++ = colorId;
    return dst;
}

/*
 * Rutina principal inyectada en espacio libre (${formatHex(freeSpaceAddr)})
 * Invocada desde el hook de SummaryScreen_PrintSkillsPage.
 */
void Ruby_RenderAcimutEvIvScreen(void) {
    struct Pokemon *mon = &eSummaryScreen->currentMon;

#if HOOK_MODE_TOGGLE_SELECT
    /* Si el usuario no activó el modo EV/IV con SELECT/L, dibujar la página original */
    if (eSummaryScreen->evIvOverlayMode == 0) {
        Vanilla_PrintSkillsPage();
        return;
    }
#endif

    u8 isEgg = (u8)GetMonData(mon, MON_DATA_IS_EGG, (u8 *)0);
    u16 species = (u16)GetMonData(mon, MON_DATA_SPECIES, (u8 *)0);
    u32 personality = GetMonData(mon, MON_DATA_PERSONALITY, (u8 *)0);

#if ENABLE_EGG_CENSOR
    if (isEgg) {
        /* Censura estilo Acimut para Huevos: solo muestra ciclos restantes */
        u8 cycles = (u8)GetMonData(mon, MON_DATA_FRIENDSHIP, (u8 *)0);
        u8 *ptr = gStringVar4;
        ptr = AppendColorCtrl(ptr, TEXT_COLOR_WHITE);
        ptr = ConvertIntToDecimalStringN(ptr, cycles, 0, 3);
        *ptr = EOS;
        Ruby_TextPrintAt(gStringVar4, 18, 6);
        return;
    }
#endif

    u8 ivs[6];
    u8 evs[6];
    u8 base[6];
    u16 totalEvs = 0;

    const struct BaseStats *bs = &gBaseStats[species];
    base[0] = bs->baseHP;
    base[1] = bs->baseAttack;
    base[2] = bs->baseDefense;
    base[3] = bs->baseSpAttack;
    base[4] = bs->baseSpDefense;
    base[5] = bs->baseSpeed;

    for (u8 i = 0; i < 6; i++) {
        ivs[i] = (u8)GetMonData(mon, sIvFields[i], (u8 *)0);
        evs[i] = (u8)GetMonData(mon, sEvFields[i], (u8 *)0);
        totalEvs += evs[i];

        /* Formatear fila: [Color Naturaleza] BS | IV | EV */
        u8 *buf = gStringVar4;
        u8 rowColor = GetNatureColorForRow(personality, i);

#if ENABLE_BASE_STATS
        buf = AppendColorCtrl(buf, rowColor);
        buf = ConvertIntToDecimalStringN(buf, base[i], 2, 3);
        *buf++ = CHAR_SPACE;
#endif
        buf = AppendColorCtrl(buf, (ivs[i] == 31) ? TEXT_COLOR_GOLD_MAX : rowColor);
        buf = ConvertIntToDecimalStringN(buf, ivs[i], 2, 2);
        *buf++ = CHAR_SPACE;

        buf = AppendColorCtrl(buf, (evs[i] >= 252) ? TEXT_COLOR_GOLD_MAX : TEXT_COLOR_WHITE);
        buf = ConvertIntToDecimalStringN(buf, evs[i], 2, 3);
        *buf = EOS;

        /* Coordenadas de tile (X=15, Y=5 + i*2) alineadas a la grilla del Resumen de Ruby */
        Ruby_TextPrintAt(gStringVar4, 15, (u8)(5 + (i * 2)));
    }

    /* Total EVs (xxx / 510) */
    u8 *tot = gStringVar4;
    tot = AppendColorCtrl(tot, (totalEvs >= 510) ? TEXT_COLOR_GOLD_MAX : TEXT_COLOR_WHITE);
    tot = ConvertIntToDecimalStringN(tot, totalEvs, 2, 3);
    *tot++ = CHAR_SLASH;
    tot = ConvertIntToDecimalStringN(tot, 510, 0, 3);
    *tot = EOS;
    Ruby_TextPrintAt(gStringVar4, 19, 17);

#if ENABLE_HIDDEN_POWER
    u8 hpPower = 0;
    u8 hpType = CalcHiddenPowerGen3(ivs, &hpPower);
    u8 *hpBuf = gStringVar4;
    hpBuf = AppendColorCtrl(hpBuf, TEXT_COLOR_WHITE);
    hpBuf = ConvertIntToDecimalStringN(hpBuf, hpType, 0, 2);
    *hpBuf++ = CHAR_SPACE;
    hpBuf = ConvertIntToDecimalStringN(hpBuf, hpPower, 0, 2);
    *hpBuf = EOS;
    Ruby_TextPrintAt(gStringVar4, 2, 17);
#endif
}

/*
 * Manejador de entrada enganchado en SummaryScreen_HandleInput
 */
void Ruby_HandleEvIvToggleInput(void) {
#if HOOK_MODE_TOGGLE_SELECT
    /* En página Skills (index == 1), SELECT o L alterna entre Stats y EV/IV/BS */
    if (eSummaryScreen->currPageIndex == 1 && (gMain_newKeys & (KEY_SELECT | KEY_L))) {
        eSummaryScreen->evIvOverlayMode ^= 1;
        Ruby_RenderAcimutEvIvScreen();
    }
#else
    /* Modo página dedicada: permite navegar con D-Pad Izq/Der hasta índice 3 (EV/IV) */
    if (eSummaryScreen->currPageIndex == 2 && (gMain_newKeys & KEY_RIGHT)) {
        eSummaryScreen->currPageIndex = 3;
        Ruby_RenderAcimutEvIvScreen();
    } else if (eSummaryScreen->currPageIndex == 3 && (gMain_newKeys & KEY_LEFT)) {
        eSummaryScreen->currPageIndex = 2;
    }
#endif
}
`;

  // 3. asm/hooks_summary.s
  const asmContent = `; ============================================================================
; hooks_summary.s — Script ARMIPS para Pokémon Ruby (${target})
; Tema visual seleccionado: ${visualTheme}
; Modo de integración: ${integrationMode === 'summary-toggle' ? 'Toggle SELECT/L en página Skills' : 'Nueva página #4 en Resumen'}
; ============================================================================

.gba
.thumb
.open "rom/${romName}", "build/${target.toLowerCase()}_eviv_patched.gba", 0x08000000

; ----------------------------------------------------------------------------
; 1. Hook en SummaryScreen_PrintSkillsPage (${formatHex(addrPrintSkills)})
;    Reemplaza los primeros 8 bytes con trampolín Thumb-1 (LDR r3, [pc,#0]; BX r3)
; ----------------------------------------------------------------------------
.org ${formatHex(addrPrintSkills)}
.area 0x08
    ldr r3, =Ruby_RenderAcimutEvIvScreen | 1
    bx  r3
    .pool
.endarea

; ----------------------------------------------------------------------------
; 2. Hook en SummaryScreen_HandleInput (${formatHex(addrHandleInput)})
;    Intercepta SELECT/L o navegación D-Pad Izq/Der en el bucle del Resumen
; ----------------------------------------------------------------------------
.org ${formatHex(addrHandleInput)}
.area 0x08
    ldr r3, =Hook_SummaryInputTrampoline | 1
    bx  r3
    .pool
.endarea

; ----------------------------------------------------------------------------
; 3. Inyección de código compilado en espacio libre (${formatHex(freeSpaceAddr)})
; ----------------------------------------------------------------------------
.org ${formatHex(freeSpaceAddr)}
.align 4

Hook_SummaryInputTrampoline:
    push {r0-r3, lr}
    bl   Ruby_HandleEvIvToggleInput
    pop  {r0-r3}
    pop  {r0}
    ; Ejecutar instrucciones originales desplazadas de SummaryScreen_HandleInput
    ; y retornar a ${formatHex(addrHandleInput + 8)}
    ldr  r3, =(${formatHex((addrHandleInput + 8) | 1)})
    bx   r3
    .pool

.align 4
; Importar el binario objeto compilado con devkitARM (arm-none-eabi-gcc)
.importobj "build/eviv_ruby_summary.o"

.close
`;

  // 4. Makefile
  const makefileContent = `# Makefile — Compilación e inyección para Pokémon Ruby (${target})
# Requisitos: devkitARM (arm-none-eabi-gcc) + armips en PATH

TARGET_ROM  := ${target}
FREE_SPACE  := ${formatHex(freeSpaceAddr)}
CC          := arm-none-eabi-gcc
AS          := arm-none-eabi-as
OBJCOPY     := arm-none-eabi-objcopy
ARMIPS      := armips

CFLAGS      := -mthumb -mthumb-interwork -mcpu=arm7tdmi -O2 -Wall -Wextra \\
               -fno-builtin -fno-common -fomit-frame-pointer \\
               -DTARGET_${target}=1

.PHONY: all clean dirs

all: dirs build/eviv_ruby_summary.o patch

dirs:
	@mkdir -p build

build/eviv_ruby_summary.o: src/eviv_ruby_summary.c include/ruby_symbols.h
	$(CC) $(CFLAGS) -c src/eviv_ruby_summary.c -o $@

patch: asm/hooks_summary.s build/eviv_ruby_summary.o
	$(ARMIPS) asm/hooks_summary.s
	@echo "ROM parcheada generada en build/${target.toLowerCase()}_eviv_patched.gba"

clean:
	rm -rf build
`;

  // 5. README_PORT_RUBY.md
  const readmeContent = `# Guía de Porting: Acimut EV/IV Display Screen -> Pokémon Ruby (${target})

## 1. ¿Por qué el repositorio original de Acimut no funciona directo en Ruby?
El repositorio \`Acimut/Custom-EV-IV-Display-Screen\` fue diseñado para **FireRed (BPRE/BPRS)** y **Emerald (BPEE/BPES)**. Aunque todos son juegos Gen 3, hay tres diferencias estructurales clave frente a **Pokémon Ruby (AXVE / AXVS)**:

1. **Motor de texto y ventanas (\`text.c\` vs \`window.c\`)**: FireRed y Emerald usan el nuevo sistema de ventanas (\`AddWindow\`, \`FillWindowPixelBuffer\`, \`PutWindowTilemap\`). Ruby usa el motor Gen 3.0 (\`Text_InitWindow\`, \`Menu_PrintText\`) con tilemaps directos en BG1/BG2.
2. **Estructura del Resumen en EWRAM**: En Ruby, los datos del Pokémon activo en el Resumen se cargan en \`gSharedMem\` (\`eSummaryScreen\`), no mediante \`AllocZeroed\` del heap dinámico de Emerald/FireRed.
3. **Offsets desplazados entre \`AXVE\` (Inglés) y \`AXVS\` (Español)**: Las tablas de textos en español desplazan tanto tablas ROM (\`gBaseStats\`, \`gNatureStatTable\`) como rutinas en \`0x0809xxxx\`–\`0x080Axxxx\`.

## 2. Símbolos configurados para ${target}
- **Espacio libre de inyección**: \`${formatHex(freeSpaceAddr)}\`
- **\`gBaseStats\`**: \`${formatHex(addrBaseStats)}\`
- **\`gNatureStatTable\`**: \`${formatHex(addrNatureTable)}\`
- **\`GetMonData\`**: \`${formatHex(addrGetMonData)}\`
- **\`SummaryScreen_PrintSkillsPage\`**: \`${formatHex(addrPrintSkills)}\`
- **\`SummaryScreen_HandleInput\`**: \`${formatHex(addrHandleInput)}\`

## 3. Pasos de compilación y prueba en mGBA
1. Coloca tu ROM limpia en \`rom/${romName}\`.
2. Verifica los offsets exactos cargando tu \`.gba\` en **RubyEV Workbench** (pestaña *Análisis ROM*) o confirmando el prólogo Thumb-1 con el depurador de **mGBA** (\`Tools -> Debugger\`).
3. Ejecuta \`make\` con **devkitARM** y **armips** instalados (MSYS2 / WSL / Linux).
4. Abre \`build/${target.toLowerCase()}_eviv_patched.gba\` en mGBA, entra al Menú de Resumen y ${
    integrationMode === 'summary-toggle'
      ? 'pulsa SELECT o L en la página de Habilidades para alternar entre Stats y EV/IV/BS.'
      : 'navega con D-Pad Derecha más allá de Movimientos para abrir la página EV/IV/BS.'
  }
`;

  return [
    {
      path: 'include/ruby_symbols.h',
      language: 'c',
      summary: `Definiciones de símbolos ROM/RAM y constantes MON_DATA para ${target}`,
      content: headerContent,
    },
    {
      path: 'src/eviv_ruby_summary.c',
      language: 'c',
      summary: 'Implementación C del renderizador EV/IV/BS, Naturaleza y Poder Oculto para Ruby',
      content: cSourceContent,
    },
    {
      path: 'asm/hooks_summary.s',
      language: 'asm',
      summary: `Script ARMIPS con trampolines Thumb-1 e inyección en ${formatHex(freeSpaceAddr)}`,
      content: asmContent,
    },
    {
      path: 'Makefile',
      language: 'make',
      summary: 'Pipeline devkitARM (arm-none-eabi-gcc) + armips listo para compilar',
      content: makefileContent,
    },
    {
      path: 'README_PORT_RUBY.md',
      language: 'markdown',
      summary: 'Documentación técnica de diferencias BPRE/BPEE vs Ruby y pasos en mGBA',
      content: readmeContent,
    },
  ];
}
