(function(RW){
'use strict';
const App = RW.App;
const L = (en, ru) => (App.L ? App.L(en, ru) : en);
const U = RW.Utils;

// ═══════════════════════════════════════════════
// [0.7.3] ВСТРОЕННЫЙ РЕДАКТИРУЕМЫЙ АТЛАС
// Проект атласа хранится в TMX-свойстве webtiled_atlases.
// При сохранении композиция запекается в PNG и становится
// обычным тайлсетом карты (embedded_png), который можно править снова.
// ═══════════════════════════════════════════════

const ED = {
  open: false,
  project: null,
  selected: -1,
  stamp: null,      // { kind: 'tile'|'png', tsName?, pngId?, id }
  rot: 0, fx: false, fy: false,
  paletteKey: null,
  cellPx: 40,
  zoom: 1,
  paletteZoom: 1,
  selectedCells: new Set(),
  paletteSelected: new Set(),
  dragStart: null,
  paletteDragStart: null,
  pan: null,
  move: null,
  undo: [],
  redo: [],
  palettePx: 32,
  imageCache: new Map()
};
App.atlasEditor = ED;

function makeId(prefix) {
  return (prefix || 'a') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function mapTileSize() {
  const m = App.mapModel;
  return { tw: (m && m.tw) || 20, th: (m && m.th) || 20 };
}

function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (ED.imageCache.has(url)) return ED.imageCache.get(url);
  const req = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { ED.imageCache.delete(url); resolve(null); };
    img.src = url;
  });
  ED.imageCache.set(url, req);
  return req;
}

function tilesetByName(name) {
  if (!App.mapModel) return null;
  return App.mapModel.tilesets.find(t => t.name === name) || null;
}

function pngImage(pngId) {
  const p = ED.project;
  if (!p || !p.pngs || !p.pngs[pngId]) return null;
  const cached = ED.imageCache.get(p.pngs[pngId]);
  // loadImage stores a Promise; возвращаем уже загруженный Image, если он есть.
  return cached && cached._img ? cached._img : null;
}

// Кэш хранит Promise. Для синхронной отрисовки держим рядом готовый Image.
function rememberImage(url, img) {
  if (!url || !img) return;
  const req = Promise.resolve(img);
  req._img = img;
  ED.imageCache.set(url, req);
}

function cellSourceRect(cell) {
  const tw = ED.project.tileW, th = ED.project.tileH;
  if (cell.kind === 'tile') {
    const ts = tilesetByName(cell.tsName);
    if (!ts || !ts.image) return null;
    const cols = ts.columns || 1;
    return {
      img: ts.image,
      sx: (cell.id % cols) * (ts.tileW || tw),
      sy: Math.floor(cell.id / cols) * (ts.tileH || th),
      sw: ts.tileW || tw,
      sh: ts.tileH || th
    };
  }
  if (cell.kind === 'png') {
    const p = ED.project;
    const url = p && p.pngs ? p.pngs[cell.pngId] : null;
    const entry = url ? ED.imageCache.get(url) : null;
    const img = entry && entry._img;
    if (!img) return null;
    const cols = Math.max(1, Math.floor(img.naturalWidth / tw));
    return {
      img,
      sx: (cell.id % cols) * tw,
      sy: Math.floor(cell.id / cols) * th,
      sw: tw, sh: th
    };
  }
  return null;
}

function drawCell(ctx, cell, dx, dy, dw, dh) {
  const src = cellSourceRect(cell);
  if (!src) {
    ctx.save();
    ctx.strokeStyle = '#553';
    ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (cell.rot) ctx.rotate(cell.rot * Math.PI / 2);
  ctx.scale(cell.fx ? -1 : 1, cell.fy ? -1 : 1);
  if (cell.hsv) {
    const h = Number(cell.hsv.h) || 0;
    const s = Number(cell.hsv.s) || 100;
    const v = Number(cell.hsv.v) || 100;
    ctx.filter = 'hue-rotate(' + h + 'deg) saturate(' + s + '%) brightness(' + v + '%)';
  }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src.img, src.sx, src.sy, src.sw, src.sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function selectedCellList() {
  const p = ED.project;
  if (!p) return [];
  return p.cells.filter(c => ED.selectedCells.has(c.r * p.cols + c.c));
}

function setSelectionRect(a, b) {
  const p = ED.project;
  if (!p || !a || !b) return;
  const c0 = Math.min(a.c, b.c), c1 = Math.max(a.c, b.c);
  const r0 = Math.min(a.r, b.r), r1 = Math.max(a.r, b.r);
  ED.selectedCells.clear();
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) ED.selectedCells.add(r * p.cols + c);
  ED.selected = b.r * p.cols + b.c;
  syncTransformFromSelection();
}

function setPaletteSelectionRect(a, b) {
  const src = currentPaletteSource();
  if (!src || !a || !b) return;
  const c0 = Math.max(0, Math.min(a.c, b.c)), c1 = Math.min(src.cols - 1, Math.max(a.c, b.c));
  const r0 = Math.max(0, Math.min(a.r, b.r)), r1 = Math.min(src.rows - 1, Math.max(a.r, b.r));
  ED.paletteSelected.clear();
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const id = r * src.cols + c;
    if (id < src.count) ED.paletteSelected.add(id);
  }
}

function updateStampFromPaletteSelection() {
  const src = currentPaletteSource();
  const ids = [...ED.paletteSelected];
  if (!src || !ids.length) return;
  const minC = Math.min(...ids.map(id => id % src.cols));
  const minR = Math.min(...ids.map(id => Math.floor(id / src.cols)));
  ED.stamp = {
    kind: src.kind, tsName: src.tsName, pngId: src.pngId,
    cells: ids.map(id => ({ id, c: id % src.cols - minC, r: Math.floor(id / src.cols) - minR }))
  };
}

