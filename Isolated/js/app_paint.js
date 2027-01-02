(function(RW){
'use strict';
const App = RW.App;

// ═══════════════════════════════════════════════
// CLASSIC AUTOTILE
// ═══════════════════════════════════════════════
App.resolveClassicAnchor = function() {
  if (!App.activeClassicTerrain || !App.mapModel) return null;
  const a = App.activeClassicTerrain;
  const tsIdx = App.mapModel.tilesets.findIndex(t => t.firstgid === a.tsFirstgid);
  if (tsIdx < 0) return null;
  const ts = App.mapModel.tilesets[tsIdx];
  const terrIdx = ts.terrainTypes.findIndex(tt => tt.name === a.terrName);
  if (terrIdx < 0) return null;
  return { ts, tsIdx, terrIdx, terrType: ts.terrainTypes[terrIdx] };
};

App.ensureAtlasesVisible = function() {
  const b = App.el('btnAtlasesTab');
  if (b) b.classList.add('active');
  if (App.bottomEl) App.bottomEl.classList.remove('atlases-hidden');
};

App.startPick = function(mode) {
  App.pickMode = mode;
  App.ensureAtlasesVisible();
  let label;
  if (mode.kind === 'edge') label = 'Pick tile for ' + mode.role;
  else if (mode.kind === 'edgeVariant') label = 'Pick variant tile for ' + mode.role;
  else if (mode.kind === 'cell') label = 'Pick tile for ' + mode.cell;
  else if (mode.kind === 'solid') label = 'Pick solid tile';
  if (App.pickBannerTextEl) App.pickBannerTextEl.textContent = label + ' · click tile · click again to clear';
  if (App.pickBannerEl) App.pickBannerEl.classList.remove('hidden');
  if (App.typesPanel) App.typesPanel.build();
  if (App.tilesetTabs) App.tilesetTabs.build();
  if (App.statusEl) App.statusEl.textContent = label;
};

App.endPick = function() {
  App.pickMode = null;
  if (App.pickBannerEl) App.pickBannerEl.classList.add('hidden');
  if (App.typesPanel) App.typesPanel.build();
  if (App.tilesetTabs) App.tilesetTabs.build();
  if (App.statusEl) App.statusEl.textContent = 'Pick cancelled';
};

App.applyPick = function(globalID) {
  if (!App.pickMode) return;
  const t = App.typesModel.get(App.pickMode.typeId);
  if (!t) { App.endPick(); return; }
  if (App.pickMode.kind === 'edge') {
    if (t.edges[App.pickMode.role] === globalID) t.edges[App.pickMode.role] = 0;
    else t.edges[App.pickMode.role] = globalID;
  } else if (App.pickMode.kind === 'edgeVariant') {
    const role = App.pickMode.role;
    if (!t.edgeVariants) t.edgeVariants = {};
    const arr = t.edgeVariants[role] || (t.edgeVariants[role] = []);
    const idx = arr.findIndex(v => Number(v.tileID) === Number(globalID));
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push({ tileID: globalID, weight: 1 });
  } else if (App.pickMode.kind === 'cell') {
    const key = App.pickMode.cell;
    if (!t[key]) t[key] = { tileID: 0, chance: key === 'cell23' ? 50 : 5 };
    if (Number(t[key].tileID) === Number(globalID)) t[key].tileID = 0;
    else t[key].tileID = globalID;
  } else if (App.pickMode.kind === 'solid') {
    const idx = t.solids.findIndex(s => s.tileID === globalID);
    if (idx >= 0) t.solids.splice(idx, 1);
    else t.solids.push({ tileID: globalID, weight: 1 });
  }
  if (App.typesPanel) App.typesPanel.build();
  if (App.tilesetTabs) App.tilesetTabs.build();
  if (App.statusEl) App.statusEl.textContent = 'OK · #' + globalID;
};

App.addToBrush = function(tileID, add) {
  if (tileID === 0 && !add) return;
  App.brushStructure = null; // обычный тайл выключает структурную кисть
  if (!add) App.brushGroup = [{ tileID, weight: 1 }];
  else {
    const ex = App.brushGroup.find(b => b.tileID === tileID);
    if (ex) ex.weight = 1;
    else App.brushGroup.push({ tileID, weight: 1 });
  }
  if (App.brushPanel) App.brushPanel.build();
  if (App.tilesetTabs) App.tilesetTabs.refreshSelection();
};

App.addEmptyToBrush = function() {
  const ex = App.brushGroup.find(b => b.tileID === 0);
  if (ex) ex.weight = 1;
  else App.brushGroup.push({ tileID: 0, weight: 1 });
  if (App.brushPanel) App.brushPanel.build();
  if (App.tilesetTabs) App.tilesetTabs.refreshSelection();
};

App.pickWeightedTile = function() {
  if (!App.brushGroup.length) return 0;
  const total = App.brushGroup.reduce((s, b) => s + b.weight, 0);
  if (total <= 0) return App.brushGroup[0].tileID;
  let r = Math.random() * total;
  for (const b of App.brushGroup) { r -= b.weight; if (r <= 0) return b.tileID; }
  return App.brushGroup[App.brushGroup.length - 1].tileID;
};

App.pickWeightedSolid = function(type) {
  if (!type || !type.solids || !type.solids.length) return 0;
  const total = type.solids.reduce((s, x) => s + (x.weight || 0), 0);
  if (total <= 0) return type.solids[0].tileID;
  let r = Math.random() * total;
  for (const s of type.solids) { r -= (s.weight || 0); if (r <= 0) return s.tileID; }
  return type.solids[type.solids.length - 1].tileID;
};

App.brushCells = function(cx, cy) {
  const size = Math.max(1, parseInt(App.brushSettings.size, 10) || 1);
  if (size <= 1) return [[cx, cy]];
  const shape = App.brushSettings.shape;
  const start = -Math.floor(size / 2);
  const end = start + size - 1;
  const cells = [];
  for (let dy = start; dy <= end; dy++) {
    for (let dx = start; dx <= end; dx++) {
      let ok = false;
      if (shape === 'square') ok = true;
      else if (shape === 'circle') {
        const offset = (size % 2 === 0) ? 0.5 : 0;
        const r = size / 2;
        ok = (dx + offset) * (dx + offset) + (dy + offset) * (dy + offset) <= r * r + 0.1;
      } else if (shape === 'diamond') {
        const r = Math.floor(size / 2) + (size % 2 === 0 ? 0 : 1);
        ok = Math.abs(dx) + Math.abs(dy) <= r;
      }
      if (ok) cells.push([cx + dx, cy + dy]);
    }
  }
  return cells;
};

App.ensureStrokeChanges = function() { if (!App.strokeChanges) App.strokeChanges = new Map(); };

App.recordChange = function(layer, idx, before, after) {
  App.ensureStrokeChanges();
  if (!App.strokeChanges.has(layer)) App.strokeChanges.set(layer, new Map());
  const m = App.strokeChanges.get(layer);
  if (!m.has(idx)) m.set(idx, { before, after });
  else m.get(idx).after = after;
};

App.expandStrokeBound = function(tx, ty) {
  if (!App.strokeBound) App.strokeBound = { x0: tx, y0: ty, x1: tx, y1: ty };
  else {
    if (tx < App.strokeBound.x0) App.strokeBound.x0 = tx;
    if (ty < App.strokeBound.y0) App.strokeBound.y0 = ty;
    if (tx > App.strokeBound.x1) App.strokeBound.x1 = tx;
    if (ty > App.strokeBound.y1) App.strokeBound.y1 = ty;
  }
};

App.updateTNSEdgesAround = function(tx, ty) {
  if (!App.generator || !App.mapModel) return;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= App.mapModel.W || ny >= App.mapModel.H) continue;
      const idx = ny * App.mapModel.W + nx;

      if (typeof App.generator.resolveCell === 'function') {
        const res = App.generator.resolveCell(nx, ny);
        const targetData = App.mapModel.layers[res.layer];
        if (!targetData) continue;
        const before = targetData[idx];
        const after = res.tile;
        if (before !== after) {
          targetData[idx] = after;
          App.recordChange(res.layer, idx, before, after);
          App.renderer.invalidateCell(nx, ny);
        }
        continue;
      }

      const best = App.generator.pickDominant(nx, ny);
      const self = App.generator.typeAt(nx, ny);
      const targetType = (best && best.type) ? best.type : self;
      const targetLayer = (targetType && targetType.edgeLayer) ? targetType.edgeLayer : 'Items0';
      
      const targetData = App.mapModel.layers[targetLayer];
      if (!targetData) continue;

      const before = targetData[idx];
      const after = App.generator.resolveEdge(nx, ny, best);
      if (before !== after) {
        targetData[idx] = after;
        App.recordChange(targetLayer, idx, before, after);
        App.renderer.invalidateCell(nx, ny);
      }
    }
  }
};

