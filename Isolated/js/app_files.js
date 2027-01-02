(function(RW){
'use strict';
const App = RW.App;
const U = RW.Utils;

// ═══════════════════════════════════════════════
// NEW / OPEN / SAVE / RESIZE / MERGE
// ═══════════════════════════════════════════════
App.loadNewMap = async function() {
  if (App.statusEl) App.statusEl.textContent = 'Loading new.tmx...';
  try {
    const res = await fetch('new.tmx', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' — проверь что new.tmx в корне');
    const text = await res.text();
    if (text.trim().startsWith('<!DOCTYPE') || text.trim().startsWith('<html')) {
      throw new Error('Получен HTML вместо TMX. Убедись, что файл new.tmx существует в корне.');
    }
    const parsed = RW.TMX.parse(text);
    await RW.TMX.loadImages(parsed);
    await App.initFromParsed(parsed, 'new.tmx');
    if (App.statusEl) App.statusEl.textContent = 'New map: ' + App.mapModel.W + '×' + App.mapModel.H +
      ' · layers: ' + App.mapModel.layerOrder.length +
      (App.lastRestoredTns ? ' · TNS restored: ' + App.lastRestoredTns : '');
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'New error: ' + err.message;
  }
};

App.on('fileInput', 'change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (App.statusEl) App.statusEl.textContent = 'Parsing...';
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    if (isZip || /\.(rwmod|zip)$/i.test(file.name)) {
      await App.openProjectArchive(file, buf);
    } else {
      const text = new TextDecoder().decode(buf);
      const parsed = RW.TMX.parse(text);
      await RW.TMX.loadImages(parsed);
      await App.initFromParsed(parsed, file.name);
      if (App.statusEl) App.statusEl.textContent = 'OK ' + App.mapModel.W + '×' + App.mapModel.H +
        ' · tilesets: ' + App.mapModel.tilesets.length +
        ' · layers: ' + App.mapModel.layerOrder.length +
        (App.lastRestoredTns ? ' · TNS restored: ' + App.lastRestoredTns : '');
    }
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'Error: ' + err.message;
  }
  e.target.value = '';
});

// ─── Открытие проекта RWmod/ZIP ───
// Контейнер — обычный ZIP: внутри TMX и PNG-превью. Если TMX несколько,
// показываем список и открываем выбранную карту.
App.openProjectArchive = async function(file, preloadedBytes) {
  const bytes = preloadedBytes || new Uint8Array(await file.arrayBuffer());
  let entries;
  try { entries = U.readZip(bytes); }
  catch (err) { throw new Error(App.L('Cannot read archive: ', 'Не удалось прочитать архив: ') + err.message); }
  const maps = entries.filter(e => /\.tmx$/i.test(e.name) && e.data && e.data.length);
  if (!maps.length) throw new Error(App.L('No TMX map inside the archive', 'В архиве нет TMX-карты'));
  const picked = maps.length === 1 ? maps[0] : await App.pickArchiveMap(maps, file.name);
  if (!picked) {
    if (App.statusEl) App.statusEl.textContent = App.L('Open cancelled', 'Открытие отменено');
    return false;
  }
  const text = new TextDecoder().decode(picked.data);
  const parsed = RW.TMX.parse(text);
  await RW.TMX.loadImages(parsed);
  await App.initFromParsed(parsed, picked.name.split('/').pop());
  if (App.statusEl) App.statusEl.textContent = 'OK ' + App.mapModel.W + '×' + App.mapModel.H +
    ' · tilesets: ' + App.mapModel.tilesets.length +
    ' · layers: ' + App.mapModel.layerOrder.length +
    (App.lastRestoredTns ? ' · TNS restored: ' + App.lastRestoredTns : '') +
    ' · map: ' + picked.name;
  return true;
};

App.pickArchiveMap = function(entries, archiveName) {
  return new Promise((resolve) => {
    const old = document.getElementById('archiveMapModal');
    if (old) old.remove();
    const modal = document.createElement('div');
    modal.id = 'archiveMapModal';
    modal.className = 'archive-map-modal';
    modal.innerHTML = '<div class="archive-map-dialog">' +
      '<div class="archive-map-head"><b>' + App.L('SELECT MAP FROM PROJECT', 'ВЫБЕРИ КАРТУ ИЗ ПРОЕКТА') + '</b>' +
      '<button type="button" data-close>×</button></div>' +
      '<div class="archive-map-sub"></div>' +
      '<div class="archive-map-list"></div>' +
      '</div>';
    const sub = modal.querySelector('.archive-map-sub');
    sub.textContent = archiveName + ' · ' + App.L('maps inside: ', 'карт внутри: ') + entries.length;
    const list = modal.querySelector('.archive-map-list');
    let done;
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    done = (entry) => {
      document.removeEventListener('keydown', onKey);
      modal.remove();
      resolve(entry);
    };
    entries.forEach((entry) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'archive-map-item';
      const nm = document.createElement('span');
      nm.className = 'archive-map-name';
      nm.textContent = entry.name;
      const sz = document.createElement('span');
      sz.className = 'archive-map-size';
      sz.textContent = Math.max(1, Math.round(entry.data.length / 1024)) + ' KB';
      b.append(nm, sz);
      b.onclick = () => done(entry);
      b.ondblclick = () => done(entry);
      list.append(b);
    });
    modal.querySelector('[data-close]').onclick = () => done(null);
    document.addEventListener('keydown', onKey);
    document.body.append(modal);
  });
};

// Кнопка Save открывает небольшое окно выбора: проект .rwmod, обычный TMX
// (со всеми проектными данными) или PNG-скриншот _map.png.
App.openSaveDialog = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  const mob = App.el('mapNameMobile');
  if (mob && App.mapNameEl && mob.value) App.mapNameEl.value = mob.value;
  const m = App.el('saveDialogModal');
  if (!m) { App.exportMapProject(); return; }
  m.classList.remove('hidden');
};
App.closeSaveDialog = function() {
  const m = App.el('saveDialogModal');
  if (m) m.classList.add('hidden');
};

