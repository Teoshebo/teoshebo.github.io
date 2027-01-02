(function(RW){
'use strict';

const L = (en, ru) => (RW.App && RW.App.L ? RW.App.L(en, ru) : en);

const LAYER_PALETTE = ['#8cf','#fc8','#8f8','#f8c','#c8f','#f88','#ff8','#8ff','#f8f'];
const PROTECTED_LAYER_NAMES = new Set(['Ground', 'Units', 'Items']);

function terrainHue(idx) { return (idx * 137.5) % 360; }
function terrainColorCss(idx, alpha) {
  return 'hsla(' + terrainHue(idx) + ', 75%, 55%, ' + alpha + ')';
}

// Ступени зума обзора тайлсетов: от 8× до сильного отдаления 0.125×.
const TILESET_ZOOM_LEVELS = [0.125, 0.25, 0.5, 0.75, 1, 2, 3, 4, 5, 6, 7, 8];
function clampTilesetZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.max(TILESET_ZOOM_LEVELS[0], Math.min(TILESET_ZOOM_LEVELS[TILESET_ZOOM_LEVELS.length - 1], n));
}
function stepTilesetZoom(z, dir) {
  if (dir > 0) {
    for (const l of TILESET_ZOOM_LEVELS) if (l > z + 1e-9) return l;
    return TILESET_ZOOM_LEVELS[TILESET_ZOOM_LEVELS.length - 1];
  }
  for (let i = TILESET_ZOOM_LEVELS.length - 1; i >= 0; i--) {
    if (TILESET_ZOOM_LEVELS[i] < z - 1e-9) return TILESET_ZOOM_LEVELS[i];
  }
  return TILESET_ZOOM_LEVELS[0];
}

// Placeholder preview for tiles whose image is not loaded. It is purely a
// UI hint: the tile id (or local id) is drawn on a neutral cell.
function drawTilePlaceholder(g, w, h, label) {
  g.fillStyle = '#1b2226';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2f4650';
  g.lineWidth = 1;
  g.strokeRect(0.5, 0.5, w - 1, h - 1);
  if (label != null && label !== '') {
    g.fillStyle = '#6fa8b5';
    g.font = 'bold ' + Math.max(7, Math.floor(h / 3.2)) + 'px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(label), w / 2, h / 2);
  }
}

class LayersPanel {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this._delegated = false;
    this._flashTimers = new Map();
  }

  build() {
    const map = this.ctx.getMap();
    const r = this.ctx.getRenderer();
    const active = this.ctx.getActiveLayer();

    this.el.innerHTML = '';

    if (!this._delegated) {
      this._delegated = true;
      this.el.addEventListener('dblclick', (e) => {
        const nm = e.target.closest('.nm');
        if (!nm) return;
        const row = nm.closest('.layer');
        if (!row) return;
        const name = row.dataset.layerName;
        if (!name) return;
        e.stopPropagation();
        e.preventDefault();
        this.startRename(row, name);
      });
    }

    const header = document.createElement('h3');
    const titleTxt = document.createElement('span');
    titleTxt.innerHTML = L('LAYERS', 'СЛОИ');
    const activeLbl = document.createElement('span');
    activeLbl.id = 'activeLayerLabel';
    const activeIdx = map && active ? map.layerOrder.indexOf(active) : -1;
    activeLbl.textContent = active ? (active + (activeIdx >= 0 ? ' [' + activeIdx + ']' : '')) : '—';
    const addBtn = document.createElement('button');
    addBtn.className = 'layer-add';
    addBtn.textContent = '+';
    addBtn.title = L('Add layer', 'Добавить слой');
    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.addLayer();
    });

    header.append(titleTxt, addBtn, activeLbl);
    this.el.appendChild(header);

    if (!map) return;

    map.layerOrder.forEach((name, idx) => {
      const row = document.createElement('div');
      row.className = 'layer' + (active === name ? ' active' : '');
      row.dataset.layerName = name;
      const layerData = map.layers[name];
      const isEmpty = !layerData || !layerData.some(id => id !== 0);
      const isSystem = PROTECTED_LAYER_NAMES.has(name) || /^Items\d*$/.test(name);
      row.classList.toggle('empty', isEmpty);
      row.classList.toggle('system', isSystem);

      row.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
        if (e.target.classList.contains('nm-editing')) return;
        this.ctx.setActiveLayer(name);
        Array.from(this.el.children).forEach(child => {
          if (child.classList && child.classList.contains('layer')) {
            child.classList.toggle('active', child.dataset.layerName === name);
          }
        });
        const lbl = this.el.querySelector('#activeLayerLabel');
        if (lbl) lbl.textContent = name + ' [' + idx + ']';
        r.render();
      });

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = r.layerVisibility[name] !== false;
      cb.addEventListener('change', (e) => {
        e.stopPropagation();
        r.setLayerVisibility(name, cb.checked);
        if (!cb.checked && r.soloLayer === name) r.soloLayer = null;
        r.invalidate();
        r.render();
      });

      const sw = document.createElement('span');
      sw.className = 'sw';
      sw.style.background = LAYER_PALETTE[idx % LAYER_PALETTE.length];

      const nm = document.createElement('span');
      nm.className = 'nm';
      // В самой карте имя слоя не меняется; индекс [i] — только подпись в UI.
      nm.textContent = name + ' [' + idx + ']';
      nm.title = L('Double-click to rename', 'Двойной клик — переименовать');

      const upBtn = document.createElement('button');
      upBtn.className = 'layer-mv';
      upBtn.textContent = '▲';
      upBtn.title = L('Move up', 'Вверх');
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.moveLayer(name, -1);
      });

      const dnBtn = document.createElement('button');
      dnBtn.className = 'layer-mv';
      dnBtn.textContent = '▼';
      dnBtn.title = L('Move down', 'Вниз');
      dnBtn.disabled = idx === map.layerOrder.length - 1;
      dnBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.moveLayer(name, 1);
      });

      const clrBtn = document.createElement('button');
      clrBtn.className = 'layer-mv layer-clr';
      clrBtn.textContent = 'C';
      clrBtn.title = L('Clear layer (erase all tiles)', 'Очистить слой (стереть все тайлы)');
      clrBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.clearLayer(name);
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'layer-mv layer-del';
      delBtn.textContent = '×';
      delBtn.title = L('Delete layer', 'Удалить слой');
      delBtn.disabled = map.layerOrder.length <= 1;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.removeLayer(name);
      });

      const solo = document.createElement('span');
      solo.className = 'solo' + (r.soloLayer === name ? ' on' : '');
      solo.textContent = 'S';
      solo.addEventListener('click', (e) => {
        e.stopPropagation();
        r.setSolo(r.soloLayer === name ? null : name);
        r.invalidate();
        Array.from(this.el.children).forEach(child => {
          if (child.classList && child.classList.contains('layer')) {
            const s = child.querySelector('.solo');
            if (s) s.classList.toggle('on', child.dataset.layerName === r.soloLayer);
          }
        });
        r.render();
      });

      row.append(cb, sw, nm, upBtn, dnBtn, clrBtn, delBtn, solo);
      this.el.appendChild(row);
    });
  }

  flash(name) {
    if (!name) return;
    const row = this.el.querySelector('.layer[data-layer-name="' + name + '"]');
    if (!row) return;
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
    const prev = this._flashTimers.get(name);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      row.classList.remove('flash');
      this._flashTimers.delete(name);
    }, 500);
    this._flashTimers.set(name, t);
  }

  startRename(row, oldName) {
    if (row.querySelector('.nm-editing')) return;
    const nm = row.querySelector('.nm');
    if (!nm) return;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'nm-editing';
    inp.value = oldName;
    inp.spellcheck = false;

    nm.replaceWith(inp);
    inp.focus();
    inp.select();

    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const newName = commit ? (inp.value || '').trim() : oldName;
      if (!commit || !newName || newName === oldName) { this.build(); return; }
      this.renameLayer(oldName, newName);
      this.build();
    };

    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    inp.addEventListener('dblclick', (e) => e.stopPropagation());
  }

  renameLayer(oldName, newName) {
    const map = this.ctx.getMap();
    const r = this.ctx.getRenderer();
    if (!map) return false;
    if (!map.layers[oldName]) return false;
    if (map.layers[newName] && newName !== oldName) {
      alert(L('A layer named "', 'Слой с именем «') + newName + L('" already exists', '» уже существует'));
      return false;
    }
    if (PROTECTED_LAYER_NAMES.has(oldName)) {
      if (!confirm(
        L('Layer "', 'Слой "') + oldName + L('" is a service RW layer. Renaming will break:\n', '" — служебный RW. Переименование сломает:\n') +
        '• ' + L('generator (Ground / Items0)\n', 'генератор (Ground / Items0)\n') +
        '• ' + L('layer order rules\n\n', 'правила порядка слоёв\n\n') +
        L('Rename anyway?', 'Переименовать всё равно?')
      )) return false;
    }
    const idx = map.layerOrder.indexOf(oldName);
    if (idx < 0) return false;

    map.layers[newName] = map.layers[oldName];
    delete map.layers[oldName];
    map.layerOrder[idx] = newName;

    if (map.layerOriginalXml[oldName]) {
      map.layerOriginalXml[newName] = map.layerOriginalXml[oldName];
      map.layerOriginalXml[newName].name = newName;
      delete map.layerOriginalXml[oldName];
    }

    if (r) {
      const vis = r.layerVisibility[oldName];
      delete r.layerVisibility[oldName];
      r.layerVisibility[newName] = vis !== false;
      if (r.soloLayer === oldName) r.soloLayer = newName;
    }
    if (this.ctx.getActiveLayer() === oldName) this.ctx.setActiveLayer(newName);
    if (r) { r.invalidate(); r.render(); }

    if (RW.App && RW.App.statusEl) RW.App.statusEl.textContent = L('Layer "', 'Слой "') + oldName + '" → "' + newName + '"';
    return true;
  }

  addLayer() {
    const map = this.ctx.getMap();
    if (!map) return;
    const name = prompt(L('Layer name:', 'Имя слоя:'), 'Items_new');
    if (!name) return;
    if (map.layers[name]) { alert(L('A layer with this name already exists', 'Слой с таким именем уже есть')); return; }
    const itemsIdx = map.layerOrder.indexOf('Items');
    const insertBefore = itemsIdx >= 0 ? 'Items' : null;
    map.addLayer(name, insertBefore);
    const r = this.ctx.getRenderer();
    r.layerVisibility[name] = true;
    r.invalidate();
    this.build();
    r.render();
  }

  moveLayer(name, delta) {
    const map = this.ctx.getMap();
    if (!map) return;
    const idx = map.layerOrder.indexOf(name);
    if (idx < 0) return;
    const newIdx = idx + delta;
    if (newIdx < 0 || newIdx >= map.layerOrder.length) return;
    const tmp = map.layerOrder[idx];
    map.layerOrder[idx] = map.layerOrder[newIdx];
    map.layerOrder[newIdx] = tmp;
    const r = this.ctx.getRenderer();
    r.invalidate();
    this.build();
    r.render();
  }

  clearLayer(name) {
    const map = this.ctx.getMap();
    if (!map) return;
    if (!map.layers[name]) return;
    if (!confirm(L('Clear layer "', 'Очистить слой "') + name + L('"? All tiles will be erased.', '"? Все тайлы будут стёрты.'))) return;
    map.clearLayer(name);
    if (RW.App && RW.App.invalidateMarkersCache) RW.App.invalidateMarkersCache();
    const r = this.ctx.getRenderer();
    r.invalidate();
    this.build();
    r.render();
  }

  removeLayer(name) {
    const map = this.ctx.getMap();
    if (!map) return;
    if (!confirm(L('Delete layer "', 'Удалить слой "') + name + L('"? Data will be lost.', '"? Данные будут потеряны.'))) return;

    const active = this.ctx.getActiveLayer();
    const r = this.ctx.getRenderer();

    map.removeLayer(name);
    if (RW.App && RW.App.invalidateMarkersCache) RW.App.invalidateMarkersCache();
    delete r.layerVisibility[name];
    if (r.soloLayer === name) r.soloLayer = null;

    if (active === name) {
      const next = map.layerOrder[0] || null;
      this.ctx.setActiveLayer(next);
    }

    r.invalidate();
    this.build();
    r.render();
  }
}