// Возвращает на слой Ground обычный solid там, где из старых сохранений
// остались edge/decor-тайлы TNSv2 (Hole 19, диагональные edge 20/24): на Ground
// им не место — Hole/Decor/диагональные края рисуются на Items0 через resolveCell.
// Возвращает список изменений; onEach вызывается для каждого изменения
// (чтобы записать его в undo/stroke).
App.settleTnsSolidsRect = function(x0, y0, x1, y1, onEach) {
  const map = App.mapModel, model = App.typesModel, TNS = RW.TNS;
  const changes = [];
  if (!map || !model || !TNS || !map.layers.Ground) return changes;
  const W = map.W, H = map.H, data = map.layers.Ground;
  const minX = Math.max(0, Math.min(x0, x1));
  const maxX = Math.min(W - 1, Math.max(x0, x1));
  const minY = Math.max(0, Math.min(y0, y1));
  const maxY = Math.min(H - 1, Math.max(y0, y1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const idx = y * W + x;
      const before = data[idx];
      if (!before) continue;
      const type = model.findBySolid(before);
      if (!type) continue;
      const stale = [type.cell19, type.cell20, type.cell24]
        .some(c => c && Number(c.tileID) === before);
      if (!stale) continue;
      let after = TNS.resolveSolidVariant(type, x, y, before);
      if (!after) after = before;
      if (after === before) continue;
      data[idx] = after;
      const ch = { idx, before, after };
      changes.push(ch);
      if (typeof onEach === 'function') onEach(ch);
      if (App.renderer) App.renderer.invalidateCell(x, y);
    }
  }
  return changes;
};

// Миграция карты при загрузке (без undo): чистит старые edge/decor-тайлы TNSv2
// с Ground → обычный солид, пересчитывает Items0 в окрестности 3×3 и точечно
// заменяет старые outer-corner края на диагональные edge-тайлы 20/24 там, где
// по новой логике стоят два противоположных диагональных солида.
App.migrateTnsGroundExtras = function() {
  const map = App.mapModel, model = App.typesModel, TNS = RW.TNS;
  if (!map || !model || !TNS || !map.layers.Ground) return 0;
  const W = map.W, H = map.H, ground = map.layers.Ground;
  const generator = App.generator;
  const changed = [];
  for (let idx = 0; idx < ground.length; idx++) {
    const before = ground[idx];
    if (!before) continue;
    const type = model.findBySolid(before);
    if (!type) continue;
    const stale = [type.cell19, type.cell20, type.cell24]
      .some(c => c && Number(c.tileID) === before);
    if (!stale) continue;
    const x = idx % W, y = (idx / W) | 0;
    const after = TNS.resolveSolidVariant(type, x, y, before);
    if (!after || after === before) continue;
    ground[idx] = after;
    changed.push([x, y]);
  }
  // 1) Items0/edgeLayer в окрестности 3×3 восстановленных клеток
  if (changed.length && generator && typeof generator.resolveCell === 'function') {
    const visited = new Set();
    for (const [cx, cy] of changed) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const key = ny * W + nx;
        if (visited.has(key)) continue;
        visited.add(key);
        const res = generator.resolveCell(nx, ny);
        const data = map.layers[res.layer];
        if (data) data[key] = res.tile;
      }
    }
  }
  // 2) старые outer-corner края на месте диагональной пары → cell20/cell24
  let diagFixed = 0;
  if (generator && typeof generator.resolveCell === 'function') {
    for (const t of model.types) {
      const d20 = Number(t.cell20 && t.cell20.tileID) || 0;
      const d24 = Number(t.cell24 && t.cell24.tileID) || 0;
      if (!d20 && !d24) continue;
      const layerName = t.edgeLayer || 'Items0';
      const layerData = map.layers[layerName];
      if (!layerData) continue;
      const cand = new Set();
      if (t.edges) for (const r in t.edges) { const id = Number(t.edges[r]) || 0; if (id) cand.add(id); }
      if (t.edgeVariants) for (const r in t.edgeVariants) {
        for (const v of (t.edgeVariants[r] || [])) { const id = Number(v && v.tileID) || 0; if (id) cand.add(id); }
      }
      if (!cand.size) continue;
      for (let idx = 0; idx < layerData.length; idx++) {
        const before = layerData[idx];
        if (!before || !cand.has(before)) continue;
        const x = idx % W, y = (idx / W) | 0;
        const res = generator.resolveCell(x, y);
        if (!res || res.layer !== layerName) continue;
        const after = res.tile;
        if (after !== before && (after === d20 || after === d24)) {
          layerData[idx] = after;
          diagFixed++;
        }
      }
    }
  }
  // 3) клетки-«дырки»: Ground не солид типа T, но все 4 квадранта маски закрыты T
  // → Hole (cell19) на слой краёв (Items0). Заполняем только пустые клетки или
  // старые edge/диагональные тайлы этого же типа, чтобы не затирать ручные тайлы.
  let holeFixed = 0;
  if (generator && typeof generator.resolveCell === 'function') {
    for (const t of model.types) {
      const hole = Number(t.cell19 && t.cell19.tileID) || 0;
      if (!hole) continue;
      const layerName = t.edgeLayer || 'Items0';
      const layerData = map.layers[layerName];
      if (!layerData) continue;
      const own = new Set([hole]);
      if (t.edges) for (const r in t.edges) { const id = Number(t.edges[r]) || 0; if (id) own.add(id); }
      if (t.edgeVariants) for (const r in t.edgeVariants) {
        for (const v of (t.edgeVariants[r] || [])) { const id = Number(v && v.tileID) || 0; if (id) own.add(id); }
      }
      if (t.cell20) { const id = Number(t.cell20.tileID) || 0; if (id) own.add(id); }
      if (t.cell24) { const id = Number(t.cell24.tileID) || 0; if (id) own.add(id); }
      const solid = new Set((t.solids || []).map(s => Number(s.tileID)));
      for (let idx = 0; idx < ground.length; idx++) {
        const gid = ground[idx];
        if (gid && solid.has(gid)) continue;
        const cur = layerData[idx];
        if (cur && !own.has(cur)) continue;
        if (cur === hole) continue;
        const x = idx % W, y = (idx / W) | 0;
        const res = generator.resolveCell(x, y);
        if (!res || res.tile !== hole || res.layer !== layerName) continue;
        layerData[idx] = hole;
        holeFixed++;
      }
    }
  }
  if ((changed.length || diagFixed || holeFixed) && App.renderer && typeof App.renderer.invalidate === 'function') {
    App.renderer.invalidate();
  }
  return changed.length + diagFixed + holeFixed;
};