// Чистый экспорт удаляет из TMX свойства TNS и библиотеку структур, поэтому
// требует подтверждения.
App.openExportConfirm = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  const m = App.el('exportConfirmModal');
  if (!m) { App.saveMapNow(); return; }
  m.classList.remove('hidden');
};
App.closeExportConfirm = function() {
  const m = App.el('exportConfirmModal');
  if (m) m.classList.add('hidden');
};
App.requestExportClean = function() { App.openExportConfirm(); };
// Save (кнопка, Ctrl+S, мобильное меню) — выбор способа сохранения.
App.saveMap = function() { App.openSaveDialog(); };

// Сохранение обычного TMX из окна Save: без вырезания TNS, библиотеки
// структур и проектов атласов. Чистый экспорт — только Utils → Export (clean TMX).
App.saveMapTmx = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  try {
    const mob = App.el('mapNameMobile');
    if (mob && App.mapNameEl && mob.value) App.mapNameEl.value = mob.value;
    const xml = RW.TMX.save(App.mapModel, App.typesModel, {
      plain: false,
      library: App.structureLibrary,
      encodeEntry: (e) => App.encodeStructure(e),
      atlasProjects: App.atlasProjects
    });
    const filename = App.getMapBaseName() + '.tmx';
    U.download(filename, xml, 'application/xml');
    if (App.statusEl) App.statusEl.textContent = App.L('Saved: ', 'Сохранено: ') + filename;
    if (typeof App.closeMapModal === 'function') App.closeMapModal();
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = App.L('Save error: ', 'Ошибка сохранения: ') + err.message;
  }
};

// Экспорт чистой игровой карты: TMX без types_config, библиотеки структур
// и прочих webtiled_* свойств. Проектные данные остаются в App.mapModel.rawXml.
App.saveMapNow = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  try {
    const mob = App.el('mapNameMobile');
    if (mob && App.mapNameEl && mob.value) App.mapNameEl.value = mob.value;
    const xml = RW.TMX.save(App.mapModel, App.typesModel, { plain: true });
    let filename = (App.mapNameEl && App.mapNameEl.value || '').trim() || 'map.tmx';
    if (!filename.toLowerCase().endsWith('.tmx')) filename += '.tmx';
    U.download(filename, xml, 'application/xml');
    if (App.statusEl) App.statusEl.textContent = 'Exported: ' + filename;
    if (typeof App.closeMapModal === 'function') App.closeMapModal();
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'Export error: ' + err.message;
  }
};

App.doResize = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  const nw = parseInt(prompt(App.L('New width (', 'Новая ширина (') + App.mapModel.W + '):', String(App.mapModel.W)), 10);
  if (isNaN(nw) || nw < 1 || nw > 4096) return;
  const nh = parseInt(prompt(App.L('New height (', 'Новая высота (') + App.mapModel.H + '):', String(App.mapModel.H)), 10);
  if (isNaN(nh) || nh < 1 || nh > 4096) return;
  const entry = App.mapModel.resize(nw, nh);
  if (!entry) return;
  App.renderer.invalidate();
  App.renderer.fitView();
  App.updateZoomLabels();
  if (App.layersPanel) App.layersPanel.build();
  App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Size: ' + nw + '×' + nh;
};

App.doMerge = function() {
  if (!RW.MergeUI) return;
  RW.MergeUI.open({
    onMerge: async (merged) => {
      await RW.TMX.loadImages(merged);
      await App.initFromParsed(merged, 'merged.tmx');
      if (App.statusEl) App.statusEl.textContent = 'Merged: ' + merged.W + '×' + merged.H +
        ' · tilesets: ' + merged.tilesets.length +
        ' · layers: ' + merged.layerOrder.length +
        (App.lastRestoredTns ? ' · TNS restored: ' + App.lastRestoredTns : '');
    }
  });
};

// ═══════════════════════════════════════════════
// TMX TILESET IMPORT
// ═══════════════════════════════════════════════
App.openTmxImportModal = function(tilesets) {
  App._pendingImportTilesets = tilesets;
  const modal = App.el('importTmxTilesetsModal');
  const list = App.el('importTmxList');
  if (!modal || !list) return;
  list.innerHTML = '';
  tilesets.forEach((ts, idx) => {
    const row = document.createElement('label');
    row.className = 'import-tmx-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.dataset.idx = idx;
    const cnv = document.createElement('canvas');
    cnv.width = 40; cnv.height = 40;
    const g = cnv.getContext('2d');
    g.imageSmoothingEnabled = false;
    if (ts.image) g.drawImage(ts.image, 0, 0, 40, 40);
    else { g.fillStyle = '#333'; g.fillRect(0, 0, 40, 40); }
    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('b');
    name.textContent = ts.name;
    const size = document.createElement('span');
    size.textContent = ts.tilecount + ' tiles · ' + ts.tileW + '×' + ts.tileH;
    info.append(name, size);
    row.append(cb, cnv, info);
    list.appendChild(row);
  });
  modal.classList.remove('hidden');
};

App.closeTmxImportModal = function() {
  const modal = App.el('importTmxTilesetsModal');
  if (modal) modal.classList.add('hidden');
  App._pendingImportTilesets = [];
};

