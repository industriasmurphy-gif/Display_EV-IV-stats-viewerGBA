# 🛠️ Registro Técnico e Ingeniería Inversa de ROMs GBA (`rom-research/`)

> **Nota para colaboradores:** Esta carpeta **no forma parte de la interfaz visible para el usuario final** ni se empaqueta en el `dist/` de producción. Existe únicamente como **bitácora técnica y guía de desarrollo** para que cualquier programador (o IA supervisada por un humano) que quiera colaborar, auditar o añadir soporte a nuevos juegos (por ejemplo **Rojo Fuego** o **Esmeralda**) entienda paso a paso cómo se analizan las ROMs, cómo se resuelven los símbolos dinámicos y cómo se inyecta el código ARM7TDMI Thumb-1 sin romper las versiones ya verificadas.

---

## 📂 Contenido de esta carpeta

| Archivo | Propósito |
| :--- | :--- |
| [`README.md`](./README.md) | Guía maestra del flujo paso a paso, arquitectura de motores, aprendizajes clave y guía para añadir una nueva ROM. |
| [`01-rom-signatures.md`](./01-rom-signatures.md) | Catálogo exacto de **firmas binarias** (tablas, RAM, funciones de ventana/texto y hooks de botón `A`) y direcciones reales verificadas en `AXPS`, `AXPE` y `BPGS`. |
| [`02-thumb1-patching-guide.md`](./02-thumb1-patching-guide.md) | Referencia del ensamblador **ARM7TDMI Thumb-1**: veneers de salto, alineamiento a 4 bytes, literal pools, convención de registros, fórmulas exactas de Gen 3 y formato IPS. |
| [`tools/rom-dissector-cli.mjs`](./tools/rom-dissector-cli.mjs) | Script CLI para analizar cualquier ROM base limpia `.gba` desde terminal sin abrir el navegador y generar su `.txt` de disección. |
| [`tools/verify-patch-build.mjs`](./tools/verify-patch-build.mjs) | Script de verificación sintética (*dry-run*) para Verde Hoja (`BPGS`/`BPGE`): valida ensamblado Thumb-1, grafo CFG y formato `.ips`. |
| [`tools/verify-ruby-patch-build.mjs`](./tools/verify-ruby-patch-build.mjs) | Script de verificación sintética (*dry-run*) para Rubí y Zafiro (`AXVS`/`AXVE`/`AXPS`/`AXPE`): valida los 3 trampolines, el ensamblado BG0 + Paleta 11 y el grafo CFG completo. |

---

## 🧭 Mapa del código fuente en `src/`

El proyecto mantiene **estricto aislamiento** entre los dos motores de Tercera Generación para evitar regresiones:

```text
src/
├── lib/
│   ├── thumbDisassembler.ts   # Desensamblador ARM7TDMI Thumb-1 compartido (solo lectura)
│   ├── pokemonGen3Math.ts     # Fórmulas matemáticas Gen 3 (Naturalezas, Poder Oculto, Stats, etiquetas ES/EN)
│   │
│   ├── gbaRomEngine.ts        # [HOENN - pokeruby] Escáner dinámico de 22 símbolos (AXVS, AXVE, AXPS, AXPE)
│   ├── thumbPatcher.ts        # [HOENN - pokeruby] Ensamblador Thumb-1 + inyector Menu_* para Rubí y Zafiro
│   │
│   ├── leafGreenRomEngine.ts  # [KANTO - pokefirered] Escáner dinámico de 29 símbolos (BPGS, BPGE)
│   └── leafGreenPatcher.ts    # [KANTO - pokefirered] Ensamblador Thumb-1 + inyector Window API BG0 (Paleta 14 amarilla) para Verde Hoja
│
└── components/
    ├── App.tsx                # Enrutamiento por hash (#/ Hoenn ↔ #/verde-hoja Kanto) + UI Rubí / Zafiro
    ├── LeafGreenPage.tsx      # Página independiente de Pokémon Verde Hoja (BPGS / BPGE)
    └── LeafGreenPreview.tsx   # Vista previa 240×160 de Verde Hoja
```