App.paintBrushCells = function(cx, cy, tileFn) {
  const map = App.mapModel;
  if (!App.activeLayer) return;
  const data = map.layers[App.activeLayer];
  const cells = App.brushCells(cx, cy);
  let changed = false;
  for (const c of cells) {
    const tx = c[0], ty = c[1];
    if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) continue;
    const idx = ty * map.W + tx;
    const v = tileFn();
    const before = data[idx];
    if (before === v) continue;
    data[idx] = v;
    changed = true;
    App.recordChange(App.activeLayer, idx, before, v);
    App.renderer.invalidateCell(tx, ty);
    App.expandStrokeBound(tx, ty);
    if (App.activeLayer === 'Ground') App.updateTNSEdgesAround(tx, ty);
  }
  // Player / respool markers can reside on Units or custom layers too.
  if (changed) App.invalidateMarkersCache();
};

App.paintTerrainCells = function(cx, cy) {
  const map = App.mapModel;
  if (!App.activeLayer) return;
  const type = App.typesModel.get(App.activeTypeId);
  if (!type || !type.solids.length) {
    if (App.statusEl) App.statusEl.textContent = 'No type selected or no solids';
    return;
  }
  const data = map.layers[App.activeLayer];
  const cells = App.brushCells(cx, cy);
  let changed = false;
  for (const c of cells) {
    const tx = c[0], ty = c[1];
    if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) continue;
    const idx = ty * map.W + tx;
    const before = data[idx];
    const after = App.pickWeightedSolid(type);
    if (before === after) continue;
    data[idx] = after;
    changed = true;
    App.recordChange(App.activeLayer, idx, before, after);
    App.renderer.invalidateCell(tx, ty);
    App.expandStrokeBound(tx, ty);
    if (App.activeLayer === 'Ground') App.updateTNSEdgesAround(tx, ty);
  }
  if (changed) App.invalidateMarkersCache();
};

// CLASSIC AUTOTILE
App.buildClassicMaskIndex = function(tsIdx) {
  const c = App.classicMaskCache.get(tsIdx);
  if (c) return c;
  const ts = App.mapModel.tilesets[tsIdx];
  const idx = new Map();
  for (const idStr in ts.tiles) {
    const id = parseInt(idStr, 10);
    const t = ts.tiles[id];
    if (!t.terrain) continue;
    const k = t.terrain.join(',');
    if (!idx.has(k)) idx.set(k, id + ts.firstgid);
  }
  App.classicMaskCache.set(tsIdx, idx);
  return idx;
};

App.findEmptyValue = function(tsIdx, targetTerr) {
  const k = tsIdx + ':' + targetTerr;
  if (App.classicEmptyCache.has(k)) return App.classicEmptyCache.get(k);
  const ts = App.mapModel.tilesets[tsIdx];
  const counts = new Map();
  for (const idStr in ts.tiles) {
    const t = ts.tiles[idStr];
    if (!t.terrain) continue;
    if (!t.terrain.some(v => v === targetTerr)) continue;
    for (const v of t.terrain) {
      if (v === targetTerr) continue;
      counts.set(v, (counts.get(v) || 0) + 1);
    }
  }
  let best = -1, bestCount = 0;
  for (const kv of counts) if (kv[1] > bestCount) { best = kv[0]; bestCount = kv[1]; }
  App.classicEmptyCache.set(k, best);
  return best;
};

App.cellHasTarget = function(tx, ty, tsIdx, targetTerr, solidTileId, layerData) {
  const map = App.mapModel;
  if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return false;
  const data = layerData || map.layers[App.activeLayer];
  if (!data) return false;
  const id = data[ty * map.W + tx];
  if (!id) return false;
  if (id === solidTileId) return true;
  const ts = App.mapModel.tilesets[tsIdx];
  const nts = App.renderer.findTileset(id);
  if (!nts || nts !== ts) return false;
  const t = nts.tiles[id - nts.firstgid];
  if (!t || !t.terrain) return false;
  return t.terrain[0] === targetTerr && t.terrain[1] === targetTerr &&
         t.terrain[2] === targetTerr && t.terrain[3] === targetTerr;
};

App.resolveClassicMask = function(tx, ty, tsIdx, targetTerr, emptyValue, solidTileId, layerData) {
  const tN  = App.cellHasTarget(tx,     ty - 1, tsIdx, targetTerr, solidTileId, layerData);
  const tS  = App.cellHasTarget(tx,     ty + 1, tsIdx, targetTerr, solidTileId, layerData);
  const tE  = App.cellHasTarget(tx + 1, ty,     tsIdx, targetTerr, solidTileId, layerData);
  const tW  = App.cellHasTarget(tx - 1, ty,     tsIdx, targetTerr, solidTileId, layerData);
  const tNW = App.cellHasTarget(tx - 1, ty - 1, tsIdx, targetTerr, solidTileId, layerData);
  const tNE = App.cellHasTarget(tx + 1, ty - 1, tsIdx, targetTerr, solidTileId, layerData);
  const tSW = App.cellHasTarget(tx - 1, ty + 1, tsIdx, targetTerr, solidTileId, layerData);
  const tSE = App.cellHasTarget(tx + 1, ty + 1, tsIdx, targetTerr, solidTileId, layerData);

  const qNW = (tNW || tN || tW) ? targetTerr : emptyValue;
  const qNE = (tNE || tN || tE) ? targetTerr : emptyValue;
  const qSW = (tSW || tS || tW) ? targetTerr : emptyValue;
  const qSE = (tSE || tS || tE) ? targetTerr : emptyValue;

  const mask = [qNW, qNE, qSW, qSE];
  if (mask[0] === emptyValue && mask[1] === emptyValue &&
      mask[2] === emptyValue && mask[3] === emptyValue) return mask;

  const idx = App.buildClassicMaskIndex(tsIdx);
  if (idx.has(mask.join(','))) return mask;

  let bestMask = mask, minDist = Infinity;
  for (const [k, id] of idx.entries()) {
    const testMask = k.split(',').map(Number);
    let dist = 0;
    for (let i = 0; i < 4; i++) {
      if (mask[i] === testMask[i]) continue;
      const wantSolid = (mask[i] === targetTerr);
      const gotSolid = (testMask[i] === targetTerr);
      if (wantSolid && !gotSolid) dist += 1;
      else if (!wantSolid && gotSolid) dist += 10;
      else dist += 100;
    }
    if (dist < minDist) { minDist = dist; bestMask = testMask; }
    if (minDist === 0) break;
  }
  return bestMask;
};

App.paintClassicCell = function(tx, ty, anchor, layerData, forcedSolid, forcedEmpty) {
  if (!anchor) return;
  const map = App.mapModel;
  if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return;
  const isTemp = !!layerData;
  if (!layerData) layerData = map.layers[App.activeLayer];
  if (!layerData) return;

  const i = ty * map.W + tx;
  const solidTileId = anchor.terrType.tile + anchor.ts.firstgid;

  if (forcedSolid && forcedSolid[i]) {
    const prev = layerData[i];
    if (prev !== solidTileId) {
      layerData[i] = solidTileId;
      if (!isTemp) {
        App.recordChange(App.activeLayer, i, prev, solidTileId);
        App.renderer.invalidateCell(tx, ty);
      }
    }
    return;
  }
  if (forcedEmpty && forcedEmpty[i]) {
    const prev = layerData[i];
    if (prev !== 0) {
      layerData[i] = 0;
      if (!isTemp) {
        App.recordChange(App.activeLayer, i, prev, 0);
        App.renderer.invalidateCell(tx, ty);
      }
    }
    return;
  }
  const before = layerData[i];
  if (before === solidTileId) return;

  const tsIdx = anchor.tsIdx;
  const terrIdx = anchor.terrIdx;
  const ev = App.findEmptyValue(tsIdx, terrIdx);
  const mask = App.resolveClassicMask(tx, ty, tsIdx, terrIdx, ev, solidTileId, layerData);
  let tileID;
  if (mask[0] === terrIdx && mask[1] === terrIdx && mask[2] === terrIdx && mask[3] === terrIdx) {
    tileID = solidTileId;
  } else if (mask[0] === ev && mask[1] === ev && mask[2] === ev && mask[3] === ev) {
    tileID = 0;
  } else {
    const idx = App.buildClassicMaskIndex(tsIdx);
    tileID = idx.get(mask.join(','));
    if (tileID === undefined) tileID = 0;
  }
  if (before === tileID) return;

  layerData[i] = tileID;
  if (!isTemp) {
    App.recordChange(App.activeLayer, i, before, tileID);
    App.renderer.invalidateCell(tx, ty);
  }
};