App.on('importTmxClose', 'click', () => App.closeTmxImportModal());
App.on('importTmxCancel', 'click', () => App.closeTmxImportModal());
App.on('importTmxAdd', 'click', () => {
  const checkboxes = document.querySelectorAll('#importTmxList input[type=checkbox]:checked');
  if (!checkboxes.length) { App.closeTmxImportModal(); return; }
  if (!App.mapModel) { alert(App.L('Open a map first', 'Сначала открой карту')); App.closeTmxImportModal(); return; }
  let addedCount = 0;
  checkboxes.forEach(cb => {
    const idx = parseInt(cb.dataset.idx, 10);
    const srcTs = App._pendingImportTilesets[idx];
    if (!srcTs) return;
    let maxEnd = 1;
    for (const ts of App.mapModel.tilesets) {
      const end = ts.firstgid + ts.tilecount;
      if (end > maxEnd) maxEnd = end;
    }
    const newTs = {
      firstgid: maxEnd, name: srcTs.name,
      columns: srcTs.columns, tilecount: srcTs.tilecount,
      tileW: srcTs.tileW, tileH: srcTs.tileH,
      image: srcTs.image, imageDataUrl: srcTs.imageDataUrl,
      embeddedPngB64: srcTs.embeddedPngB64,
      imageSource: srcTs.imageSource,
      imageW: srcTs.imageW, imageH: srcTs.imageH,
      terrainTypes: JSON.parse(JSON.stringify(srcTs.terrainTypes || [])),
      tiles: JSON.parse(JSON.stringify(srcTs.tiles || {})),
      xmlStr: null, _dirty: true
    };
    let finalName = newTs.name;
    if (App.mapModel.tilesets.find(t => t.name === finalName)) {
      let i = 2;
      while (App.mapModel.tilesets.find(t => t.name === finalName + '_' + i)) i++;
      newTs.name = finalName + '_' + i;
    }
    App.mapModel.tilesets.push(newTs);
    addedCount++;
  });
  App.mapModel.tilesets.sort((a, b) => a.firstgid - b.firstgid);
  if (App.tilesetTabs) {
    App.tilesetTabs.activeIdx = App.mapModel.tilesets.length - 1;
    App.tilesetTabs.build();
  }
  if (App.brushPanel) App.brushPanel.build();
  App.invalidateMarkersCache();
  App.closeTmxImportModal();
  if (App.statusEl) App.statusEl.textContent = 'Imported ' + addedCount + ' tilesets from TMX.';
});

App.on('tilesetInput', 'change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = App.L('Open a map first', 'Сначала открой карту'); return; }

  if (file.name.toLowerCase().endsWith('.tmx')) {
    if (App.statusEl) App.statusEl.textContent = 'Parsing .tmx for tilesets...';
    try {
      const text = await file.text();
      const parsed = RW.TMX.parse(text);
      await RW.TMX.loadImages(parsed);
      if (!parsed.tilesets || !parsed.tilesets.length) {
        alert(App.L('No tilesets found in TMX', 'В этом .tmx нет тайлсетов.'));
        if (App.statusEl) App.statusEl.textContent = 'No tilesets found in TMX';
        return;
      }
      App.openTmxImportModal(parsed.tilesets);
      if (App.statusEl) App.statusEl.textContent = 'Found ' + parsed.tilesets.length + ' tilesets';
    } catch (err) {
      console.error(err);
      if (App.statusEl) App.statusEl.textContent = 'TMX Import error: ' + err.message;
    }
    return;
  }

  await App.addEmbeddedPngFile(file);
});

// [v0.9] Общая логика создания embedded-PNG тайлсета. Используется и кнопкой
// «+ Tileset» (когда выбран PNG), и отдельной кнопкой «Вставить PNG».
App.addEmbeddedPngFile = async function(file) {
  if (!file) return;
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = App.L('Open a map first', 'Сначала открой карту'); return; }
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const b64 = U.bytesToB64(bytes);
    const dataUrl = 'data:image/png;base64,' + b64;
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res; img.onerror = () => rej(new Error('Cannot read PNG'));
      img.src = dataUrl;
    });
    const tw = App.mapModel.tw, th = App.mapModel.th;
    const cols = Math.floor(img.naturalWidth / tw);
    const rows = Math.floor(img.naturalHeight / th);
    if (cols < 1 || rows < 1) throw new Error('PNG smaller than one tile ' + tw + '×' + th);
    const tilecount = cols * rows;
    const defName = (file.name || 'tileset').replace(/\.png$/i, '');
    const name = prompt(App.L('Tileset name:', 'Имя тайлсета:'), defName);
    if (!name) return;
    let firstgid = 1;
    for (const ts of App.mapModel.tilesets) {
      const end = ts.firstgid + ts.tilecount;
      if (end > firstgid) firstgid = end;
    }
    const ts = {
      firstgid, name, columns: cols, tilecount,
      tileW: tw, tileH: th,
      image: img, imageDataUrl: dataUrl, embeddedPngB64: b64,
      imageSource: null, imageW: img.naturalWidth, imageH: img.naturalHeight,
      terrainTypes: [], tiles: {}, xmlStr: null, _dirty: true
    };
    App.mapModel.tilesets.push(ts);
    App.mapModel.tilesets.sort((a, b) => a.firstgid - b.firstgid);
    if (App.tilesetTabs) {
      App.tilesetTabs.activeIdx = App.mapModel.tilesets.indexOf(ts);
      App.tilesetTabs.build();
    }
    if (App.brushPanel) App.brushPanel.build();
    App.invalidateMarkersCache();
    if (App.statusEl) App.statusEl.textContent = 'Tileset added: ' + name +
      ' (' + cols + '×' + rows + ', firstgid=' + firstgid + ')';
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'Tileset error: ' + err.message;
  }
};

App.on('pngInput', 'change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  await App.addEmbeddedPngFile(file);
});

