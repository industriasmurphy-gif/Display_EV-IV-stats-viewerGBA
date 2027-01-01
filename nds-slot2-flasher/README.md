# Murphy Games · GBA Slot-2 Flasher (`murphy-gba-flasher.nds`)

Aplicación homebrew para **Nintendo DS / DS Lite** (ejecutada desde una **R4** o flashcart Slot-1 con soporte DLDI) diseñada con la interfaz oficial de **Murphy Games** para grabar, volcar y gestionar cartuchos pirata/repro de Game Boy Advance conectados en el **Slot-2**.

Probada y configurada específicamente para placas como **`AGB-E05-01` con memoria `JS28F128M29EWL` (Micron M29EW 16 MB, sectores uniformes de 128 KB)**, además de cartuchos con chips **Spansion S29GL**, **Macronix MX29GL**, **SST** e **Intel / Sharp 28F**.

---

## Módulos incluidos (Pantalla táctil + Botones físicos)

1. **`GRABAR`:** Explora carpetas y archivos `.gba` de la microSD de tu R4 y los graba en el cartucho del Slot-2 usando programación acelerada por búfer (`32 palabras = 64 B` en `M29EW`), con borrado automático de sectores y verificación byte a byte al 100%.
2. **`VOLCAR`:** Extrae la ROM del cartucho Slot-2 hacia `sd:/GBA_DUMPS/`:
   - **`Volcar ROM 16 MB`**: ideal para respaldar tus juegos de Pokémon (incluyendo el guardado integrado sin pila en los últimos 128 KB).
   - **`Volcar ROM 256 KB (BIOS Dumper)`**: extrae directamente el volcado de `gba-bios-dumper.gba` en segundos para generar tu `bios.bin` en PC sin necesitar herramientas externas.
3. **`SAVES`:** Respalda y restaura archivos `.sav` de 64 KB desde la SRAM del Slot-2 (`0x0A000000`) hacia `sd:/GBA_SAVES/`.
4. **`BORRAR`:** Limpia únicamente los últimos 256 KB de guardado NOR (`0x08FC0000..0x08FFFFFF`) para empezar una partida nueva sin regrabar toda la ROM, o limpia el Sector 0.
5. **`INFO`:** Muestra el ID JEDEC exacto, protocolo detectado, geometría CFI (capacidad, tamaño de sector y búfer de escritura) y guía rápida.

---

## Descargar `murphy-gba-flasher.nds` desde GitHub Actions (sin instalar nada)

1. Abre tu repositorio en GitHub y entra a la pestaña **Actions**.
2. Selecciona el workflow **`Build Murphy Games Slot-2 GBA Flasher (.nds)`**.
3. Si aún no se ejecutó automáticamente, pulsa **`Run workflow`**.
4. Al terminar (~30 segundos), descarga el artefacto **`murphy-gba-flasher-nds`** y copia **`murphy-gba-flasher.nds`** a la microSD de tu R4.

---

## Compilar en tu PC (con devkitPro / devkitARM)

```bash
cd nds-slot2-flasher
make
```
El archivo generado será `murphy-gba-flasher.nds` con el icono oficial 32×32 de **Murphy Games (`MG`)**.

---

## Cómo grabar tu ROM Pokémon parcheada en un cartucho pirata sin pila

1. En el parcheador web, parchea tu ROM de Pokémon Gen 3 normalmente y pulsa el **segundo botón de descarga**:
   - **`Descargar ROM lista para cartucho pirata sin pila (.gba)`** (`*_BATTERYLESS_REPRO.gba`).
2. Copia ese archivo `.gba` a la microSD de tu **R4**.
3. Inserta tu cartucho repro GBA (`JS28F128M29EWL` / `AGB-E05-01` u otro NOR compatible) en el **Slot-2** de tu **Nintendo DS Lite** y abre **`murphy-gba-flasher.nds`** desde la R4.
4. Verifica en la pantalla superior que aparezca **`DETECTADO (GRABABLE)`** y **`JS28F128M29EWL / M29EW | 16MB | Sec:128K`**.
5. En la pestaña **`GRABAR`**, selecciona tu ROM `*_BATTERYLESS_REPRO.gba`, pulsa **`A`** (o tócala dos veces) y confirma con **`A`**.
6. Espera a que llegue al **100%** y muestre **`EXITO! ROM GRABADA AL 100%`**.
7. Apaga la DS Lite, inicia el juego en modo GBA (o en una Game Boy Advance real) y guarda la partida normalmente desde el menú del juego.
