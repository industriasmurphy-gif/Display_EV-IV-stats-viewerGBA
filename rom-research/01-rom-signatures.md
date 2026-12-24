# 🔍 Catálogo de Firmas Binarias y Offsets Verificados

Este documento detalla **exactamente qué busca cada escáner** y recoge las direcciones reales confirmadas mediante disección profunda en ROMs base limpias sin modificación.

---

## 1. Tablas de datos universales (Gen 3: `pokeruby` y `pokefirered`)

| Tabla | Estructura | Firma exacta que busca el escáner |
| :--- | :--- | :--- |
| `gBaseStats` | 28 bytes por especie (`SPECIES_BULBASAUR = 1`) | Secuencia de 6 bytes `[45, 49, 49, 45, 65, 65]` (Bulbasaur) + a `+28`: `[60, 62, 63, 60, 80, 80]` (Ivysaur) + a `+56`: `[80, 82, 83, 80, 100, 100]` (Venusaur). Se resta 28 bytes para apuntar a `SPECIES_NONE = 0`. |
| `gNatureStatTable` | 25 × 5 bytes `s8` (`[ATK, DEF, SPD, SPA, SPDEF]`) | Primeras 4 filas consecutivas exactas: `[0,0,0,0,0]`, `[1,-1,0,0,0]`, `[1,0,-1,0,0]`, `[1,0,0,-1,0]` y última fila `24` = `[0,0,0,0,0]`. |
| `gNatureNamePointers` | 25 punteros `u32` (`0x08xxxxxx`) | Bloque alineado a 4 bytes de 25 punteros válidos a ROM donde: `[0]` apunta a `"FUERTE\xFF"` / `"Fuerte\xFF"` (ES) o `"HARDY\xFF"` / `"Hardy\xFF"` (EN); `[1][0]` es `'H'` (ES) / `'L'` (EN); `[2][0]` es `'A'` (ES) / `'B'` (EN). |
| `gTypeNames` | 18 entradas × 7 bytes (`TYPE_NAME_LENGTH + 1`) | `"NORMAL\xFF"` seguido a `+7` bytes por `"LUCHA\xFF"` (ES) o `"FIGHT\xFF"` (EN). |

---

## 2. Firmas del motor Hoenn (`pokeruby`: `AXVS`, `AXVE`, `AXPS`, `AXPE`)

Implementadas en `src/lib/gbaRomEngine.ts`:

- **`eSummary` (`0x02018000`):** dirección estática de `struct PokemonSummaryScreen` en EWRAM.
- **`SummaryInput` (`Task_HandleInput`):** función en `0x09C000..0x0A4000` que comprueba `gPaletteFade.active` (`ldrb r1, [r0, #7]` con `0x80`), carga `gMain` (`ldrh r1, [rX, #0x2E]`), prueba `DPAD_UP (0x40)` y `DPAD_DOWN (0x80)` llamando a `ChangeMon`, y prueba `A_BUTTON (0x01)` leyendo `curPageIndex` en `[eSummary + 0x0B]`.
- **`SummaryScreen_PrintColoredText` (4 argumentos):** se valida estrictamente que **NO** tenga `sub sp, #...` ni carga de 5.º parámetro en pila (para no confundirla con la variante alineada a la derecha de 5 argumentos en `AXVE Rev 2`).
- **`Menu_PrintText`, `Menu_BlankWindowRect`, `Menu_EraseWindowRect`:** resueltas en `0x070000..0x076000` por llamadas directas desde las rutinas de impresión de la pantalla de Resumen.

### Direcciones reales verificadas (Hoenn)

