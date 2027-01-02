(function(RW){
'use strict';
const App = RW.App;

// Empty workspace actions mirror the approved top-bar actions.
App.on('welcomeNew', 'click', () => App.el('btnNew')?.click());
App.on('welcomeOpen', 'click', () => App.el('btnOpen')?.click());
App.on('welcomeMerge', 'click', () => App.doMerge());
App.on('welcomeDocs', 'click', () => App.el('btnDocs')?.click());
App.setMapUIState(false);

const UI_STATE_KEY = 'webtiled.uiState';
function loadUIState() { try { return JSON.parse(localStorage.getItem(UI_STATE_KEY) || '{}'); } catch (_) { return {}; } }
function saveUIState() {
  if (!App.bottomEl) return;
  try {
    localStorage.setItem(UI_STATE_KEY, JSON.stringify({
      height: parseInt(App.bottomEl.dataset.savedHeight || App.bottomEl.style.height || '340', 10) || 340,
      collapsed: App.bottomEl.classList.contains('collapsed'),
      atlases: !App.bottomEl.classList.contains('atlases-hidden'),
      types: !App.bottomEl.classList.contains('types-hidden'),
      generator: !!App.el('btnGenTab')?.classList.contains('active'),
      view3d: !!App.el('btnV3Tab')?.classList.contains('active'),
      brushSize: Math.max(1, Math.min(30, parseInt(App.brushSettings && App.brushSettings.size, 10) || 1)),
      brushShape: (App.brushSettings && ['square', 'circle', 'diamond'].includes(App.brushSettings.shape))
        ? App.brushSettings.shape : 'square'
    }));
  } catch (_) {}
}
App.onBrushSettingsChanged = saveUIState;

// ═══════════════════════════════════════════════
// MAP MODAL
// ═══════════════════════════════════════════════
App.openMapModal = function() {
  const m = App.el('mapModal');
  if (!m) return;
  const mob = App.el('mapNameMobile');
  if (mob && App.mapNameEl) mob.value = App.mapNameEl.value;
  m.classList.remove('hidden');
};
App.closeMapModal = function() {
  const m = App.el('mapModal');
  if (m) m.classList.add('hidden');
};

// ═══════════════════════════════════════════════
// UTILITY MODAL
// ═══════════════════════════════════════════════
App.openUtilityModal = function() {
  const m = App.el('utilityModal');
  if (!m) return;
  const uv = App.el('utilZoomVal');
  if (uv && App.renderer) uv.textContent = App.renderer.view.zoom.toFixed(2);

  m.classList.remove('hidden');
};
App.closeUtilityModal = function() {
  const m = App.el('utilityModal');
  if (m) m.classList.add('hidden');
};

// ═══════════════════════════════════════════════
// REFERENCE MODAL
// ═══════════════════════════════════════════════
App.openRefModal = function() {
  const m = App.el('refModal');
  if (!m) return;
  App.bindRefControls();
  const op = App.el('refOpacity');
  if (op) op.value = App.settings.reference.opacity;
  const opv = App.el('refOpacityVal');
  if (opv) opv.textContent = (+App.settings.reference.opacity).toFixed(2);
  const un = App.el('refUnderlay');
  if (un) un.checked = (App.settings.reference.mode === 'underlay');
  App.updateRefStatus();
  m.classList.remove('hidden');
};
App.closeRefModal = function() {
  const m = App.el('refModal');
  if (m) m.classList.add('hidden');
};

// ═══════════════════════════════════════════════
// RIGHT PANEL (mobile)
// ═══════════════════════════════════════════════
App.toggleRightPanel = function() {
  if (App.mobile.rightOpen) App.closeRightPanel();
  else App.openRightPanel();
};
App.openRightPanel = function() {
  const panel = App.el('rightPanel');
  const back = App.el('rightBackdrop');
  if (!panel || !back) return;
  panel.classList.add('open');
  back.classList.remove('hidden');
  void back.offsetWidth;
  back.classList.add('show');
  App.mobile.rightOpen = true;
};
App.closeRightPanel = function() {
  const panel = App.el('rightPanel');
  const back = App.el('rightBackdrop');
  if (!panel || !back) return;
  panel.classList.remove('open');
  back.classList.remove('show');
  App.mobile.rightOpen = false;
  setTimeout(() => {
    if (!App.mobile.rightOpen) back.classList.add('hidden');
  }, 250);
};

// ═══════════════════════════════════════════════
// BOTTOM PANEL (mobile)
// ═══════════════════════════════════════════════
App.openBottomMobile = function() {
  const b = App.el('bottom');
  const bar = App.el('mobileBottomBar');
  if (!b) return;
  b.classList.add('mobile-open');
  b.classList.remove('collapsed');
  if (bar) bar.classList.add('hidden');
  App.mobile.bottomOpen = true;
  if (App.renderer) setTimeout(() => App.renderer.resize(), 240);
};
App.closeBottomMobile = function() {
  const b = App.el('bottom');
  const bar = App.el('mobileBottomBar');
  if (!b) return;
  b.classList.remove('mobile-open');
  if (bar) bar.classList.remove('hidden');
  App.mobile.bottomOpen = false;
  if (App.renderer) setTimeout(() => App.renderer.resize(), 240);
};

// ═══════════════════════════════════════════════
// MOBILE SETUP
// ═══════════════════════════════════════════════
App.setupMobileUI = function() {
  App.updateMobileBrushBtn();

  App.on('btnMobileBrush', 'click', App.openToolPicker);
  App.on('btnMobileMap', 'click', App.openMapModal);
  App.on('btnMobileUtility', 'click', App.openUtilityModal);
  App.on('btnMobileRightPanel', 'click', App.toggleRightPanel);
  App.on('btnMobileFullscreen', 'click', App.toggleFullscreen);
  App.on('utilFullscreen', 'click', () => { App.closeUtilityModal(); App.toggleFullscreen(); });

  App.on('toolPickerClose', 'click', App.closeToolPicker);
  App.on('mapModalClose', 'click', App.closeMapModal);
  App.on('utilityModalClose', 'click', App.closeUtilityModal);
  App.on('refClose', 'click', App.closeRefModal);

  App.on('mapNewBtn', 'click', () => { App.closeMapModal(); App.loadNewMap(); });
  App.on('mapOpenBtn', 'click', () => { App.closeMapModal(); const f = App.el('fileInput'); if (f) f.click(); });
  App.on('mapSaveBtn', 'click', () => { App.closeMapModal(); App.openSaveDialog(); });
  App.on('mapResizeBtn', 'click', () => { App.closeMapModal(); App.doResize(); });
  App.on('mapMergeBtn', 'click', () => { App.closeMapModal(); App.doMerge(); });

  App.on('utilExportClean', 'click', () => { App.closeUtilityModal(); App.requestExportClean(); });
  App.on('exportConfirmClose', 'click', App.closeExportConfirm);
  App.on('exportConfirmCancel', 'click', App.closeExportConfirm);
  App.on('exportConfirmOk', 'click', () => { App.closeExportConfirm(); App.saveMapNow(); });
  App.on('saveDialogClose', 'click', App.closeSaveDialog);
  App.on('saveAsRwmodBtn', 'click', () => { App.closeSaveDialog(); App.exportMapProject(); });
  App.on('saveAsTmxBtn', 'click', () => { App.closeSaveDialog(); App.saveMapTmx(); });
  App.on('saveAsPngBtn', 'click', () => { App.closeSaveDialog(); App.exportMapPNG(); });
  App.on('utilFit', 'click', () => { App.doFit(); App.closeUtilityModal(); });
  App.on('utilReset', 'click', () => { App.doReset(); App.closeUtilityModal(); });
  App.on('utilRef', 'click', () => { App.closeUtilityModal(); App.openRefModal(); });
  App.on('utilResize', 'click', () => { App.closeUtilityModal(); App.doResize(); });

  const tpModal = App.el('toolPickerModal');
  if (tpModal) tpModal.addEventListener('click', (e) => { if (e.target === tpModal) App.closeToolPicker(); });
  const mm = App.el('mapModal');
  if (mm) mm.addEventListener('click', (e) => { if (e.target === mm) App.closeMapModal(); });
  const um = App.el('utilityModal');
  if (um) um.addEventListener('click', (e) => { if (e.target === um) App.closeUtilityModal(); });
  const ecm = App.el('exportConfirmModal');
  if (ecm) ecm.addEventListener('click', (e) => { if (e.target === ecm) App.closeExportConfirm(); });
  const sdm = App.el('saveDialogModal');
  if (sdm) sdm.addEventListener('click', (e) => { if (e.target === sdm) App.closeSaveDialog(); });
  const rm = App.el('refModal');
  if (rm) rm.addEventListener('click', (e) => { if (e.target === rm) App.closeRefModal(); });

  App.on('rightPanelClose', 'click', App.closeRightPanel);
  App.on('rightBackdrop', 'click', App.closeRightPanel);

  App.on('btnMobileBottom', 'click', App.openBottomMobile);
  App.on('btnMobileBottomOpen', 'click', App.openBottomMobile);

  const toggleBtn = App.el('btnToggleBottom');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      if (App.mobile.isMobile() && App.mobile.bottomOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        App.closeBottomMobile();
      }
    }, true);
  }

  window.addEventListener('resize', () => {
    if (!App.mobile.isMobile()) {
      App.closeRightPanel();
      const b = App.el('bottom');
      if (b) b.classList.remove('mobile-open');
      const bar = App.el('mobileBottomBar');
      if (bar) bar.classList.remove('hidden');
      App.mobile.bottomOpen = false;
    }
  });
};

