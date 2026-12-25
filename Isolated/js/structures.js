(function(RW){
'use strict';
const App = RW.App;
const U = RW.Utils;

// ═══════════════════════════════════════════════
// [Patch 0.7.3] SELECTION / CLIPBOARD / STRUCTURE LIBRARY
// ═══════════════════════════════════════════════


// ─── Кодирование структур внутри TMX-проекта ───
App.encodeStructure = function(e) {
  const layers = {};
  for (const k in (e.layers || {})) {
    if (e.layers[k] instanceof Uint32Array) layers[k] = U.encodeUint32LE(e.layers[k]);
    else layers[k] = e.layers[k];
  }
  return {
    id: e.id, name: e.name, w: e.w, h: e.h,
    created: e.created || Date.now(),
    layers
  };
};

App.decodeStructure = function(e) {
  const layers = {};
  for (const k in (e.layers || {})) {
    try {
      layers[k] = (typeof e.layers[k] === 'string')
        ? U.decodeUint32LE(e.layers[k])
        : new Uint32Array(e.layers[k]);
    } catch (_) { /* битый слой — пропускаем */ }
  }
  return {
    id: e.id || ('s' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
    name: e.name || 'Structure',
    w: e.w | 0,
    h: e.h | 0,
    created: e.created || Date.now(),
    layers
  };
};

// Библиотека хранится в map.rawXml как свойство webtiled_library.
App.syncProjectLibrary = function() {
  if (!App.mapModel || !RW.TMX || !App.typesModel) return;
  try {
    App.mapModel.rawXml = RW.TMX.save(App.mapModel, App.typesModel, {
      library: App.structureLibrary,
      encodeEntry: entry => App.encodeStructure(entry),
      atlasProjects: App.atlasProjects
    });
  } catch (err) {
    console.warn('project library sync failed', err);
  }
};

App.importProjectLibrary = function(raw) {
  if (!raw) { App.structureLibrary = []; App.renderStructuresPanel(); return; }
  let arr = null;
  try { arr = U.decompressJson(raw); } catch (err) {
    console.warn('project library parse failed', err);
    App.structureLibrary = [];
    App.renderStructuresPanel();
    return;
  }
  App.structureLibrary = [];
  if (!Array.isArray(arr)) { App.renderStructuresPanel(); return; }
  for (const enc of arr) {
    const e = App.decodeStructure(enc);
    if (!e.layers || !Object.keys(e.layers).length) continue;
    const i = App.structureLibrary.findIndex(x => x.id === e.id);
    if (i >= 0) App.structureLibrary[i] = e;
    else App.structureLibrary.push(e);
  }
  App.renderStructuresPanel();
  if (App.statusEl) App.statusEl.textContent = 'Project library: ' + arr.length + ' структуры';
};

// ─── Выделение ───
App.getSelectionRect = function() {
  const map = App.mapModel;
  if (!map || !App.selection) return null;
  const s = App.selection;
  const x0 = Math.max(0, Math.min(map.W - 1, Math.min(s.x0, s.x1)));
  const y0 = Math.max(0, Math.min(map.H - 1, Math.min(s.y0, s.y1)));
  const x1 = Math.max(0, Math.min(map.W - 1, Math.max(s.x0, s.x1)));
  const y1 = Math.max(0, Math.min(map.H - 1, Math.max(s.y0, s.y1)));
  if (x1 < x0 || y1 < y0) return null;
  return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};

App.setSelectionRect = function(x0, y0, x1, y1) {
  const map = App.mapModel;
  if (!map) return;
  App.selection = { x0, y0, x1, y1 };
  const r = App.getSelectionRect();
  App.pasteMode = false;
  App.pasteData = null;
  if (App.renderer) App.renderer.render();
  if (r && App.statusEl) App.statusEl.textContent = 'Selection: ' + r.w + '×' + r.h + ' @ ' + r.x0 + ',' + r.y0;
};

App.clearSelection = function() {
  App.selection = null;
  App.pasteMode = false;
  App.pasteData = null;
  if (App.renderer) App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Selection cleared';
};

App.selectAll = function() {
  const map = App.mapModel;
  if (!map) return;
  App.setSelectionRect(0, 0, map.W - 1, map.H - 1);
};

App.getSelectionLayerNames = function() {
  const map = App.mapModel;
  if (!map) return [];
  const mode = App.selectionLayerMode || 'visible';
  if (mode === 'active') return App.activeLayer ? [App.activeLayer] : [];
  const renderer = App.renderer;
  return map.layerOrder.filter(name => !renderer || renderer.isLayerVisible(name));
};

// ─── Undo-хелпер для пакетных операций ───
App.commitChanges = function(layerChanges, label) {
  const map = App.mapModel;
  if (!map) return 0;
  const list = (layerChanges || []).filter(l => l && l.changes && l.changes.length);
  if (!list.length) return 0;

  const entry = (list.length === 1)
    ? { layer: list[0].layer, changes: list[0].changes }
    : { type: 'multi', layers: list };
  map.undoStack.push(entry);
  if (map.undoStack.length > 50) map.undoStack.shift();
  map.redoStack.length = 0;

  App.invalidateEntry(entry);
  App.invalidateMarkersCache();
  if (App.renderer) App.renderer.render();

  const total = list.reduce((s, l) => s + l.changes.length, 0);
  if (App.statusEl && label) App.statusEl.textContent = label + ': ' + total + ' cells';
  return total;
};

// ─── Копирование / вырезание / удаление ───
App.buildClipboardFromRect = function(rect) {
  const map = App.mapModel;
  if (!map || !rect) return null;
  const layers = {};
  for (const name of App.getSelectionLayerNames()) {
    const data = map.layers[name];
    if (!data) continue;
    const arr = new Uint32Array(rect.w * rect.h);
    for (let y = 0; y < rect.h; y++) {
      const srcRow = (rect.y0 + y) * map.W + rect.x0;
      arr.set(data.subarray(srcRow, srcRow + rect.w), y * rect.w);
    }
    layers[name] = arr;
  }
  return {
    w: rect.w, h: rect.h, layers,
    name: 'Selection ' + rect.w + '×' + rect.h
  };
};

App.copySelection = function(cut) {
  const rect = App.getSelectionRect();
  if (!rect) {
    if (App.statusEl) App.statusEl.textContent = 'Сначала выдели область инструментом SELECT';
    return null;
  }
  const data = App.buildClipboardFromRect(rect);
  if (!data || !Object.keys(data.layers).length) return null;
  App.clipboard = data;
  if (App.statusEl) App.statusEl.textContent = 'Copied ' + data.w + '×' + data.h;
  if (cut) App.deleteSelection(true);
  return data;
};

App.deleteSelection = function(fromCut) {
  const rect = App.getSelectionRect();
  if (!rect) return 0;
  const map = App.mapModel;
  const layerChanges = [];
  for (const name of App.getSelectionLayerNames()) {
    const data = map.layers[name];
    if (!data) continue;
    const changes = [];
    for (let y = 0; y < rect.h; y++) {
      for (let x = 0; x < rect.w; x++) {
        const idx = (rect.y0 + y) * map.W + (rect.x0 + x);
        const before = data[idx];
        if (before !== 0) {
          data[idx] = 0;
          changes.push({ idx, before, after: 0 });
        }
      }
    }
    if (changes.length) layerChanges.push({ layer: name, changes });
  }
  const total = App.commitChanges(layerChanges, fromCut ? 'Cut' : 'Deleted');
  if (!total && App.statusEl) App.statusEl.textContent = 'Selection already empty';
  return total;
};

// ─── Вставка ───
App.beginPaste = function(data) {
  if (!data || !data.layers || !Object.keys(data.layers).length) {
    if (App.statusEl) App.statusEl.textContent = 'Clipboard empty';
    return;
  }
  App.pasteData = data;
  App.pasteMode = true;
  if (App.renderer) App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Paste ' + data.w + '×' + data.h + ': клик по карте · Esc — отмена';
};

App.cancelPaste = function() {
  if (!App.pasteMode) return false;
  App.pasteMode = false;
  App.pasteData = null;
  if (App.renderer) App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Paste canceled';
  return true;
};

App.pasteAt = function(tx, ty) {
  const p = App.pasteData;
  const map = App.mapModel;
  if (!p || !map) return;
  const layerChanges = [];

  for (const name in p.layers) {
    const dest = map.layers[name];
    const src = p.layers[name];
    if (!dest || !src) continue;
    const changes = [];
    for (let dy = 0; dy < p.h; dy++) {
      const y = ty + dy;
      if (y < 0 || y >= map.H) continue;
      for (let dx = 0; dx < p.w; dx++) {
        const x = tx + dx;
        if (x < 0 || x >= map.W) continue;
        const idx = y * map.W + x;
        const before = dest[idx];
        const after = src[dy * p.w + dx];
        if (before !== after) {
          dest[idx] = after;
          changes.push({ idx, before, after });
        }
      }
    }
    if (changes.length) layerChanges.push({ layer: name, changes });
  }

  if (!layerChanges.length) {
    if (App.statusEl) App.statusEl.textContent = 'Paste: no changes (то же место?)';
  } else {
    App.commitChanges(layerChanges, 'Pasted ' + p.w + '×' + p.h);
  }
  App.pasteMode = false;
  App.pasteData = null;
  if (App.renderer) App.renderer.render();
};

// ─── Многотайловая кисть из тайлсета ───
App.createTilesetBrush = function(ts, startCol, startRow, cols, rows) {
  if (!ts || !App.mapModel) return;
  const maxRows = Math.ceil(ts.tilecount / ts.columns);
  cols = Math.max(1, Math.min(cols, ts.columns - startCol));
  rows = Math.max(1, Math.min(rows, maxRows - startRow));
  if (cols < 1 || rows < 1) return;

  const tiles = new Uint32Array(cols * rows);
  let count = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const localID = (startRow + r) * ts.columns + (startCol + c);
      if (localID >= 0 && localID < ts.tilecount) {
        tiles[r * cols + c] = ts.firstgid + localID;
        count++;
      }
    }
  }
  if (!count) return;

  App.brushStructure = {
    w: cols, h: rows, tiles, count,
    name: ts.name + ' ' + cols + '×' + rows
  };
  if (App.activeTool !== 'brush') {
    App.handleToolClick('brush');
  } else {
    if (App.brushPanel) App.brushPanel.build();
    if (App.renderer) App.renderer.render();
  }
  if (App.statusEl) App.statusEl.textContent = 'Structure brush: ' + cols + '×' + rows + ' (' + count + ' tiles) · клик по карте';
};

App.clearBrushStructure = function() {
  App.brushStructure = null;
  if (App.brushPanel) App.brushPanel.build();
  if (App.renderer) App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Structure brush cleared';
};

App.stampBrushStructure = function(tx, ty) {
  const s = App.brushStructure;
  const map = App.mapModel;
  if (!s || !map || !App.activeLayer) return;
  const data = map.layers[App.activeLayer];
  if (!data) return;

  const groundChanges = [];
  for (let dy = 0; dy < s.h; dy++) {
    const y = ty + dy;
    if (y < 0 || y >= map.H) continue;
    for (let dx = 0; dx < s.w; dx++) {
      const x = tx + dx;
      if (x < 0 || x >= map.W) continue;
      const id = s.tiles[dy * s.w + dx];
      if (!id) continue; // прозрачные клетки не стирают карту
      const idx = y * map.W + x;
      const before = data[idx];
      if (before === id) continue;
      data[idx] = id;
      groundChanges.push({ idx, before, after: id });
    }
  }
  if (!groundChanges.length) return;

  const byLayer = new Map();
  byLayer.set(App.activeLayer, new Map(groundChanges.map(c => [c.idx, c])));

  if (App.activeLayer === 'Ground' && App.generator) {
    const gen = App.generator.generateRect(tx - 1, ty - 1, tx + s.w, ty + s.h);
    for (const c of gen) {
      if (!byLayer.has(c.layer)) byLayer.set(c.layer, new Map());
      const m = byLayer.get(c.layer);
      const prev = m.get(c.idx);
      m.set(c.idx, prev
        ? { idx: c.idx, before: prev.before, after: c.after }
        : c);
    }
    App.invalidateMarkersCache();
  }

  const layerChanges = [];
  for (const [layer, m] of byLayer) {
    layerChanges.push({ layer, changes: Array.from(m.values()) });
  }
  App.commitChanges(layerChanges, 'Brush ' + s.w + '×' + s.h);
};

// ─── Личная библиотека: сохранение / вставка / удаление ───
App.saveSelectionToLibrary = function() {
  let data = null;
  if (App.getSelectionRect()) data = App.copySelection(false);
  if (!data) data = App.clipboard;
  if (!data) {
    if (App.statusEl) App.statusEl.textContent = 'Нет выделения или буфера';
    return;
  }
  const def = 'Structure ' + (App.structureLibrary.length + 1);
  const name = prompt(App.L('Structure name:', 'Имя структуры:'), def);
  if (name === null) return;

  const layers = {};
  for (const k in data.layers) layers[k] = new Uint32Array(data.layers[k]);

  const entry = {
    id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name: (name || def).trim() || def,
    w: data.w, h: data.h,
    created: Date.now(),
    layers
  };
  App.structureLibrary.unshift(entry);
  App.syncProjectLibrary();
  App.renderStructuresPanel();
  if (App.statusEl) App.statusEl.textContent = 'Saved to library: ' + entry.name + ' (' + entry.w + '×' + entry.h + ')';
};

App.addStructureToPaste = function(id) {
  const e = App.structureLibrary.find(x => x.id === id);
  if (!e) return;
  App.beginPaste({ w: e.w, h: e.h, layers: e.layers, name: e.name });
};

App.deleteStructure = function(id) {
  const i = App.structureLibrary.findIndex(x => x.id === id);
  if (i < 0) return;
  App.structureLibrary.splice(i, 1);
  App.syncProjectLibrary();
  App.renderStructuresPanel();
  if (App.statusEl) App.statusEl.textContent = 'Structure removed';
};

App.renameStructure = function(id) {
  const e = App.structureLibrary.find(x => x.id === id);
  if (!e) return;
  const name = prompt(App.L('New name:', 'Новое имя:'), e.name);
  if (name === null) return;
  e.name = name.trim() || e.name;
  App.syncProjectLibrary();
  App.renderStructuresPanel();
};

// ─── Панель структур ───
App.showStructuresPanel = function() {
  const p = App.el('structuresPanel');
  if (p) p.style.display = '';
  App.renderStructuresPanel();
};

App.hideStructuresPanel = function() {
  const p = App.el('structuresPanel');
  if (p) p.style.display = 'none';
};

App.drawStructurePreview = function(cnv, entry) {
  const g = cnv.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, cnv.width, cnv.height);
  g.fillStyle = '#111';
  g.fillRect(0, 0, cnv.width, cnv.height);
  if (!App.renderer) return;
  const order = (App.mapModel ? App.mapModel.layerOrder.slice() : []);
  for (const k in entry.layers) if (!order.includes(k)) order.push(k);
  const tw = cnv.width / Math.max(1, entry.w);
  const th = cnv.height / Math.max(1, entry.h);
  for (const name of order) {
    const data = entry.layers[name];
    if (!data) continue;
    for (let y = 0; y < entry.h; y++) {
      for (let x = 0; x < entry.w; x++) {
        const id = data[y * entry.w + x];
        if (!id) continue;
        const ts = App.renderer.findTileset(id);
        if (!ts || !ts.image) continue;
        const local = id - ts.firstgid;
        const col = local % ts.columns;
        const row = Math.floor(local / ts.columns);
        g.drawImage(ts.image,
          col * ts.tileW, row * ts.tileH, ts.tileW, ts.tileH,
          x * tw, y * th, tw, th);
      }
    }
  }
};

