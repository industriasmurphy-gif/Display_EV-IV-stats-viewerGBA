# Murphy Games · GBA Flasher (`murphy-gba-flasher.nds`) — v2.4

Aplicación homebrew para **Nintendo DS / DS Lite** (desde **R4** u otra flashcart Slot-1 con DLDI) y **Nintendo DSi / DSi XL** (desde tarjeta SD con TWiLight Menu++ / homebrew), diseñada para grabar, respaldar, diagnosticar y gestionar cartuchos físicos de **Game Boy Advance (Slot-2)** y **Nintendo DS (Slot-1)**.

---

## Estado de funciones (`v2.4`)

| Plataforma / Función | Estado | Detalles |
| :--- | :---: | :--- |
| **Nintendo DS / DS Lite (Slot-2 GBA)** — Grabación NOR con respaldo inteligente | ✅ **ESTABLE** | Probado en hardware real (`Spansion S29GL 227E SWP 0002:227D / 008A:227D`, `JS28F128M29EWL / M29EW`, `Macronix`, `SST`, `Intel 28F`). |
| **Extracción de ROM `.gba` y partidas `.sav` (Slot-2 GBA)** | ✅ **ESTABLE** | Carpeta unificada `/murphysync/`, análisis previo de cabecera/guardado y respaldo seguro. |
| **Inyección de partidas `.sav` en Slot-2 GBA** | ✅ **ESTABLE** | Soporta cartuchos con SRAM/Flash y cartuchos pirata sin pila (NOR). |
| **Diagnóstico + Reporte `.txt` en `/murphysync/LOGS/`** | ✅ **ESTABLE** | ID JEDEC, protocolo detectado, geometría CFI, reloj en vivo e indicador de actividad. |
| **Interfaz Dual / Pantalla Única, Batería real y Reinicio / Apagado** | ✅ **ESTABLE** | Lectura real del nivel de batería de la consola, adaptación automática a 1 o 2 pantallas y salida con reinicio o apagado seguro. |
| **Nintendo DSi / DSi XL (Slot-1 NDS)** — Extracción ROM `.nds` y Save SPI | 🧪 **BETA** | Implementado con análisis previo de cabecera NDS y respaldo/restauración SPI; pendiente de pruebas ampliadas en hardware real. |

---

## Estructura de carpetas en la microSD (`/murphysync/`)

La aplicación crea y organiza automáticamente tus archivos en la raíz de la microSD:

- `/murphysync/ROM/` — Coloca aquí tus ROMs `.gba` parcheadas (ej. `*_BATTERYLESS_REPRO.gba` o `gba-bios-dumper.gba`).
- `/murphysync/DUMPS/` — Volcados extraídos desde tus cartuchos físicos (`.gba` / `.nds`).
- `/murphysync/SAVES/` — Partidas respaldadas o listas para inyectar (`.sav`).
- `/murphysync/LOGS/` — Reportes técnicos `.txt` del cartucho conectado.

---

## Descargar `murphy-gba-flasher.nds` (`v2.4`) desde GitHub Actions

1. Abre tu repositorio en GitHub → pestaña **Actions**.
2. Selecciona **`Build Murphy Games Slot-2 GBA Flasher (.nds)`**.
3. Descarga el artefacto **`murphy-gba-flasher-nds`** y copia **`murphy-gba-flasher.nds`** a tu microSD.

---

## Compilar en tu PC (con devkitPro / devkitARM)

```bash
cd nds-slot2-flasher
make clean && make
```

---

## Flujo rápido para grabar una ROM Pokémon en cartucho pirata sin pila

1. En el parcheador web (`v2.4`) o en `Murphy GBA Studio` (`v1.1.0`), genera tu ROM usando la opción de **Cartucho pirata / repro sin pila** (`*_BATTERYLESS_REPRO.gba`).
2. Copia el `.gba` en `/murphysync/ROM/` de la microSD de tu R4.
3. Inserta tu cartucho repro GBA en el **Slot-2** de tu **DS Lite** y ejecuta **`murphy-gba-flasher.nds v2.4`**.
4. Verifica en pantalla que el cartucho aparezca detectado y grabable (por ejemplo `Spansion 227E SWP` o `JS28F128M29EWL / M29EW`).
5. Selecciona tu ROM en **Grabar**, confirma el proceso (el indicador de actividad y cronómetro en pantalla confirman que sigue escribiendo en tiempo real) y espera al **100%**.
6. Reinicia o apaga desde el menú de salida y disfruta tu juego en modo GBA nativo.
