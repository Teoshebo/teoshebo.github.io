(function(RW){
'use strict';

const CHUNK = 32;
// LOD выбирается не по одному лишь zoom, а по реальной нагрузке кадра:
// сколько видимых чанков, сколько памяти займут их канвасы и сколько
// тайлов придётся нарисовать при сборке. Лёгкие карты и комфортное
// отдаление остаются на полноразмерном чётком рендере; половинный/четвертной
// рендер и обзорная карта (1 px на клетку) включаются только когда полный
// рендер не укладывается в бюджет памяти/времени.
const LOD_LIMITS = {
  full:    { bytes: 128 * 1024 * 1024, ops: 300000, mobileBytes: 48 * 1024 * 1024, mobileOps: 60000 },
  half:    { bytes: 40 * 1024 * 1024,  ops: 180000, mobileBytes: 24 * 1024 * 1024, mobileOps: 70000 },
  quarter: { bytes: 16 * 1024 * 1024,  ops: 300000, mobileBytes: 10 * 1024 * 1024, mobileOps: 120000 }
};
const LOD_IS_LOW_POWER = (() => {
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) return true;
    if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2) return true;
  } catch (_) { /* ignore */ }
  return false;
})();
const OVERVIEW_SAMPLE_COUNT = 4096;
const MAX_OVERVIEW_DIM = 3072;
const MAX_OVERVIEW_DIRTY_CELLS = 4096;

class Renderer {
  constructor(canvas, getMap, opts) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.getMap = getMap;
    this.wrap = canvas.parentElement;
    // Пока идёт initFromParsed, промежуточные render() не нужны: карта
    // будет показана один раз после fitView(). Это особенно важно для
    // больших карт, где первый рендер не должен строить кэш зря.
    this.suspended = !!(opts && opts.suspendRender);

    this.view = { x: 0, y: 0, zoom: 1 };
    this._minZoom = 0.02;
    this.chunkCache = new Map();
    this._caches = {
      full: { map: this.chunkCache, max: 16, scale: 1 },
      half: { map: new Map(), max: 32, scale: 0.5 },
      quarter: { map: new Map(), max: 64, scale: 0.25 }
    };
    this._cacheLimitsKey = '';
    this._loadProfile = null;
    this.lastLod = null;
    this.lastRenderStats = null;
    this._tileTableMap = null;
    this._tileTableCount = -1;
    this._tileTableLastGid = -1;
    this._maxTileId = -1;
    this._tileColorTable = null;
    this._tileColorFlags = null;
    this._tileColorBig = new Map();
    this._overview = null;
    this._overviewDirty = false;
    this._overviewDirtyCells = new Set();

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

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  destroy() {
    this.suspended = true;
    if (this._renderTimeout) { clearTimeout(this._renderTimeout); this._renderTimeout = null; }
    window.removeEventListener('resize', this._onResize);
    for (const k in this._caches) this._caches[k].map.clear();
    this._overview = null;
    this._overviewDirtyCells.clear();
    this._loadProfile = null;
    this.lastLod = null;
    this.lastRenderStats = null;
    this._tileTableMap = null;
    this._tileColorTable = null;
    this._tileColorFlags = null;
    this._tileColorBig = new Map();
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

  _invalidateChunksForCell(tx, ty) {
    const key = Math.floor(tx / CHUNK) + ',' + Math.floor(ty / CHUNK);
    for (const k in this._caches) this._caches[k].map.delete(key);
  }

  invalidate() {
    for (const k in this._caches) this._caches[k].map.clear();
    if (this._tileColorFlags) this._tileColorFlags.fill(0);
    if (this._tileColorBig) this._tileColorBig.clear();
    this._overviewDirty = true;
    this._overviewDirtyCells.clear();
    this._loadProfile = null;
  }

  invalidateCell(tx, ty) {
    this._invalidateChunksForCell(tx, ty);
    const map = this.getMap();
    if (!this._overview || !map) return;
    if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return;
    if (this._overviewDirty) return;
    if (this._overviewDirtyCells.size >= MAX_OVERVIEW_DIRTY_CELLS) {
      this._overviewDirty = true;
      this._overviewDirtyCells.clear();
      return;
    }
    this._overviewDirtyCells.add(ty * map.W + tx);
  }

  invalidateRange(x0, y0, x1, y1) {
    const cx0 = Math.floor(Math.min(x0, x1) / CHUNK);
    const cx1 = Math.floor(Math.max(x0, x1) / CHUNK);
    const cy0 = Math.floor(Math.min(y0, y1) / CHUNK);
    const cy1 = Math.floor(Math.max(y0, y1) / CHUNK);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = cx + ',' + cy;
        for (const k in this._caches) this._caches[k].map.delete(key);
      }
    const map = this.getMap();
    if (!this._overview || !map) return;
    if (this._overviewDirty) return;
    const ax = Math.max(0, Math.min(map.W - 1, Math.min(x0, x1)));
    const bx = Math.max(0, Math.min(map.W - 1, Math.max(x0, x1)));
    const ay = Math.max(0, Math.min(map.H - 1, Math.min(y0, y1)));
    const by = Math.max(0, Math.min(map.H - 1, Math.max(y0, y1)));
    const count = (bx - ax + 1) * (by - ay + 1);
    if (count > MAX_OVERVIEW_DIRTY_CELLS ||
        this._overviewDirtyCells.size + count > MAX_OVERVIEW_DIRTY_CELLS) {
      this._overviewDirty = true;
      this._overviewDirtyCells.clear();
      return;
    }
    for (let y = ay; y <= by; y++)
      for (let x = ax; x <= bx; x++) this._overviewDirtyCells.add(y * map.W + x);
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
    // Для огромных карт обычный минимум 0.02 не позволяет увидеть карту
    // целиком, поэтому разрешаем отдаляться ровно до fit-масштаба.
    this._minZoom = Math.max(0.002, Math.min(0.02, z));
    this.view.zoom = Math.max(this._minZoom, Math.min(8, z));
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
    const nz = Math.max(this._minZoom || 0.02, Math.min(16, this.view.zoom * factor));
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
    if (!map || !map.tilesets || !map.tilesets.length) return null;
    const arr = map.tilesets;
    let lo = 0, hi = arr.length - 1, found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const ts = arr[mid];
      if (ts.firstgid <= id) { found = ts; lo = mid + 1; }
      else hi = mid - 1;
    }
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