// ═══════════════════════════════════════════════
// [Patch 0.7.2] ФУНКЦИИ WALL CREATOR (ACCEPT)
// ═══════════════════════════════════════════════
App.updateAcceptWallsVisibility = function() {
  const btn = App.el('btnAcceptWalls');
  if (!btn) return;
  
  // Кнопка видна ТОЛЬКО если выбран инструмент Terrain И есть необработанные изменения
  if (App.activeTool === 'terrain' && App.pendingVoidChanges && App.pendingVoidChanges.length > 0) {
    btn.style.display = 'block';
    btn.classList.remove('hidden');
  } else {
    btn.style.display = 'none';
    btn.classList.add('hidden');
  }
};

App.on('btnAcceptWalls', 'click', () => {
  if (!App.pendingVoidChanges || !App.pendingVoidChanges.length) return;
  
  const map = App.mapModel;
  const groundData = map.layers.Ground;
  
  // 1. Возвращаем Ground в исходное состояние
  for (const c of App.pendingVoidChanges) {
    groundData[c.idx] = c.before;
    const x = c.idx % map.W;
    const y = Math.floor(c.idx / map.W);
    App.renderer.invalidateCell(x, y);
  }
  
  // 2. Формируем нормальный Undo-стек для этого действия
  // Чтобы можно было отменить через Ctrl+Z
  map.undoStack.push({ layer: 'Ground', changes: App.pendingVoidChanges });
  if (map.undoStack.length > 50) map.undoStack.shift();
  map.redoStack.length = 0;
  
  // 3. Очищаем и скрываем
  App.pendingVoidChanges = [];
  App.updateAcceptWallsVisibility();
  App.renderer.render();
  
  if (App.statusEl) App.statusEl.textContent = 'Wall Creator: стены применены (Ground очищен)';
});