App.paintClassicCells = function(cx, cy) {
  const map = App.mapModel;
  if (!map || !App.activeLayer) return;
  const anchor = App.resolveClassicAnchor();
  if (!anchor) {
    if (App.statusEl) App.statusEl.textContent = 'Classic: anchor not resolved';
    return;
  }
  const solidTile = anchor.terrType.tile + anchor.ts.firstgid;
  const cells = App.brushCells(cx, cy);
  const data = map.layers[App.activeLayer];

  for (const c of cells) {
    const tx = c[0], ty = c[1];
    if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) continue;
    const i = ty * map.W + tx;
    const before = data[i];
    if (before === solidTile) continue;
    data[i] = solidTile;
    App.recordChange(App.activeLayer, i, before, solidTile);
    App.renderer.invalidateCell(tx, ty);
    App.expandStrokeBound(tx, ty);
  }
  for (const c of cells) {
    const tx = c[0], ty = c[1];
    if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      App.paintClassicCell(tx + dx, ty + dy, anchor);
    }
  }
};

App.finalizeClassicForStroke = function() {
  if (!App.strokeChanges) return;
  const m = App.strokeChanges.get(App.activeLayer);
  if (!m || !m.size) return;
  const anchor = App.resolveClassicAnchor();
  if (!anchor) return;

  const solidTile = anchor.terrType.tile + anchor.ts.firstgid;
  const painted = new Set();
  for (const [i, c] of m) if (c.after === solidTile) painted.add(i);

  const lookup = new Set();
  for (const i of painted) {
    const x = i % App.mapModel.W, y = Math.floor(i / App.mapModel.W);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= App.mapModel.W || ny >= App.mapModel.H) continue;
      const nidx = ny * App.mapModel.W + nx;
      if (!painted.has(nidx)) lookup.add(nidx);
    }
  }
  for (const i of lookup) {
    const x = i % App.mapModel.W, y = Math.floor(i / App.mapModel.W);
    App.paintClassicCell(x, y, anchor);
  }
};

App.finalizeAutotileForStroke = function() {
  if (!App.generator || !App.strokeBound) return;
  const b = App.strokeBound;
  const pad = 1 + Math.max(1, parseInt(App.brushSettings.size, 10) || 1);
  const changes = App.generator.generateRect(b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad);
  if (!changes.length) return;
  for (const c of changes) {
    App.renderer.invalidateCell(c.idx % App.mapModel.W, Math.floor(c.idx / App.mapModel.W));
    App.recordChange(c.layer, c.idx, c.before, c.after);
  }
};

// [Patch 0.7.1] endStroke — Wall Creator с отложенным применением (Shift)
App.endStroke = function() {
  if (!App.strokeChanges || !App.strokeChanges.size) {
    App.strokeChanges = null; App.strokeBound = null;
    return;
  }
  const map = App.mapModel;

  // TNSv2: перед фиксацией штриха чистим затронутую область Ground от старых
  // edge/decor-тайлов (Hole 19, диагонали 20/24) — им место на Items0.
  if (App.strokeBound && typeof App.settleTnsSolidsRect === 'function') {
    const sb = App.strokeBound;
    App.settleTnsSolidsRect(sb.x0 - 1, sb.y0 - 1, sb.x1 + 1, sb.y1 + 1, (ch) => {
      App.recordChange('Ground', ch.idx, ch.before, ch.after);
    });
  }

  const activeType = App.typesModel.get(App.activeTypeId);
  let isVoid = false;
  if (activeType && activeType.solids.length > 0) {
    for (const s of activeType.solids) {
      const ts = App.renderer.findTileset(s.tileID);
      if (ts) {
        const t = ts.tiles[s.tileID - ts.firstgid];
        if (t && t.props && (t.props.void !== undefined || t.props.wall !== undefined)) {
          isVoid = true;
          break;
        }
      }
    }
  }

  if (isVoid && App.strokeChanges.has('Ground')) {
    if (App.deferVoidRevert) {
      // Отложенное применение: сохраняем изменения и показываем кнопку ACCEPT
      const groundChanges = App.strokeChanges.get('Ground');
      for (const [idx, c] of groundChanges.entries()) {
        if (c.before !== c.after) {
          App.pendingVoidChanges.push({ idx, before: c.before, after: c.after });
        }
      }
      
      App.updateAcceptWallsVisibility();
      App.deferVoidRevert = false; // сброс флага
      
      // Удаляем Ground из текущего undo, чтобы не дублировалось
      App.strokeChanges.delete('Ground');
      
      if (App.statusEl) App.statusEl.textContent = 'Wall Creator: Нажми ACCEPT для применения';
    } else {
      // Старое поведение: откатываем Ground сразу
      const groundChanges = App.strokeChanges.get('Ground');
      const groundData = map.layers.Ground;
      for (const [idx, c] of groundChanges.entries()) {
        groundData[idx] = c.before;
        const x = idx % map.W;
        const y = Math.floor(idx / map.W);
        App.renderer.invalidateCell(x, y);
      }
      App.strokeChanges.delete('Ground');
      if (App.statusEl) App.statusEl.textContent = 'Wall Creator: Солиды скрыты, края сохранены';
    }
  }

  const layers = [];
  let total = 0;
  const touchedLayers = [];
  for (const kv of App.strokeChanges) {
    const layer = kv[0], m = kv[1];
    const real = [];
    for (const kv2 of m) {
      const i = kv2[0], c = kv2[1];
      if (c.before !== c.after) real.push({ idx: i, before: c.before, after: c.after });
    }
    if (!real.length) continue;
    layers.push({ layer, changes: real });
    touchedLayers.push(layer);
    total += real.length;
  }
  if (layers.length) {
    if (layers.length === 1) {
      map.undoStack.push({ layer: layers[0].layer, changes: layers[0].changes });
    } else {
      map.undoStack.push({ type: 'multi', layers });
    }
    if (map.undoStack.length > 50) map.undoStack.shift();
    map.redoStack.length = 0;
    if (App.statusEl && !isVoid) App.statusEl.textContent = total + ' cells changed';
    if (App.layersPanel) for (const ln of touchedLayers) App.layersPanel.flash(ln);
  }
  App.invalidateMarkersCache();
  App.strokeChanges = null; App.strokeBound = null; App.lastPaintKey = null;
};