  // ─── LOD: палитра тайлов и обзорная карта ───
  _tilesetPalette(ts) {
    if (ts._wtPalette && ts._wtPalette.image === ts.image) return ts._wtPalette;
    const cols = Math.max(1, ts.columns | 0);
    if (!ts.image) {
      ts._wtPalette = { image: ts.image, cols, rows: 1, data: null, fallback: true };
      return ts._wtPalette;
    }
    let rows = Math.max(1, Math.ceil((ts.tilecount || 0) / cols));
    try {
      const iw = ts.image.naturalWidth || ts.image.width || 0;
      const ih = ts.image.naturalHeight || ts.image.height || 0;
      if (iw > 0 && ih > 0 && ts.tileH > 0) {
        rows = Math.max(1, Math.floor(ih / ts.tileH));
      }
    } catch (_) { /* оставляем rows по tilecount */ }
    let data = null;
    try {
      const pc = document.createElement('canvas');
      pc.width = cols; pc.height = rows;
      const pg = pc.getContext('2d', { willReadFrequently: true });
      pg.imageSmoothingEnabled = true;
      const iw = ts.image.naturalWidth || ts.image.width;
      const ih = ts.image.naturalHeight || ts.image.height;
      pg.drawImage(ts.image, 0, 0, iw, ih, 0, 0, cols, rows);
      data = pg.getImageData(0, 0, cols, rows).data;
    } catch (_) { data = null; }
    ts._wtPalette = { image: ts.image, cols, rows, data, fallback: !data };
    return ts._wtPalette;
  }

