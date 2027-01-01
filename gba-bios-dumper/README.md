# GBA BIOS Dumper (`gba-bios-dumper.gba`) — Guía Completa Paso a Paso

Herramienta homebrew independiente en C + ensamblador ARM7TDMI para extraer los **16 KB exactos (`16,384 bytes`) de la BIOS auténtica de Game Boy Advance** desde una **GBA real** o una **Nintendo DS / DS Lite** (en modo GBA), compatible tanto con flashcarts como con **cartuchos pirata sin pila (*batteryless*)** como la placa **`AGB-E05-01` (`JS28F128M29EWL` / M29EW)**.

---

## ¿Qué hace `gba-bios-dumper.gba` en pantalla?

1. **Selector de modo (`L` / `R` o Cruceta `IZQ` / `DER`):**
   - **`SRAM 0x0E000000 (.sav)`**: para flashcarts GBA (EZ-Flash, SuperCard, EverDrive) o cartuchos con **FRAM / pila interna**.
   - **`FLASH NOR (SIN PILA)`**: para **cartuchos pirata sin pila** (como `JS28F128M29EWL` / `M29EW`, Spansion, Macronix, SST o Intel `28F`). Borra y graba la BIOS directamente en el sector `0x08020000` de la propia memoria Flash NOR del cartucho ejecutándose desde **IWRAM**, de modo que **la BIOS NO se borra al apagar la consola**.
2. **Pulsar `A` para iniciar:**
   - **0% → 50%:** Extrae los `16,384 bytes` de la BIOS protegida mediante **`SWI 0x1F` (`MidiKey2Freq`)**.
   - **Validación:** Compara la suma de 32 bits contra **`SWI 0x0D` (`BiosChecksum`)** (`0xBAAE187F` en GBA / `0xBAAE1880` en DS y DS Lite). Si no coincide, detiene el proceso y avisa en rojo.
   - **50% → 100%:** Guarda en SRAM o Flash NOR y **verifica byte a byte** leyendo de vuelta, mostrando **`EXITO! GUARDADO AL 100%`** (verde) o el error exacto (rojo).

---

## Proceso completo para sacar `bios.bin` en DS Lite + R4 + Cartucho Pirata sin pila

> **Nota de hardware:** Al encender un juego en modo GBA desde el Slot-2, la Nintendo DS Lite desactiva físicamente el Slot-1 (R4). Por eso el proceso usa **`murphy-gba-flasher.nds`** (desde la R4) y **`gba-bios-dumper.gba`** (desde el Slot-2) en 6 pasos simples:

### Paso 1 — Descargar los 2 archivos desde GitHub Actions
1. Entra a tu repositorio en GitHub → pestaña **Actions**.
2. Ejecuta/abre **`Build GBA BIOS Dumper (.gba)`** y descarga el artefacto **`gba-bios-dumper-rom`** (`gba-bios-dumper.gba`, exactamente `256 KB`).
3. Ejecuta/abre **`Build Murphy Games Slot-2 GBA Flasher (.nds)`** y descarga el artefacto **`murphy-gba-flasher-nds`** (`murphy-gba-flasher.nds`).
4. Copia **ambos archivos** (`murphy-gba-flasher.nds` y `gba-bios-dumper.gba`) a la microSD de tu **R4**.

### Paso 2 — Grabar `gba-bios-dumper.gba` en tu cartucho pirata Slot-2
1. Inserta la **R4** en el Slot-1 y tu **cartucho pirata GBA** (`JS28F128M29EWL` / `AGB-E05-01` u otro NOR) en el Slot-2 de la **DS Lite**.
2. Enciende la DS Lite, abre la R4 y ejecuta **`murphy-gba-flasher.nds`**.
3. En la pantalla superior confirma que diga **`DETECTADO (GRABABLE)`** y muestre tu chip (`JS28F128M29EWL / M29EW`).
4. En la pestaña **`GRABAR`**, selecciona **`gba-bios-dumper.gba`**, pulsa **`A`** y confirma con **`A`**. Tardará solo unos segundos porque pesa 256 KB.
5. Cuando muestre **`EXITO! ROM GRABADA AL 100%`**, apaga la DS Lite.

