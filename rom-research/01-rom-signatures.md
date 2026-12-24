# 🔍 Catálogo de Firmas Binarias y Offsets Verificados / Binary Signatures & Verified Offsets

> 🌐 **Idioma / Language:** [**🇪🇸 Español**](#español) · [**🇬🇧 English**](#english)

---

<a id="español"></a>

## 🇪🇸 Español

Este documento detalla **exactamente qué busca cada escáner dinámico** y recopila las direcciones reales confirmadas en las **10 ROMs base limpias sin modificación** (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPES`, `BPEE`, `BPGS`, `BPGE`, `BPRS`, `BPRE`).

---

### 1. Tablas de datos universales (Gen 3: `pokeruby`, `pokefirered`, `pokeemerald`)

| Tabla | Estructura | Firma exacta buscada |
| :--- | :--- | :--- |
| `gBaseStats` | 28 bytes/especie (`SPECIES_BULBASAUR = 1`) | `[45,49,49,45,65,65]` (Bulbasaur) + a `+28`: `[60,62,63,60,80,80]` (Ivysaur) + a `+56`: `[80,82,83,80,100,100]` (Venusaur); se resta 28 bytes para `SPECIES_NONE`. |
| `gNatureStatTable` | 25 × 5 bytes `s8` (`[ATK,DEF,SPE,SPA,SPD]`) | Primeras 4 filas exactas `[0,0,0,0,0]`, `[1,-1,0,0,0]`, `[1,0,-1,0,0]`, `[1,0,0,-1,0]` y fila 24 = `[0,0,0,0,0]`. |
| `gNatureNamePointers` | 25 punteros `u32` (`0x08xxxxxx`) | `[0]` → `"FUERTE\xFF"` / `"Fuerte\xFF"` (ES) o `"HARDY\xFF"` / `"Hardy\xFF"` (EN); `[1][0]` = `'H'` (ES) / `'L'` (EN); `[2][0]` = `'A'` (ES) / `'B'` (EN). |
| `gTypeNames` | 18 × 7 bytes | `"NORMAL\xFF"` seguido a `+7` bytes por `"LUCHA\xFF"` (ES) o `"FIGHT\xFF"` (EN). |

---

### 2. Motor Hoenn EV-IV (`pokeruby`: `AXVS`, `AXVE`, `AXPS`, `AXPE`) — 22 símbolos dinámicos

Implementado en `src/lib/gbaRomEngine.ts`:
- `eSummary` (`0x02018000`): dirección fija en EWRAM de `struct PokemonSummaryScreen`.
- `SummaryInput` (`Task_HandleInput`): comprueba `gPaletteFade.active` (`0x80`), lee `gMain` (`+0x2E`), prueba `DPAD_UP/DOWN` (`0x40`/`0x80`) y `A_BUTTON` (`0x01`) consultando `curPageIndex` en `[eSummary + 0x0B]`.
- `SummaryScreen_PrintColoredText` (4 args): filtro estricto que descarta la variante de 5 argumentos (`sub sp, #...`) presente en `AXVE Rev 2`.

#### Direcciones reales verificadas — Hoenn (EV-IV)

| Símbolo | Rubí ES `AXVS` (Rev 1, `B980FFF5`) | Rubí EN `AXVE` (Rev 2, `AEAC73E6`) | Zafiro ES `AXPS` (Rev 1, `F2C88931`) | Zafiro EN `AXPE` (Rev 0, `554DEDC4`) |
| :--- | :---: | :---: | :---: | :---: |
| `gNatureNamePointers` | `0x083C4B38` | `0x083C1020` | `0x083C4874` | `0x083C105C` |
| `gTypeNames` | `0x081FE590` | `0x081F9888` | `0x081FE520` | `0x081F9800` |
| `SummaryInput` | `0x0809E3D0` | `0x0809E1BC` | `0x0809E3D0` | `0x0809E19C` |
| `ChangeMon` | `0x0809F3EC` | `0x0809F1D8` | `0x0809F3EC` | `0x0809F1B8` |
| `EnterSkills` | `0x080A02C4` | `0x080A00B0` | `0x080A02C4` | `0x080A0090` |
| `RedrawSkills` | `0x0809F884` | `0x0809F670` | `0x0809F884` | `0x0809F650` |
| `GetMon` | `0x0809F8AC` | `0x0809F698` | `0x0809F8AC` | `0x0809F678` |
| `Menu_PrintText` | `0x08072268` | `0x08071E70` | `0x0807226C` | `0x08071E54` |
| `Menu_BlankWindowRect` | `0x080722D4` | `0x08071EDC` | `0x080722D8` | `0x08071EC0` |
| `Menu_EraseWindowRect` | `0x0807229C` | `0x08071EA4` | `0x080722A0` | `0x08071E88` |
| `PrintColoredText` | `0x080A2230` | `0x080A2018` | `0x080A2230` | `0x080A1FF8` |
| `ConvertIntToDecimalStringN` | `0x08006F3C` | `0x08006DDC` | `0x08006F3C` | `0x08006DDC` |
| `PlaySE` | `0x08075950` | `0x080754B4` | `0x08075954` | `0x08075498` |
| `gMain` | `0x03001770` | `0x03001770` | `0x03001770` | `0x03001770` |
| `gTasks` | `0x03004B30` | `0x03004B20` | `0x03004B30` | `0x03004B20` |
| `gPaletteFade` | `0x0202F388` | `0x0202F388` | `0x0202F388` | `0x0202F388` |
| `gStringVar1` | `0x020231CC` | `0x020231CC` | `0x020231CC` | `0x020231CC` |

---

### 3. Motor Kanto EV-IV (`pokefirered`: `BPGS`, `BPGE`, `BPRS`, `BPRE`) — 29 símbolos dinámicos

Implementado en `src/lib/leafGreenRomEngine.ts`:
- Offsets en `*sMonSummaryScreenPtr` (`0x3308` bytes): `windowIds[7]` (`+0x3000`), `isEgg` (`+0x3200`), `curPageIndex` (`+0x3214`), `state3270` (`+0x3270`), `currentMon` (`+0x3290`).
- Localiza `BufferMonSkills` + `GetMonData`, `Task_HandleInput` (`0x3270` + `cmp r0, #5` + `mov pc, r0`), `ButtonA_HookSite` (`2001 4008 2800 D0xx`), `AddTextPrinterParameterized3` (`B570 B084` + `2102`/`2103`), `window.o`, `bg.o`, `LoadPalette` (2 llamadas a `CpuSet` + buffers separados `0x400`) y `sHpBarSpritesPtr` / `sExpBarSpritesPtr` (`28EF` / `303C` / `3078`).

#### Direcciones reales verificadas — Kanto (`BPGS`, `BPGE`, `BPRS`, `BPRE`)

| Símbolo | Verde Hoja ES `BPGS` (`2CA11D59`) | LeafGreen EN `BPGE` (`D69C96CC`) | Rojo Fuego ES `BPRS` (`9F08064E`) | FireRed EN `BPRE` (`DD88761C`) |
| :--- | :---: | :---: | :---: | :---: |
| `gBaseStats` | `0x0824FF28` | `0x08254760` | `0x0824FF4C` | `0x08254784` |
| `gNatureStatTable` | `0x0824E2EC` | `0x08252B24` | `0x0824E310` | `0x08252B48` |
| `gNatureNamePointers` | `0x0845DC70` | `0x08463880` | `0x0845E4E0` | `0x08463E60` |
| `gTypeNames` | `0x0824A8E8` | `0x0824F17C` | `0x0824A90C` | `0x0824F1A0` |
| `GetMonData` | `0x0803FAD4` | `0x0803FBE8` | `0x0803FAD4` | `0x0803FBE8` |
| `ConvertIntToDecimalStringN` | `0x08008DE4` | `0x08008E78` | `0x08008DE4` | `0x08008E78` |
| `PlaySE` | `0x08072304` | `0x080722CC` | `0x08072304` | `0x080722CC` |
| `AddTextPrinterParameterized3` | `0x0812E670` | `0x0812E4F4` | `0x0812E698` | `0x0812E51C` |
| `LoadPalette` | `0x08070424` | `0x080703EC` | `0x08070424` | `0x080703EC` |
| `AddWindow` / `RemoveWindow` | `0x08003C50` / `0x08003DA8` | `0x08003CE4` / `0x08003E3C` | `0x08003C50` / `0x08003DA8` | `0x08003CE4` / `0x08003E3C` |
| `RemovePageWindows` | `0x081385B4` | `0x081383EC` | `0x081385DC` | `0x08138414` |
| `CopyToVram` / `PutTilemap` | `0x08003E8C` / `0x08003F0C` | `0x08003F20` / `0x08003FA0` | `0x08003E8C` / `0x08003F0C` | `0x08003F20` / `0x08003FA0` |
| `ClearTilemap` / `FillRect` / `FillBuf` | `0x08004024` / `0x080042E4` / `0x080043C8` | `0x080040B8` / `0x08004378` / `0x0800445C` | `0x08004024` / `0x080042E4` / `0x080043C8` | `0x080040B8` / `0x08004378` / `0x0800445C` |
| `FillBg0` / `SchedBg` | `0x08002450` / `0x080020B8` | `0x08002454` / `0x080020BC` | `0x08002450` / `0x080020B8` | `0x08002454` / `0x080020BC` |
| `Task_HandleInput` | `0x081349E0` | `0x08134818` | `0x08134A08` | `0x08134840` |
| `ButtonA_HookSite` | `0x08134BF2` | `0x08134A2A` | `0x08134C1A` | `0x08134A52` |
| `Task_HandleInput_Exit` | `0x08134D3A` | `0x08134B72` | `0x08134D62` | `0x08134B9A` |
| `PrintControlsString_Tail` | `0x08136FD8` | `0x08136E10` | `0x08137000` | `0x08136E38` |
| `sTextColors` | `0x0845DDB4` | `0x084639C4` | `0x0845E624` | `0x08463FA4` |
| `gMain` / `gTasks` | `0x03003040` / `0x03004FE0` | `0x030030F0` / `0x03005090` | `0x03003040` / `0x03004FE0` | `0x030030F0` / `0x03005090` |
| `gPaletteFade` | `0x02037AB8` | `0x02037AB8` | `0x02037AB8` | `0x02037AB8` |
| `sMonSummaryScreenPtr` | `0x0203B140` | `0x0203B140` | `0x0203B140` | `0x0203B140` |
| `sHpBarSpritesPtr` / `sExpBarSpritesPtr` | `0x0203B160` / `0x0203B15C` | `0x0203B160` / `0x0203B15C` | `0x0203B160` / `0x0203B15C` | `0x0203B160` / `0x0203B15C` |
| `FreeSpace` principal | `0x087104DC` (`6079 KB`) | `0x08719B18` (`6041 KB`) | `0x08710DE4` (`6077 KB`) | `0x0871A23C` (`6039 KB`) |

---

### 3B. Motor Hoenn Esmeralda EV-IV (`pokeemerald`: `BPES`, `BPEE`) — 25 símbolos dinámicos

Implementado en `src/lib/emeraldRomEngine.ts` y `src/lib/emeraldPatcher.ts`:
- Offsets en `*sMonSummaryScreenPtr` (`0x0203CF1C`): `currentMon` (`+0x0C`), `currPageIndex` (`+0x40C8`), `windowIds[0..7]` (`+0x40CB`).
- Inyecta ventana BG0 nativa (`152×136 px`, `baseBlock=0x250`, Paleta 14 verde esmeralda) al pulsar **`A`** en `Task_HandleInput` (`ButtonA_HookSite` alineado a 4 bytes).

#### Direcciones reales verificadas — Esmeralda (`BPES`, `BPEE`)

| Símbolo | Esmeralda ES `BPES` (`8C4D3108`) | Emerald EN `BPEE` (`1F1C08FB`) |
| :--- | :---: | :---: |
| `gBaseStats` | `0x08326688` | `0x083203CC` |
| `gNatureStatTable` | `0x08324AD4` | `0x0831E818` |
| `gNatureNamePointers` | `0x0861F46C` | `0x0861CB50` |
| `gTypeNames` | `0x0832109C` | `0x0831AE38` |
| `GetMonData` / `ConvertInt` | `0x0806A518` / `0x08008CC0` | `0x0806A518` / `0x08008CC0` |
| `PlaySE` | `0x080A37B8` | `0x080A37A4` |
| `AddWindow` / `RemoveWindow` / `CopyToVram` | `0x08003380` / `0x08003574` / `0x08003658` | `0x08003380` / `0x08003574` / `0x08003658` |
| `PutTilemap` / `ClearTilemap` / `FillRect` / `FillBuf` | `0x0800378C` / `0x080038A4` / `0x08003B64` / `0x08003C48` | `0x0800378C` / `0x080038A4` / `0x08003B64` / `0x08003C48` |
| `ScheduleBgCopyTilemapToVram` | `0x081995C0` | `0x081999BC` |
| `AddTextPrinterParameterized4` | `0x08199AF0` | `0x08199EEC` |
| `Task_HandleInput` / `ButtonA_HookSite` / `Exit` | `0x081C0130` / `0x081C01CC` / `0x081C021E` | `0x081C0510` / `0x081C05AC` / `0x081C05FE` |
| `sMonSummaryScreenPtr` / `gMain` / `gTasks` / `gPaletteFade` / `gWindows` | `0x0203CF1C` / `0x030022C0` / `0x03005E00` / `0x02037FD4` / `0x02020004` | Idénticas |
| `FreeSpace` principal | `0x08E3CF70` (`1804 KB`) | `0x08E3CF70` (`1804 KB`) |

---

### 4. Motor Universal de Repelentes Reutilizables (`src/lib/reusableRepelEngine.ts`)

Firma dinámica en `0x068000..0x098000`:
- Localiza `UpdateRepelCounter()` buscando una función corta que construye `VAR_REPEL_STEP_COUNT` (`0x4021` en `pokeruby` o `0x4020` en `pokefirered` — admitiendo `mov+lsl+add` incluso con `dstReg != srcReg` o carga desde literal pool), llama a `VarGet`, decrementa en 1, llama a `VarSet` y si llega a `0` carga el puntero del script vanilla de expiración y llama a `ScriptContext1_SetupScript`.

#### Direcciones reales verificadas — Repelentes (10/10 ROMs)

| ROM | `UpdateRepelCounter` | `VarGet` | `VarSet` | `ScriptContext1_SetupScript` | Script Vanilla |
| :---: | :---: | :---: | :---: | :---: | :---: |
| `AXVS` | `0x08085A34` | `0x08069690` | `0x080696AC` | `0x080659F4` | `0x081C807A` |
| `AXVE` | `0x08085578` | `0x08069274` | `0x08069290` | `0x080655D8` | `0x081C33FC` |
| `AXPS` | `0x08085A34` | `0x08069694` | `0x080696B0` | `0x080659F8` | `0x081C800A` |
| `AXPE` | `0x08085558` | `0x08069258` | `0x08069274` | `0x080655BC` | `0x081C3376` |
| `BPGS` | `0x080830C4` | `0x0806E5A0` | `0x0806E5BC` | `0x08069BA8` | `0x081BF7CD` |
| `BPGE` | `0x0808308C` | `0x0806E568` | `0x0806E584` | `0x08069AE4` | `0x081BFB41` |
| `BPRS` | `0x080830F0` | `0x0806E5A0` | `0x0806E5BC` | `0x08069BA8` | `0x081BF7F1` |
| `BPRE` | `0x080830B8` | `0x0806E568` | `0x0806E584` | `0x08069AE4` | `0x081BFB65` |
| `BPES` | `0x080B5884` | `0x0809D6A8` | `0x0809D6C4` | `0x08098F0C` | `0x082AADEB` |
| `BPEE` | `0x080B5870` | `0x0809D694` | `0x0809D6B0` | `0x08098EF8` | `0x082A4B2A` |

---

### 5. Motor de Reloj Automático RTC en Hoenn (`src/lib/wallClockEngine.ts`)

Firmas dinámicas (`pokeruby` y `pokeemerald`):
1. **`RtcCalcLocalTime()` + `gLocalTime`**: en `pokeruby` (`0x002000..0x025000`) y en `pokeemerald` (`0x02A000..0x034000`, usando `gSaveBlock2Ptr + 0x98`).
2. **Bloque exacto de 22 bytes (`10:00 AM`) dentro de `CB2_StartWallClock()`** en `0x0C0000..0x180000`:
   - `pokeruby`: `00 22 0A 21 81 81 C2 81 02 82 42 82 82 82 02 81 96 21 49 00 41 81`.
   - `pokeemerald`: `0A 21 81 81 42 46 C2 81 02 82 42 82 82 82 02 81 96 21 49 00 41 81`.

#### Direcciones reales verificadas — Reloj RTC (6/6 ROMs de Hoenn)

| ROM | Bloque `10:00 AM` (`CB2_StartWallClock`) | Retorno (`+22B`) | `RtcCalcLocalTime` | `gLocalTime` (IWRAM) |
| :---: | :---: | :---: | :---: | :---: |
| `AXVS` | `0x0810AE18` | `0x0810AE2E` | `0x08009784` | `0x03004048` |
| `AXVE` | `0x0810A940` | `0x0810A956` | `0x080095B8` | `0x03004038` |
| `AXPS` | `0x0810AE18` | `0x0810AE2E` | `0x08009784` | `0x03004048` |
| `AXPE` | `0x0810A920` | `0x0810A936` | `0x080095B8` | `0x03004038` |
| `BPES` | `0x08134640` | `0x08134656` | `0x0802F588` | `0x03005CF8` |
| `BPEE` | `0x08134A28` | `0x08134A3E` | `0x0802F588` | `0x03005CF8` |

---

<a id="english"></a>

## 🇬🇧 English

All binary signatures and real verified addresses in the tables above apply identically across Spanish and English tooling:

1. **Universal Gen 3 Data Tables (`gBaseStats`, `gNatureStatTable`, `gNatureNamePointers`, `gTypeNames`):** Located strictly by byte patterns independent of ROM revision (`Rev 0/1/2`) or language (`ES/EN`).
2. **Hoenn Ruby/Sapphire EV-IV Engine (`pokeruby` — 22 dynamic symbols):** Verified across `AXVS` (`B980FFF5`), `AXVE` (`AEAC73E6`), `AXPS` (`F2C88931`), and `AXPE` (`554DEDC4`).
3. **Hoenn Emerald EV-IV Engine (`pokeemerald` — 25 dynamic symbols):** Verified across `BPES` (`8C4D3108`) and `BPEE` (`1F1C08FB`), resolving `window.o`, `AddTextPrinterParameterized4`, `ScheduleBgCopyTilemapToVram`, `LoadPalette`, and 4-byte-aligned `ButtonA_HookSite`.
4. **Kanto EV-IV Engine (`pokefirered` — 29 dynamic symbols):** Verified across `BPGS` (`2CA11D59`), `BPGE` (`D69C96CC`), `BPRS` (`9F08064E`), and `BPRE` (`DD88761C`).
5. **Universal Reusable Repels Engine (`reusableRepelEngine.ts`):** Verified across all **10/10 ROMs** (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPES`, `BPEE`, `BPGS`, `BPGE`, `BPRS`, `BPRE`).
6. **Hoenn Auto-RTC Bedroom Wall Clock (`wallClockEngine.ts`):** Structurally locates `RtcCalcLocalTime()` + `gLocalTime` and the exact 22-byte `10:00 AM` init block inside `CB2_StartWallClock()` across all **6/6 Hoenn ROMs** (`AXVS`, `AXVE`, `AXPS`, `AXPE`, `BPES`, `BPEE`).
