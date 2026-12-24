# 🛠️ Registro Técnico e Ingeniería Inversa / Technical Reverse-Engineering Handbook (`rom-research/`)

> 🌐 **Idioma / Language:** [**🇪🇸 Español**](#español) · [**🇬🇧 English**](#english)

---

<a id="español"></a>

## 🇪🇸 Español

> **Nota para colaboradores:** Esta carpeta **no se empaqueta en el `dist/` de producción**. Sirve como bitácora técnica y guía reproducible para auditar los motores actuales o calibrar futuras ediciones (**Pokémon Rojo Fuego** `BPRS`/`BPRE` y **Pokémon Esmeralda** `BPES`/`BPEE`) sin provocar regresiones en las 6 ROMs ya verificadas.

### 📂 Contenido de esta carpeta

| Archivo | Propósito |
| :--- | :--- |
| [`README.md`](./README.md) | Manual maestro bilingüe: mapa de motores, metodología de disección, hallazgos reales y protocolo de expansión para Rojo Fuego y Esmeralda. |
| [`01-rom-signatures.md`](./01-rom-signatures.md) | Catálogo bilingüe de **firmas binarias** (EV-IV, Repelentes reutilizables y Reloj RTC) y tablas completas de direcciones verificadas en las **6 ROMs** (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPGS`, `BPGE`). |
| [`02-thumb1-patching-guide.md`](./02-thumb1-patching-guide.md) | Guía bilingüe de inyección **ARM7TDMI Thumb-1**: trampolines con alineamiento, `callRom`, ventanas BG0 **Paleta 14** in-place de Verde Hoja, motor de Repelentes, hook de 22 bytes del Reloj RTC y formato `.ips`. |
| [`tools/rom-dissector-cli.mjs`](./tools/rom-dissector-cli.mjs) | Herramienta CLI para diseccionar ROMs base limpias `.gba` desde terminal. |
| [`tools/verify-ruby-patch-build.mjs`](./tools/verify-ruby-patch-build.mjs) | Verificador binario + grafo CFG de las **32 variantes** de Rubí/Zafiro (`AXVS/AXVE/AXPS/AXPE × Huevos × Repelentes × Reloj RTC`) + prueba unitaria de `scanWallClockSymbols`. |
| [`tools/verify-patch-build.mjs`](./tools/verify-patch-build.mjs) | Verificador binario + grafo CFG + `.ips` de las **8 variantes** de Verde Hoja (`BPGS/BPGE × Huevos × Repelentes`). |

---

### 🧭 Arquitectura de motores en `src/`

Todos los motores permanecen estrictamente desacoplados para evitar regresiones cruzadas entre Hoenn y Kanto:

```text
src/
├── lib/
│   ├── thumbDisassembler.ts    # Desensamblador ARM7TDMI Thumb-1 compartido (solo lectura)
│   ├── pokemonGen3Math.ts      # Fórmulas Gen 3 (Naturalezas, Poder Oculto, Stats, ES/EN)
│   │
│   ├── gbaRomEngine.ts         # [HOENN - pokeruby] Escáner de 22 símbolos (AXVS/AXVE/AXPS/AXPE)
│   ├── thumbPatcher.ts         # [HOENN - pokeruby] Ensamblador EV-IV + Naturalezas (BG0 Pal 11)
│   ├── wallClockEngine.ts      # [HOENN - pokeruby] Escáner + hook RTC 22B en CB2_StartWallClock
│   │
│   ├── leafGreenRomEngine.ts   # [KANTO - pokefirered] Escáner de 29 símbolos (BPGS/BPGE)
│   ├── leafGreenPatcher.ts     # [KANTO - pokefirered] Ensamblador EV-IV + Naturalezas (BG0 Pal 14)
│   │
│   ├── reusableRepelEngine.ts  # [UNIVERSAL Gen 3] Escáner + módulo Repelentes Sí/No (6 ROMs)
│   └── expansionDissector.ts   # [EXPANSIÓN SOLO LECTURA] Disector .txt para Rojo Fuego y Esmeralda
│
└── components/
    ├── App.tsx                     # Entorno unificado por Regiones (Hoenn ↔ Kanto) + Rubí/Zafiro
    ├── LeafGreenPage.tsx           # Espacio aislado de Verde Hoja (integrado bajo Región Kanto)
    ├── ExpansionDissectorPanel.tsx # Interfaz de Modo Disector .txt (Rojo Fuego y Esmeralda)
    ├── CompactGbaPreview.tsx       # Vista previa 240×160 de Hoenn (Página 2, EV-IV, Huevo, Repel)
    └── LeafGreenPreview.tsx        # Vista previa 240×160 de Verde Hoja
```

#### Reglas de oro de mantenimiento
1. **Aislamiento total:** Nunca mezclar hooks de `pokeruby` (`AXVS/AXVE/AXPS/AXPE`), `pokefirered` (`BPGS/BPGE`) ni del futuro `pokeemerald` (`BPES/BPEE`).
2. **Cero direcciones fijas:** Cada símbolo se localiza dinámicamente por firma estructural Thumb-1 para soportar múltiples revisiones (`Rev 0 / 1 / 2`) e idiomas (`ES / EN`).
3. **Verificación CFG obligatoria:** Ningún cambio en el ensamblador se considera listo hasta pasar las **40 variantes** (`32` Hoenn + `8` Kanto) con **0 colisiones de literal pool**.

---

### ⚔️ Comparativa de motores activos

| Aspecto | Rubí / Zafiro (`pokeruby`) | Verde Hoja (`pokefirered`) |
| :--- | :--- | :--- |
| **ROMs verificadas** | `AXVS`, `AXVE`, `AXPS`, `AXPE` | `BPGS`, `BPGE` |
| **Resumen en RAM** | Dirección fija `eSummary = 0x02018000` | Puntero dinámico `*sMonSummaryScreenPtr` (`0x0203B140`) |
| **Renderizado EV-IV** | BG0 4bpp seguro a 16 bits (`strh`), **Paleta 11 (`0x160`)**, tiles `128..507` + botón rojo `(A) EV-IV` en `608..621` | API `window.o` en BG0, **Paleta 14 (`0xE0`)** amarilla a rayas + `FillWindowPixelRect` + ocultación de sprites OAM PS/EXP |
| **Naturalezas rojo/azul** | Integrado en EV-IV (`0x0A0B`/`0x0A0C` etiquetas, `0x090B`/`0x090C` IVs) | Integrado en EV-IV (`{0,5,4}` rojo, `{0,9,8}` azul en Paleta 14) |
| **Restauración al cerrar** | Copia instantánea de 1 frame de BG0 VRAM (20 KB + 2 KB tilemap) desde EWRAM | `ClearWindowTilemap` + `RemoveWindow` + restauración in-place de `windowIds[3..6]` en 1 frame (sin tocar `state3270`) |
| **Repelentes Sí/No** | Opcional (`UpdateRepelCounter` + `VAR_REPEL_STEP_COUNT = 0x4021`) | Opcional (`UpdateRepelCounter` + `VAR_REPEL_STEP_COUNT = 0x4020`) |
| **Reloj automático RTC** | Opcional (`CB2_StartWallClock` + `RtcCalcLocalTime` + `gLocalTime`) | No aplica (FRLG no tiene reloj RTC) |
| **Tamaño del payload** | `4.4 KB` (base) hasta `5.2 KB` (con Repel + RTC) | `2.8 KB` (base) hasta `3.5 KB` (con Repel) |

---

### 🐞 Hallazgos y trampas reales resueltas en pruebas

1. **Función señuelo de 5 argumentos (`AXVE Rev 2`):** Filtro estructural que rechaza candidatas a `SummaryScreen_PrintColoredText` con `sub sp, #...`.
2. **Codificación española de `'Ñ'` en `gNatureNamePointers` (`BPGS`):** Validar `"Fuerte"`/`"FUERTE"` junto con las iniciales del 2.º (`'H'`) y 3.º (`'A'`) puntero.
3. **Caída en literal pools a mitad de función (`BPGS`):** `flushPool(true)` inserta automáticamente `b __pool_skip_N`, auditado por el verificador CFG.
4. **Restauración in-place de `windowIds[3..6]` sin tocar `state3270` (`BPGS`/`BPGE`):** Evita que `Task_FlipPage` invierta BG1/BG2 y exponga `NOTAS ENTR.` bajo `HABIL. POKÉMON`.
5. **Instrucción desplazada con `dstReg != srcReg` en `UpdateRepelCounter` (`AXVS`/`AXPS`/`BPGS`):** En compilaciones reales GCC-ARM de `pokeruby` y `pokefirered`, `VAR_REPEL_STEP_COUNT` (`0x4020`/`0x4021`) se construye a veces cargando un registro origen distinto al registro destino tras `lsl` (`mov r1, #0x80; lsl r0, r1, #7; add r0, #0x21`) y en cuerpos más largos (`+0x90`). Generalizar el escáner logró `READY` en las **6/6 ROMs reales**.
6. **Detección exacta de pila seca / RTC apagado (`sRtcDummy` en `pokeruby/src/rtc.c`):** Cuando no hay RTC activo, `sRtcDummy = { year: 0, month: 1, day: 1, 00:00:00 }` y `ConvertDateToDayCount(0, 1, 1)` devuelve **`days = 1`** (no `0`). Por eso `Hook_InitWallClockFromRtc` comprueba `days <= 1 && hours == 0 && minutes == 0 && seconds == 0` para caer de forma segura a `10:00 AM`, mientras cualquier RTC funcional (incluso a medianoche `00:00:00` en fechas posteriores al 2 de enero de 2000) tiene `days >= 2` y aplica la hora real exacta.

---

### ➕ Protocolo de expansión: Pokémon Rojo Fuego (`BPRS`/`BPRE`) y Pokémon Esmeralda (`BPES`/`BPEE`)

La interfaz ya está organizada por **Regiones (Hoenn y Kanto)** con **Modo Disector `.txt`** integrado:
1. Abre **Región Kanto → Pokémon Rojo Fuego** (`BPRS`/`BPRE`) o **Región Hoenn → Pokémon Esmeralda** (`BPES`/`BPEE`).
2. Carga tus **ROMs base limpias sin modificación** (Español e Inglés) y descarga los `.txt` generados en el navegador (o usa `node rom-research/tools/rom-dissector-cli.mjs "tu_rom.gba"`).
3. Con los `.txt` verificados:
   - **Rojo Fuego (`BPRS`/`BPRE`)**: comparte el motor `pokefirered` (29 símbolos + Repelentes); tras confirmar las direcciones y `sTextColors` / `WindowTemplates` reales, se habilita su perfil aislado con cero riesgo sobre Verde Hoja.
   - **Esmeralda (`BPES`/`BPEE`)**: usa `pokeemerald` (combina la estructura Hoenn + Reloj RTC con la API moderna `window.o` BG0); se implementará en un módulo aislado (`emeraldRomEngine.ts` + `emeraldPatcher.ts`).

---

<a id="english"></a>

## 🇬🇧 English

> **Contributor Note:** This folder is **not bundled into production `dist/`**. It serves as a reproducible engineering reference for auditing the active engines and calibrating upcoming editions (**Pokémon FireRed** `BPRS`/`BPRE` and **Pokémon Emerald** `BPES`/`BPEE`) without risking regressions across the 6 verified ROMs.

### 📂 Folder Contents

| File | Purpose |
| :--- | :--- |
| [`README.md`](./README.md) | Bilingual master handbook: engine architecture, dissection workflow, real-world pitfalls, and FireRed/Emerald expansion protocol. |
| [`01-rom-signatures.md`](./01-rom-signatures.md) | Bilingual catalog of **binary signatures** (EV-IV, Reusable Repels, Hoenn RTC Clock) and complete verified address tables for all **6 ROMs** (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPGS`, `BPGE`). |
| [`02-thumb1-patching-guide.md`](./02-thumb1-patching-guide.md) | Bilingual **ARM7TDMI Thumb-1** injection guide: aligned trampolines, `callRom`, LeafGreen **Palette 14** in-place BG0 windows, Reusable Repels bytecode engine, 22-byte WallClock RTC hook, and `.ips` format. |
| [`tools/rom-dissector-cli.mjs`](./tools/rom-dissector-cli.mjs) | CLI dissector to inspect clean `.gba` ROMs directly from the terminal. |
| [`tools/verify-ruby-patch-build.mjs`](./tools/verify-ruby-patch-build.mjs) | Binary + CFG verifier across all **32 Ruby/Sapphire variants** (`AXVS/AXVE/AXPS/AXPE × Egg × Repel × RTC`) + `scanWallClockSymbols` unit check. |
| [`tools/verify-patch-build.mjs`](./tools/verify-patch-build.mjs) | Binary + CFG + `.ips` verifier across all **8 LeafGreen variants** (`BPGS/BPGE × Egg × Repel`). |

### ⚔️ Active Engine Summary

- **Hoenn (`pokeruby`: `AXVS`, `AXVE`, `AXPS`, `AXPE`):** `22/22` dynamic symbols, 16-bit safe BG0 4bpp renderer on **BG Palette 11 (`0x160`)**, built-in red/blue Nature highlighting, optional Reusable Repels (`UpdateRepelCounter`), and optional Auto-RTC Bedroom Wall Clock (`CB2_StartWallClock` 22-byte hook calling `RtcCalcLocalTime()` with `days <= 1 && 00:00:00` dry-battery fallback to `10:00 AM`).
- **Kanto (`pokefirered`: `BPGS`, `BPGE`):** `29/29` dynamic symbols, native `window.o` BG0 windows on **BG Palette 14 (`0xE0`)**, OAM HP/EXP bar hiding, 1-frame in-place restoration of `windowIds[3..6]` (without touching `state3270`), built-in red/blue Nature highlighting, and optional Reusable Repels.
- **Upcoming Expansion (`.txt` Dissector Mode ready in UI):**
  - **FireRed (`BPRS`/`BPRE`)** under **Kanto Region** (`pokefirered` read-only 29-symbol + Repel scanner).
  - **Emerald (`BPES`/`BPEE`)** under **Hoenn Region** (`pokeemerald` read-only table, summary anchor, Repel, and WallClock RTC dissector).

### Verification Commands

```bash
node rom-research/tools/verify-ruby-patch-build.mjs
node rom-research/tools/verify-patch-build.mjs
npm run lint
npm run build
```