class BrushPanel {
  constructor(opts) {
    this.listEl = opts.listEl;
    this.totalEl = opts.totalEl;
    this.settingsEl = opts.settingsEl;
    this.classicListEl = opts.classicListEl;
    this.tnsListEl = opts.tnsListEl;
    this.classicPanelEl = opts.classicPanelEl;
    this.tnsPanelEl = opts.tnsPanelEl;
    this.ctx = opts.ctx;
  }

  build() {
    const tool = this.ctx.getActiveTool ? this.ctx.getActiveTool() : 'brush';
    this.applyMode(tool);
    // Size and shape affect every paint tool, not only the ordinary brush.
    // Rebuild them unconditionally so this strip stays visible at all times.
    this.buildSettings();
    if (tool === 'classic') this.buildClassicList();
    else if (tool === 'terrain') this.buildTNSList();
    else this.buildList();
  }

  applyMode(tool) {
    const isClassic = (tool === 'classic');
    const isTNS = (tool === 'terrain');
    const isDefault = !isClassic && !isTNS;

    // [Patch 0.7.0] Панель настроек всегда видима
    if (this.settingsEl) this.settingsEl.style.display = '';
    
    if (this.listEl) this.listEl.style.display = isDefault ? '' : 'none';
    if (this.totalEl) this.totalEl.style.display = isDefault ? '' : 'none';
    if (this.classicPanelEl) this.classicPanelEl.style.display = isClassic ? '' : 'none';
    if (this.tnsPanelEl) this.tnsPanelEl.style.display = isTNS ? '' : 'none';
  }

  buildSettings() {
    if (!this.settingsEl) return;
    const st = this.ctx.getBrushSettings();
    this.settingsEl.innerHTML = '';

    const sizeLbl = document.createElement('label');
    sizeLbl.textContent = L('Size', 'Размер');
    const sizeInp = document.createElement('input');
    sizeInp.type = 'number';
    sizeInp.min = '1'; sizeInp.max = '30';
    st.size = Math.max(1, Math.min(30, parseInt(st.size, 10) || 1));
    sizeInp.value = st.size;
    sizeInp.title = L('Mouse wheel over the size field changes the brush size', 'Колесо мыши над полем размера меняет размер кисти');
    sizeInp.addEventListener('input', () => {
      const v = parseInt(sizeInp.value, 10);
      st.size = isNaN(v) ? 1 : Math.max(1, Math.min(30, v));
      this.ctx.onBrushSettingsChanged();
    });
    sizeInp.addEventListener('change', () => {
      st.size = Math.max(1, Math.min(30, parseInt(st.size, 10) || 1));
      sizeInp.value = st.size;
    });
    // Колесо над подписью/полем «Размер»: +1 вверх, −1 вниз, без прокрутки панели.
    sizeLbl.addEventListener('wheel', (e) => {
      if (!e.deltaY) return;
      // Не даём колесу всплыть до #wrap, иначе вместе с размером кисти
      // меняется зум карты.
      e.preventDefault();
      e.stopPropagation();
      const cur = parseInt(sizeInp.value, 10);
      const next = Math.max(1, Math.min(30, (isNaN(cur) ? 1 : cur) + (e.deltaY < 0 ? 1 : -1)));
      if (next === cur) return;
      sizeInp.value = next;
      st.size = next;
      this.ctx.onBrushSettingsChanged();
    }, { passive: false });
    sizeLbl.appendChild(sizeInp);

    const shapeLbl = document.createElement('label');
    shapeLbl.textContent = L('Shape', 'Форма');
    const shapeSel = document.createElement('select');
    for (const opt of [['square', L('Square','Квадрат')], ['circle', L('Circle','Круг')], ['diamond', L('Diamond','Ромб')]]) {
      const o = document.createElement('option');
      o.value = opt[0]; o.textContent = opt[1];
      shapeSel.appendChild(o);
    }
    shapeSel.value = st.shape;
    shapeSel.addEventListener('change', () => {
      st.shape = shapeSel.value;
      this.ctx.onBrushSettingsChanged();
    });
    shapeLbl.appendChild(shapeSel);

    this.settingsEl.append(sizeLbl, shapeLbl);
  }

  buildList() {
    if (!this.listEl) return;
    this.listEl.innerHTML = '';

    const struct = this.ctx.getBrushStructure ? this.ctx.getBrushStructure() : null;
    if (struct) {
      const card = document.createElement('div');
      card.className = 'bi';
      card.style.cssText = 'display:flex;gap:6px;align-items:center;padding:5px;border:1px solid #2b4a55;border-radius:4px;background:#152026';

      const preview = document.createElement('canvas');
      const px = 56;
      preview.width = px; preview.height = px;
      preview.style.cssText = 'flex:0 0 ' + px + 'px;image-rendering:pixelated';
      const g = preview.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, px, px);
      const tw = px / struct.w, th = px / struct.h;
      const renderer = this.ctx.getRenderer();
      for (let y = 0; y < struct.h; y++) for (let x = 0; x < struct.w; x++) {
        const id = struct.tiles[y * struct.w + x];
        if (!id || !renderer) continue;
        const ts = renderer.findTileset(id);
        if (!ts || !ts.image) {
          g.fillStyle = '#1b2226';
          g.fillRect(x * tw, y * th, tw, th);
          g.strokeStyle = '#2f4650';
          g.strokeRect(x * tw + 0.5, y * th + 0.5, tw - 1, th - 1);
          continue;
        }
        const local = id - ts.firstgid;
        g.drawImage(ts.image,
          (local % ts.columns) * ts.tileW, Math.floor(local / ts.columns) * ts.tileH,
          ts.tileW, ts.tileH, x * tw, y * th, tw, th);
      }

      const info = document.createElement('div');
      info.style.cssText = 'flex:1;min-width:0;font-size:10px;line-height:1.3';
      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'color:#8ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      nameEl.textContent = struct.name || 'STRUCTURE';
      const dimEl = document.createElement('div');
      dimEl.style.cssText = 'color:#777';
      dimEl.textContent = struct.w + '×' + struct.h + ' · клик по карте';
      info.append(nameEl, dimEl);

      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.title = L('Return to normal brush', 'Вернуться к обычной кисти');
      del.addEventListener('click', () => {
        if (this.ctx.clearBrushStructure) this.ctx.clearBrushStructure();
        else this.buildList();
      });

      card.append(preview, info, del);
      this.listEl.appendChild(card);
      if (this.totalEl) this.totalEl.textContent = L('STRUCTURE', 'СТРУКТУРА');
      return;
    }

    const brush = this.ctx.getBrush();
    if (!brush.length) {
      const empty = document.createElement('div');
      empty.style.color = '#555';
      empty.style.fontSize = '10px';
      empty.style.padding = '4px';
      empty.textContent = L('Click a tile in the atlas. +EMPTY adds an empty tile.', 'Клик по тайлу в атласе. +ПУСТО — пустота.');
      this.listEl.appendChild(empty);
      if (this.totalEl) this.totalEl.textContent = 'Σ 0';
      return;
    }

    const renderer = this.ctx.getRenderer();

