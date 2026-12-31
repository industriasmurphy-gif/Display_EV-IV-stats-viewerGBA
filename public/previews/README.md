# Vistas previas del emulador (`public/previews/`)

La aplicación **detecta automáticamente** todas las imágenes colocadas aquí tanto en desarrollo como al compilar para GitHub Pages (sin tocar nada de código).

### Reglas automáticas
- **Formatos aceptados:** `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp` (en mayúsculas o minúsculas).
- **Idioma:**
  - Con prefijo `es-` / `en-` (ej. `es-page2.png`, `en-window.png`) se muestra solo en ese idioma.
  - Sin prefijo (ej. `page2.png`, `pagina2.png`, `ev-iv.png`) funciona como captura general para ambos idiomas.
- **Carpetas por región o por edición individual:**
  - Puedes usar las carpetas compartidas **`hoenn/`**, **`emerald/`** y **`kanto/`**, o separarlas por juego (**`ruby/`**, **`sapphire/`**, **`emerald/`**, **`firered/`**, **`leafgreen/`**; también acepta nombres en español como `rubi/`, `zafiro/`, `esmeralda/`, `rojo-fuego/`, `verde-hoja/`).
  - Si no existe una captura para una pestaña, la app muestra automáticamente la vista previa dibujada en `<canvas>`.

---

## Estructura recomendada y nombres estándar

### 1. Rubí y Zafiro — `public/previews/hoenn/` *(o `ruby/` / `sapphire/`)*
| Pestaña | Español (AXVS / AXPS) | Inglés (AXVE / AXPE) | Alias aceptados |
|---|---|---|---|
| Página 2 | `es-page2.png` | `en-page2.png` | `pagina2`, `pag2`, `pantalla2` |
| Pokémon (A) | `es-window.png` | `en-window.png` | `ev-iv`, `eviv`, `pantalla`, `pokemon` |
| Huevo (A) | `es-egg.png` | `en-egg.png` | `huevo` |
| Repelente | `es-repel.png` | `en-repel.png` | `repelente` |
| Reloj RTC | `es-clock.png` | `en-clock.png` | `reloj`, `rtc` |
| Ficha SID | `es-card.png` | `en-card.png` | `ficha`, `sid`, `ficha-sid` |

### 2. Pokémon Esmeralda — `public/previews/emerald/` *(o `esmeralda/`)*
| Pestaña | Español (BPES) | Inglés (BPEE) | Alias aceptados |
|---|---|---|---|
| Página 2 | `es-page2.png` | `en-page2.png` | `pagina2`, `pag2`, `pantalla2` |
| Pokémon (A) | `es-window.png` | `en-window.png` | `ev-iv`, `eviv`, `pantalla`, `pokemon` |
| Huevo (A) | `es-egg.png` | `en-egg.png` | `huevo` |
| Repelente | `es-repel.png` | `en-repel.png` | `repelente` |
| Reloj RTC | `es-clock.png` | `en-clock.png` | `reloj`, `rtc` |
| Ficha SID | `es-card.png` | `en-card.png` | `ficha`, `sid`, `ficha-sid` |

### 3. Rojo Fuego y Verde Hoja — `public/previews/kanto/` *(o `firered/` / `leafgreen/`)*
| Pestaña | Español (BPRS / BPGS) | Inglés (BPRE / BPGE) | Alias aceptados |
|---|---|---|---|
| Página 2 | `es-page2.png` | `en-page2.png` | `pagina2`, `pag2`, `pantalla2` |
| Pokémon (A) | `es-window.png` | `en-window.png` | `ev-iv`, `eviv`, `pantalla`, `pokemon` |
| Huevo (A) | `es-egg.png` | `en-egg.png` | `huevo` |
| Repelente | `es-repel.png` | `en-repel.png` | `repelente` |
| Ficha SID | `es-card.png` | `en-card.png` | `ficha`, `sid`, `ficha-sid` |

> **Nota para GitHub Pages:** Después de añadir o reemplazar imágenes en tu computador dentro de `public/previews/`, recuerda hacer `git add public/previews`, `git commit` y `git push` a la rama `main` para que GitHub Actions vuelva a compilar la web con tus nuevas capturas.
