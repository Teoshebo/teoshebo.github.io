(function (RW) {
  'use strict';
  const App = RW.App = RW.App || {};

  // Mirror preview is intentionally tiny: each preview canvas has at most
  // 64×64 pixels (≈16 KB RGBA), drawn directly from the existing map layers
  // without cloning the map or creating full-resolution offscreen canvases.
  const PREVIEW_MAX_SIDE = 64;
  const PREVIEW_DISPLAY_MAX = 124;

  const getEl = (id) => (App.el ? App.el(id) : document.getElementById(id));

  function fallbackColor(id, cache) {
    let c = cache.get(id);
    if (!c) {
      const hue = (Math.imul(Number(id) || 0, 59) >>> 0) % 360;
      c = 'hsl(' + hue + ',45%,45%)';
      cache.set(id, c);
    }
    return c;
  }

  // Returns the source cell (and mirror axis for TNS edge tiles) that ends up
  // in the target cell after App.mirrorMap(mode, ...). Mirrors only the
  // overwritten half, exactly like the real operation.
  function mirrorCell(mode, W, H, tx, ty) {
    const halfW = Math.floor(W / 2), halfH = Math.floor(H / 2);
    let sx = tx, sy = ty, hx = false, vy = false;
    if (mode === 'h') {
      if (tx >= W - halfW) { sx = W - 1 - tx; hx = true; }
    } else if (mode === 'h_inv') {
      if (tx < halfW) { sx = W - 1 - tx; hx = true; }
    } else if (mode === 'h_rev') {
      if (tx >= W - halfW) { sx = W - 1 - tx; sy = H - 1 - ty; hx = true; vy = true; }
    } else if (mode === 'v') {
      if (ty >= H - halfH) { sy = H - 1 - ty; vy = true; }
    } else if (mode === 'v_inv') {
      if (ty < halfH) { sy = H - 1 - ty; vy = true; }
    } else if (mode === 'v_rev') {
      if (ty >= H - halfH) { sx = W - 1 - tx; sy = H - 1 - ty; hx = true; vy = true; }
    } else if (mode === 'quad') {
      if (tx >= W - halfW) { sx = W - 1 - tx; hx = true; }
      if (ty >= H - halfH) { sy = H - 1 - ty; vy = true; }
    }
    return { sx, sy, axis: hx && vy ? 'xy' : hx ? 'x' : vy ? 'y' : null };
  }

  App.renderMirrorPreview = function (mode, selectedLayers) {
    const map = App.mapModel;
    const beforeCv = getEl('mirrorPreviewBefore');
    const afterCv = getEl('mirrorPreviewAfter');
    if (!map || !beforeCv || !afterCv) return null;
    const W = map.W, H = map.H;
    if (!W || !H) return null;

    const scale = Math.min(1, PREVIEW_MAX_SIDE / Math.max(W, H));
    const cols = Math.max(1, Math.round(W * scale));
    const rows = Math.max(1, Math.round(H * scale));
    const xs = new Int32Array(cols), ys = new Int32Array(rows);
    for (let px = 0; px < cols; px++) xs[px] = Math.min(W - 1, Math.floor((px + 0.5) * W / cols));
    for (let py = 0; py < rows; py++) ys[py] = Math.min(H - 1, Math.floor((py + 0.5) * H / rows));

    const selected = new Set(selectedLayers || []);
    const edgeMirrors = {};
    const getEdgeMirror = (axis) => {
      if (!edgeMirrors[axis]) {
        edgeMirrors[axis] = (typeof App.buildTnsMirrorMap === 'function')
          ? App.buildTnsMirrorMap(axis)
          : new Map();
      }
      return edgeMirrors[axis];
    };

    const tileCache = new Map();
    const fallbackCache = new Map();

    const drawTile = (g, id, px, py) => {
      let info = tileCache.get(id);
      if (info === undefined) {
        let item = null;
        if (typeof App.findTsForId === 'function' && map.tilesets) {
          const ts = App.findTsForId(map.tilesets, id);
          if (ts && ts.image) {
            const l = id - ts.firstgid;
            if (l >= 0 && l < (ts.tilecount || Infinity)) {
              item = {
                img: ts.image,
                sx: (l % ts.columns) * ts.tileW,
                sy: Math.floor(l / ts.columns) * ts.tileH,
                sw: ts.tileW,
                sh: ts.tileH
              };
            }
          }
        }
        info = item;
        tileCache.set(id, info);
      }
      if (info) {
        try {
          g.drawImage(info.img, info.sx, info.sy, info.sw, info.sh, px, py, 1, 1);
          return;
        } catch (_) { /* cross-origin or not ready — use a tiny flat color */ }
      }
      g.fillStyle = fallbackColor(id, fallbackCache);
      g.fillRect(px, py, 1, 1);
    };

    const drawPreview = (cv, mirrored) => {
      cv.width = cols; cv.height = rows;
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'low';
      g.fillStyle = '#0a0a0a';
      g.fillRect(0, 0, cols, rows);
      const order = map.layerOrder || Object.keys(map.layers || {});
      for (let li = 0; li < order.length; li++) {
        const ln = order[li];
        const data = map.layers[ln];
        if (!data) continue;
        const isSelected = mirrored && selected.has(ln);
        for (let py = 0; py < rows; py++) {
          const ty = ys[py];
          for (let px = 0; px < cols; px++) {
            const tx = xs[px];
            let sx = tx, sy = ty, axis = null;
            if (isSelected) {
              const cell = mirrorCell(mode, W, H, tx, ty);
              sx = cell.sx; sy = cell.sy; axis = cell.axis;
            }
            let id = data[sy * W + sx];
            if (!id) continue;
            if (axis) {
              const mapped = getEdgeMirror(axis).get(id);
              if (mapped) id = mapped;
            }
            drawTile(g, id, px, py);
          }
        }
      }
    };

    drawPreview(beforeCv, false);
    drawPreview(afterCv, true);

    const s = PREVIEW_DISPLAY_MAX / Math.max(cols, rows);
    const dw = Math.max(1, Math.round(cols * s));
    const dh = Math.max(1, Math.round(rows * s));
    beforeCv.style.width = dw + 'px'; beforeCv.style.height = dh + 'px';
    afterCv.style.width = dw + 'px'; afterCv.style.height = dh + 'px';

    const stats = { cols, rows, bytes: cols * rows * 4 * 2, layers: selected.size, mode };
    App.mirrorPreviewStats = stats;
    return stats;
  };

  function getSelectedLayers() {
    const list = getEl('mirrorLayers');
    if (!list) return [];
    return Array.from(list.querySelectorAll('input[type=checkbox]:checked')).map(cb => cb.value);
  }

  function buildMirrorLayers() {
    const list = getEl('mirrorLayers');
    if (!list) return;
    list.innerHTML = '';
    const map = App.mapModel;
    const order = (map && map.layerOrder) ? map.layerOrder : [];
    order.forEach((ln, idx) => {
      const lbl = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = ln;
      cb.checked = true;
      const span = document.createElement('span');
      span.textContent = ln + ' [' + idx + ']';
      lbl.append(cb, span);
      list.appendChild(lbl);
    });
  }

  function refreshPreviewFromControls() {
    const modeEl = getEl('mirrorMode');
    const layers = getSelectedLayers();
    const applyBtn = getEl('mirrorApply');
    if (applyBtn) applyBtn.disabled = layers.length === 0;
    App.renderMirrorPreview(modeEl ? modeEl.value : 'h', layers);
  }

  function clearPreviewCanvases() {
    ['mirrorPreviewBefore', 'mirrorPreviewAfter'].forEach((id) => {
      const cv = getEl(id);
      if (!cv) return;
      cv.width = 0; cv.height = 0;
      cv.style.width = ''; cv.style.height = '';
    });
  }

  App.openMirrorMenu = function (preferredMode) {
    if (!App.mapModel) {
      if (App.statusEl) App.statusEl.textContent = App.L('Open a map first', 'Сначала открой карту');
      return;
    }
    const dlg = getEl('mirrorDialog');
    if (!dlg) return;
    buildMirrorLayers();
    const modeEl = getEl('mirrorMode');
    if (modeEl) {
      const modes = Array.from(modeEl.options).map(o => o.value);
      modeEl.value = (preferredMode && modes.includes(preferredMode)) ? preferredMode : 'h';
    }
    refreshPreviewFromControls();
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute('open', '');
    }
  };

  App.closeMirrorMenu = function () {
    const dlg = getEl('mirrorDialog');
    if (dlg) {
      if (dlg.open && typeof dlg.close === 'function') dlg.close();
      else dlg.removeAttribute('open');
    }
    clearPreviewCanvases();
    App.mirrorPreviewStats = null;
  };

  function applyMirror() {
    const modeEl = getEl('mirrorMode');
    const mode = modeEl ? modeEl.value : 'h';
    const layers = getSelectedLayers();
    if (!layers.length) return;
    App.closeMirrorMenu();
    App.mirrorMap(mode, layers);
  }

  App.on('utilMirror', 'click', () => { App.closeUtilityModal(); App.openMirrorMenu(); });
  App.on('mirrorDialogClose', 'click', App.closeMirrorMenu);
  App.on('mirrorCancel', 'click', App.closeMirrorMenu);
  App.on('mirrorApply', 'click', applyMirror);
  App.on('mirrorMode', 'change', refreshPreviewFromControls);

  const layersEl = getEl('mirrorLayers');
  if (layersEl) layersEl.addEventListener('change', refreshPreviewFromControls);

  const dlg = getEl('mirrorDialog');
  if (dlg) {
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); App.closeMirrorMenu(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) App.closeMirrorMenu(); });
    dlg.addEventListener('close', () => { clearPreviewCanvases(); App.mirrorPreviewStats = null; });
  }
})(window.RWEditor = window.RWEditor || {});