    brush.forEach((b, i) => {
      const row = document.createElement('div');
      row.className = 'bi';

      const cnv = document.createElement('canvas');
      cnv.width = 24; cnv.height = 24;
      const g = cnv.getContext('2d');
      g.imageSmoothingEnabled = false;
      if (b.tileID === 0) {
        const s = 6;
        for (let yy = 0; yy < 24; yy += s)
          for (let xx = 0; xx < 24; xx += s) {
            const dark = ((xx / s) + (yy / s)) % 2 === 0;
            g.fillStyle = dark ? '#2a2a2a' : '#3a3a3a';
            g.fillRect(xx, yy, s, s);
          }
      } else {
        const ts = renderer.findTileset(b.tileID);
        if (ts && ts.image) {
          const localID = b.tileID - ts.firstgid;
          const col = localID % ts.columns;
          const row2 = Math.floor(localID / ts.columns);
          g.drawImage(ts.image,
            col * ts.tileW, row2 * ts.tileH, ts.tileW, ts.tileH,
            0, 0, 24, 24);
        } else {
          const localId = ts ? (b.tileID - ts.firstgid) : b.tileID;
          drawTilePlaceholder(g, 24, 24, localId);
        }
      }

      const idEl = document.createElement('span');
      idEl.className = 'id';
      idEl.textContent = b.tileID === 0 ? 'EMPTY' : '#' + b.tileID;

      const wInput = document.createElement('input');
      wInput.type = 'number';
      wInput.min = '0';
      wInput.step = '0.1';
      wInput.value = b.weight;
      wInput.addEventListener('input', () => {
        const v = parseFloat(wInput.value);
        b.weight = isNaN(v) ? 0 : Math.max(0, v);
        this.updateTotal();
      });

      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.addEventListener('click', () => {
        brush.splice(i, 1);
        this.buildList();
        this.ctx.onBrushChanged();
      });

      row.append(cnv, idEl, wInput, del);
      this.listEl.appendChild(row);
    });
    this.updateTotal();
  }

  updateTotal() {
    if (!this.totalEl) return;
    const sum = this.ctx.getBrush().reduce((s, b) => s + b.weight, 0);
    this.totalEl.textContent = 'Σ ' + sum.toFixed(2);
  }

  buildClassicList() {
    if (!this.classicListEl) return;
    this.classicListEl.innerHTML = '';
    const map = this.ctx.getMap();
    const renderer = this.ctx.getRenderer();
    if (!map) {
      const empty = document.createElement('div');
      empty.className = 'empty-inline';
      empty.textContent = L('No map loaded', 'Карта не загружена');
      this.classicListEl.appendChild(empty);
      return;
    }

    const activeAnchor = this.ctx.getActiveClassicTerrain ? this.ctx.getActiveClassicTerrain() : null;
    let anyItem = false;
    let firstRow = null;
    let activeRow = null;

    map.tilesets.forEach(ts => {
      if (!ts.terrainTypes || !ts.terrainTypes.length) return;
      ts.terrainTypes.forEach((tt, ti) => {
        anyItem = true;
        const isActive = activeAnchor &&
          activeAnchor.tsFirstgid === ts.firstgid &&
          activeAnchor.terrName === tt.name;

        const row = document.createElement('div');
        row.className = 'classic-row' + (isActive ? ' active' : '');
        row.title = ts.name + ' · ' + tt.name + ' · local ' + tt.tile + ' · global ' + (tt.tile + ts.firstgid);

        const cnv = document.createElement('canvas');
        cnv.className = 'classic-preview';
        cnv.width = 32; cnv.height = 32;
        const g = cnv.getContext('2d');
        g.imageSmoothingEnabled = false;
        if (ts.image) {
          const localID = tt.tile;
          const c = localID % ts.columns;
          const r = Math.floor(localID / ts.columns);
          g.drawImage(ts.image,
            c * ts.tileW, r * ts.tileH, ts.tileW, ts.tileH,
            0, 0, 32, 32);
        } else {
          drawTilePlaceholder(g, 32, 32, tt.tile);
        }
        row.appendChild(cnv);

        const info = document.createElement('div');
        info.className = 'classic-info';
        const nmEl = document.createElement('div');
        nmEl.className = 'classic-name';
        nmEl.textContent = tt.name;
        const metaEl = document.createElement('div');
        metaEl.className = 'classic-meta';
        metaEl.textContent = 'local ' + tt.tile + ' · global ' + (tt.tile + ts.firstgid);
        info.append(nmEl, metaEl);
        row.appendChild(info);

        row.addEventListener('click', () => {
          this.ctx.setActiveClassicTerrain({
            tsFirstgid: ts.firstgid,
            terrName: tt.name
          });
          this.buildClassicList();
        });

        if (firstRow === null) firstRow = row;
        if (isActive) activeRow = row;
        this.classicListEl.appendChild(row);
      });
    });

    if (!anyItem) {
      const empty = document.createElement('div');
      empty.className = 'empty-inline';
      empty.textContent = L('No terrain types in tilesets. Open ATLASES → ▶ Terrain.', 'Нет типов террейна в тайлсетах. Зайди в АТЛАСЫ → ▶ Террейн.');
      this.classicListEl.appendChild(empty);
      return;
    }

    if (!activeRow && firstRow && this.ctx.setActiveClassicTerrain) {
      const map2 = this.ctx.getMap();
      if (map2) {
        outer:
        for (const ts of map2.tilesets) {
          if (!ts.terrainTypes || !ts.terrainTypes.length) continue;
          for (const tt of ts.terrainTypes) {
            this.ctx.setActiveClassicTerrain({
              tsFirstgid: ts.firstgid,
              terrName: tt.name
            });
            break outer;
          }
        }
        this.buildClassicList();
      }
    }
  }

  buildTNSList() {
    if (!this.tnsListEl) return;
    this.tnsListEl.innerHTML = '';

    const model = this.ctx.getTypesModel ? this.ctx.getTypesModel() : null;
    const renderer = this.ctx.getRenderer();
    const activeTypeId = this.ctx.getActiveType ? this.ctx.getActiveType() : null;

    if (!model || !model.types.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-inline';
      empty.textContent = L('No types. Open TYPES below and add one.', 'Нет типов. Выбери ТИПЫ в нижней панели и добавь.');
      this.tnsListEl.appendChild(empty);
      return;
    }

    const sorted = [...model.types].sort((a, b) => b.priority - a.priority);
    for (const t of sorted) {
      const row = document.createElement('div');
      row.className = 'tns-row' + (t.id === activeTypeId ? ' active' : '');
      if (t._missingTiles) row.classList.add('missing-tiles'); // [Patch 0.7.0]

      const cnv = document.createElement('canvas');
      cnv.className = 'tns-preview';
      cnv.width = 32; cnv.height = 32;
      const g = cnv.getContext('2d');
      g.imageSmoothingEnabled = false;

      const firstSolid = (t.solids && t.solids.length) ? t.solids[0].tileID : 0;
      if (firstSolid && renderer) {
        const ts = renderer.findTileset(firstSolid);
        if (ts && ts.image) {
          const localID = firstSolid - ts.firstgid;
          const c = localID % ts.columns;
          const r = Math.floor(localID / ts.columns);
          g.drawImage(ts.image,
            c * ts.tileW, r * ts.tileH, ts.tileW, ts.tileH,
            0, 0, 32, 32);
        } else {
          drawTilePlaceholder(g, 32, 32, ts ? (firstSolid - ts.firstgid) : firstSolid);
        }
      } else {
        drawTilePlaceholder(g, 32, 32, '');
      }
      row.appendChild(cnv);

      const info = document.createElement('div');
      info.className = 'tns-info';
      const nmEl = document.createElement('div');
      nmEl.className = 'tns-name';
      nmEl.textContent = t.name || '(no name)';
      if (t.color) nmEl.style.color = t.color;
      const metaEl = document.createElement('div');
      metaEl.className = 'tns-meta';
      metaEl.textContent = 'P' + t.priority + ' · ' + (t.solids ? t.solids.length : 0) + ' ' + L('solid', 'солид');
      info.append(nmEl, metaEl);
      row.appendChild(info);

      row.addEventListener('click', () => {
        if (this.ctx.setActiveType) this.ctx.setActiveType(t.id);
        this.buildTNSList();
        if (this.ctx.onBrushChanged) this.ctx.onBrushChanged();
      });

      this.tnsListEl.appendChild(row);
    }
  }
}

class TilesetTabs {
  constructor(tabsListEl, bodyEl, bottomEl, ctx) {
    this.tabsListEl = tabsListEl;
    this.bodyEl = bodyEl;
    this.bottomEl = bottomEl;
    this.ctx = ctx;
    this.activeIdx = 0;
    this.zoom = 1;
    this.editMode = false;
    this.terrainEditMode = false;
    this.showIds = true;
    this.showGrid = false;
    this.showGrid10 = false;
    this.canvasRef = null;
    this.redrawFn = null;
    this.infoEl = null;
    this.activeTerrainIdx = 0;
    this._restoreViewState = null;
    this.selectedTileIds = new Set();
    // [Patch 0.7.3] drag-select нескольких тайлов → structure brush
    this.dragSel = null;
    this.dragIdx = -1;
    this._dragStart = null;
    this._suppressClick = false;
    // Обзор всех тайлсетов одним квадратом (ленивый рендер + culling).
    this._entries = [];
    this._stage = null;
    this._wrapEl = null;
    this._navSelect = null;
    this._blockEl = null;
    this._zoomLabel = null;
    this._layoutW = 0;
    this._layoutH = 0;
    this._hoverIdx = -1;
    this._visRaf = 0;
    this._resizeObs = null;
    this._dragEntryIdx = -1;
    this._spacerEl = null;
    this._headNameEl = null;
    this._headTagsEl = null;
    try {
      const saved = JSON.parse(localStorage.getItem('webtiled.tilesetView') || '{}');
      this.zoom = clampTilesetZoom(Number(saved.zoom) || 1);
      this.editMode = !!saved.editMode;
      this.showIds = saved.showIds !== false;
      this.showGrid = !!saved.showGrid;
      this.showGrid10 = !!saved.showGrid10;
    } catch (_) {}
  }

  persistViewSettings() {
    try { localStorage.setItem('webtiled.tilesetView', JSON.stringify({
      zoom: this.zoom, editMode: this.editMode, showIds: this.showIds,
      showGrid: this.showGrid, showGrid10: this.showGrid10
    })); } catch (_) {}
  }

  get quadrantMode() { return this.editMode && this.terrainEditMode; }