// FLOOD / RECT / PICKER / AUTOTILE
App.floodFill = function(tx, ty, newTile) {
  if (App.tempTypeFill) {
    const map = App.mapModel;
    if (!map || !App.activeLayer) return;
    const data = map.layers[App.activeLayer];
    const targetId = data[ty * map.W + tx];
    if (!targetId) return;
    
    const targetType = App.typesModel.findBySolid(targetId);
    const activeType = App.typesModel.get(App.activeTypeId);
    
    if (!targetType || !activeType) { if (App.statusEl) App.statusEl.textContent = 'Type Fill: type not found'; return; }
    if (targetType.id === activeType.id) { if (App.statusEl) App.statusEl.textContent = 'Type Fill: target and active types match'; return; }

    const solidIds = new Set(targetType.solids.map(s => Number(s.tileID)));

    const stack = [[tx, ty]], seen = new Set(), changes = [];
    while (stack.length) {
      const p = stack.pop();
      const x = p[0], y = p[1];
      if (x < 0 || y < 0 || x >= map.W || y >= map.H) continue;
      const i = y * map.W + x;
      if (seen.has(i) || !solidIds.has(data[i])) continue;
      seen.add(i);
      // У TNS может быть несколько solid-тайлов: каждая клетка получает
      // собственный случайный solid, а не один тайл на всю заливку.
      const after = App.pickWeightedSolid(activeType);
      if (after !== data[i]) changes.push({ idx: i, before: data[i], after });
      stack.push([x+1,y],[x-1,y],[x,y+1],[x,y-1]);
    }
    if (!changes.length) return;
    for (const c of changes) data[c.idx] = c.after;
    
    let minX = map.W, maxX = 0, minY = map.H, maxY = 0;
    for (const c of changes) {
      const x = c.idx % map.W, y = Math.floor(c.idx / map.W);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    if (App.activeLayer === 'Ground' && typeof App.settleTnsSolidsRect === 'function') {
      const extra = App.settleTnsSolidsRect(minX - 1, minY - 1, maxX + 1, maxY + 1);
      for (const ch of extra) {
        const ex = changes.find(c => c.idx === ch.idx);
        if (ex) ex.after = ch.after; else changes.push(ch);
      }
    }
    App.renderer.invalidateRange(minX, minY, maxX, maxY);
    map.undoStack.push({ layer: App.activeLayer, changes });
    if (map.undoStack.length > 50) map.undoStack.shift();
    map.redoStack.length = 0;
    App.invalidateMarkersCache();
    if (App.layersPanel) App.layersPanel.flash(App.activeLayer);
    if (App.statusEl) App.statusEl.textContent = 'Type Fill: ' + changes.length + ' cells';
    return;
  }

  const map = App.mapModel;
  if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return;
  if (!App.activeLayer) return;
  const data = map.layers[App.activeLayer];
  const target = data[ty * map.W + tx];
  // newTile может быть функцией: тогда каждая клетка получает собственный
  // случайный тайл из набора кисти, а не один тайл на всю область.
  const pick = typeof newTile === 'function' ? newTile : () => newTile;
  if (typeof newTile !== 'function' && target === newTile) return;
  const stack = [[tx, ty]], seen = new Set(), region = [];
  while (stack.length) {
    const p = stack.pop();
    const x = p[0], y = p[1];
    if (x < 0 || y < 0 || x >= map.W || y >= map.H) continue;
    const i = y * map.W + x;
    if (seen.has(i) || data[i] !== target) continue;
    seen.add(i);
    region.push(i);
    stack.push([x+1,y],[x-1,y],[x,y+1],[x,y-1]);
  }
  const changes = [];
  for (const idx of region) {
    const after = pick();
    if (after !== target) changes.push({ idx, before: target, after });
  }
  if (!changes.length) return;
  for (const c of changes) data[c.idx] = c.after;
  let minX = map.W, maxX = 0, minY = map.H, maxY = 0;
  for (const c of changes) {
    const x = c.idx % map.W, y = Math.floor(c.idx / map.W);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (App.activeLayer === 'Ground' && typeof App.settleTnsSolidsRect === 'function') {
    const extra = App.settleTnsSolidsRect(minX - 1, minY - 1, maxX + 1, maxY + 1);
    for (const ch of extra) {
      const ex = changes.find(c => c.idx === ch.idx);
      if (ex) ex.after = ch.after; else changes.push(ch);
    }
  }
  App.renderer.invalidateRange(minX, minY, maxX, maxY);
  map.undoStack.push({ layer: App.activeLayer, changes });
  if (map.undoStack.length > 50) map.undoStack.shift();
  map.redoStack.length = 0;
  App.invalidateMarkersCache();
  if (App.layersPanel) App.layersPanel.flash(App.activeLayer);
  if (App.statusEl) App.statusEl.textContent = 'Fill: ' + changes.length + ' cells';
};

App.runFloodDominant = function() {
  if (!App.mapModel || !App.generator) { if (App.statusEl) App.statusEl.textContent = 'No map'; return; }
  if (!App.mapModel.layers.Ground) { if (App.statusEl) App.statusEl.textContent = 'No Ground layer'; return; }
  const changes = App.generator.floodDominant(0, 0, App.mapModel.W - 1, App.mapModel.H - 1);
  if (!changes.length) { if (App.statusEl) App.statusEl.textContent = 'FLOOD: nothing to change'; return; }
  const data = App.mapModel.layers.Ground;
  for (const c of changes) data[c.idx] = c.after;
  if (typeof App.settleTnsSolidsRect === 'function') {
    const extra = App.settleTnsSolidsRect(0, 0, App.mapModel.W - 1, App.mapModel.H - 1);
    for (const ch of extra) {
      const ex = changes.find(c => c.idx === ch.idx);
      if (ex) ex.after = ch.after; else changes.push(ch);
    }
  }
  App.renderer.invalidate();
  App.mapModel.undoStack.push({ layer: 'Ground', changes });
  if (App.mapModel.undoStack.length > 50) App.mapModel.undoStack.shift();
  App.mapModel.redoStack.length = 0;
  App.invalidateMarkersCache();
  App.renderer.render();
  if (App.layersPanel) App.layersPanel.flash('Ground');
  if (App.statusEl) App.statusEl.textContent = 'FLOOD: ' + changes.length + ' cells';
};

App.applyRect = function(x0, y0, x1, y1, tileFn) {
  const map = App.mapModel;
  if (!App.activeLayer) return;
  const minX = Math.max(0, Math.min(x0, x1));
  const maxX = Math.min(map.W - 1, Math.max(x0, x1));
  const minY = Math.max(0, Math.min(y0, y1));
  const maxY = Math.min(map.H - 1, Math.max(y0, y1));
  const data = map.layers[App.activeLayer];
  const changes = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const i = y * map.W + x;
      const before = data[i];
      const v = tileFn();
      if (before === v) continue;
      data[i] = v;
      changes.push({ idx: i, before, after: v });
    }
  }
  if (App.activeLayer === 'Ground' && typeof App.settleTnsSolidsRect === 'function') {
    const extra = App.settleTnsSolidsRect(minX - 1, minY - 1, maxX + 1, maxY + 1);
    for (const ch of extra) {
      const ex = changes.find(c => c.idx === ch.idx);
      if (ex) ex.after = ch.after; else changes.push(ch);
    }
  }
  if (!changes.length) return;
  App.renderer.invalidateRange(minX, minY, maxX, maxY);
  map.undoStack.push({ layer: App.activeLayer, changes });
  if (map.undoStack.length > 50) map.undoStack.shift();
  map.redoStack.length = 0;
  App.invalidateMarkersCache();
  if (App.layersPanel) App.layersPanel.flash(App.activeLayer);
  if (App.statusEl) App.statusEl.textContent = 'Rect: ' + changes.length + ' cells';
};