App.renderStructuresPanel = function() {
  const list = App.el('structuresList');
  if (!list) return;
  list.innerHTML = '';

  if (!App.structureLibrary.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'color:#555;font-size:10px;padding:6px;text-align:center';
    empty.textContent = '— библиотека пуста —';
    list.appendChild(empty);
    return;
  }

  for (const e of App.structureLibrary) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;align-items:center;padding:4px;border:1px solid #2a2a2a;border-radius:3px;background:#191919;';

    const cnv = document.createElement('canvas');
    cnv.width = 42; cnv.height = 42;
    cnv.style.cssText = 'flex:0 0 42px;image-rendering:pixelated;border:1px solid #333;border-radius:2px';
    cnv.title = e.name;
    App.drawStructurePreview(cnv, e);
    row.appendChild(cnv);

    const info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0;font-size:10px;line-height:1.3';
    const nm = document.createElement('div');
    nm.style.cssText = 'color:#ddd;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:text';
    nm.textContent = e.name;
    nm.title = e.name + ' · ' + e.w + '×' + e.h;
    nm.addEventListener('dblclick', () => App.renameStructure(e.id));
    const meta = document.createElement('div');
    meta.style.cssText = 'color:#777';
    meta.textContent = e.w + '×' + e.h + ' · ' + Object.keys(e.layers).length + ' сл.';
    info.append(nm, meta);

    const pasteBtn = document.createElement('button');
    pasteBtn.textContent = '▶';
    pasteBtn.title = 'Вставить';
    pasteBtn.style.cssText = 'background:#243;border:1px solid #4a6;color:#8f8;cursor:pointer;border-radius:3px;padding:2px 6px;font-family:inherit';
    pasteBtn.addEventListener('click', () => App.addStructureToPaste(e.id));

    const delBtn = document.createElement('button');
    delBtn.textContent = '×';
    delBtn.title = 'Удалить';
    delBtn.style.cssText = 'background:transparent;border:0;color:#f88;cursor:pointer;font-size:14px;padding:0 3px;font-family:inherit;line-height:1';
    delBtn.addEventListener('click', () => App.deleteStructure(e.id));

    row.append(info, pasteBtn, delBtn);
    list.appendChild(row);
  }
  void list;
};

