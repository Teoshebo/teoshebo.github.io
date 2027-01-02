// Autosave открытого проекта в localStorage [v0.10]
// Проект целиком (слои, встроенные тайлсеты, TNS, библиотека структур,
// проекты атласов) сериализуется через RW.TMX.save, сжимается и хранится в
// localStorage. При следующем открытии страницы карта восстанавливается
// автоматически — на случай случайного закрытия вкладки/браузера.
(function(RW){
'use strict';
const App = RW.App;
const Storage = RW.Storage;

const AUTOSAVE_INTERVAL_MS = 10000;
const AUTOSAVE_DELAY_MS = 800;
// localStorage обычно ограничен ~5 МБ. Для огромных карт полная сериализация
// и deflate занимают секунды и всё равно не помещаются, поэтому автосохранение
// для них отключается: старое сохранение не затирается, UI не подвисает.
const AUTOSAVE_MAX_CELLS = 12000000;
const AUTOSAVE_MAX_RAW_CHARS = 4000000;

let timer = null;
let lastSig = '';
let lastOk = true;
let lastResult = null;
let started = false;

function hashStr(str, state) {
  if (!str) return state;
  let h = state;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function hashArray(arr, state) {
  if (!arr) return state;
  let h = state;
  h = hashStr('len' + arr.length, h);
  for (let i = 0; i < arr.length; i++) {
    h ^= arr[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

App.autosaveTooLarge = function(map) {
  if (!map) return false;
  const W = map.W || 0, H = map.H || 0;
  const layers = Math.max(1, (map.layerOrder && map.layerOrder.length) || 0);
  if (W * H * layers > AUTOSAVE_MAX_CELLS) return true;
  const rawLen = (map.rawXml && map.rawXml.length) || 0;
  return rawLen > AUTOSAVE_MAX_RAW_CHARS;
};

// Дешёвая подпись состояния проекта: меняется при любом значимом изменении
// карты, тайлсетов, типов, библиотеки структур или атласов. Нужна, чтобы
// периодическое автосохранение не пересобирало XML впустую.
App.autosaveSignature = function() {
  const map = App.mapModel;
  if (!map) return '';
  let h = 2166136261 >>> 0;
  h = hashStr('map:' + map.W + 'x' + map.H, h);
  const order = map.layerOrder || [];
  h = hashStr('order:' + order.join('|'), h);
  for (const name of order) {
    h = hashStr('layer:' + name, h);
    h = hashArray(map.layers[name], h);
  }
  const tilesets = map.tilesets || [];
  h = hashStr('tscount:' + tilesets.length, h);
  for (const ts of tilesets) {
    h = hashStr('ts:' + ts.firstgid + '|' + ts.name + '|' + ts.columns + '|' +
      ts.tilecount + '|' + ts.tileW + '|' + ts.tileH + '|' + (ts.atlasId || '') + '|' +
      (ts.externalSource || '') + '|' + (ts.imageSource || ''), h);
    h = hashStr(ts.embeddedPngB64 || ts.imageDataUrl || '', h);
    h = hashStr(JSON.stringify(ts.tiles || {}), h);
  }
  h = hashStr('types:' + JSON.stringify(App.typesModel ? App.typesModel.toJSON() : null), h);
  h = hashStr('lib:' + (App.structureLibrary || []).length, h);
  for (const e of (App.structureLibrary || [])) {
    h = hashStr('le:' + e.id + '|' + e.name + '|' + e.w + '|' + e.h + '|' + (e.created || ''), h);
    const layers = e.layers || {};
    for (const k of Object.keys(layers)) {
      h = hashStr('lel:' + k, h);
      h = hashArray(layers[k], h);
    }
  }
  h = hashStr('atlas:' + JSON.stringify(App.atlasProjects || []), h);
  h = hashStr('name:' + ((App.mapNameEl && App.mapNameEl.value) || ''), h);
  return 'v1:' + h;
};

// Синхронно сохраняет текущий проект. Без force пропускает запись, если
// состояние не изменилось с прошлого успешного автосохранения.
App.autosaveNow = function(force) {
  if (!App.mapModel || !Storage || typeof Storage.saveAutosave !== 'function') return lastResult;
  if (App.autosaveTooLarge(App.mapModel)) {
    if (!lastResult || lastResult.reason !== 'too-large') {
      lastSig = '';
      lastOk = false;
      lastResult = { ok: false, reason: 'too-large', bytes: 0, storedChars: 0, timestamp: Date.now() };
      if (App.statusEl) App.statusEl.textContent = App.L(
        'Autosave skipped: map is too large for localStorage',
        'Автосохранение пропущено: карта слишком большая для localStorage');
    }
    return lastResult;
  }
  const sig = App.autosaveSignature();
  // Если состояние не менялось, не пересобираем XML (в том числе после
  // неудачной записи из-за квоты — повтор будет только при новом изменении).
  if (!force && sig === lastSig) return lastResult;

  const filename = (App.mapNameEl && App.mapNameEl.value) || 'map.tmx';
  let res;
  try {
    res = Storage.saveAutosave(App.mapModel, App.typesModel, filename, {
      library: App.structureLibrary || [],
      encodeEntry: (typeof App.encodeStructure === 'function') ? App.encodeStructure : null,
      atlasProjects: App.atlasProjects || []
    });
  } catch (err) {
    console.warn('Autosave failed:', err);
    res = { ok: false, reason: 'error', error: err && err.message ? err.message : String(err) };
  }

  lastSig = sig;
  lastOk = !!res.ok;
  lastResult = {
    ok: !!res.ok,
    reason: res.reason || '',
    bytes: res.bytes || 0,
    storedChars: res.storedChars || 0,
    timestamp: res.timestamp || Date.now()
  };

  if (!res.ok && res.reason !== 'no-map') {
    // Не сбрасываем предыдущее автосохранение: лучше старая копия, чем ничего.
    console.warn('Autosave not saved:', res);
    if (App.statusEl && res.reason === 'quota') {
      App.statusEl.textContent = App.L(
        'Autosave failed: map is too large for localStorage',
        'Автосохранение не удалось: карта слишком большая для localStorage');
    }
  }
  return lastResult;
};

// Отложенное автосохранение (после загрузки/создания/склейки карты).
App.scheduleAutosave = function(delay) {
  if (!App.mapModel) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    App.autosaveNow();
  }, delay == null ? AUTOSAVE_DELAY_MS : delay);
};

App.clearAutosave = function() {
  lastSig = '';
  lastOk = true;
  lastResult = null;
  if (timer) { clearTimeout(timer); timer = null; }
  if (Storage && typeof Storage.clearAutosave === 'function') Storage.clearAutosave();
};

// Восстановление карты из localStorage при запуске. Вызывается из App.boot.
App.tryRestoreAutosave = async function() {
  if (App.mapModel) return false;
  if (!Storage || typeof Storage.loadAutosave !== 'function') return false;
  let saved = null;
  try {
    saved = Storage.loadAutosave();
  } catch (err) {
    console.warn('Autosave read failed:', err);
    return false;
  }
  if (!saved || !saved.xml) return false;

  let parsed;
  try {
    parsed = RW.TMX.parse(saved.xml);
  } catch (err) {
    // Битое сохранение восстановить нельзя — убираем, чтобы не спотыкаться о
    // него при каждом запуске.
    console.warn('Autosave data is corrupted, removing it:', err);
    if (typeof Storage.clearAutosave === 'function') Storage.clearAutosave();
    return false;
  }
  try {
    await RW.TMX.loadImages(parsed);
    parsed._restoredFilename = saved.filename || 'map.tmx';
    parsed._restoredTimestamp = saved.timestamp || 0;
    await App.initFromParsed(parsed, parsed._restoredFilename);
    // Подпись уже совпадает с сохранённой — не пересохраняем сразу.
    lastSig = App.autosaveTooLarge(App.mapModel) ? '' : App.autosaveSignature();
    lastOk = true;
    lastResult = { ok: true, restored: true, bytes: saved.bytes || 0, timestamp: saved.timestamp || 0 };
    if (App.statusEl) {
      App.statusEl.textContent = App.L('Autosave restored: ', 'Восстановлено из автосохранения: ') +
        parsed._restoredFilename + ' · ' + App.mapModel.W + '×' + App.mapModel.H;
    }
    return true;
  } catch (err) {
    console.warn('Autosave restore failed:', err);
    return false;
  }
};

App.getAutosaveState = function() {
  return { lastSig, lastOk, lastResult, intervalMs: AUTOSAVE_INTERVAL_MS };
};

function flush() {
  if (!App.mapModel) return;
  App.autosaveNow();
}

function start() {
  if (started) return;
  started = true;
  setInterval(flush, AUTOSAVE_INTERVAL_MS);
  // Синхронный сброс при закрытии/переходе/сворачивании вкладки: последние
  // правки попадают в localStorage даже до срабатывания таймера.
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

start();

})(window.RWEditor = window.RWEditor || {});
