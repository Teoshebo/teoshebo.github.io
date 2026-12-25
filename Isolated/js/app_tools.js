(function(RW){
'use strict';
const App = RW.App;

// ═══════════════════════════════════════════════
// TOOLS
// ═══════════════════════════════════════════════
const TOOLS = [
  { id: 'pan',     hk: 'KeyM', label: 'MOVE',    ru: 'ДВИГ',   hkPos: 0, icon: 'asset/icon/move.png',    emoji: '✋', title: 'Move (M)', titleRu: 'Двигать (M)' },
  { sep: true },
  { id: 'brush',   hk: 'KeyB', label: 'BRUSH',   ru: 'КИСТЬ',  hkPos: 0, icon: 'asset/icon/brush.png',   emoji: '🖌', title: 'Brush (B)', titleRu: 'Кисть (B)' },
  { id: 'terrain', hk: 'KeyY', label: 'TYPE',    ru: 'ТИП',    hkPos: 1, icon: 'asset/icon/type.png',    emoji: '🌍', title: 'Type / Solid (Y)', titleRu: 'Тип / Солид (Y)' },
  { id: 'classic', hk: 'KeyT', label: 'TERRAIN', ru: 'ТЕРЕН',  hkPos: 0, icon: 'asset/icon/terrain.png', emoji: '▦',  title: 'Terrain (T)', titleRu: 'Террейн (T)' },
  { id: 'eraser',  hk: 'KeyE', label: 'ERASE',   ru: 'ЛАСТИК', hkPos: 0, icon: 'asset/icon/erase.png',   emoji: '🧽', title: 'Erase (E)', titleRu: 'Ластик (E)' },
  { id: 'rect',    hk: 'KeyR', label: 'RECT',    ru: 'ПРЯМ',   hkPos: 0, icon: 'asset/icon/rect.png',    emoji: '▭',  title: 'Rect (R)', titleRu: 'Прямоугольник (R)' },
  // SELECT deliberately highlights C: it is the actual keyboard shortcut.
  { id: 'select',  hk: 'KeyC', label: 'SELECT',  ru: 'ВЫБОР',  hkPos: 4, emoji: '⬚',  title: 'Select / Copy (C)', titleRu: 'Выделение / копия (C)' },
  { id: 'fill',    hk: 'KeyF', label: 'FILL',    ru: 'ЗАЛИВ',  hkPos: 0, icon: 'asset/icon/fill.png',    emoji: '🪣', title: 'Fill (F)', titleRu: 'Заливка (F)' },
  { id: 'picker',  hk: 'KeyK', label: 'PICK',    ru: 'ПИПЕТ',  hkPos: 3, icon: 'asset/icon/picker.png',  emoji: '💧', title: 'Picker (K)', titleRu: 'Пипетка (K)' },
  { sep: true },
  { id: 'guides',  hk: 'KeyG', label: 'GUIDE',   ru: 'ГАЙД',   hkPos: 0, emoji: '📏', title: 'Guides (G)', titleRu: 'Направляющие (G)' },
  { id: 'autotile', label: 'AUTO', ru: 'АВТО', hkPos: -1, icon: 'asset/icon/auto.png', emoji: '⚙', title: 'Autotile area', titleRu: 'Автотайл области' }
];

const LONG_TAP_TOOLS = new Set(['brush', 'classic', 'terrain']);

App.TOOLS = TOOLS;
App.LONG_TAP_TOOLS = LONG_TAP_TOOLS;

App.makeIconEl = function(t) {
  let ic;
  if (t.icon) {
    const img = document.createElement('img');
    img.className = 'tool-ic';
    img.src = t.icon;
    img.alt = '';
    img.onerror = () => {
      const span = document.createElement('span');
      span.className = 'ic';
      span.textContent = t.emoji || '?';
      img.replaceWith(span);
    };
    ic = img;
  } else {
    const span = document.createElement('span');
    span.className = 'ic';
    span.textContent = t.emoji || '?';
    ic = span;
  }

  if (t.id === 'fill' && (App.tempEmptyFill || App.tempTypeFill)) {
    const wrap = document.createElement('div');
    wrap.style.position = 'relative';
    wrap.style.display = 'inline-block';
    wrap.appendChild(ic);
    
    const badge = document.createElement('span');
    badge.style.position = 'absolute';
    badge.style.bottom = '-5px';
    badge.style.right = '-5px';
    badge.style.fontSize = '12px';
    badge.style.lineHeight = '1';
    badge.style.pointerEvents = 'none';
    
    if (App.tempEmptyFill) badge.textContent = '🧽';
    else if (App.tempTypeFill) badge.textContent = 'T';
    
    wrap.appendChild(badge);
    return wrap;
  }

  return ic;
};

App.makeLabelEl = function(t) {
  const lbl = document.createElement('span');
  lbl.className = 'lbl';
  // fa: translated label (Persian has no Latin hotkey letter to highlight).
  if (App.I18N && App.I18N.lang === 'fa') {
    lbl.textContent = App.L(t.label || '', t.ru || t.label || '');
    return lbl;
  }
  // The narrow desktop tool rail remains English in both languages: labels
  // visibly encode their hotkeys (TERRAIN → T, TYPE → Y, SELECT → C, etc.).
  const label = t.label || '';
  const pos = (t.hkPos != null) ? t.hkPos : -1;

  if (pos < 0 || pos >= label.length) {
    lbl.textContent = label;
    return lbl;
  }

  const before = label.slice(0, pos);
  const ch = label.charAt(pos);
  const after = label.slice(pos + 1);

  if (before) lbl.appendChild(document.createTextNode(before));
  const b = document.createElement('b');
  b.className = 'hk';
  b.textContent = ch;
  lbl.appendChild(b);
  if (after) lbl.appendChild(document.createTextNode(after));
  return lbl;
};

App.buildTools = function() {
  if (!App.toolsEl) return;
  App.toolsEl.innerHTML = '';
  for (const t of TOOLS) {
    if (t.sep) {
      const sep = document.createElement('div');
      sep.className = 'sep';
      App.toolsEl.appendChild(sep);
      continue;
    }
    const e = document.createElement('div');
    e.className = 'tool' + (t.id === App.activeTool ? ' active' : '');
    e.dataset.tool = t.id;
    e.title = App.L(t.title || '', t.titleRu || t.title || '');
    e.appendChild(App.makeIconEl(t));
    e.appendChild(App.makeLabelEl(t));
    e.addEventListener('click', () => App.handleToolClick(t.id));
    App.toolsEl.appendChild(e);
  }
  App.updateToolsColumns();
};

// Если инструменты не помещаются по высоте — раскладываем их в два
// столбца вместо вертикального скролла.
App.updateToolsColumns = function() {
  const el = App.toolsEl;
  if (!el) return;
  el.classList.remove('cols2');
  if (el.scrollHeight > el.clientHeight + 1) el.classList.add('cols2');
};

if (typeof ResizeObserver !== 'undefined') {
  const host = document.getElementById('main');
  if (host) new ResizeObserver(() => App.updateToolsColumns()).observe(host);
}
window.addEventListener('resize', () => App.updateToolsColumns());

App.updateMobileBrushBtn = function() {
  const btn = App.el('btnMobileBrush');
  if (!btn) return;
  const cur = TOOLS.find(t => t.id === App.activeTool);
  if (!cur) return;
  const icEl = btn.querySelector('.mtool-icon');
  const lblEl = btn.querySelector('.mtool-label');
  if (icEl) {
    let html = cur.emoji || '?';
    if (cur.icon) {
      html = '<img src="' + cur.icon + '" alt="" ' +
        'style="width:20px;height:20px;image-rendering:pixelated;vertical-align:-4px" ' +
        'onerror="this.outerHTML=\'' + (cur.emoji || '?') + '\'">';
    }
    icEl.innerHTML = html;
  }
  if (lblEl) lblEl.textContent = App.L(cur.label || cur.id.toUpperCase(), cur.ru || cur.label || cur.id.toUpperCase());
};

App.handleToolClick = function(id) {
  if (App.pickMode) App.endPick();
  if (App.pasteMode) App.cancelPaste();

  if (id === 'utils') { App.openUtilityModal(); return; }

  if (id === 'guides') {
    if (typeof App.showGuidesPanel === 'function') App.showGuidesPanel();
  } else {
    if (typeof App.hideGuidesPanel === 'function') App.hideGuidesPanel();
  }

  if (id === 'select') {
    if (typeof App.showStructuresPanel === 'function') App.showStructuresPanel();
  } else {
    if (typeof App.hideStructuresPanel === 'function') App.hideStructuresPanel();
  }

  if (App.tempEmptyFill || App.tempTypeFill) {
    App.tempEmptyFill = false;
    App.tempTypeFill = false;
  }
  
  if (id === 'autotile') { App.runAutotileDialog(); return; }
  App.activeTool = id;
  document.querySelectorAll('#tools .tool').forEach(e => {
    e.classList.toggle('active', e.dataset.tool === id);
  });
  if (App.cv) App.cv.classList.toggle('crosshair', id !== 'pan');
  App.settings.activeTool = id;
  RW.Storage.saveSettings(App.settings);
  if (App.renderer) App.renderer.render();
  if (App.brushPanel) App.brushPanel.build();
  App.updateMobileBrushBtn();
  App.checkTNSLayerWarning();
  App.autoSwitchBottomTabForTool(id);

  // [Patch 0.7.1] Обновляем видимость кнопки ACCEPT
  if (typeof App.updateAcceptWallsVisibility === 'function') {
    App.updateAcceptWallsVisibility();
  }
};

App.openToolPicker = function() {
  const modal = App.el('toolPickerModal');
  const grid = App.el('toolPickerGrid');
  if (!modal || !grid) return;

  grid.innerHTML = '';
  for (const t of TOOLS) {
    if (t.sep) continue;
    const cell = document.createElement('div');
    cell.className = 'tool-picker-cell' + (t.id === App.activeTool ? ' active' : '');
    cell.dataset.tool = t.id;

    const ic = document.createElement('div');
    ic.className = 'tp-ic';
    if (t.icon) {
      const img = document.createElement('img');
      img.src = t.icon;
      img.alt = '';
      img.onerror = () => { ic.innerHTML = ''; ic.textContent = t.emoji || '?'; };
      ic.appendChild(img);
    } else {
      ic.textContent = t.emoji || '?';
    }
    cell.appendChild(ic);

    const lbl = document.createElement('div');
    lbl.className = 'tp-lbl';
    lbl.textContent = App.L(t.label || t.id.toUpperCase(), t.ru || t.label || t.id.toUpperCase());
    cell.appendChild(lbl);

    cell.addEventListener('click', () => {
      App.handleToolClick(t.id);
      App.closeToolPicker();
    });

    grid.appendChild(cell);
  }

  modal.classList.remove('hidden');
};

App.closeToolPicker = function() {
  const modal = App.el('toolPickerModal');
  if (modal) modal.classList.add('hidden');
};

// ═══════════════════════════════════════════════
// TEMP FILL MODES
// ═══════════════════════════════════════════════
App.runEmptyFill = function() {
  if (App.tempEmptyFill) {
    App.tempEmptyFill = false;
    if (App.prevTool) App.activeTool = App.prevTool;
    if (App.prevBrush) App.brushGroup = App.prevBrush;
    if (App.brushPanel) App.brushPanel.build();
    if (App.statusEl) App.statusEl.textContent = 'Reverted from Empty Fill';
  } else {
    App.tempTypeFill = false;
    App.prevTool = App.activeTool;
    App.prevBrush = App.brushGroup;
    App.activeTool = 'fill';
    App.brushGroup = [{ tileID: 0, weight: 1 }];
    App.tempEmptyFill = true;
    if (App.brushPanel) App.brushPanel.build();
    if (App.statusEl) App.statusEl.textContent = 'Empty Fill Mode (F to revert)';
  }
  App.buildTools();
};

App.runTypeFill = function() {
  if (App.tempTypeFill) {
    App.tempTypeFill = false;
    if (App.prevTool) App.activeTool = App.prevTool;
    if (App.brushPanel) App.brushPanel.build();
    if (App.statusEl) App.statusEl.textContent = 'Reverted from Type Fill';
  } else {
    App.tempEmptyFill = false;
    App.prevTool = App.activeTool;
    App.activeTool = 'fill';
    App.tempTypeFill = true;
    if (App.brushPanel) App.brushPanel.build();
    if (App.statusEl) App.statusEl.textContent = 'Type Fill Mode (Shift+F to revert)';
  }
  App.buildTools();
};

})(window.RWEditor = window.RWEditor || {});
