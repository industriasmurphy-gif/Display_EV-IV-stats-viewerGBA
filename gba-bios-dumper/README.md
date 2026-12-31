# GBA BIOS Dumper (`gba-bios-dumper.gba`)

Herramienta homebrew independiente en C + ensamblador ARM7TDMI para extraer los **16 KB exactos (`16,384 bytes`) de la BIOS auténtica de Game Boy Advance** desde una **GBA real** o una **Nintendo DS / DS Lite** (en modo GBA).

---

## ¿Qué hace en pantalla?

1. **Selector de modo (`L` / `R` o Cruceta `IZQ` / `DER`):**
   - **`SRAM 0x0E000000 (.sav)`**: para flashcarts GBA (EZ-Flash, SuperCard, EverDrive) o cartuchos con **FRAM / pila interna**.
   - **`FLASH NOR (SIN PILA)`**: para **cartuchos pirata sin pila (*batteryless*)** — borra y escribe el sector `0x08020000` de la memoria Flash NOR del propio cartucho ejecutándose desde **IWRAM**, de modo que **la BIOS no se borra al apagar la consola**.
2. **Pulsar `A` para iniciar:**
   - **0% → 50%:** Extrae los `16,384 bytes` de la BIOS protegida usando la llamada de hardware **`SWI 0x1F` (`MidiKey2Freq`)**.
   - **Validación:** Compara la suma de 32 bits de los bytes extraídos contra **`SWI 0x0D` (`BiosChecksum`)** (`0xBAAE187F` en GBA / `0xBAAE1880` en DS y DS Lite). Si no coincide, detiene el proceso y avisa en rojo.
   - **50% → 100%:** Guarda en SRAM o Flash NOR y **verifica byte a byte** leyendo de vuelta, mostrando **`EXITO! GUARDADO AL 100%`** (en verde) o el **error exacto** (en rojo).

---

## Opción 1: Descargar `gba-bios-dumper.gba` desde GitHub Actions (sin instalar nada)

1. Abre tu repositorio en GitHub y entra a la pestaña **Actions**.
2. Selecciona el workflow **`Build GBA BIOS Dumper (.gba)`**.
3. Si aún no se ha ejecutado, pulsa **`Run workflow`**.
4. Al terminar (~15 segundos), entra a la ejecución y descarga el archivo **`gba-bios-dumper-rom`** en la sección **Artifacts** (dentro viene `gba-bios-dumper.gba` ya listo con logo Nintendo y checksum válidos).

---

## Opción 2: Compilar `gba-bios-dumper.gba` en tu PC

Solo necesitas **`arm-none-eabi-gcc`** y **Python 3** (no hace falta instalar devkitPro completo):

### En Linux (Ubuntu / Debian)
```bash
sudo apt update && sudo apt install -y gcc-arm-none-eabi binutils-arm-none-eabi make python3
cd gba-bios-dumper
make
```

### En Windows (MSYS2 o Arm GNU Toolchain)
1. Instala **Arm GNU Toolchain (`arm-none-eabi`)** y **Python 3** (añadiendo ambos al `PATH`).
2. En PowerShell o terminal MSYS2 dentro de `gba-bios-dumper/`:
```powershell
arm-none-eabi-as -mcpu=arm7tdmi -mthumb-interwork src/crt0.s -o build_crt0.o
arm-none-eabi-gcc -mcpu=arm7tdmi -mthumb -mthumb-interwork -O2 -Wall -Wextra -Werror -ffreestanding -fno-builtin -c src/main.c -o build_main.o
arm-none-eabi-gcc -mcpu=arm7tdmi -marm -mthumb-interwork -O2 -Wall -Wextra -Werror -ffreestanding -fno-builtin -mlong-calls -c src/nor_flash.c -o build_nor.o
arm-none-eabi-gcc -mcpu=arm7tdmi -mthumb-interwork -nostartfiles -T gba.ld -Wl,--gc-sections build_crt0.o build_main.o build_nor.o -lgcc -o gba-bios-dumper.elf
arm-none-eabi-objcopy -O binary gba-bios-dumper.elf gba-bios-dumper.gba
python tools/fix_gba_header.py gba-bios-dumper.gba
```

### En macOS (Homebrew)
```bash
brew install --cask gcc-arm-embedded
cd gba-bios-dumper
make
```

El archivo final **`gba-bios-dumper.gba`** pesa exactamente **256 KB** (`262,144 bytes`).

---

## Cómo sacar el `bios.bin` en una Nintendo DS Lite + R4

> **Nota de hardware:** Al arrancar un `.gba` en modo GBA, la DS Lite bloquea físicamente el Slot-1 (R4). Por eso el volcado se hace en dos pasos cortos:

1. **Graba `gba-bios-dumper.gba`** en tu cartucho GBA (Slot-2) y ejecútalo en tu DS Lite en modo GBA.
2. Elige el modo con **`L`/`R` o `IZQ`/`DER`**:
   - Si tu cartucho tiene pila, FRAM o es una flashcart: deja **`SRAM 0x0E000000 (.sav)`**.
   - Si es un **cartucho pirata sin pila**: cambia a **`FLASH NOR (SIN PILA)`**.
3. Pulsa **`A`** y espera a que muestre **`EXITO! GUARDADO AL 100%`** y **`SUM:BAAE1880 (DS/LITE)`** (o `BAAE187F` en GBA). Apaga la consola.
4. Enciende la DS Lite entrando a tu **R4 (Slot-1)** con el cartucho GBA aún puesto en el Slot-2 y abre **`GBA Backup Tool`**:
   - Si usaste **SRAM**: elige **Backup Save** → guardará un archivo `.sav` en la microSD de tu R4.
   - Si usaste **FLASH NOR (SIN PILA)**: elige **Backup ROM** → guardará un archivo `.gba` en la microSD de tu R4.
5. En tu PC, convierte ese archivo a **`bios.bin`** (el script detecta automáticamente si es `.sav` o volcado Flash NOR y verifica los hashes oficiales):
```bash
node gba-bios-dumper/tools/sav-to-bios.mjs ruta/al/archivo.sav bios.bin
# o si usaste modo Flash NOR sin pila:
node gba-bios-dumper/tools/sav-to-bios.mjs ruta/al/volcado.gba bios.bin
```
6. Copia el **`bios.bin`** resultante (exactamente `16,384 bytes`) a `/_gba/bios.bin` en la microSD de tu R4.