// ═══════════════════════════════════════════════
// [Patch 04.0] ЕДИНЫЙ КОНТРОЛЛЕР ВКЛАДОК
// ═══════════════════════════════════════════════
App.updateBottomTabs = function(tabId) {
  const isMobile = App.mobile.isMobile();
  const bottomEl = App.bottomEl;
  if (!bottomEl) return;

  // Generator — самостоятельное рабочее окно; он не делит нижнюю панель
  // с ATLASES и TYPES.
  if (tabId === 'btnGenTab') { App.openGeneratorWindow(); return; }

  const allTabs = ['btnAtlasesTab', 'btnTypesTab', 'btnV3Tab'];
  const tabEl = App.el(tabId);
  if (!tabEl) return;

  const isActive = !tabEl.classList.contains('active');
  tabEl.classList.toggle('active', isActive);

  if (isMobile) {
    if (isActive) {
      for (const t of allTabs) {
        if (t !== tabId) {
          const el = App.el(t);
          if (el) el.classList.remove('active');
        }
      }
      bottomEl.classList.add('atlases-hidden');
      bottomEl.classList.add('types-hidden');
      const genB = App.el('hmGenBody'); if (genB) genB.classList.add('hidden');
      const v3B = App.el('hmV3Body'); if (v3B) v3B.classList.add('hidden');

      if (tabId === 'btnAtlasesTab') {
        bottomEl.classList.remove('atlases-hidden');
        if (App.tilesetTabs) App.tilesetTabs.build();
      }
      if (tabId === 'btnTypesTab') {
        bottomEl.classList.remove('types-hidden');
        if (App.typesPanel) App.typesPanel.build();
      }
      if (tabId === 'btnGenTab' && genB) genB.classList.remove('hidden');
      if (tabId === 'btnV3Tab' && v3B) v3B.classList.remove('hidden');
    } else {
      if (tabId === 'btnAtlasesTab') bottomEl.classList.add('atlases-hidden');
      if (tabId === 'btnTypesTab') bottomEl.classList.add('types-hidden');
      if (tabId === 'btnGenTab') { const genB = App.el('hmGenBody'); if (genB) genB.classList.add('hidden'); }
      if (tabId === 'btnV3Tab') { const v3B = App.el('hmV3Body'); if (v3B) v3B.classList.add('hidden'); }
    }
  } else {
    if (tabId === 'btnAtlasesTab') {
      bottomEl.classList.toggle('atlases-hidden', !isActive);
      if (isActive && App.tilesetTabs) App.tilesetTabs.build();
    }
    if (tabId === 'btnTypesTab') {
      bottomEl.classList.toggle('types-hidden', !isActive);
      if (isActive && App.typesPanel) App.typesPanel.build();
    }
    if (tabId === 'btnGenTab') {
      const genB = App.el('hmGenBody'); if (genB) genB.classList.toggle('hidden', !isActive);
    }
    if (tabId === 'btnV3Tab') {
      const v3B = App.el('hmV3Body'); if (v3B) v3B.classList.toggle('hidden', !isActive);
    }
  }
  saveUIState();
};

