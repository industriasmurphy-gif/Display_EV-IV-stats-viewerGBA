# RubyEV Workbench

Parcheador web local para añadir una pantalla nativa de **EVs, IVs, Estadísticas Base, Naturaleza, Felicidad, Poder Oculto y Pasos de Huevo** a ROMs de **Pokémon Ruby (Español `AXVS` / Inglés `AXVE`)** usando solo recursos originales del juego.

### Resumen rápido (Requisitos y ejecución)
- **Requisitos locales:** **Node.js 20 LTS o superior** (incluye `npm`) y **Visual Studio Code** (recomendado). No requiere servidor ni claves API: todo se procesa en el navegador.
- **Ejecución local:**
  ```bash
  npm install
  npm start
  ```
- **Publicar gratis en GitHub Pages (web pública para suscriptores):**
  1. Sube este repositorio a GitHub (rama `main`).
  2. Entra en **Settings → Pages** y en **Build and deployment → Source** elige **GitHub Actions**.
  3. GitHub compilará y publicará la web automáticamente en `https://<tu-usuario>.github.io/<tu-repositorio>/` (100 % gratis y sin que nadie instale nada).

---

## Requisitos previos (qué debes instalar primero)

Para ejecutar este proyecto en Windows, macOS o Linux necesitas instalar únicamente estas herramientas gratuitas:

1. **Visual Studio Code (Recomendado)**  
   Editor de código con terminal integrada ideal para abrir el proyecto y ejecutar los comandos fácilmente.  
   Descarga oficial: https://code.visualstudio.com/

2. **Node.js (versión 20 LTS o superior)**  
   Incluye `npm` automáticamente, necesario para instalar las librerías y arrancar la aplicación.  
   Descarga oficial (elige la versión **LTS**): https://nodejs.org/

3. **Git (Opcional, para clonar el repositorio desde la terminal)**  
   Si prefieres no instalar Git, puedes descargar el proyecto desde GitHub con el botón **Code → Download ZIP** y descomprimir la carpeta.  
   Descarga oficial: https://git-scm.com/

---

## Paso a paso para ejecutarlo en tu computadora (con Visual Studio Code)

### Paso 1: Descargar el repositorio y abrirlo en Visual Studio Code

**Opción A — Usando Git en la terminal:**
```bash
git clone <URL_DE_TU_REPOSITORIO>
cd <NOMBRE_DE_LA_CARPETA>
code .
```

**Opción B — Descargando el ZIP:**
1. En GitHub haz clic en **Code → Download ZIP** y descomprime el archivo.
2. Abre **Visual Studio Code**.
3. Ve a **Archivo → Abrir carpeta...** (*File → Open Folder...*) y selecciona la carpeta descomprimida del proyecto.

---

### Paso 2: Abrir la terminal integrada de Visual Studio Code

Dentro de Visual Studio Code abre la terminal con el menú superior:  
**Terminal → Nueva terminal** (*o presiona `Ctrl + ñ` / `Ctrl + \``*).

Verifica que Node.js y npm quedaron bien instalados ejecutando:

```bash
node -v
npm -v
```

> Debes ver una versión de Node `v20.x.x` o superior (por ejemplo `v20.18.0` o `v22.x.x`). Si aparece un error diciendo que el comando no se reconoce, cierra y vuelve a abrir Visual Studio Code después de instalar Node.js.

---

### Paso 3: Instalar todas las dependencias del proyecto

En la misma terminal de Visual Studio Code (asegurándote de estar dentro de la carpeta del proyecto), ejecuta:

```bash
npm install
```

> **Nota para usuarios de Windows (PowerShell):**  
> Si Windows muestra un error rojo diciendo que *"la ejecución de scripts está deshabilitada en este sistema"*, ejecuta primero este comando una sola vez en la terminal y luego repite `npm install`:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```

---

### Paso 4: Iniciar la aplicación en tu computadora

Una vez terminada la instalación, arranca la aplicación ejecutando:

```bash
npm run dev
```

*(O si quieres que abra automáticamente tu navegador web, ejecuta `npm start`.)*

Luego abre tu navegador (Chrome, Edge, Firefox, etc.) y entra a:

```text
http://localhost:3000
```

Para detener la aplicación cuando termines, presiona `Ctrl + C` en la terminal de Visual Studio Code.

---

## Comandos útiles adicionales

| Comando | ¿Qué hace? |
| :--- | :--- |
| `npm install` | Instala todas las dependencias necesarias del proyecto (`node_modules`). |
| `npm run dev` | Inicia el servidor local en `http://localhost:3000`. |
| `npm start` | Inicia el servidor local y abre automáticamente el navegador. |
| `npm run lint` | Verifica que no haya errores de TypeScript. |
| `npm run build` | Genera una versión optimizada lista para producción en la carpeta `dist/`. |
| `npm run preview` | Prueba localmente la versión compilada de `dist/`. |
| `npm run clean` | Elimina la carpeta `dist/` generada anteriormente. |

---

## Cómo usar la aplicación y controles en el juego

1. **Carga tu ROM original** `.gba` de Pokémon Ruby (`AXVS` español o `AXVE` inglés) dentro de la interfaz web. *(El archivo se procesa 100 % en tu computadora; no se sube a ningún servidor.)*
2. Verifica que el analizador detecte los símbolos nativos en verde y elige si deseas ocultar las estadísticas de los huevos (`?`) mostrando sus pasos de eclosión.
3. Haz clic en **Parchear ROM** para descargar tu archivo `.gba` parcheado (o exportar un parche `.ips`) y ábrelo en tu emulador favorito (**mGBA**, **My Boy!**, **VisualBoyAdvance-M**, etc.).

### Controles dentro de Pokémon Ruby:
- **Página 2 (Habilidades / Stats):** presiona **`A`** para abrir la pantalla completa de **EV-IV**.
- **Huevos (Página 1 — Info):** presiona **`A`** sobre un Huevo para ver sus **pasos restantes para eclosionar**.
- **Dentro de la pantalla EV-IV:** usa la **cruceta Arriba / Abajo** para cambiar al instante entre todos los Pokémon y Huevos del equipo sin salir de la pantalla, y presiona **`A`** o **`B`** para volver al resumen normal.