### Paso 3 — Extraer la BIOS en modo GBA (sin perderla al apagar)
1. Saca temporalmente la R4 (o entra al menú principal de la DS Lite y elige **Iniciar juego de Game Boy Advance**).
2. Se abrirá la pantalla de **`GBA BIOS DUMPER`**.
3. Pulsa **`L` / `R`** o **Cruceta `IZQ` / `DER`** hasta seleccionar **`FLASH NOR (SIN PILA)`**.
   *(Solo deja `SRAM 0x0E000000 (.sav)` si tu cartucho tiene pila real o es una flashcart).*
4. Pulsa **`A`** y espera a que muestre **`EXITO! GUARDADO AL 100%`** y **`SUM:BAAE1880 (DS/LITE)`** (o `BAAE187F` en GBA).
5. Apaga la consola. La BIOS ya quedó grabada de forma permanente dentro del sector `0x08020000` del cartucho.

### Paso 4 — Volcar el archivo a la microSD de tu R4
1. Vuelve a insertar la **R4** en el Slot-1 (dejando el cartucho GBA en el Slot-2) y abre **`murphy-gba-flasher.nds`**.
2. Cambia a la pestaña **`VOLCAR`** (con **`R`** o tocando la pestaña).
3. Elige **`Volcar ROM 256 KB (BIOS Dumper)`** y pulsa **`A`**.
   *(Si usaste modo SRAM en vez de Flash NOR, ve a la pestaña **`SAVES`** → **`Respaldar SRAM -> sd:/GBA_SAVES/`**).*
4. Al llegar al **100%**, se habrá creado **`sd:/GBA_DUMPS/BIOS_DUMP_256K.gba`** en tu microSD.

### Paso 5 — Convertir el volcado a `bios.bin` en tu PC
1. Conecta la microSD de tu R4 a tu PC.
2. Ejecuta el conversor incluido (no requiere instalar paquetes de npm, solo Node.js):
```bash
node gba-bios-dumper/tools/sav-to-bios.mjs ruta/a/BIOS_DUMP_256K.gba bios.bin
# (Si usaste modo SRAM .sav, pasa el .sav en su lugar — el script lo detecta automáticamente)
```
3. El script verificará automáticamente la cabecera `"GBABIOSDUMP1"`, el **CRC32**, el **checksum `0xBAAE1880` / `0xBAAE187F`** y el **SHA-256 oficial de Nintendo**, generando el archivo **`bios.bin`** exacto de **`16,384 bytes`**.

### Paso 6 — Instalar `bios.bin` en la R4 (TWiLight Menu++ / GBARunner2)
1. Copia **`bios.bin`** en `/_gba/bios.bin` (o en la raíz `/bios.bin`) de la microSD de tu R4.
2. Ya puedes volver a grabar tu ROM de Pokémon parcheada (*Opción 2: Cartucho pirata sin pila*) en ese mismo cartucho Slot-2 usando **`murphy-gba-flasher.nds`**!

---

## Compilar `gba-bios-dumper.gba` manualmente en PC (opcional)

Solo necesitas **`arm-none-eabi-gcc`** y **Python 3**:

### Linux (Ubuntu / Debian)
```bash
sudo apt update && sudo apt install -y gcc-arm-none-eabi binutils-arm-none-eabi make python3
cd gba-bios-dumper
make
```

### macOS (Homebrew)
```bash
brew install --cask gcc-arm-embedded
cd gba-bios-dumper
make
```

### Windows (PowerShell / MSYS2 con Arm GNU Toolchain y Python 3 en `PATH`)
```powershell
cd gba-bios-dumper
arm-none-eabi-as -mcpu=arm7tdmi -mthumb-interwork src/crt0.s -o build_crt0.o
arm-none-eabi-gcc -mcpu=arm7tdmi -mthumb -mthumb-interwork -O2 -Wall -Wextra -Werror -ffreestanding -fno-builtin -c src/main.c -o build_main.o
arm-none-eabi-gcc -mcpu=arm7tdmi -marm -mthumb-interwork -O2 -Wall -Wextra -Werror -ffreestanding -fno-builtin -mlong-calls -c src/nor_flash.c -o build_nor.o
arm-none-eabi-gcc -mcpu=arm7tdmi -mthumb-interwork -nostartfiles -T gba.ld -Wl,--gc-sections build_crt0.o build_main.o build_nor.o -lgcc -o gba-bios-dumper.elf
arm-none-eabi-objcopy -O binary gba-bios-dumper.elf gba-bios-dumper.gba
python tools/fix_gba_header.py gba-bios-dumper.gba
```
