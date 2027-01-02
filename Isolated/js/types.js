(function(RW){
'use strict';

const L = (en, ru) => (RW.App && RW.App.L ? RW.App.L(en, ru) : en);

const EDGE_ROLES = ['N','E','S','W','NWo','NEo','SWo','SEo','NWi','NEi','SWi','SEi'];
// Роли-стороны, у которых в TNSv2 (4×6) есть второй слот-вариант.
const SIDE_VARIANT_ROLES = ['N','E','S','W'];
// Семантические ключи дополнительных клеток TNSv2.
const EXTRA_CELL_KEYS = ['cell19','cell20','cell23','cell24'];

// ═══════════════════════════════════════════════
// TNS RULES (v1 3×5 + v2 4×6, единые правила)
// ═══════════════════════════════════════════════
function cellHash(x, y, salt) {
  let h = (Math.imul((x | 0) + 1, 73856093) ^
           Math.imul((y | 0) + 1, 19349663) ^
           Math.imul((salt | 0) + 1, 83492791)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function numOr(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function isSolidOf(type, tileID) {
  if (!type || !tileID) return false;
  const id = Number(tileID);
  if (!id) return false;
  if (Array.isArray(type.solids) && type.solids.some(s => Number(s.tileID) === id)) return true;
  if (type.cell19 && Number(type.cell19.tileID) === id) return true;
  if (type.cell20 && Number(type.cell20.tileID) === id) return true;
  if (type.cell24 && Number(type.cell24.tileID) === id) return true;
  return false;
}

function hasSolidVariants(type) {
  if (!type) return false;
  if (type.cell20 && Number(type.cell20.tileID)) return true;
  if (type.cell24 && Number(type.cell24.tileID)) return true;
  return false;
}

// Детерминированный выбор edge-тайла роли: основной + шансовые варианты
// (в v2 у N/E/S/W по два слота). Одинаковые (x,y) дают одинаковый тайл.
// mask (необязательно) — 4 угла маски клетки (nw/ne/sw/se boolean): если
// заняты ровно два противоположных угла, в TNSv2 берутся диагональные
// edge-тайлы: cell20 (слот 20) для NW+SE и cell24 (слот 24) для NE+SW.
function resolveEdgeTile(type, role, x, y, mask) {
  if (!type) return 0;
  if (mask) {
    const nw = !!mask.nw, ne = !!mask.ne, sw = !!mask.sw, se = !!mask.se;
    if (nw && se && !ne && !sw) {
      const diag = Number(type.cell20 && type.cell20.tileID) || 0;
      if (diag) return diag;
    } else if (ne && sw && !nw && !se) {
      const diag = Number(type.cell24 && type.cell24.tileID) || 0;
      if (diag) return diag;
    }
  }
  const opts = [];
  const primary = Number(type.edges && type.edges[role]) || 0;
  if (primary) opts.push({ tileID: primary, weight: 1 });
  const vars = type.edgeVariants && type.edgeVariants[role];
  if (Array.isArray(vars)) {
    for (const v of vars) {
      const id = Number(v && v.tileID) || 0;
      if (!id) continue;
      opts.push({ tileID: id, weight: Math.max(0, numOr(v.weight, 1)) });
    }
  }
  if (!opts.length) return 0;
  if (opts.length === 1) return opts[0].tileID;
  const total = opts.reduce((s, o) => s + o.weight, 0);
  if (total <= 0) return opts[0].tileID;
  const roleIdx = Math.max(0, EDGE_ROLES.indexOf(role));
  let r = cellHash(x, y, 200 + roleIdx) * total;
  for (const o of opts) { r -= o.weight; if (r <= 0) return o.tileID; }
  return opts[opts.length - 1].tileID;
}

// Слот 19: шансовый оверлей «дыра» на слой краёв/декора (Items0) поверх солида.
function resolveHoleTile(type, x, y) {
  if (!type || !type.cell19) return 0;
  const id = Number(type.cell19.tileID) || 0;
  if (!id) return 0;
  const chance = Math.max(0, Math.min(100, numOr(type.cell19.chance, 5)));
  if (chance <= 0) return 0;
  return cellHash(x, y, 101) * 100 < chance ? id : 0;
}

// Слот 23: случайный декор на слой краёв (Items0) с шансом chance % на солидах.
function resolveDecorTile(type, x, y) {
  if (!type || !type.cell23) return 0;
  const id = Number(type.cell23.tileID) || 0;
  if (!id) return 0;
  const chance = Math.max(0, Math.min(100, numOr(type.cell23.chance, 50)));
  if (chance <= 0) return 0;
  return cellHash(x, y, 102) * 100 < chance ? id : 0;
}

// Fallback для слоя Ground: если там по ошибке/из старого сохранения оказался
// edge-тайл TNSv2 (Hole 19 или диагональный edge 20/24), возвращает обычный
// solid-тайл типа (детерминированно по весам). Настоящие солиды не меняет.
// Hole 19, Decor 23 и диагональные edge 20/24 рисуются на слое Items0
// (resolveCell → resolveEdgeTile / resolveHoleTile / resolveDecorTile).
function resolveSolidVariant(type, x, y, currentId) {
  if (!type) return currentId;
  const cur = Number(currentId) || 0;
  const solids = Array.isArray(type.solids) ? type.solids.filter(s => Number(s.tileID) > 0) : [];
  if (!solids.length) return cur;
  if (solids.some(s => Number(s.tileID) === cur)) return cur;
  const total = solids.reduce((sum, s) => sum + Math.max(0, numOr(s.weight, 1)), 0);
  if (total <= 0) return Number(solids[0].tileID);
  let r = cellHash(x, y, 104) * total;
  for (const s of solids) {
    r -= Math.max(0, numOr(s.weight, 1));
    if (r <= 0) return Number(s.tileID);
  }
  return Number(solids[solids.length - 1].tileID);
}

function detectFormat(type, findTileset) {
  if (type && typeof findTileset === 'function') {
    const ids = [];
    if (Array.isArray(type.solids)) for (const s of type.solids) ids.push(s.tileID);
    if (type.edges) for (const r of EDGE_ROLES) ids.push(type.edges[r]);
    for (const id of ids) {
      if (!id) continue;
      const ts = findTileset(id);
      if (!ts) continue;
      if (Number(ts.columns) === 4 && Number(ts.tilecount) === 24) return { version: 2, cols: 4, rows: 6 };
      if (Number(ts.columns) === 3 && Number(ts.tilecount) === 15) return { version: 1, cols: 3, rows: 5 };
    }
  }
  if (type && Number(type.tnsVersion) === 2) return { version: 2, cols: 4, rows: 6 };
  return { version: 1, cols: 3, rows: 5 };
}

function detectTilesetFormat(ts) {
  if (!ts) return 0;
  if (Number(ts.columns) === 4 && Number(ts.tilecount) === 24) return 2;
  if (Number(ts.columns) === 3 && Number(ts.tilecount) === 15) return 1;
  return 0;
}

function normalizeExtras(t, src) {
  const s = src || t || {};
  t.tnsVersion = (Number(s.tnsVersion) === 2 || Number(s.version) === 2) ? 2 : 1;

  t.edgeVariants = {};
  for (const r of SIDE_VARIANT_ROLES) {
    const raw = s.edgeVariants && Array.isArray(s.edgeVariants[r]) ? s.edgeVariants[r] : [];
    t.edgeVariants[r] = raw
      .map(v => ({ tileID: Number(v && v.tileID) || 0, weight: Math.max(0, numOr(v && v.weight, 1)) }))
      .filter(v => v.tileID > 0);
  }

  const c19 = s.cell19 || {};
  t.cell19 = { tileID: Number(c19.tileID) || 0, chance: Math.max(0, Math.min(100, numOr(c19.chance, 5))) };
  const c20 = s.cell20 || {};
  t.cell20 = { tileID: Number(c20.tileID) || 0 };
  const c23 = s.cell23 || {};
  t.cell23 = { tileID: Number(c23.tileID) || 0, chance: Math.max(0, Math.min(100, numOr(c23.chance, 50))) };
  const c24 = s.cell24 || {};
  t.cell24 = { tileID: Number(c24.tileID) || 0 };
}

class TypesModel {
  constructor() {
    this.types = [];
    this._nextId = 0;
  }

  add(name, priority) {
    const t = {
      id: 't' + (this._nextId++),
      name: name || ('Type' + this._nextId),
      priority: priority ?? this.types.length,
      color: '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'),
      solids: [],
      edges: {},
      edgeLayer: 'Items0'
    };
    for (const r of EDGE_ROLES) t.edges[r] = 0;
    normalizeExtras(t, {});
    this.types.push(t);
    return t;
  }

  remove(id) {
    const i = this.types.findIndex(t => t.id === id);
    if (i >= 0) this.types.splice(i, 1);
  }

  get(id) { return this.types.find(t => t.id === id); }

  findBySolid(tileID) {
    const id = Number(tileID);
    return this.types.find(t => isSolidOf(t, id)) || null;
  }

  toJSON() {
    return {
      version: 2,
      types: this.types.map(t => ({
        id: t.id, name: t.name, priority: t.priority, color: t.color,
        edgeLayer: t.edgeLayer || 'Items0',
        tnsVersion: Number(t.tnsVersion) === 2 ? 2 : 1,
        solids: t.solids.map(s => ({ tileID: s.tileID, weight: s.weight })),
        edges: Object.assign({}, t.edges),
        edgeVariants: {
          N: (t.edgeVariants && t.edgeVariants.N || []).map(v => ({ tileID: v.tileID, weight: v.weight })),
          E: (t.edgeVariants && t.edgeVariants.E || []).map(v => ({ tileID: v.tileID, weight: v.weight })),
          S: (t.edgeVariants && t.edgeVariants.S || []).map(v => ({ tileID: v.tileID, weight: v.weight })),
          W: (t.edgeVariants && t.edgeVariants.W || []).map(v => ({ tileID: v.tileID, weight: v.weight }))
        },
        cell19: { tileID: (t.cell19 && t.cell19.tileID) || 0, chance: numOr(t.cell19 && t.cell19.chance, 5) },
        cell20: { tileID: (t.cell20 && t.cell20.tileID) || 0 },
        cell23: { tileID: (t.cell23 && t.cell23.tileID) || 0, chance: numOr(t.cell23 && t.cell23.chance, 50) },
        cell24: { tileID: (t.cell24 && t.cell24.tileID) || 0 }
      }))
    };
  }

  fromJSON(obj) {
    this.types = [];
    this._nextId = 0;
    if (!obj || !obj.types) return;
    for (const t of obj.types) {
      const nt = {
        id: t.id || ('t' + (this._nextId++)),
        name: t.name || '',
        priority: t.priority ?? 0,
        color: t.color || '#888',
        edgeLayer: t.edgeLayer || 'Items0',
        solids: (t.solids || []).map(s => ({ tileID: s.tileID, weight: s.weight ?? 1 })),
        edges: {}
      };
      for (const r of EDGE_ROLES) nt.edges[r] = (t.edges && t.edges[r]) || 0;
      normalizeExtras(nt, t);
      this.types.push(nt);
      if (t.id && t.id.startsWith('t')) {
        const n = parseInt(t.id.slice(1), 10);
        if (!isNaN(n) && n >= this._nextId) this._nextId = n + 1;
      }
    }
  }
}

// ═══════════════════════════════════════════════
// TYPES PANEL
// ═══════════════════════════════════════════════
class TypesPanel {
  constructor(rootEl, ctx) {
    this.root = rootEl;
    this.ctx = ctx;
  }

  tilePreview(tileID, size) {
    const cnv = document.createElement('canvas');
    cnv.width = size; cnv.height = size;
    const g = cnv.getContext('2d');
    g.imageSmoothingEnabled = false;
    if (tileID) {
      const ts = this.ctx.findTileset(tileID);
      if (ts && ts.image) {
        const localID = tileID - ts.firstgid;
        const c = localID % ts.columns;
        const r = Math.floor(localID / ts.columns);
        g.drawImage(ts.image, c * ts.tileW, r * ts.tileH, ts.tileW, ts.tileH, 0, 0, size, size);
      } else {
        g.fillStyle = '#333'; g.fillRect(0, 0, size, size);
      }
    } else {
      g.fillStyle = '#0a0510'; g.fillRect(0, 0, size, size);
      g.strokeStyle = '#2a2030'; g.strokeRect(0.5, 0.5, size - 1, size - 1);
    }
    return cnv;
  }

  build() {
    const model = this.ctx.getModel();
    const activeId = this.ctx.getActiveType();
    const pickMode = this.ctx.getPickMode ? this.ctx.getPickMode() : null;

    this.root.innerHTML = '';

    const topbar = document.createElement('div');
    topbar.className = 'types-topbar';

    const listStrip = document.createElement('div');
    listStrip.className = 'types-strip';
    listStrip.style.display = 'flex';
    listStrip.style.flexWrap = 'wrap';
    listStrip.style.alignItems = 'center';
    listStrip.style.gap = '6px';

    const sel = document.createElement('select');
    sel.style.background = '#1a1024'; sel.style.color = '#e8f';
    sel.style.border = '1px solid #3a2a4a'; sel.style.fontFamily = 'inherit';
    sel.style.fontSize = '11px'; sel.style.padding = '4px 8px';
    sel.style.borderRadius = '3px'; sel.style.cursor = 'pointer';

    model.types.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = (t.name || '(no name)') + ' P' + t.priority +
        (detectFormat(t, this.ctx.findTileset).version === 2 ? ' · 4×6' : '');
      sel.appendChild(opt);
    });
    if (activeId) sel.value = activeId;
    sel.onchange = (e) => {
      this.ctx.setActiveType(e.target.value);
      this.ctx.onChanged();
    };
    listStrip.appendChild(sel);

    const btnAdd = document.createElement('button');
    btnAdd.className = 'types-add-btn';
    btnAdd.textContent = L('Create TnS', 'Создать TnS');
    btnAdd.onclick = () => {
      const t = model.add('Type', model.types.length);
      this.ctx.setActiveType(t.id);
      this.ctx.onChanged();
    };
    listStrip.appendChild(btnAdd);

    const btnDel = document.createElement('button');
    btnDel.className = 'types-add-btn';
    btnDel.innerHTML = '🗑 ' + L('Delete', 'Удалить');
    btnDel.style.background = '#3a1a1a';
    btnDel.style.borderColor = '#833';
    btnDel.style.color = '#f88';
    btnDel.onclick = () => {
      if (!activeId) return;
      const t = model.get(activeId);
      if (!t) return;
      if (!confirm(L('Delete type "', 'Удалить тип «') + t.name + L('"?', '»?'))) return;
      model.remove(activeId);
      const next = model.types.length ? model.types[0].id : null;
      this.ctx.setActiveType(next);
      this.ctx.onChanged();
    };
    listStrip.appendChild(btnDel);

    const btnMini = document.createElement('button');
    btnMini.className = 'types-add-btn';
    btnMini.textContent = '📦 ' + L('Import MiniTNS', 'Импорт MiniTNS');
    btnMini.title = L('Import a MiniTNS 3×5 or MiniTnSv2 4×6 PNG', 'Импорт PNG MiniTNS 3×5 или MiniTnSv2 4×6');
    btnMini.onclick = () => { if (this.ctx.onImportMiniTNS) this.ctx.onImportMiniTNS(); };
    listStrip.appendChild(btnMini);

    const btnLib = document.createElement('button');
    btnLib.className = 'types-add-btn';
    btnLib.textContent = '📚 ' + L('Library', 'Библиотека');
    btnLib.onclick = () => { if (this.ctx.onOpenLibrary) this.ctx.onOpenLibrary(); };
    listStrip.appendChild(btnLib);

    const btnDuplicate = document.createElement('button');
    btnDuplicate.className = 'types-add-btn';
    btnDuplicate.textContent = '◐ ' + L('Duplicator', 'Дублёр');
    btnDuplicate.title = L('Create a brighter or darker duplicate of this TNS tileset',
      'Создать светлую или тёмную копию этого TNS-тайлсета');
    btnDuplicate.disabled = !activeId;
    btnDuplicate.onclick = () => {
      if (activeId && this.ctx.onDuplicateTNS) this.ctx.onDuplicateTNS(activeId);
    };
    listStrip.appendChild(btnDuplicate);

    const btnRestore = document.createElement('button');
    btnRestore.className = 'types-add-btn';
    btnRestore.textContent = '↺ ' + L('Restore TNS', 'Восстановить TNS');
    btnRestore.title = L('Restore TNS types for 3×5 and 4×6 tilesets whose names are listed in minitns.ini',
      'Восстановить TNS-типы для тайлсетов 3×5 и 4×6, имена которых есть в minitns.ini');
    btnRestore.onclick = () => { if (this.ctx.onRestoreTNS) this.ctx.onRestoreTNS(); };
    listStrip.appendChild(btnRestore);

    topbar.appendChild(listStrip);
    this.root.appendChild(topbar);

    if (!model.types.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-msg';
      empty.textContent = L('No types. Use "Create TnS", "Import MiniTNS", "Library" or "Restore TNS".', 'Нет типов. Используй «Создать TnS», «Импорт MiniTNS», «Библиотека» или «Восстановить TNS».');
      this.root.appendChild(empty);
      return;
    }

    if (activeId) {
      const t = model.get(activeId);
      if (t) this.root.appendChild(this.buildDetail(t, pickMode));
    }
  }

  updateStrip() {
    const model = this.ctx.getModel();
    const strip = this.root.querySelector('.types-strip');
    if (!strip) return;
    const sel = strip.querySelector('select');
    if (sel) {
      const cur = sel.value;
      sel.innerHTML = '';
      for (const t of model.types) {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = (t.name || '(no name)') + ' P' + t.priority +
          (detectFormat(t, this.ctx.findTileset).version === 2 ? ' · 4×6' : '');
        sel.appendChild(opt);
      }
      if (model.types.some(t => t.id === cur)) sel.value = cur;
      else if (model.types.length) sel.value = model.types[0].id;
    }
  }

  buildDetail(t, pickMode) {
    const el = document.createElement('div');
    el.className = 'type-detail';
    if (t._missingTiles) el.classList.add('missing-tiles'); // [Patch 0.7.0]

    const head = document.createElement('div');
    head.className = 'type-head';

    const lName = document.createElement('label');
    lName.textContent = L('Name', 'Имя');
    const iName = document.createElement('input');
    iName.type = 'text'; iName.value = t.name;
    iName.addEventListener('input', () => { t.name = iName.value; this.updateStrip(); });
    lName.appendChild(iName);
    head.appendChild(lName);

    const lPri = document.createElement('label');
    lPri.textContent = L('Priority', 'Приоритет');
    const iPri = document.createElement('input');
    iPri.type = 'number'; iPri.step = '0.1'; iPri.value = t.priority;
    iPri.addEventListener('input', () => {
      const v = parseFloat(iPri.value);
      t.priority = isNaN(v) ? 0 : v;
      this.updateStrip();
    });
    lPri.appendChild(iPri);
    head.appendChild(lPri);

    const lCol = document.createElement('label');
    lCol.textContent = L('Color', 'Цвет');
    const iCol = document.createElement('input');
    iCol.type = 'color'; iCol.value = t.color;
    iCol.addEventListener('input', () => { t.color = iCol.value; this.updateStrip(); });
    lCol.appendChild(iCol);
    head.appendChild(lCol);

    const lLayer = document.createElement('label');
    lLayer.textContent = L('Edge Layer', 'Слой краёв');
    const sLayer = document.createElement('select');
    sLayer.style.background = '#0e0a14';
    sLayer.style.color = '#eee';
    sLayer.style.border = '1px solid #3a2a4a';
    sLayer.style.padding = '4px 6px';
    sLayer.style.fontFamily = 'inherit';
    sLayer.style.fontSize = '11px';

    const mm = (RW.App && RW.App.mapModel) ? RW.App.mapModel : null;
    const layerList = mm ? mm.layerOrder : ['Items0', 'Items'];
    for (const ln of layerList) {
      const o = document.createElement('option');
      o.value = ln; o.textContent = ln;
      sLayer.appendChild(o);
    }
    if (!layerList.includes(t.edgeLayer || 'Items0')) {
      const o = document.createElement('option');
      o.value = t.edgeLayer || 'Items0';
      o.textContent = (t.edgeLayer || 'Items0') + ' ' + L('(missing)', '(отсутствует)');
      sLayer.appendChild(o);
    }
    sLayer.value = t.edgeLayer || 'Items0';
    sLayer.addEventListener('change', () => { t.edgeLayer = sLayer.value; });
    lLayer.appendChild(sLayer);
    head.appendChild(lLayer);

    const fmt = detectFormat(t, this.ctx.findTileset);
    const lFmt = document.createElement('div');
    lFmt.className = 'type-format-badge';
    lFmt.textContent = (fmt.version === 2 ? 'TNS v2 · 4×6' : 'TNS v1 · 3×5') +
      L(' · auto', ' · авто');
    lFmt.title = L('Format is detected automatically from the tileset size (3×5 or 4×6).',
      'Формат определяется автоматически по размеру тайлсета (3×5 или 4×6).');
    head.appendChild(lFmt);

    el.appendChild(head);

    const cols = document.createElement('div');
    cols.className = 'type-columns';
    cols.appendChild(this.buildSolidsColumn(t, pickMode));
    cols.appendChild(this.buildEdgesColumn(t, pickMode));
    cols.appendChild(this.buildInnerColumn(t, pickMode));
    el.appendChild(cols);
    return el;
  }

  buildSolidsColumn(t, pickMode) {
    const col = document.createElement('div');
    col.className = 'type-col';
    const isPickingSolid = pickMode && pickMode.kind === 'solid' && pickMode.typeId === t.id;

    const title = document.createElement('div');
    title.className = 'col-title';
    const lbl = document.createElement('span');
    lbl.innerHTML = '<b>' + L('Solids', 'Солиды') + '</b>';
    title.appendChild(lbl);

    const addBtn = document.createElement('button');
    addBtn.textContent = isPickingSolid ? '■ ' + L('picking...', 'выбор...') : '+ ' + L('from atlas', 'из атласа');
    addBtn.className = 'mini-btn';
    if (isPickingSolid) { addBtn.style.background = '#c8f'; addBtn.style.color = '#000'; }
    addBtn.addEventListener('click', () => {
      if (isPickingSolid) this.ctx.endPick();
      else this.ctx.startPick({ kind: 'solid', typeId: t.id, role: null });
    });
    title.appendChild(addBtn);
    col.appendChild(title);

    const list = document.createElement('div');
    list.className = 'solids-list';
    if (!t.solids.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-inline';
      empty.textContent = L('— none —', '— нет —');
      list.appendChild(empty);
    } else {
      t.solids.forEach((s, i) => {
        const row = document.createElement('div');
        row.className = 'solid-row';

        const preview = this.tilePreview(s.tileID, 24);
        preview.className = 'solid-preview';
        row.appendChild(preview);

        const idEl = document.createElement('span');
        idEl.className = 'solid-id';
        idEl.textContent = '#' + s.tileID;
        row.appendChild(idEl);

        const wInput = document.createElement('input');
        wInput.type = 'number'; wInput.step = '0.1'; wInput.min = '0';
        wInput.value = s.weight; wInput.title = L('Weight', 'Вес');
        wInput.addEventListener('input', () => {
          const v = parseFloat(wInput.value);
          s.weight = isNaN(v) ? 0 : Math.max(0, v);
        });
        row.appendChild(wInput);

        const delBtn = document.createElement('button');
        delBtn.textContent = '×';
        delBtn.className = 'type-del';
        delBtn.addEventListener('click', () => { t.solids.splice(i, 1); this.ctx.onChanged(); });
        row.appendChild(delBtn);

        list.appendChild(row);
      });
    }
    col.appendChild(list);

    // Дополнительные «шансовые» солид-клетки TNSv2.
    const extraTitle = document.createElement('div');
    extraTitle.className = 'sub-title';
    extraTitle.innerHTML = '<b>' + L('Chance solids', 'Шансовые солиды') + '</b>';
    col.appendChild(extraTitle);

    const extraGrid = document.createElement('div');
    extraGrid.className = 'extra-grid';
    extraGrid.appendChild(this.buildSpecialCell(t, 'cell19', L('Hole (19)', 'Дыра (19)'), true, pickMode));
    extraGrid.appendChild(this.buildSpecialCell(t, 'cell23', L('Decor (23)', 'Декор (23)'), true, pickMode));
    col.appendChild(extraGrid);

    return col;
  }

  buildSpecialCell(t, key, titleText, withChance, pickMode) {
    if (!t[key]) t[key] = { tileID: 0, chance: key === 'cell23' ? 50 : 5 };
    const slot = t[key];
    const isPicking = pickMode && pickMode.kind === 'cell' && pickMode.typeId === t.id && pickMode.cell === key;
    const c = document.createElement('div');
    c.className = 'edge-cell special-cell' + (isPicking ? ' picking' : '');
    c.title = key === 'cell19'
      ? L('Overlay on Items0: solid tile with a hole, shown by chance over solid Ground', 'Оверлей на Items0: solid-тайл с дыркой, показывается с шансом поверх солида Ground')
      : key === 'cell20'
        ? L('Diagonal edge on Items0: used when solids touch diagonally at NW and SE (transparent NE/SW corners)', 'Диагональный edge на Items0: ставится, когда солиды касаются по диагонали NW–SE (прозрачные углы NE/SW)')
        : key === 'cell24'
          ? L('Diagonal edge on Items0: used when solids touch diagonally at NE and SW (transparent NW/SE corners)', 'Диагональный edge на Items0: ставится, когда солиды касаются по диагонали NE–SW (прозрачные углы NW/SE)')
          : L('Overlay on Items0: small decor over solids by chance', 'Оверлей на Items0: мелкий декор поверх солидов с шансом');

    const preview = this.tilePreview(slot.tileID || 0, 22);
    preview.className = 'edge-preview';
    c.appendChild(preview);

    const lbl = document.createElement('div');
    lbl.className = 'edge-label'; lbl.textContent = titleText;
    c.appendChild(lbl);

    const val = document.createElement('div');
    val.className = 'edge-value' + (slot.tileID ? ' has' : '');
    val.textContent = slot.tileID ? '#' + slot.tileID : '—';
    c.appendChild(val);

    if (withChance) {
      const chanceWrap = document.createElement('label');
      chanceWrap.className = 'chance-wrap';
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '100'; inp.step = '1';
      inp.value = slot.chance ?? (key === 'cell23' ? 50 : 5);
      inp.title = L('Chance %', 'Шанс %');
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        slot.chance = isNaN(v) ? 0 : Math.max(0, Math.min(100, v));
      });
      chanceWrap.appendChild(inp);
      const pct = document.createElement('span'); pct.textContent = '%';
      chanceWrap.appendChild(pct);
      c.appendChild(chanceWrap);
    }

    if (slot.tileID) {
      const clr = document.createElement('button');
      clr.type = 'button'; clr.className = 'special-clear'; clr.textContent = '×';
      clr.title = L('Clear', 'Очистить');
      clr.addEventListener('click', (e) => {
        e.stopPropagation();
        slot.tileID = 0;
        this.ctx.onChanged();
      });
      c.appendChild(clr);
    }

    c.addEventListener('click', () => {
      if (isPicking) this.ctx.endPick();
      else this.ctx.startPick({ kind: 'cell', typeId: t.id, cell: key });
    });
    return c;
  }

  buildEdgesColumn(t, pickMode) {
    const col = document.createElement('div');
    col.className = 'type-col';
    const title = document.createElement('div');
    title.className = 'col-title';
    title.innerHTML = '<b>' + L('Edges', 'Края') + '</b> <span>' + L('sides + corners', 'стороны + углы') + '</span>';
    col.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'edge-grid';
    const layout = ['NWo','N','NEo','W',null,'E','SWo','S','SEo'];
    for (const role of layout) {
      if (!role) {
        const c = document.createElement('div');
        c.className = 'edge-cell center'; c.textContent = '·';
        grid.appendChild(c); continue;
      }
      grid.appendChild(this.buildEdgeCell(t, role, pickMode));
    }
    col.appendChild(grid);

    // Шансовые варианты сторон N/E/S/W (второй слот TNSv2).
    const varTitle = document.createElement('div');
    varTitle.className = 'sub-title';
    varTitle.innerHTML = '<b>' + L('Edge variants', 'Варианты краёв') + '</b> <span>' + L('chance / weight', 'шанс / вес') + '</span>';
    col.appendChild(varTitle);

    const varList = document.createElement('div');
    varList.className = 'variants-list';
    for (const role of SIDE_VARIANT_ROLES) {
      const arr = (t.edgeVariants && t.edgeVariants[role]) || (t.edgeVariants[role] = []);
      const row = document.createElement('div');
      row.className = 'variant-row';

      const roleLbl = document.createElement('span');
      roleLbl.className = 'variant-role';
      roleLbl.textContent = role;
      row.appendChild(roleLbl);

      arr.forEach((v, idx) => {
        const chip = document.createElement('span');
        chip.className = 'variant-chip';
        const pv = this.tilePreview(v.tileID, 20);
        pv.className = 'edge-preview';
        chip.appendChild(pv);
        const idSpan = document.createElement('span');
        idSpan.className = 'variant-id'; idSpan.textContent = '#' + v.tileID;
        chip.appendChild(idSpan);
        const wIn = document.createElement('input');
        wIn.type = 'number'; wIn.min = '0'; wIn.step = '0.1'; wIn.value = v.weight;
        wIn.title = L('Weight', 'Вес');
        wIn.addEventListener('input', () => {
          const val = parseFloat(wIn.value);
          v.weight = isNaN(val) ? 0 : Math.max(0, val);
        });
        chip.appendChild(wIn);
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'type-del'; del.textContent = '×';
        del.addEventListener('click', () => { arr.splice(idx, 1); this.ctx.onChanged(); });
        chip.appendChild(del);
        row.appendChild(chip);
      });

      const isPickingVar = pickMode && pickMode.kind === 'edgeVariant' &&
        pickMode.typeId === t.id && pickMode.role === role;
      const addV = document.createElement('button');
      addV.type = 'button';
      addV.className = 'mini-btn variant-add' + (isPickingVar ? ' picking' : '');
      addV.textContent = isPickingVar ? '■ …' : '+';
      addV.title = L('Add variant tile for ', 'Добавить тайл-вариант для ') + role;
      addV.addEventListener('click', () => {
        if (isPickingVar) this.ctx.endPick();
        else this.ctx.startPick({ kind: 'edgeVariant', typeId: t.id, role });
      });
      row.appendChild(addV);
      varList.appendChild(row);
    }
    col.appendChild(varList);

    // Диагональные edge-клетки (слоты 20 и 24) — рисуются на Items0.
    const diagTitle = document.createElement('div');
    diagTitle.className = 'sub-title';
    const diagName = document.createElement('b');
    diagName.textContent = L('Diagonal edges', 'Диагональные края');
    diagTitle.appendChild(diagName);
    col.appendChild(diagTitle);

    const diagGrid = document.createElement('div');
    diagGrid.className = 'extra-grid two';
    diagGrid.appendChild(this.buildSpecialCell(t, 'cell20', L('NW–SE (20)', 'NW–SE (20)'), false, pickMode));
    diagGrid.appendChild(this.buildSpecialCell(t, 'cell24', L('NE–SW (24)', 'NE–SW (24)'), false, pickMode));
    col.appendChild(diagGrid);

    return col;
  }

  buildInnerColumn(t, pickMode) {
    const col = document.createElement('div');
    col.className = 'type-col';
    const title = document.createElement('div');
    title.className = 'col-title';
    title.innerHTML = '<b>' + L('Inner', 'Внутренние') + '</b> <span>' + L('inner corners', 'внутренние углы') + '</span>';
    col.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'edge-grid';
    const layout = ['NWi',null,'NEi',null,null,null,'SWi',null,'SEi'];
    for (const role of layout) {
      if (!role) {
        const c = document.createElement('div');
        c.className = 'edge-cell center'; c.textContent = '·';
        grid.appendChild(c); continue;
      }
      grid.appendChild(this.buildEdgeCell(t, role, pickMode));
    }
    col.appendChild(grid);

    const note = document.createElement('div');
    note.className = 'tns-help';
    note.innerHTML =
      '<div><b>3×5</b> — ' + L('classic 15-cell MiniTNS (v1)', 'классический MiniTNS 15 клеток (v1)') + '</div>' +
      '<div><b>4×6</b> — ' + L('MiniTnSv2 24 cells: extra N/E/S/W variants, 4 solids, hole 19 & decor 23 & diagonal edges 20/24 on Items0', 'MiniTnSv2 24 клетки: варианты N/E/S/W, 4 солида, дыра 19, декор 23 и диагональные края 20/24 на Items0') + '</div>' +
      '<div>' + L('Extra cells are optional and work for both formats; the format badge is detected from the tileset.', 'Доп. клетки необязательны и работают для обоих форматов; формат определяется по тайлсету.') + '</div>';
    col.appendChild(note);

    return col;
  }

  buildEdgeCell(t, role, pickMode) {
    const isPicking = pickMode && pickMode.kind === 'edge'
      && pickMode.typeId === t.id && pickMode.role === role;
    const c = document.createElement('div');
    c.className = 'edge-cell' + (isPicking ? ' picking' : '');
    const cur = t.edges[role] || 0;

    const preview = this.tilePreview(cur, 22);
    preview.className = 'edge-preview';
    c.appendChild(preview);

    const lbl = document.createElement('div');
    lbl.className = 'edge-label'; lbl.textContent = role;
    c.appendChild(lbl);

    const val = document.createElement('div');
    val.className = 'edge-value' + (cur ? ' has' : '');
    val.textContent = cur ? '#' + cur : '—';
    c.appendChild(val);

    c.addEventListener('click', () => {
      if (isPicking) this.ctx.endPick();
      else this.ctx.startPick({ kind: 'edge', typeId: t.id, role });
    });
    return c;
  }
}

const TNS = {
  EDGE_ROLES,
  SIDE_VARIANT_ROLES,
  EXTRA_CELL_KEYS,
  cellHash,
  isSolidOf,
  hasSolidVariants,
  resolveEdgeTile,
  resolveHoleTile,
  resolveDecorTile,
  resolveSolidVariant,
  detectFormat,
  detectTilesetFormat,
  normalizeExtras
};

RW.TNS = TNS;
RW.TypesModel = TypesModel;
RW.TypesPanel = TypesPanel;
RW.EDGE_ROLES = EDGE_ROLES;

})(window.RWEditor = window.RWEditor || {});