  build() {
    const map = this.ctx.getMap();
    this.tabsListEl.innerHTML = '';
    this.bodyEl.innerHTML = '';
    this.selectedTileIds.clear();
    this._entries = [];
    this._stage = null;
    this._wrapEl = null;
    this._navSelect = null;
    this._blockEl = null;
    this._zoomLabel = null;
    this._hoverIdx = -1;
    this._dragEntryIdx = -1;
    this._spacerEl = null;
    this._headNameEl = null;
    this._headTagsEl = null;
    this.dragSel = null;
    this._dragStart = null;
    if (this._resizeObs) { try { this._resizeObs.disconnect(); } catch (_) {} this._resizeObs = null; }

    if (!map || !map.tilesets.length) {
      this.bodyEl.innerHTML = '<div class="empty-msg">' + L('No tilesets', 'Нет тайлсетов') + '</div>';
      if (map) this.appendTilesetButtons();
      return;
    }

    if (this.activeIdx < 0 || this.activeIdx >= map.tilesets.length) this.activeIdx = 0;
    this.zoom = clampTilesetZoom(this.zoom);

    // 1. Блок навигации (Стрелки + Список). В списке показывается имя
    // тайлсета под курсором (hover), а без наведения — активный тайлсет.
    const navWrap = document.createElement('div');
    navWrap.style.display = 'flex';
    navWrap.style.alignItems = 'center';
    navWrap.style.gap = '4px';
    navWrap.style.padding = '4px 8px';

    const prevBtn = document.createElement('button');
    prevBtn.innerHTML = '◀';
    prevBtn.style.background = 'none';
    prevBtn.style.border = 'none';
    prevBtn.style.color = '#fd4';
    prevBtn.style.cursor = 'pointer';
    prevBtn.style.fontSize = '16px';
    prevBtn.onclick = (e) => {
      e.preventDefault();
      this.activeIdx = (this.activeIdx - 1 + map.tilesets.length) % map.tilesets.length;
      this.activeTerrainIdx = 0;
      this.selectedTileIds.clear();
      this.buildWithRestore(this.build);
    };
    navWrap.appendChild(prevBtn);

    const sel = document.createElement('select');
    sel.style.background = '#101010';
    sel.style.color = '#fd4';
    sel.style.border = '1px solid #333';
    sel.style.fontFamily = 'inherit';
    sel.style.fontSize = '11px';
    sel.style.padding = '4px 8px';
    sel.style.cursor = 'pointer';
    sel.style.borderRadius = '3px';

    map.tilesets.forEach((ts, i) => {
      const opt = document.createElement('option');
      opt.value = i;
      const noImage = !ts.image;
      opt.textContent = (noImage ? '⚠ ' : '') + ts.name + (ts.atlasId ? ' ✦' : '');
      if (noImage) {
        opt.style.color = '#f66';
        opt.title = L('No PNG image loaded', 'PNG-изображение не загружено');
      }
      sel.appendChild(opt);
    });
    sel.value = this.activeIdx;
    sel.onchange = (e) => {
      this.activeIdx = parseInt(e.target.value, 10);
      this.activeTerrainIdx = 0;
      this.selectedTileIds.clear();
      this.buildWithRestore(this.build);
    };
    navWrap.appendChild(sel);
    this._navSelect = sel;

    // Активный сгенерированный атлас можно сразу открыть в редакторе.
    const activeTs = map.tilesets[this.activeIdx];
    if (activeTs && activeTs.atlasId) {
      const editAtlasBtn = document.createElement('button');
      editAtlasBtn.textContent = '✦';
      editAtlasBtn.title = L('Edit this atlas in Atlas Builder', 'Редактировать этот атлас в редакторе');
      editAtlasBtn.style.background = '#24202f';
      editAtlasBtn.style.border = '1px solid #66508a';
      editAtlasBtn.style.color = '#d9c8ff';
      editAtlasBtn.style.cursor = 'pointer';
      editAtlasBtn.style.fontSize = '12px';
      editAtlasBtn.style.padding = '3px 6px';
      editAtlasBtn.style.borderRadius = '3px';
      editAtlasBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.ctx.onAtlasEditor) this.ctx.onAtlasEditor(activeTs.atlasId);
      };
      navWrap.appendChild(editAtlasBtn);
    }

    const nextBtn = document.createElement('button');
    nextBtn.innerHTML = '▶';
    nextBtn.style.background = 'none';
    nextBtn.style.border = 'none';
    nextBtn.style.color = '#fd4';
    nextBtn.style.cursor = 'pointer';
    nextBtn.style.fontSize = '16px';
    nextBtn.onclick = (e) => {
      e.preventDefault();
      this.activeIdx = (this.activeIdx + 1) % map.tilesets.length;
      this.activeTerrainIdx = 0;
      this.selectedTileIds.clear();
      this.buildWithRestore(this.build);
    };
    navWrap.appendChild(nextBtn);

    this.tabsListEl.appendChild(navWrap);
    this.appendTilesetButtons();

    // 3. Рендер обзора всех тайлсетов (а не только активного).
    const block = this.buildOverviewBlock(map);
    this._blockEl = block;
    this.bodyEl.appendChild(block);
    this._syncNavSelect();
    this._updateVisibility(true);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (this._blockEl === block) this._updateVisibility(false);
      });
    }
  }

  appendTilesetButtons() {
    // 2. Кнопка добавления тайлсета
    const addBtn = document.createElement('button');
    addBtn.className = 'ts-tab-add';
    addBtn.textContent = '+ ' + L('Tileset', 'Тайлсет');
    addBtn.title = L('Add tileset from PNG or TMX', 'Добавить тайлсет из PNG или TMX');
    addBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.ctx.onAddTileset) this.ctx.onAddTileset();
    });
    this.tabsListEl.appendChild(addBtn);

    // 2b. Встроенный редактируемый атлас
    const atlasBtn = document.createElement('button');
    atlasBtn.className = 'ts-tab-add';
    atlasBtn.textContent = '✦ ' + L('Atlas', 'Атлас');
    atlasBtn.title = L('Create or edit a composed atlas', 'Создать или редактировать собранный атлас');
    atlasBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.ctx.onAtlasEditor) this.ctx.onAtlasEditor();
    });
    this.tabsListEl.appendChild(atlasBtn);
  }

  saveViewState() {
    const wrap = this._wrapEl || (this.canvasRef ? this.canvasRef.parentElement : null);
    return {
      zoom: this.zoom,
      scrollLeft: wrap ? wrap.scrollLeft : 0,
      scrollTop: wrap ? wrap.scrollTop : 0
    };
  }

  buildWithRestore(fn) {
    this._restoreViewState = this.saveViewState();
    fn.call(this);
  }

  handleTilesetDelete(idx) {
    try {
      const map = this.ctx.getMap();
      const r = (typeof this.ctx.getRenderer === 'function')
        ? this.ctx.getRenderer() : null;
      if (!map) { alert(L('Map is not open', 'Карта не открыта')); return; }
      const ts = map.tilesets[idx];
      if (!ts) { alert(L('Tileset not found (idx=', 'Tileset не найден (idx=') + idx + ')'); return; }

      const maxId = ts.firstgid + ts.tilecount;
      let usage = 0;
      for (const lname of map.layerOrder) {
        const data = map.layers[lname];
        if (!data) continue;
        for (let i = 0; i < data.length; i++) {
          const id = data[i];
          if (id >= ts.firstgid && id < maxId) usage++;
        }
      }

      const msg = usage > 0
        ? L('Delete tileset "', 'Удалить tileset "') + ts.name + L('"?\n\nUsed in the map: ', '"?\n\nИспользуется в карте: ') +
          usage + L(' tiles.\nAll of them will be erased (one undo transaction).', ' тайлов.\nВсе они будут стёрты (одна undo-транзакция).')
        : L('Delete tileset "', 'Удалить tileset "') + ts.name + L('"?\n\nIt is not used.', '"?\n\nОн не используется.');
      if (!confirm(msg)) return;

      if (usage > 0) {
        if (typeof map.clearTilesetTiles === 'function') {
          map.clearTilesetTiles(ts.firstgid, ts.tilecount);
        } else {
          const layers = [];
          for (const lname of map.layerOrder) {
            const data = map.layers[lname];
            if (!data) continue;
            const changes = [];
            for (let i = 0; i < data.length; i++) {
              const id = data[i];
              if (id >= ts.firstgid && id < maxId) {
                changes.push({ idx: i, before: id, after: 0 });
                data[i] = 0;
              }
            }
            if (changes.length) layers.push({ layer: lname, changes });
          }
          if (layers.length && map.undoStack) {
            map.undoStack.push({ type: 'multi', layers });
            if (map.undoStack.length > 50) map.undoStack.shift();
            if (map.redoStack) map.redoStack.length = 0;
          }
        }
      }

      // [Patch 0.7.0] Чистка типов при удалении атласа
      const { firstgid, tilecount } = ts;
      const minId = firstgid;
      const maxIdEdge = firstgid + tilecount - 1;
      const toRemove = [];

      for (const t of RW.App.typesModel.types) {
        const beforeSolids = t.solids.length;
        t.solids = t.solids.filter(s => Number(s.tileID) < minId || Number(s.tileID) > maxIdEdge);
        
        for (const role in t.edges) {
          const eid = Number(t.edges[role]);
          if (eid >= minId && eid <= maxIdEdge) t.edges[role] = 0;
        }

        // TNSv2: чистим варианты краёв и дополнительные клетки (19/20/23/24).
        if (t.edgeVariants) {
          for (const role in t.edgeVariants) {
            const arr = t.edgeVariants[role];
            if (Array.isArray(arr)) {
              t.edgeVariants[role] = arr.filter(v => {
                const id = Number(v && v.tileID) || 0;
                return !(id >= minId && id <= maxIdEdge);
              });
            }
          }
        }
        for (const key of ['cell19', 'cell20', 'cell23', 'cell24']) {
          const id = Number(t[key] && t[key].tileID) || 0;
          if (id >= minId && id <= maxIdEdge) t[key].tileID = 0;
        }

        if (t.solids.length === 0) {
          toRemove.push(t.id);
        } else if (t.solids.length !== beforeSolids) {
          t._missingTiles = true;
        }
      }

      for (const id of toRemove) {
        RW.App.typesModel.remove(id);
      }
      
      // Если активный тип удален, переключаем на первый доступный
      if (toRemove.includes(RW.App.activeTypeId)) {
        const next = RW.App.typesModel.types.length ? RW.App.typesModel.types[0].id : null;
        RW.App.setActiveType(next);
      } else if (RW.App.typesPanel) {
        RW.App.typesPanel.build();
      }

      if (typeof map.removeTileset === 'function') {
        map.removeTileset(idx);
      } else {
        map.tilesets.splice(idx, 1);
      }

      if (typeof RW.App.removeAtlasProjectForTileset === 'function') {
        RW.App.removeAtlasProjectForTileset(ts);
      }

      if (this.activeIdx >= map.tilesets.length) {
        this.activeIdx = Math.max(0, map.tilesets.length - 1);
      }
      this.activeTerrainIdx = 0;
      this.selectedTileIds.clear();

      if (r) { r.invalidate(); r.render(); }
      this.build();

      if (RW.App && RW.App.statusEl) RW.App.statusEl.textContent = L('Tileset deleted "', 'Удалён tileset "') + ts.name + '"' +
        (usage ? ' (+' + usage + L(' tiles erased)', ' тайлов стёрто)') : '');
    } catch (err) {
      console.error('Tileset delete failed:', err);
      alert(L('Error deleting tileset: ', 'Ошибка удаления tileset: ') + err.message);
    }
  }

  _syncNavSelect() {
    if (!this._navSelect) return;
    const idx = this._hoverIdx >= 0 ? this._hoverIdx : this.activeIdx;
    if (idx >= 0 && idx < this._navSelect.options.length) this._navSelect.value = String(idx);
  }

  _updateHead(ts) {
    if (!ts) return;
    if (this._headNameEl) this._headNameEl.textContent = ts.name;
    if (this._headTagsEl) {
      this._headTagsEl.innerHTML =
        '<span class="tag">firstgid=' + ts.firstgid + '</span>' +
        '<span class="tag">tiles=' + ts.tilecount + '</span>' +
        '<span class="tag">columns=' + ts.columns + '</span>' +
        '<span class="tag">' + ts.tileW + '×' + ts.tileH + '</span>';
    }
  }

  _setActiveVisual() {
    const map = this.ctx.getMap();
    if (this._entries) {
      for (const e of this._entries) {
        if (e.canvas) e.canvas.classList.toggle('active', e.idx === this.activeIdx);
      }
    }
    this._syncNavSelect();
    if (map && map.tilesets[this.activeIdx]) this._updateHead(map.tilesets[this.activeIdx]);
  }

  _layoutTilesets(map) {
    const entries = map.tilesets.map((ts, idx) => {
      const hasImage = !!(ts.image && ts.image.naturalWidth);
      const cols = Math.max(1, Number(ts.columns) || 1);
      const rows = Math.max(1, Math.ceil((Number(ts.tilecount) || 0) / cols));
      const tw = Math.max(1, Number(ts.tileW) || map.tw || 16);
      const th = Math.max(1, Number(ts.tileH) || map.th || 16);
      const w = hasImage ? (ts.image.naturalWidth || cols * tw) : Math.max(1, cols * tw);
      const h = hasImage ? (ts.image.naturalHeight || rows * th) : Math.max(1, rows * th);
      return { idx, ts, hasImage, cols, rows, w, h, x: 0, y: 0, canvas: null, visible: false, rendered: false };
    });
    if (!entries.length) return { entries, W: 0, H: 0, gapX: 0, gapY: 0 };

    // Компактный отступ между тайлсетами = один тайл (не весь тайлсет).
    const gapX = Math.max(...entries.map(e => Math.max(1, Number(e.ts.tileW) || map.tw || 16)));
    const gapY = Math.max(...entries.map(e => Math.max(1, Number(e.ts.tileH) || map.th || 16)));
    const n = entries.length;
    let best = null;

    // Перебираем число колонок и выбираем сетку, вписанную в квадрат
    // минимальной стороны (при равенстве — минимальной площади).
    for (let cols = 1; cols <= n; cols++) {
      const positions = [];
      let y = 0, maxRowW = 0;
      for (let start = 0; start < n; start += cols) {
        const row = entries.slice(start, start + cols);
        const rowH = Math.max(...row.map(e => e.h));
        let x = 0;
        for (const e of row) {
          positions.push({ e, x, y });
          x += e.w + gapX;
        }
        maxRowW = Math.max(maxRowW, x - gapX);
        y += rowH + (start + cols < n ? gapY : 0);
      }
      const totalH = y;
      const side = Math.max(maxRowW, totalH);
      const area = maxRowW * totalH;
      if (!best || side < best.side - 1e-6 ||
          (Math.abs(side - best.side) <= 1e-6 && area < best.area)) {
        best = { side, area, maxRowW, positions };
      }
    }

    const offX = (best.side - best.maxRowW) / 2;
    for (const p of best.positions) {
      p.e.x = p.x + offX;
      p.e.y = p.y;
    }
    return { entries, W: best.side, H: best.side, gapX, gapY };
  }

  _applyOverviewGeometry() {
    const z = this.zoom;
    if (this._spacerEl) {
      this._spacerEl.style.width = Math.round(this._layoutW * z) + 'px';
      this._spacerEl.style.height = Math.round(this._layoutH * z) + 'px';
    }
    if (!this._entries) return;
    for (const e of this._entries) {
      const cnv = e.canvas;
      if (!cnv) continue;
      cnv.style.left = (e.x * z) + 'px';
      cnv.style.top = (e.y * z) + 'px';
      cnv.style.width = (e.w * z) + 'px';
      cnv.style.height = (e.h * z) + 'px';
    }
  }

  _updateVisibility(force) {
    if (!this._wrapEl || !this._entries) return;
    const wrap = this._wrapEl;
    const sl = wrap.scrollLeft, st = wrap.scrollTop;
    const cw = wrap.clientWidth, ch = wrap.clientHeight;
    const z = this.zoom;
    for (const e of this._entries) {
      if (!e.canvas) continue;
      const ex = e.x * z, ey = e.y * z, ew = e.w * z, eh = e.h * z;
      const vis = cw > 0 && ch > 0 &&
        (ex + ew > sl) && (ex < sl + cw) &&
        (ey + eh > st) && (ey < st + ch);
      if (vis) {
        if (!e.visible) {
          e.visible = true;
          e.canvas.style.display = 'block';
        }
        if (force || !e.rendered) this._renderEntry(e);
      } else if (e.visible || e.rendered || e.canvas.width !== 0) {
        // Вне viewport: не рисуем и освобождаем буфер canvas.
        e.visible = false;
        e.rendered = false;
        e.canvas.style.display = 'none';
        if (e.canvas.width !== 0) e.canvas.width = 0;
        if (e.canvas.height !== 0) e.canvas.height = 0;
      }
    }
  }

  _redrawVisible() {
    if (!this._entries) return;
    for (const e of this._entries) {
      if (e.visible) this._renderEntry(e);
    }
  }

  _entryPointer(entry, e, clamp) {
    const cnv = entry.canvas;
    if (!cnv) return null;
    const ts = entry.ts;
    const r = cnv.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const px = (e.clientX - r.left) * (entry.w / r.width);
    const py = (e.clientY - r.top) * (entry.h / r.height);
    let col = Math.floor(px / Math.max(1, ts.tileW));
    let row = Math.floor(py / Math.max(1, ts.tileH));
    if (clamp) {
      col = Math.max(0, Math.min(entry.cols - 1, col));
      row = Math.max(0, Math.min(entry.rows - 1, row));
    } else if (col < 0 || col >= entry.cols || row < 0 || row >= entry.rows) {
      return null;
    }
    const local = row * entry.cols + col;
    if (local < 0 || local >= ts.tilecount) return null;
    return { col, row, local, px, py };
  }

  _renderEntry(entry) {
    const self = this;
    const cnv = entry.canvas;
    if (!cnv || !entry.visible) return;
    const ts = entry.ts;
    const W = entry.w, H = entry.h;
    if (cnv.width !== W) cnv.width = W;
    if (cnv.height !== H) cnv.height = H;
    const g = cnv.getContext('2d');
    if (!g) return;
    g.imageSmoothingEnabled = false;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);

    const hasImage = entry.hasImage;
    const cols = entry.cols, rows = entry.rows;
    const tileW = Math.max(1, Number(ts.tileW) || 16);
    const tileH = Math.max(1, Number(ts.tileH) || 16);

    // Missing image → neutral checkerboard so all tiles remain visible.
    if (!hasImage) {
      for (let i = 0; i < ts.tilecount; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        g.fillStyle = ((col + row) % 2 === 0) ? '#161d21' : '#1d262b';
        g.fillRect(col * tileW, row * tileH, tileW, tileH);
      }
    }

    // Guides are behind the pixels, never drawn across tiles.
    if (self.showGrid10) {
      g.save();
      g.strokeStyle = 'rgba(80,220,255,0.55)';
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      g.beginPath();
      const step10 = 10;
      for (let x = step10; x < W; x += step10) {
        if (tileW > 0 && x % tileW === 0) continue;
        g.moveTo(x + 0.5, 0);
        g.lineTo(x + 0.5, H);
      }
      for (let y = step10; y < H; y += step10) {
        if (tileH > 0 && y % tileH === 0) continue;
        g.moveTo(0, y + 0.5);
        g.lineTo(W, y + 0.5);
      }
      g.stroke();
      g.restore();
    }

    if (self.showGrid) {
      g.strokeStyle = 'rgba(255,220,80,0.55)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x <= cols; x++) {
        g.moveTo(x * tileW + 0.5, 0);
        g.lineTo(x * tileW + 0.5, H);
      }
      for (let y = 0; y <= rows; y++) {
        g.moveTo(0, y * tileH + 0.5);
        g.lineTo(W, y * tileH + 0.5);
      }
      g.stroke();
    }

    if (hasImage) g.drawImage(ts.image, 0, 0);

    function isSelected(localID) {
      const globalID = ts.firstgid + localID;
      const brush = self.ctx.getBrush ? self.ctx.getBrush() : [];
      return brush.some(b => b.tileID === globalID);
    }
    function isPickTarget(localID) {
      const pm = self.ctx.getPickMode ? self.ctx.getPickMode() : null;
      if (!pm) return false;
      const globalID = ts.firstgid + localID;
      if (pm.kind === 'edge') {
        const t = self.ctx.getModel().get(pm.typeId);
        return t && t.edges[pm.role] === globalID;
      }
      if (pm.kind === 'solid') {
        const t = self.ctx.getModel().get(pm.typeId);
        return t && t.solids.some(s => s.tileID === globalID);
      }
      if (pm.kind === 'edgeVariant') {
        const t = self.ctx.getModel().get(pm.typeId);
        const arr = t && t.edgeVariants && t.edgeVariants[pm.role];
        return Array.isArray(arr) && arr.some(v => Number(v && v.tileID) === globalID);
      }
      if (pm.kind === 'cell') {
        const t = self.ctx.getModel().get(pm.typeId);
        return !!(t && t[pm.cell] && Number(t[pm.cell].tileID) === globalID);
      }
      return false;
    }

    if (self.showIds && !self.quadrantMode) {
      g.font = 'bold 8px monospace';
      g.textAlign = 'left';
      g.textBaseline = 'top';
      for (let i = 0; i < ts.tilecount; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const label = String(i);
        g.fillStyle = 'rgba(0,0,0,0.55)';
        g.fillRect(col * tileW + 1, row * tileH + 1, label.length * 6 + 3, 10);
        const isPick = isPickTarget(i);
        g.fillStyle = (isPick || isSelected(i)) ? '#fff' : '#fd4';
        g.fillText(label, col * tileW + 2, row * tileH + 2);
      }
    }

    if (self.quadrantMode && entry.idx === self.activeIdx) {
      const activeTerr = self.activeTerrainIdx;
      const hw = tileW / 2;
      const hh = tileH / 2;
      for (let i = 0; i < ts.tilecount; i++) {
        const t = ts.tiles[i];
        if (!t || !t.terrain) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x0 = col * tileW;
        const y0 = row * tileH;
        const qx = [0, 1, 0, 1];
        const qy = [0, 0, 1, 1];
        for (let q = 0; q < 4; q++) {
          const v = t.terrain[q];
          if (v == null || v < 0) continue;
          const isActive = (v === activeTerr);
          g.fillStyle = terrainColorCss(v, isActive ? 0.55 : 0.30);
          g.fillRect(x0 + qx[q] * hw, y0 + qy[q] * hh, hw, hh);
        }
      }
    }

    for (let i = 0; i < ts.tilecount; i++) {
      if (!isSelected(i)) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      g.strokeStyle = '#f44';
      g.lineWidth = 2;
      g.strokeRect(col * tileW + 1, row * tileH + 1, tileW - 2, tileH - 2);
    }

    if (self.editMode && entry.idx === self.activeIdx) {
      self.selectedTileIds.forEach(i => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        g.strokeStyle = '#0ff';
        g.lineWidth = 2;
        g.strokeRect(col * tileW + 1, row * tileH + 1, tileW - 2, tileH - 2);
      });
    }

    if (self.dragSel && self._dragEntryIdx === entry.idx) {
      const d = self.dragSel;
      const c0 = Math.min(d.c0, d.c1), c1 = Math.max(d.c0, d.c1);
      const r0 = Math.min(d.r0, d.r1), r1 = Math.max(d.r0, d.r1);
      g.save();
      g.strokeStyle = '#0ff';
      g.lineWidth = 2;
      g.setLineDash([5, 3]);
      g.strokeRect(c0 * tileW + 1, r0 * tileH + 1,
        (c1 - c0 + 1) * tileW - 2, (r1 - r0 + 1) * tileH - 2);
      g.setLineDash([]);
      g.restore();
    }

    for (let i = 0; i < ts.tilecount; i++) {
      if (!isPickTarget(i)) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      g.strokeStyle = '#e8f';
      g.lineWidth = 2;
      g.strokeRect(col * tileW + 1, row * tileH + 1, tileW - 2, tileH - 2);
    }

    entry.rendered = true;
  }

  _createEntryVisual(entry, block, info) {
    const self = this;
    const ts = entry.ts;
    const cnv = document.createElement('canvas');
    entry.canvas = cnv;
    cnv.className = 'ts-canvas ts-entry-canvas' + (entry.idx === this.activeIdx ? ' active' : '');
    cnv.dataset.tilesetIdx = String(entry.idx);
    cnv.title = entry.hasImage
      ? ts.name
      : ts.name + ' — ' + L('image not loaded, placeholder tiles only', 'изображение не загружено, показана только сетка тайлов');
    this._spacerEl.appendChild(cnv);

    // Hover по тайлсету показывает его имя в верхнем селекторе.
    cnv.addEventListener('pointerenter', () => {
      self._hoverIdx = entry.idx;
      self._syncNavSelect();
    });
    cnv.addEventListener('pointerleave', () => {
      if (self._hoverIdx === entry.idx) {
        self._hoverIdx = -1;
        self._syncNavSelect();
      }
    });

    // ── drag-select блока тайлов → structure brush ──
    cnv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || self.editMode || self.quadrantMode || e.shiftKey) return;
      const pm = self.ctx.getPickMode ? self.ctx.getPickMode() : null;
      if (pm) return;
      const hit = self._entryPointer(entry, e, false);
      if (!hit) return;
      self._dragStart = { idx: entry.idx, col: hit.col, row: hit.row };
      self._dragEntryIdx = entry.idx;
      self.dragSel = { c0: hit.col, r0: hit.row, c1: hit.col, r1: hit.row };
      try { cnv.setPointerCapture(e.pointerId); } catch (_) {}
    });

    cnv.addEventListener('pointermove', (e) => {
      if (!self._dragStart || self._dragStart.idx !== entry.idx) return;
      const hit = self._entryPointer(entry, e, true);
      if (!hit || !self.dragSel) return;
      self.dragSel.c1 = hit.col;
      self.dragSel.r1 = hit.row;
      self._renderEntry(entry);
      const c0 = Math.min(self.dragSel.c0, hit.col), c1 = Math.max(self.dragSel.c0, hit.col);
      const r0 = Math.min(self.dragSel.r0, hit.row), r1 = Math.max(self.dragSel.r0, hit.row);
      info.innerHTML = 'Structure: <b>' + (c1 - c0 + 1) + '×' + (r1 - r0 + 1) + '</b> · ' +
        L('release mouse → to BRUSH', 'отпусти мышь → в BRUSH');
    });

    cnv.addEventListener('pointerup', () => {
      if (!self._dragStart || self._dragStart.idx !== entry.idx) return;
      const d = self.dragSel;
      if (!d) { self._dragStart = null; self._dragEntryIdx = -1; return; }
      const c0 = Math.min(d.c0, d.c1), c1 = Math.max(d.c0, d.c1);
      const r0 = Math.min(d.r0, d.r1), r1 = Math.max(d.r0, d.r1);
      const w = c1 - c0 + 1, h = r1 - r0 + 1;
      self._dragStart = null;
      self._dragEntryIdx = -1;
      self.dragSel = null;
      self._renderEntry(entry);
      if (w > 1 || h > 1) {
        // Протяжка → структура. Клик по одному тайлу оставляем обычному
        // обработчику click (добавление тайла в кисть).
        self._suppressClick = true;
        setTimeout(() => { self._suppressClick = false; }, 0);
        if (self.ctx.useTilesetStructure) self.ctx.useTilesetStructure(ts, c0, r0, w, h);
      } else {
        self._suppressClick = false;
      }
    });

    cnv.addEventListener('pointercancel', () => {
      if (!self._dragStart || self._dragStart.idx !== entry.idx) return;
      self._dragStart = null;
      self._dragEntryIdx = -1;
      self.dragSel = null;
      self._renderEntry(entry);
    });

    cnv.addEventListener('mousemove', (e) => {
      if (self.quadrantMode) return;
      const hit = self._entryPointer(entry, e, false);
      if (!hit) { info.textContent = '—'; return; }
      info.innerHTML = tileInfoString(ts, hit.local);
    });

    cnv.addEventListener('mouseleave', () => {
      if (self.quadrantMode || self.dragSel) return;
      self._resetInfo();
    });

    cnv.addEventListener('click', (e) => {
      if (e.button === 1) return;
      if (self._suppressClick) { self._suppressClick = false; return; }
      const hit = self._entryPointer(entry, e, false);
      if (!hit) return;
      const localID = hit.local;
      const globalID = ts.firstgid + localID;

      const activated = entry.idx !== self.activeIdx;
      if (activated) {
        if (self.terrainEditMode) {
          // В режиме редактирования terrain правая панель привязана к
          // активному тайлсету — переключаем и пересобираем панель.
          self.activeIdx = entry.idx;
          self.activeTerrainIdx = 0;
          self.selectedTileIds.clear();
          self.buildWithRestore(self.build);
          return;
        }
        self.activeIdx = entry.idx;
        self.activeTerrainIdx = 0;
        self.selectedTileIds.clear();
        self._setActiveVisual();
      }

      const pm = self.ctx.getPickMode ? self.ctx.getPickMode() : null;
      if (pm) { self.ctx.applyPick(globalID); return; }

      if (self.quadrantMode) {
        if (!ts.terrainTypes.length) {
          alert(L('No terraintypes. Add at least one in the right panel.', 'Нет terraintypes. Добавь хотя бы один в правой панели.'));
          return;
        }
        const hw = Math.max(1, ts.tileW) / 2;
        const hh = Math.max(1, ts.tileH) / 2;
        const qx = (hit.px % ts.tileW) < hw ? 0 : 1;
        const qy = (hit.py % ts.tileH) < hh ? 0 : 1;
        const q = (qy === 0) ? (qx === 0 ? 0 : 1) : (qx === 0 ? 2 : 3);
        self.applyQuadrantClick(ts, localID, q);
        return;
      }

      if (self.editMode) {
        if (e.shiftKey) {
          if (self.selectedTileIds.has(localID)) self.selectedTileIds.delete(localID);
          else self.selectedTileIds.add(localID);
        } else {
          self.selectedTileIds.clear();
          self.selectedTileIds.add(localID);
        }
        self._redrawVisible();
        self.buildEditor(ts, block, info);
      } else {
        self.ctx.addToBrush(globalID, e.shiftKey);
        self._redrawVisible();
        info.innerHTML = tileInfoString(ts, localID) + ' · <b>#' + globalID + '</b>';
      }
    });
  }

  buildOverviewBlock(map) {
    const self = this;
    const block = document.createElement('div');
    block.className = 'ts-block';
    if (this._restoreViewState) {
      this.zoom = clampTilesetZoom(this._restoreViewState.zoom);
    }
    const activeTs = map.tilesets[this.activeIdx];

    // ── Заголовок активного тайлсета ──
    const head = document.createElement('div');
    head.className = 'ts-head';
    const nameEl = document.createElement('b');
    head.appendChild(nameEl);
    const tagsEl = document.createElement('span');
    tagsEl.style.display = 'contents';
    head.appendChild(tagsEl);
    this._headNameEl = nameEl;
    this._headTagsEl = tagsEl;
    const delBtn = document.createElement('button');
    delBtn.innerHTML = '🗑';
    delBtn.title = L('Delete the active tileset', 'Удалить активный тайлсет');
    delBtn.style.marginLeft = 'auto';
    delBtn.style.background = 'transparent';
    delBtn.style.border = 'none';
    delBtn.style.color = '#f88';
    delBtn.style.cursor = 'pointer';
    delBtn.style.fontSize = '16px';
    delBtn.style.padding = '0 4px';
    delBtn.style.lineHeight = '1';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleTilesetDelete(this.activeIdx);
    });
    head.appendChild(delBtn);
    block.appendChild(head);
    this._updateHead(activeTs);

    // ── Панель инструментов ──
    const toolbar = document.createElement('div');
    toolbar.className = 'ts-toolbar';

    const zoomLabel = document.createElement('span');
    zoomLabel.className = 'ts-tool-label';
    zoomLabel.textContent = L('Zoom: ', 'Зум: ') + this.zoom + '×';
    toolbar.appendChild(zoomLabel);
    this._zoomLabel = zoomLabel;

    const editLbl = document.createElement('label');
    editLbl.className = 'ts-check';
    editLbl.title = L('Edit tile (terrain / properties). Shift+Click selects multiple.', 'Редактировать тайл (террейн / свойства). Shift+клик выбирает несколько.');
    const editCb = document.createElement('input');
    editCb.type = 'checkbox';
    editCb.checked = this.editMode;
    editCb.addEventListener('change', () => {
      this.editMode = editCb.checked;
      if (!this.editMode) this.selectedTileIds.clear();
      this.persistViewSettings();
      this.buildWithRestore(this.build);
    });
    editLbl.append(editCb, document.createTextNode(' Edit'));
    toolbar.appendChild(editLbl);

    const idsLbl = document.createElement('label');
    idsLbl.className = 'ts-check';
    idsLbl.title = L('Show tile IDs', 'Показать ID тайлов');
    const idsCb = document.createElement('input');
    idsCb.type = 'checkbox';
    idsCb.checked = this.showIds;
    idsCb.addEventListener('change', () => {
      this.showIds = idsCb.checked;
      this.persistViewSettings();
      this.refreshCanvasOnly();
    });
    idsLbl.append(idsCb, document.createTextNode(' IDs'));
    toolbar.appendChild(idsLbl);

    const gridLbl = document.createElement('label');
    gridLbl.className = 'ts-check';
    gridLbl.title = L('Tile grid (', 'Сетка тайлов (') + activeTs.tileW + '×' + activeTs.tileH + ' px)';
    const gridCb = document.createElement('input');
    gridCb.type = 'checkbox';
    gridCb.checked = this.showGrid;
    gridCb.addEventListener('change', () => {
      this.showGrid = gridCb.checked;
      this.persistViewSettings();
      this.refreshCanvasOnly();
    });
    gridLbl.append(gridCb, document.createTextNode(' Grid'));
    toolbar.appendChild(gridLbl);

    const grid10Lbl = document.createElement('label');
    grid10Lbl.className = 'ts-check ts-check-cyan';
    grid10Lbl.title = L('Sub-grid every 10 px', 'Подсетка через 10 px');
    const grid10Cb = document.createElement('input');
    grid10Cb.type = 'checkbox';
    grid10Cb.checked = this.showGrid10;
    grid10Cb.addEventListener('change', () => {
      this.showGrid10 = grid10Cb.checked;
      this.persistViewSettings();
      this.refreshCanvasOnly();
    });
    grid10Lbl.append(grid10Cb, document.createTextNode(' 10×10'));
    toolbar.appendChild(grid10Lbl);

    const terrainBtn = document.createElement('button');
    terrainBtn.textContent = this.terrainEditMode ? '▼ Terrain' : '▶ Terrain';
    terrainBtn.className = 'ts-terrain-btn';
    terrainBtn.addEventListener('click', () => {
      this.terrainEditMode = !this.terrainEditMode;
      this.buildWithRestore(this.build);
    });
    toolbar.appendChild(terrainBtn);

    // AutoTNS и Insert PNG доступны только в режиме Edit.
    if (this.editMode) {
      const autoBtn = document.createElement('button');
      autoBtn.className = 'ts-insert-btn ts-autotns-btn';
      autoBtn.textContent = '⚡ AutoTNS';
      autoBtn.title = L('Create a TNS type (3×5 → v1, 4×6 → v2) for the active tileset',
        'Создать TNS-тип (3×5 → v1, 4×6 → v2) для активного тайлсета');
      autoBtn.addEventListener('click', () => {
        const ts = map.tilesets[self.activeIdx];
        if (!ts) return;
        if (RW.App && typeof RW.App.autoTnsForTileset === 'function') {
          RW.App.autoTnsForTileset(ts);
        }
      });
      toolbar.appendChild(autoBtn);

      const pngBtn = document.createElement('button');
      pngBtn.className = 'ts-insert-btn';
      pngBtn.textContent = '🖼 ' + L('Insert PNG', 'Вставить PNG');
      pngBtn.title = L('Embed a PNG file as a new tileset (embedded_png)',
        'Встроить PNG-файл в новый тайлсет (embedded_png)');
      pngBtn.addEventListener('click', () => {
        if (this.ctx.onInsertPng) this.ctx.onInsertPng();
        else if (this.ctx.onAddTileset) this.ctx.onAddTileset();
      });
      toolbar.appendChild(pngBtn);
    }

    block.appendChild(toolbar);

    const pickMode = this.ctx.getPickMode ? this.ctx.getPickMode() : null;
    const info = document.createElement('div');
    info.className = 'ts-info';
    this.infoEl = info;

    const wrapEl = document.createElement('div');
    wrapEl.className = 'ts-canvas-wrap';
    this._wrapEl = wrapEl;

    const spacer = document.createElement('div');
    spacer.className = 'ts-stage';
    wrapEl.appendChild(spacer);
    this._spacerEl = spacer;

    // Раскладка всех тайлсетов квадратом минимального размера.
    const layout = this._layoutTilesets(map);
    this._entries = layout.entries;
    this._layoutW = layout.W;
    this._layoutH = layout.H;
    this._gapX = layout.gapX;
    this._gapY = layout.gapY;

    this._entries.forEach(entry => this._createEntryVisual(entry, block, info));
    this._applyOverviewGeometry();
    this._renderInfoText(activeTs, info, pickMode);

    // MMB pan.
    wrapEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      try { wrapEl.setPointerCapture(e.pointerId); } catch (_) {}
      wrapEl.classList.add('panning');
      const startX = e.clientX, startY = e.clientY;
      const sl0 = wrapEl.scrollLeft, st0 = wrapEl.scrollTop;
      const onMove = (ev) => {
        wrapEl.scrollLeft = sl0 - (ev.clientX - startX);
        wrapEl.scrollTop = st0 - (ev.clientY - startY);
      };
      const onUp = () => {
        wrapEl.classList.remove('panning');
        wrapEl.removeEventListener('pointermove', onMove);
        wrapEl.removeEventListener('pointerup', onUp);
        wrapEl.removeEventListener('pointercancel', onUp);
      };
      wrapEl.addEventListener('pointermove', onMove);
      wrapEl.addEventListener('pointerup', onUp);
      wrapEl.addEventListener('pointercancel', onUp);
    });
    wrapEl.addEventListener('contextmenu', (e) => e.preventDefault());

    // Wheel zoom (якорь — под курсором). Доступно сильное отдаление до 0.125×.
    wrapEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const oldZoom = self.zoom;
      const nz = stepTilesetZoom(oldZoom, e.deltaY < 0 ? 1 : -1);
      if (nz === oldZoom) return;
      const rect = wrapEl.getBoundingClientRect();
      const lx = (e.clientX - rect.left + wrapEl.scrollLeft) / oldZoom;
      const ly = (e.clientY - rect.top + wrapEl.scrollTop) / oldZoom;
      self.zoom = nz;
      self.persistViewSettings();
      self._applyOverviewGeometry();
      wrapEl.scrollLeft = lx * nz - (e.clientX - rect.left);
      wrapEl.scrollTop = ly * nz - (e.clientY - rect.top);
      self._updateVisibility(false);
      if (self._zoomLabel) self._zoomLabel.textContent = L('Zoom: ', 'Зум: ') + self.zoom + '×';
    }, { passive: false });

    // Виртуализация: пересчёт видимых тайлсетов при скролле и ресайзе.
    wrapEl.addEventListener('scroll', () => {
      if (self._visRaf) return;
      self._visRaf = requestAnimationFrame(() => {
        self._visRaf = 0;
        self._updateVisibility(false);
      });
    }, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObs = new ResizeObserver(() => {
        if (self._wrapEl === wrapEl) self._updateVisibility(false);
      });
      this._resizeObs.observe(wrapEl);
    }

    if (this._restoreViewState) {
      const st = this._restoreViewState;
      this._restoreViewState = null;
      wrapEl.scrollLeft = st.scrollLeft;
      wrapEl.scrollTop = st.scrollTop;
    }

    if (this.terrainEditMode) {
      const split = document.createElement('div');
      split.className = 'ts-split';

      const left = document.createElement('div');
      left.className = 'ts-split-left';
      left.appendChild(wrapEl);
      left.appendChild(info);

      const right = document.createElement('div');
      right.className = 'ts-split-right';
      right.appendChild(this.buildTerrainEditor(activeTs));

      split.appendChild(left);
      split.appendChild(right);
      block.appendChild(split);
    } else {
      block.appendChild(wrapEl);
      block.appendChild(info);
    }

    return block;
  }

  _renderInfoText(ts, info, pickMode) {
    if (!ts) return;
    if (!ts.image) {
      info.innerHTML = '<b style="color:#fd4">' +
        L('No image — placeholder grid', 'Нет изображения — показана сетка') +
        '</b> · ' +
        L('tiles can still be selected and edited', 'тайлы всё равно можно выбирать и редактировать');
      return;
    }
    if (this.quadrantMode) {
      const tname = ts.terrainTypes[this.activeTerrainIdx]
        ? ts.terrainTypes[this.activeTerrainIdx].name
        : '(нет terrain)';
      info.innerHTML =
        '<b style="color:#fd4">QUADRANT MODE</b> · активный terrain: ' +
        '<b style="color:' + terrainColorCss(this.activeTerrainIdx, 1) + '">' +
        tname + '</b>' +
        ' · клик по квадранту тайла — toggle · клик в списке справа — выбрать terrain';
    } else if (pickMode) {
      info.innerHTML = '<b style="color:#e8f">Режим выбора тайла</b> · клик — применить · повторный клик — убрать';
    } else if (this.editMode) {
      info.textContent = 'Edit: клик — редактировать · Shift+клик — выбрать несколько';
    } else {
      info.textContent = '— клик: тайл · протяжка: структура → BRUSH · Shift+клик: добавить · колесо: zoom · MMB: pan —';
    }
  }

  _resetInfo() {
    const map = this.ctx.getMap();
    if (!map || !this.infoEl) return;
    const ts = map.tilesets[this.activeIdx];
    if (!ts) return;
    const pickMode = this.ctx.getPickMode ? this.ctx.getPickMode() : null;
    this._renderInfoText(ts, this.infoEl, pickMode);
  }

  refreshCanvasOnly() {
    this._redrawVisible();
    this._resetInfo();
  }

  applyQuadrantClick(ts, localID, q) {
    if (!ts.tiles[localID]) ts.tiles[localID] = { terrain: null, props: {} };
    const tile = ts.tiles[localID];
    if (!tile.terrain) tile.terrain = [-1, -1, -1, -1];

    const active = this.activeTerrainIdx;
    if (tile.terrain[q] === active) tile.terrain[q] = -1;
    else tile.terrain[q] = active;

    const allEmpty = tile.terrain.every(v => v < 0);
    const noProps = !tile.props || Object.keys(tile.props).length === 0;
    if (allEmpty && noProps) delete ts.tiles[localID];

    ts._dirty = true;
    this.refreshCanvasOnly();
  }

  buildEditor(ts, parentBlock, infoEl) {
    const old = parentBlock.querySelector('.ts-editor');
    if (old) old.remove();

    if (!this.selectedTileIds.size) return;

    if (this.selectedTileIds.size === 1) {
      const localID = Array.from(this.selectedTileIds)[0];
      this.openTileEditor(ts, localID, parentBlock, infoEl);
    } else {
      this.openMultiTileEditor(ts, parentBlock, infoEl);
    }
  }

  openTileEditor(ts, localID, parentBlock, infoEl) {
    if (!ts.tiles[localID]) ts.tiles[localID] = { terrain: null, props: {} };
    const tile = ts.tiles[localID];
    if (!tile.props) tile.props = {};

    const ed = document.createElement('div');
    ed.className = 'ts-editor';
    ed.innerHTML = '<div class="ts-editor-head">Tile #' + localID +
      ' <span>(global #' + (ts.firstgid + localID) + ')</span></div>';

    const trRow = document.createElement('div');
    trRow.className = 'form-row';
    const terrainLabels = ['TL','TR','BL','BR'];
    for (let i = 0; i < 4; i++) {
      const lbl = document.createElement('label');
      lbl.textContent = terrainLabels[i];
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.value = (tile.terrain && tile.terrain[i] != null) ? tile.terrain[i] : -1;
      inp.addEventListener('input', () => {
        const v = parseInt(inp.value, 10);
        const n = isNaN(v) ? -1 : v;
        if (!tile.terrain) tile.terrain = [-1,-1,-1,-1];
        tile.terrain[i] = n;
        ts._dirty = true;
      });
      lbl.appendChild(inp);
      trRow.appendChild(lbl);
    }
    ed.appendChild(trRow);

    ed.appendChild(this.buildPropertiesSection(tile.props, (action, key, val) => {
      if (action === 'add') tile.props[key] = val;
      else if (action === 'del') delete tile.props[key];
      else if (action === 'set') tile.props[key] = val;
      ts._dirty = true;
      this.buildEditor(ts, parentBlock, infoEl);
    }));

    parentBlock.appendChild(ed);
  }

  openMultiTileEditor(ts, parentBlock, infoEl) {
    const ed = document.createElement('div');
    ed.className = 'ts-editor';
    ed.innerHTML = '<div class="ts-editor-head">Multi-Tile Edit <span>(' + this.selectedTileIds.size + ' tiles selected)</span></div>';

    const propsMap = new Map();
    const selectedIds = Array.from(this.selectedTileIds);

    for (const localID of selectedIds) {
      const tile = ts.tiles[localID];
      if (!tile || !tile.props) continue;
      for (const k in tile.props) {
        if (!propsMap.has(k)) propsMap.set(k, { count: 0, ids: [], values: new Set() });
        const entry = propsMap.get(k);
        entry.count++;
        entry.ids.push(localID);
        entry.values.add(tile.props[k]);
      }
    }

    const syntheticProps = {};
    const metaInfo = {};
    for (const [k, data] of propsMap) {
      metaInfo[k] = {
        isFull: data.count === selectedIds.length,
        missingIds: selectedIds.filter(id => !data.ids.includes(id))
      };
      syntheticProps[k] = data.values.size === 1 ? Array.from(data.values)[0] : '<mixed>';
    }

    ed.appendChild(this.buildPropertiesSection(syntheticProps, (action, key, val) => {
      for (const localID of selectedIds) {
        if (!ts.tiles[localID]) ts.tiles[localID] = { terrain: null, props: {} };
        const t = ts.tiles[localID];
        if (!t.props) t.props = {};

        if (action === 'add') t.props[key] = val;
        else if (action === 'del') delete t.props[key];
        else if (action === 'set') t.props[key] = val;
      }
      ts._dirty = true;
      this.buildEditor(ts, parentBlock, infoEl);
    }, metaInfo));

    parentBlock.appendChild(ed);
  }

  buildPropertiesSection(propsObj, onUpdate, metaInfo) {
    const propSec = document.createElement('div');
    propSec.className = 'form-section';
    const propTitle = document.createElement('div');
    propTitle.className = 'section-title';
    propTitle.innerHTML = '<b>Properties</b>';
    const addPropBtn = document.createElement('button');
    addPropBtn.className = 'mini-btn';
    addPropBtn.textContent = '+ свойство';
    addPropBtn.addEventListener('click', () => {
      const name = prompt(L('Property name:', 'Имя свойства:'));
      if (!name) return;
      onUpdate('add', name, '');
    });
    propTitle.appendChild(addPropBtn);
    propSec.appendChild(propTitle);

    const propList = document.createElement('div');
    propList.className = 'solids-list';
    const propKeys = Object.keys(propsObj).sort();

    if (!propKeys.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-inline';
      empty.textContent = '— нет —';
      propList.appendChild(empty);
    }

    propKeys.forEach(k => {
      const row = document.createElement('div');
      row.className = 'solid-row';

      const kEl = document.createElement('span');
      kEl.className = 'solid-id';

      let isFull = true;
      let missingStr = '';

      if (metaInfo && metaInfo[k]) {
        isFull = metaInfo[k].isFull;
        if (!isFull) {
          missingStr = ' <span style="color:#888;font-size:10px">(' + metaInfo[k].missingIds.join(', ') + ')</span>';
        }
      }

      kEl.innerHTML = k + missingStr;
      kEl.style.color = isFull ? '#fd4' : '#fff';

      const vInp = document.createElement('input');
      vInp.type = 'text';
      vInp.value = propsObj[k] || '';
      vInp.placeholder = propsObj[k] === '<mixed>' ? '<mixed>' : 'value';

      vInp.addEventListener('change', () => {
        onUpdate('set', k, vInp.value);
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'type-del';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        onUpdate('del', k);
      });

      row.append(kEl, vInp, delBtn);
      propList.appendChild(row);
    });
    propSec.appendChild(propList);
    return propSec;
  }

  buildTerrainEditor(ts) {
    const ed = document.createElement('div');
    ed.className = 'ts-editor ts-terrain';

    const head = document.createElement('div');
    head.className = 'ts-editor-head';
    head.innerHTML = 'Terrain Types <span>(' + ts.terrainTypes.length + ')</span>' +
      (this.quadrantMode ? ' · <b style="color:#fd4">ACTIVE для квадрантов</b>' : '');
    ed.appendChild(head);

    const list = document.createElement('div');
    list.className = 'solids-list';
    list.dataset.terrainList = '1';

    ts.terrainTypes.forEach((t, i) => {
      const row = document.createElement('div');
      row.className = 'solid-row terrain-row' +
        (this.quadrantMode && i === this.activeTerrainIdx ? ' active' : '');
      row.dataset.terrainIdx = String(i);

      const sw = document.createElement('span');
      sw.className = 'terrain-swatch';
      sw.style.background = terrainColorCss(i, 1);
      sw.title = 'Цвет в атласе';
      row.appendChild(sw);

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.value = t.name;
      nameInp.placeholder = 'name';
      nameInp.style.width = '110px';
      nameInp.addEventListener('input', () => {
        t.name = nameInp.value;
        ts._dirty = true;
      });
      row.appendChild(nameInp);

      const tileInp = document.createElement('input');
      tileInp.type = 'number';
      tileInp.value = t.tile;
      tileInp.title = 'Solid tile index';
      tileInp.addEventListener('input', () => {
        const v = parseInt(tileInp.value, 10);
        t.tile = isNaN(v) ? 0 : v;
        ts._dirty = true;
      });
      row.appendChild(tileInp);

      const del = document.createElement('button');
      del.className = 'type-del';
      del.textContent = '×';
      del.title = 'Удалить terrain';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        ts.terrainTypes.splice(i, 1);
        if (this.activeTerrainIdx >= ts.terrainTypes.length) {
          this.activeTerrainIdx = Math.max(0, ts.terrainTypes.length - 1);
        }
        ts._dirty = true;
        this.buildWithRestore(this.build);
      });
      row.appendChild(del);

      row.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
        this.activeTerrainIdx = i;
        const listEl = ed.querySelector('[data-terrain-list]');
        if (listEl) {
          Array.from(listEl.children).forEach(child => {
            const idx = parseInt(child.dataset.terrainIdx, 10);
            child.classList.toggle('active', idx === i);
          });
        }
        this.refreshCanvasOnly();
      });

      list.appendChild(row);
    });

    if (!ts.terrainTypes.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-inline';
      empty.textContent = '— пусто —';
      list.appendChild(empty);
    }

    const addBtn = document.createElement('button');
    addBtn.className = 'mini-btn';
    addBtn.style.marginTop = '6px';
    addBtn.textContent = '+ Terrain';
    addBtn.addEventListener('click', () => {
      ts.terrainTypes.push({ name: 'Terrain' + ts.terrainTypes.length, tile: 0 });
      ts._dirty = true;
      this.buildWithRestore(this.build);
    });

    ed.append(list, addBtn);

    if (this.quadrantMode) {
      const hint = document.createElement('div');
      hint.className = 'terrain-hint';
      hint.innerHTML =
        'Клик по строке выше → выбрать активный terrain.<br>' +
        'Клик по квадранту тайла в атласе → toggle.<br>' +
        'Повторный клик по заполненному квадранту — очистить.';
      ed.appendChild(hint);
    }

    return ed;
  }

  refreshSelection() {
    this._redrawVisible();
  }
}

function tileInfoString(ts, localID) {
  const globalID = ts.firstgid + localID;
  const t = ts.tiles[localID];
  let s = 'local=<b>' + localID + '</b> · global=<b>' + globalID + '</b>';
  if (t) {
    if (t.terrain) {
      const names = t.terrain.map(v =>
        v >= 0 && ts.terrainTypes[v] ? ts.terrainTypes[v].name : v);
      s += ' · terrain=[' + names.join(', ') + ']';
    }
    const pk = Object.keys(t.props || {});
    if (pk.length) s += ' · ' + pk.map(k => k + '=' + (t.props[k] || '✓')).join(' · ');
  }
  return s;
}

RW.LayersPanel = LayersPanel;
RW.BrushPanel = BrushPanel;
RW.TilesetTabs = TilesetTabs;
})(window.RWEditor = window.RWEditor || {});
