# WebTiled

**Редактор карт для Rusted Warfare · формат `.tmx` · Beta 0.10**

[![Version](https://img.shields.io/badge/version-0.10--beta-8cf.svg)](#)
[![Format](https://img.shields.io/badge/format-.tmx-orange.svg)](#)
[![Language](https://img.shields.io/badge/lang-EN%20%7C%20RU%20%7C%20FA-blue.svg)](#)
[![Discord](https://img.shields.io/badge/Discord-teoshebo-5865F2.svg)](https://discord.com/users/709138215935934525)

**WebTiled** — браузерный редактор карт для **Rusted Warfare** (`.tmx`). Заменяет NotTiled и добавляет семантические *Types*, процедурный генератор, изометрический 3D-вид, склейку карт, референс-слой, направляющие, зеркалирование карты, TNS Duplicator, Atlas Builder и восстановление TNS из атласов 3×5.

> Вопросы и обратная связь: **teoshebo** в Discord — [discord.com/users/709138215935934525](https://discord.com/users/709138215935934525)

Полное руководство: **WebTiledDoc.html** — RU / EN / FA (فارسی, RTL).  
Интерфейс редактора: **EN / RU / FA** — переключение в **⚙ → ЯЗЫК** (поддерживаются английский, русский и персидский с RTL-вёрсткой и шрифтом Vazirmatn).

---

## Что нового в 0.10

- **Персидский интерфейс (فارسی)**: перевод всех панелей, модальных окон, подсказок, статусов и документации; RTL-вёрстка, шрифт Vazirmatn, переключение языка в настройках.
- **Окно сохранения**: `Save` / `Сохранить` и `Ctrl+S` открывают небольшое окно с тремя вариантами — «Сохранить как rwmod» (проект `.rwmod`), «Сохранить TMX» (просто карта) и «Сохранить _map.png» (скриншот 500×500).
- **Восстановление TNS**: при открытии карты без `types_config` (или с пустым) типы TNS восстанавливаются из атласов 3×5 по `minitns.ini`; в TYPES есть ручная кнопка «↺ Восстановить TNS».
- **Export в Utils**: чистый экспорт TMX перенесён в окно `Utils` и требует подтверждения.
- **Зеркало карты и края TNS**: направленные edge-тайлы (включая `large-rock` и края без solid) заменяются на противоположные по оси отражения.
- **Стартовый экран и топбар**: три равноправных кнопки на старте (`Создать новую карту`, `Загрузить проект`, `Склеить карты`), кнопка `Merge` перед сохранением.

---

## Что нового в 0.9

- **ATLASES — «Вставить PNG»**: встраивает PNG как новый `embedded_png`-тайлсет.
- **Тайлы без изображения**: плейсхолдер-шахматка с ID и сеткой; элемент списка помечается `⚠`.
- **TNS «Дублёр»**: копия TNS с произвольной яркостью; пресеты `Light Preset` (+5%, приоритет +0.05) и `Dark Preset` (−5%, приоритет −0.05).
- **Generator — Reference → TNS / Landscape**: разбор цветного PNG по цветам (допуск 5%), автоподбор TNS по 5-му (`solid`) тайлу в Lab, библиотека MiniTNS и гипотетические дублёры ±5%, уникальное назначение, слоёные горы с collision-тайлсетом (свойства `cliff`/`rock`, TNS-схема краёв), детерминированное «Случайное отклонение» ширины террас.
- **Generator** вынесен в отдельное окно; **tmx.js** красиво форматирует TMX и переносит длинный base64; тёмные скроллбары; две колонки инструментов при нехватке высоты.
- **Карта**: `.rwmod` — ZIP-контейнер с расширением `.rwmod`; `Open` принимает `.tmx`, `.rwmod`, `.zip` и показывает список карт из архива.
- **Маркеры стартов и respool**: тёмно-серый круг, цветная только цифра игрока (палитра RW 1–10), общая отрисовка `RW.Markers.drawStart()` для 2D, 3D и PNG-экспорта.
- **Выделение и библиотека структур**, `SELECT`-инструмент; копирование из видимых/активного слоя, вставка с превью, сохранение структуры в проект.

---

## Быстрый старт

1. Открой `webtiled.html` в современном браузере.
2. Нажми **📂 Открыть** или перетащи `.tmx` / `.rwmod` / `.zip` на полотно (или создай новую карту на стартовом экране).
3. Рисуй карту, используя панели ATLASES, TYPES, GENERATOR, 3D.
4. Для служебных операций открой **Утилиты** на левой панели.
5. Сохрани проект кнопкой **💾 Сохранить** — выбери `.rwmod`, чистый TMX или `_map.png`.

---

## Ключевые возможности

- **Types** — семантический автотайл по приоритетам: Solids, Edges, Inner corners.
- **TNS** — приоритеты, роли краёв, дублёр яркости, импорт MiniTNS, библиотека и восстановление из 3×5 атласов.
- **Generator** — heightmap, шум, симметрия, реки, auto points, reference PNG → TNS/горы.
- **3D-вид** — изометрический предпросмотр с экспортом PNG и маркерами.
- **Merge / Map Mirror** — склейка нескольких карт и зеркалирование с учётом edge-тайлов TNS.
- **Atlas Builder** — сборка атласов из тайлов с 30-шаговым undo/redo.
- **Выделение и библиотека структур** — копирование, вставка, повторное использование.
- **GUIDES и Reference** — направляющие и референс только для редактора (не попадают в `.tmx` и экспорт).
- **Локализация** — EN / RU / FA, RTL для фарси, выбор языка в настройках.

---

## Горячие клавиши

| Клавиша | Действие |
|---|---|
| `B` | Brush |
| `T` | Terrain |
| `C` | Select / Copy |
| `E` | Eraser |
| `R` | Rect |
| `F` | Fill |
| `I` | Picker |
| `P` | Pan |
| `Shift` + `F` | Type Fill — заливка выбранным TNS поверх другого |
| `Shift` + `Клик` | Wall Creator: отложенная очистка Ground (Defer Void) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Ctrl+S` | Save |
| `Esc` | Отмена режима pick |

---

## Формат и ограничения

- Формат карты: `.tmx` для Rusted Warfare; проект — `.rwmod` (ZIP с TMX, свойствами, библиотекой, атласами и PNG-превью).
- Слои: `Ground`, `Items0`, `Units`, `Items1`, `Items2`, `Items`, далее при наличии.
- `GUIDES` и `Reference` не сохраняются в `.tmx` и не попадают в PNG-экспорт.
- Автосохранения нет. Несохранённые изменения теряются при перезагрузке.
- Склейка карт заменяет текущую карту без undo.
- Чистый экспорт TMX (`Utils → Экспорт (чистый TMX)`) удаляет `types_config`, `webtiled_library`, `webtiled_atlases` и другие `webtiled_*` свойства.

---

## English summary

**WebTiled** is a browser-based map editor for **Rusted Warfare** (`.tmx`). Version **0.10 beta** adds a Persian (فارسی) interface and documentation with full RTL layout and the Vazirmatn font, alongside English and Russian. It includes semantic *Types*, TNS duplicator and automatic TNS restoration from 3×5 atlases, a reference-to-TNS procedural generator with layered mountains, a save dialog (`.rwmod` project / clean TMX / 500×500 PNG), Utils-only clean export with confirmation, map merging, a selection structure library, 3D view, Atlas Builder and map mirroring that flips directional TNS edge tiles.

Documentation: **WebTiledDoc.html** — EN / RU / FA.
