(function(RW){
'use strict';

const DIRS = [
  { dx:  0, dy: -1, ortho: true,  order: 0 },
  { dx:  0, dy:  1, ortho: true,  order: 1 },
  { dx:  1, dy:  0, ortho: true,  order: 2 },
  { dx: -1, dy:  0, ortho: true,  order: 3 },
  { dx: -1, dy: -1, ortho: false, order: 4 },
  { dx:  1, dy: -1, ortho: false, order: 5 },
  { dx: -1, dy:  1, ortho: false, order: 6 },
  { dx:  1, dy:  1, ortho: false, order: 7 }
];

const ORTHO_DIRS = [[0,-1],[0,1],[1,0],[-1,0]];

function maskToRole(nw, ne, sw, se) {
  const c = (nw?1:0) + (ne?1:0) + (sw?1:0) + (se?1:0);
  if (c === 0 || c === 4) return null;
  if (c === 3) {
    if (!nw) return 'NWi';
    if (!ne) return 'NEi';
    if (!sw) return 'SWi';
    if (!se) return 'SEi';
  }
  if (c === 2) {
    if (nw && ne) return 'S';
    if (sw && se) return 'N';
    if (nw && sw) return 'E';
    if (ne && se) return 'W';
    if (nw && se) return 'NWo';
    if (ne && sw) return 'NEo';
  }
  if (c === 1) {
    if (nw) return 'SEo';
    if (ne) return 'SWo';
    if (sw) return 'NEo';
    if (se) return 'NWo';
  }
  return null;
}

class Generator {
  constructor(getMap, getTypeOfTile) {
    this.getMap = getMap;
    this.getTypeOfTile = getTypeOfTile;
  }

  typeAt(tx, ty) {
    const map = this.getMap();
    if (!map) return null;
    if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return null;
    const g = map.layers.Ground;
    if (!g) return null;
    const id = g[ty * map.W + tx];
    if (!id) return null;
    return this.getTypeOfTile(id);
  }

  pickDominant(tx, ty) {
    const self = this.typeAt(tx, ty);
    const selfP = self ? self.priority : -1;
    let best = null;
    for (const d of DIRS) {
      const n = this.typeAt(tx + d.dx, ty + d.dy);
      if (!n) continue;
      if (n.priority <= selfP) continue;
      if (!best) { best = { type: n, dir: d }; continue; }
      if (n.priority > best.type.priority) { best = { type: n, dir: d }; continue; }
      if (n.priority < best.type.priority) continue;
      if (d.ortho && !best.dir.ortho) { best = { type: n, dir: d }; continue; }
      if (!d.ortho && best.dir.ortho) continue;
      if (d.order < best.dir.order) best = { type: n, dir: d };
    }
    return best;
  }

  resolveEdge(tx, ty, bestOpt) {
    const map = this.getMap();
    if (!map) return 0;
    
    const best = bestOpt || this.pickDominant(tx, ty);
    if (!best) return 0;
    const T = best.type;

    // ─── ДЕБАГ-ЛОГ ───
    if (map.layers.Ground[ty * map.W + tx] === 132) {
      console.log('Debug Cell 132:', {
        groundId: map.layers.Ground[ty * map.W + tx],
        selfType: this.typeAt(tx, ty) ? this.typeAt(tx, ty).name : null
      });
    }

    // ─── ПРОВЕРКА: если на Ground лежит солид текущего типа T, край не ставим ───
    const groundId = map.layers.Ground[ty * map.W + tx];
    if (groundId) {
      const isSolidOfT = (RW.TNS && typeof RW.TNS.isSolidOf === 'function')
        ? RW.TNS.isSolidOf(T, groundId)
        : T.solids.some(s => Number(s.tileID) === Number(groundId));
      if (isSolidOfT) return 0;
    }
    // ───────────────────────────────────────────────────────────────────────────

    const tN  = this.typeAt(tx,     ty - 1) === T;
    const tS  = this.typeAt(tx,     ty + 1) === T;
    const tE  = this.typeAt(tx + 1, ty    ) === T;
    const tW  = this.typeAt(tx - 1, ty    ) === T;
    const tNW = this.typeAt(tx - 1, ty - 1) === T;
    const tNE = this.typeAt(tx + 1, ty - 1) === T;
    const tSW = this.typeAt(tx - 1, ty + 1) === T;
    const tSE = this.typeAt(tx + 1, ty + 1) === T;

    const qNW = (tNW || tN || tW) ? 1 : 0;
    const qNE = (tNE || tN || tE) ? 1 : 0;
    const qSW = (tSW || tS || tW) ? 1 : 0;
    const qSE = (tSE || tS || tE) ? 1 : 0;

    // Все 4 квадранта закрыты целевым типом, но на Ground здесь не солид T:
    // клетка-«дырка» внутри области типа → Hole (cell19) на слой краёв (Items0).
    // Ground не трогаем: тайл Hole прозрачен в центре.
    if (qNW && qNE && qSW && qSE) {
      const hole = Number(T.cell19 && T.cell19.tileID) || 0;
      return hole;
    }

    const role = maskToRole(qNW, qNE, qSW, qSE);
    if (!role) return 0;

    if (RW.TNS && typeof RW.TNS.resolveEdgeTile === 'function') {
      return RW.TNS.resolveEdgeTile(T, role, tx, ty,
        { nw: !!qNW, ne: !!qNE, sw: !!qSW, se: !!qSE });
    }
    const edges = T.edges || {};
    return edges[role] || 0;
  }

  // Клетка слоя краёв/декора: слой, тайл и контекст для вызывающего кода.
  resolveCell(tx, ty) {
    const map = this.getMap();
    const best = this.pickDominant(tx, ty);
    const self = this.typeAt(tx, ty);
    const targetType = (best && best.type) ? best.type : self;
    const layer = (targetType && targetType.edgeLayer) ? targetType.edgeLayer : 'Items0';
    let tile = this.resolveEdge(tx, ty, best);
    if (!tile && self && targetType && targetType.id === self.id && RW.TNS &&
        map && map.layers.Ground) {
      const gid = map.layers.Ground[ty * map.W + tx];
      if (gid && RW.TNS.isSolidOf(self, gid)) {
        // Hole (19) и Decor (23) — оверлеи на слое краёв/Items0 поверх солида.
        // Hole имеет приоритет, если шанс выпал на обе клетки.
        if (typeof RW.TNS.resolveHoleTile === 'function') {
          tile = RW.TNS.resolveHoleTile(self, tx, ty);
        }
        if (!tile) tile = RW.TNS.resolveDecorTile(self, tx, ty);
      }
    }
    return { layer, tile, best, self, targetType };
  }

  generateRect(x0, y0, x1, y1) {
    const map = this.getMap();
    if (!map) return [];

    const minX = Math.max(0, Math.min(x0, x1));
    const maxX = Math.min(map.W - 1, Math.max(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxY = Math.min(map.H - 1, Math.max(y0, y1));

    const result = [];
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = y * map.W + x;
        const res = typeof this.resolveCell === 'function'
          ? this.resolveCell(x, y)
          : null;
        const best = res ? res.best : this.pickDominant(x, y);
        const self = res ? res.self : this.typeAt(x, y);

        // Если best нет, значит мы внутри солида. Берем слой краев текущего типа (self)
        const targetType = res ? res.targetType : ((best && best.type) ? best.type : self);
        const targetLayer = res ? res.layer
          : ((targetType && targetType.edgeLayer) ? targetType.edgeLayer : 'Items0');

        const targetData = map.layers[targetLayer];
        if (!targetData) continue;

        let after = res ? res.tile : this.resolveEdge(x, y, best);

        // ─── Двойная страховка ───
        if (best && best.type) {
          const selfId = map.layers.Ground[idx];
          if (selfId) {
            const isSolidOfBest = RW.TNS && typeof RW.TNS.isSolidOf === 'function'
              ? RW.TNS.isSolidOf(best.type, selfId)
              : best.type.solids.some(s => Number(s.tileID) === Number(selfId));
            if (isSolidOfBest) { after = 0; }
          }
        }
        // ─────────────────────────

        const before = targetData[idx];

        if (before !== after) {
          targetData[idx] = after;
          result.push({ layer: targetLayer, idx, before, after });
        }
      }
    }
    return result;
  }

  generateAround(tx, ty, r) {
    return this.generateRect(tx - r, ty - r, tx + r, ty + r);
  }

  floodDominant(x0, y0, x1, y1) {
    const map = this.getMap();
    const ground = map.layers.Ground;
    if (!ground) return [];

    const minX = Math.max(0, Math.min(x0, x1));
    const maxX = Math.min(map.W - 1, Math.max(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxY = Math.min(map.H - 1, Math.max(y0, y1));

    const typeCache = new Map();
    const getType = (id) => {
      if (!typeCache.has(id)) typeCache.set(id, this.getTypeOfTile(id));
      return typeCache.get(id);
    };

    const origGround = new Uint32Array(ground);
    const changes = [];

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = y * map.W + x;
        const selfId = origGround[idx];
        if (!selfId) continue;
        const selfType = getType(selfId);
        if (!selfType) continue;

        const groups = new Map();
        for (const [dx, dy] of ORTHO_DIRS) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= map.W || ny >= map.H) continue;
          const nid = origGround[ny * map.W + nx];
          if (!nid) continue;
          const nt = getType(nid);
          if (!nt) continue;
          if (!groups.has(nt.id)) groups.set(nt.id, { type: nt, ids: [] });
          groups.get(nt.id).ids.push(nid);
        }

        let best = null;
        for (const g of groups.values()) {
          if (g.ids.length < 3) continue;
          if (g.type.priority <= selfType.priority) continue;
          if (!best || g.type.priority > best.type.priority) best = g;
        }
        if (!best) continue;

        const idCounts = new Map();
        for (const id of best.ids) idCounts.set(id, (idCounts.get(id) || 0) + 1);
        let topId = best.ids[0], topCount = 0;
        for (const [id, c] of idCounts) {
          if (c > topCount) { topId = id; topCount = c; }
        }
        if (topId !== selfId) changes.push({ idx, before: selfId, after: topId });
      }
    }
    return changes;
  }
}

RW.Generator = Generator;
})(window.RWEditor = window.RWEditor || {});