function snapshotAtlas() {
  return ED.project ? JSON.stringify(ED.project) : null;
}
function pushAtlasHistory() {
  const state = snapshotAtlas();
  if (!state) return;
  if (ED.undo[ED.undo.length - 1] === state) return;
  ED.undo.push(state);
  if (ED.undo.length > 30) ED.undo.shift();
  ED.redo.length = 0;
}
function restoreAtlasHistory(state) {
  if (!state) return;
  ED.project = JSON.parse(state);
  ED.selected = -1;
  ED.selectedCells.clear();
  ED.stamp = null;
  App.atlasRenderAll();
  updateAtlasSelectionUI();
}
function updateAtlasSelectionUI() {
  const controls = App.el('atlasHsvControls');
  if (controls) controls.classList.toggle('hidden', !ED.selectedCells.size);
}
function beginSelectionMove(pos) {
  const cells = selectedCellList();
  if (!cells.length || !ED.selectedCells.has(pos.r * ED.project.cols + pos.c)) return false;
  pushAtlasHistory();
  ED.move = {
    origin: pos, moved: false,
    cells: cells.map(c => ({ cell: c, c: c.c, r: c.r }))
  };
  return true;
}
function updateSelectionMove(pos) {
  const p = ED.project, move = ED.move;
  if (!p || !move) return;
  let dc = pos.c - move.origin.c, dr = pos.r - move.origin.r;
  const minC = Math.min(...move.cells.map(x => x.c)), maxC = Math.max(...move.cells.map(x => x.c));
  const minR = Math.min(...move.cells.map(x => x.r)), maxR = Math.max(...move.cells.map(x => x.r));
  dc = Math.max(-minC, Math.min(dc, p.cols - 1 - maxC));
  dr = Math.max(-minR, Math.min(dr, p.rows - 1 - maxR));
  for (const item of move.cells) removeCellAt(item.cell.c, item.cell.r);
  ED.selectedCells.clear();
  for (const item of move.cells) {
    putCell(item.c + dc, item.r + dr, item.cell);
    ED.selectedCells.add((item.r + dr) * p.cols + item.c + dc);
  }
  ED.selected = pos.r * p.cols + pos.c;
  move.moved = move.moved || !!dc || !!dr;
  App.atlasRenderComposition();
}
App.atlasUndo = function() {
  if (!ED.undo.length) return;
  ED.redo.push(snapshotAtlas());
  restoreAtlasHistory(ED.undo.pop());
};
App.atlasRedo = function() {
  if (!ED.redo.length) return;
  ED.undo.push(snapshotAtlas());
  restoreAtlasHistory(ED.redo.pop());
};