// ═══════════════════════════════════════════════════════════════════════════
// TNS DUPLICATOR — creates an embedded brighter/darker copy and a matching type
// ═══════════════════════════════════════════════════════════════════════════
// Programmatic duplicate used by both the TNS Duplicator dialog and the
// reference generator for hypothetical brightness variants. Returns the new
// type object; the caller owns status messages and modal lifecycle.
App.createTnsDuplicate = async function(sourceType, sourceTs, brightness, requestedName) {
  if (!App.mapModel || !sourceType || !sourceTs || !sourceTs.image) {
    throw new Error(App.L('The source TNS PNG is not loaded.', 'PNG исходного TNS не загружен.'));
  }
  let name = (requestedName || 'TNS').trim();
  let suffix = 2;
  while (App.mapModel.tilesets.some(t => t.name === name) || App.typesModel.types.some(t => t.name === name)) {
    name = requestedName + '_' + suffix++;
  }

  const cv = document.createElement('canvas');
  cv.width = sourceTs.image.naturalWidth;
  cv.height = sourceTs.image.naturalHeight;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  g.drawImage(sourceTs.image, 0, 0);
  const data = g.getImageData(0, 0, cv.width, cv.height);
  const factor = 1 + (Number(brightness) || 0) / 100;
  for (let i = 0; i < data.data.length; i += 4) {
    if (!data.data[i + 3]) continue;
    data.data[i] = Math.max(0, Math.min(255, Math.round(data.data[i] * factor)));
    data.data[i + 1] = Math.max(0, Math.min(255, Math.round(data.data[i + 1] * factor)));
    data.data[i + 2] = Math.max(0, Math.min(255, Math.round(data.data[i + 2] * factor)));
  }
  g.putImageData(data, 0, 0);

  const dataUrl = cv.toDataURL('image/png');
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const img = new Image();
  await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = dataUrl; });
  let firstgid = 1;
  for (const ts of App.mapModel.tilesets) firstgid = Math.max(firstgid, ts.firstgid + ts.tilecount);
  const newTs = {
    firstgid, name, columns: sourceTs.columns, tilecount: sourceTs.tilecount,
    tileW: sourceTs.tileW, tileH: sourceTs.tileH, image: img, imageDataUrl: dataUrl,
    embeddedPngB64: b64, imageSource: null, imageW: img.naturalWidth, imageH: img.naturalHeight,
    terrainTypes: JSON.parse(JSON.stringify(sourceTs.terrainTypes || [])),
    tiles: JSON.parse(JSON.stringify(sourceTs.tiles || {})), xmlStr: null, _dirty: true
  };
  App.mapModel.tilesets.push(newTs);
  App.mapModel.tilesets.sort((a, b) => a.firstgid - b.firstgid);
  // Оба варианта отличаются от исходного, а разница между светлым и тёмным
  // составляет ровно 0.1: Generator сохраняет предсказуемый порядок слоёв.
  const value = Number(brightness) || 0;
  const priority = Number(sourceType.priority) + (value > 0 ? 0.05 : value < 0 ? -0.05 : 0);
  const nt = App.typesModel.add(name, priority);
  nt.color = sourceType.color;
  nt.edgeLayer = sourceType.edgeLayer || 'Items0';
  const remap = id => {
    const n = Number(id);
    return n >= sourceTs.firstgid && n < sourceTs.firstgid + sourceTs.tilecount
      ? firstgid + (n - sourceTs.firstgid) : n;
  };
  nt.solids = sourceType.solids.map(s => ({ tileID: remap(s.tileID), weight: s.weight }));
  for (const role in sourceType.edges) nt.edges[role] = sourceType.edges[role] ? remap(sourceType.edges[role]) : 0;
  // TNSv2: копируем варианты краёв и дополнительные клетки (19/20/23/24).
  nt.tnsVersion = Number(sourceTs.columns) === 4 ? 2 : (Number(sourceType.tnsVersion) === 2 ? 2 : 1);
  if (sourceType.edgeVariants) {
    nt.edgeVariants = {};
    for (const role of (RW.TNS ? RW.TNS.SIDE_VARIANT_ROLES : ['N', 'E', 'S', 'W'])) {
      const list = Array.isArray(sourceType.edgeVariants[role]) ? sourceType.edgeVariants[role] : [];
      nt.edgeVariants[role] = list
        .filter(v => v && Number(v.tileID))
        .map(v => ({ tileID: remap(v.tileID), weight: v.weight ?? 1 }));
    }
  }
  for (const key of ['cell19', 'cell20', 'cell23', 'cell24']) {
    const src = sourceType[key];
    if (!src) continue;
    nt[key] = { tileID: src.tileID ? remap(src.tileID) : 0 };
    if (key === 'cell19' || key === 'cell23') {
      nt[key].chance = src.chance ?? (key === 'cell23' ? 50 : 5);
    }
  }
  App.activeTypeId = nt.id;
  if (App.tilesetTabs) { App.tilesetTabs.activeIdx = App.mapModel.tilesets.indexOf(newTs); App.tilesetTabs.build(); }
  if (App.typesPanel) App.typesPanel.build();
  if (App.brushPanel) App.brushPanel.build();
  App.invalidateMarkersCache();
  return nt;
};

