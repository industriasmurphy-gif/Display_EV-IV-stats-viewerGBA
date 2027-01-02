# GBA BIOS Dumper v2.0 (`gba-bios-dumper.gba`) — Guía Completa Paso a Paso

> **Estado:** 🧪 **BETA (`v2.0`)** — Funcional con verificación `SWI 0x0D` + `CRC32` y soporte universal de guardado; pendiente de validación adicional en todos los modelos de cartuchos físicos.

Herramienta homebrew independiente en C + ensamblador ARM7TDMI para extraer los **16 KB exactos (`16,384 bytes`) de la BIOS auténtica de Game Boy Advance** desde una **Nintendo DS / DS Lite (en modo GBA nativo desde Slot-2)** o desde una **Game Boy Advance / SP / Micro**.

---

## ¿Qué incluye la versión `v2.0`?

1. **Interfaz clásica estilo Pokémon (Cruceta `Arriba/Abajo` + botón `A` / `B`):**
   - **`GUARDAR BIOS`**: ejecuta el flujo completo mostrando estados claros en pantalla:
     - `Leyendo BIOS (16 KB)...` (extracción segura mediante `SWI 0x1F MidiKey2Freq` y validación bit a bit contra `SWI 0x0D BiosChecksum`).
     - `Detectando tipo guardado..` (auto-detección sin configuración manual).
     - `Guardando BIOS en cartucho` (escritura y verificación byte a byte).
     - **`!BIOS guardada con exito!`** + **`CRC32`**, consola detectada (`DS Lite` `0xBAAE1880` o `GBA` `0xBAAE187F`) y tipo de memoria utilizada.
   - **`INFO / CHECKSUM`**: inspecciona sin escribir la BIOS y el hardware del cartucho, mostrando consola, `CRC32`, checksum `SWI 0x0D` y chip/protocolo detectado.
2. **Detección automática de guardado (compatible con originales, flashcarts y piratas):**
   - **Cartuchos originales / con chip GBA Flash (`512K` / `1M` en `0x0E000000`)**: Macronix, Sanyo, SST, Panasonic y Atmel (graba los 16 KB RAW en `0x0000` + copia firmada `GBABIOSDUMP1 v2` en `0x4000`).
   - **Cartuchos pirata / repro sin pila (*Batteryless NOR Flash* en `0x08020000`)**: soporta **6 protocolos** incluyendo **Spansion S29GL / 227E D0/D1-swapped (`0xA9/0x56`)**, **`JS28F128M29EWL` / `M29EW` (`0x0AAA/0x0555` y `0x0AAA/0x0554`)**, AMD `0x0555/0x02AA`, SST `0x5555/0x2AAA` e Intel/Sharp `28F`, ejecutándose desde **IWRAM** con firma `GBABIOSDUMP1 v2` (si además hay SRAM presente, crea espejo automático).
   - **Flashcarts / FRAM / SRAM (`0x0E000000`)**: grabación directa 8-bit verificada byte a byte.

---

## Flujo completo: obtener `gba_bios.bin` desde Nintendo DS Lite + R4 + Cartucho GBA

> **Contexto de hardware:** Al arrancar un cartucho GBA en el Slot-2 de una Nintendo DS Lite, la consola desactiva físicamente el Slot-1 (R4) y entra en modo GBA nativo. Por eso `gba-bios-dumper.gba` guarda la BIOS dentro del propio cartucho GBA y luego la extraes con `murphy-gba-flasher.nds v2.4`.

### Paso 1 — Descargar los binarios desde GitHub Actions
1. Entra a tu repositorio en GitHub → pestaña **Actions**.
2. Descarga **`gba-bios-dumper.gba`** (`v2.0`, `256 KB`) desde **`Build GBA BIOS Dumper (.gba)`**.
3. Descarga **`murphy-gba-flasher.nds`** (`v2.4`) desde **`Build Murphy Games Slot-2 GBA Flasher (.nds)`**.
4. Copia `murphy-gba-flasher.nds` a tu R4 y `gba-bios-dumper.gba` dentro de **`/murphysync/ROM/`** en la microSD.

### Paso 2 — Grabar `gba-bios-dumper.gba` en tu cartucho Slot-2
1. Inserta tu R4 (Slot-1) y tu cartucho pirata GBA (Slot-2) en la **DS Lite**.
2. Abre **`murphy-gba-flasher.nds v2.4`** y en **Grabar** selecciona `/murphysync/ROM/gba-bios-dumper.gba`.
3. Al llegar al 100%, reinicia o apaga la consola.

### Paso 3 — Volcar la BIOS en modo GBA nativo
1. Enciende la **DS Lite** en modo **Juego de Game Boy Advance (Slot-2)**.
2. En la ventana estilo Pokémon de **`GBA BIOS DUMPER v2.0`**, selecciona **`GUARDAR BIOS`** y pulsa **`A`**.
3. Espera los mensajes en pantalla hasta ver **`!BIOS guardada con exito!`** junto con tu **`CRC32`** y `(DS Lite)` o `(GBA)`.
4. Apaga la consola. La BIOS queda guardada de forma segura en tu cartucho.

### Paso 4 — Extraer el volcado a la microSD de tu R4
1. Vuelve a arrancar **`murphy-gba-flasher.nds v2.4`** desde la R4 (con el cartucho GBA en el Slot-2).
2. Entra al módulo **Extraer**:
   - Si tu cartucho es **pirata sin pila (NOR)**, extrae la **ROM `.gba`** a `/murphysync/DUMPS/`.
   - Si usaste **SRAM / FRAM / GBA Flash**, extrae el **Save `.sav`** a `/murphysync/SAVES/`.

### Paso 5 — Generar `gba_bios.bin` (16 KB) en tu PC
Tienes dos formas oficiales de extraer y verificar `gba_bios.bin`:

- **Opción A — Con interfaz gráfica (Murphy GBA Studio `v1.1.0`):**
  Abre `electron-bootleg-tool` → **Módulo 03 · Extractor BIOS GBA**, selecciona tu `.gba` o `.sav` y pulsa **Extraer y Guardar `gba_bios.bin` (16 KB)**.
- **Opción B — Desde consola (solo Node.js, sin instalar nada):**
  ```bash
  node gba-bios-dumper/tools/sav-to-bios.mjs ruta/al/volcado.gba gba_bios.bin
  # También acepta directamente un archivo .sav
  ```

Ambas herramientas validan automáticamente la cabecera **`GBABIOSDUMP1`**, el **`CRC32`**, el checksum **`SWI 0x0D` (`0xBAAE1880` / `0xBAAE187F`)** y el **SHA-256 oficial de Nintendo**, generando el archivo exacto **`gba_bios.bin`** de **`16,384 bytes`**.

---

## Compilar `gba-bios-dumper.gba` localmente (opcional)

Requiere `arm-none-eabi-gcc` y `python3`:

```bash
cd gba-bios-dumper
make clean && make
```