function atlasWheelZoom(e, target) {
  e.preventDefault();
  const isPalette = target === 'palette';
  const canvas = App.el(isPalette ? 'atlasPalette' : 'atlasCanvas');
  const scroll = canvas && canvas.parentElement;
  if (!canvas || !scroll) return;
  const oldZoom = isPalette ? ED.paletteZoom : ED.zoom;
  const nextZoom = Math.max(0.25, Math.min(4, oldZoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
  if (nextZoom === oldZoom) return;
  const rect = canvas.getBoundingClientRect();
  const relX = e.clientX - rect.left, relY = e.clientY - rect.top;
  if (isPalette) ED.paletteZoom = nextZoom;
  else ED.zoom = nextZoom;
  if (isPalette) App.atlasRenderPalette(); else App.atlasRenderComposition();
  const factor = nextZoom / oldZoom;
  scroll.scrollLeft = (scroll.scrollLeft + relX) * factor - relX;
  scroll.scrollTop = (scroll.scrollTop + relY) * factor - relY;
}

function cellAt(col, row) {
  const p = ED.project;
  if (!p) return null;
  return p.cells.find(c => c.c === col && c.r === row) || null;
}

function removeCellAt(col, row) {
  const p = ED.project;
  if (!p) return null;
  const i = p.cells.findIndex(c => c.c === col && c.r === row);
  if (i < 0) return null;
  return p.cells.splice(i, 1)[0];
}

function putCell(col, row, cell) {
  removeCellAt(col, row);
  cell.c = col; cell.r = row;
  ED.project.cells.push(cell);
}

// ── Модальное окно ─────────────────────────────

App.openAtlasEditor = function(projectId) {
  if (!App.mapModel) { if (App.statusEl) App.statusEl.textContent = L('Open a map first', 'Сначала открой карту'); return; }
  const modal = App.el('atlasEditorModal');
  if (!modal) { if (App.statusEl) App.statusEl.textContent = L('Atlas editor markup not found', 'Разметка редактора атласов не найдена'); return; }

  if (!modal._bound) {
    modal._bound = true;
    App.on('atlasEditorClose', 'click', App.closeAtlasEditor);
    App.on('atlasCancelBtn', 'click', App.closeAtlasEditor);
    App.on('atlasSaveBtn', 'click', App.atlasSaveProject);
    App.on('atlasNewBtn', 'click', () => App.atlasNewProject());
    App.on('atlasRotate', 'click', () => App.atlasTransform('rot'));
    App.on('atlasFlipH', 'click', () => App.atlasTransform('fx'));
    App.on('atlasFlipV', 'click', () => App.atlasTransform('fy'));
    App.on('atlasNewFromSelection', 'click', () => App.atlasNewFromSelection());
    App.on('atlasApplyHsv', 'click', () => App.atlasApplyHsv());
    App.on('atlasSelectMode', 'click', () => {
      ED.stamp = null;
      App.atlasRenderPalette();
      if (App.statusEl) App.statusEl.textContent = L('Atlas: select mode', 'Атлас: режим выбора');
    });
    App.on('atlasClearCell', 'click', () => App.atlasClearCell());
    App.on('atlasAddCol', 'click', () => App.atlasGrow(1, 0));
    App.on('atlasAddRow', 'click', () => App.atlasGrow(0, 1));
    App.on('atlasPaletteTs', 'change', (e) => {
      ED.paletteKey = e.target.value || null;
      ED.paletteSelected.clear();
      ED.stamp = null;
      App.atlasRenderPalette();
    });
    App.on('atlasUploadPng', 'click', () => { const f = App.el('atlasPngInput'); if (f) f.click(); });
    App.on('atlasPngInput', 'change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) App.atlasImportPng(f);
    });
    modal.addEventListener('keydown', (e) => {
      if (!ED.open || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z') { e.preventDefault(); e.shiftKey ? App.atlasRedo() : App.atlasUndo(); }
      else if (key === 'y') { e.preventDefault(); App.atlasRedo(); }
    });
    const cv = App.el('atlasCanvas');
    if (cv) {
      cv.addEventListener('mousedown', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          ED.pan = { scroll: cv.parentElement, x: e.clientX, y: e.clientY, left: cv.parentElement.scrollLeft, top: cv.parentElement.scrollTop };
          cv.parentElement.classList.add('atlas-panning');
          return;
        }
        const cellPos = atlasCanvasPos(e);
        if (!cellPos) return;
        if (e.button === 2) {
          e.preventDefault();
          if (beginSelectionMove(cellPos)) return;
          ED.selected = -1; ED.selectedCells.clear();
          App.atlasRenderComposition(); updateAtlasSelectionUI();
          return;
        }
        if (e.button !== 0) return;
        if (ED.stamp) {
          pushAtlasHistory();
          for (const sourceCell of ED.stamp.cells || []) {
            const c = cellPos.c + sourceCell.c, r = cellPos.r + sourceCell.r;
            if (c < 0 || r < 0 || c >= ED.project.cols || r >= ED.project.rows) continue;
            putCell(c, r, {
              kind: ED.stamp.kind, tsName: ED.stamp.tsName, pngId: ED.stamp.pngId, id: sourceCell.id,
              rot: ED.rot, fx: ED.fx, fy: ED.fy
            });
          }
          ED.selected = cellPos.r * ED.project.cols + cellPos.c;
          ED.selectedCells = new Set([ED.selected]);
        } else {
          ED.dragStart = cellPos;
          setSelectionRect(cellPos, cellPos);
        }
        App.atlasRenderComposition();
        updateAtlasSelectionUI();
      });
      cv.addEventListener('mousemove', (e) => {
        if (ED.pan) {
          ED.pan.scroll.scrollLeft = ED.pan.left - (e.clientX - ED.pan.x);
          ED.pan.scroll.scrollTop = ED.pan.top - (e.clientY - ED.pan.y);
          return;
        }
        if (ED.move) {
          const cellPos = atlasCanvasPos(e);
          if (cellPos) updateSelectionMove(cellPos);
          return;
        }
        if (!ED.dragStart || ED.stamp) return;
        const cellPos = atlasCanvasPos(e);
        if (!cellPos) return;
        setSelectionRect(ED.dragStart, cellPos);
        App.atlasRenderComposition();
      });
      window.addEventListener('mouseup', () => {
        ED.dragStart = null;
        if (ED.move) {
          const moved = ED.move.moved;
          ED.move = null;
          // A simple RMB click is the requested deselect action; holding and
          // dragging RMB keeps the moved area selected.
          if (!moved) { ED.selected = -1; ED.selectedCells.clear(); App.atlasRenderComposition(); }
          updateAtlasSelectionUI();
        }
        if (ED.pan) { ED.pan.scroll.classList.remove('atlas-panning'); ED.pan = null; }
      });
      cv.addEventListener('wheel', (e) => atlasWheelZoom(e, 'composition'), { passive: false });
      cv.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        // The right click has already either moved the selection or cleared it
        // in mousedown. Do not clear it again after a completed move.
      });
    }
    const pal = App.el('atlasPalette');
    if (pal) {
      pal.addEventListener('mousedown', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          ED.pan = { scroll: pal.parentElement, x: e.clientX, y: e.clientY, left: pal.parentElement.scrollLeft, top: pal.parentElement.scrollTop };
          pal.parentElement.classList.add('atlas-panning');
          return;
        }
        if (e.button !== 0) return;
        const pos = palettePos(e);
        if (!pos) return;
        ED.paletteDragStart = pos;
        setPaletteSelectionRect(pos, pos);
        App.atlasRenderPalette();
      });
      pal.addEventListener('mousemove', (e) => {
        if (ED.pan) {
          ED.pan.scroll.scrollLeft = ED.pan.left - (e.clientX - ED.pan.x);
          ED.pan.scroll.scrollTop = ED.pan.top - (e.clientY - ED.pan.y);
          return;
        }
        if (!ED.paletteDragStart) return;
        const pos = palettePos(e);
        if (!pos) return;
        setPaletteSelectionRect(ED.paletteDragStart, pos);
        App.atlasRenderPalette();
      });
      window.addEventListener('mouseup', () => {
        if (ED.pan) { ED.pan.scroll.classList.remove('atlas-panning'); ED.pan = null; return; }
        if (!ED.paletteDragStart) return;
        ED.paletteDragStart = null;
        updateStampFromPaletteSelection();
        App.atlasRenderPalette();
      });
      pal.addEventListener('wheel', (e) => atlasWheelZoom(e, 'palette'), { passive: false });
      pal.addEventListener('contextmenu', (e) => { e.preventDefault(); ED.paletteSelected.clear(); ED.stamp = null; App.atlasRenderPalette(); });
    }
  }

  const projects = App.atlasProjects || [];
  if (projectId && projects.some(p => p.id === projectId)) App.atlasOpenProject(projectId);
  else if (projects.length) App.atlasOpenProject(projects[0].id);
  else App.atlasNewProject();

  modal.classList.remove('hidden');
  ED.open = true;
  modal.focus();
};