App.openTnsDuplicateDialog = function(typeId) {
  const sourceType = App.typesModel && App.typesModel.get(typeId);
  if (!App.mapModel || !sourceType || !sourceType.solids.length) {
    alert(App.L('Select a TNS with at least one solid tile first.', 'Сначала выбери TNS хотя бы с одним солидным тайлом.'));
    return;
  }
  const sourceTs = App.renderer && App.renderer.findTileset(sourceType.solids[0].tileID);
  if (!sourceTs || !sourceTs.image) {
    alert(App.L('The source TNS PNG is not loaded.', 'PNG исходного TNS не загружен.'));
    return;
  }

  const old = document.getElementById('tnsDuplicateModal');
  if (old) old.remove();
  const modal = document.createElement('div');
  modal.id = 'tnsDuplicateModal';
  modal.className = 'tns-duplicate-modal';
  modal.innerHTML = '<div class="tns-duplicate-dialog">' +
    '<div class="tns-duplicate-head"><b>' + App.L('TNS DUPLICATOR', 'ДУБЛЁР TNS') + '</b><button type="button" data-close>×</button></div>' +
    '<div class="tns-duplicate-body">' +
      '<div class="tns-duplicate-source">' + App.L('Source:', 'Источник:') + ' <b></b></div>' +
      '<canvas class="tns-duplicate-preview" width="1" height="1"></canvas>' +
      '<label>' + App.L('Brightness', 'Яркость') + ' <output>+5%</output><input type="range" min="-100" max="100" step="1" value="5"></label>' +
      '<label>' + App.L('New tileset and TNS name', 'Имя нового тайлсета и TNS') + '<input class="tns-duplicate-name" type="text"></label>' +
      '<div class="tns-duplicate-presets"><button type="button" data-preset="light">Light Preset (+5%)</button><button type="button" data-preset="dark">Dark Preset (−5%)</button></div>' +
      '<div class="tns-duplicate-actions"><button type="button" data-close>' + App.L('Cancel', 'Отмена') + '</button><button type="button" class="primary" data-create>' + App.L('Create duplicate', 'Создать копию') + '</button></div>' +
    '</div></div>';
  document.body.appendChild(modal);
  modal.querySelector('.tns-duplicate-source b').textContent = sourceTs.name + ' · ' + sourceType.name;
  const range = modal.querySelector('input[type=range]');
  const output = modal.querySelector('output');
  const nameInput = modal.querySelector('.tns-duplicate-name');
  const preview = modal.querySelector('canvas');
  const baseName = sourceTs.name || sourceType.name || 'TNS';
  nameInput.value = 'Light_' + baseName;

  const update = () => {
    const value = Number(range.value) || 0;
    output.textContent = (value > 0 ? '+' : '') + value + '%';
    preview.width = sourceTs.image.naturalWidth;
    preview.height = sourceTs.image.naturalHeight;
    const g = preview.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, preview.width, preview.height);
    g.drawImage(sourceTs.image, 0, 0);
    const data = g.getImageData(0, 0, preview.width, preview.height);
    const factor = 1 + value / 100;
    for (let i = 0; i < data.data.length; i += 4) {
      if (!data.data[i + 3]) continue;
      data.data[i] = Math.max(0, Math.min(255, Math.round(data.data[i] * factor)));
      data.data[i + 1] = Math.max(0, Math.min(255, Math.round(data.data[i + 1] * factor)));
      data.data[i + 2] = Math.max(0, Math.min(255, Math.round(data.data[i + 2] * factor)));
    }
    g.putImageData(data, 0, 0);
  };
  range.addEventListener('input', update);
  modal.querySelector('[data-preset="light"]').onclick = () => { range.value = '5'; nameInput.value = 'Light_' + baseName; update(); };
  modal.querySelector('[data-preset="dark"]').onclick = () => { range.value = '-5'; nameInput.value = 'Dark_' + baseName; update(); };
  modal.querySelectorAll('[data-close]').forEach(b => b.onclick = () => modal.remove());
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  modal.querySelector('[data-create]').onclick = async () => {
    const requestedName = nameInput.value.trim();
    if (!requestedName) return;
    try {
      const nt = await App.createTnsDuplicate(sourceType, sourceTs, Number(range.value) || 0, requestedName);
      modal.remove();
      if (App.statusEl) App.statusEl.textContent = 'TNS duplicate created: ' + nt.name;
    } catch (err) {
      console.error(err);
      alert(App.L('Cannot create duplicate: ', 'Не удалось создать копию: ') + err.message);
    }
  };
  update();
};

