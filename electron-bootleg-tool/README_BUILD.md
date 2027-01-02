# Murphy GBA & Bootleg Studio — Guía de Instalación, Pruebas y Compilación Portable

Aplicación de escritorio multiplataforma (Electron.js) completamente independiente, ubicada dentro de `electron-bootleg-tool/`, que integra:

- **Módulo 1 · Parcheador de ROM GBA**:
  - **Modo Emulador / Cartucho Original**: aplica los parches Gen 3 de la web (Pantalla EV/IV, Censura de Huevos, Repelente Reutilizable, Reloj de Pared Auto-RTC en Hoenn e ID Secreto en Ficha de Entrenador) en las **10 versiones de Pokémon Gen 3** (Rubí, Zafiro, Esmeralda, Rojo Fuego y Verde Hoja en Español e Inglés), manteniendo el guardado `FLASH 1M` (128 KB) y RTC nativos.
  - **Modo Cartucho Pirata / Repro (Bootleg)**: permite combinar esos mismos parches opcionales con la configuración física exacta de tu cartucho pirata:
    - **Guardado**: NOR sin pila (`Batteryless 128 KB` en `0x08FC0000` + respaldo atómico en `0x08FA0000`, silenciado de audio y protección ECC M29EW), chip `SRAM 64 KB` (`0x0E000000`, firma `SRAM_V113`) o `FLASH 1M` dedicado.
    - **Reloj interno (RTC)**: `Sin RTC / pila agotada` (elimina el aviso de pila agotada y bloquea escrituras GPIO a `0x080000C4`) o `Con RTC funcional` (conserva el RTC original).
- **Módulo 2 · Inyector de Partidas (`.sav` / `.srm` / `.dsv`)**:
  - Analiza partidas de 64 KB y 128 KB (recortando automáticamente pies de 122 bytes de DeSmuME `.dsv` y validando sectores Pokémon Gen 3 `0x08012025`), advierte si el archivo está vacío o tiene tamaño inusual, inyecta la partida en el offset NOR detectado de la ROM (ej. `0x00FC0000`), limpia el banco de respaldo (`0x00FA0000`) con `0xFF` y exporta un nuevo `.gba` listo para grabar sin sobrescribir la ROM original.

---

## 1. Requisitos previos en tu PC

- **Node.js 18 LTS o 20 LTS** (incluye `npm`). Puedes verificar con:
  ```bash
  node -v
  npm -v
  ```
- **Mantén la carpeta `electron-bootleg-tool/` dentro de la raíz del repositorio** al ejecutar `npm run bundle:engines`, `npm start` o `npm run dist:*`, porque el script `scripts/bundle-engines.js` lee en modo solo lectura los motores de `../src/lib/` para compilar `src/core/webEngines.bundle.cjs` (una vez generado el `.exe` / `.AppImage` / `.dmg`, el ejecutable es 100% autocontenido y puedes moverlo a cualquier carpeta o PC).

---

## 2. Instalar dependencias

Abre una terminal en la raíz del repositorio y entra a la carpeta `electron-bootleg-tool`:

```bash
cd electron-bootleg-tool
npm install
```

> Esto instalará `electron`, `electron-builder` y `esbuild` únicamente dentro de `electron-bootleg-tool/node_modules/` sin tocar el proyecto principal.

---

## 3. Ejecutar y probar en modo desarrollo

Para iniciar la aplicación en modo normal (compila automáticamente `webEngines.bundle.cjs` antes de abrir Electron):

```bash
npm start
```

Si quieres abrirla con **DevTools** para depuración:

```bash
npm run dev
```

### Checklist rápido de validación en local

1. **Módulo 1 — Modo Emulador / Cartucho Original**:
   - Carga una ROM limpia (ej. Esmeralda ES `BPES` o Rubí ES `AXVS`).
   - Verifica el diagnóstico rápido (Game ID, tamaño, `FLASH1M_V103` / `FLASH1M_V102`, cabecera válida y badges `Listo`).
   - Deja seleccionado **Emulador / Cartucho Original**, marca los parches deseados y pulsa **Parchear y Guardar .GBA...**.
   - Comprueba que se guarda en un archivo nuevo (sin sobrescribir el original) y abre el `.gba` en mGBA para verificar pantalla EV/IV, Repelente y SID.