App.closeAtlasEditor = function() {
  const modal = App.el('atlasEditorModal');
  if (modal) modal.classList.add('hidden');
  ED.open = false;
  ED.project = null;
  ED.selected = -1;
};

App.atlasNewProject = function() {
  const { tw, th } = mapTileSize();
  ED.project = {
    id: makeId('a'),
    name: 'Atlas',
    tileW: tw, tileH: th,
    // A real 256×256 TILE workspace (not 256 pixels). Saving still trims it
    // down to the occupied content, so it does not inflate exported atlases.
    cols: 256, rows: 256,
    cells: [],
    pngs: {},
    tilesetName: ''
  };
  ED.selected = -1;
  ED.selectedCells.clear();
  ED.paletteSelected.clear();
  ED.stamp = null;
  ED.zoom = 1;
  ED.paletteZoom = 1;
  ED.rot = 0; ED.fx = false; ED.fy = false;
  ED.paletteKey = firstPaletteKey();
  ED.undo = [];
  ED.redo = [];
  const nameEl = App.el('atlasName');
  if (nameEl) nameEl.value = 'Atlas';
  App.atlasRenderAll();
  updateAtlasSelectionUI();
};

App.atlasOpenProject = function(id) {
  const src = (App.atlasProjects || []).find(p => p.id === id);
  if (!src) return;
  const p = JSON.parse(JSON.stringify(src));
  ED.project = {
    id: p.id,
    name: p.name || 'Atlas',
    tileW: p.tileW || mapTileSize().tw,
    tileH: p.tileH || mapTileSize().th,
    cols: Math.max(1, p.cols | 0) || 4,
    rows: Math.max(1, p.rows | 0) || 4,
    cells: Array.isArray(p.cells) ? p.cells.filter(Boolean) : [],
    pngs: (p.pngs && typeof p.pngs === 'object') ? p.pngs : {},
    tilesetName: p.tilesetName || ''
  };
  for (const c of ED.project.cells) {
    if ((c.c | 0) >= ED.project.cols) ED.project.cols = (c.c | 0) + 1;
    if ((c.r | 0) >= ED.project.rows) ED.project.rows = (c.r | 0) + 1;
    if (c.c < 0) c.c = 0;
    if (c.r < 0) c.r = 0;
  }
  ED.selected = -1;
  ED.selectedCells.clear();
  ED.paletteSelected.clear();
  ED.stamp = null;
  ED.rot = 0; ED.fx = false; ED.fy = false;
  const nameEl = App.el('atlasName');
  if (nameEl) nameEl.value = ED.project.name;
  ED.paletteKey = firstPaletteKey();
  ED.undo = [];
  ED.redo = [];
  App.atlasRenderAll();
  updateAtlasSelectionUI();
};

App.atlasDeleteProject = function(id) {
  const list = App.atlasProjects || [];
  const p = list.find(x => x.id === id);
  if (!p) return;
  if (!confirm(L('Delete atlas project “', 'Удалить проект атласа «') + p.name + L('”? Its created tileset will remain on the map.', '»? Созданный тайлсет останется на карте.'))) return;
  const idx = list.indexOf(p);
  list.splice(idx, 1);
  const linked = App.mapModel ? App.mapModel.tilesets.find(t => t.atlasId === p.id) : null;
  if (linked) { linked.atlasId = null; linked._dirty = true; linked.xmlStr = null; }
  App.syncProjectLibrary();
  if (ED.project && ED.project.id === p.id) App.atlasNewProject();
  else App.atlasRenderProjects();
  if (App.statusEl) App.statusEl.textContent = L('Atlas project removed: ', 'Проект атласа удалён: ') + p.name;
};

// Удаление тайлсета на карте должно отвязать проект атласа.
App.removeAtlasProjectForTileset = function(ts) {
  if (!ts) return;
  let changed = false;
  if (ts.atlasId) {
    const list = App.atlasProjects || [];
    const p = list.find(x => x.id === ts.atlasId);
    if (p) {
      p.tilesetName = '';
      changed = true;
    }
  }
  if (changed) App.syncProjectLibrary();
};

// ── Трансформации и размер ─────────────────────

function syncTransformFromSelection() {
  const p = ED.project;
  if (!p) return;
  const c = ED.selected >= 0 ? p.cells.find(x => x.r * p.cols + x.c === ED.selected) : null;
  if (!c) return;
  ED.rot = c.rot | 0; ED.fx = !!c.fx; ED.fy = !!c.fy;
}

