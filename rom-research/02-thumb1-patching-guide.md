# ⚙️ Guía Técnica de Inyección ARM7TDMI Thumb-1 y Parches IPS

Esta guía explica cómo funciona nuestro ensamblador Thumb-1 en TypeScript (`src/lib/thumbPatcher.ts` y `src/lib/leafGreenPatcher.ts`) y qué reglas de hardware de la Game Boy Advance hay que respetar para que el código jamás se cuelgue en emulador ni consola real.

---

## 1. Veneer de salto de 10 bytes (con alineamiento automático)

En Thumb-1, `ldr r0, [pc, #0]` lee la palabra de 32 bits ubicada en `(PC + 4) & ~3`. Por eso el veneer de salto se adapta automáticamente según la alineación de `hookAddr`:

### Caso A: `hookAddr % 4 === 2` (ej. `BPGS` en `0x08134BF2`)
```asm
+0: 46C0          nop                  ; alinea la siguiente instrucción a 4 bytes
+2: 4800          ldr r0, [pc, #0]     ; lee la palabra en +6
+4: 4700          bx r0                ; salta en modo Thumb (bit 0 = 1)
+6: <target | 1>  .word 0x087104DD     ; dirección de entrada en espacio libre
```

### Caso B: `hookAddr % 4 === 0`
```asm
+0: 4800          ldr r0, [pc, #0]     ; lee la palabra en +4
+2: 4700          bx r0
+4: <target | 1>  .word 0x087104DD
+8: 46C0          nop                  ; rellena los 10 bytes exactos
```

En ambos casos:
- Ocupa **exactamente 10 bytes**, dejando intactas tanto la instrucción `cmp r0, #0` (`hookAddr + 10`) como el literal pool original del juego.
- Si el usuario pulsa `A` en una página donde no debe abrirse EV-IV (por ejemplo Página 0 de un Pokémon normal o Página 2 de Movimientos), nuestro hook restaura exactamente `r0 = curPageIndex`, `r4 = sMonSummaryScreenPtr`, `r5 = 0x3214` y vuelve a `(hookAddr + 10) | 1`.

---

## 2. Llamadas largas a funciones de la ROM (`callRom`)

Un `bl` directo en Thumb-1 alcanza `±4 MB`. Como el espacio libre suele estar en `0x08710000..0x08E00000` (> 7 MB lejos de `0x08003C50`), usamos un trampolín compartido de 2 bytes:

```asm
; En cada llamada:
ldr r7, =target | 1     ; 2 bytes (desde literal pool cercano)
bl  __bx_r7             ; 4 bytes (guarda LR y salta al trampolín)

; Trampolín único en el payload:
__bx_r7:
    bx r7               ; 2 bytes (0x4738)
```

> **Regla crítica:** cualquier función que utilice `callRom` modifica `r7`, por lo que **siempre debe incluir `r7` en `push/pop`** (`push {r4-r7, lr}` = `0xB5F0`).

---

## 3. Gestión de ventanas BG0 en `pokefirered` (Verde Hoja)

Las ventanas en `pokefirered` usan un `struct WindowTemplate` de 8 bytes:

```c
struct WindowTemplate {
    u8  bg;           // 0 = BG0 (capa de texto superior)
    u8  tilemapLeft;  // en tiles de 8px
    u8  tilemapTop;   // en tiles de 8px
    u8  width;        // en tiles de 8px
    u8  height;       // en tiles de 8px
    u8  paletteNum;   // 6 = Paleta principal de texto del Resumen
    u16 baseBlock;    // tile inicial en VRAM de BG0
};
```

Nuestro visor crea 2 ventanas en BG0 (total **322 tiles**, muy por debajo de los 483 tiles que ya reserva la pantalla de Movimientos):
- **`WinTemplateA` (panel derecho EV/IV):** `{bg=0, x=15, y=2, w=15, h=14, pal=6, base=0x0001}` → `120 × 112 px` (`210` tiles).
- **`WinTemplateB` (barra inferior Totales/Naturaleza/PO):** `{bg=0, x=1, y=16, w=28, h=4, pal=6, base=0x00D3}` → `224 × 32 px` (`112` tiles).