App.on('btnAtlasesTab', 'click', () => App.updateBottomTabs('btnAtlasesTab'));
App.on('btnTypesTab', 'click', () => App.updateBottomTabs('btnTypesTab'));
App.on('btnGenTab', 'click', () => App.updateBottomTabs('btnGenTab'));
App.on('btnV3Tab', 'click', () => App.updateBottomTabs('btnV3Tab'));

App.openGeneratorWindow = function() {
  const body = App.el('hmGenBody');
  if (!body) return;
  let modal = App.el('generatorModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'generatorModal';
    modal.className = 'generator-modal hidden';
    modal.innerHTML = '<div class="generator-dialog"><div class="generator-header"><b>GENERATOR</b><button type="button" title="' + App.L('Close', 'Закрыть') + '">×</button></div><div class="generator-content"></div></div>';
    document.body.appendChild(modal);
    const close = () => {
      modal.classList.add('hidden');
      body.classList.add('hidden');
      const home = App.el('bottomBody');
      if (home && body.parentElement !== home) home.appendChild(body);
      const tab = App.el('btnGenTab'); if (tab) tab.classList.remove('active');
    };
    modal.querySelector('button').onclick = close;
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
  }
  const content = modal.querySelector('.generator-content');
  if (body.parentElement !== content) content.appendChild(body);
  body.classList.remove('hidden');
  modal.classList.remove('hidden');
  const tab = App.el('btnGenTab'); if (tab) tab.classList.add('active');
};

// ─── Collapse / expand / drag bottom (smooth) ───
const BOTTOM_COLLAPSED_H = 34;
const BOTTOM_DEFAULT_H = 340;
const BOTTOM_MIN_DRAG_H = 120;
const BOTTOM_COLLAPSE_SNAP = 72;

function bottomMaxHeight() {
  return Math.max(BOTTOM_MIN_DRAG_H, window.innerHeight - 120);
}
function clampBottomHeight(h) {
  return Math.max(BOTTOM_COLLAPSED_H, Math.min(bottomMaxHeight(), h));
}

let bottomResizeRaf = 0;
// Canvas size follows the animated panel, so the map keeps rendering at the
// right size on every frame of the collapse/expand transition.
App.animateBottomResize = function(duration) {
  if (!App.renderer) return;
  if (bottomResizeRaf) cancelAnimationFrame(bottomResizeRaf);
  bottomResizeRaf = 0;
  const end = performance.now() + (duration || 300);
  const tick = () => {
    bottomResizeRaf = 0;
    if (App.renderer) App.renderer.resize();
    if (performance.now() < end) bottomResizeRaf = requestAnimationFrame(tick);
  };
  bottomResizeRaf = requestAnimationFrame(tick);
};

App.isBottomCollapsed = function() {
  return !!(App.bottomEl && App.bottomEl.classList.contains('collapsed'));
};