  _fallbackTileColor(ts, local) {
    const s = (ts.name || '') + ':' + (local | 0);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const r = 40 + (h & 127);
    const g = 40 + ((h >>> 8) & 127);
    const b = 40 + ((h >>> 16) & 127);
    return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  _ensureTileTable(map) {
    const ts = map.tilesets || [];
    const last = ts.length ? ts[ts.length - 1] : null;
    const lastGid = last ? last.firstgid : -1;
    if (this._tileTableMap === map && this._tileTableCount === ts.length &&
        this._tileTableLastGid === lastGid && this._tileColorTable) return;
    let maxId = 0;
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      const next = i + 1 < ts.length
        ? ts[i + 1].firstgid
        : t.firstgid + Math.max(1, t.tilecount || 0);
      if (next - 1 > maxId) maxId = next - 1;
    }
    if (maxId > 2000000) maxId = -1;
    this._tileTableMap = map;
    this._tileTableCount = ts.length;
    this._tileTableLastGid = lastGid;
    this._maxTileId = maxId;
    if (maxId >= 0) {
      this._tileColorTable = new Uint32Array(maxId + 1);
      this._tileColorFlags = new Uint8Array(maxId + 1);
    } else {
      this._tileColorTable = null;
      this._tileColorFlags = null;
    }
    this._tileColorBig = new Map();
  }

  _tileColor(map, id) {
    this._ensureTileTable(map);
    if (this._maxTileId >= 0 && id >= 0 && id <= this._maxTileId) {
      if (this._tileColorFlags[id]) return this._tileColorTable[id];
    } else {
      const cached = this._tileColorBig.get(id);
      if (cached !== undefined) return cached;
    }
    const ts = this.findTileset(id);
    let packed = 0;
    if (ts) {
      const local = id - ts.firstgid;
      const pal = this._tilesetPalette(ts);
      if (pal.fallback) {
        packed = this._fallbackTileColor(ts, local);
      } else if (local >= 0 && local < pal.cols * pal.rows) {
        const o = local * 4;
        const a = pal.data[o + 3];
        if (a) {
          packed = ((a << 24) | (pal.data[o + 2] << 16) |
            (pal.data[o + 1] << 8) | pal.data[o]) >>> 0;
        }
      }
    }
    if (this._maxTileId >= 0 && id >= 0 && id <= this._maxTileId) {
      this._tileColorTable[id] = packed;
      this._tileColorFlags[id] = 1;
    } else {
      this._tileColorBig.set(id, packed);
    }
    return packed;
  }