| Símbolo | Zafiro ES `AXPS` (Rev 1, `F2C88931`) | Zafiro EN `AXPE` (Rev 0, `554DEDC4`) |
| :--- | :---: | :---: |
| `gNatureNamePointers` | `0x083C4874` | `0x083C105C` |
| `gTypeNames` | `0x081FE520` | `0x081F9800` |
| `SummaryInput` | `0x0809E3D0` | `0x0809E19C` |
| `ChangeMon` | `0x0809F3EC` | `0x0809F1B8` |
| `EnterSkills` | `0x080A02C4` | `0x080A0090` |
| `RedrawSkills` | `0x0809F884` | `0x0809F650` |
| `GetMon` | `0x0809F8AC` | `0x0809F678` |
| `Menu_PrintText` | `0x0807226C` | `0x08071E54` |
| `Menu_BlankWindowRect` | `0x080722D8` | `0x08071EC0` |
| `Menu_EraseWindowRect` | `0x080722A0` | `0x08071E88` |
| `PrintColoredText` | `0x080A2230` | `0x080A1FF8` |
| `ConvertIntToDecimalStringN` | `0x08006F3C` | `0x08006DDC` |
| `PlaySE` | `0x08075954` | `0x08075498` |
| `gMain` | `0x03001770` | `0x03001770` |
| `gTasks` | `0x03004B30` | `0x03004B20` |
| `gPaletteFade` | `0x0202F388` | `0x0202F388` |
| `gStringVar1` | `0x020231CC` | `0x020231CC` |

---

## 3. Firmas del motor Kanto (`pokefirered`: `BPGS`, `BPGE`)

Implementadas en `src/lib/leafGreenRomEngine.ts`:

### Offsets verificados dentro de `*sMonSummaryScreenPtr` (`struct PokemonSummaryScreenData`, `0x3308` bytes)
- `+0x0000..+0x2FFF`: Buffers de tilemap BG1 / BG2 / BG3 (`3 × 0x1000`).
- `+0x3000..+0x3006`: `u8 windowIds[7]` (`[0..2]` en BG1 pal 7; `[3..6]` en BG0 pal 6).
- `+0x3200`: `bool8 isEgg`.
- `+0x3214`: `u8 curPageIndex` (`0 = INFO`, `1 = SKILLS`, `2 = MOVES`, `3 = MOVES_INFO`).
- `+0x3224`: `u8 flipDir` (`0 = izquierda`, `1 = derecha`).
- `+0x3270`: `u8 state3270` (`0..5`, switch principal de `Task_HandleInput`; asignar `3` dispara `Task_FlipPage`).
- `+0x3290`: `struct Pokemon currentMon` (100 bytes).
- `+0x32F4`: `monList` (`struct Pokemon *` / `struct BoxPokemon *`).
- `+0x32F8`: `savedCallback`.

### Firmas Thumb-1 exactas (29 símbolos dinámicos)
1. **`BufferMonSkills` + `GetMonData` + `sMonSummaryScreenPtr`:** función en `0x130000..0x146000` que llama al menos 5 veces a `GetMonData` con `mov r1, #57..63` (`MON_DATA_HP..SPDEF`) y carga el puntero de EWRAM `0x0203xxxx`.
2. **`Task_HandleInput`:** función en `pokemon_summary_screen.o` que carga `sMonSummaryScreenPtr` + `0x00003270` + `cmp r0, #5` + `mov pc, r0` (`0x4687`, jump table del switch `0..5`).
3. **`buttonAHookAddr` y `taskHandleInputExitAddr`:** dentro de `Task_HandleInput`, secuencia exacta:
   - `2001 4008 2800 D0xx` (`mov r0, #1; and r0, r1; cmp r0, #0; beq B_BUTTON`).
   - El hook de 10 bytes empieza justo en `cur + 8`, verificando que `cur + 18` sea `2800` (`cmp r0, #0`).
   - Más adelante, `2802 D000 E0xx` (`cmp r0, #2; beq +0; b epilogue`) revela el epílogo exacto (`taskHandleInputExitAddr`).
4. **`AddTextPrinterParameterized3`:** destino de `bl` más llamado en `0x080F0000..0x08140000` cuyo prólogo es `B570 B084` (`push {r4-r6, lr}; sub sp, #0x10`) y contiene `2102` y `2103` (`GetFontAttribute` para `letterSpacing` y `lineSpacing`).
5. **`RemovePageWindows` / `AddWindow` / `RemoveWindow`:** `RemovePageWindows` es el primer `bl` dentro de `Task_HandleInput` case 2 en el rango `bufferMonSkills + 0x1000..+0x4000`. Su llamada interna en `0x08002000..0x08006000` es `RemoveWindow`, y la función inmediatamente anterior (`CreatePageWindows`) llama a `AddWindow`.
6. **`window.o` (`CopyWindowToVram`, `PutWindowTilemap`, `ClearWindowTilemap`, `FillWindowPixelRect`, `FillWindowPixelBuffer`):** se escanean en orden secuencial tras `RemoveWindow`:
   - `CopyWindowToVram`: `B570 B083` (`push {r4-r6, lr}; sub sp, #0x0C`).
   - `PutWindowTilemap`: `B510 B087` (`push {r4, lr}; sub sp, #0x1C`).
   - `ClearWindowTilemap`: `B510 B086` (`push {r4, lr}; sub sp, #0x18`).
   - `FillWindowPixelRect`: `B570 464E 4645 B460 B084` (`push {r4-r6, lr}; mov r6, r9; mov r5, r8; push {r5-r6}; sub sp, #0x10`).
   - `FillWindowPixelBuffer`: `B530 B081` (`push {r4-r5, lr}; sub sp, #0x04`) + `mul` (`0x4340..0x437F`).