// Toggle button action: collapse the panel all the way down to the tab bar,
// remembering the previous height; the second press restores that height.
App.setBottomCollapsed = function(collapsed, silent) {
  const el = App.bottomEl;
  if (!el) return;
  const btn = App.el('btnToggleBottom');
  el.classList.remove('no-transition');
  if (collapsed) {
    const curH = el.getBoundingClientRect().height;
    if (!el.classList.contains('collapsed') && curH > BOTTOM_COLLAPSED_H + 1) {
      el.dataset.savedHeight = String(Math.round(curH));
    }
    el.classList.add('collapsed');
    el.style.height = BOTTOM_COLLAPSED_H + 'px';
    if (btn) btn.textContent = '▲';
  } else {
    const saved = parseInt(el.dataset.savedHeight || '0', 10);
    const h = clampBottomHeight(saved > BOTTOM_COLLAPSED_H + 1 ? saved : BOTTOM_DEFAULT_H);
    el.classList.remove('collapsed');
    el.style.height = h + 'px';
    if (btn) btn.textContent = '▼';
  }
  App.animateBottomResize(320);
  if (!silent) saveUIState();
};

App.on('btnToggleBottom', 'click', () => {
  if (!App.bottomEl || App.mobile.isMobile()) return;
  App.setBottomCollapsed(!App.isBottomCollapsed());
});

(function setupBottomResize() {
  const el = App.bottomEl, grab = App.bottomGrabberEl;
  if (!grab || !el) return;
  let dragging = false, pointerId = null, moved = false;
  let startY = 0, startH = 0, lastH = 0, expandedBefore = 0;

  const finishDrag = (e) => {
    if (!dragging) return;
    if (e && e.pointerId != null && e.pointerId !== pointerId) return;
    dragging = false;
    if (pointerId != null) {
      try { grab.releasePointerCapture(pointerId); } catch (_) {}
    }
    pointerId = null;
    grab.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    if (!moved) { el.classList.remove('no-transition'); return; }
    el.classList.remove('no-transition');
    const btn = App.el('btnToggleBottom');
    if (lastH <= BOTTOM_COLLAPSE_SNAP) {
      // Dragged all the way down: finish with a smooth collapse to the tab bar.
      el.classList.add('collapsed');
      el.style.height = BOTTOM_COLLAPSED_H + 'px';
      if (expandedBefore > BOTTOM_COLLAPSED_H + 1) {
        el.dataset.savedHeight = String(Math.round(expandedBefore));
      }
      if (btn) btn.textContent = '▲';
    } else {
      const h = Math.max(BOTTOM_MIN_DRAG_H, Math.min(bottomMaxHeight(), lastH));
      el.classList.remove('collapsed');
      el.style.height = h + 'px';
      el.dataset.savedHeight = String(Math.round(h));
      if (btn) btn.textContent = '▼';
    }
    App.animateBottomResize(320);
    saveUIState();
  };

  grab.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    moved = false;
    pointerId = e.pointerId;
    startY = e.clientY;
    startH = el.getBoundingClientRect().height;
    lastH = startH;
    expandedBefore = el.classList.contains('collapsed')
      ? (parseInt(el.dataset.savedHeight || '0', 10) || BOTTOM_DEFAULT_H)
      : startH;
    try { grab.setPointerCapture(pointerId); } catch (_) {}
    el.classList.add('no-transition');
    grab.classList.add('dragging');
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const dy = startY - e.clientY; // positive when moving up
    if (!moved) {
      if (Math.abs(dy) < 3) return;
      moved = true;
    }
    lastH = Math.max(BOTTOM_COLLAPSED_H, Math.min(bottomMaxHeight(), startH + dy));
    // Pulling up from the collapsed bar brings the body back immediately.
    if (lastH > BOTTOM_COLLAPSED_H + 1 && el.classList.contains('collapsed')) {
      el.classList.remove('collapsed');
      const btn = App.el('btnToggleBottom');
      if (btn) btn.textContent = '▼';
    }
    el.style.height = lastH + 'px';
    if (App.renderer) App.renderer.resize();
  });
  window.addEventListener('pointerup', finishDrag);
  window.addEventListener('pointercancel', finishDrag);

  el.addEventListener('transitionend', (e) => {
    if (e.target !== el || e.propertyName !== 'height') return;
    if (App.renderer) App.renderer.resize();
    if (!el.classList.contains('no-transition')) saveUIState();
  });
})();

