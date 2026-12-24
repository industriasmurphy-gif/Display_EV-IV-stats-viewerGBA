# ⚙️ Guía Técnica ARM7TDMI Thumb-1 y Parches IPS / ARM7TDMI Thumb-1 Patching Guide

> 🌐 **Idioma / Language:** [**🇪🇸 Español**](#español) · [**🇬🇧 English**](#english)

---

<a id="español"></a>

## 🇪🇸 Español

Esta guía documenta las reglas de hardware GBA (ARM7TDMI Thumb-1) aplicadas en los 4 módulos de ensamblado (`thumbPatcher.ts`, `leafGreenPatcher.ts`, `reusableRepelEngine.ts` y `wallClockEngine.ts`).

---

### 1. Trampolines Thumb-1 con alineamiento automático a 4 bytes

En Thumb-1, `ldr rX, [pc, #0]` lee la palabra de 32 bits ubicada en `(PC + 4) & ~3`. Por eso cada hook se adapta automáticamente según `hookAddr & 2`:

- **Si `hookAddr % 4 === 2` (ej. `BPGS` en `0x08134BF2`):**
  ```asm
  +0: 46C0          nop
  +2: 4800          ldr r0, [pc, #0]
  +4: 4700          bx r0
  +6: <target | 1>  .word 0x087104DD
  ```
- **Si `hookAddr % 4 === 0` (ej. `AXVS` `CB2_StartWallClock` en `0x0810AE18`):**
  ```asm
  +0: 4B00          ldr r3, [pc, #0]
  +2: 4718          bx r3
  +4: <target | 1>  .word <entry | 1>
  +8: 46C0 ...      nop (relleno exacto hasta completar el sitio de hook)
  ```

---

### 2. Llamadas largas a la ROM (`callRom`) y preservación de registros

Como el espacio libre (`0x08710000..0x08E00000`) queda a más de `±4 MB` del código nativo, cada llamada lejana usa un veneer único `__bx_r7` (`bx r7` = `0x4738`) o `CallRtcCalcLocalTime` (`ldr r3, =target|1; bx r3`):
- Toda función que utilice `callRom` debe guardar `r7` en el prólogo (`push {r4-r7, lr}` = `0xB5F0`).
- Todos los literal pools intermedios se emiten mediante `flushPool(true)`, que antepone un salto `b __pool_skip_N` para impedir que el CPU ejecute datos como opcodes.

---

### 3. Gestión de ventanas BG0 en `pokefirered` (Verde Hoja — Paleta 14 in-place)

En lugar de destruir `windowIds[3..6]` ni tocar `state3270` (lo cual disparaba `Task_FlipPage` e invertía BG1/BG2), la arquitectura vigente opera **in-place** y sin parpadeos:

1. **Al entrar (`OpenEvIvOverlay`):**
   - Carga una paleta dedicada de 32 bytes en la ranura libre **BG Paleta 14 (`0xE0`)** mediante `LoadPalette` (rayas amarillas `#FFEB7B`/`#FFD35A`, etiquetas gris pizarra `#7B8294`, cajas crema `#FFFBDE`, rojo `+10 %`, azul `-10 %`).
   - Oculta los sprites OAM de las barras de PS (`sHpBarSpritesPtr`, 11 sprites) y EXP (`sExpBarSpritesPtr`, 9 sprites) activando `sprite->invisible` (`+0x3E` bit `0x04`).
   - Crea dos ventanas temporales en BG0 con **Paleta 14**: `WinTemplateA` (panel derecho EV/IV) y `WinTemplateB` (barra inferior Totales/Naturaleza/PO), dejando intactos en EWRAM los buffers de `windowIds[3..6]`.
   - Dibuja rayas, etiquetas y cajas crema con `FillWindowPixelRect`, imprime los valores con `AddTextPrinterParameterized3` y confirma en un solo paso (`PutWindowTilemap`, `CopyWindowToVram`, `ScheduleBgCopyTilemapToVram(0)`).
2. **Al salir (`EvIvModalTask` al pulsar `A` o `B`):**
   - Ejecuta `ClearWindowTilemap` + `RemoveWindow` en `winA` y `winB`.
   - Restaura `windowIds[3..6]` directamente con `PutWindowTilemap` + `CopyWindowToVram` en **1 solo frame** y vuelve a mostrar los sprites OAM PS/EXP.
   - Restaura `gTasks[taskId].func = Task_HandleInput | 1` **sin modificar `state3270`**.

---

### 4. Módulo de Repelentes Reutilizables (`src/lib/reusableRepelEngine.ts`)

Funciona en **las 6 ROMs (`pokeruby` y `pokefirered`)** interceptando `UpdateRepelCounter`:
1. Al llegar `VAR_REPEL_STEP_COUNT` (`0x4021` en Hoenn, `0x4020` en Kanto) a `0`, redirige `ScriptContext1_SetupScript` a un script nativo de bytecode GBA inyectado en espacio libre (en lugar del script vanilla).
2. El script comprueba `VAR_LAST_REPEL` (`0x40FE` / `0x4021` según motor) y revisa la mochila con `checkitem` para detectar si queda otro repelente igual o el siguiente disponible (`Repelente` / `Superrepel` / `Maxirrepel`).
3. Si hay existencias, muestra el aviso compacto `[!]` + caja `yesnobox`; si el jugador confirma **Sí**, descuenta 1 unidad (`removeitem`), restablece el contador de pasos (`100` / `200` / `250`) y reproduce el sonido nativo de uso. Si no hay repelentes en la mochila, cae limpiamente al mensaje vanilla estándar.

---

### 5. Módulo de Reloj Automático RTC en Hoenn (`src/lib/wallClockEngine.ts`)

Funciona en **Rubí y Zafiro (`AXVS`, `AXVE`, `AXPS`, `AXPE`)** reemplazando el bloque exacto de 22 bytes (`10:00 AM`) dentro de `CB2_StartWallClock` (antes de `CreateSprite`):

1. **Preservación de pila y registros:** Ejecuta `push {r4, r5}` (8 bytes, manteniendo SP alineado a 8 bytes y preservando `r6 = taskId` y `r8..r9`).
2. **Valores por defecto seguros:** Inicializa primero los campos vanilla de `10:00 AM` (`tHours = 10`, `tMinutes = 0`, `tMoveDir = 0`, `tPeriod = 0`, `tCheckOnly = 0`, `tMinuteHandAngle = 0`, `tHourHandAngle = 300`).
3. **Lectura del RTC nativo:** Llama mediante veneer a `RtcCalcLocalTime()`, que rellena `gLocalTime` (`days` en `+0` s16, `hours` en `+2` s8, `minutes` en `+3` s8, `seconds` en `+4` s8).
4. **Validación y protección contra pila agotada / RTC apagado:**
   - Verifica `0 <= hours <= 23` y `0 <= minutes <= 59`.
   - Comprueba si `days <= 1 && hours == 0 && minutes == 0 && seconds == 0` (firma exacta de `sRtcDummy = 2000-01-01 00:00:00` en `pokeruby`). En ese caso salta a `DoneFallback` conservando `10:00 AM`.
5. **Cálculo de ángulos y AM/PM (idéntico al motor nativo `wallclock.o`):**
   - `tHours = hours` (`0..23`), `tMinutes = minutes` (`0..59`).
   - `tMinuteHandAngle = minutes * 6`.
   - `tPeriod = (hours >= 12) ? 1 : 0`.
   - `tHourHandAngle = (hours % 12) * 30 + floor(minutes / 10) * 5`.
6. Restaura `{r4, r5}` y salta a `startWallClockResumeAddr | 1` para crear los sprites del reloj ya posicionados en la hora real.

---

### 6. Fórmulas exactas de Tercera Generación y formato `.ips`

- **Naturaleza:** `nature = (u32)GetMonData(mon, MON_DATA_PERSONALITY=0) % 25` con división binaria sin signo de 32 bits (inmune a PIDs `>= 0x80000000`).
- **Poder Oculto:** orden de bits `HP(0), ATK(1), DEF(2), SPE(3), SPA(4), SPD(5)`; `typeIdx = floor((typeBits * 15) / 63)` mapeado saltando `NORMAL(0)` y `MYSTERY(9)`; `power = floor((powBits * 40) / 63) + 30`.
- **Formato `.ips`:** cabecera `PATCH`, bloques `[offset 24-bit BE][size 16-bit BE][bytes]`, protección automática contra el offset `0x454F46` (`"EOF"`) retrocediendo 1 byte, y terminador `EOF`.

---

<a id="english"></a>

## 🇬🇧 English

Summary of ARM7TDMI Thumb-1 hardware rules implemented across the 4 binary modules (`thumbPatcher.ts`, `leafGreenPatcher.ts`, `reusableRepelEngine.ts`, and `wallClockEngine.ts`):

1. **Auto-Aligned Trampolines & `callRom`:** Every trampoline inspects `hookAddr & 2` to keep the 32-bit target word 4-byte aligned for `ldr rX, [pc, #0]`. Far calls (> `±4 MB`) route through a shared 2-byte `bx r7` veneer (`r7` saved in every caller's `push {r4-r7, lr}`), and all mid-function literal pools are emitted with `flushPool(true)` (`b __pool_skip_N`) and verified by full static CFG traversal (**0 pool collisions**).
2. **LeafGreen BG0 Windows (Palette 14 In-Place):** Instead of tearing down `windowIds[3..6]` or mutating `state3270`, `OpenEvIvOverlay` loads a dedicated 32-byte yellow-striped palette into free **BG Palette 14 (`0xE0`)**, hides the OAM HP/EXP bar sprites (`+0x3E` bit `0x04`), renders on temporary BG0 windows, and restores `windowIds[3..6]` + OAM visibility in a single frame on exit.
3. **Reusable Repels (`reusableRepelEngine.ts`):** Hooks `UpdateRepelCounter` across all 6 verified ROMs; when steps reach `0`, dispatches a native Gen 3 event bytecode script that checks the Bag for the last-used or next available Repel, displays a compact `[!] Yes / No` prompt, deducts 1 item on confirmation, and restores the step counter (`100`/`200`/`250`).
4. **Hoenn Auto-RTC Bedroom Wall Clock (`wallClockEngine.ts`):** Replaces the exact 22-byte `10:00 AM` init sequence in `CB2_StartWallClock` (before `CreateSprite`), preserves 8-byte SP alignment and `r4..r9`, writes vanilla `10:00 AM` defaults, calls `RtcCalcLocalTime()`, rejects out-of-range or dry-battery dummy time (`days <= 1 && 00:00:00`), computes `tHours`, `tMinutes`, `tMinuteHandAngle = m*6`, `tPeriod`, and `tHourHandAngle = (h%12)*30 + floor(m/10)*5`, and resumes cleanly at `startWallClockResumeAddr | 1`.
5. **Gen 3 Math & `.ips` Export:** Uses unsigned 32-bit `DivMod` for `PID % 25`, exact Gen 3 Hidden Power bit ordering, and `0x454F46` (`"EOF"`) offset protection when generating `.ips` patches.