App.atlasTransform = function(kind) {
  const p = ED.project;
  if (!p) return;
  const cells = selectedCellList();
  if (cells.length) {
    pushAtlasHistory();
    const keys = new Set(ED.selectedCells);
    const minC = Math.min(...Array.from(keys, k => k % p.cols));
    const maxC = Math.max(...Array.from(keys, k => k % p.cols));
    const minR = Math.min(...Array.from(keys, k => Math.floor(k / p.cols)));
    const maxR = Math.max(...Array.from(keys, k => Math.floor(k / p.cols)));
    const width = maxC - minC + 1, height = maxR - minR + 1;
    const moved = cells.map(c => ({ ...c, hsv: c.hsv ? { ...c.hsv } : undefined }));
    for (const c of cells) removeCellAt(c.c, c.r);
    ED.selectedCells.clear();
    const transformed = [];
    for (const c of moved) {
      const oldC = c.c, oldR = c.r;
      if (kind === 'rot') {
        c.c = minC + (maxR - oldR);
        c.r = minR + (oldC - minC);
        c.rot = ((c.rot | 0) + 1) % 4;
      } else if (kind === 'fx') {
        c.c = minC + (maxC - oldC);
        c.fx = !c.fx;
      } else if (kind === 'fy') {
        c.r = minR + (maxR - oldR);
        c.fy = !c.fy;
      }
      transformed.push(c);
    }
    // Grow only when a non-square rotated selection needs the extra axis.
    for (const c of transformed) {
      if (c.c >= p.cols) p.cols = c.c + 1;
      if (c.r >= p.rows) p.rows = c.r + 1;
    }
    for (const c of transformed) {
      putCell(c.c, c.r, c);
      ED.selectedCells.add(c.r * p.cols + c.c);
    }
    syncTransformFromSelection();
  } else {
    if (kind === 'rot') ED.rot = (ED.rot + 1) % 4;
    if (kind === 'fx') ED.fx = !ED.fx;
    if (kind === 'fy') ED.fy = !ED.fy;
  }
  App.atlasRenderComposition();
};

App.atlasClearCell = function() {
  const p = ED.project;
  if (!p || !ED.selectedCells.size) return;
  pushAtlasHistory();
  for (const key of ED.selectedCells) removeCellAt(key % p.cols, Math.floor(key / p.cols));
  App.atlasRenderComposition();
};

App.atlasSetZoom = function(value) {
  ED.zoom = Math.max(0.25, Math.min(4, Number(value) || 1));
  App.atlasRenderComposition();
};

App.atlasApplyHsv = function() {
  const cells = selectedCellList();
  if (!cells.length) {
    if (App.statusEl) App.statusEl.textContent = L('Atlas: select a tile or area first', 'Атлас: сначала выбери тайл или область');
    return;
  }
  const read = (id, fallback) => {
    const el = App.el(id);
    return el ? Number(el.value) : fallback;
  };
  const hsv = { h: read('atlasHue', 0), s: read('atlasSat', 100), v: read('atlasVal', 100) };
  pushAtlasHistory();
  for (const c of cells) c.hsv = { ...hsv };
  App.atlasRenderComposition();
};

App.atlasNewFromSelection = function() {
  const p = ED.project;
  const cells = selectedCellList();
  if (!p || !cells.length) {
    if (App.statusEl) App.statusEl.textContent = L('Atlas: select a tile or area first', 'Атлас: сначала выбери тайл или область');
    return;
  }
  const minC = Math.min(...cells.map(c => c.c)), maxC = Math.max(...cells.map(c => c.c));
  const minR = Math.min(...cells.map(c => c.r)), maxR = Math.max(...cells.map(c => c.r));
  pushAtlasHistory();
  const next = {
    id: makeId('a'), name: (p.name || 'Atlas') + '_part', tileW: p.tileW, tileH: p.tileH,
    cols: maxC - minC + 1, rows: maxR - minR + 1,
    cells: cells.map(c => ({ ...c, c: c.c - minC, r: c.r - minR, hsv: c.hsv ? { ...c.hsv } : undefined })),
    pngs: { ...p.pngs }, tilesetName: ''
  };
  ED.project = next;
  ED.selected = -1;
  ED.selectedCells.clear();
  ED.stamp = null;
  const nameEl = App.el('atlasName'); if (nameEl) nameEl.value = next.name;
  App.atlasRenderAll();
  if (App.statusEl) App.statusEl.textContent = L('New atlas created from selection', 'Новый атлас создан из выделения');
};

App.atlasGrow = function(dCols, dRows) {
  const p = ED.project;
  if (!p) return;
  pushAtlasHistory();
  p.cols = Math.max(1, p.cols + dCols);
  p.rows = Math.max(1, p.rows + dRows);
  App.atlasRenderComposition();
};

// ── Импорт PNG в палитру ───────────────────────

App.atlasImportPng = async function(file) {
  if (!ED.project) return;
  try {
    pushAtlasHistory();
    const { tw, th } = mapTileSize();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const b64 = U.bytesToB64(bytes);
    const dataUrl = 'data:image/png;base64,' + b64;
    const img = await loadImage(dataUrl);
    if (!img) throw new Error('Cannot read PNG');
    rememberImage(dataUrl, img);
    const id = makeId('p');
    ED.project.pngs[id] = dataUrl;
    ED.paletteKey = 'png:' + id;
    App.atlasRenderAll();
    if (App.statusEl) {
      App.statusEl.textContent = 'Atlas PNG: ' + file.name + ' · ' +
        Math.floor(img.naturalWidth / tw) + '×' + Math.floor(img.naturalHeight / th) + ' tiles';
    }
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = 'Atlas PNG error: ' + err.message;
  }
};

// ── Палитра ────────────────────────────────────

function paletteSources() {
  const out = [];
  if (App.mapModel) {
    for (const ts of App.mapModel.tilesets) {
      if (!ts.image) continue;
      const tw = ts.tileW || mapTileSize().tw;
      const th = ts.tileH || mapTileSize().th;
      const cols = ts.columns || 1;
      const count = ts.tilecount || (cols * Math.floor(ts.image.naturalHeight / th));
      out.push({
        kind: 'tile', key: 'ts:' + ts.firstgid, label: ts.name,
        img: ts.image, tileW: tw, tileH: th, cols,
        rows: Math.max(1, Math.ceil(count / cols)), count,
        tsName: ts.name
      });
    }
  }
  const p = ED.project;
  if (p && p.pngs) {
    for (const id in p.pngs) {
      const url = p.pngs[id];
      const entry = ED.imageCache.get(url);
      const img = entry && entry._img;
      if (!img) continue;
      const tw = p.tileW || mapTileSize().tw;
      const th = p.tileH || mapTileSize().th;
      const cols = Math.max(1, Math.floor(img.naturalWidth / tw));
      const rows = Math.max(1, Math.floor(img.naturalHeight / th));
      out.push({
        kind: 'png', key: 'png:' + id, label: 'PNG ' + id.slice(-4),
        img, tileW: tw, tileH: th, cols, rows, count: cols * rows, pngId: id
      });
    }
  }
  return out;
}

