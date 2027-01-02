(function(RW) {
  'use strict';
  const App = RW.App = RW.App || {};

  // STATE
  App.mapModel = null; App.renderer = null; App.layersPanel = null;
  App.setMapUIState = function(hasMap) {
    const root = document.getElementById('app');
    const welcome = document.getElementById('welcomeScreen');
    if (root) root.classList.toggle('no-map', !hasMap);
    if (welcome) welcome.classList.toggle('hidden', !!hasMap);
  };
  App.brushPanel = null; App.tilesetTabs = null;
  App.typesModel = new RW.TypesModel(); App.typesPanel = null;
  App.generator = null; App.activeTypeId = null; App.activeTool = 'pan';
  App.activeLayer = null; App.brushGroup = [];
  App.brushSettings = { size: 1, shape: 'square' };
  App.activeClassicTerrain = null;
  App.classicMaskCache = new Map(); App.classicEmptyCache = new Map();
  App.pickMode = null; App.drag = { active: false, x: 0, y: 0 };
  App.painting = false; App.strokeChanges = null; App.strokeBound = null;
  App.rectStart = null; App.rectCurrent = null; App.lastPaintKey = null;
  App._pendingImportTilesets = [];
  App.pendingVoidChanges = []; // [Patch 0.7.2]

  // [Patch 0.7.3] SELECTION / CLIPBOARD / STRUCTURES
  App.selection = null;
  App.selectionLayerMode = 'visible';
  App.clipboard = null;
  App.pasteMode = false;
  App.pasteData = null;
  App.brushStructure = null;
  App.structureLibrary = [];
  App.atlasProjects = [];

  // GUIDES
  App.helpers = []; App.activeGuideType = 'line';
  App.guideDrawStart = null; App.guideDrawCurrent = null;
  App.lastSelection = null; App.guideMode = 'create';
  App.guideSymmetry = { h: false, v: false, d: false, ad: false };
  App.selectedGuideIdx = -1; App.activeGuideNode = null;

  // TEMP FILL
  App.tempEmptyFill = false; App.tempTypeFill = false;
  App.prevTool = null; App.prevBrush = null;

  // REFERENCE
  App.refImage = null; App.refHandle = null;

  // SETTINGS
  App.settings = RW.Storage.loadSettings();
  if (App.settings.showMarkers == null) App.settings.showMarkers = false;
  if (App.settings.markerScale == null) App.settings.markerScale = 1;
  if (App.settings.canvasBg == null) App.settings.canvasBg = '#0a0a0a';
  if (App.settings.atlasBg == null) App.settings.atlasBg = '#0a0a0a';
  if (App.settings.lang == null) App.settings.lang = 'en';
  if (App.settings.reference == null) App.settings.reference = { path: '', opacity: 0.5, mode: 'overlay' };
  if (App.settings.reference.path == null) App.settings.reference.path = '';
  if (App.settings.reference.opacity == null) App.settings.reference.opacity = 0.5;
  if (App.settings.reference.mode == null) App.settings.reference.mode = 'overlay';
  RW.Storage.saveSettings(App.settings);

  // POINTER
  App.pointers = new Map(); App.drawingPointerId = null;
  App.longTapTimer = null; App.longTapFired = false;
  App.longTapStart = { x: 0, y: 0 }; App.multiPointerActive = false;
  App.lastPinchDist = 0; App.lastPinchMidX = 0; App.lastPinchMidY = 0;
  App.pressedKeys = new Set(); App.panKeys = new Set(); App.panRaf = null;

  App._markersCache = null;

  App.mobile = {
    isMobile: () => window.matchMedia('(max-width: 820px), ((max-width: 1024px) and (pointer: coarse))').matches,
    rightOpen: false, bottomOpen: false
  };

  // DOM REFS
  App.on = function(id, event, handler) {
    const e = document.getElementById(id);
    if (e) e.addEventListener(event, handler);
    return e;
  };
  App.el = function(id) { return document.getElementById(id); };

  App.cv = App.el('cv'); App.wrap = App.el('wrap');
  App.infoEl = App.el('info'); App.fpsEl = App.el('fps');
  App.zoomVal = App.el('zoomVal'); App.layersEl = App.el('layers');
  App.brushListEl = App.el('brushList'); App.brushTotalEl = App.el('brushTotal');
  App.brushSettingsEl = App.el('brushSettings');
  App.classicListEl = App.el('classicList'); App.classicPanelEl = App.el('classicPanel');
  App.tnsListEl = App.el('tnsList'); App.tnsPanelEl = App.el('tnsPanel');
  App.tsTabsListEl = App.el('tsTabsList'); App.tsBodyEl = App.el('tsBody');
  App.typesBodyEl = App.el('typesBody');
  App.bottomEl = App.el('bottom'); App.bottomGrabberEl = App.el('bottomGrabber');
  App.toolsEl = App.el('tools'); App.mapNameEl = App.el('mapName');
  App.pickBannerEl = App.el('pickBanner'); App.pickBannerTextEl = App.el('pickBannerText');
  App.warnBannerEl = App.el('warnBanner'); App.warnBannerTextEl = App.el('warnBannerText');

  // STATUS → PROXY
  const logConsoleEl = document.getElementById('logConsole');
  let logs = [];
  let logEntries = [];
  const renderStatusLog = () => {
    // Full session history as plain "[time] text" lines. The overlay is
    // toggled by the 💬 button and sits above everything (z-index 2000).
    const localizedEntries = logEntries.map(e => ({
      time: e.time, raw: e.raw, text: localizeLegacyText(e.raw)
    }));
    logs = localizedEntries.map(e => '[' + e.time + '] ' + e.text);
    if (logConsoleEl) {
      logConsoleEl.textContent = '';
      const frag = document.createDocumentFragment();
      for (const line of logs) {
        const row = document.createElement('div');
        row.textContent = line;
        frag.appendChild(row);
      }
      logConsoleEl.appendChild(frag);
      if (!logConsoleEl.classList.contains('hidden')) {
        logConsoleEl.scrollTop = logConsoleEl.scrollHeight;
      }
    }
    if (typeof App.onStatusLogUpdated === 'function') {
      try { App.onStatusLogUpdated(localizedEntries); }
      catch (err) { console.warn('Status log listener failed:', err); }
    }
  };
  App.refreshStatusLog = renderStatusLog;
  App.getStatusLog = () => logEntries.map(e => ({
    time: e.time, raw: e.raw, text: localizeLegacyText(e.raw)
  }));
  const originalStatusEl = document.getElementById('status');
  if (originalStatusEl) originalStatusEl.style.display = 'none';

  App.statusEl = new Proxy(originalStatusEl || {}, {
    set: function(target, prop, value) {
      if (prop === 'textContent') {
        if (!value) return true;
        const time = new Date().toLocaleTimeString('ru-RU', {
          hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        // Keep the unlocalized text so switching the UI language can rebuild
        // the visible log (including entries written while in Persian).
        logEntries.push({ time, raw: String(value) });
        renderStatusLog();
        return true;
      }
      target[prop] = value;
      return true;
    },
    get: function(target, prop) {
      if (prop === 'textContent') return logs[logs.length - 1] || '';
      return target[prop];
    }
  });

  App.updateZoomLabels = function() {
    if (!App.renderer) return;
    const v = App.renderer.view.zoom.toFixed(2);
    const d = App.el('zoomVal'); if (d) d.textContent = v;
    const m = App.el('utilZoomVal'); if (m) m.textContent = v;
  };
  App.applyAtlasBg = function(v) {
    document.documentElement.style.setProperty('--atlas-bg', v || '#0a0a0a');
  };

  // ═══════════════════════════════════════════════
  // I18N [v0.8]
  // An honest two-way language switch. Static markup uses
  // data-en / data-ru (plus -title / -ph variants). Dynamic UI
  // uses App.L(en, ru) or App.t(key, vars). Every builder is
  // re-run on language change through App.refreshLanguageUI().
  // ═══════════════════════════════════════════════
  const I18N = {
    en: {
      'title':'WebTiled','btn.new':'New','btn.open':'Open','btn.save':'Save','btn.export':'Export','btn.resize':'Size',
      'btn.merge':'Merge','btn.exportMap':'_map','btn.savePreview':'Save Preview','btn.fit':'Fit',
      'btn.reset':'1:1','btn.ref':'REF','btn.fullscreen':'Fullscreen','btn.exitFullscreen':'Exit Fullscreen',
      'field.filename':'Filename','field.zoom':'Zoom','status.idle':'Load .tmx or .rwmod file',
      'tab.atlases':'ATLASES','tab.types':'TYPES','tab.gen':'GENERATOR','tab.v3':'3D',
      'settings.title':'SETTINGS','settings.language':'LANGUAGE','settings.appearance':'APPEARANCE',
      'settings.canvasBg':'Editor background','settings.atlasBg':'Atlas / tiles background',
      'settings.markers':'MARKERS','settings.showMarkers':'Show markers','settings.markerSize':'Marker size',
      'settings.apply':'APPLY','settings.cancel':'CANCEL','settings.close':'Close',
      'ref.title':'REFERENCE','ref.status':'Status','ref.pick':'Choose file','ref.clear':'Remove',
      'ref.opacity':'Opacity','ref.underlay':'Place under map (else overlay)',
      'ref.hint':'Reference is not saved into .tmx and not included in Save _map.png. Chrome/Edge remember the file path between sessions.'
    },
    ru: {
      'title':'WebTiled','btn.new':'Новый','btn.open':'Открыть','btn.save':'Сохранить','btn.export':'Экспорт','btn.resize':'Размер',
      'btn.merge':'Склейка','btn.exportMap':'_map','btn.savePreview':'Скриншот','btn.fit':'Вписать',
      'btn.reset':'1:1','btn.ref':'Реф','btn.fullscreen':'На весь экран','btn.exitFullscreen':'Выйти',
      'field.filename':'Имя файла','field.zoom':'Зум','status.idle':'Загрузи .tmx или .rwmod файл',
      'tab.atlases':'АТЛАСЫ','tab.types':'ТИПЫ','tab.gen':'ГЕНЕРАТОР','tab.v3':'3D',
      'settings.title':'НАСТРОЙКИ','settings.language':'ЯЗЫК','settings.appearance':'ВНЕШНИЙ ВИД',
      'settings.canvasBg':'Фон редактора','settings.atlasBg':'Фон атласов',
      'settings.markers':'МАРКЕРЫ','settings.showMarkers':'Показывать маркеры','settings.markerSize':'Размер маркеров',
      'settings.apply':'ПРИМЕНИТЬ','settings.cancel':'ОТМЕНА','settings.close':'Закрыть',
      'ref.title':'РЕФЕРЕНС','ref.status':'Статус','ref.pick':'Выбрать файл','ref.clear':'Удалить',
      'ref.opacity':'Прозрачность','ref.underlay':'Под карту (иначе поверх)',
      'ref.hint':'Референс не сохраняется в .tmx и не попадает в _map.png. Chrome/Edge запоминают путь между сессиями.'
    },
    fa: {
      'title':'WebTiled','btn.new':'جدید','btn.open':'باز کردن','btn.save':'ذخیره','btn.export':'خروجی','btn.resize':'اندازه',
      'btn.merge':'ادغام','btn.exportMap':'_map','btn.savePreview':'اسکرین‌شات','btn.fit':'جا دادن',
      'btn.reset':'1:1','btn.ref':'مرجع','btn.fullscreen':'تمام‌صفحه','btn.exitFullscreen':'خروج از تمام‌صفحه',
      'field.filename':'نام فایل','field.zoom':'بزرگ‌نمایی','status.idle':'فایل .tmx یا .rwmod را بارگذاری کنید',
      'tab.atlases':'اطلس‌ها','tab.types':'انواع','tab.gen':'GENERATOR','tab.v3':'3D',
      'settings.title':'تنظیمات','settings.language':'زبان','settings.appearance':'ظاهر',
      'settings.canvasBg':'پس‌زمینه ویرایشگر','settings.atlasBg':'پس‌زمینه اطلس / کاشی‌ها',
      'settings.markers':'نشانگرها','settings.showMarkers':'نمایش نشانگرها','settings.markerSize':'اندازه نشانگرها',
      'settings.apply':'اعمال','settings.cancel':'لغو','settings.close':'بستن',
      'ref.title':'مرجع','ref.status':'وضعیت','ref.pick':'انتخاب فایل','ref.clear':'حذف',
      'ref.opacity':'شفافیت','ref.underlay':'قرارگیری زیر نقشه (در غیر این صورت روی آن)',
      'ref.hint':'مرجع در فایل .tmx ذخیره نمی‌شود و در ذخیره پیش‌نمایش نمی‌آید. Chrome/Edge مسیر فایل را بین نشست‌ها به خاطر می‌سپارند.'
    }
  };
  let currentLang = I18N[App.settings.lang] ? App.settings.lang : 'en';

  function interpolate(text, vars) {
    if (!vars) return text;
    return String(text).replace(/\{(\w+)\}/g, (m, k) =>
      (vars[k] != null ? vars[k] : m));
  }

  App.I18N = {
    get lang() { return currentLang; },
    isRu() { return currentLang === 'ru'; },
    t(key, vars) {
      const d = I18N[currentLang] || I18N.en;
      const val = (d[key] != null) ? d[key] : (I18N.en[key] != null ? I18N.en[key] : key);
      return interpolate(val, vars);
    },
    apply() {
      document.documentElement.lang = currentLang;
      document.documentElement.dir = currentLang === 'fa' ? 'rtl' : 'ltr';
      const faTr = (currentLang === 'fa' && RW.FA && typeof RW.FA.tr === 'function')
        ? RW.FA.tr : null;
      // Phrase-level static markup: data-en="English" data-ru="Русский"
      // (and data-fa="فارسی"; Persian falls back to the JS dictionary).
      document.querySelectorAll('[data-en]').forEach(e => {
        let v;
        if (currentLang === 'fa') {
          v = e.dataset.fa != null ? e.dataset.fa : (faTr ? faTr(e.dataset.en) : e.dataset.en);
        } else {
          v = e.dataset[currentLang] != null ? e.dataset[currentLang] : e.dataset.en;
        }
        if (v != null) e.textContent = v;
      });
      document.querySelectorAll('[data-en-title]').forEach(e => {
        let v;
        if (currentLang === 'fa') {
          v = e.dataset.faTitle != null ? e.dataset.faTitle : (faTr ? faTr(e.dataset.enTitle) : e.dataset.enTitle);
        } else {
          v = e.dataset[currentLang + 'Title'] != null
            ? e.dataset[currentLang + 'Title'] : e.dataset.enTitle;
        }
        if (v != null) e.title = v;
      });
      document.querySelectorAll('[data-en-ph]').forEach(e => {
        let v;
        if (currentLang === 'fa') {
          v = e.dataset.faPh != null ? e.dataset.faPh : (faTr ? faTr(e.dataset.enPh) : e.dataset.enPh);
        } else {
          v = e.dataset[currentLang + 'Ph'] != null
            ? e.dataset[currentLang + 'Ph'] : e.dataset.enPh;
        }
        if (v != null) e.placeholder = v;
      });
      document.querySelectorAll('[data-i18n]').forEach(e => { e.textContent = this.t(e.dataset.i18n); });
      const t = document.querySelector('title');
      if (t) t.textContent = this.t('title');
      if (typeof App.localizeLegacyUI === 'function') App.localizeLegacyUI();
    },
    set(lang) {
      if (!I18N[lang]) return;
      currentLang = lang;
      App.settings.lang = lang;
      RW.Storage.saveSettings(App.settings);
      this.apply();
      if (typeof App.updateMobileBrushBtn === 'function') App.updateMobileBrushBtn();
      if (typeof App.updateFullscreenBtn === 'function') App.updateFullscreenBtn();
      if (typeof App.refreshLanguageUI === 'function') App.refreshLanguageUI();
    }
  };
  RW.I18N = App.I18N;

  // Short helper for dynamic strings: App.L('English', 'Русский')
  // For Persian the English source string is localized through RW.FA.tr();
  // unknown fragments stay in English as a graceful fallback.
  App.L = function(en, ru) {
    if (currentLang === 'ru') return ru != null ? ru : en;
    if (currentLang === 'fa') {
      if (RW.FA && typeof RW.FA.tr === 'function') {
        const t = RW.FA.tr(en);
        return t != null ? t : en;
      }
      return en;
    }
    return en;
  };
  // Alias with interpolation support.
  App.t = function(key, vars) { return App.I18N.t(key, vars); };

  // Fallback localization for legacy panels which still create their labels
  // directly in JavaScript.  It also observes newly created controls, so a
  // panel opened after changing language cannot retain stale captions.
  // New code should prefer App.L(), but this bridge keeps the whole existing
  // interface bilingual while the old UI is gradually split into components.
  const LEGACY_PHRASES = [
    ['Save (Project)', 'Сохранить проект'], ['Save Preview', 'Скриншот'],
    ['New empty map', 'Новая пустая карта'], ['Open a map first', 'Сначала открой карту'],
    ['Open TMX map', 'Открыть карту TMX'], ['Export clean game TMX without TNS properties and structure library', 'Экспорт чистого игрового TMX без свойств TNS и библиотеки структур'],
    ['Filename for saving', 'Имя файла для сохранения'], ['Merge multiple maps', 'Склеить несколько карт'],
    ['Save preview as PNG 500×500', 'Сохранить превью PNG 500×500'], ['Add EMPTY to brush', 'Добавить ПУСТО в кисть'],
    ['Flood dominant type (≥3 neighbors)', 'Залить доминирующий тип (≥3 соседей)'],
    ['Load a map to see atlases', 'Открой карту, чтобы увидеть атласы'],
    ['Select cells without placing tiles', 'Выбирать ячейки без размещения'], ['Clear selected cell', 'Очистить выбранную ячейку'],
    ['Import PNG into the palette', 'Импортировать PNG в палитру'], ['Create or edit a composed atlas', 'Создать или редактировать собранный атлас'],
    ['Edit this atlas in Atlas Builder', 'Редактировать этот атлас в редакторе атласов'],
    ['Add tileset from PNG or TMX', 'Добавить тайлсет из PNG или TMX'], ['Delete this tileset', 'Удалить этот тайлсет'],
    ['Edit tile (terrain / properties). Shift+Click selects multiple.', 'Редактировать тайл (террейн / свойства). Shift+клик выбирает несколько.'],
    ['Show tile IDs', 'Показать ID тайлов'], ['Sub-grid every 10 px', 'Подсетка через каждые 10 px'],
    ['Solid tile index', 'Индекс солида'], ['Type / Solid (Y)', 'Тип / солид (Y)'],
    ['Move (M)', 'Перемещение (M)'], ['Brush (B)', 'Кисть (B)'], ['Terrain (T)', 'Террейн (T)'],
    ['Erase (E)', 'Ластик (E)'], ['Rect (R)', 'Прямоугольник (R)'], ['Select / Copy (C)', 'Выделение / копирование (C)'],
    ['Fill (F)', 'Заливка (F)'], ['Picker (K)', 'Пипетка (K)'], ['Guides (G)', 'Направляющие (G)'], ['Autotile area', 'Автотайлинг области'],
    ['Left replaces Right', 'Левое заменяет правое'], ['Right replaces Left', 'Правое заменяет левое'],
    ['Top replaces Bottom', 'Верхнее заменяет нижнее'], ['Bottom replaces Top', 'Нижнее заменяет верхнее'],
    ['Top-Left to all 4', 'Верхний левый во все 4'],
    ['MINI TNS LIBRARY', 'БИБЛИОТЕКА MINI TNS'], ['Search by name...', 'Поиск по имени...'],
    ['Name ▲', 'Имя ▲'], ['Name ▼', 'Имя ▼'], ['Ready.', 'Готово.'], ['Loading...', 'Загрузка...'],
    ['Nothing found', 'Ничего не найдено'], ['Library is empty', 'Библиотека пуста'], ['TAGS:', 'ТЕГИ:'], ['clear', 'очистить'],
    ['IMPORT TILESETS FROM .TMX', 'ИМПОРТ ТАЙЛСЕТОВ ИЗ .TMX'], ['Add Selected', 'Добавить выбранные'],
    ['MERGE MAPS', 'СКЛЕЙКА КАРТ'], ['PRIORITY · top wins overlap', 'ПРИОРИТЕТ · верхний побеждает при наложении'],
    ['+ ADD MAP', '+ ДОБАВИТЬ КАРТУ'], ['Empty', 'Пусто'], ['SNAP', 'ПРИВЯЗКА'],
    ['STRUCTURES / SELECTION', 'СТРУКТУРЫ / ВЫДЕЛЕНИЕ'], ['GUIDES MANAGER', 'МЕНЕДЖЕР НАПРАВЛЯЮЩИХ'],
    ['CLASSIC TERRAIN', 'КЛАССИЧЕСКИЙ ТЕРРЕЙН'], ['SOURCE TILES', 'ИСХОДНЫЕ ТАЙЛЫ'], ['COMPOSED ATLAS', 'СОБРАННЫЙ АТЛАС'],
    ['SAVED ATLAS PROJECTS', 'СОХРАНЁННЫЕ ПРОЕКТЫ АТЛАСОВ'], ['ATLAS BUILDER', 'РЕДАКТОР АТЛАСОВ'],
    ['New atlas', 'Новый атлас'], ['Save atlas', 'Сохранить атлас'], ['New map', 'Новая карта'],
    ['MOVE', 'ДВИГ'], ['BRUSH', 'КИСТЬ'], ['TYPE', 'ТИП'], ['TERRAIN', 'ТЕРЕН'], ['ERASE', 'ЛАСТИК'],
    ['RECT', 'ПРЯМ'], ['SELECT', 'ВЫБОР'], ['FILL', 'ЗАЛИВ'], ['PICK', 'ПИПЕТ'], ['GUIDE', 'ГАЙД'], ['AUTO', 'АВТО'],
    ['New', 'Новый'], ['Open', 'Открыть'], ['Export', 'Экспорт'], ['Undo', 'Отмена'], ['Redo', 'Повтор'],
    ['Merge', 'Склейка'], ['Utils', 'Утилиты'], ['Settings', 'Настройки'], ['Documentation', 'Документация'],
    ['Reference', 'Референс'], ['Fullscreen', 'На весь экран'], ['Exit Fullscreen', 'Выйти из полноэкранного режима'],
    ['Cancel', 'Отмена'], ['Close', 'Закрыть'], ['Remove', 'Удалить'], ['Delete', 'Удалить'], ['Clear', 'Очистить'],
    ['Apply', 'Применить'], ['Fit', 'Вписать'], ['Size', 'Размер'], ['Zoom', 'Зум'], ['Language', 'Язык'],
    ['LAYERS', 'СЛОИ'], ['BRUSH', 'КИСТЬ'], ['TYPES', 'ТИПЫ'], ['ATLASES', 'АТЛАСЫ'], ['GENERATOR', 'ГЕНЕРАТОР'],
    ['APPEARANCE', 'ВНЕШНИЙ ВИД'], ['MARKERS', 'МАРКЕРЫ'], ['MAP MIRROR', 'ЗЕРКАЛО КАРТЫ'],
    ['Copy', 'Копировать'], ['Cut', 'Вырезать'], ['Paste', 'Вставить'], ['All', 'Всё'], ['Color', 'Цвет'],
    ['Copy from:', 'Копировать из:'], ['visible layers', 'видимых слоёв'], ['active layer', 'активного слоя'],
    ['Create', 'Создать'], ['Select', 'Выбор'], ['Line', 'Линия'], ['Rect', 'Прямоуг.'], ['Circle', 'Круг'], ['Point', 'Точка'],
    ['Clear All', 'Очистить всё'], ['Properties', 'Свойства'], ['Priority', 'Приоритет'], ['Name', 'Имя'],
    ['Edge Layer', 'Слой краёв'], ['Solids', 'Солиды'], ['Edges', 'Края'], ['Inner', 'Внутренние'],
    ['Add type', 'Добавить тип'], ['Import MiniTNS', 'Импорт MiniTNS'], ['Library', 'Библиотека'],
    ['No map', 'Нет карты'], ['No types', 'Нет типов'], ['No tilesets', 'Нет тайлсетов'], ['No image', 'Нет изображения'],
    ['Error:', 'Ошибка:'], ['Settings applied', 'Настройки применены'], ['Selection cleared', 'Выделение снято'],
    ['Clipboard empty', 'Буфер пуст'], ['Paste canceled', 'Вставка отменена'], ['Nothing to undo', 'Нечего отменять'],
    ['Nothing to redo', 'Нечего повторять'], ['Pick cancelled', 'Выбор отменён'], ['Picker: empty', 'Пипетка: пусто'],
    ['No type selected or no solids', 'Тип не выбран или в нём нет солидов'], ['Brush empty', 'Кисть пуста'],
    ['Open a map first', 'Сначала открой карту'], ['Parsing...', 'Разбор...'], ['Loading new.tmx...', 'Загрузка new.tmx...'],
    ['Imported ', 'Импортировано '], ['Tileset added: ', 'Тайлсет добавлен: '], ['Tileset error: ', 'Ошибка тайлсета: '],
    ['Exported: ', 'Экспортировано: '], ['Export error: ', 'Ошибка экспорта: '], ['Reference cleared', 'Референс удалён']
    ,['Size', 'Размер'], ['Shape', 'Форма'], ['Square', 'Квадрат'], ['Circle', 'Круг'],
    ['STRUCTURE', 'СТРУКТУРА'], ['EMPTY', 'ПУСТО'], ['No tiles in atlas. +EMPTY adds one.', 'В атласе нет тайлов. +ПУСТО добавит один.'],
    ['No terrain types loaded', 'Нет загруженных типов террейна'], ['No terrain types in tilesets. Add them in ATLASES → Terrain.', 'В тайлсетах нет типов террейна. Добавь их в АТЛАСЫ → Террейн.'],
    ['No types. Open TYPES and create one.', 'Нет типов. Открой ТИПЫ и создай тип.'], ['No tilesets', 'Нет тайлсетов'],
    ['Zoom: ', 'Зум: '], ['Terrain', 'Террейн'], ['Edit', 'Редактировать'], ['Tile grid', 'Сетка тайлов'],
    ['Structure: ', 'Структура: '], ['click the map', 'кликни по карте'], ['Multi-tile selection', 'Выбор нескольких тайлов'],
    ['Left: place · Right: clear', 'ЛКМ: разместить · ПКМ: очистить'], ['Drag: tile to brush · Shift+click: add to brush · Wheel: zoom · MMB: pan', 'Перетащи: тайл в кисть · Shift+клик: добавить в кисть · Колесо: зум · СКМ: панорама'],
    ['No image', 'Нет изображения'], ['Tile #', 'Тайл #'], ['Multi-Tile Edit', 'Редактирование нескольких тайлов'],
    ['tiles selected', 'тайлов выбрано'], ['+ property', '+ свойство'], ['Property name:', 'Имя свойства:'], ['value', 'значение'],
    ['Terrain Types', 'Типы террейна'], ['name', 'имя'], ['+ Terrain', '+ Террейн'], ['No terrain', 'Нет террейна'],
    ['Delete this terrain', 'Удалить этот террейн'], ['Show in atlas', 'Показать в атласе'], ['Solid', 'Солид'],
    ['Add Type', 'Добавить тип'], ['Delete Type', 'Удалить тип'], ['No types. Use "Add Type", "Import MiniTNS" or "Library".', 'Нет типов. Используй «Добавить тип», «Импорт MiniTNS» или «Библиотека».'],
    ['Pick...', 'Выбрать...'], ['+ From atlas', '+ Из атласа'], ['Weight', 'Вес'], ['No solids', 'Нет солидов'],
    ['Corners + sides', 'Углы + стороны'], ['Inner corners', 'Внутренние углы'],
    ['Atlas: select mode', 'Атлас: режим выбора'], ['Atlas: add at least one tile', 'Атлас: добавь хотя бы один тайл'],
    ['Atlas project removed: ', 'Проект атласа удалён: '], ['Atlas saved: ', 'Атлас сохранён: '], ['Project atlases: ', 'Проекты атласов: '],
    ['Atlas PNG: ', 'PNG атласа: '], ['Atlas PNG error: ', 'Ошибка PNG атласа: '], ['Atlas export error: ', 'Ошибка экспорта атласа: '],
    ['(no tilesets)', '(нет тайлсетов)'], ['No saved atlases', 'Нет сохранённых атласов'], ['tiles', 'тайлов'],
    ['Open a map first', 'Сначала открой карту'], ['Atlas editor markup not found', 'Разметка редактора атласов не найдена'],
    ['Find minitns.ini...', 'Поиск minitns.ini...'], ['Source: ', 'Источник: '], ['loading PNG...', 'загрузка PNG...'],
    ['Loaded ', 'Загружено '], ['of ', 'из '], ['skipped ', 'пропущено '], ['Found 0 PNG at ', 'Найдено 0 PNG по пути '],
    ['Load error: ', 'Ошибка загрузки: '], ['priority ', 'приоритет '], ['Delete layer', 'Удалить слой'],
    ['Add layer', 'Добавить слой'], ['Rename layer', 'Переименовать слой'], ['Move up', 'Выше'], ['Move down', 'Ниже'],
    ['Clear layer (all tiles)', 'Очистить слой (все тайлы)'], ['Layer name:', 'Имя слоя:'], ['Layer with this name already exists', 'Слой с таким именем уже существует'],
    ['Delete layer "', 'Удалить слой «'], ['"? All tiles will be removed.', '»? Все тайлы будут удалены.'],
    ['Rename "', 'Переименовать «'], ['" → "', '» → «'], ['"', '»'],
    ['Select active layer', 'Выбери активный слой'], ['Classic: choose terrain in BRUSH first', 'Classic: сначала выбери террейн в КИСТИ'],
    ['Long-tap erase @ ', 'Долгое нажатие — стереть @ '], ['Pick cancelled', 'Выбор отменён'],
    ['Type Fill: ', 'Заливка типом: '], ['Fill: ', 'Заливка: '], ['Rect: ', 'Прямоугольник: '], ['Picker: ', 'Пипетка: '],
    ['Autotile: ', 'Автотайлинг: '], ['Mirror: ', 'Зеркало: '], ['Guide added: ', 'Направляющая добавлена: '],
    ['All guides cleared', 'Все направляющие очищены'], ['Guide mode: ', 'Режим направляющих: '],
    ['Select at least one layer', 'Выбери хотя бы один слой'], ['Wall Creator: ', 'Создатель стен: '],
    ['Project library: ', 'Библиотека проекта: '], ['Selection: ', 'Выделение: '], ['Copied ', 'Скопировано '],
    ['Cut: ', 'Вырезано: '], ['Deleted: ', 'Удалено: '], ['Pasted ', 'Вставлено '], ['Paste: no changes', 'Вставка: нет изменений'],
    ['Structure brush: ', 'Кисть-структура: '], ['Structure brush cleared', 'Кисть-структура очищена'],
    ['Saved to library: ', 'Сохранено в библиотеку: '], ['Structure removed', 'Структура удалена'], ['Structure name:', 'Имя структуры:'], ['New name:', 'Новое имя:'],
    ['Library is empty', 'Библиотека пуста'], ['Insert', 'Вставить'], ['No selection or clipboard', 'Нет выделения или буфера'],
    ['Game files: ', 'Игровые файлы: '], ['Project RWmod: ', 'Проект RWmod: '], ['RWmod export error: ', 'Ошибка экспорта RWmod: '],
    ['New width (', 'Новая ширина ('], ['New height (', 'Новая высота ('], ['Tileset name:', 'Имя тайлсета:'],
    ['No tilesets found in TMX', 'В TMX не найдено тайлсетов'], ['Found ', 'Найдено '], [' tilesets', ' тайлсетов'], ['TMX Import error: ', 'Ошибка импорта TMX: '],
    ['Cannot read PNG', 'Не удалось прочитать PNG'], ['PNG must be 3×5 tiles', 'PNG должен содержать сетку 3×5 тайлов'],
    ['MiniTNS: ', 'MiniTNS: '], ['tileset "', 'тайлсет «'], ['" + type "', '» + тип «'], ['type "', 'тип «'],
    ['Settings modal not found in HTML', 'Окно настроек не найдено в HTML'], ['Reference: ', 'Референс: '],
    ['Reference error: ', 'Ошибка референса: '], ['not selected', 'не выбран'], ['Removed', 'Удалён'],
    ['Choose file again', 'Выбери файл заново'], ['Need access — choose file again', 'Нужен доступ — выбери файл заново'],
    ['Fullscreen error: ', 'Ошибка полноэкранного режима: '], ['Fullscreen is not supported on this device (iOS Safari)', 'Полноэкранный режим не поддерживается на этом устройстве (iOS Safari)']
  ];

  function localizeLegacyText(value) {
    let out = String(value == null ? '' : value);
    if (currentLang === 'fa') {
      return (RW.FA && typeof RW.FA.tr === 'function') ? RW.FA.tr(out) : out;
    }
    // When switching away from Persian, Persian text is translated back to
    // English/Russian before the EN<->RU phrase pairs are applied.
    if (RW.FA && typeof RW.FA.toEn === 'function' && /[\u0600-\u06FF]/.test(out)) {
      out = RW.FA.toEn(out, currentLang);
    }
    const pairs = currentLang === 'ru'
      ? LEGACY_PHRASES.map(p => [p[0], p[1]])
      : LEGACY_PHRASES.map(p => [p[1], p[0]]);
    // Longer phrases first prevents a broad word such as "Clear" from
    // changing a more specific caption before it is matched.
    pairs.sort((a, b) => b[0].length - a[0].length);
    for (const [from, to] of pairs) {
      if (from && from !== to && out.includes(from)) out = out.split(from).join(to);
    }
    return out;
  }

  function localizeLegacyElement(el) {
    // Tool labels encode keyboard shortcuts and Generator/3D terminology is
    // intentionally English, regardless of the global UI language.
    if (!el || el.nodeType !== 1 || el.matches('script,style,textarea,code,pre') || el.closest('#tools,#hmGenBody,#hmV3Body')) return;
    if (el.hasAttribute('title')) {
      const title = localizeLegacyText(el.title);
      if (title !== el.title) el.title = title;
    }
    if (el.hasAttribute('placeholder')) {
      const placeholder = localizeLegacyText(el.placeholder);
      if (placeholder !== el.placeholder) el.placeholder = placeholder;
    }
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = localizeLegacyText(node.nodeValue);
        if (text !== node.nodeValue) node.nodeValue = text;
      }
      else if (node.nodeType === Node.ELEMENT_NODE) localizeLegacyElement(node);
    }
  }

  App.localizeLegacyUI = function(root) {
    if (!document.body) return;
    localizeLegacyElement(root || document.body);
  };

  let legacyObserverStarted = false;
  App.observeLegacyI18N = function() {
    if (legacyObserverStarted || !document.body) return;
    legacyObserverStarted = true;
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') {
          const p = r.target.parentElement;
          if (p && !p.closest('script,style,textarea,code,pre,#tools,#hmGenBody,#hmV3Body')) {
            const text = localizeLegacyText(r.target.nodeValue);
            if (text !== r.target.nodeValue) r.target.nodeValue = text;
          }
        } else if (r.type === 'childList') {
          r.addedNodes.forEach(n => {
            if (n.nodeType === Node.TEXT_NODE) {
              const text = localizeLegacyText(n.nodeValue);
              if (text !== n.nodeValue) n.nodeValue = text;
            }
            else if (n.nodeType === Node.ELEMENT_NODE) localizeLegacyElement(n);
          });
        } else if (r.type === 'attributes' && (r.attributeName === 'title' || r.attributeName === 'placeholder')) {
          const el = r.target;
          if (!el.closest('script,style,textarea,code,pre,#tools,#hmGenBody,#hmV3Body')) {
            if (r.attributeName === 'title') {
              const title = localizeLegacyText(el.title);
              if (title !== el.title) el.title = title;
            } else {
              const placeholder = localizeLegacyText(el.placeholder);
              if (placeholder !== el.placeholder) el.placeholder = placeholder;
            }
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'placeholder'] });
  };

  // CORE HELPERS
  App.checkTNSLayerWarning = function() {
    if (App.activeTool !== 'terrain') return;
    if (!App.mapModel) return;
    if (App.activeLayer && App.activeLayer !== 'Ground') {
      if (App.warnBannerTextEl) {
        App.warnBannerTextEl.textContent = 'TYPE-инструмент рисует в Ground. Активный слой — "' +
          App.activeLayer + '". Поменяй на Ground или переключи инструмент — иначе склейка карт сломается.';
      }
      if (App.warnBannerEl) App.warnBannerEl.classList.remove('hidden');
    }
  };
  App.getMarkersCached = function() {
    if (!App.mapModel) return { starts: [], respools: [] };
    if (App._markersCache) return App._markersCache;
    App._markersCache = RW.Markers.find(App.mapModel);
    return App._markersCache;
  };
  App.invalidateMarkersCache = function() { App._markersCache = null; };

  // [Patch 0.7.3] Выбор типа больше не переключает нижние вкладки.
  // Обновляется только содержимое уже выбранных панелей; сами вкладки
  // не открываются и не закрываются (никакого updateBottomTabs).
  App.setActiveType = function(id) {
    App.activeTypeId = id;
    const type = App.typesModel.get(id);
    if (!type) return;

    // Запоминаем тайлсет типа, чтобы ATLASES показал его, когда его откроют.
    if (type.solids.length && App.renderer && App.mapModel && App.tilesetTabs) {
      const solidId = type.solids[0].tileID;
      const ts = App.renderer.findTileset(solidId);
      if (ts) {
        const idx = App.mapModel.tilesets.indexOf(ts);
        if (idx >= 0) App.tilesetTabs.activeIdx = idx;
      }
    }

    const bottomEl = App.bottomEl;
    if (!bottomEl) return;

    if (App.typesPanel && !bottomEl.classList.contains('types-hidden')) {
      App.typesPanel.build();
    }
    if (App.tilesetTabs && !bottomEl.classList.contains('atlases-hidden')) {
      App.tilesetTabs.build();
    }
  };

  // INIT FROM PARSED
  App.initFromParsed = async function(parsed, filename) {
    const profT0 = performance.now();
    const prof = {};
    const mark = (name) => { prof[name] = Math.round((performance.now() - profT0) * 10) / 10; };
    if (App.renderer && typeof App.renderer.destroy === 'function') {
      try { App.renderer.destroy(); } catch (_) {}
    }
    App.mapModel = new RW.MapModel(parsed);
    App.setMapUIState(true);
    App._markersCache = null;
    App._initProfile = prof;
    // Первый render() откладываем до fitView(), чтобы не строить кэш чанков
    // для старого размера/вьюпорта во время инициализации больших карт.
    App.renderer = new RW.Renderer(App.cv, () => App.mapModel, { suspendRender: true });

    App.renderer.targetFps = App.mobile.isMobile() ? 60 : 0;
    App.renderer.layerVisibility = {};
    for (const n of App.mapModel.layerOrder) App.renderer.layerVisibility[n] = true;
    App.renderer.onFps = (fps, chunks) => {
      if (App.fpsEl) App.fpsEl.textContent = fps + ' fps · chunks ' + chunks;
    };
    App.renderer.getMarkers = () => App.getMarkersCached();
    App.renderer.showMarkers = !!App.settings.showMarkers;
    App.renderer.markerScale = App.settings.markerScale || 1;
    App.renderer.setBg(App.settings.canvasBg || '#0a0a0a');
    App.renderer.setReference(App.refImage);
    App.renderer.setReferenceOpacity(App.settings.reference.opacity);
    App.renderer.setReferenceMode(App.settings.reference.mode);

    App.activeLayer = App.mapModel.layerOrder[0] || null;
    App.brushGroup = [];
    App.pickMode = null;
    App.tempEmptyFill = false;
    App.tempTypeFill = false;

    // [Patch 0.7.3] Сброс выделения/буфера при загрузке новой карты.
    // Личная библиотека структур при этом сохраняется.
    App.selection = null;
    App.pasteMode = false;
    App.pasteData = null;
    App.brushStructure = null;
    if (App.pickBannerEl) App.pickBannerEl.classList.add('hidden');
    App.classicMaskCache.clear(); App.classicEmptyCache.clear();
    App.activeClassicTerrain = null;

    // [Patch 0.7.2] Очистка pendingVoidChanges при загрузке новой карты
    App.pendingVoidChanges = [];
    if (typeof App.updateAcceptWallsVisibility === 'function') {
      App.updateAcceptWallsVisibility();
    }

    App.typesModel = new RW.TypesModel();
    if (parsed.typesConfigRaw) {
      try { App.typesModel.fromJSON(JSON.parse(parsed.typesConfigRaw)); }
      catch (err) { console.warn('types config parse fail', err); }
    }
    App.activeTypeId = App.typesModel.types.length ? App.typesModel.types[0].id : null;

    // Восстанавливаем TNS из тайлсетов MiniTNS 3×5, если типов ещё нет:
    // чистый TMX не содержит types_config, а проект с пустым types_config
    // тоже должен получить типы. Ручной запуск — кнопка в TYPES.
    App.lastRestoredTns = 0;
    if ((!parsed.typesConfigRaw || App.typesModel.types.length === 0) &&
        typeof App.restoreTnsFromTilesets === 'function') {
      try { App.lastRestoredTns = await App.restoreTnsFromTilesets(); }
      catch (err) { console.warn('TNS restore fail', err); }
      if (App.lastRestoredTns && !App.activeTypeId && App.typesModel.types.length) {
        App.activeTypeId = App.typesModel.types[0].id;
      }
    }
    mark('tns');

    // Библиотека структур является частью текущего проекта, не браузерного хранилища.
    if (typeof App.importProjectLibrary === 'function') {
      try { App.importProjectLibrary(parsed.libraryRaw || ''); }
      catch (err) { console.warn('project library import fail', err); }
    }

    // Встроенные редактируемые атласы — тоже часть проекта.
    if (typeof App.importAtlasProjects === 'function') {
      try { App.importAtlasProjects(parsed.atlasProjectsRaw || ''); }
      catch (err) { console.warn('project atlases import fail', err); }
    }

    App.generator = new RW.Generator(
      () => App.mapModel,
      (tileID) => App.typesModel.findBySolid(tileID)
    );

    // Миграция старых сохранений TNSv2: Hole/Decor/диагональные edge-тайлы
    // должны лежать на Items0, а не на Ground (без записи в undo).
    if (typeof App.migrateTnsGroundExtras === 'function') {
      try { App.migrateTnsGroundExtras(); }
      catch (err) { console.warn('TNS migration fail', err); }
    }

    App.layersPanel = new RW.LayersPanel(App.layersEl, {
      getMap: () => App.mapModel, getRenderer: () => App.renderer,
      getActiveLayer: () => App.activeLayer, setActiveLayer: (n) => { App.activeLayer = n; }
    });

    App.brushPanel = new RW.BrushPanel({
      listEl: App.brushListEl, totalEl: App.brushTotalEl, settingsEl: App.brushSettingsEl,
      classicListEl: App.classicListEl, tnsListEl: App.tnsListEl,
      classicPanelEl: App.classicPanelEl, tnsPanelEl: App.tnsPanelEl,
      ctx: {
        getMap: () => App.mapModel, getRenderer: () => App.renderer,
        getBrush: () => App.brushGroup, getBrushSettings: () => App.brushSettings,
        getBrushStructure: () => App.brushStructure,
        clearBrushStructure: () => App.clearBrushStructure(),
        getActiveTool: () => App.activeTool, getTypesModel: () => App.typesModel,
        getActiveType: () => App.activeTypeId, setActiveType: (id) => App.setActiveType(id),
        getActiveClassicTerrain: () => App.activeClassicTerrain,
        setActiveClassicTerrain: (anchor) => {
          App.activeClassicTerrain = anchor;
          if (App.statusEl) {
            const a = App.resolveClassicAnchor();
            if (a) App.statusEl.textContent = 'Classic: ' + a.ts.name + ' · ' + a.terrType.name +
              ' (local ' + a.terrType.tile + ' → global ' + (a.terrType.tile + a.ts.firstgid) + ')';
          }
        },
        onBrushChanged: () => { if (App.tilesetTabs) App.tilesetTabs.refreshSelection(); },
        onBrushSettingsChanged: () => { if (typeof App.onBrushSettingsChanged === 'function') App.onBrushSettingsChanged(); },
        findTileset: (id) => App.renderer.findTileset(id)
      }
    });

    App.tilesetTabs = new RW.TilesetTabs(App.tsTabsListEl, App.tsBodyEl, App.bottomEl, {
      getMap: () => App.mapModel, getRenderer: () => App.renderer,
      getBrush: () => App.brushGroup, getModel: () => App.typesModel,
      getPickMode: () => App.pickMode,
      addToBrush: (id, add) => App.addToBrush(id, add),
      applyPick: (id) => App.applyPick(id),
      useTilesetStructure: (ts, c0, r0, cols, rows) => App.createTilesetBrush(ts, c0, r0, cols, rows),
      onAddTileset: () => { const t = App.el('tilesetInput'); if (t) t.click(); },
      onInsertPng: () => { const p = App.el('pngInput'); if (p) p.click(); },
      onAtlasEditor: (id) => { if (typeof App.openAtlasEditor === 'function') App.openAtlasEditor(id); }
    });

    App.typesPanel = new RW.TypesPanel(App.typesBodyEl, {
      getModel: () => App.typesModel, getActiveType: () => App.activeTypeId,
      setActiveType: (id) => App.setActiveType(id),
      getPickMode: () => App.pickMode,
      startPick: (mode) => App.startPick(mode), endPick: () => App.endPick(),
      findTileset: (id) => App.renderer.findTileset(id),
       onChanged: () => { App.typesPanel.build(); if (App.brushPanel) App.brushPanel.build(); },
       onImportMiniTNS: () => App.startMiniTNSImport(),
       onOpenLibrary: () => App.openMiniTNSLibrary(),
       onDuplicateTNS: (typeId) => App.openTnsDuplicateDialog(typeId),
       onRestoreTNS: () => App.restoreTnsManual()
     });

    App.layersPanel.build(); mark('layers');
    App.brushPanel.build(); mark('brush');
    App.tilesetTabs.build(); mark('tilesets');
    App.typesPanel.build(); mark('types');
    App.buildTools(); mark('tools');

    if (App.mapNameEl) {
      const n = filename || parsed._restoredFilename || 'map.tmx';
      App.mapNameEl.value = n;
      const m = App.el('mapNameMobile'); if (m) m.value = n;
    }
    App.renderer.suspended = false;
    App.renderer.fitView(); mark('fit');
    App.updateZoomLabels();
    if (RW.HMApp) {
      RW.HMApp.onMapReady({
        getMap: () => App.mapModel, getTypesModel: () => App.typesModel,
        getGenerator: () => App.generator, getRenderer: () => App.renderer, markDirty: () => {}
      });
    }
    // Автосохранение открытого проекта в localStorage (см. js/autosave.js).
    if (typeof App.scheduleAutosave === 'function') App.scheduleAutosave();
    mark('done');
    App._initProfile = prof;
  };

  // MINI TNS LIBRARY
  App.openMiniTNSLibrary = function() {
    if (!RW.MiniTNSLib) {
      if (App.statusEl) App.statusEl.textContent = 'MiniTNSLib не загружен';
      return;
    }
    RW.MiniTNSLib.open(async (entry) => {
      try { await App.importMiniTNSFromEntry(entry); }
      catch (err) { if (App.statusEl) App.statusEl.textContent = 'Ошибка импорта: ' + err.message; }
    });
  };

  App.importMiniTNSEntry = async function(entry) {
    if (!App.mapModel) {
      if (App.statusEl) App.statusEl.textContent = 'Сначала открой карту';
      return null;
    }
    const byteString = atob(entry.b64);
    const ab = new ArrayBuffer(byteString.length);
    const ia = new Uint8Array(ab);
    for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
    const blob = new Blob([ab], { type: 'image/png' });
    const file = new File([blob], entry.name + '.png', { type: 'image/png' });

    // v0.8 — priority comes from MiniTNS.ini (second column), not the
    // current number of types. This is why imported TNS used to lose its
    // intended priority when resolving terrain neighbours.
    return App.importMiniTNS(
      file, entry.extraProp, entry.properties, entry.name, entry.priority);
  };

  App.importMiniTNSFromEntry = async function(entry) {
    const newType = await App.importMiniTNSEntry(entry);
    RW.MiniTNSLib.close();
    return newType;
  };

})(window.RWEditor = window.RWEditor || {});
