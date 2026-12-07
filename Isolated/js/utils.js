(function(RW){
'use strict';

RW.Utils = {
  b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },

  bytesToB64(bytes) {
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin);
  },

  encodeUint32LE(arr) {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const compressed = pako.deflate(bytes);
    return RW.Utils.bytesToB64(compressed);
  },

  decodeUint32LE(b64) {
    let bytes = RW.Utils.b64ToBytes(b64.replace(/\s+/g, ''));
    bytes = pako.inflate(bytes);
    return new Uint32Array(bytes.buffer.slice(
      bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  },

  download(filename, content, type) {
    const blob = (content instanceof Blob)
      ? content
      : new Blob([content], { type: type || 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  },

  esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  // ─── JSON ⇄ base64(zlib) для свойств проекта ───
  compressJson(obj) {
    const text = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(text);
    return RW.Utils.bytesToB64(pako.deflate(bytes));
  },

  decompressJson(b64) {
    let bytes = RW.Utils.b64ToBytes(String(b64 || '').replace(/\s+/g, ''));
    bytes = pako.inflate(bytes);
    return JSON.parse(new TextDecoder().decode(bytes));
  },

  // ─── ZIP (store, без сжатия) ───
  crc32(bytes) {
    if (!RW.Utils._crcTable) {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
      }
      RW.Utils._crcTable = table;
    }
    const t = RW.Utils._crcTable;
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  },

  // files: [{ name, data: Uint8Array | string }]
  createZip(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const data = (f.data instanceof Uint8Array)
        ? f.data
        : enc.encode(String(f.data == null ? '' : f.data));
      const crc = RW.Utils.crc32(data);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);        // version needed
      lv.setUint16(6, 0x0800, true);    // UTF-8 names
      lv.setUint16(8, 0, true);         // method: store
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, data);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);        // version made by
      cv.setUint16(6, 20, true);        // version needed
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);        // method
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);   // local header offset
      ch.set(nameBytes, 46);
      centralParts.push(ch);

      offset += lh.length + data.length;
    }

    const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    const total = offset + centralSize + eocd.length;
    const out = new Uint8Array(total);
    let p = 0;
    for (const part of localParts) { out.set(part, p); p += part.length; }
    for (const part of centralParts) { out.set(part, p); p += part.length; }
    out.set(eocd, p);
    return out;
  }
};

// ═══════════════════════════════════════════════
// MARKERS
// ═══════════════════════════════════════════════
RW.Markers = {
  // 10 базовых цветов RW, циклично: team 0,10,20 → green; 1,11,21 → red; ...
  TEAM_COLORS: [
    '#4ade80', // 0 green
    '#ef4444', // 1 red
    '#3b82f6', // 2 blue
    '#eab308', // 3 yellow
    '#a855f7', // 4 purple
    '#06b6d4', // 5 cyan
    '#f97316', // 6 orange
    '#ec4899', // 7 pink
    '#84cc16', // 8 lime
    '#8b5cf6'  // 9 violet
  ],

  // Размеры в ТАЙЛАХ. userScale — из настроек.
  RADIUS_TILES: 5.0,       // радиус круга старта
  DOT_RADIUS_TILES: 2.5,   // радиус точки respool
  FONT_RATIO: 0.8,         // цифра = 80% от диаметра круга

  colorFor(team) {
    return this.TEAM_COLORS[((team % 10) + 10) % 10] || '#ffffff';
  },

  // Возвращает { starts:[{x,y,team}], respools:[{x,y}] }
  find(mapModel) {
    const empty = { starts: [], respools: [] };
    if (!mapModel) return empty;

    const tileInfo = new Map();
    for (const ts of mapModel.tilesets) {
      for (const idStr in ts.tiles) {
        const localID = parseInt(idStr, 10);
        const t = ts.tiles[localID];
        if (!t || !t.props) continue;
        const p = t.props;

        const hasRes = Object.prototype.hasOwnProperty.call(p, 'res_pool');
        const hasTeam = p.team != null && p.team !== '';
        const isCC = p.unit === 'commandCenter';

        if (!hasRes && !(hasTeam && isCC)) continue;

        tileInfo.set(ts.firstgid + localID, {
          res_pool: hasRes,
          isCC: hasTeam && isCC,
          team: hasTeam ? (parseInt(p.team, 10) || 0) : null
        });
      }
    }
    if (!tileInfo.size) return empty;

    const starts = [];
    const respools = [];
    const seenStart = new Set();
    const seenRes = new Set();

    for (let y = 0; y < mapModel.H; y++) {
      for (let x = 0; x < mapModel.W; x++) {
        const idx = y * mapModel.W + x;
        for (const lname of mapModel.layerOrder) {
          const id = mapModel.layers[lname][idx];
          if (!id) continue;
          const info = tileInfo.get(id);
          if (!info) continue;
          if (info.res_pool && !seenRes.has(idx)) {
            respools.push({ x, y });
            seenRes.add(idx);
          }
          if (info.isCC && info.team != null && !seenStart.has(idx)) {
            starts.push({ x, y, team: info.team });
            seenStart.add(idx);
          }
        }
      }
    }
    return { starts, respools };
  }
};

})(window.RWEditor = window.RWEditor || {});