function firstPaletteKey() {
  const list = paletteSources();
  return list.length ? list[0].key : null;
}

function currentPaletteSource() {
  const list = paletteSources();
  if (!list.length) return null;
  return list.find(s => s.key === ED.paletteKey) || list[0];
}

App.atlasRenderPalette = function() {
  const sel = App.el('atlasPaletteTs');
  const cv = App.el('atlasPalette');
  if (!cv) return;
  const list = paletteSources();

  if (sel) {
    const prev = ED.paletteKey;
    sel.innerHTML = '';
    if (!list.length) {
      const o = document.createElement('option');
      o.value = ''; o.textContent = L('(no tilesets)', '(нет тайлсетов)');
      sel.appendChild(o);
      ED.paletteKey = null;
    } else {
      for (const s of list) {
        const o = document.createElement('option');
        o.value = s.key; o.textContent = s.label;
        sel.appendChild(o);
      }
      if (!list.some(s => s.key === prev)) ED.paletteKey = list[0].key;
      sel.value = ED.paletteKey;
    }
  }

  const src = currentPaletteSource();
  if (!src) {
    cv.width = 1; cv.height = 1;
    return;
  }
  const px = ED.palettePx;
  cv.width = src.cols * px;
  cv.height = src.rows * px;
  cv.style.width = Math.round(cv.width * ED.paletteZoom) + 'px';
  cv.style.height = Math.round(cv.height * ED.paletteZoom) + 'px';
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < src.count; i++) {
    const c = i % src.cols, r = Math.floor(i / src.cols);
    ctx.drawImage(
      src.img,
      c * src.tileW, r * src.tileH, src.tileW, src.tileH,
      c * px, r * px, px, px
    );
    ctx.strokeStyle = '#202020';
    ctx.strokeRect(c * px + 0.5, r * px + 0.5, px - 1, px - 1);
  }
  if (ED.paletteSelected.size) {
    const selected = [...ED.paletteSelected];
    const minC = Math.min(...selected.map(id => id % src.cols));
    const maxC = Math.max(...selected.map(id => id % src.cols));
    const minR = Math.min(...selected.map(id => Math.floor(id / src.cols)));
    const maxR = Math.max(...selected.map(id => Math.floor(id / src.cols)));
    ctx.save();
    ctx.strokeStyle = '#00e8e8'; ctx.setLineDash([5, 3]); ctx.lineWidth = 2;
    ctx.strokeRect(minC * px + 1.5, minR * px + 1.5, (maxC - minC + 1) * px - 3, (maxR - minR + 1) * px - 3);
    ctx.restore();
    ctx.lineWidth = 1;
  }
};

function palettePos(e) {
  const cv = App.el('atlasPalette');
  const src = currentPaletteSource();
  if (!cv || !src) return null;
  const rect = cv.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = (e.clientX - rect.left) * (cv.width / rect.width);
  const y = (e.clientY - rect.top) * (cv.height / rect.height);
  const c = Math.floor(x / ED.palettePx), r = Math.floor(y / ED.palettePx);
  if (c < 0 || r < 0 || c >= src.cols || r >= src.rows) return null;
  return { c, r };
}

// ── Композиция ─────────────────────────────────

App.atlasRenderComposition = function() {
  const p = ED.project;
  const cv = App.el('atlasCanvas');
  if (!cv || !p) return;
  const px = ED.cellPx;
  cv.width = p.cols * px;
  cv.height = p.rows * px;
  cv.style.width = Math.round(cv.width * ED.zoom) + 'px';
  cv.style.height = Math.round(cv.height * ED.zoom) + 'px';
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      ctx.fillStyle = ((c + r) % 2) ? '#141414' : '#1b1b1b';
      ctx.fillRect(c * px, r * px, px, px);
    }
  }

  const maxDim = Math.max(p.tileW, p.tileH) || 1;
  const dw = Math.round(px * p.tileW / maxDim);
  const dh = Math.round(px * p.tileH / maxDim);
  const ox = Math.round((px - dw) / 2), oy = Math.round((px - dh) / 2);

  // Draw cell guides first: tiles remain visually clean above the grid.
  ctx.strokeStyle = '#2c2c2c';
  for (let c = 0; c <= p.cols; c++) {
    ctx.beginPath(); ctx.moveTo(c * px + 0.5, 0); ctx.lineTo(c * px + 0.5, cv.height); ctx.stroke();
  }
  for (let r = 0; r <= p.rows; r++) {
    ctx.beginPath(); ctx.moveTo(0, r * px + 0.5); ctx.lineTo(cv.width, r * px + 0.5); ctx.stroke();
  }

  for (const cell of p.cells) {
    if (cell.c < 0 || cell.r < 0 || cell.c >= p.cols || cell.r >= p.rows) continue;
    drawCell(ctx, cell, cell.c * px + ox, cell.r * px + oy, dw, dh);
  }

  if (ED.selectedCells.size) {
    const selected = [...ED.selectedCells];
    const minC = Math.min(...selected.map(key => key % p.cols));
    const maxC = Math.max(...selected.map(key => key % p.cols));
    const minR = Math.min(...selected.map(key => Math.floor(key / p.cols)));
    const maxR = Math.max(...selected.map(key => Math.floor(key / p.cols)));
    ctx.save();
    ctx.strokeStyle = '#00e8e8'; ctx.setLineDash([5, 3]); ctx.lineWidth = 2;
    ctx.strokeRect(minC * px + 1.5, minR * px + 1.5, (maxC - minC + 1) * px - 3, (maxR - minR + 1) * px - 3);
    ctx.restore();
    ctx.lineWidth = 1;
  }

  const info = App.el('atlasInfo');
  if (info) {
    const usedC = p.cells.reduce((m, c) => Math.max(m, c.c + 1), 0);
    const usedR = p.cells.reduce((m, c) => Math.max(m, c.r + 1), 0);
    info.textContent = 'Grid ' + p.cols + '×' + p.rows +
      ' · content ' + usedC + '×' + usedR +
      ' · tile ' + p.tileW + '×' + p.tileH + ' · ' + Math.round(ED.zoom * 100) + '%';
  }
};