App.pickerAt = function(tx, ty) {
  const map = App.mapModel;
  if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return;
  for (let i = map.layerOrder.length - 1; i >= 0; i--) {
    const name = map.layerOrder[i];
    if (!App.renderer.isLayerVisible(name)) continue;
    const id = map.layers[name][ty * map.W + tx];
    if (id) {
      App.activeLayer = name;
      App.addToBrush(id, false);
      if (App.layersPanel) App.layersPanel.build();
      if (App.statusEl) App.statusEl.textContent = 'Picker: ' + name + ' #' + id;
      return;
    }
  }
  if (App.statusEl) App.statusEl.textContent = 'Picker: empty';
};

App.runAutotileDialog = function() {
  if (!App.mapModel || !App.generator) return;
  // AUTO runs over the whole map by default.  A map selection narrows it
  // down without four disruptive coordinate prompts.
  const sel = App.getSelectionRect ? App.getSelectionRect() : null;
  const x0 = sel ? sel.x0 : 0;
  const y0 = sel ? sel.y0 : 0;
  const x1 = sel ? (sel.x0 + sel.w - 1) : (App.mapModel.W - 1);
  const y1 = sel ? (sel.y0 + sel.h - 1) : (App.mapModel.H - 1);

  const changes = App.generator.generateRect(x0, y0, x1, y1).slice();
  // TNSv2: обновляем шансовые варианты солидов (дыра/диагонали) на Ground.
  if (App.mapModel.layers.Ground && typeof App.settleTnsSolidsRect === 'function') {
    const extra = App.settleTnsSolidsRect(x0, y0, x1, y1);
    for (const ch of extra) changes.push({ layer: 'Ground', idx: ch.idx, before: ch.before, after: ch.after });
  }
  if (!changes.length) { if (App.statusEl) App.statusEl.textContent = 'Autotile: no changes'; return; }

  const grouped = {};
  for (const c of changes) {
    if (!grouped[c.layer]) grouped[c.layer] = [];
    grouped[c.layer].push({ idx: c.idx, before: c.before, after: c.after });
  }
  const layersArr = Object.entries(grouped).map(([layer, changes]) => ({ layer, changes }));

  App.renderer.invalidateRange(x0, y0, x1, y1);
  if (layersArr.length === 1) {
    App.mapModel.undoStack.push({ layer: layersArr[0].layer, changes: layersArr[0].changes });
  } else {
    App.mapModel.undoStack.push({ type: 'multi', layers: layersArr });
  }
  if (App.mapModel.undoStack.length > 50) App.mapModel.undoStack.shift();
  App.mapModel.redoStack.length = 0;
  App.invalidateMarkersCache();
  App.renderer.render();
  if (App.layersPanel) for (const l of layersArr) App.layersPanel.flash(l.layer);
  if (App.statusEl) App.statusEl.textContent = 'Autotile: ' + changes.length + ' cells';
};

// CONCENTRIC RING FILL
App.fillRing = function(tx, ty, solidTile) {
  const map = App.mapModel;
  if (!map || !App.activeLayer) return false;
  const data = map.layers[App.activeLayer];
  if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return false;
  const target = data[ty * map.W + tx];
  if (!target) {
    if (App.statusEl) App.statusEl.textContent = 'Ring fill needs to start on a block';
    return false;
  }
  const anchor = App.resolveClassicAnchor();
  if (!anchor) return false;
  const terrIdx = anchor.terrIdx;
  const ts = anchor.ts;
  const isPartOfBlock = (id) => {
    if (!id) return false;
    if (id === solidTile) return true;
    const nts = App.renderer.findTileset(id);
    if (!nts || nts !== ts) return false;
    const t = nts.tiles[id - nts.firstgid];
    if (!t || !t.terrain) return false;
    return t.terrain.includes(terrIdx);
  };
  const region = new Set();
  const queue = [[tx, ty]];
  let minX = tx, maxX = tx, minY = ty, maxY = ty;
  while (queue.length) {
    const [cx, cy] = queue.pop();
    if (cx < 0 || cy < 0 || cx >= map.W || cy >= map.H) continue;
    const idx = cy * map.W + cx;
    if (region.has(idx)) continue;
    const id = data[idx];
    if (!isPartOfBlock(id)) continue;
    region.add(idx);
    if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
    queue.push([cx+1, cy], [cx-1, cy], [cx, cy+1], [cx, cy-1]);
  }
  if (region.size < 1) return false;
  const EXPAND_RADIUS = 15;
  const startX = Math.max(0, minX - EXPAND_RADIUS);
  const endX = Math.min(map.W - 1, maxX + EXPAND_RADIUS);
  const startY = Math.max(0, minY - EXPAND_RADIUS);
  const endY = Math.min(map.H - 1, maxY + EXPAND_RADIUS);
  const dist = new Uint16Array(map.W * map.H).fill(9999);
  const bfsQ = [];
  for (const idx of region) { dist[idx] = 0; bfsQ.push(idx); }
  let head = 0;
  while (head < bfsQ.length) {
    const curr = bfsQ[head++];
    const cx = curr % map.W, cy = Math.floor(curr / map.W);
    const cd = dist[curr];
    if (cd >= EXPAND_RADIUS) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
      const nidx = ny * map.W + nx;
      if (cd + 1 < dist[nidx]) { dist[nidx] = cd + 1; bfsQ.push(nidx); }
    }
  }
  const tempLayer = new Uint32Array(data);
  const forcedSolid = new Uint8Array(map.W * map.H);
  const forcedEmpty = new Uint8Array(map.W * map.H);
  for (let y = startY; y <= endY; y++) for (let x = startX; x <= endX; x++) {
    const idx = y * map.W + x;
    if (dist[idx] === 9999) continue;
    if (dist[idx] % 2 === 0) { tempLayer[idx] = solidTile; forcedSolid[idx] = 1; }
    else { tempLayer[idx] = 0; forcedEmpty[idx] = 1; }
  }
  for (let y = startY - 1; y <= endY + 1; y++) for (let x = startX - 1; x <= endX + 1; x++) {
    App.paintClassicCell(x, y, anchor, tempLayer, forcedSolid, forcedEmpty);
  }
  const changes = [];
  for (let y = startY - 1; y <= endY + 1; y++) for (let x = startX - 1; x <= endX + 1; x++) {
    if (x < 0 || y < 0 || x >= map.W || y >= map.H) continue;
    const realIdx = y * map.W + x;
    const before = data[realIdx];
    const after = tempLayer[realIdx];
    if (before !== after) { data[realIdx] = after; changes.push({ idx: realIdx, before, after }); }
  }
  if (changes.length) {
    map.undoStack.push({ layer: App.activeLayer, changes });
    if (map.undoStack.length > 50) map.undoStack.shift();
    map.redoStack.length = 0;
    App.invalidateMarkersCache();
    App.renderer.invalidateRange(startX - 1, startY - 1, endX + 1, endY + 1);
    if (App.statusEl) App.statusEl.textContent = 'Pyramid expanded (' + changes.length + ' cells)';
    return true;
  }
  return false;
};

// UNDO / REDO
App.doUndo = function() {
  if (!App.mapModel || !App.mapModel.canUndo()) { if (App.statusEl) App.statusEl.textContent = 'Nothing to undo'; return; }
  const entry = App.mapModel.undo();
  App.invalidateMarkersCache();
  
  // [Patch 0.7.2] Очистка pending при отмене
  App.pendingVoidChanges = [];
  if (typeof App.updateAcceptWallsVisibility === 'function') App.updateAcceptWallsVisibility();
  
  if (entry.type === 'resize') {
    App.renderer.invalidate();
    App.renderer.fitView();
    App.updateZoomLabels();
    if (App.layersPanel) App.layersPanel.build();
  } else App.invalidateEntry(entry);
  App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Undo';
};