// Restore panel configuration after all static elements have been bound.
(() => {
  const state = loadUIState();
  // Restore brush Size / Shape along with the panel layout.
  if (App.brushSettings) {
    const bs = parseInt(state.brushSize, 10);
    App.brushSettings.size = Number.isFinite(bs) ? Math.max(1, Math.min(30, bs)) : 1;
    if (['square', 'circle', 'diamond'].includes(state.brushShape)) App.brushSettings.shape = state.brushShape;
  }
  if (!App.bottomEl) return;
  const el = App.bottomEl;
  el.classList.add('no-transition');
  const savedH = parseInt(state.height, 10);
  if (savedH > BOTTOM_COLLAPSED_H) {
    const h = clampBottomHeight(savedH);
    el.style.height = h + 'px';
    el.dataset.savedHeight = String(h);
  }
  if (state.collapsed) {
    el.classList.add('collapsed');
    el.style.height = BOTTOM_COLLAPSED_H + 'px';
    const b = App.el('btnToggleBottom'); if (b) b.textContent = '▲';
  }
  const pairs = [['btnAtlasesTab', 'atlases', 'atlases-hidden'], ['btnTypesTab', 'types', 'types-hidden']];
  for (const [id, prop, hidden] of pairs) {
    const elTab = App.el(id); if (!elTab || state[prop] == null) continue;
    elTab.classList.toggle('active', !!state[prop]);
    el.classList.toggle(hidden, !state[prop]);
  }
  // Suppress the transition for the initial layout, then re-enable it.
  void el.offsetHeight;
  requestAnimationFrame(() => el.classList.remove('no-transition'));
})();

App.doFit = function() {
  if (App.renderer) { App.renderer.fitView(); App.updateZoomLabels(); }
};
App.doReset = function() {
  if (App.renderer) { App.renderer.resetView(); App.updateZoomLabels(); }
};
App.on('btnFit', 'click', App.doFit);
App.on('btnReset', 'click', App.doReset);

// ═══════════════════════════════════════════════
// ICONS FALLBACK
// ═══════════════════════════════════════════════
App.setupTopbarIcons = function() {
  document.querySelectorAll('#topbar img.btn-ic').forEach(img => {
    img.addEventListener('error', () => {
      const emo = img.dataset.emoji || '';
      if (!emo) { img.remove(); return; }
      const s = document.createElement('span');
      s.className = 'btn-emoji';
      s.textContent = emo;
      img.replaceWith(s);
    }, { once: true });
  });
};

// ═══════════════════════════════════════════════
// BOTTOM TAB AUTO-SWITCH (при выборе инструмента)
// ═══════════════════════════════════════════════
const TOOL_TO_TAB = {
  brush:   'btnAtlasesTab',
  classic: 'btnAtlasesTab',
  eraser:  'btnAtlasesTab',
  rect:    'btnAtlasesTab',
  fill:    'btnAtlasesTab',
  picker:  'btnAtlasesTab',
  terrain: 'btnTypesTab'
};

App.autoSwitchBottomTabForTool = function(toolId) {
  const tabId = TOOL_TO_TAB[toolId];
  if (!tabId) return;

  if (App.bottomEl && App.bottomEl.classList.contains('collapsed')) {
    const tg = App.el('btnToggleBottom');
    if (tg) tg.click();
  }

  const target = App.el(tabId);
  if (!target) return;
  if (target.classList.contains('active')) return;
  target.click();
};

// ═══════════════════════════════════════════════
// MISC BINDS
// ═══════════════════════════════════════════════
App.on('btnUndo', 'click', App.doUndo);
App.on('btnRedo', 'click', App.doRedo);
App.on('btnOpen', 'click', () => { const f = App.el('fileInput'); if (f) f.click(); });
App.on('btnSaveProject', 'click', App.openSaveDialog);
App.on('btnNew', 'click', App.loadNewMap);
App.on('btnMerge', 'click', App.doMerge);
App.on('btnUtilsTop', 'click', App.openUtilityModal);
App.on('btnAddEmpty', 'click', App.addEmptyToBrush);
App.on('btnFlood', 'click', App.runFloodDominant);
App.on('btnClearBrush', 'click', () => {
  App.brushGroup = [];
  if (App.brushPanel) App.brushPanel.build();
  if (App.tilesetTabs) App.tilesetTabs.refreshSelection();
});
if (App.mapNameEl) {
  App.mapNameEl.addEventListener('input', () => {
    const m = App.el('mapNameMobile');
    if (m) m.value = App.mapNameEl.value;
  });
}
App.on('btnPickCancel', 'click', () => App.endPick());
App.on('btnWarnClose', 'click', () => {
  if (App.warnBannerEl) App.warnBannerEl.classList.add('hidden');
});