function atlasCanvasPos(e) {
  const p = ED.project;
  const cv = App.el('atlasCanvas');
  if (!cv || !p) return null;
  const rect = cv.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = (e.clientX - rect.left) * (cv.width / rect.width);
  const y = (e.clientY - rect.top) * (cv.height / rect.height);
  const c = Math.floor(x / ED.cellPx), r = Math.floor(y / ED.cellPx);
  if (c < 0 || r < 0 || c >= p.cols || r >= p.rows) return null;
  return { c, r };
}

// ── Список проектов ────────────────────────────

App.atlasRenderProjects = function() {
  const el = App.el('atlasProjectsList');
  if (!el) return;
  el.innerHTML = '';
  const list = App.atlasProjects || [];
  if (!list.length) {
    const em = document.createElement('div');
    em.className = 'atlas-projects-empty';
    em.textContent = L('No saved atlases', 'Нет сохранённых атласов');
    el.appendChild(em);
    return;
  }
  for (const p of list) {
    const row = document.createElement('div');
    row.className = 'atlas-project-row' + (ED.project && ED.project.id === p.id ? ' active' : '');
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'atlas-project-open';
    label.textContent = p.name;
    label.title = L('Open atlas project', 'Открыть проект атласа');
    label.addEventListener('click', () => App.atlasOpenProject(p.id));
    const meta = document.createElement('span');
    meta.className = 'atlas-project-meta';
    const used = (p.cells || []).filter(Boolean).length;
    meta.textContent = used + ' tiles' + (p.tilesetName ? ' · ' + p.tilesetName : '');
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'atlas-project-del';
    del.textContent = '×';
    del.title = L('Delete project', 'Удалить проект');
    del.addEventListener('click', () => App.atlasDeleteProject(p.id));
    row.append(label, meta, del);
    el.appendChild(row);
  }
};

App.atlasRenderAll = function() {
  App.atlasRenderProjects();
  App.atlasRenderPalette();
  App.atlasRenderComposition();
  const nameEl = App.el('atlasName');
  if (nameEl && ED.project) nameEl.value = ED.project.name;
};

// ── Сохранение ─────────────────────────────────

function uniqueTilesetName(base, ignore) {
  const used = new Set((App.mapModel ? App.mapModel.tilesets : [])
    .filter(t => t !== ignore).map(t => t.name));
  let name = base || 'Atlas';
  let i = 2;
  while (used.has(name)) name = base + '_' + (i++);
  return name;
}

