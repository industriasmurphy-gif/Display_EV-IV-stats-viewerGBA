# Pokémon Gen 3 EV-IV Patcher & GBA Hardware Ecosystem (`v2.4`)

[![Web Patcher v2.4](https://img.shields.io/badge/Web%20Patcher-v2.4%20STABLE-10B981?style=for-the-badge)](https://industriasmurphy-gif.github.io/Display_EV-IV-stats-viewerGBA/)
[![NDS Flasher v2.4](https://img.shields.io/badge/NDS%20Flasher-v2.4%20STABLE%20(DSL)-0EA5E9?style=for-the-badge)](./nds-slot2-flasher/README.md)
[![BIOS Dumper v2.0](https://img.shields.io/badge/BIOS%20Dumper-v2.0%20BETA-F59E0B?style=for-the-badge)](./gba-bios-dumper/README.md)
[![Desktop Studio v1.1](https://img.shields.io/badge/Desktop%20Studio-v1.1.0%20BETA-8B5CF6?style=for-the-badge)](./electron-bootleg-tool/README_BUILD.md)
[![GBA ROMs](https://img.shields.io/badge/GBA-10%20ROMs%20Active%20(R%2FS%2FE%2FLG%2FFR)-10B981?style=for-the-badge)](#versiones-verificadas-crc32)

> 🌐 **Idioma / Language:** [**🇪🇸 Español**](#español) · [**🇬🇧 English**](#english)  
> 🚀 **Aplicación Web en línea / Live Web App:** **https://industriasmurphy-gif.github.io/Display_EV-IV-stats-viewerGBA/**

---

<a id="español"></a>

## 🇪🇸 Español

Suite **100 % local** para mejorar y gestionar **ROMs base limpias de Pokémon Generación 3 (GBA)** tanto en **emuladores y cartuchos originales** como en **cartuchos pirata / repro sin pila (NOR Flash)**, acompañada de herramientas dedicadas para **Nintendo DS / DS Lite / DSi** y escritorio.

---

### 📦 Ecosistema, Versiones y Estado Real (Estable vs Beta)

> **Criterio de estado:** Todo lo marcado como **✅ ESTABLE** ha sido verificado en pruebas reales de hardware y/o emulador completo; lo marcado como **🧪 BETA** es funcional pero continúa en fase de pruebas adicionales en hardware real.

| Aplicación / Módulo | Versión | Estado | Qué incluye y cobertura probada | Guía |
| :--- | :---: | :---: | :--- | :--- |
| **Parcheador Web Gen 3 (10 ROMs)** | **`v2.4`** | ✅ **ESTABLE** | Pantalla EV-IV + Naturalezas rojo/azul, Censura de Huevos, Repelentes reutilizables Sí/No, Reloj Auto-RTC (Hoenn), exportación `.gba` / `.ips` y 128 variantes verificadas. | [Web en línea](https://industriasmurphy-gif.github.io/Display_EV-IV-stats-viewerGBA/) |
| **Parcheo Bootleg / Repro sin pila (NOR + No-RTC)** | **`v2.4`** | ✅ **ESTABLE** | Guardado Batteryless 128 KB en NOR (`0x08FC0000` + respaldo atómico `0x08FA0000`), silenciado de audio durante escritura, protección ECC `M29EW` y soporte universal **`Spansion S29GL 227E SWP` (`0002:227D` / `008A:227D`)**, `M29EW`, `Macronix`, `SST` e `Intel 28F`. | Incluido en Web y Desktop |
| **`murphy-gba-flasher.nds` — Nintendo DS / DS Lite (Slot-2 GBA)** | **`v2.4`** | ✅ **ESTABLE** | Grabación NOR con respaldo inteligente, extracción de ROM/Save en `/murphysync/`, inyección `.sav`, diagnóstico `.txt`, batería real, modo Dual/Pantalla Única y reinicio/apagado. | [`nds-slot2-flasher/README.md`](./nds-slot2-flasher/README.md) |
| **ID Secreto (`SID`) en Ficha de Entrenador** | **`v2.4`** | 🧪 **BETA** | Muestra `ID SECRETO/ XXXXX` / `SECRET ID/ XXXXX` en las 10 ROMs (verificado en emulador; pendiente de más pruebas en hardware real). | Opcional en Web y Desktop |
| **`murphy-gba-flasher.nds` — Nintendo DSi / DSi XL (Slot-1 NDS)** | **`v2.4`** | 🧪 **BETA** | Detección automática de cartucho NDS en Slot-1, extracción de ROM `.nds` y gestión de partidas SPI. | [`nds-slot2-flasher/README.md`](./nds-slot2-flasher/README.md) |
| **GBA BIOS Dumper (`gba-bios-dumper.gba`)** | **`v2.0`** | 🧪 **BETA** | ROM GBA nativa para DS Lite / GBA con interfaz estilo Pokémon (`GUARDAR BIOS` / `INFO/CHECKSUM`), estados detallados, `CRC32` en pantalla y detección automática (GBA Flash 512K/1M, SRAM/FRAM y 6 protocolos NOR sin pila). | [`gba-bios-dumper/README.md`](./gba-bios-dumper/README.md) |
| **Murphy GBA & Bootleg Studio (Electron Desktop)** | **`v1.1.0`** | 🧪 **BETA** | App de escritorio multiplataforma: Módulo 1 Parcheador (Original/Emulador y Bootleg), Módulo 2 Inyector `.sav/.dsv` a NOR y Módulo 3 Extractor de **`gba_bios.bin`** (16 KB). | [`electron-bootleg-tool/README_BUILD.md`](./electron-bootleg-tool/README_BUILD.md) |

---

### 🗺️ Regiones y 10 ROMs Verificadas (CRC32 / MD5)

Requisitos: **ROM base limpia sin modificación (`.gba`)**, descomprimida, tamaño oficial de **`16 MB` (`16,777,216 bytes`)**.

<a id="versiones-verificadas-crc32"></a>

| Región | Juego (No-Intro) | Código | Motor | Rev | CRC32 | MD5 | Estado |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Hoenn** | **Pokémon - Edición Rubí (Spain)** | `AXVS` | `pokeruby` | `Rev 1` | `B980FFF5` | `61623a55ac0ff4cb97db7c9a78a477ad` | ✅ Estable `v2.4` |
| **Hoenn** | **Pokémon - Ruby Version (USA, Europe)** | `AXVE` | `pokeruby` | `Rev 2` | `AEAC73E6` | `3e1b2065b3837c14ffbd03fe205fdfd7` | ✅ Estable `v2.4` |
| **Hoenn** | **Pokémon - Edición Zafiro (Spain)** | `AXPS` | `pokeruby` | `Rev 1` | `F2C88931` | `cc87721bb3dfa680f15e875edcf0b4dd` | ✅ Estable `v2.4` |
| **Hoenn** | **Pokémon - Sapphire Version (USA)** | `AXPE` | `pokeruby` | `Rev 0` | `554DEDC4` | `9bc2b765ca6997175fac51e6cdc29089` | ✅ Estable `v2.4` |
| **Hoenn** | **Pokémon - Edición Esmeralda (Spain)** | `BPES` | `pokeemerald` | `Rev 0` | `8C4D3108` | `67b770405f7b87589e0342513b25fe9b` | ✅ Estable `v2.4` |
| **Hoenn** | **Pokémon - Emerald Version (USA, Europe)** | `BPEE` | `pokeemerald` | `Rev 0` | `1F1C08FB` | `605b89b67018abcea91e693a4dd25be3` | ✅ Estable `v2.4` |
| **Kanto** | **Pokémon - Edición Verde Hoja (Spain)** | `BPGS` | `pokefirered` | `Rev 0` | `2CA11D59` | `765178ed4d402033ef7ed6b82d059f5a` | ✅ Estable `v2.4` |
| **Kanto** | **Pokémon - LeafGreen Version (USA)** | `BPGE` | `pokefirered` | `Rev 0` | `D69C96CC` | `612ca9473451fa42b51d1711031ed5f6` | ✅ Estable `v2.4` |
| **Kanto** | **Pokémon - Edición Rojo Fuego (Spain)** | `BPRS` | `pokefirered` | `Rev 0` | `9F08064E` | `c629272c5e0111930a240623b6c239f0` | ✅ Estable `v2.4` |
| **Kanto** | **Pokémon - FireRed Version (USA)** | `BPRE` | `pokefirered` | `Rev 0` | `DD88761C` | `e26ee0d44e809351c8ce2d73c7400cdd` | ✅ Estable `v2.4` |

---

### 🕹️ Controles dentro del juego (`v2.4`)

- **Página 2 (`HABIL. POKÉMON` / `POKéMON SKILLS`) + `A`:** abre la pantalla nativa **EV-IV** con BS, EV, IV, Totales, Naturalezas en rojo (`+10 %`) / azul (`-10 %`), Poder Oculto (tipo + potencia) y felicidad.
- **Huevo + `A`:** muestra los pasos o ciclos exactos restantes para eclosionar.
- **Cruceta `Arriba / Abajo`:** cambia al Pokémon o Huevo anterior/siguiente del equipo o PC sin salir del visor.
- **`A` o `B`:** vuelve al resumen normal en 1 frame sin alterar sprites ni colores.
- **Reloj del cuarto (Hoenn con RTC):** aparece preajustado a la hora real de la consola/emulador; si no hay RTC cae con seguridad a `10:00 AM`.

---

### 💻 Ejecución local y verificación (128 variantes)

```bash
git clone https://github.com/industriasmurphy-gif/Display_EV-IV-stats-viewerGBA.git
cd Display_EV-IV-stats-viewerGBA
npm install
npm run dev
```

| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Inicia la aplicación web en `http://localhost:3000`. |
| `npm run lint` | Verifica tipos TypeScript (`tsc --noEmit`). |
| `npm run build` | Compila producción en `dist/`. |
| `node rom-research/tools/verify-ruby-patch-build.mjs` | Valida las **64 variantes** de Rubí/Zafiro + grafo CFG. |
| `node rom-research/tools/verify-emerald-patch-build.mjs` | Valida las **32 variantes** de Esmeralda (`BPES`/`BPEE`) + `.ips`. |
| `node rom-research/tools/verify-patch-build.mjs` | Valida las **32 variantes** de Verde Hoja / Rojo Fuego + `.ips`. |

📘 **Documentación técnica:** [`rom-research/README.md`](./rom-research/README.md) · [`rom-research/01-rom-signatures.md`](./rom-research/01-rom-signatures.md) · [`rom-research/02-thumb1-patching-guide.md`](./rom-research/02-thumb1-patching-guide.md)

> **Nota de transparencia:** Ninguna ROM con derechos de autor se almacena ni distribuye en este repositorio. Todo se procesa 100 % en el dispositivo del usuario.

---

<a id="english"></a>

## 🇬🇧 English

A **100% client-side** GBA Gen 3 ROM patching & hardware management suite supporting **emulators, original cartridges, and batteryless NOR repro carts**, paired with companion tools for **Nintendo DS / DS Lite / DSi** and desktop PCs.

### 📦 Ecosystem, Versions & Release Status (Stable vs Beta)

| Application / Module | Version | Status | Verified Coverage | Guide |
| :--- | :---: | :---: | :--- | :--- |
| **Gen 3 Web Patcher (10 ROMs)** | **`v2.4`** | ✅ **STABLE** | Native EV-IV + Nature colors, Egg censor, Reusable Yes/No Repels, Hoenn Auto-RTC Clock, `.gba` / `.ips` export, and 128 verified variants. | [Live Web App](https://industriasmurphy-gif.github.io/Display_EV-IV-stats-viewerGBA/) |
| **Batteryless Repro Patcher (NOR + No-RTC)** | **`v2.4`** | ✅ **STABLE** | 128 KB NOR Flash save (`0x08FC0000` + atomic backup `0x08FA0000`), audio mute during writes, M29EW ECC safety, and universal **`Spansion S29GL 227E SWP`**, `M29EW`, `Macronix`, `SST` & `Intel 28F` support. | Web & Desktop |
| **`murphy-gba-flasher.nds` — DS / DS Lite (Slot-2 GBA)** | **`v2.4`** | ✅ **STABLE** | Smart NOR flashing, `/murphysync/` ROM & save dumping, `.sav` injection, `.txt` diagnostics, real battery indicator, Dual/Single screen UI, and reboot/power-off. | [`nds-slot2-flasher/README.md`](./nds-slot2-flasher/README.md) |
| **Trainer Card Secret ID (`SID`)** | **`v2.4`** | 🧪 **BETA** | Displays `SECRET ID/ XXXXX` / `ID SECRETO/ XXXXX` across all 10 ROMs (emulator-verified; ongoing real-hardware testing). | Web & Desktop |
| **`murphy-gba-flasher.nds` — DSi / DSi XL (Slot-1 NDS)** | **`v2.4`** | 🧪 **BETA** | Auto Slot-1 NDS cart detection, `.nds` ROM dumping, and SPI save management. | [`nds-slot2-flasher/README.md`](./nds-slot2-flasher/README.md) |
| **GBA BIOS Dumper (`gba-bios-dumper.gba`)** | **`v2.0`** | 🧪 **BETA** | Native GBA ROM for DS Lite / GBA with classic Pokémon-style UI (`GUARDAR BIOS` / `INFO/CHECKSUM`), clear status messages, on-screen `CRC32`, and automatic save detection (GBA Flash 512K/1M, SRAM/FRAM, 6-protocol Batteryless NOR). | [`gba-bios-dumper/README.md`](./gba-bios-dumper/README.md) |
| **Murphy GBA & Bootleg Studio (Electron Desktop)** | **`v1.1.0`** | 🧪 **BETA** | Cross-platform desktop app: Module 1 Patcher (Original/Emulator & Bootleg), Module 2 `.sav/.dsv` NOR Injector, and Module 3 **`gba_bios.bin`** (16 KB) Extractor. | [`electron-bootleg-tool/README_BUILD.md`](./electron-bootleg-tool/README_BUILD.md) |

### 💻 Local Development & Binary Verification

```bash
npm install
npm run dev          # Local dev server on http://localhost:3000
npm run lint         # TypeScript type-check (tsc --noEmit)
npm run build        # Production bundle into dist/
node rom-research/tools/verify-ruby-patch-build.mjs     # Verifies 64 Ruby/Sapphire combinations + CFG
node rom-research/tools/verify-emerald-patch-build.mjs  # Verifies 32 Emerald combinations + CFG + IPS
node rom-research/tools/verify-patch-build.mjs          # Verifies 32 LeafGreen/FireRed combinations + CFG + IPS
```

> **Transparency Notice:** No copyrighted ROM files are stored or distributed in this repository. All binary analysis and patching run 100% locally on the user's device.