2. **Módulo 1 — Modo Cartucho Pirata / Repro (Bootleg)**:
   - Selecciona **Cartucho Pirata / Repro (Bootleg)**.
   - Prueba el perfil rápido **Sin pila ni RTC (NOR 128 KB + No-RTC)** y exporta la ROM.
   - Verifica en el log que muestra el banco NOR (`0x00FC0000`) y el respaldo atómico (`0x00FA0000`), y que al abrir en emulador o grabar en tu cartucho físico no sale el aviso de pila agotada y guarda correctamente.
   - (Opcional) Prueba también **Con chip SRAM 64 KB + Sin RTC** y verifica en el log la firma actualizada `SRAM_V113`.
3. **Módulo 2 — Inyector de Partidas (`.sav` / `.dsv`)**:
   - Carga la ROM `.gba` generada en modo **NOR sin pila** (verifica que detecta automáticamente el driver Batteryless y el offset `0x00FC0000`).
   - Carga un `.sav` de 128 KB, uno de 64 KB o un `.dsv` de DeSmuME y comprueba la detección de sectores Gen 3 y ranura activa (Slot A/B).
   - Prueba también un archivo vacío (todo `0x00` o `0xFF`) para confirmar que aparece la advertencia y bloquea la inyección por seguridad.
   - Exporta el nuevo `.gba` con partida inyectada y comprueba que al arrancar carga directamente tu partida.

---

## 4. Generar el ejecutable portable de Windows (`.exe`)

Desde `electron-bootleg-tool/`:

```bash
npm run dist:win
```

Este comando:
1. Empaqueta los motores Gen 3 + Batteryless en `src/core/webEngines.bundle.cjs`.
2. Compila un ejecutable **portable** de Windows x64 (sin instalador) usando `electron-builder`.

### Ruta exacta del `.exe` generado

```text
electron-bootleg-tool/dist/Murphy-GBA-Bootleg-Studio-1.0.0-Portable.exe
```

Puedes copiar ese único `.exe` a una memoria USB o a cualquier PC con Windows y ejecutarlo directamente sin instalar Node.js ni dependencias.

---

## 5. Empaquetar para Linux y macOS

Desde `electron-bootleg-tool/`:

- **Linux (AppImage x64)** — ejecutar en Linux:
  ```bash
  npm run dist:linux
  ```
  Salida:
  ```text
  electron-bootleg-tool/dist/Murphy-GBA-Bootleg-Studio-1.0.0-x86_64.AppImage
  ```

- **macOS (DMG)** — ejecutar en macOS:
  ```bash
  npm run dist:mac
  ```
  Salida:
  ```text
  electron-bootleg-tool/dist/Murphy-GBA-Bootleg-Studio-1.0.0-<arch>.dmg
  ```

---

## 6. Referencia rápida de offsets binarios (por si deseas ajustarlos)

- **Cabecera GBA**: `src/core/romAnalyzer.js` (`0x00A0` título, `0x00AC` Game ID, `0x00B0` Maker, `0x00BC` versión, `0x00BD` checksum).
- **Banco de guardado NOR Batteryless**: `0x00FC0000` (128 KB) y respaldo atómico `0x00FA0000` (128 KB) en ROMs de 16 MB (`detectBatterylessSaveLayout` en `src/core/romAnalyzer.js` y `injectSaveIntoRom` en `src/core/saveInjector.js`).
- **Parche SRAM 64 KB**: `src/core/sramPatcher.js` (bus 8-bit `0x0E000000`, máscara de 16 sectores y firma `SRAM_V113`).
- **Parche No-RTC Hoenn**: `src/core/noRtcPatcher.js` (`RtcGetErrorStatus` -> retorna `0`, `RtcInit` -> fija `sErrorStatus = 1` sin escrituras GPIO `0x080000C4`).
