# Ruby & Sapphire EV-IV Patcher (GBA)

[![Built with Google AI Studio](https://img.shields.io/badge/Built%20with-Google%20AI%20Studio-4285F4?style=for-the-badge&logo=google&logoColor=white)](https://aistudio.google.com/)
[![Human Supervised](https://img.shields.io/badge/Human-Supervised%20%26%20Tested-10B981?style=for-the-badge)](https://github.com/industriasmurphy-gif/Display_Ev-Iv_RubyGba)
[![Live Demo](https://img.shields.io/badge/Web%20App-GitHub%20Pages-E11D48?style=for-the-badge&logo=githubpages&logoColor=white)](https://industriasmurphy-gif.github.io/Display_Ev-Iv_RubyGba/)
[![GBA ROMs](https://img.shields.io/badge/GBA-AXVS%20%7C%20AXVE%20%7C%20AXPS%20%7C%20AXPE-2563EB?style=for-the-badge)](#diferencias-entre-versiones-y-revisiones)

Parcheador web **100 % local (en el navegador)** para añadir una pantalla nativa de **EVs, IVs, Estadísticas Base, Naturaleza, Felicidad, Poder Oculto y Pasos de Huevo** a **ROMs base limpias sin modificación** de **Pokémon Rubí** (`AXVS` Español / `AXVE` Inglés) y **Pokémon Zafiro** (`AXPS` Español / `AXPE` Inglés), utilizando **exclusivamente recursos nativos del juego** (sin fuentes, paletas ni gráficos externos).

🌐 **Usa la aplicación directamente en línea (sin instalar nada):**  
👉 **https://industriasmurphy-gif.github.io/Display_Ev-Iv_RubyGba/**

---

## 🤖 Desarrollo con IA + 👀 Supervisión Humana

Este proyecto fue construido en colaboración directa entre **IA (Google AI Studio)** y **supervisión humana real**:

| Rol | Aporte en el proyecto |
| :--- | :--- |
| **🤖 IA de Google AI Studio** | Ingeniería inversa asistida de las rutinas de `pokemon_summary_screen`, ensamblador ARM7TDMI Thumb-1 en TypeScript, escáner dinámico de 22 símbolos por firma binaria, interfaz web bilingüe (ES/EN), generador de parches `.gba`/`.ips` y flujo automático de despliegue en GitHub Pages. |
| **👀 Supervisión Humana** | Dirección completa del proyecto, diseño del flujo y boceto visual de la interfaz (acordeones por región, selector de idioma y guía paso a paso), pruebas reales en emulador con **ROMs base limpias sin modificación** (`AXVS`, `AXVE`, `AXPS`, `AXPE`), recolección de volcados de análisis profundo (*Deep Dissection*), reporte de fallos reales y validación final de cada versión. |

> **Nota de transparencia:** Ninguna ROM con derechos de autor se almacena ni distribuye en este repositorio. La herramienta opera 100 % del lado del cliente sobre el archivo `.gba` que el usuario carga localmente en su dispositivo.

---

## ✅ Requisitos de la ROM y versiones probadas (CRC32 / MD5 / SHA-1)

Para evitar errores visuales o cierres inesperados, la ROM que cargues debe cumplir estos requisitos:

- **ROM base limpia sin modificación (`.gba`)** (sin parches previos ni otros ROM hacks aplicados). Si la tienes en `.zip`, `.rar` o `.7z`, descomprímela primero.
- **Tamaño oficial:** `16 MB` (`16,777,216 bytes`).
- **Código interno válido:** `AXVS` (Rubí ES), `AXVE` (Rubí EN), `AXPS` (Zafiro ES) o `AXPE` (Zafiro EN).

### ¿Cómo saber si tienes la versión exacta? (Hashes / Checksums)
Cada **ROM base limpia sin modificación** tiene una "huella digital" única llamada **CRC32**, **MD5** o **SHA-1** (estándar *No-Intro*). Puedes verificarla de dos maneras:
1. **Directamente en esta aplicación:** al cargar tu `.gba`, la herramienta detecta automáticamente el **Código (`AXVS`/`AXVE`/`AXPS`/`AXPE`)**, la **Revisión (`Rev`)** y el **CRC32** de tu archivo.
2. **Con un verificador de hashes online o en tu PC:** sube o selecciona tu archivo `.gba` en cualquier calculadora de `CRC32 / MD5 / SHA-1` (o ejecuta `certutil -hashfile tu_rom.gba MD5` en Windows) y compara el código con la tabla de abajo.

### ROMs base limpias sin modificación probadas y verificadas en este repositorio

Todas las pruebas reales en emulador y verificaciones de **22/22 símbolos nativos** de este proyecto se realizaron sobre estas 4 **ROMs base limpias sin modificación**:

| Juego (Nombre No-Intro) | Código | Rev | Tamaño | CRC32 *(Verificado)* | MD5 | SHA-1 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Pokémon - Edición Rubí (Spain) (Rev 1)** | `AXVS` | `Rev 1` | 16 MB | `B980FFF5` | *(verificar por CRC32)* | *(verificar por CRC32)* |
| **Pokémon - Ruby Version (USA, Europe) (Rev 2)** | `AXVE` | `Rev 2` | 16 MB | `AEAC73E6` | `3E1B2065B3837C14FFBD03FE205FDFD7` | `5B64EACF892920518DB4EC664E62A086DD5F5BC8` |
| **Pokémon - Edición Zafiro (Spain) (Rev 1)** | `AXPS` | `Rev 1` | 16 MB | `F2C88931` | `A40E90F68309AD1FD0B9EFE33DCC6BA8` | `0FE9AD1E602E2FAFA090AEE25E43D6980625173C` |
| **Pokémon - Sapphire Version (USA)** | `AXPE` | `Rev 0` | 16 MB | `554DEDC4` | `F34E91399C719812E66E2C828A2E93D7` | `3CCBBD45F8553C36463F13B938E833F652B793E4` |

> **¿Funciona con otras revisiones (ej. Rev 0 o Rev 1)?**  
> Sí, el parcheador usa un **escáner dinámico de 22 símbolos** en lugar de direcciones fijas, por lo que también puede funcionar en otras revisiones de **ROMs base limpias sin modificación** de `AXVS`, `AXVE`, `AXPS` y `AXPE` siempre que el analizador marque **22/22 símbolos en verde**. Sin embargo, si quieres la experiencia **100 % probada en este repositorio**, busca exactamente las revisiones y códigos de la tabla superior.

---

## 🎮 Diferencias entre versiones y revisiones

Aunque **Pokémon Rubí** y **Pokémon Zafiro** comparten el mismo motor base de Tercera Generación, a nivel binario existen diferencias importantes que el parcheador resuelve de forma aislada:

| Versión | Código | Idioma | Etiquetas de Stats | Diferencias internas relevantes |
| :--- | :---: | :---: | :---: | :--- |
| **Pokémon Rubí** | `AXVS` | Español | `PS / ATQ / DEF / AT.E / DF.E / VEL` | Tablas de texto en español (`gNatureNamePointers`, `gTypeNames`) más largas; desplazamientos propios respecto a inglés. |
| **Pokémon Rubí** | `AXVE` | Inglés | `HP / ATK / DEF / SP.A / SP.D / SPD` | Existen revisiones **Rev 0, Rev 1 y Rev 2** (parche oficial del *Berry Glitch*). Cada revisión mueve direcciones de funciones en la ROM. |
| **Pokémon Zafiro** | `AXPS` | Español | `PS / ATQ / DEF / AT.E / DF.E / VEL` | Mismo flujo del menú de datos que Rubí, pero direcciones en ROM desplazadas (ej. en `AXPS Rev 1`: `Input=0x0809E3D0`, `ColoredText=0x080A2230`, `gNatureNamePointers=0x083C4874`). |
| **Pokémon Zafiro** | `AXPE` | Inglés | `HP / ATK / DEF / SP.A / SP.D / SPD` | Igual que `AXVE`, cuenta con múltiples revisiones (`Rev 0 / 1 / 2`) y direcciones desplazadas respecto a Rubí y a la versión en español. |

### ¿Por qué el parcheador separa cada edición y región?
1. **Aislamiento estricto:** Rubí (`AXVS`, `AXVE`) y Zafiro (`AXPS`, `AXPE`) tienen perfiles, validaciones de cabecera y puntos de entrada independientes para que un ajuste en una edición nunca rompa otra que ya funciona.
2. **Validación cruzada:** Si intentas cargar una ROM de Zafiro en la pestaña de Rubí (o una ROM en inglés en el bloque de español), el sistema la bloquea automáticamente antes de parchear para evitar ROMs corruptas.

---

## 🧠 Lo que aprendimos en el camino

Construir un parcheador binario real para Game Boy Advance desde el navegador dejó varios aprendizajes clave:

1. **Nunca depender de direcciones fijas (*hardcoded*):**  
   Una misma versión (por ejemplo `AXVE Rev 0` vs `Rev 2`, o `AXVS` vs `AXPS Rev 1`) desplaza decenas o cientos de bytes en la ROM. Implementar un **escáner dinámico de 22 símbolos por firmas de instrucciones Thumb-1** permitió soportar múltiples revisiones automáticamente.
2. **Trampas sutiles en funciones casi idénticas (caso `AXVE Rev 2`):**  
   En la pantalla de resumen existen dos rutinas de texto a color casi iguales: la versión de **4 argumentos** (`SummaryScreen_PrintColoredText(str, color, x, y)`) y una variante de **5 argumentos** alineada a la derecha que reserva pila (`sub sp, #4` / `ldr r3, [sp, #0x1C]`). Al probar `AXVE Rev 2` en emulador real detectamos que el escáner había elegido la de 5 argumentos, causando fallos visuales. Lo solucionamos ampliando la ventana de búsqueda y añadiendo un **bloqueo estructural** que rechaza cualquier candidata de 5 argumentos antes de emitir código máquina.
3. **100 % recursos nativos = parches limpios y diminutos (~2.6 KB):**  
   Al reutilizar exclusivamente las ventanas, bordes, fuente, paletas, sonidos (`PlaySE`) y tablas nativas del propio juego (`gBaseStats`, `gNatureStatTable`, `gNatureNamePointers`, `gTypeNames`), el código ensamblado cabe en apenas ~2.6 KB de espacio libre (`0xFF`) sin colisionar con gráficos ni provocar errores de VRAM.
4. **El diagnóstico profundo (*Deep ROM Dissection*) acelera la depuración real:**  
   Incluir un botón para exportar un `.txt` con las direcciones resueltas y el desensamblado Thumb-1 de las funciones clave permitió verificar en segundos si los 22/22 símbolos de una ROM nueva (como `AXPS Rev 1`) eran exactos antes incluso de abrir el emulador.
5. **Compatibilidad de dependencias en CI/CD (GitHub Pages):**  
   Durante la publicación automática en GitHub Actions detectamos un conflicto de `peerOptional` entre `vite` y `esbuild`, que se resolvió actualizando `esbuild` a `^0.28.0`, usando Node 22 en el workflow y configurando `base: './'` en Vite para rutas relativas en GitHub Pages.
6. **Diseño guiado por usuarios reales:**  
   Partir de un boceto dibujado a mano permitió simplificar una herramienta técnica compleja en una interfaz clara con **selector de idioma universal (Español / English)**, **guía paso a paso**, **selector Rubí / Zafiro** y **acordeones limpios por versión**.

---

## 🕹️ Cómo usar la aplicación y controles en el juego

1. Abre la web (o ejecútala en local) y elige tu idioma (**Español / English**) en la barra superior.
2. Selecciona **Pokémon Rubí** o **Pokémon Zafiro** y despliega el acordeón correspondiente a tu ROM (`AXVS`, `AXVE`, `AXPS` o `AXPE`).
3. **Carga tu ROM base limpia sin modificación (`.gba`)** y verifica que el analizador marque los **22/22 símbolos en verde**.
4. *(Opcional)* Activa o desactiva la opción de ocultar estadísticas de Huevos con `?` mostrando sus pasos restantes para eclosionar.
5. Haz clic en **Parchear ROM** para descargar tu `.gba` parcheado (o exportar un archivo `.ips`) y ábrelo en tu emulador (**mGBA**, **My Boy!**, **Pizza Boy**, **VisualBoyAdvance-M**, etc.).

### Controles dentro del juego:
- **Página 2 (Habilidades / Stats):** presiona **`A`** para abrir la pantalla completa de **EV-IV**.
- **Huevos (Página 1 — Info):** presiona **`A`** sobre un Huevo para ver sus **pasos restantes para eclosionar**.
- **Dentro de la pantalla EV-IV:** usa la **cruceta Arriba / Abajo** para cambiar al instante entre todos los Pokémon y Huevos del equipo sin salir de la pantalla, y presiona **`A`** o **`B`** para volver al resumen normal.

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

---

## 🚀 Publicación automática en GitHub Pages

El repositorio ya incluye el workflow `.github/workflows/deploy-pages.yml`:
1. Sube los cambios a la rama `main`.
2. En GitHub ve a **Settings → Pages → Build and deployment → Source** y selecciona **GitHub Actions**.
3. Cada `push` a `main` compilará y publicará la web automáticamente en GitHub Pages.
