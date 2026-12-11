(function(RW){
'use strict';

const CHUNK = 32;

class Renderer {
  constructor(canvas, getMap) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.getMap = getMap;
    this.wrap = canvas.parentElement;

    this.view = { x: 0, y: 0, zoom: 1 };
    this.chunkCache = new Map();

    this.layerVisibility = {};
    this.soloLayer = null;

    this.hoverTile = null;
    this.rectStart = null;
    this.rectCurrent = null;
    this.showGrid = true;

    this.showMarkers = false;
    this.markerScale = 1;
    this.getMarkers = null;

    this.referenceImage = null;
    this.referenceOpacity = 0.5;
    this.referenceMode = 'overlay';

    this.targetFps = 0;
    this._lastRenderTime = 0;
    this._renderTimeout = null;

    this.bgColor = '#0a0a0a';

    this._fps = { frames: 0, last: performance.now() };
    this.onFps = null;

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  setBg(color) { this.bgColor = color || '#0a0a0a'; this.render(); }
  setReference(img) { this.referenceImage = img || null; this.render(); }
  setReferenceOpacity(v) { this.referenceOpacity = Math.max(0, Math.min(1, v)); this.render(); }
  setReferenceMode(mode) { this.referenceMode = (mode === 'underlay') ? 'underlay' : 'overlay'; this.render(); }

  isLayerVisible(name) {
    if (this.soloLayer) return name === this.soloLayer;
    return this.layerVisibility[name] !== false;
  }

  setLayerVisibility(name, v) { this.layerVisibility[name] = v; this.invalidate(); }
  setSolo(name) { this.soloLayer = name; this.invalidate(); }
  invalidate() { this.chunkCache.clear(); }
  invalidateCell(tx, ty) {
    const cx = Math.floor(tx / CHUNK);
    const cy = Math.floor(ty / CHUNK);
    this.chunkCache.delete(cx + ',' + cy);
  }
  invalidateRange(x0, y0, x1, y1) {
    const cx0 = Math.floor(Math.min(x0, x1) / CHUNK);
    const cx1 = Math.floor(Math.max(x0, x1) / CHUNK);
    const cy0 = Math.floor(Math.min(y0, y1) / CHUNK);
    const cy1 = Math.floor(Math.max(y0, y1) / CHUNK);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++)
        this.chunkCache.delete(cx + ',' + cy);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = this.wrap.getBoundingClientRect();
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
    this.cv.style.width = r.width + 'px';
    this.cv.style.height = r.height + 'px';
    this.render();
  }

  fitView() {
    const map = this.getMap();
    if (!map) return;
    const r = this.wrap.getBoundingClientRect();
    const mapW = map.W * map.tw;
    const mapH = map.H * map.th;
    const z = Math.min(r.width / mapW, r.height / mapH) * 0.95;
    this.view.zoom = Math.max(0.02, Math.min(8, z));
    this.view.x = (r.width - mapW * this.view.zoom) / 2;
    this.view.y = (r.height - mapH * this.view.zoom) / 2;
    this.render();
  }

  resetView() {
    const map = this.getMap();
    if (!map) return;
    const r = this.wrap.getBoundingClientRect();
    this.view.zoom = 1;
    this.view.x = (r.width - map.W * map.tw) / 2;
    this.view.y = (r.height - map.H * map.th) / 2;
    this.render();
  }

  zoomAt(mx, my, factor) {
    const nz = Math.max(0.02, Math.min(16, this.view.zoom * factor));
    const k = nz / this.view.zoom;
    this.view.x = mx - (mx - this.view.x) * k;
    this.view.y = my - (my - this.view.y) * k;
    this.view.zoom = nz;
    this.render();
  }

  screenToTile(clientX, clientY) {
    const r = this.wrap.getBoundingClientRect();
    const map = this.getMap();
    if (!map) return { tx: 0, ty: 0 };
    const px = (clientX - r.left - this.view.x) / this.view.zoom;
    const py = (clientY - r.top - this.view.y) / this.view.zoom;
    return { tx: Math.floor(px / map.tw), ty: Math.floor(py / map.th) };
  }

  findTileset(id) {
    const map = this.getMap();
    let found = null;
    for (const ts of map.tilesets) { if (id >= ts.firstgid) found = ts; else break; }
    return found;
  }

  drawTileTo(g, x, y, tileID, tw, th) {
    const ts = this.findTileset(tileID);
    if (!ts || !ts.image) return;
    const localID = tileID - ts.firstgid;
    const col = localID % ts.columns;
    const row = Math.floor(localID / ts.columns);
    g.drawImage(ts.image,
      col * ts.tileW, row * ts.tileH, ts.tileW, ts.tileH,
      x * tw, y * th, tw, th);
  }

  getChunk(cx, cy) {
    const key = cx + ',' + cy;
    let c = this.chunkCache.get(key);
    if (c) return c;
    const map = this.getMap();
    const cw = Math.min(CHUNK, map.W - cx * CHUNK);
    const ch = Math.min(CHUNK, map.H - cy * CHUNK);
    c = document.createElement('canvas');
    c.width = cw * map.tw;
    c.height = ch * map.th;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const baseX = cx * CHUNK;
    const baseY = cy * CHUNK;
    for (const name of map.layerOrder) {
      if (!this.isLayerVisible(name)) continue;
      const data = map.layers[name];
      for (let y = 0; y < ch; y++) {
        const rowOff = (baseY + y) * map.W;
        for (let x = 0; x < cw; x++) {
          const id = data[rowOff + baseX + x];
          if (id) this.drawTileTo(g, x, y, id, map.tw, map.th);
        }
      }
    }
    this.chunkCache.set(key, c);
    return c;
  }

  _drawReference(ctx, map) {
    if (!this.referenceImage) return;
    const w = map.W * map.tw;
    const h = map.H * map.th;
    ctx.save();
    ctx.globalAlpha = this.referenceOpacity;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.referenceImage, 0, 0, w, h);
    ctx.restore();
  }

  render() {
    const now = performance.now();
    if (this.targetFps > 0 && this.targetFps < 999) {
      const interval = 1000 / this.targetFps;
      if (now - this._lastRenderTime < interval) {
        if (!this._renderTimeout) {
          this._renderTimeout = setTimeout(() => {
            this._renderTimeout = null;
            this._lastRenderTime = performance.now();
            this._doRender();
          }, interval - (now - this._lastRenderTime));
        }
        return;
      }
    }
    this._lastRenderTime = now;
    if (this._renderTimeout) { clearTimeout(this._renderTimeout); this._renderTimeout = null; }
    this._doRender();
  }

  _doRender() {
    const map = this.getMap();
    const r = this.wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const ctx = this.ctx;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.bgColor;
    ctx.fillRect(0, 0, r.width, r.height);

    if (!map) { this._tickFps(); return; }

    ctx.save();
    ctx.translate(this.view.x, this.view.y);
    ctx.scale(this.view.zoom, this.view.zoom);
    ctx.imageSmoothingEnabled = false;

    if (this.referenceMode === 'underlay') this._drawReference(ctx, map);

    const tw = map.tw, th = map.th;
    const chunksX = Math.ceil(map.W / CHUNK);
    const chunksY = Math.ceil(map.H / CHUNK);

    const mapPxX0 = -this.view.x / this.view.zoom;
    const mapPxY0 = -this.view.y / this.view.zoom;
    const mapPxX1 = mapPxX0 + r.width / this.view.zoom;
    const mapPxY1 = mapPxY0 + r.height / this.view.zoom;

    const cx0 = Math.max(0, Math.floor(mapPxX0 / (CHUNK * tw)));
    const cy0 = Math.max(0, Math.floor(mapPxY0 / (CHUNK * th)));
    const cx1 = Math.min(chunksX - 1, Math.floor(mapPxX1 / (CHUNK * tw)));
    const cy1 = Math.min(chunksY - 1, Math.floor(mapPxY1 / (CHUNK * th)));

    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const c = this.getChunk(cx, cy);
        ctx.drawImage(c, cx * CHUNK * tw, cy * CHUNK * th);
      }
    }

    if (this.showGrid && this.view.zoom >= 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1 / this.view.zoom;
      ctx.beginPath();
      const sx = Math.max(0, Math.floor(mapPxX0 / tw));
      const sy = Math.max(0, Math.floor(mapPxY0 / th));
      const ex = Math.min(map.W, Math.ceil(mapPxX1 / tw));
      const ey = Math.min(map.H, Math.ceil(mapPxY1 / th));
      for (let x = sx; x <= ex; x++) { ctx.moveTo(x * tw, sy * th); ctx.lineTo(x * tw, ey * th); }
      for (let y = sy; y <= ey; y++) { ctx.moveTo(sx * tw, y * th); ctx.lineTo(ex * tw, y * th); }
      ctx.stroke();
    }

    if (this.referenceMode === 'overlay') this._drawReference(ctx, map);

    if (this.showMarkers && this.getMarkers) {
      const m = this.getMarkers();
      if (m) this._drawMarkers(ctx, map, m, tw, th);
    }

    if (this.hoverTile) {
      const { tx, ty } = this.hoverTile;
      if (tx >= 0 && ty >= 0 && tx < map.W && ty < map.H) {
        ctx.strokeStyle = 'rgba(255,220,80,0.7)';
        ctx.lineWidth = Math.max(1, 2 / this.view.zoom);
        ctx.strokeRect(tx * tw + 0.5 / this.view.zoom, ty * th + 0.5 / this.view.zoom,
          tw - 1 / this.view.zoom, th - 1 / this.view.zoom);
      }
    }

    if (this.rectStart && this.rectCurrent) {
      const x0 = Math.min(this.rectStart.x, this.rectCurrent.x);
      const y0 = Math.min(this.rectStart.y, this.rectCurrent.y);
      const x1 = Math.max(this.rectStart.x, this.rectCurrent.x);
      const y1 = Math.max(this.rectStart.y, this.rectCurrent.y);
      ctx.fillStyle = 'rgba(255,220,80,0.15)';
      ctx.fillRect(x0 * tw, y0 * th, (x1 - x0 + 1) * tw, (y1 - y0 + 1) * th);
      ctx.strokeStyle = 'rgba(255,220,80,0.9)';
      ctx.lineWidth = 2 / this.view.zoom;
      ctx.strokeRect(x0 * tw + 1 / this.view.zoom, y0 * th + 1 / this.view.zoom,
        (x1 - x0 + 1) * tw - 2 / this.view.zoom,
        (y1 - y0 + 1) * th - 2 / this.view.zoom);
    }

    // ═══════════════════════════════════════════════
    // [Patch 0.7.3] SELECTION + PASTE / STRUCTURE PREVIEW
    // ═══════════════════════════════════════════════
    const AE = RW.App;
    if (AE && AE.selection && AE.getSelectionRect) {
      const sel = AE.getSelectionRect();
      if (sel) {
        ctx.fillStyle = 'rgba(80,220,255,0.10)';
        ctx.fillRect(sel.x0 * tw, sel.y0 * th, sel.w * tw, sel.h * th);
        ctx.strokeStyle = 'rgba(80,220,255,0.95)';
        ctx.lineWidth = 2 / this.view.zoom;
        ctx.setLineDash([6 / this.view.zoom, 4 / this.view.zoom]);
        ctx.strokeRect(sel.x0 * tw + 1 / this.view.zoom, sel.y0 * th + 1 / this.view.zoom,
          sel.w * tw - 2 / this.view.zoom, sel.h * th - 2 / this.view.zoom);
        ctx.setLineDash([]);
      }
    }

    if (AE && this.hoverTile) {
      const previewPaste = AE.pasteMode ? AE.pasteData : null;
      const previewStruct = (!previewPaste && AE.activeTool === 'brush') ? AE.brushStructure : null;
      if (previewPaste || previewStruct) {
        const ox = this.hoverTile.tx, oy = this.hoverTile.ty;
        const pw = previewPaste ? previewPaste.w : previewStruct.w;
        const ph = previewPaste ? previewPaste.h : previewStruct.h;

        ctx.save();
        ctx.globalAlpha = 0.82;
        if (previewPaste) {
          for (const name of map.layerOrder) {
            const data = previewPaste.layers[name];
            if (!data) continue;
            for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
              const id = data[y * pw + x];
              if (id) this.drawTileTo(ctx, ox + x, oy + y, id, tw, th);
            }
          }
        } else {
          for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
            const id = previewStruct.tiles[y * pw + x];
            if (id) this.drawTileTo(ctx, ox + x, oy + y, id, tw, th);
          }
        }
        ctx.restore();

        ctx.strokeStyle = previewPaste ? 'rgba(120,255,140,0.95)' : 'rgba(80,220,255,0.95)';
        ctx.lineWidth = 2 / this.view.zoom;
        ctx.setLineDash([5 / this.view.zoom, 3 / this.view.zoom]);
        ctx.strokeRect(ox * tw + 1 / this.view.zoom, oy * th + 1 / this.view.zoom,
          pw * tw - 2 / this.view.zoom, ph * th - 2 / this.view.zoom);
        ctx.setLineDash([]);
      }
    }

    // ═══════════════════════════════════════════════
    // [Patch 03.1 / 03.2] GUIDES OVERLAY
    // ═══════════════════════════════════════════════
    const A = RW.App;
    if (A && A.helpers && A.helpers.length) {
      ctx.save();
      ctx.font = 'bold ' + (12 / this.view.zoom) + 'px monospace';
      ctx.textBaseline = 'bottom';

      const drawShape = (h, isSelected) => {
        const col = isSelected ? '#fff' : (h.color || '#0ff');

        // ── Shape + text (с учётом opacity) ──
        ctx.save();
        ctx.globalAlpha = (h.opacity != null) ? h.opacity : 1;

        // Чёрная подложка
        ctx.save();
        ctx.strokeStyle = '#000';
        ctx.fillStyle = '#000';
        ctx.lineWidth = 4 / this.view.zoom;
        if (h.type === 'line') {
          ctx.beginPath(); ctx.moveTo(h.x1 * tw, h.y1 * th); ctx.lineTo(h.x2 * tw, h.y2 * th); ctx.stroke();
        } else if (h.type === 'rect') {
          ctx.strokeRect(h.x * tw, h.y * th, h.w * tw, h.h * th);
        } else if (h.type === 'circle') {
          ctx.beginPath();
          const cx = (h.x + h.w / 2) * tw, cy = (h.y + h.h / 2) * th;
          ctx.ellipse(cx, cy, Math.abs(h.w / 2) * tw, Math.abs(h.h / 2) * th, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (h.type === 'point') {
          ctx.beginPath(); ctx.arc(h.x * tw, h.y * th, 6 / this.view.zoom, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();

        // Цветная линия
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 2 / this.view.zoom;
        if (h.type === 'line') {
          ctx.beginPath(); ctx.moveTo(h.x1 * tw, h.y1 * th); ctx.lineTo(h.x2 * tw, h.y2 * th); ctx.stroke();
        } else if (h.type === 'rect') {
          ctx.strokeRect(h.x * tw, h.y * th, h.w * tw, h.h * th);
        } else if (h.type === 'circle') {
          ctx.beginPath();
          const cx = (h.x + h.w / 2) * tw, cy = (h.y + h.h / 2) * th;
          ctx.ellipse(cx, cy, Math.abs(h.w / 2) * tw, Math.abs(h.h / 2) * th, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (h.type === 'point') {
          ctx.beginPath(); ctx.arc(h.x * tw, h.y * th, 4 / this.view.zoom, 0, Math.PI * 2); ctx.fill();
        }

        // Текст
        let txt, tx, ty;
        if (h.type === 'point') {
          txt = '[' + h.x + ', ' + h.y + ']';
          tx = h.x * tw + 6 / this.view.zoom;
          ty = h.y * th + 6 / this.view.zoom;
        } else if (h.type === 'line') {
          txt = '[' + h.x1 + ',' + h.y1 + ']→[' + h.x2 + ',' + h.y2 + ']';
          tx = h.x1 * tw + 6 / this.view.zoom;
          ty = h.y1 * th - 6 / this.view.zoom;
        } else {
          txt = '[' + h.x + ',' + h.y + ' ' + h.w + '×' + h.h + ']';
          tx = h.x * tw + 6 / this.view.zoom;
          ty = h.y * th - 6 / this.view.zoom;
        }
        ctx.lineWidth = 3 / this.view.zoom;
        ctx.strokeStyle = '#000';
        ctx.strokeText(txt, tx, ty);
        ctx.fillStyle = col;
        ctx.fillText(txt, tx, ty);

        ctx.restore(); // restore opacity

        // ── [Patch 03.2] Handles at full alpha ──
        if (isSelected) {
          ctx.save();
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 2 / this.view.zoom;
          const drawHandle = (htx, hty) => {
            const px = htx * tw;
            const py = hty * th;
            const size = 6 / this.view.zoom;
            ctx.fillRect(px - size / 2, py - size / 2, size, size);
            ctx.strokeRect(px - size / 2, py - size / 2, size, size);
          };
          if (h.type === 'line') {
            drawHandle(h.x1, h.y1);
            drawHandle(h.x2, h.y2);
          } else if (h.type === 'rect' || h.type === 'circle') {
            drawHandle(h.x, h.y);
            drawHandle(h.x + h.w, h.y);
            drawHandle(h.x, h.y + h.h);
            drawHandle(h.x + h.w, h.y + h.h);
          } else if (h.type === 'point') {
            drawHandle(h.x, h.y);
          }
          ctx.restore();
        }
      };

      for (let i = 0; i < A.helpers.length; i++) {
        drawShape(A.helpers[i], i === A.selectedGuideIdx);
      }

      // Live preview
      if (A.guideDrawStart && A.guideDrawCurrent) {
        const s = A.guideDrawStart, c = A.guideDrawCurrent;
        ctx.save();
        ctx.strokeStyle = '#fa0';
        ctx.fillStyle = '#fa0';
        ctx.lineWidth = 2 / this.view.zoom;
        ctx.setLineDash([5 / this.view.zoom, 3 / this.view.zoom]);
        if (A.activeGuideType === 'line') {
          ctx.beginPath(); ctx.moveTo(s.tx * tw, s.ty * th); ctx.lineTo(c.x * tw, c.y * th); ctx.stroke();
        } else if (A.activeGuideType === 'rect' || A.activeGuideType === 'circle') {
          const x = Math.min(s.tx, c.x) * tw, y = Math.min(s.ty, c.y) * th;
          const w = Math.abs(c.x - s.tx) * tw, h = Math.abs(c.y - s.ty) * th;
          if (A.activeGuideType === 'rect') ctx.strokeRect(x, y, w, h);
          else { ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.stroke(); }
        } else if (A.activeGuideType === 'point') {
          ctx.beginPath(); ctx.arc(s.tx * tw, s.ty * th, 4 / this.view.zoom, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }

      ctx.restore();
    }

    ctx.restore();
    this._tickFps();
  }

  _drawMarkers(ctx, map, markers, tw, th) {
    const scale = this.markerScale || 1;
    const tile = Math.min(tw, th);
    const scaleInv = 1 / this.view.zoom;
    const M = RW.Markers;
    const dotR = M.DOT_RADIUS_TILES * tile * scale;
    for (const p of markers.respools) {
      const cx = p.x * tw + tw / 2, cy = p.y * th + th / 2;
      ctx.beginPath(); ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = '#ffea30'; ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * scaleInv; ctx.stroke();
    }
    const circR = M.RADIUS_TILES * tile * scale;
    const fontPx = circR * 2 * M.FONT_RATIO;
    for (const s of markers.starts) {
      const cx = s.x * tw + tw / 2, cy = s.y * th + th / 2;
      const color = M.colorFor(s.team);
      ctx.beginPath(); ctx.arc(cx, cy, circR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = Math.max(1, circR * 0.06); ctx.stroke();
      ctx.font = 'bold ' + fontPx + 'px "Arial Black", Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      // A light fill with a team-colour outline stays readable on every tile
      // background while still identifying the player team correctly.
      ctx.lineWidth = Math.max(1.5 * scaleInv, fontPx * 0.12);
      ctx.strokeStyle = color;
      ctx.shadowColor = 'rgba(0,0,0,0.95)'; ctx.shadowBlur = fontPx * 0.18;
      ctx.strokeText(String(s.team + 1), cx, cy);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(s.team + 1), cx, cy);
      ctx.shadowBlur = 0;
    }
  }

  _tickFps() {
    this._fps.frames++;
    const now = performance.now();
    if (now - this._fps.last >= 500) {
      const fps = Math.round(this._fps.frames * 1000 / (now - this._fps.last));
      this._fps.frames = 0; this._fps.last = now;
      if (this.onFps) this.onFps(fps, this.chunkCache.size);
    }
  }
}

RW.Renderer = Renderer;
})(window.RWEditor = window.RWEditor || {});