// ─── Экспорт проекта / чистого TMX ───
App.previewPNGBytes = function(size) {
  return new Promise((resolve, reject) => {
    try {
      const markers = App.settings.showMarkers ? App.getMarkersCached() : null;
      const { off, nativeW, nativeH } = App.renderMapToNative(App.mapModel, markers);
      const composed = App.composePNG(off, nativeW, nativeH, size || 500);
      composed.toBlob(async (b) => {
        if (!b) return reject(new Error('PNG encode failed'));
        resolve(new Uint8Array(await b.arrayBuffer()));
      }, 'image/png');
    } catch (err) { reject(err); }
  });
};

App.getMapBaseName = function() {
  return ((App.mapNameEl && App.mapNameEl.value) || 'map')
    .replace(/\.tmx$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'map';
};

App.exportMapZip = async function(plain) {
  if (!App.mapModel) {
    if (App.statusEl) App.statusEl.textContent = 'No map';
    return;
  }
  try {
    const base = App.getMapBaseName();
    const xml = RW.TMX.save(App.mapModel, App.typesModel, {
      plain: !!plain,
      library: plain ? null : App.structureLibrary,
      encodeEntry: (e) => App.encodeStructure(e),
      atlasProjects: plain ? null : App.atlasProjects
    });
    const png = await App.previewPNGBytes(500);
    if (plain) {
      // Игровые файлы — обычные самостоятельные TMX и PNG, без контейнера ZIP.
      U.download(base + '.tmx', xml, 'application/xml');
      U.download(base + '_preview.png', new Blob([png], { type: 'image/png' }));
    } else {
      const zip = U.createZip([
        { name: base + '.tmx', data: xml },
        { name: base + '_preview.png', data: png }
      ]);
      U.download(base + '_project.rwmod', new Blob([zip], { type: 'application/zip' }));
    }
    if (App.statusEl) {
      App.statusEl.textContent = plain
        ? 'Игровые файлы: ' + base + '.tmx + ' + base + '_preview.png'
        : 'Проект RWmod: ' + base + '_project.rwmod';
    }
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'RWmod export error: ' + err.message;
  }
};

App.exportMapProject = function() { App.exportMapZip(false); };
App.exportMapClean = function() { App.exportMapZip(true); };

// ─── Кнопки панели ───
App.on('chkSelAllLayers', 'change', (e) => {
  App.selectionLayerMode = e.target.value;
  if (App.statusEl) App.statusEl.textContent = 'Копирование: ' + (e.target.value === 'active' ? 'активный слой' : 'видимые слои');
});
App.on('btnSelCopy', 'click', () => App.copySelection(false));
App.on('btnSelCut', 'click', () => App.copySelection(true));
App.on('btnSelPaste', 'click', () => App.beginPaste(App.clipboard));
App.on('btnSelSaveLib', 'click', () => App.saveSelectionToLibrary());
App.on('btnSelClear', 'click', () => App.clearSelection());
App.on('btnSelSelectAll', 'click', () => App.selectAll());

})(window.RWEditor = window.RWEditor || {});