App.atlasSaveProject = async function() {
  if (!ED.project || !App.mapModel || ED.saving) return;
  const p = ED.project;
  const nameEl = App.el('atlasName');
  const name = ((nameEl && nameEl.value) || p.name || 'Atlas').trim() || 'Atlas';
  if (!p.cells.length) {
    if (App.statusEl) App.statusEl.textContent = L('Atlas: add at least one tile', 'Атлас: добавь хотя бы один тайл');
    return;
  }

  // Убедимся, что исходные PNG догружены до запекания.
  ED.saving = true;
  try {
    const urls = p.pngs ? Object.values(p.pngs) : [];
    if (urls.length) {
      const loaded = await Promise.all(urls.map(loadImage));
      urls.forEach((u, i) => { if (loaded[i]) rememberImage(u, loaded[i]); });
    }
  } catch (err) {
    ED.saving = false;
    console.warn('atlas source preload failed', err);
    return;
  }

  const usedC = p.cells.reduce((m, c) => Math.max(m, c.c + 1), 0);
  const usedR = p.cells.reduce((m, c) => Math.max(m, c.r + 1), 0);
  const cols = Math.max(1, usedC);
  const rows = Math.max(1, usedR);
  const tw = p.tileW || mapTileSize().tw;
  const th = p.tileH || mapTileSize().th;

  const canvas = document.createElement('canvas');
  canvas.width = cols * tw;
  canvas.height = rows * th;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const maxDim = Math.max(tw, th) || 1;
  const dw = Math.round((tw * tw) / maxDim);
  const dh = Math.round((th * th) / maxDim);
  const ox = Math.round((tw - dw) / 2), oy = Math.round((th - dh) / 2);
  for (const cell of p.cells) {
    if (cell.c < 0 || cell.r < 0 || cell.c >= cols || cell.r >= rows) continue;
    drawCell(ctx, cell, cell.c * tw + ox, cell.r * th + oy, dw, dh);
  }

  let dataUrl;
  try {
    dataUrl = canvas.toDataURL('image/png');
  } catch (err) {
    console.error(err);
    if (App.statusEl) App.statusEl.textContent = L('Atlas export error: canvas tainted by external image', 'Ошибка экспорта атласа: canvas повреждено внешним изображением');
    ED.saving = false;
    return;
  }
  const b64 = (dataUrl.split(',')[1] || '');
  if (!b64) {
    if (App.statusEl) App.statusEl.textContent = L('Atlas export error: empty PNG', 'Ошибка экспорта атласа: пустой PNG');
    ED.saving = false;
    return;
  }

  const img = new Image();
  const finish = () => {
    ED.saving = false;
    rememberImage(dataUrl, img);

    let ts = p.tilesetName ? App.mapModel.tilesets.find(t => t.name === p.tilesetName) : null;
    if (!ts && p.id) ts = App.mapModel.tilesets.find(t => t.atlasId === p.id);

    if (ts) {
      ts.name = uniqueTilesetName(name, ts);
      ts.columns = cols;
      ts.tilecount = cols * rows;
      ts.tileW = tw;
      ts.tileH = th;
      ts.image = img;
      ts.imageDataUrl = dataUrl;
      ts.embeddedPngB64 = b64;
      ts.imageSource = null;
      ts.imageW = canvas.width;
      ts.imageH = canvas.height;
      ts.atlasId = p.id;
      ts.xmlStr = null;
      ts._dirty = true;
    } else {
      let firstgid = 1;
      for (const t of App.mapModel.tilesets) {
        const end = t.firstgid + t.tilecount;
        if (end > firstgid) firstgid = end;
      }
      ts = {
        firstgid,
        name: uniqueTilesetName(name, null),
        columns: cols,
        tilecount: cols * rows,
        tileW: tw,
        tileH: th,
        image: img,
        imageDataUrl: dataUrl,
        embeddedPngB64: b64,
        imageSource: null,
        imageW: canvas.width,
        imageH: canvas.height,
        atlasId: p.id,
        terrainTypes: [],
        tiles: {},
        xmlStr: null,
        _dirty: true
      };
      App.mapModel.tilesets.push(ts);
      App.mapModel.tilesets.sort((a, b) => a.firstgid - b.firstgid);
    }

    p.name = name;
    p.cols = cols;
    p.rows = rows;
    p.tileW = tw;
    p.tileH = th;
    p.tilesetName = ts.name;
    p.cells = p.cells.filter(c => c.c < cols && c.r < rows);

    const list = App.atlasProjects || (App.atlasProjects = []);
    const idx = list.findIndex(x => x.id === p.id);
    const stored = {
      id: p.id,
      name: p.name,
      tileW: p.tileW,
      tileH: p.tileH,
      cols: p.cols,
      rows: p.rows,
      cells: p.cells,
      pngs: p.pngs,
      tilesetName: p.tilesetName
    };
    if (idx >= 0) list[idx] = stored; else list.push(stored);

    App.syncProjectLibrary();

    if (App.tilesetTabs) {
      App.tilesetTabs.activeIdx = App.mapModel.tilesets.indexOf(ts);
      App.tilesetTabs.build();
    }
    if (App.brushPanel) App.brushPanel.build();
    App.invalidateMarkersCache && App.invalidateMarkersCache();

    if (App.statusEl) App.statusEl.textContent = L('Atlas saved: ', 'Атлас сохранён: ') + ts.name +
      ' (' + cols + '×' + rows + ', firstgid=' + ts.firstgid + ')';
    App.closeAtlasEditor();
  };
  img.onload = finish;
  img.onerror = () => {
    ED.saving = false;
    if (App.statusEl) App.statusEl.textContent = L('Atlas export error: cannot load baked PNG', 'Ошибка экспорта атласа: не удалось загрузить собранный PNG');
  };
  img.src = dataUrl;
};

// ── Импорт проектов из TMX ─────────────────────

App.importAtlasProjects = function(raw) {
  if (!raw) {
    App.atlasProjects = [];
    if (ED.open) App.atlasRenderProjects();
    return;
  }
  let arr = null;
  try { arr = U.decompressJson(raw); } catch (err) {
    console.warn('atlas projects parse failed', err);
  }
  if (!Array.isArray(arr)) {
    App.atlasProjects = [];
    if (ED.open) App.atlasRenderProjects();
    return;
  }
  const out = [];
  for (const p of arr) {
    if (!p || !p.id) continue;
    out.push({
      id: String(p.id),
      name: p.name || 'Atlas',
      tileW: p.tileW | 0 || mapTileSize().tw,
      tileH: p.tileH | 0 || mapTileSize().th,
      cols: Math.max(1, p.cols | 0) || 4,
      rows: Math.max(1, p.rows | 0) || 4,
      cells: Array.isArray(p.cells) ? p.cells.filter(Boolean) : [],
      pngs: (p.pngs && typeof p.pngs === 'object') ? p.pngs : {},
      tilesetName: p.tilesetName || ''
    });
  }
  App.atlasProjects = out;
  if (ED.open) App.atlasRenderAll();
  if (App.statusEl && out.length) App.statusEl.textContent = L('Project atlases: ', 'Проекты атласов: ') + out.length;
};

// При открытии проекта подтягиваем PNG-источники в кэш.
const originalAtlasOpenProject = App.atlasOpenProject;
App.atlasOpenProject = function(id) {
  const src = (App.atlasProjects || []).find(p => p.id === id);
  const urls = src && src.pngs ? Object.values(src.pngs) : [];
  Promise.all(urls.map(loadImage)).then((imgs) => {
    urls.forEach((u, i) => rememberImage(u, imgs[i]));
    originalAtlasOpenProject(id);
  });
};

// Repaint open dynamic atlas surfaces after the global EN/RU switch.
App.atlasRefreshLanguage = function() {
  if (!ED.open) return;
  App.atlasRenderAll();
};

})(window.RWEditor = window.RWEditor || {});
