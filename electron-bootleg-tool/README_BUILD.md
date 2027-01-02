# Murphy GBA & Bootleg Studio (`v1.1.0`) — Guía de Instalación, Pruebas y Compilación Portable

> **Estado:** 🧪 **BETA (`v1.1.0`)** — Aplicación de escritorio multiplataforma (Electron.js) en pruebas locales, construida sobre los **motores de parcheo Gen 3 y Bootleg NOR `v2.4` (✅ Estables)**.

Aplicación de escritorio completamente independiente dentro de `electron-bootleg-tool/`, con **3 módulos**:

1. **Módulo 01 · Parcheador de ROM GBA** *(Motores `v2.4` ✅ Estables · SID 🧪 Beta)*:
   - **Modo Emulador / Cartucho Original**: aplica los parches Gen 3 de la web (Pantalla EV/IV + Naturalezas, Censura de Huevos, Repelente Reutilizable, Reloj Auto-RTC en Hoenn e ID Secreto `Beta`) en las **10 versiones de Pokémon Gen 3** (Rubí, Zafiro, Esmeralda, Rojo Fuego y Verde Hoja ES/EN), manteniendo `FLASH 1M` (128 KB) y RTC nativos.
   - **Modo Cartucho Pirata / Repro (Bootleg)**: combina los parches elegidos con la configuración física exacta de tu cartucho:
     - **Guardado**: NOR sin pila (`Batteryless 128 KB` en `0x08FC0000` + respaldo atómico `0x08FA0000`, compatible con `Spansion 227E SWP`, `M29EW`, `Macronix`, `Intel 28F`), `SRAM 64 KB` (`0x0E000000` / `SRAM_V113`) o `FLASH 1M` dedicado.
     - **Reloj (RTC)**: `Sin RTC / pila agotada` (bloquea escrituras GPIO `0x080000C4` y elimina el aviso de pila agotada) o `Con RTC funcional`.
2. **Módulo 02 · Inyector de Partidas (`.sav` / `.srm` / `.dsv`)** *(🧪 Beta)*:
   - Analiza partidas de 64 KB y 128 KB (recorta pies DeSmuME `.dsv` y valida sectores Gen 3 `0x08012025`), inyecta en el offset NOR detectado (`0x00FC0000`), limpia el respaldo atómico (`0x00FA0000`) con `0xFF` y exporta un nuevo `.gba` sin sobrescribir tu ROM original.
3. **Módulo 03 · Extractor de BIOS GBA (`gba_bios.bin`)** *(🧪 Beta — Nuevo en `v1.1.0`)*:
   - Recibe el volcado `.gba` (cartucho pirata NOR sin pila) o `.sav` (SRAM / Flash) generado por **`gba-bios-dumper.gba v2.0`**, valida la firma **`GBABIOSDUMP1`**, el **`CRC32`**, el checksum **`SWI 0x0D` (`0xBAAE1880` DS Lite / `0xBAAE187F` GBA)** y el **SHA-256 oficial de Nintendo**, y exporta el archivo exacto **`gba_bios.bin`** de **`16,384 bytes`**.

---

## 1. Requisitos previos en tu PC

- **Node.js 20 LTS o 22 LTS** *(recomendado para Electron)*.
  - *Nota si usas Node.js 24/26+ (npm v11+)*: npm puede bloquear scripts post-install de Electron por defecto. Si al ejecutar `npm run dev` aparece `Electron failed to install correctly`, ejecuta una vez:
    ```bash
    node node_modules/electron/install.js
    ```
    o instala permitiendo scripts en `electron-bootleg-tool/`:
    ```bash
    Remove-Item -Recurse -Force node_modules\electron
    npm install --ignore-scripts=false
    ```
- **Mantén `electron-bootleg-tool/` dentro de la raíz del repositorio** al ejecutar `npm run bundle:engines`, `npm start` o `npm run dist:*`, ya que `scripts/bundle-engines.js` empaqueta los motores de `../src/lib/` en `src/core/webEngines.bundle.cjs` en modo solo lectura.

---

## 2. Instalar dependencias

```bash
cd electron-bootleg-tool
npm install
```

---

## 3. Ejecutar y probar en modo desarrollo

```bash
npm start
# o con DevTools:
npm run dev
```

---

## 4. Compilar ejecutables portables (`v1.1.0`)

- **Windows Portable (`.exe`)**:
  ```bash
  npm run dist:win
  ```
  Salida: `electron-bootleg-tool/dist/Murphy-GBA-Bootleg-Studio-1.1.0-Portable.exe`

- **Linux (`.AppImage`)**:
  ```bash
  npm run dist:linux
  ```
  Salida: `electron-bootleg-tool/dist/Murphy-GBA-Bootleg-Studio-1.1.0-x86_64.AppImage`

- **macOS (`.dmg`)**:
  ```bash
  npm run dist:mac
  ```
  Salida: `electron-bootleg-tool/dist/Murphy-GBA-Bootleg-Studio-1.1.0-<arch>.dmg`