### Ciclo de vida sin fugas de memoria
1. **Al entrar (`OpenEvIvOverlay`):**
   - `RemovePageWindows()` libera los 7 buffers de ventanas existentes en el heap (~13 KB), dejando intacto `BG1` en pantalla (título, nombre, nivel y sprite).
   - `FillBgTilemapBufferRect_Palette0(0, 0, 0, 0, 30, 20)` limpia el tilemap anterior de `BG0`.
   - `AddWindow(&WinTemplateA)` y `AddWindow(&WinTemplateB)` reservan nuestras 2 ventanas y `FillWindowPixelBuffer(id, 0x11)` las rellena con blanco sólido nativo (Paleta 6, índice `1`).
   - Se dibuja todo el texto con `AddTextPrinterParameterized3(..., fontId=0, ..., speed=-1)` y al final se confirma una sola vez con `PutWindowTilemap`, `CopyWindowToVram(id, 3)` y `ScheduleBgCopyTilemapToVram(0)`.
   - Guardamos `winA` y `winB` en `gTasks[taskId].data[14..15]` (`+0x24`, `+0x26`) y cambiamos `gTasks[taskId].func = EvIvModalTask | 1`.
2. **Al salir (`EvIvModalTask` al pulsar `A` o `B`):**
   - `ClearWindowTilemap` + `RemoveWindow` en `winA` y `winB`.
   - `ScheduleBgCopyTilemapToVram(0)`.
   - `sMonSummaryScreen->state3270 = 3` + restaurar `gTasks[taskId].func = Task_HandleInput | 1`.
   - En el siguiente frame, el motor nativo dispara `Task_FlipPage`, reconstruyendo las 7 ventanas originales de la página de Habilidades (o Info en Huevos) con perfección pixel a pixel.

---

## 4. Fórmulas exactas de Tercera Generación (implementadas en ensamblador)

- **Naturaleza:** `nature = (u32)GetMonData(mon, MON_DATA_PERSONALITY=0) % 25` mediante división binaria sin signo de 32 bits (`DivMod`, inmune a PIDs `>= 0x80000000`).
- **Modificador por Naturaleza:** `gNatureStatTable[nature * 5 + idx]` (`s8` con `ldrsb`): `+1` → Rojo `{0, 5, 4}`, `-1` → Azul `{0, 9, 8}`, `0` → Oscuro `{0, 14, 10}`. Orden interno de `gNatureStatTable`: `[ATK=0, DEF=1, SPE=2, SPA=3, SPD=4]`.
- **Campos `MON_DATA_*`:**
  - EVs: `HP=26, ATK=27, DEF=28, SPE=29, SPA=30, SPD=31`.
  - IVs: `HP=39, ATK=40, DEF=41, SPE=42, SPA=43, SPD=44`.
  - `IS_EGG = 45`, `FRIENDSHIP / EGG_CYCLES = 32` (`pasos ≈ ciclos × 256`).
- **Poder Oculto (Hidden Power):**
  - Orden de bits: `HP(0), ATK(1), DEF(2), SPE(3), SPA(4), SPD(5)`.
  - `typeIdx = floor((typeBits * 15) / 63)` (`0..15`) → mapeado a `TYPE_*` saltando `NORMAL(0)` y `MYSTERY(9)`: `[1,2,3,4,5,6,7,8,10,11,12,13,14,15,16,17]`.
  - `power = floor((powBits * 40) / 63) + 30` (`30..70`).

---

## 5. Generación de parches `.ips`

- Cabecera: `PATCH` (`50 41 54 43 48`).
- Bloques de diferencia: `[offset 24-bit BE][size 16-bit BE][bytes...]`, fusionando huecos de hasta 5 bytes para compactar el archivo.
- **Protección `EOF`:** si un bloque comenzara en `0x454F46` (`"EOF"`), el offset retrocede 1 byte (`0x454F45`) e incluye el byte previo.
- Terminador: `EOF` (`45 4F 46`).