### Regla de oro de mantenimiento
- **NUNCA mezcles código de `pokeruby` (`gbaRomEngine.ts` / `thumbPatcher.ts`) con `pokefirered` (`leafGreenRomEngine.ts` / `leafGreenPatcher.ts`).**
- **NUNCA uses direcciones fijas (*hardcoded*) de una sola revisión:** cada revisión (`Rev 0`, `Rev 1`, `Rev 2`) o idioma (`ES` / `EN`) mueve las funciones cientos o miles de bytes. Todo símbolo debe resolverse por **firma estructural de instrucciones Thumb-1 o datos**.
- **100 % recursos nativos del juego:** prohibido inyectar paletas, tilesets o fuentes externas; siempre reutilizar las ventanas, fuentes y tablas nativas de la ROM.

---

## 🔬 Metodología paso a paso: cómo analizamos una ROM desde cero

Así fue exactamente como calibramos **Rubí (`AXVS`/`AXVE`)**, **Zafiro (`AXPS`/`AXPE`)** y **Verde Hoja (`BPGS`/`BPGE`)** sin tener acceso directo a las ROMs en el servidor (todo corre 100 % local en el navegador del usuario):

### Paso 1 — Cabecera GBA y CRC32
1. Se leen los primeros `0xC0` bytes de la ROM:
   - `0xA0..0xAB`: Título interno (ej. `POKEMON RUBY`, `POKEMON SAPP`, `POKEMON LEAF`).
   - `0xAC..0xAF`: Game Code de 4 letras (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPGS`, `BPGE`).
   - `0xBC`: Revisión (`0`, `1`, `2`).
   - `0xBD`: Checksum de cabecera (complemento de suma `0xA0..0xBC`).
2. Se calcula el **CRC32** de todo el archivo (16 MB) para identificar la ROM base limpia sin modificación (estándar *No-Intro*).
3. Se escanea espacio libre (`0xFF` contiguo ≥ 4 KB, empezando desde `0x00600000` o `0x00700000`) para inyectar el payload sin tocar datos del juego.

### Paso 2 — Escaneo de tablas de datos nativas (independiente de idioma y revisión)
1. **`gBaseStats` (stride 28 bytes):** se busca la secuencia inconfundible de estadísticas base de Bulbasaur (`45, 49, 49, 45, 65, 65`) seguida a +28 bytes por Ivysaur (`60, 62, 63, 60, 80, 80`) y a +56 por Venusaur (`80, 82, 83, 80, 100, 100`).
2. **`gNatureStatTable` (25 × 5 bytes `s8`):** se buscan los 25 vectores de modificadores de naturaleza (`[0,0,0,0,0]` Fuerte, `[+1,-1,0,0,0]` Huraña, `[+1,0,-1,0,0]` Audaz, ..., `[0,0,0,0,0]` Rara).
3. **`gNatureNamePointers` (25 punteros `0x08xxxxxx`):** se busca un bloque de 25 punteros válidos en ROM cuyo primer puntero apunte a `"Fuerte"` / `"FUERTE"` (ES) o `"Hardy"` / `"HARDY"` (EN), el segundo empiece por `'H'` (`Huraña`) / `'L'` (`Lonely`) y el tercero por `'A'` (`Audaz`) / `'B'` (`Brave`).
   - *Aprendizaje:* en español la `'Ñ'` de `"Huraña"` usa un código Gen 3 distinto al ASCII y además en `pokefirered` los nombres están en **Title Case** (`Fuerte`) mientras que en `pokeruby` pueden variar en mayúsculas. Validar la inicial del 2.º y 3.º puntero evitó falsos negativos en `BPGS`.
4. **`gTypeNames` (stride fijo de 7 bytes):** se busca `"NORMAL\xFF"` seguido a +7 bytes por `"LUCHA\xFF"` (ES) o `"FIGHT\xFF"` (EN).

### Paso 3 — Disección profunda iterativa (`v1 → v5`) del módulo `pokemon_summary_screen.o`
Para no adivinar jamás un offset ni provocar cuelgues en emulador, usamos el desensamblador Thumb-1 integrado (`src/lib/thumbDisassembler.ts`) en fases cortas:

1. **Disección v1 (Anclaje del módulo):** localizamos `BufferMonSkills` buscando una función que llame a `GetMonData` múltiples veces con los campos de stats (`MON_DATA_HP = 57`, `MAX_HP = 58`, `ATK = 59`, `DEF = 60`, `SPEED = 61`, `SPATK = 62`, `SPDEF = 63`). Eso fija automáticamente:
   - La dirección exacta de `GetMonData`.
   - El rango en ROM de `pokemon_summary_screen.o` (alrededor de ±24 KB).
   - El puntero base en RAM de la pantalla de resumen (`eSummary` `0x02018000` en `pokeruby`, o `sMonSummaryScreenPtr` `0x0203B140` en `pokefirered`).
2. **Disección v2 (Estructura en RAM y bucle de entrada):** filtramos las funciones dentro de `pokemon_summary_screen.o` que cargan ese puntero de RAM junto con `gMain`, `gTasks` y `gPaletteFade`. Así localizamos `Task_HandleInput` y sus desplazamientos internos (`curPageIndex`, `state`, `currentMon`).
3. **Disección v3 (Teclas y textos):** desensamblamos `Task_HandleInput` alrededor de los botones (`DPAD_UP = 0x40`, `DPAD_DOWN = 0x80`, `A_BUTTON = 0x01`, `B_BUTTON = 0x02`) y las rutinas de impresión de la página de habilidades (`PrintSkillsPage`).
4. **Disección v4 (Hook exacto de botón `A` y ciclo de ventanas):** verificamos el sitio exacto donde el botón `A` está **libre** en la página de Habilidades (sin romper salidas en Info ni detalles en Movimientos) y la instrucción exacta de salida/epílogo de `Task_HandleInput`.
5. **Disección v5 (Paleta, `WindowTemplates` y `window.o`):** extraemos los bytes exactos de `sTextColors` (colores de paleta nativa), las plantillas `WindowTemplate` (coordenadas, paleta y `baseBlock` VRAM) y las funciones de `window.o` (`AddWindow`, `RemoveWindow`, `CopyWindowToVram`, `PutWindowTilemap`, `ClearWindowTilemap`, `FillWindowPixelBuffer`) y `bg.o` (`FillBgTilemapBufferRect_Palette0`, `ScheduleBgCopyTilemapToVram`).

### Paso 4 — Ensamblado Thumb-1 + Verificación sintética antes de probar en emulador
Antes de entregar un parcheador a la interfaz:
1. Escribimos las rutinas en nuestro ensamblador Thumb-1 en TypeScript (`ThumbAssembler`), que verifica automáticamente que:
   - Ningún salto condicional (`Bcc`) supere `±254 bytes`.
   - Ningún salto incondicional (`B`) supere `±2046 bytes`.
   - Ningún `ldr rX, [pc, #imm]` supere `1020 bytes` hasta su literal pool.
2. Ejecutamos `node rom-research/tools/verify-patch-build.mjs` para desensamblar el veneer y el bloque inyectado y comprobar opcode por opcode que todas las llamadas y direcciones coinciden.

---

## ⚔️ Diferencias de arquitectura: `pokeruby` vs `pokefirered`

| Aspecto | Rubí / Zafiro (`pokeruby`) | Verde Hoja (`pokefirered`) |
| :--- | :--- | :--- |
| **Códigos de ROM** | `AXVS`, `AXVE`, `AXPS`, `AXPE` | `BPGS`, `BPGE` *(y comparte motor con Rojo Fuego `BPRS`/`BPRE`)* |
| **Estructura de resumen en RAM** | Dirección fija en EWRAM (`eSummary = 0x02018000`) | Puntero dinámico en heap (`*sMonSummaryScreenPtr`, `0x0203B140` en `BPGS`, `AllocZeroed(0x3308)`) |
| **Offset de `currentMon`** | Relativo a `eSummary` (`GetMon` helper) | `*(sMonSummaryScreenPtr) + 0x3290` (`struct Pokemon` de 100 bytes) |
| **Página actual (`curPageIndex`)** | `[eSummary + 0x0B]` (`0=Info, 1=Skills, 2=Moves`) | `[sMonSummaryScreen + 0x3214]` (`0=Info, 1=Skills, 2=Moves, 3=MovesInfo`) |
| **Sistema gráfico de texto** | Renderizador BG0 4bpp seguro a 16 bits (`strh`) sobre CharBase 2 (tiles `128..507` para EV-IV y `608..621` para el botón `(A) EV-IV`, fuera del grid 30×20 `0..599`) + fuente pixel art proporcional 5×7 | API moderna de ventanas **BG0** (`window.o`): `AddWindow`, `RemoveWindow`, `FillWindowPixelBuffer`, `FillWindowPixelRect`, `AddTextPrinterParameterized3`, `PutWindowTilemap`, `CopyWindowToVram`, `ClearWindowTilemap`, `LoadPalette` |
| **Paleta utilizada** | **BG0 Paleta 11 (`0x160`, libre en Resumen sin tocar Paleta 13 de textos nativos)** sincronizada en `gPlttBufferUnfaded`, `gPlttBufferFaded` y `BG_PLTT` con los colores nativos de Página 2 (turquesa `#207878`, borde café `#585040`, pestañas oro `#F8B800`, menta `#70D0A0`, cajas blancas `#F8F8F8`, círculo rojo `(A)` y `+` rojo / `-` azul) | **BG0 Paleta 14 (`0xE0`, libre en resumen)** con colores exactos de tarjeta Habilidades de Verde Hoja (rayas amarillas `#FFEB7B`/`#FFD35A`, badges `#7B8294`, cajas crema `#FFFBDE`, rojo `+10%`, azul `-10%`) |
| **Restauración al cerrar EV-IV** | Restauración instantánea de 1 frame de BG0 VRAM (20 KB = 640 tiles + 2 KB Tilemap desde EWRAM) + reconexión de `SummaryScreenHandleKeyInput` | `ClearWindowTilemap` + `RemoveWindow` + restauración in-place de `windowIds[3..6]` (`PutWindowTilemap` + `CopyWindowToVram`) y `SetBarsVisibility(0)` (sin tocar `state3270` ni invertir BG1/BG2) |
| **Símbolos verificados** | **22 / 22** *(+ `gPlttBufferUnfaded` / `gPlttBufferFaded`)* | **29 / 29** |
| **Tamaño del payload** | ~4.4 KB | ~2.5 KB |

---

## 🐞 Trampas reales que encontramos y resolvimos

1. **Función señuelo de 5 argumentos en `AXVE Rev 2`:**
   - `SummaryScreen_PrintColoredText` (4 args) tiene una gemela casi idéntica de 5 args alineada a la derecha que hace `sub sp, #4`. El escáner la confundió en `AXVE Rev 2` y generó texto desalineado. **Solución:** filtro estructural que rechaza candidatas que reservan pila para un 5.º parámetro.
2. **Codificación española de `'Ñ'` en `gNatureNamePointers` (`BPGS`):**
   - Buscar `"HURAÑA"` literal fallaba por el byte de `'Ñ'` y las mayúsculas/minúsculas. **Solución:** buscar `"Fuerte"` / `"FUERTE"` y comprobar la letra inicial del 2.º (`'H'`) y 3.º (`'A'`) puntero.
3. **`AddTextPrinterParameterized3` vs `CopyToBgTilemapBufferRect` (`BPGS`):**
   - Ambas empiezan con `push {r4-r6, lr}; sub sp, #0x10` (`B570 B084`). **Solución:** exigir además las llamadas a `GetFontAttribute` con `mov r1, #2` (`0x2102`) y `mov r1, #3` (`0x2103`) dentro de los primeros 72 bytes.
4. **Preservación de `r7` en `EvIvModalTask` (`BPGS`/`BPGE`):**
   - Nuestra macro `callRom` usa `r7` como registro temporal (`ldr r7, =target|1; bl __bx_r7`). `EvIvModalTask` debe guardar `r7` en el prólogo (`push {r4-r7, lr}` = `0xB5F0`), nunca `{r4-r6, lr}`, o corrompería el bucle `RunTasks`.
5. **Restauración in-place de ventanas BG0 sin tocar `state3270` (`BPGS`/`BPGE`):**
   - Llamar a `RemovePageWindows()` y asignar `state3270 = 3` disparaba `Task_FlipPage`, intercambiando los planos BG1/BG2 y exponiendo `NOTAS ENTR.` debajo de `HABIL. POKéMON` en reaperturas. **Solución:** mantener intactos los buffers EWRAM de `windowIds[3..6]` (~10 KB), cubrir limpiamente con `WinTemplateA (15×11)` + `WinTemplateB (30×7)` en **Paleta 7**, ocultar los sprites OAM de las barras PS/EXP (`+0x3E` bit `0x04`) mientras está abierto y al cerrar restaurar `windowIds[3..6]` en 1 solo frame con `PutWindowTilemap` + `CopyWindowToVram`.
6. **Offset `0x454F46` en parches `.ips`:**
   - En el formato IPS, `0x45 0x4F 0x46` coincide con los bytes ASCII `"EOF"`. Nuestro generador retrocede 1 byte si algún bloque empezara exactamente ahí.
7. **Caída en literal pools a mitad de función (`BPGS` reset al pulsar `A`):**
   - Llamar a `a.flushPool()` a mitad de `OpenEvIvOverlay` sin un salto `b` encima hacía que el CPU siguiera ejecutando los punteros de 32 bits del literal pool como opcodes Thumb (ej. `0xB140`), disparando un reinicio suave de la GBA al entrar al panel EV-IV. **Solución:** `a.flushPool(true)` emite automáticamente un salto `b __pool_skip_N` sobre el literal pool y `verify-patch-build.mjs` valida el grafo de flujo completo (CFG) garantizando **0 colisiones** con literal pools.
8. **Paleta 6 vs Paleta 7 vs Paleta 14 en `pokefirered` (`BPGS`):**
   - En `pokefirered`, el índice `1` de la Paleta 6 (`0x08E95D70`) es **rojo brillante** (`rgb(239,48,0)`), mientras que la Paleta 7 (`0x0845D4C8`) solo ofrece blanco puro + texto. Para lograr el diseño idéntico a la tarjeta amarilla de Habilidades (rayas amarillas `#FFEB7B`/`#FFD35A`, badges gris pizarra `#7B8294`, cajas crema `#FFFBDE` e IVs coloreados rojo/azul), cargamos nuestra paleta de 32 bytes en la **ranura BG Paleta 14 (`0xE0`)** — completamente sin uso en el Resumen — mediante `LoadPalette`, y dibujamos rayas, badges redondeados y cajas crema directamente sobre el buffer de píxeles con `FillWindowPixelRect`.

---

## ➕ Cómo añadir soporte a una nueva ROM (ej. Rojo Fuego o Esmeralda)

1. **Ejecuta el disector CLI** sobre tu ROM base limpia sin modificación:
   ```bash
   node rom-research/tools/rom-dissector-cli.mjs "ruta/a/tu_rom.gba"
   ```
2. **Comprueba qué motor usa:**
   - **Pokémon Rojo Fuego (`BPRS` / `BPRE`):** usa exactamente el mismo motor `pokefirered` que Verde Hoja (`leafGreenRomEngine.ts` + `leafGreenPatcher.ts`). Solo habría que permitir los códigos `BPRS`/`BPRE` en un perfil aislado y comprobar que los 29/29 símbolos resuelven en verde.
   - **Pokémon Esmeralda (`BPES` / `BPEE`):** usa `pokeemerald`, que mezcla la estructura de Hoenn con la API moderna de ventanas BG0 de `pokefirered`. Requerirá su propio módulo aislado (`emeraldRomEngine.ts` + `emeraldPatcher.ts`) siguiendo la misma metodología `v1 → v5` documentada aquí.
3. **Ejecuta la verificación sintética** antes de abrir PR o desplegar:
   ```bash
   node rom-research/tools/verify-ruby-patch-build.mjs
   node rom-research/tools/verify-patch-build.mjs
   npm run lint
   npm run build
   ```

---

## 🎨 Créditos de diseño (UI/UX)

- Diseño y conceptos de interfaz (UI/UX) de la pantalla de EV/IV realizados en colaboración con Gemini.