App.doRedo = function() {
  if (!App.mapModel || !App.mapModel.canRedo()) { if (App.statusEl) App.statusEl.textContent = 'Nothing to redo'; return; }
  const entry = App.mapModel.redo();
  App.invalidateMarkersCache();
  
  // [Patch 0.7.2] Очистка pending при повторе
  App.pendingVoidChanges = [];
  if (typeof App.updateAcceptWallsVisibility === 'function') App.updateAcceptWallsVisibility();
  
  if (entry.type === 'resize') {
    App.renderer.invalidate();
    App.renderer.fitView();
    App.updateZoomLabels();
    if (App.layersPanel) App.layersPanel.build();
  } else App.invalidateEntry(entry);
  App.renderer.render();
  if (App.statusEl) App.statusEl.textContent = 'Redo';
};

App.invalidateEntry = function(entry) {
  if (!App.renderer) return;
  if (entry.type === 'resize') return;
  const list = entry.type === 'multi'
    ? entry.layers
    : [{ layer: entry.layer, changes: entry.changes }];
  for (const le of list) {
    if (!le.changes) continue;
    for (const c of le.changes) {
      const x = c.idx % App.mapModel.W, y = Math.floor(c.idx / App.mapModel.W);
      App.renderer.invalidateCell(x, y);
    }
  }
};

// MIRROR MAP
// Роли краёв TNS и куда они превращаются при отражении по X, Y или обоим осям.
// Нужно для large-rock / large-cliff и прочих edge-тайлов, у которых может не
// быть solid-тайла: генератор их не пересчитывает, поэтому заменяем сами.
const MIRROR_EDGE_ROLE = {
  x:  { N:'N', S:'S', E:'W', W:'E', NWo:'NEo', NEo:'NWo', SWo:'SEo', SEo:'SWo', NWi:'NEi', NEi:'NWi', SWi:'SEi', SEi:'SWi' },
  y:  { N:'S', S:'N', E:'E', W:'W', NWo:'SWo', SWo:'NWo', NEo:'SEo', SEo:'NEo', NWi:'SWi', SWi:'NWi', NEi:'SEi', SEi:'NEi' },
  xy: { N:'S', S:'N', E:'W', W:'E', NWo:'SEo', SEo:'NWo', NEo:'SWo', SWo:'NEo', NWi:'SEi', SEi:'NWi', NEi:'SWi', SWi:'NEi' }
};

// Карта tileID → tileID противоположной роли по всем типам с TNS.
App.buildTnsMirrorMap = function(axis) {
  const table = MIRROR_EDGE_ROLE[axis] || MIRROR_EDGE_ROLE.x;
  const out = new Map();
  const types = (App.typesModel && App.typesModel.types) || [];
  for (const t of types) {
    const e = t.edges || {};
    for (const role in table) {
      const from = Number(e[role]) || 0;
      const to = Number(e[table[role]]) || 0;
      if (from > 0 && to > 0 && from !== to && !out.has(from)) out.set(from, to);
    }
    // Варианты сторон (TNSv2): сопоставляем по порядку с вариантами
    // противоположной роли, иначе — с основным тайлом роли.
    const vars = t.edgeVariants || {};
    for (const role in table) {
      const opp = table[role];
      const fromList = Array.isArray(vars[role]) ? vars[role] : [];
      const toList = Array.isArray(vars[opp]) ? vars[opp] : [];
      for (let i = 0; i < fromList.length; i++) {
        const from = Number(fromList[i] && fromList[i].tileID) || 0;
        if (!from) continue;
        let to = toList[i] ? Number(toList[i].tileID) || 0 : 0;
        if (!to) to = Number(e[opp]) || 0;
        if (to > 0 && from !== to && !out.has(from)) out.set(from, to);
      }
      const oppList = Array.isArray(vars[opp]) ? vars[opp] : [];
      for (let i = 0; i < oppList.length; i++) {
        const from = Number(oppList[i] && oppList[i].tileID) || 0;
        if (!from) continue;
        let to = fromList[i] ? Number(fromList[i].tileID) || 0 : 0;
        if (!to) to = Number(e[role]) || 0;
        if (to > 0 && from !== to && !out.has(from)) out.set(from, to);
      }
    }
    // Диагональные edge-тайлы 20 (NW–SE) и 24 (NE–SW) меняются местами
    // при любом отражении.
    const d20 = Number(t.cell20 && t.cell20.tileID) || 0;
    const d24 = Number(t.cell24 && t.cell24.tileID) || 0;
    if (d20 > 0 && d24 > 0 && d20 !== d24) {
      if (!out.has(d20)) out.set(d20, d24);
      if (!out.has(d24)) out.set(d24, d20);
    }
  }
  return out;
};