// Заполняет TNS-тип раскладкой из атласа MiniTNS 3×5 (v1) или MiniTnSv2 4×6 (v2).
// opts.tileIsEmpty(local) — проверка пустоты клетки (local = row * cols + col);
// opts.noEmptyCheck — считать все клетки непустыми;
// opts.properties — свойства из minitns.ini, которые вешаются на солиды;
// opts.extraProp — свойство для всех не-солидных тайлов (переключает край на слой Items).
App.assignTnsLayoutFromAtlas = function(t, ts, opts) {
  const o = opts || {};
  const cols = Number(ts.columns) === 4 ? 4 : 3;
  const v2 = cols === 4;
  const total = cols * (v2 ? 6 : 5);
  const g = (local) => Number(ts.firstgid + local);
  const emptyCheck = typeof o.tileIsEmpty === 'function' ? o.tileIsEmpty : null;
  const isEmpty = (local) => {
    if (o.noEmptyCheck) return false;
    if (emptyCheck) return !!emptyCheck(local);
    return false;
  };
  const assignProps = (local) => {
    const src = o.properties;
    if (!src || !Object.keys(src).length) return;
    if (!ts.tiles[local]) ts.tiles[local] = { terrain: null, props: {} };
    if (!ts.tiles[local].props) ts.tiles[local].props = {};
    Object.assign(ts.tiles[local].props, src);
  };

  t.tnsVersion = v2 ? 2 : 1;

  // Солиды: v1 — базовый local 4 и необязательные 11/14;
  // v2 — блок 2×2 (locals 5, 6, 9, 10): базовый 5, остальные — если клетка не пустая.
  let solidLocals;
  if (v2) {
    solidLocals = [5];
    for (const local of [6, 9, 10]) if (!isEmpty(local)) solidLocals.push(local);
  } else {
    solidLocals = [4];
    if (!isEmpty(11)) solidLocals.push(11);
    if (!isEmpty(14)) solidLocals.push(14);
  }
  t.solids = [];
  for (const local of solidLocals) {
    t.solids.push({ tileID: g(local), weight: 1 });
    assignProps(local);
  }

  if (!v2) {
    t.edges.NWo = g(0); t.edges.N = g(1); t.edges.NEo = g(2);
    t.edges.W = g(3); t.edges.E = g(5);
    t.edges.SWo = g(6); t.edges.S = g(7); t.edges.SEo = g(8);
    t.edges.NWi = g(9); t.edges.NEi = g(10);
    t.edges.SWi = g(12); t.edges.SEi = g(13);
  } else {
    // 4×6: [NWo N N NEo] [W solid solid E] [W solid solid E]
    //      [SWo S S SEo] [NWi NEi 19 20] [SWi SEi 23 24]
    t.edges.NWo = g(0); t.edges.N = g(1); t.edges.NEo = g(3);
    t.edges.W = g(4); t.edges.E = g(7);
    t.edges.SWo = g(12); t.edges.S = g(13); t.edges.SEo = g(15);
    t.edges.NWi = g(16); t.edges.NEi = g(17);
    t.edges.SWi = g(20); t.edges.SEi = g(21);

    // Вторые слоты сторон N/E/S/W — шансовые варианты края.
    if (!t.edgeVariants) t.edgeVariants = {};
    const variantLocals = { N: 2, W: 8, E: 11, S: 14 };
    for (const role of ['N', 'E', 'S', 'W']) {
      const local = variantLocals[role];
      t.edgeVariants[role] = isEmpty(local) ? [] : [{ tileID: g(local), weight: 1 }];
    }
    t.cell19 = { tileID: isEmpty(18) ? 0 : g(18), chance: 5 };
    t.cell20 = { tileID: isEmpty(19) ? 0 : g(19) };
    t.cell23 = { tileID: isEmpty(22) ? 0 : g(22), chance: 50 };
    t.cell24 = { tileID: isEmpty(23) ? 0 : g(23) };
  }

  if (o.extraProp) {
    t.edgeLayer = 'Items';
    const solidSet = new Set(solidLocals);
    for (let local = 0; local < total; local++) {
      if (solidSet.has(local)) continue;
      if (isEmpty(local)) continue;
      if (!ts.tiles[local]) ts.tiles[local] = { terrain: null, props: {} };
      if (!ts.tiles[local].props) ts.tiles[local].props = {};
      ts.tiles[local].props[o.extraProp] = '';
    }
  }
  ts._dirty = true;
  return t;
};

// AutoTNS (кнопка в ATLASES, только при Edit=true): создаёт TNS-тип для
// тайлсета по его формату — 3×5 (15 тайлов) → v1, 4×6 (24 тайла) → v2.
App.autoTnsForTileset = function(ts) {
  const map = App.mapModel, model = App.typesModel;
  const say = (s) => { if (App.statusEl) App.statusEl.textContent = s; };
  if (!map || !model) { say(App.L('Open a map first', 'Сначала открой карту')); return null; }
  if (!ts) { say(App.L('AutoTNS: no tileset selected', 'AutoTNS: тайлсет не выбран')); return null; }
  const version = (RW.TNS && typeof RW.TNS.detectTilesetFormat === 'function')
    ? RW.TNS.detectTilesetFormat(ts)
    : ((Number(ts.columns) === 4 && Number(ts.tilecount) === 24) ? 2
      : ((Number(ts.columns) === 3 && Number(ts.tilecount) === 15) ? 1 : 0));
  if (!version) {
    say(App.L('AutoTNS: tileset must be 3×5 (15 tiles) or 4×6 (24 tiles)',
      'AutoTNS: тайлсет должен быть 3×5 (15 тайлов) или 4×6 (24 тайла)'));
    return null;
  }

  const baseName = (ts.name || 'TNS').trim() || 'TNS';
  let name = baseName;
  let suffix = 2;
  while (model.types.some(t => t.name === name)) name = baseName + '_' + (suffix++);
  const t = model.add(name, model.types.length);

  const cols = version === 2 ? 4 : 3;
  const img = ts.image;
  const hasImg = !!(img && img.naturalWidth);
  const tw = Math.max(1, Number(ts.tileW) || map.tw || 1);
  const th = Math.max(1, Number(ts.tileH) || map.th || 1);
  const isEmptyLocal = (local) => {
    if (!hasImg) return false;
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.clearRect(0, 0, tw, th);
    g.drawImage(img, (local % cols) * tw, Math.floor(local / cols) * th, tw, th, 0, 0, tw, th);
    const d = g.getImageData(0, 0, tw, th).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
    return true;
  };

  App.assignTnsLayoutFromAtlas(t, ts, {
    tileIsEmpty: isEmptyLocal,
    noEmptyCheck: !hasImg
  });
  t.tnsVersion = version;
  t.edgeLayer = 'Items0';

  App.setActiveType(t.id);
  if (App.typesPanel) App.typesPanel.build();
  if (App.brushPanel) App.brushPanel.build();
  if (typeof App.invalidateMarkersCache === 'function') App.invalidateMarkersCache();
  say('AutoTNS: ' + ts.name + ' → ' + t.name + ' · ' + (version === 2 ? 'v2 4×6' : 'v1 3×5') +
    ' · solids ' + t.solids.length);
  return t;
};