7. **`bg.o` (`FillBgTilemapBufferRect_Palette0`, `ScheduleBgCopyTilemapToVram`):** dentro de `Task_FlipPage`, secuencia exacta `201E 9000 2014 9001` (`w=30, h=20`) seguida de los dos `bl` consecutivos.
8. **`palette.o` (`LoadPalette`):** función llamada desde `pokemon_summary_screen.o` (rango `0x08068000..0x0807C000`), prólogo `push {..., lr}` sin `sub sp` (descarta `FillPalette`), con exactamente 2 llamadas `bl` al mismo destino (`CpuSet`) y dos literales en EWRAM separados por `0x400` bytes (`gPlttBufferUnfaded` `0x020371F8` y `gPlttBufferFaded` `0x020375F8`).
9. **`SlideOutHpAndExpBars` (`sHpBarSpritesPtr`, `sExpBarSpritesPtr`):** función en `pokemon_summary_screen.o` que contiene `cmp rX, #0xEF` (`28EF`), `add rY, #0x3C` (`303C`) y `add rZ, #0x78` (`3078`). Sus dos primeros literales en EWRAM (`0x0203A000..0x0203D000`) son `sHpBarSpritesPtr` (11 sprites de barra PS) y `sExpBarSpritesPtr` (9 sprites de barra EXP). Cada `struct Sprite` controla su visibilidad en `+0x3E` bit 2 (`0x04`, `sprite->invisible`).

### Direcciones reales verificadas — Verde Hoja Español `BPGS` (Rev 0, CRC32 `2CA11D59`)

| Símbolo | Dirección verificada |
| :--- | :---: |
| `gBaseStats` | `0x0824FF28` |
| `gNatureStatTable` | `0x0824E2EC` |
| `gNatureNamePointers` | `0x0845DC70` |
| `gTypeNames` | `0x0824A8E8` |
| `GetMonData` | `0x0803FAD4` |
| `ConvertIntToDecimalStringN` | `0x08008DE4` |
| `PlaySE` | `0x08072304` |
| `AddTextPrinterParameterized3` | `0x0812E670` |
| `AddWindow` | `0x08003C50` |
| `RemoveWindow` | `0x08003DA8` |
| `CopyWindowToVram` | `0x08003E8C` |
| `PutWindowTilemap` | `0x08003F0C` |
| `ClearWindowTilemap` | `0x08004024` |
| `FillWindowPixelRect` | `0x080042E4` |
| `FillWindowPixelBuffer` | `0x080043C8` |
| `LoadPalette` | `0x08070424` |
| `FillBgTilemapBufferRect_Palette0` | `0x08002450` |
| `ScheduleBgCopyTilemapToVram` | `0x080020B8` |
| `RemovePageWindows` | `0x081385B4` |
| `Task_HandleInput` | `0x081349E0` |
| `Task_FlipPage` | `0x08134D4C` |
| `SummaryScreen_ChangeMon` | `0x0813B2C0` |
| `ButtonA_HookSite` | `0x08134BF2` |
| `Task_HandleInput_Exit` | `0x08134D3A` |
| `PrintControlsString_Tail` | `0x08136FD8` |
| `sTextColors` | `0x0845DDB4` |
| `gMain` | `0x03003040` |
| `gTasks` | `0x03004FE0` |
| `gPaletteFade` | `0x02037AB8` |
| `sMonSummaryScreenPtr` | `0x0203B140` |
| `sHpBarSpritesPtr` | `0x0203B160` |
| `sExpBarSpritesPtr` | `0x0203B15C` |
| `FreeSpace` (principal) | `0x087104DC` (`6079 KB`) |