App.mirrorMap = function(mode, layersToMirror) {
  const map = App.mapModel;
  if (!map) return;
  const W = map.W, H = map.H;
  const halfW = Math.floor(W / 2), halfH = Math.floor(H / 2);
  const undoData = [];

  // Направленные edge-тайлы TNS при отражении меняются на противоположные:
  // E→W, NWo→NEo и т.д. Для quad каждый угол получает свой тип отражения.
  const edgeMirrors = {
    x: App.buildTnsMirrorMap('x'),
    y: App.buildTnsMirrorMap('y'),
    xy: App.buildTnsMirrorMap('xy')
  };

  for (const layerName of layersToMirror) {
    const data = map.layers[layerName];
    if (!data) continue;
    const changes = [];
    const orig = new Uint32Array(data);
    // Точный tile id сохраняется; меняются только направленные края TNS на
    // противоположные роли. Обычные solid-тайлы и декор остаются как есть.
    const getNewTile = (id, axis) => {
      const m = edgeMirrors[axis];
      return (m && m.get(id)) || id;
    };
    const apply = (tx, ty, sx, sy, axis) => {
      const idx = ty * W + tx;
      const srcIdx = sy * W + sx;
      const before = data[idx];
      const after = getNewTile(orig[srcIdx], axis || 'x');
      if (before !== after) { data[idx] = after; changes.push({ idx, before, after }); }
    };
    if (mode === 'h') {
      for (let y = 0; y < H; y++) for (let x = 0; x < halfW; x++) apply(W - 1 - x, y, x, y, 'x');
    } else if (mode === 'h_inv') {
      for (let y = 0; y < H; y++) for (let x = 0; x < halfW; x++) apply(x, y, W - 1 - x, y, 'x');
    } else if (mode === 'h_rev') {
      // Зеркало-обратное: левая половина остаётся как есть, правая — это
      // левая, повёрнутая на 180° (отражена по X и перевёрнута снизу вверх).
      for (let y = 0; y < H; y++) for (let x = 0; x < halfW; x++) apply(W - 1 - x, H - 1 - y, x, y, 'xy');
    } else if (mode === 'v') {
      for (let y = 0; y < halfH; y++) for (let x = 0; x < W; x++) apply(x, H - 1 - y, x, y, 'y');
    } else if (mode === 'v_inv') {
      for (let y = 0; y < halfH; y++) for (let x = 0; x < W; x++) apply(x, y, x, H - 1 - y, 'y');
    } else if (mode === 'v_rev') {
      // Зеркало-обратное: верхняя половина остаётся как есть, нижняя — это
      // верхняя, повёрнутая на 180° (отражена по Y и перевёрнута справа налево).
      for (let y = 0; y < halfH; y++) for (let x = 0; x < W; x++) apply(W - 1 - x, H - 1 - y, x, y, 'xy');
    } else if (mode === 'quad') {
      for (let y = 0; y < halfH; y++) for (let x = 0; x < halfW; x++) {
        apply(W - 1 - x, y, x, y, 'x');
        apply(x, H - 1 - y, x, y, 'y');
        apply(W - 1 - x, H - 1 - y, x, y, 'xy');
      }
    }
    if (changes.length) undoData.push({ layer: layerName, changes });
  }

  if (layersToMirror.includes('Ground') && App.generator) {
    const edgeChanges = App.generator.generateRect(0, 0, W - 1, H - 1);
    const grouped = {};
    for (const c of edgeChanges) {
      if (!grouped[c.layer]) grouped[c.layer] = [];
      grouped[c.layer].push({ idx: c.idx, before: c.before, after: c.after });
    }
    for (const [layerName, changes] of Object.entries(grouped)) {
      if (!changes.length) continue;
      const existing = undoData.find(l => l.layer === layerName);
      if (existing) {
        const merged = new Map();
        for (const c of existing.changes) merged.set(c.idx, c);
        for (const c of changes) {
          const prev = merged.get(c.idx);
          if (prev) merged.set(c.idx, { idx: c.idx, before: prev.before, after: c.after });
          else merged.set(c.idx, c);
        }
        existing.changes = Array.from(merged.values());
      } else {
        undoData.push({ layer: layerName, changes });
      }
    }
    if (typeof App.settleTnsSolidsRect === 'function') {
      const settleChanges = App.settleTnsSolidsRect(0, 0, W - 1, H - 1);
      if (settleChanges.length) {
        const existing = undoData.find(l => l.layer === 'Ground');
        if (existing) {
          const merged = new Map();
          for (const c of existing.changes) merged.set(c.idx, c);
          for (const c of settleChanges) {
            const prev = merged.get(c.idx);
            if (prev) merged.set(c.idx, { idx: c.idx, before: prev.before, after: c.after });
            else merged.set(c.idx, c);
          }
          existing.changes = Array.from(merged.values());
        } else {
          undoData.push({ layer: 'Ground', changes: settleChanges });
        }
      }
    }
  }

  const anchor = App.resolveClassicAnchor();
  if (layersToMirror.includes('Ground') && anchor) {
    const ground = map.layers.Ground;
    const classicChanges = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const before = ground[idx];
      App.paintClassicCell(x, y, anchor, ground);
      const after = ground[idx];
      if (before !== after) classicChanges.push({ idx, before, after });
    }
    if (classicChanges.length) {
      const existing = undoData.find(l => l.layer === 'Ground');
      if (existing) {
        const mapFinal = new Map();
        for (const c of existing.changes) mapFinal.set(c.idx, c);
        for (const c of classicChanges) {
          const prev = mapFinal.get(c.idx);
          if (prev) mapFinal.set(c.idx, { idx: c.idx, before: prev.before, after: c.after });
          else mapFinal.set(c.idx, c);
        }
        existing.changes = Array.from(mapFinal.values());
      } else {
        undoData.push({ layer: 'Ground', changes: classicChanges });
      }
    }
  }

  if (undoData.length) {
    if (undoData.length === 1) map.undoStack.push({ layer: undoData[0].layer, changes: undoData[0].changes });
    else map.undoStack.push({ type: 'multi', layers: undoData });
    if (map.undoStack.length > 50) map.undoStack.shift();
    map.redoStack.length = 0;
    App.invalidateMarkersCache();
    App.renderer.invalidate();
    App.renderer.render();
    const total = undoData.reduce((s, l) => s + l.changes.length, 0);
    if (App.statusEl) App.statusEl.textContent = 'Mirror: ' + total + ' cells';
  } else {
    if (App.statusEl) App.statusEl.textContent = 'Mirror: no changes';
  }
};

// GUIDES
App.finalizeGuide = function() {
  if (!App.guideDrawStart) return;
  const s = App.guideDrawStart;
  const c = App.guideDrawCurrent || s;
  const type = App.activeGuideType;
  let helper = null;
  if (type === 'line') {
    if (s.tx === c.x && s.ty === c.y) { App.guideDrawStart = null; App.guideDrawCurrent = null; return; }
    helper = { type: 'line', x1: s.tx, y1: s.ty, x2: c.x, y2: c.y, color: '#0ff' };
  } else if (type === 'rect') {
    const x = Math.min(s.tx, c.x), y = Math.min(s.ty, c.y);
    const w = Math.abs(c.x - s.tx), h = Math.abs(c.y - s.ty);
    if (w === 0 || h === 0) { App.guideDrawStart = null; App.guideDrawCurrent = null; return; }
    helper = { type: 'rect', x, y, w, h, color: '#0ff' };
  } else if (type === 'circle') {
    const x = Math.min(s.tx, c.x), y = Math.min(s.ty, c.y);
    const w = Math.abs(c.x - s.tx), h = Math.abs(c.y - s.ty);
    if (w === 0 || h === 0) { App.guideDrawStart = null; App.guideDrawCurrent = null; return; }
    helper = { type: 'circle', x, y, w, h, color: '#0ff' };
  } else if (type === 'point') {
    helper = { type: 'point', x: s.tx, y: s.ty, color: '#0ff' };
  }
  if (helper) {
    App.helpers.push(helper);
    if (typeof App.renderGuidesList === 'function') App.renderGuidesList();
    if (App.statusEl) App.statusEl.textContent = 'Guide added: ' + helper.type + ' (' + App.helpers.length + ' total)';
  }
  App.guideDrawStart = null;
  App.guideDrawCurrent = null;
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

App.addGuideWithSymmetry = function(baseGuide) {
  const map = App.mapModel;
  if (!map) return;
  const W = map.W, H = map.H;
  App.helpers.push(baseGuide);
  const getMirrored = (g, mode) => {
    const ng = JSON.parse(JSON.stringify(g));
    ng.opacity = 0.5;
    ng.color = '#0a8';
    const mirrorPt = (pt) => {
      const nx = pt.x, ny = pt.y;
      if (mode === 'h') pt.x = W - 1 - nx;
      if (mode === 'v') pt.y = H - 1 - ny;
      if (mode === 'd') { pt.x = ny; pt.y = nx; }
      if (mode === 'ad') { pt.x = H - 1 - ny; pt.y = W - 1 - nx; }
    };
    if (ng.type === 'line') {
      const p1 = { x: ng.x1, y: ng.y1 }, p2 = { x: ng.x2, y: ng.y2 };
      mirrorPt(p1); mirrorPt(p2);
      ng.x1 = p1.x; ng.y1 = p1.y; ng.x2 = p2.x; ng.y2 = p2.y;
    } else if (ng.type === 'rect' || ng.type === 'circle') {
      const p1 = { x: ng.x, y: ng.y }, p2 = { x: ng.x + ng.w, y: ng.y + ng.h };
      mirrorPt(p1); mirrorPt(p2);
      ng.x = Math.min(p1.x, p2.x); ng.y = Math.min(p1.y, p2.y);
      ng.w = Math.abs(p2.x - p1.x); ng.h = Math.abs(p2.y - p1.y);
    } else if (ng.type === 'point') {
      const p = { x: ng.x, y: ng.y };
      mirrorPt(p);
      ng.x = p.x; ng.y = p.y;
    }
    return ng;
  };
  if (App.guideSymmetry.h) App.helpers.push(getMirrored(baseGuide, 'h'));
  if (App.guideSymmetry.v) App.helpers.push(getMirrored(baseGuide, 'v'));
  if (App.guideSymmetry.d) App.helpers.push(getMirrored(baseGuide, 'd'));
  if (App.guideSymmetry.ad) App.helpers.push(getMirrored(baseGuide, 'ad'));
  if (typeof App.renderGuidesList === 'function') App.renderGuidesList();
  if (App.statusEl) App.statusEl.textContent = 'Guide added +' + App.helpers.length + ' helpers';
  App.renderer.render();
};

})(window.RWEditor = window.RWEditor || {});
