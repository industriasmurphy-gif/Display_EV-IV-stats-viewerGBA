# Ruby, Sapphire & LeafGreen EV-IV Patcher (GBA)

[![Built with Google AI Studio](https://img.shields.io/badge/Built%20with-Google%20AI%20Studio-4285F4?style=for-the-badge&logo=google&logoColor=white)](https://aistudio.google.com/)
[![Human Supervised](https://img.shields.io/badge/Human-Supervised%20%26%20Tested-10B981?style=for-the-badge)](https://github.com/industriasmurphy-gif/Display_Ev-Iv_RubyGba)
[![Live Demo](https://img.shields.io/badge/Web%20App-GitHub%20Pages-E11D48?style=for-the-badge&logo=githubpages&logoColor=white)](https://industriasmurphy-gif.github.io/Display_Ev-Iv_RubyGba/)
[![GBA ROMs](https://img.shields.io/badge/GBA-AXVS%20%7C%20AXVE%20%7C%20AXPS%20%7C%20AXPE%20%7C%20BPGS%20%7C%20BPGE-2563EB?style=for-the-badge)](#diferencias-entre-versiones-y-motores)

Parcheador web **100 % local (en el navegador)** para añadir una pantalla nativa de **EVs, IVs, Estadísticas Base, Naturaleza, Felicidad, Poder Oculto y Pasos de Huevo** a **ROMs base limpias sin modificación** de:

- **Pokémon Rubí** (`AXVS` Español / `AXVE` Inglés)
- **Pokémon Zafiro** (`AXPS` Español / `AXPE` Inglés)
- **Pokémon Verde Hoja** (`BPGS` Español / `BPGE` Inglés) — *página independiente dentro de la misma aplicación*

Cada edición respeta la estética, los bordes, la paleta y la tipografía pixel art originales de su juego e incluye un botón de **Vista previa** en la barra superior para ver cómo quedará la ROM en español o inglés antes de parchear.

🌐 **Usa la aplicación directamente en línea (sin instalar nada):**  
👉 **https://industriasmurphy-gif.github.io/Display_Ev-Iv_RubyGba/**

---

## 🤖 Desarrollo con IA + 👀 Supervisión Humana

Este proyecto fue construido en colaboración directa entre **IA (Google AI Studio)** y **supervisión humana real**:

| Rol | Aporte en el proyecto |
| :--- | :--- |
| **🤖 IA de Google AI Studio** | Ingeniería inversa asistida de `pokemon_summary_screen` tanto en Hoenn (`pokeruby`) como en Kanto (`pokefirered`), ensamblador ARM7TDMI Thumb-1 en TypeScript, escáneres dinámicos de **22 símbolos** (Rubí/Zafiro) y **29 símbolos** (Verde Hoja) por firma binaria, interfaz web bilingüe (ES/EN) con modal de **Vista previa**, generador de parches `.gba`/`.ips` y flujo automático de despliegue en GitHub Pages. |
| **👀 Supervisión Humana** | Dirección completa del proyecto, diseño del flujo y boceto visual de la interfaz (acordeones por región, página dedicada para Verde Hoja, selector de idioma, vista previa y guía paso a paso), pruebas reales en emulador con **ROMs base limpias sin modificación** (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPGS`), recolección de volcados de análisis profundo (*Deep Dissection*), reporte de fallos visuales en hardware real y validación final de cada versión. |

### 🎨 Créditos de diseño (UI/UX)
- Diseño y conceptos de interfaz (UI/UX) de la pantalla de EV/IV realizados en colaboración con Gemini.

> **Nota de transparencia:** Ninguna ROM con derechos de autor se almacena ni distribuye en este repositorio. La herramienta opera 100 % del lado del cliente sobre el archivo `.gba` que el usuario carga localmente en su dispositivo.

---

## ✅ Requisitos de la ROM y versiones probadas (CRC32 / MD5 / SHA-1)

Para evitar errores visuales o cierres inesperados, la ROM que cargues debe cumplir estos requisitos:

- **ROM base limpia sin modificación (`.gba`)** (sin parches previos ni otros ROM hacks aplicados). Si la tienes en `.zip`, `.rar` o `.7z`, descomprímela primero.
- **Tamaño oficial:** `16 MB` (`16,777,216 bytes`).
- **Código interno válido:** `AXVS` (Rubí ES), `AXVE` (Rubí EN), `AXPS` (Zafiro ES), `AXPE` (Zafiro EN), `BPGS` (Verde Hoja ES) o `BPGE` (Verde Hoja EN).

### ¿Cómo saber si tienes la versión exacta? (Hashes / Checksums)
Cada **ROM base limpia sin modificación** tiene una "huella digital" única llamada **CRC32**, **MD5** o **SHA-1** (estándar *No-Intro*). Puedes verificarla de dos maneras:
1. **Directamente en esta aplicación:** al cargar tu `.gba`, la herramienta detecta automáticamente el **Código (`AXVS`/`AXVE`/`AXPS`/`AXPE`/`BPGS`/`BPGE`)**, la **Revisión (`Rev`)** y el **CRC32** de tu archivo.
2. **Con un verificador de hashes online o en tu PC:** sube o selecciona tu archivo `.gba` en cualquier calculadora de `CRC32 / MD5 / SHA-1` (o ejecuta `certutil -hashfile tu_rom.gba MD5` en Windows) y compara el código con la tabla de abajo.

### ROMs base limpias sin modificación probadas y verificadas en este repositorio

Todas las pruebas reales en emulador y verificaciones de símbolos nativos (**22/22** en Rubí/Zafiro y **29/29** en Verde Hoja) se realizaron sobre **ROMs base limpias sin modificación**:

| Juego (Nombre No-Intro) | Código | Motor | Rev | Tamaño | CRC32 *(Verificado)* | MD5 | SHA-1 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Pokémon - Edición Rubí (Spain) (Rev 1)** | `AXVS` | `pokeruby` | `Rev 1` | 16 MB | `B980FFF5` | *(verificar por CRC32)* | *(verificar por CRC32)* |
| **Pokémon - Ruby Version (USA, Europe) (Rev 2)** | `AXVE` | `pokeruby` | `Rev 2` | 16 MB | `AEAC73E6` | `3E1B2065B3837C14FFBD03FE205FDFD7` | `5B64EACF892920518DB4EC664E62A086DD5F5BC8` |
| **Pokémon - Edición Zafiro (Spain) (Rev 1)** | `AXPS` | `pokeruby` | `Rev 1` | 16 MB | `F2C88931` | `A40E90F68309AD1FD0B9EFE33DCC6BA8` | `0FE9AD1E602E2FAFA090AEE25E43D6980625173C` |
| **Pokémon - Sapphire Version (USA)** | `AXPE` | `pokeruby` | `Rev 0` | 16 MB | `554DEDC4` | `F34E91399C719812E66E2C828A2E93D7` | `3CCBBD45F8553C36463F13B938E833F652B793E4` |
| **Pokémon - Edición Verde Hoja (Spain)** | `BPGS` | `pokefirered` | `Rev 0` | 16 MB | `2CA11D59` | *(verificar por CRC32)* | *(verificar por CRC32)* |
| **Pokémon - LeafGreen Version (USA, Europe)** | `BPGE` | `pokefirered` | `Rev 0 / 1` | 16 MB | *(escáner dinámico 29/29)* | *(verificar por escáner)* | *(verificar por escáner)* |

> **¿Funciona con otras revisiones (ej. Rev 0, Rev 1 o Rev 2)?**  
> Sí. El parcheador usa **escáneres dinámicos por firmas binarias** (**22 símbolos** en Rubí/Zafiro y **29 símbolos** en Verde Hoja) en lugar de direcciones fijas, por lo que también soporta otras revisiones de **ROMs base limpias sin modificación** siempre que el analizador marque todos los símbolos en verde.

---

## 🎮 Diferencias entre versiones y motores

Este repositorio integra **dos motores distintos de Tercera Generación** de forma completamente aislada para que los cambios en un juego nunca afecten a los demás:

| Versión | Código | Motor | Idioma | Diseño de la pantalla EV-IV |
| :--- | :---: | :---: | :---: | :--- |
| **Pokémon Rubí** | `AXVS` | `pokeruby` (22 símbolos) | Español | Botón circular rojo `(A) EV-IV` en la barra superior de Página 2; panel menta/dorado con bordes originales, `P. OCULTO`, `POTENCIA`, tabla `CARACTERIS.` (`BS / EV / IV` con `+`/`-` de Naturaleza), `TOTALES` y `NAT:` / `FEL:%` bajo el nombre. |
| **Pokémon Rubí** | `AXVE` | `pokeruby` (22 símbolos) | Inglés | Mismo diseño nativo en inglés (`H. POWER`, `POWER`, `STATS`, `TOTALS`, `NAT:` / `HAP:%`, `(B) BACK`), compatible con `Rev 0 / 1 / 2`. |
| **Pokémon Zafiro** | `AXPS` | `pokeruby` (22 símbolos) | Español | Perfil independiente con exactamente el mismo diseño nativo de Hoenn y direcciones propias de Zafiro ES. |
| **Pokémon Zafiro** | `AXPE` | `pokeruby` (22 símbolos) | Inglés | Perfil independiente con el mismo diseño nativo en inglés y soporte multi-revisión (`Rev 0 / 1 / 2`). |
| **Pokémon Verde Hoja** | `BPGS` | `pokefirered` (29 símbolos) | Español | Página dedicada (`#/verde-hoja`). Mantiene la barra `HABIL. POKÉMON` con cápsula gris `EV-IV (A)` junto a `+PÁG.`, panel amarillo a rayas, etiquetas en cápsulas grises (`EV:`, `IV:`, `NAT:`, `PO:`), cajas crema e IVs coloreados rojo/azul según Naturaleza. |
| **Pokémon Verde Hoja** | `BPGE` | `pokefirered` (29 símbolos) | Inglés | Mismo diseño nativo de Kanto en inglés con etiquetas y tablas nativas (`gBaseStats`, `gNatureNamePointers`, `gTypeNames`), escaneado dinámicamente (`29/29`). |

### ¿Por qué el parcheador separa cada edición y región?
1. **Aislamiento total de motores:** Hoenn (`gbaRomEngine.ts` + `thumbPatcher.ts`) y Kanto (`leafGreenRomEngine.ts` + `leafGreenPatcher.ts`) no comparten hooks ni ensamblado, garantizando cero regresiones cruzadas.
2. **Validación estricta por cabecera:** Si intentas cargar una ROM de otro juego o idioma en la sección equivocada, el analizador la bloquea automáticamente antes de parchear.

---

## 🧠 Lo que aprendimos en el camino

Construir un parcheador binario real para Game Boy Advance desde el navegador dejó varios aprendizajes clave (documentados a detalle en [`rom-research/README.md`](./rom-research/README.md)):

1. **Nunca depender de direcciones fijas (*hardcoded*):**  
   Cada revisión (`Rev 0 / 1 / 2`) e idioma (`ES / EN`) desplaza funciones y tablas. Los escáneres dinámicos de **22 símbolos** (`pokeruby`) y **29 símbolos** (`pokefirered`) resuelven todo por firma estructural de opcodes Thumb-1.
2. **Renderizado BG0 nativo seguro a 16 bits en Rubí y Zafiro (`Paleta 11`):**  
   En `pokeruby`, la Paleta 13 pertenece a los textos blancos del Resumen y los tiles `0..599` corresponden al grid de texto 30×20 (`SIG. NIVEL`, etc.), mientras que los tiles `>= 624` pertenecen a glifos estáticos como `Nº`. Usar la ranura libre **BG Paleta 11** (`0x05000160`), colocar el indicador rojo `(A) EV-IV` en los tiles `608..621`, preservar los tiles estáticos `>= 624` y replicar los bordes exteriores café originales permitió integrar la nueva pantalla en Rubí y Zafiro sin alterar un solo píxel fuera del panel.
3. **Motor independiente de Verde Hoja (`pokefirered` + `Paleta 14`):**  
   Verde Hoja usa la API moderna de ventanas `window.o` en BG0 y un puntero dinámico en EWRAM (`*sMonSummaryScreenPtr`). Cargando una paleta dedicada en la ranura libre **BG Paleta 14** (`0xE0`), ocultando los sprites OAM de las barras PS/EXP mientras el panel está abierto y restaurando `windowIds[3..6]` en 1 frame sin tocar `state3270`, logramos un panel amarillo a rayas limpio y sin parpadeos.
4. **Verificación de flujo (CFG) antes de probar en emulador:**  
   Los scripts [`verify-ruby-patch-build.mjs`](./rom-research/tools/verify-ruby-patch-build.mjs) y [`verify-patch-build.mjs`](./rom-research/tools/verify-patch-build.mjs) desensamblan y recorren el grafo completo de instrucciones Thumb-1 para garantizar **0 colisiones con literal pools** y saltos válidos en todas las variantes.
5. **Trampas sutiles resueltas en pruebas reales:**  
   Incluyen el filtro contra la función señuelo de 5 argumentos en `AXVE Rev 2`, la codificación española de `'Ñ'` en `gNatureNamePointers` de `BPGS` y la protección contra el offset `"EOF"` (`0x454F46`) en el exportador `.ips`.
6. **Diseño centrado en el usuario:**  
   La interfaz incluye selector de idioma universal (**Español / English**), **Vista previa interactiva** por juego e idioma antes de subir archivos, **Guía paso a paso**, selector **Rubí / Zafiro** y acceso directo a la página aparte de **Verde Hoja**.

---

## 🕹️ Cómo usar la aplicación y controles en el juego

1. Abre la web (o ejecútala en local) y elige tu idioma (**Español / English**) en la barra superior. Si quieres ver el resultado antes de parchear, pulsa **Vista previa**.
2. Selecciona **Pokémon Rubí**, **Pokémon Zafiro** o abre la página aparte de **Pokémon Verde Hoja**, y despliega el acordeón correspondiente a tu idioma (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPGS` o `BPGE`).
3. **Carga tu ROM base limpia sin modificación (`.gba`)** y verifica que el analizador marque **22/22 LISTO** (Rubí/Zafiro) o **LISTO PARA PARCHAR** (`29/29` en Verde Hoja).
4. *(Opcional)* Activa o desactiva la opción de ocultar estadísticas de Huevos con `?` dejando visibles sus pasos restantes para eclosionar.
5. Haz clic en **Parchear** para descargar tu `.gba` parcheado (o exportar un archivo `.ips`) y ábrelo en tu emulador (**My Boy!**, **mGBA**, **Pizza Boy**, **RetroArch**, **VisualBoyAdvance-M**, etc.).

### Controles dentro del juego:
- **Página 2 (`HABIL. POKÉMON` / `POKéMON SKILLS`):** verás el indicador **`(A) EV-IV`** arriba a la derecha (botón circular rojo en Rubí/Zafiro y cápsula gris en Verde Hoja). Presiona **`A`** para abrir la pantalla completa de **EV-IV**.
- **Huevos (Página 1 — Info):** presiona **`A`** sobre un Huevo para consultar sus **pasos exactos para eclosionar**.
- **Dentro de la pantalla EV-IV:** usa la **cruceta Arriba / Abajo** para cambiar al instante entre todos los Pokémon y Huevos del equipo o PC sin salir, y presiona **`A`** o **`B`** para volver al resumen normal.

---

## 💻 Ejecutar el proyecto localmente (con Visual Studio Code)

### Requisitos previos
- **Node.js 20 LTS o 22 LTS** (incluye `npm`): https://nodejs.org/
- **Visual Studio Code** (recomendado): https://code.visualstudio.com/
- **Git** (opcional, también puedes usar **Code → Download ZIP**): https://git-scm.com/

### Instalación y arranque
```bash
git clone https://github.com/industriasmurphy-gif/Display_Ev-Iv_RubyGba.git
cd Display_Ev-Iv_RubyGba
npm install
npm run dev
```

Luego abre `http://localhost:3000` en tu navegador.

> **Nota para Windows (PowerShell):** si Windows bloquea `npm` por política de scripts, ejecuta una sola vez:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```

### Comandos útiles

| Comando | ¿Qué hace? |
| :--- | :--- |
| `npm install` | Instala las dependencias del proyecto. |
| `npm run dev` | Inicia el servidor local en `http://localhost:3000`. |
| `npm start` | Inicia el servidor local y abre automáticamente el navegador. |
| `npm run lint` | Verifica los tipos de TypeScript (`tsc --noEmit`). |
| `npm run build` | Genera la compilación de producción en `dist/`. |
| `npm run preview` | Prueba localmente la compilación generada en `dist/`. |
| `node rom-research/tools/verify-ruby-patch-build.mjs` | Valida el ensamblado Thumb-1 y grafo CFG de Rubí y Zafiro (`AXVS`/`AXVE`/`AXPS`/`AXPE`). |
| `node rom-research/tools/verify-patch-build.mjs` | Valida el ensamblado Thumb-1 y grafo CFG de Verde Hoja (`BPGS`/`BPGE`). |

---

## 🚀 Publicación automática en GitHub Pages

El repositorio ya incluye el workflow `.github/workflows/deploy-pages.yml`:
1. Sube los cambios a la rama `main`.
2. En GitHub ve a **Settings → Pages → Build and deployment → Source** y selecciona **GitHub Actions**.
3. Cada `push` a `main` compilará y publicará la web automáticamente en GitHub Pages.