// ═══════════════════════════════════════════════
// GUIDES PANEL UI
// ═══════════════════════════════════════════════
App.showGuidesPanel = function() {
  const p = App.el('guidesPanel');
  if (p) p.style.display = 'block';
  App.renderGuidesList();
};

App.hideGuidesPanel = function() {
  const p = App.el('guidesPanel');
  if (p) p.style.display = 'none';
};

App.setGuideMode = function(mode) {
  App.guideMode = mode;
  const btnC = App.el('btnGuideModeCreate');
  const btnS = App.el('btnGuideModeSelect');
  if (btnC) {
    const isActive = mode === 'create';
    btnC.classList.toggle('active', isActive);
    btnC.style.background = isActive ? '#3a2050' : '#222';
    btnC.style.color = isActive ? '#e8f' : '#888';
    btnC.style.borderColor = isActive ? '#c8f' : '#444';
  }
  if (btnS) {
    const isActive = mode === 'select';
    btnS.classList.toggle('active', isActive);
    btnS.style.background = isActive ? '#3a2050' : '#222';
    btnS.style.color = isActive ? '#e8f' : '#888';
    btnS.style.borderColor = isActive ? '#c8f' : '#444';
  }
  if (mode === 'select') {
    App.guideDrawStart = null;
    App.guideDrawCurrent = null;
  }
  if (App.statusEl) App.statusEl.textContent = App.L('Guide mode: ', 'Режим направляющих: ') +
    App.L(mode === 'create' ? 'create' : 'select', mode === 'create' ? 'создание' : 'выбор');
};

App.setGuideType = function(type) {
  App.activeGuideType = type;
  document.querySelectorAll('.guide-type-btn').forEach(btn => {
    const isActive = btn.dataset.type === type;
    btn.classList.toggle('active', isActive);
    btn.style.background = isActive ? '#3a2050' : '#222';
    btn.style.color = isActive ? '#e8f' : '#888';
    btn.style.borderColor = isActive ? '#c8f' : '#444';
  });
};

App.renderGuidesList = function() {
  const list = App.el('guidesList');
  if (!list) return;
  list.innerHTML = '';
  if (!App.helpers || !App.helpers.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'color:#555;font-size:10px;padding:6px;text-align:center';
    empty.textContent = '— нет —';
    list.appendChild(empty);
    return;
  }
  App.helpers.forEach((h, i) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;align-items:center;padding:3px 6px;background:#0e0e0e;border:1px solid #2a2a2a;border-radius:3px;margin-bottom:3px';
    if (i === App.selectedGuideIdx) {
      row.style.borderColor = '#fff';
      row.style.background = '#2a2a2a';
    }

    const label = document.createElement('span');
    label.style.cssText = 'flex:1;font-size:10px;color:#0ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer';
    let text = h.type.toUpperCase();
    if (h.type === 'line') text += ' [' + h.x1 + ',' + h.y1 + ']→[' + h.x2 + ',' + h.y2 + ']';
    else if (h.type === 'rect') text += ' [' + h.x + ',' + h.y + ' ' + h.w + '×' + h.h + ']';
    else if (h.type === 'circle') text += ' [' + h.x + ',' + h.y + ' r=' + (h.w / 2).toFixed(1) + ']';
    else if (h.type === 'point') text += ' [' + h.x + ',' + h.y + ']';
    label.textContent = text;
    label.title = text;
    label.addEventListener('click', () => {
      App.selectedGuideIdx = (App.selectedGuideIdx === i) ? -1 : i;
      App.renderGuidesList();
      if (App.renderer) App.renderer.render();
    });
    row.appendChild(label);

    const del = document.createElement('button');
    del.textContent = '×';
    del.title = 'Удалить';
    del.style.cssText = 'background:transparent;border:0;color:#f88;cursor:pointer;font-size:14px;padding:0 4px;font-family:inherit;line-height:1';
    del.addEventListener('click', () => App.removeGuide(i));
    row.appendChild(del);

    list.appendChild(row);
  });
};

App.removeGuide = function(idx) {
  if (idx >= 0 && idx < App.helpers.length) {
    App.helpers.splice(idx, 1);
    if (App.selectedGuideIdx === idx) App.selectedGuideIdx = -1;
    else if (App.selectedGuideIdx > idx) App.selectedGuideIdx--;
    if (typeof App.renderGuidesList === 'function') App.renderGuidesList();
    if (App.renderer) App.renderer.render();
  }
};

App.clearGuides = function() {
  App.helpers = [];
  App.selectedGuideIdx = -1;
  if (typeof App.renderGuidesList === 'function') App.renderGuidesList();
  if (App.renderer) App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'All guides cleared';
};