// ═══════════════════════════════════════════════
// MINI TNS IMPORT
// ═══════════════════════════════════════════════
App.startMiniTNSImport = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'Open a map first'; return; }
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/png,image/*';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    try { await App.importMiniTNS(f); }
    catch (err) {
      console.error(err);
      if (App.statusEl) App.statusEl.textContent = 'MiniTNS: ' + err.message;
    }
  };
  inp.click();
};

// [Patch 0.7.0] Убран prompt, добавлен defaultName
// [v0.8] priority передаётся из MiniTNS.ini (вторая колонка)
App.importMiniTNS = async function(file, extraProp, properties, defaultName, priority) {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const b64 = U.bytesToB64(bytes);
  const dataUrl = 'data:image/png;base64,' + b64;
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res; img.onerror = () => rej(new Error('Cannot read PNG'));
    img.src = dataUrl;
  });
  const tw = App.mapModel.tw, th = App.mapModel.th;
  const cols = Math.floor(img.naturalWidth / tw);
  const rows = Math.floor(img.naturalHeight / th);
  const isV2 = (cols === 4 && rows === 6);
  const isV1 = (cols === 3 && rows === 5);
  if (!isV1 && !isV2) throw new Error('PNG must be 3×5 (MiniTNS) or 4×6 (MiniTnSv2) tiles');
  const tilecount = isV2 ? 24 : 15;
  const baseName = (defaultName || (file.name || 'MiniTNS').replace(/\.png$/i, '')).trim();
  const name = baseName || 'MiniTNS';
  const typeName = name;

  let firstgid = 1;
  for (const ts of App.mapModel.tilesets) {
    const end = ts.firstgid + ts.tilecount;
    if (end > firstgid) firstgid = end;
  }
  const ts = {
    firstgid, name, columns: cols, tilecount,
    tileW: tw, tileH: th,
    image: img, imageDataUrl: dataUrl, embeddedPngB64: b64,
    imageSource: null, imageW: img.naturalWidth, imageH: img.naturalHeight,
    terrainTypes: [], tiles: {}, xmlStr: null, _dirty: true
  };
  App.mapModel.tilesets.push(ts);
  App.mapModel.tilesets.sort((a, b) => a.firstgid - b.firstgid);
  if (App.tilesetTabs) {
    App.tilesetTabs.activeIdx = App.mapModel.tilesets.indexOf(ts);
    App.tilesetTabs.build();
  }
  
  const fallbackPriority = App.typesModel.types.length;
  const typePriority = Number.isFinite(Number(priority)) && priority !== ''
    ? Number(priority)
    : fallbackPriority;
  const t = App.typesModel.add(typeName, typePriority);

  const isEmptyCol = (col, row) => {
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, tw, th);
    ctx.drawImage(img, col*tw, row*th, tw, th, 0, 0, tw, th);
    const d = ctx.getImageData(0, 0, tw, th).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
    return true;
  };
  const isEmptyLocal = (local) => isEmptyCol(local % cols, Math.floor(local / cols));

  App.assignTnsLayoutFromAtlas(t, ts, {
    tileIsEmpty: isEmptyLocal,
    properties: properties,
    extraProp: extraProp
  });
  t.edgeLayer = t.edgeLayer || 'Items0';

  App.setActiveType(t.id);
  if (App.typesPanel) App.typesPanel.build();
  if (App.brushPanel) App.brushPanel.build();
  App.invalidateMarkersCache();
  if (App.statusEl) App.statusEl.textContent = 'MiniTNS: ' + App.L('tileset "', 'тайлсет «') + name +
    App.L('" + type "', '» + тип «') + typeName + App.L('" · priority ', '» · приоритет ') + typePriority +
    (extraProp ? App.L(' · edge=', ' · край=') + extraProp + ' → Items' : '');
  return t;
};

// ═══════════════════════════════════════════════
// TNS RESTORE (для экспортированных чистых карт)
// ═══════════════════════════════════════════════
// В чистом TMX нет types_config, но остаются тайлсеты MiniTNS 3×5 с именами
// из библиотеки. Для каждого такого тайлсета возвращаем тип с тем же
// раскладом solids/edges, приоритетом и свойствами из minitns.ini.
App.restoreTnsFromTilesets = async function(info) {
  const stat = info || {};
  stat.candidates = 0; stat.existing = 0; stat.matched = 0; stat.metaFailed = false;
  const map = App.mapModel;
  const model = App.typesModel;
  if (!map || !model) return 0;
  if (!RW.MiniTNSLib || typeof RW.MiniTNSLib.loadMeta !== 'function') { stat.metaFailed = true; return 0; }

  // Атласы ровно 3×5 (15 тайлов) — MiniTNS v1 и 4×6 (24 тайла) — MiniTnSv2.
  const candidates = (map.tilesets || []).filter(ts =>
    ts && ((ts.columns === 3 && ts.tilecount === 15) ||
           (ts.columns === 4 && ts.tilecount === 24)));
  stat.candidates = candidates.length;
  if (!candidates.length) return 0;

  let meta = [];
  try { meta = await RW.MiniTNSLib.loadMeta(); }
  catch (err) { console.warn('MiniTNS metadata load failed', err); stat.metaFailed = true; return 0; }
  if (!meta || !meta.length) { stat.metaFailed = true; return 0; }

  const byName = new Map();
  for (const e of meta) byName.set(String(e.name || '').toLowerCase(), e);
  const usedNames = new Set(model.types.map(t => String(t.name || '').toLowerCase()));
  let restored = 0;

  const tileIsEmpty = (ts, local) => {
    const cols = Number(ts.columns) || 3;
    const img = ts.image;
    // Без картинки не можем отличить вариативный solid от пустоты —
    // считаем пустым, чтобы не добавлять лишние solids.
    if (!img || !img.naturalWidth) return true;
    const w = ts.tileW || map.tw, h = ts.tileH || map.th;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.clearRect(0, 0, w, h);
    g.drawImage(img, (local % cols) * w, Math.floor(local / cols) * h, w, h, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
    return true;
  };

  for (const ts of candidates) {
    const key = String(ts.name || '').toLowerCase();
    if (!key) continue;
    const entry = byName.get(key);
    if (!entry) continue;
    if (usedNames.has(key)) { stat.existing++; continue; }
    stat.matched++;

    const t = model.add(ts.name, entry.priority);
    const isV2 = ts.columns === 4;
    App.assignTnsLayoutFromAtlas(t, ts, {
      tileIsEmpty: (local) => tileIsEmpty(ts, local),
      // Для v2 без загруженной картинки берём полную стандартную раскладку.
      noEmptyCheck: isV2 && !(ts.image && ts.image.naturalWidth),
      properties: entry.properties,
      extraProp: entry.extraProp
    });
    usedNames.add(key);
    restored++;
  }
  if (restored) App.invalidateMarkersCache();
  return restored;
};

// Ручное восстановление TNS по кнопке «Восстановить TNS» в TYPES:
// работает и для карт, где types_config уже есть, но нужных типов в нём нет.
App.restoreTnsManual = async function() {
  const status = App.statusEl;
  const say = (s) => { if (status) status.textContent = s; };
  if (!App.mapModel || !App.typesModel) { say(App.L('Open a map first', 'Сначала открой карту')); return 0; }
  const info = {};
  let n = 0;
  try { n = await App.restoreTnsFromTilesets(info); }
  catch (err) {
    console.warn('TNS restore fail', err);
    say(App.L('TNS restore failed: ', 'Ошибка восстановления TNS: ') + (err && err.message ? err.message : err));
    return 0;
  }
  if (n && !App.activeTypeId && App.typesModel.types.length) App.activeTypeId = App.typesModel.types[0].id;
  if (n) App.invalidateMarkersCache();
  if (App.typesPanel) App.typesPanel.build();
  if (App.brushPanel) App.brushPanel.build();
  if (App.renderer && App.renderer.render) App.renderer.render();
  if (n) {
    App.lastRestoredTns = n;
    say(App.L('TNS restored: ', 'Восстановлено TNS: ') + n);
    return n;
  }
  let reason;
  if (info.metaFailed) reason = App.L('minitns.ini is unavailable', 'minitns.ini недоступен');
  else if (!info.candidates) reason = App.L('no 3×5 / 4×6 tilesets', 'нет тайлсетов 3×5 / 4×6');
  else if (info.existing && !info.matched) reason = App.L('TNS already exists', 'TNS уже существует');
  else reason = App.L('no matching names in minitns.ini', 'имена не совпали с minitns.ini');
  say(App.L('TNS restore: 0 (', 'Восстановление TNS: 0 (') + reason + ')');
  return 0;
};

// ═══════════════════════════════════════════════
// EXPORT PNG
// ═══════════════════════════════════════════════
App.findTsForId = function(tilesets, id) {
  let f = null;
  for (const ts of tilesets) { if (id >= ts.firstgid) f = ts; else break; }
  return f;
};

App.renderMapToNative = function(mapModel, markers) {
  const W = mapModel.W, H = mapModel.H;
  const tw = mapModel.tw, th = mapModel.th;
  const nW = W * tw, nH = H * th;
  const off = document.createElement('canvas');
  off.width = nW; off.height = nH;
  const o = off.getContext('2d');
  o.imageSmoothingEnabled = false;
  for (const ln of mapModel.layerOrder) {
    const data = mapModel.layers[ln];
    if (!data) continue;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const id = data[y * W + x];
      if (!id) continue;
      const ts = App.findTsForId(mapModel.tilesets, id);
      if (!ts || !ts.image) continue;
      const l = id - ts.firstgid;
      o.drawImage(ts.image,
        (l % ts.columns) * ts.tileW, Math.floor(l / ts.columns) * ts.tileH,
        ts.tileW, ts.tileH, x * tw, y * th, tw, th);
    }
  }
  if (markers && RW.Markers) {
    const M = RW.Markers;
    const scale = App.settings.markerScale || 1;
    const nScale = Math.max(nW, nH) / 500;
    const dotR = M.DOT_RADIUS_TILES * tw * scale;
    const circR = M.RADIUS_TILES * tw * scale;
    const fontPx = circR * 2 * M.FONT_RATIO;
    for (const p of markers.respools) {
      const cx = p.x * tw + tw/2, cy = p.y * th + th/2;
      o.beginPath(); o.arc(cx, cy, dotR, 0, Math.PI*2);
      o.fillStyle = '#ffea30'; o.fill();
      o.strokeStyle = '#000'; o.lineWidth = Math.max(1, nScale); o.stroke();
    }
    for (const s of markers.starts) {
      const cx = s.x * tw + tw/2, cy = s.y * th + th/2;
      M.drawStart(o, cx, cy, circR, s.team, fontPx);
    }
  }
  return { off, nativeW: nW, nativeH: nH };
};

App.composePNG = function(native, nW, nH, target) {
  const out = document.createElement('canvas');
  out.width = target; out.height = target;
  const o = out.getContext('2d');
  o.fillStyle = '#000'; o.fillRect(0, 0, target, target);
  const s = Math.min(target / nW, target / nH);
  const dw = Math.max(1, Math.round(nW * s));
  const dh = Math.max(1, Math.round(nH * s));
  const dx = Math.floor((target - dw) / 2);
  const dy = Math.floor((target - dh) / 2);
  o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
  o.drawImage(native, 0, 0, nW, nH, dx, dy, dw, dh);
  return out;
};

App.exportMapPNG = function() {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  try {
    const markers = App.settings.showMarkers ? App.getMarkersCached() : null;
    const { off, nativeW, nativeH } = App.renderMapToNative(App.mapModel, markers);
    const composed = App.composePNG(off, nativeW, nativeH, 500);
    composed.toBlob(b => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      const base = (App.mapNameEl && App.mapNameEl.value || 'map').replace(/\.tmx$/i, '') || 'map';
      a.download = base + '_map.png'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    }, 'image/png');
    if (App.statusEl) App.statusEl.textContent = 'Export: ' + nativeW + '×' + nativeH + ' → 500×500';
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'Export error: ' + err.message;
  }
};

})(window.RWEditor = window.RWEditor || {});
