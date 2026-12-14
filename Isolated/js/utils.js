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
  },

  // Чтение ZIP/RWmod (store и deflate). Возвращает [{ name, data: Uint8Array }].
  readZip(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const min = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP: end of central directory not found');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = [];
    for (let n = 0; n < count; n++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014B50) {
        throw new Error('ZIP: bad central directory entry');
      }
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOffset = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;

      if (!name || name.endsWith('/')) continue;
      if (localOffset + 30 > u8.length || dv.getUint32(localOffset, true) !== 0x04034B50) {
        throw new Error('ZIP: bad local header for ' + name);
      }
      const dataStart = localOffset + 30 +
        dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true);
      const raw = u8.subarray(dataStart, Math.min(u8.length, dataStart + compSize));
      let data;
      if (method === 0) data = raw;
      else if (method === 8) data = pako.inflateRaw(raw);
      else throw new Error('ZIP: unsupported compression method ' + method + ' in ' + name);
      out.push({ name, data });
    }
    return out;
  }
};

// ═══════════════════════════════════════════════
// MARKERS
// ═══════════════════════════════════════════════
RW.Markers = {
  // 10 базовых цветов RW, циклично: team 0,10,20 → green; 1,11,21 → red; ...
  // Порядок как у игровых маркеров: 1 green, 2 red, 3 blue, 4 yellow, 5 cyan,
  // 6 pale blue, 7 black, 8 magenta, 9 orange, 10 purple.
  TEAM_COLORS: [
    '#2ecc40', // 0 green
    '#e21b1b', // 1 red
    '#2a3cff', // 2 blue
    '#ffe100', // 3 yellow
    '#3fe0e0', // 4 cyan
    '#cfe8f2', // 5 pale blue
    '#000000', // 6 black
    '#f21fe0', // 7 magenta
    '#ff8a1e', // 8 orange
    '#7e3f9e'  // 9 purple
  ],

  // Размеры в ТАЙЛАХ. userScale — из настроек.
  RADIUS_TILES: 5.0,       // радиус круга старта
  DOT_RADIUS_TILES: 2.5,   // радиус точки respool
  FONT_RATIO: 0.8,         // цифра = 80% от диаметра круга

  colorFor(team) {
    return this.TEAM_COLORS[((team % 10) + 10) % 10] || '#ffffff';
  },

  // Маркер старта: тёмно-серый круг + цифра цвета игрока.
  // Цветной остаётся только цифра — сам круг всегда серый.
  // 7-й игрок (team 6) чёрный: цифра чёрная с тонкой белой обводкой.
  drawStart(ctx, cx, cy, circR, team, fontPx) {
    ctx.save();

    ctx.beginPath();
    ctx.arc(cx, cy, circR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(42,42,42,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(150,150,150,0.45)';
    ctx.lineWidth = Math.max(1, circR * 0.05);
    ctx.stroke();

    const txt = String(team + 1);
    ctx.font = 'bold ' + fontPx + 'px "Arial Black", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (((team % 10) + 10) % 10 === 6) {
      // Чёрную цифру видно только благодаря белому контуру.
      ctx.lineWidth = Math.max(1, fontPx * 0.07);
      ctx.strokeStyle = '#ffffff';
      ctx.strokeText(txt, cx, cy);
      ctx.fillStyle = '#000000';
      ctx.fillText(txt, cx, cy);
    } else {
      // Тонкий тёмный контур держит цветную цифру читаемой на любом фоне.
      ctx.lineWidth = Math.max(1, fontPx * 0.06);
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.strokeText(txt, cx, cy);
      ctx.fillStyle = this.colorFor(team);
      ctx.fillText(txt, cx, cy);
    }

    ctx.restore();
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