  _blendPacked(dst, src) {
    const sa = src >>> 24;
    if (sa === 255) return src;
    if (sa === 0) return dst;
    const da = dst >>> 24;
    if (da === 0) return src;
    const ia = 255 - sa;
    const dAlpha = ((da * ia) / 255) | 0;
    const oa = sa + dAlpha;
    if (oa <= 0) return 0;
    const r = (((src & 255) * sa + (dst & 255) * dAlpha) / oa) | 0;
    const g = ((((src >>> 8) & 255) * sa + ((dst >>> 8) & 255) * dAlpha) / oa) | 0;
    const b = ((((src >>> 16) & 255) * sa + ((dst >>> 16) & 255) * dAlpha) / oa) | 0;
    return ((oa << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  _cellPackedColor(map, x, y) {
    const idx = y * map.W + x;
    let out = 0;
    for (const name of map.layerOrder) {
      if (!this.isLayerVisible(name)) continue;
      const data = map.layers[name];
      if (!data) continue;
      const id = data[idx];
      if (!id) continue;
      const col = this._tileColor(map, id);
      if (col) out = this._blendPacked(out, col);
    }
    return out;
  }

  _rebuildOverview(map, ov) {
    const buf = ov.buf;
    buf.fill(0);
    const W = map.W, H = map.H;
    if (ov.sx === 1 && ov.sy === 1) {
      const n = Math.min(W * H, buf.length);
      for (const name of map.layerOrder) {
        if (!this.isLayerVisible(name)) continue;
        const data = map.layers[name];
        if (!data) continue;
        for (let i = 0; i < n; i++) {
          const id = data[i];
          if (!id) continue;
          const col = this._tileColor(map, id);
          if (!col) continue;
          if ((col >>> 24) === 255) buf[i] = col;
          else buf[i] = this._blendPacked(buf[i], col);
        }
      }
    } else {
      for (let py = 0; py < ov.oh; py++) {
        const y = Math.min(H - 1, Math.max(0, Math.floor((py + 0.5) / ov.sy)));
        const row = y * W;
        for (let px = 0; px < ov.ow; px++) {
          const x = Math.min(W - 1, Math.max(0, Math.floor((px + 0.5) / ov.sx)));
          const idx = row + x;
          let out = 0;
          for (const name of map.layerOrder) {
            if (!this.isLayerVisible(name)) continue;
            const data = map.layers[name];
            if (!data) continue;
            const id = data[idx];
            if (!id) continue;
            const col = this._tileColor(map, id);
            if (col) out = this._blendPacked(out, col);
          }
          buf[py * ov.ow + px] = out;
        }
      }
    }
    ov.ctx.putImageData(ov.imgData, 0, 0);
  }

  // Пересчитывает один пиксель обзорной карты по тем же правилам выборки,
  // что и _rebuildOverview (центр пикселя → клетка карты).
  _overviewPixelColor(map, ov, px, py) {
    if (px < 0 || py < 0 || px >= ov.ow || py >= ov.oh) return 0;
    let x, y;
    if (ov.sx === 1 && ov.sy === 1) { x = px; y = py; }
    else {
      x = Math.min(map.W - 1, Math.max(0, Math.floor((px + 0.5) / ov.sx)));
      y = Math.min(map.H - 1, Math.max(0, Math.floor((py + 0.5) / ov.sy)));
    }
    if (x < 0 || y < 0 || x >= map.W || y >= map.H) return 0;
    return this._cellPackedColor(map, x, y);
  }

  // Точечная запись пикселя обзорной карты без пересборки всего ImageData.
  // putImageData 1×1 заменяет пиксель целиком (включая альфу) и не зависит
  // от composite-режима, поэтому полупрозрачные тайлы не накапливаются.
  _paintOverviewPixel(ov, px, py, packed) {
    if (px < 0 || py < 0 || px >= ov.ow || py >= ov.oh) return;
    const p = packed >>> 0;
    ov.buf[py * ov.ow + px] = p;
    const d = ov.pixelData;
    d[0] = p & 255;
    d[1] = (p >>> 8) & 255;
    d[2] = (p >>> 16) & 255;
    d[3] = (p >>> 24) & 255;
    ov.ctx.putImageData(ov.pixelImgData, px, py);
  }

  _ensureOverview(map) {
    const W = map.W, H = map.H;
    const scale = Math.min(1, MAX_OVERVIEW_DIM / Math.max(W, H));
    const ow = Math.max(1, Math.round(W * scale));
    const oh = Math.max(1, Math.round(H * scale));
    let ov = this._overview;
    if (!ov || ov.W !== W || ov.H !== H || ov.ow !== ow || ov.oh !== oh || ov.map !== map) {
      const canvas = document.createElement('canvas');
      canvas.width = ow;
      canvas.height = oh;
      const ctx = canvas.getContext('2d');
      const imgData = ctx.createImageData(ow, oh);
      const pixelImgData = ctx.createImageData(1, 1);
      ov = this._overview = {
        canvas, ctx, imgData, buf: new Uint32Array(imgData.data.buffer),
        pixelImgData, pixelData: pixelImgData.data,
        scale, sx: ow / W, sy: oh / H, ow, oh, W, H, map
      };
      this._overviewDirty = true;
      this._overviewDirtyCells.clear();
    }
    if (this._overviewDirty) {
      this._rebuildOverview(map, ov);
      this._overviewDirty = false;
      this._overviewDirtyCells.clear();
    } else if (this._overviewDirtyCells.size) {
      const touched = new Set();
      for (const idx of this._overviewDirtyCells) {
        const x = idx % W, y = (idx / W) | 0;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        // Клетка карты → пиксель обзорной карты (для scale=1 это сама клетка).
        const px = Math.min(ow - 1, Math.max(0, Math.floor((x + 0.5) * ov.sx)));
        const py = Math.min(oh - 1, Math.max(0, Math.floor((y + 0.5) * ov.sy)));
        const pidx = py * ow + px;
        if (touched.has(pidx)) continue;
        touched.add(pidx);
        this._paintOverviewPixel(ov, px, py, this._overviewPixelColor(map, ov, px, py));
      }
      this._overviewDirtyCells.clear();
    }
    return ov.canvas;
  }

  _cacheGet(cache, key) {
    const c = cache.map.get(key);
    if (!c) return null;
    cache.map.delete(key);
    cache.map.set(key, c);
    return c;
  }

  _cachePut(cache, key, c) {
    if (cache.map.has(key)) cache.map.delete(key);
    cache.map.set(key, c);
    while (cache.map.size > cache.max) {
      const oldest = cache.map.keys().next().value;
      if (oldest === undefined) break;
      cache.map.delete(oldest);
    }
  }

  _chunkBytesFor(map, level) {
    const cache = this._caches[level];
    const s = cache.scale;
    const cw = Math.min(CHUNK, map.W);
    const ch = Math.min(CHUNK, map.H);
    const pxW = Math.max(1, Math.round(cw * map.tw * s));
    const pxH = Math.max(1, Math.round(ch * map.th * s));
    return pxW * pxH * 4;
  }

  // Лимиты LRU-кэшей задаются бюджетом памяти под чанки: чем крупнее
  // тайлы/карта, тем меньше чанков одновременно держим.
  _ensureCacheLimits(map) {
    const key = map.W + 'x' + map.H + ':' + map.tw + 'x' + map.th;
    if (this._cacheLimitsKey === key) return;
    this._cacheLimitsKey = key;
    for (const level of ['full', 'half', 'quarter']) {
      const cache = this._caches[level];
      const lim = LOD_LIMITS[level];
      const budget = LOD_IS_LOW_POWER ? lim.mobileBytes : lim.bytes;
      const bytes = this._chunkBytesFor(map, level);
      cache.max = Math.max(4, Math.min(256, Math.floor(budget / Math.max(1, bytes))));
    }
  }

  // Оценка нагрузки карты: случайная выборка клеток показывает среднее
  // число непустых слоёв на клетку (сколько drawImage реально нужно).
  _ensureLoadProfile(map) {
    const order = map.layerOrder || [];
    let visKey = '';
    let visibleLayers = 0;
    for (const name of order) {
      const v = this.isLayerVisible(name);
      visKey += v ? '1' : '0';
      if (v) visibleLayers++;
    }
    const orderKey = order.join('|');
    const p = this._loadProfile;
    if (p && p.map === map && p.w === map.W && p.h === map.H &&
        p.orderKey === orderKey && p.visKey === visKey) return p;
    const totalCells = map.W * map.H;
    let filled = 0, n = 0;
    if (totalCells > 0 && visibleLayers > 0) {
      const layers = [];
      for (const name of order) {
        if (!this.isLayerVisible(name)) continue;
        const data = map.layers[name];
        if (data) layers.push(data);
      }
      const samples = Math.min(OVERVIEW_SAMPLE_COUNT, totalCells);
      let seed = 0x9e3779b9;
      for (let i = 0; i < samples; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const idx = seed % totalCells;
        n++;
        for (let k = 0; k < layers.length; k++) {
          if (layers[k][idx]) filled++;
        }
      }
    }
    const profile = {
      map, w: map.W, h: map.H, orderKey, visKey,
      totalCells, visibleLayers, avgLayers: n ? filled / n : 0
    };
    this._loadProfile = profile;
    return profile;
  }

  _chooseLod(map, r, cx0, cy0, cx1, cy1) {
    const nx = Math.max(0, cx1 - cx0 + 1);
    const ny = Math.max(0, cy1 - cy0 + 1);
    const nChunks = nx * ny;
    if (!nChunks) {
      return { level: 'full', overview: false, chunks: 0, ops: 0, bytes: 0 };
    }
    const prof = this._ensureLoadProfile(map);
    const viewPxW = Math.min(map.W * map.tw, r.width / this.view.zoom);
    const viewPxH = Math.min(map.H * map.th, r.height / this.view.zoom);
    const visibleTiles = Math.max(0, (viewPxW / map.tw) * (viewPxH / map.th));
    const ops = visibleTiles * prof.avgLayers;
    for (const level of ['full', 'half', 'quarter']) {
      const cache = this._caches[level];
      const lim = LOD_LIMITS[level];
      const opsBudget = LOD_IS_LOW_POWER ? lim.mobileOps : lim.ops;
      const bytes = nChunks * this._chunkBytesFor(map, level);
      if (nChunks <= cache.max && ops <= opsBudget) {
        return { level, overview: false, chunks: nChunks, ops, bytes };
      }
    }
    return { level: 'overview', overview: true, chunks: nChunks, ops, bytes: 0 };
  }

  getChunk(cx, cy, level) {
    const cache = this._caches[level] || this._caches.full;
    const key = cx + ',' + cy;
    let c = this._cacheGet(cache, key);
    if (c) return c;
    const map = this.getMap();
    if (!map) return null;
    const cw = Math.min(CHUNK, map.W - cx * CHUNK);
    const ch = Math.min(CHUNK, map.H - cy * CHUNK);
    if (cw <= 0 || ch <= 0) return null;
    const buildStart = performance.now();
    let drawn = 0;
    const s = cache.scale;
    const cwPx = Math.max(1, Math.round(cw * map.tw * s));
    const chPx = Math.max(1, Math.round(ch * map.th * s));
    c = document.createElement('canvas');
    c.width = cwPx;
    c.height = chPx;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = s < 1;
    if (s < 1) g.imageSmoothingQuality = 'low';
    g.scale(cwPx / (cw * map.tw), chPx / (ch * map.th));
    const baseX = cx * CHUNK;
    const baseY = cy * CHUNK;
    for (const name of map.layerOrder) {
      if (!this.isLayerVisible(name)) continue;
      const data = map.layers[name];
      if (!data) continue;
      for (let y = 0; y < ch; y++) {
        const rowOff = (baseY + y) * map.W;
        for (let x = 0; x < cw; x++) {
          const id = data[rowOff + baseX + x];
          if (!id) continue;
          const ts = this.findTileset(id);
          if (!ts || !ts.image) continue;
          const localID = id - ts.firstgid;
          const col = localID % ts.columns;
          const row = Math.floor(localID / ts.columns);
          g.drawImage(ts.image,
            col * ts.tileW, row * ts.tileH, ts.tileW, ts.tileH,
            x * map.tw, y * map.th, map.tw, map.th);
          drawn++;
        }
      }
    }
    this._cachePut(cache, key, c);
    if (this._frameBuild) {
      this._frameBuild.chunks++;
      this._frameBuild.tiles += drawn;
      this._frameBuild.ms += performance.now() - buildStart;
    }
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
    if (this.suspended) return;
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
    if (this.suspended) return;
    const renderStart = performance.now();
    const map = this.getMap();
    const r = this.wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const ctx = this.ctx;
    this._frameBuild = { chunks: 0, tiles: 0, ms: 0 };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.bgColor;
    ctx.fillRect(0, 0, r.width, r.height);

    if (!map) {
      this.lastLod = null;
      this.lastRenderStats = { ms: performance.now() - renderStart, buildMs: 0, builtChunks: 0, tiles: 0, lod: 'none', chunks: 0 };
      this._tickFps();
      return;
    }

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

    this._ensureCacheLimits(map);
    const lod = this._chooseLod(map, r, cx0, cy0, cx1, cy1);
    this.lastLod = lod;
    if (lod.overview) {
      const ov = this._ensureOverview(map);
      if (ov) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(ov, 0, 0, ov.width, ov.height, 0, 0, map.W * tw, map.H * th);
      }
      ctx.imageSmoothingEnabled = false;
    } else {
      const level = lod.level;
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const c = this.getChunk(cx, cy, level);
          if (!c) continue;
          const cw = Math.min(CHUNK, map.W - cx * CHUNK);
          const ch = Math.min(CHUNK, map.H - cy * CHUNK);
          ctx.drawImage(c, cx * CHUNK * tw, cy * CHUNK * th, cw * tw, ch * th);
        }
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
    const fb = this._frameBuild;
    this.lastRenderStats = {
      ms: performance.now() - renderStart,
      buildMs: fb.ms, builtChunks: fb.chunks, tiles: fb.tiles,
      lod: lod.level, chunks: lod.chunks,
      bytes: lod.bytes, ops: Math.round(lod.ops || 0)
    };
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
      M.drawStart(ctx, cx, cy, circR, s.team, fontPx);
    }
  }

  _tickFps() {
    this._fps.frames++;
    const now = performance.now();
    if (now - this._fps.last >= 500) {
      const fps = Math.round(this._fps.frames * 1000 / (now - this._fps.last));
      this._fps.frames = 0; this._fps.last = now;
      let chunks = 0;
      for (const k in this._caches) chunks += this._caches[k].map.size;
      if (this.onFps) this.onFps(fps, chunks);
    }
  }
}

RW.Renderer = Renderer;
})(window.RWEditor = window.RWEditor || {});