App.on('btnClearGuides', 'click', () => {
  if (!App.helpers || !App.helpers.length) return;
  if (confirm(App.L('Delete all guides?', 'Удалить все guides?'))) App.clearGuides();
});

document.querySelectorAll('.guide-type-btn').forEach(btn => {
  btn.addEventListener('click', () => App.setGuideType(btn.dataset.type));
});

App.on('btnGuideModeCreate', 'click', () => App.setGuideMode('create'));
App.on('btnGuideModeSelect', 'click', () => App.setGuideMode('select'));

App.on('symH',  'change', (e) => { App.guideSymmetry.h  = e.target.checked; });
App.on('symV',  'change', (e) => { App.guideSymmetry.v  = e.target.checked; });
App.on('symD',  'change', (e) => { App.guideSymmetry.d  = e.target.checked; });
App.on('symAD', 'change', (e) => { App.guideSymmetry.ad = e.target.checked; });

// ═══════════════════════════════════════════════
// LANGUAGE REFRESH [v0.8]
// Rebuild every dynamically generated surface so the switch is
// complete and immediate (no stale English/Russian labels).
// ═══════════════════════════════════════════════
App.refreshLanguageUI = function() {
  if (typeof App.refreshStatusLog === 'function') App.refreshStatusLog();
  if (typeof App.refreshLogChat === 'function') App.refreshLogChat();
  if (typeof App.buildTools === 'function') App.buildTools();
  if (typeof App.updateMobileBrushBtn === 'function') App.updateMobileBrushBtn();
  if (App.layersPanel && typeof App.layersPanel.build === 'function') App.layersPanel.build();
  if (App.brushPanel && typeof App.brushPanel.build === 'function') App.brushPanel.build();
  if (App.tilesetTabs && typeof App.tilesetTabs.build === 'function') App.tilesetTabs.build();
  if (App.typesPanel && typeof App.typesPanel.build === 'function') App.typesPanel.build();
  if (typeof App.renderStructuresPanel === 'function') App.renderStructuresPanel();
  if (typeof App.renderGuidesList === 'function') App.renderGuidesList();
  if (typeof App.updateRefStatus === 'function') App.updateRefStatus();
  if (typeof App.updateFullscreenBtn === 'function') App.updateFullscreenBtn();
  if (typeof App.atlasRefreshLanguage === 'function') App.atlasRefreshLanguage();
  if (typeof App.miniTnsRefreshLanguage === 'function') App.miniTnsRefreshLanguage();
  if (typeof App.mergeRefreshLanguage === 'function') App.mergeRefreshLanguage();
  if (typeof App.hmRefreshLanguage === 'function') App.hmRefreshLanguage();
  if (RW.HMApp && typeof RW.HMApp.refreshLanguage === 'function') RW.HMApp.refreshLanguage();
  // Several legacy builders still create plain text nodes. Apply the
  // bilingual bridge after all builders have completed their DOM updates.
  if (typeof App.localizeLegacyUI === 'function') App.localizeLegacyUI();
};

// ═══════════════════════════════════════════════
// BOOT
// ═══════════════════════════════════════════════
App.boot = function() {
  if (App.settings.activeTool) App.activeTool = App.settings.activeTool;
  if (App.wrap) App.wrap.style.background = App.settings.canvasBg || '#0a0a0a';
  App.applyAtlasBg(App.settings.atlasBg);
  RW.I18N.apply();
  if (typeof App.observeLegacyI18N === 'function') App.observeLegacyI18N();
  App.buildTools();
  if (typeof App.renderStructuresPanel === 'function') App.renderStructuresPanel();
  if (App.activeTool === 'select' && typeof App.showStructuresPanel === 'function') App.showStructuresPanel();
  App.setupTopbarIcons();
  App.setupMobileUI();
  App.bindRefControls();
  App.tryRestoreReference();
  App.setGuideType(App.activeGuideType || 'line');
  App.setGuideMode(App.guideMode || 'create');
  App.renderGuidesList();
  // Восстановление карты, открытой в прошлый раз (автосохранение в localStorage).
  if (typeof App.tryRestoreAutosave === 'function') {
    App.tryRestoreAutosave().catch(err => console.warn('Autosave restore failed:', err));
  }
};

window.addEventListener('DOMContentLoaded', App.boot);

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  setTimeout(App.boot, 0);
}

})(window.RWEditor = window.RWEditor || {});
