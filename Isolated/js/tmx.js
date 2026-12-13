(function(RW){
'use strict';
const U = RW.Utils;

// ─────────────────────────────────────────────
// EMBEDDED IMAGE HELPERS
// ─────────────────────────────────────────────
function sniffImageMime(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 &&
      bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4D) return 'image/bmp';
  return null;
}

// Принимает base64 из свойства тайлсета в любом виде: с переносами строк,
// с префиксом data:, URL-safe алфавитом, без паддинга.
// Возвращает валидный data URL или null.
function b64ToImageDataUrl(raw) {
  let b64 = (raw || '').replace(/\s+/g, '');
  if (!b64) return null;

  let mime = 'image/png';
  const m = b64.match(/^data:([^;,]+);base64,(.*)$/i);
  if (m) { mime = m[1]; b64 = m[2]; }

  b64 = b64.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';

  let bytes = null;
  try { bytes = U.b64ToBytes(b64); } catch (e) { bytes = null; }
  if (!bytes) {
    // Последняя попытка: выкинуть всё, что не входит в base64-алфавит.
    const cleaned = b64.replace(/[^A-Za-z0-9+/=]/g, '');
    if (!cleaned) return null;
    try { bytes = U.b64ToBytes(cleaned); b64 = cleaned; } catch (e) { return null; }
  }

  const sniffed = sniffImageMime(bytes);
  if (sniffed) mime = sniffed;
  else if (!m) return null; // не похоже на картинку и MIME не задан явно

  return 'data:' + mime + ';base64,' + b64;
}

// Свойство может храниться как в тексте элемента, так и в атрибуте value.
function readPropertyValue(p) {
  const v = p.getAttribute('value');
  if (v != null && v !== '') return v;
  return p.textContent || '';
}

// Стандартное TMX-изображение внутри файла: <image><data encoding="base64">...
function readImageXmlData(imageEl) {
  if (!imageEl) return null;
  const dataEl = imageEl.querySelector(':scope > data');
  if (!dataEl) return null;
  const encoding = dataEl.getAttribute('encoding');
  const compression = dataEl.getAttribute('compression');
  if (encoding !== 'base64') return null;
  const raw = (dataEl.textContent || '').replace(/\s+/g, '');
  if (!raw) return null;
  try {
    let bytes = U.b64ToBytes(raw);
    if (compression === 'zlib') bytes = pako.inflate(bytes);
    else if (compression === 'gzip') bytes = pako.ungzip(bytes);
    return U.bytesToB64(bytes);
  } catch (e) {
    return null;
  }
}

// ─────────────────────────────────────────────
// PARSE
// ─────────────────────────────────────────────
function parse(xmlText) {
  if (xmlText.charCodeAt(0) === 0xFEFF) xmlText = xmlText.slice(1);

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    const msg = doc.querySelector('parsererror').textContent || 'XML parse error';
    throw new Error(msg.trim().slice(0, 200));
  }
  const mapEl = doc.querySelector('map');
  if (!mapEl) throw new Error('No <map> element');

  const W = parseInt(mapEl.getAttribute('width'), 10);
  const H = parseInt(mapEl.getAttribute('height'), 10);
  const tw = parseInt(mapEl.getAttribute('tilewidth'), 10);
  const th = parseInt(mapEl.getAttribute('tileheight'), 10);
  const orientation = mapEl.getAttribute('orientation') || 'orthogonal';
  const renderorder = mapEl.getAttribute('renderorder') || 'right-down';
  const version = mapEl.getAttribute('version') || '1.2';

  const mapProps = {};
  const propsEl = mapEl.querySelector(':scope > properties');
  if (propsEl) for (const p of propsEl.querySelectorAll('property')) {
    mapProps[p.getAttribute('name')] = p.getAttribute('value') ?? p.textContent ?? '';
  }
  const typesConfigRaw = mapProps.types_config || null;
  const libraryRaw = mapProps.webtiled_library || null;
  const atlasProjectsRaw = mapProps.webtiled_atlases || null;

  const tilesets = [];
  for (const tsEl of mapEl.querySelectorAll(':scope > tileset')) {
    const firstgid = parseInt(tsEl.getAttribute('firstgid'), 10);
    const externalSource = tsEl.getAttribute('source');
    const name = tsEl.getAttribute('name') || '(unnamed)';
    const columns = parseInt(tsEl.getAttribute('columns'), 10) || 1;
    const tilecount = parseInt(tsEl.getAttribute('tilecount'), 10) || 0;
    const tsTw = parseInt(tsEl.getAttribute('tilewidth'), 10) || tw;
    const tsTh = parseInt(tsEl.getAttribute('tileheight'), 10) || th;

    let imageDataUrl = null;
    let embeddedPngB64 = null;
    let atlasId = null;
    const tsProps = tsEl.querySelector(':scope > properties');
    if (tsProps) for (const p of tsProps.querySelectorAll(':scope > property')) {
      const pName = p.getAttribute('name');
      if (pName === 'embedded_png') {
        embeddedPngB64 = readPropertyValue(p).replace(/\s+/g, '');
      } else if (pName === 'webtiled_atlas_id') {
        atlasId = readPropertyValue(p) || null;
      }
    }

    const imageEl = tsEl.querySelector(':scope > image');
    const imageSource = imageEl ? imageEl.getAttribute('source') : null;
    const imageW = imageEl ? parseInt(imageEl.getAttribute('width'), 10) : 0;
    const imageH = imageEl ? parseInt(imageEl.getAttribute('height'), 10) : 0;

    // Если embedded_png нет или он битый — пробуем стандартное TMX <image><data>.
    imageDataUrl = b64ToImageDataUrl(embeddedPngB64);
    if (!imageDataUrl) {
      const xmlDataB64 = readImageXmlData(imageEl);
      if (xmlDataB64) {
        imageDataUrl = b64ToImageDataUrl(xmlDataB64);
        if (imageDataUrl) embeddedPngB64 = xmlDataB64;
      }
    }

    const terrainTypes = [];
    const terrEl = tsEl.querySelector(':scope > terraintypes');
    if (terrEl) for (const t of terrEl.querySelectorAll('terrain')) {
      terrainTypes.push({
        name: t.getAttribute('name') || '',
        tile: parseInt(t.getAttribute('tile'), 10) || 0
      });
    }

    const tiles = {};
    for (const tileEl of tsEl.querySelectorAll(':scope > tile')) {
      const id = parseInt(tileEl.getAttribute('id'), 10);
      const terrainAttr = tileEl.getAttribute('terrain');
      const terrain = terrainAttr
        ? terrainAttr.split(',').map(v => parseInt(v, 10)) : null;
      const props = {};
      const tPropsEl = tileEl.querySelector(':scope > properties');
      if (tPropsEl) for (const p of tPropsEl.querySelectorAll('property')) {
        props[p.getAttribute('name')] = p.getAttribute('value') ?? '';
      }
      tiles[id] = { terrain, props };
    }

    const xmlStr = new XMLSerializer().serializeToString(tsEl);

    tilesets.push({
      firstgid, name, columns, tilecount,
      tileW: tsTw, tileH: tsTh,
      image: null, imageDataUrl, embeddedPngB64,
      imageSource, imageW, imageH, externalSource,
      atlasId,
      terrainTypes, tiles,
      xmlStr,
      _dirty: false
    });
  }
  tilesets.sort((a, b) => a.firstgid - b.firstgid);

  const layers = {};
  const layerOrder = [];
  const layerOriginalXml = {};
  const skipped = [];

  for (const lEl of mapEl.querySelectorAll(':scope > layer')) {
    const lname = lEl.getAttribute('name');
    const dataEl = lEl.querySelector(':scope > data');
    if (!dataEl) { skipped.push(lname + ' (no data)'); continue; }

    const encoding = dataEl.getAttribute('encoding');
    const compression = dataEl.getAttribute('compression');
    let arr = null;

    try {
      if (encoding === 'base64') {
        let bytes = U.b64ToBytes((dataEl.textContent || '').replace(/\s+/g, ''));
        if (compression === 'zlib') bytes = pako.inflate(bytes);
        else if (compression === 'gzip') bytes = pako.ungzip(bytes);
        else if (compression) {
          skipped.push(lname + ' (compression ' + compression + ')'); continue;
        }
        if (bytes.byteLength !== W * H * 4) {
          skipped.push(lname + ' (size)'); continue;
        }
        arr = new Uint32Array(bytes.buffer.slice(
          bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      } else if (encoding === 'csv') {
        const vals = (dataEl.textContent || '').trim().split(/[,\s]+/)
          .map(v => parseInt(v, 10) || 0);
        if (vals.length !== W * H) { skipped.push(lname + ' (csv)'); continue; }
        arr = new Uint32Array(vals);
      } else {
        skipped.push(lname + ' (enc ' + encoding + ')'); continue;
      }
    } catch (e) {
      skipped.push(lname + ' (' + e.message + ')'); continue;
    }

    let finalName = lname;
    if (layers[finalName]) {
      let i = 1;
      while (layers[lname + '_' + i]) i++;
      finalName = lname + '_' + i;
    }
    layers[finalName] = arr;
    layerOrder.push(finalName);
    layerOriginalXml[finalName] = {
      name: lname,
      width: parseInt(lEl.getAttribute('width'), 10) || W,
      height: parseInt(lEl.getAttribute('height'), 10) || H,
      opacity: lEl.getAttribute('opacity'),
      visible: lEl.getAttribute('visible')
    };
  }

  return {
    W, H, tw, th, orientation, renderorder, version,
    mapProps, tilesets, layers, layerOrder,
    layerOriginalXml, skipped,
    rawXml: xmlText,
    typesConfigRaw, libraryRaw, atlasProjectsRaw
  };
}

// ─────────────────────────────────────────────
// Fixed visual-only image host. For a relative TMX source, only its basename
// matters: terrain/bitmaps/foo.png and ridges/bitmaps/foo.png both resolve to
// https://teoshebo.github.io/ridges/bitmaps/foo.png.
const VISUAL_TILESET_BASE = 'https://teoshebo.github.io/ridges/bitmaps/';
const VISUAL_TSX_BASE = 'https://teoshebo.github.io/ridges/terrain/';
const visualImageCache = new Map();
const visualTsxCache = new Map();

function getVisualTsxUrl(source) {
  if (!source) return null;
  const filename = String(source).trim().replace(/\\/g, '/').split('/').filter(Boolean).pop();
  if (!filename) return null;
  let decoded = filename;
  try { decoded = decodeURIComponent(filename); } catch (_) { /* retain raw filename */ }
  return VISUAL_TSX_BASE + encodeURIComponent(decoded);
}

async function loadExternalTilesets(map) {
  await Promise.all(map.tilesets.map(async (ts) => {
    if (!ts.externalSource) return;
    const url = getVisualTsxUrl(ts.externalSource);
    if (!url) return;
    let request = visualTsxCache.get(url);
    if (!request) {
      request = fetch(url).then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      }).catch((error) => {
        visualTsxCache.delete(url);
        console.warn('External TSX failed:', ts.name, url, error.message);
        return null;
      });
      visualTsxCache.set(url, request);
    }
    const xml = await request;
    if (!xml) return;
    try {
      const tsDoc = new DOMParser().parseFromString(xml, 'application/xml');
      const tsRoot = tsDoc.documentElement;
      if (!tsRoot || tsRoot.tagName !== 'tileset' || tsDoc.querySelector('parsererror')) return;
      const wrapper = new DOMParser().parseFromString(
        '<map width="1" height="1" tilewidth="' + map.tw + '" tileheight="' + map.th + '"></map>',
        'application/xml');
      const node = wrapper.importNode(tsRoot, true);
      node.setAttribute('firstgid', ts.firstgid);
      wrapper.documentElement.appendChild(node);
      const enriched = parse(new XMLSerializer().serializeToString(wrapper)).tilesets[0];
      if (!enriched) return;
      const firstgid = ts.firstgid;
      Object.assign(ts, enriched, { firstgid, externalSource: ts.externalSource });
    } catch (error) {
      console.warn('External TSX parse failed:', ts.name, url, error.message);
    }
  }));
}

function getVisualImageSources(source) {
  if (!source) return [];
  const raw = String(source).trim();
  if (!raw) return [];
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|data:|blob:)/i.test(raw)) return [raw];

  // Strip any directory path (including Windows separators) and keep only
  // the filename. Thus local/isolated paths map to the same fixed host URL.
  const filename = raw.replace(/\\/g, '/').split('/').filter(Boolean).pop();
  if (!filename) return [raw];
  let decodedFilename = filename;
  try { decodedFilename = decodeURIComponent(filename); } catch (_) { /* keep raw filename */ }
  const hosted = VISUAL_TILESET_BASE + encodeURIComponent(decodedFilename);
  return hosted === raw ? [hosted] : [hosted, raw];
}

function loadImageOnce(src) {
  if (visualImageCache.has(src)) return visualImageCache.get(src);
  const request = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      visualImageCache.delete(src);
      resolve(null);
    };
    img.src = src;
  });
  visualImageCache.set(src, request);
  return request;
}

// ─────────────────────────────────────────────
async function loadImages(map) {
  await loadExternalTilesets(map);
  await Promise.all(map.tilesets.map(ts => new Promise((resolve) => {
    const sources = [];
    if (ts.imageDataUrl) sources.push(ts.imageDataUrl);
    for (const src of getVisualImageSources(ts.imageSource)) {
      if (!sources.includes(src)) sources.push(src);
    }

    if (!sources.length) {
      if (ts.embeddedPngB64) console.warn('Image failed:', ts.name, '(invalid embedded_png)');
      return resolve();
    }

    const tryNext = async (i) => {
      if (i >= sources.length) {
        console.warn('Image failed:', ts.name,
          '(embedded:', !!ts.imageDataUrl, ', source:', ts.imageSource || '—', ')');
        resolve();
        return;
      }
      const img = await loadImageOnce(sources[i]);
      if (img) {
        ts.image = img;
        resolve();
        return;
      }
      tryNext(i + 1);
    };
    tryNext(0);
  })));
}

// ─────────────────────────────────────────────
// Rebuild tileset element from model
// ─────────────────────────────────────────────
function serializeTilesetToDom(doc, ts) {
  const el = doc.createElement('tileset');
  el.setAttribute('firstgid', ts.firstgid);
  el.setAttribute('name', ts.name);
  el.setAttribute('columns', ts.columns);
  el.setAttribute('tilecount', ts.tilecount);
  el.setAttribute('tileheight', ts.tileH);
  el.setAttribute('tilewidth', ts.tileW);

  if (ts.embeddedPngB64 || ts.atlasId) {
    const propsEl = doc.createElement('properties');
    if (ts.embeddedPngB64) {
      const p = doc.createElement('property');
      p.setAttribute('name', 'embedded_png');
      p.textContent = '\n' + ts.embeddedPngB64 + '\n';
      propsEl.appendChild(p);
    }
    if (ts.atlasId) {
      const p = doc.createElement('property');
      p.setAttribute('name', 'webtiled_atlas_id');
      p.setAttribute('value', ts.atlasId);
      propsEl.appendChild(p);
    }
    el.appendChild(propsEl);
  }

  if (ts.imageSource) {
    const img = doc.createElement('image');
    img.setAttribute('source', ts.imageSource);
    img.setAttribute('width', ts.imageW || 0);
    img.setAttribute('height', ts.imageH || 0);
    el.appendChild(img);
  }

  if (ts.terrainTypes && ts.terrainTypes.length) {
    const tEl = doc.createElement('terraintypes');
    for (const t of ts.terrainTypes) {
      const tt = doc.createElement('terrain');
      tt.setAttribute('name', t.name || '');
      tt.setAttribute('tile', t.tile || 0);
      tEl.appendChild(tt);
    }
    el.appendChild(tEl);
  }

  const ids = Object.keys(ts.tiles).map(Number).sort((a, b) => a - b);
  for (const id of ids) {
    const tile = ts.tiles[id];
    const hasTerrain = tile.terrain && tile.terrain.some(v => v >= 0);
    const hasProps = Object.keys(tile.props).length > 0;
    if (!hasTerrain && !hasProps) continue;

    const tEl = doc.createElement('tile');
    tEl.setAttribute('id', id);
    if (hasTerrain) {
      tEl.setAttribute('terrain', tile.terrain.join(','));
    }
    if (hasProps) {
      const pEl = doc.createElement('properties');
      for (const k of Object.keys(tile.props)) {
        const p = doc.createElement('property');
        p.setAttribute('name', k);
        p.setAttribute('value', tile.props[k] || '');
        pEl.appendChild(p);
      }
      tEl.appendChild(pEl);
    }
    el.appendChild(tEl);
  }

  return el;
}

// ─────────────────────────────────────────────
// SAVE
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// Human-readable XML serialization
// ─────────────────────────────────────────────
const XML_TEXT_WRAP = 120;

function escapeXmlText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Pretty-print an XML element. Base64 payloads (embedded_png, layer <data>)
// are wrapped into fixed-width lines — both readers strip whitespace, so the
// data stays byte-identical after re-parsing.
function serializeXmlPretty(node, indent) {
  indent = indent || '';
  const EOL = '\n';
  const tag = node.tagName;

  let out = indent + '<' + tag;
  for (let i = 0; i < node.attributes.length; i++) {
    const a = node.attributes[i];
    out += ' ' + a.name + '="' + escapeXmlAttr(a.value) + '"';
  }

  const kids = [];
  for (let i = 0; i < node.childNodes.length; i++) {
    const c = node.childNodes[i];
    if (c.nodeType === 1) kids.push(c);
    else if ((c.nodeType === 3 || c.nodeType === 4) && c.nodeValue.trim()) kids.push(c);
  }
  if (!kids.length) return out + '/>';

  if (kids.some(c => c.nodeType === 1)) {
    out += '>';
    for (const c of kids) {
      if (c.nodeType === 1) out += EOL + serializeXmlPretty(c, indent + '  ');
      else out += EOL + indent + '  ' + escapeXmlText(c.nodeValue.trim());
    }
    return out + EOL + indent + '</' + tag + '>';
  }

  // Text-only element.
  const text = kids.map(c => c.nodeValue).join('').trim();
  if (!text) return out + '/>';

  const singleLine = !text.includes('\n') && text.length <= XML_TEXT_WRAP;
  if (singleLine) return out + '>' + escapeXmlText(text) + '</' + tag + '>';

  const base64ish = /^[A-Za-z0-9+/=\s]+$/.test(text);
  const lines = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (base64ish && line.length > XML_TEXT_WRAP) {
      for (let i = 0; i < line.length; i += XML_TEXT_WRAP) {
        lines.push(line.slice(i, i + XML_TEXT_WRAP));
      }
    } else {
      lines.push(line);
    }
  }
  if (!lines.length) return out + '/>';

  let inner = '';
  for (const line of lines) inner += EOL + indent + '  ' + escapeXmlText(line);
  return out + '>' + inner + EOL + indent + '</' + tag + '>';
}

function save(map, typesModel, opts) {
  opts = opts || {};
  const plain = !!opts.plain;
  const doc = new DOMParser().parseFromString(map.rawXml, 'application/xml');
  const mapEl = doc.querySelector('map');
  if (!mapEl) throw new Error('raw XML damaged');

  mapEl.setAttribute('width', map.W);
  mapEl.setAttribute('height', map.H);

  // 1. Tileset'ы — полная пересборка из map.tilesets.
  //    Удалённые (не в map.tilesets) просто не попадут в результат.
  //    Для нетронутых — используется сохранённый xmlStr.
  //    Для изменённых/новых — serializeTilesetToDom.
  const anchor = mapEl.querySelector(':scope > layer');
  for (const el of Array.from(mapEl.querySelectorAll(':scope > tileset'))) el.remove();

  for (const ts of map.tilesets) {
    let newEl;
    if (ts.externalSource && !ts._dirty && ts.xmlStr) {
      try {
        const tmp = new DOMParser().parseFromString(ts.xmlStr, 'application/xml');
        newEl = doc.createElement('tileset');
        newEl.setAttribute('firstgid', ts.firstgid);
        newEl.setAttribute('source', ts.externalSource);
      } catch (e) {
        newEl = serializeTilesetToDom(doc, ts);
      }
    } else if (ts._dirty || !ts.xmlStr) {
      newEl = serializeTilesetToDom(doc, ts);
      ts._dirty = false;
    } else {
      try {
        const tmp = new DOMParser().parseFromString(ts.xmlStr, 'application/xml');
        newEl = doc.importNode(tmp.documentElement, true);
      } catch (e) {
        newEl = serializeTilesetToDom(doc, ts);
      }
    }
    if (anchor) mapEl.insertBefore(newEl, anchor);
    else mapEl.appendChild(newEl);
  }

  // 2. Слои — удалить все, добавить заново в порядке layerOrder
  for (const el of Array.from(mapEl.querySelectorAll(':scope > layer'))) el.remove();

  for (const name of map.layerOrder) {
    const data = map.layers[name];
    if (!data) continue;
    const info = map.layerOriginalXml[name] || {};
    const lEl = doc.createElement('layer');
    lEl.setAttribute('name', info.name || name);
    lEl.setAttribute('width', map.W);
    lEl.setAttribute('height', map.H);
    if (info.opacity != null) lEl.setAttribute('opacity', info.opacity);
    if (info.visible != null) lEl.setAttribute('visible', info.visible);

    const dataEl = doc.createElement('data');
    dataEl.setAttribute('encoding', 'base64');
    dataEl.setAttribute('compression', 'zlib');
    dataEl.textContent = '\n' + U.encodeUint32LE(data) + '\n';
    lEl.appendChild(dataEl);
    mapEl.appendChild(lEl);
  }

  // 3. types_config + webtiled_library в properties
  const getMapPropsEl = () => {
    let propsEl = mapEl.querySelector(':scope > properties');
    if (!propsEl) {
      propsEl = doc.createElement('properties');
      mapEl.insertBefore(propsEl, mapEl.firstChild);
    }
    return propsEl;
  };

  if (plain) {
    // Чистый TMX: убираем свойства, которые нужны только WebTiled/TnS.
    for (const p of Array.from(mapEl.querySelectorAll(':scope > properties > property'))) {
      const name = p.getAttribute('name') || '';
      if (name === 'types_config' || name === 'webtiled_library' || name.startsWith('webtiled_')) {
        p.remove();
      }
    }
    const pe = mapEl.querySelector(':scope > properties');
    if (pe && !pe.children.length) pe.remove();

    // Служебные пометки WebTiled на тайлсетах тоже не нужны в игре.
    for (const p of Array.from(mapEl.querySelectorAll(':scope > tileset > properties > property'))) {
      const name = p.getAttribute('name') || '';
      if (name.startsWith('webtiled_')) p.remove();
    }
    for (const pe of Array.from(mapEl.querySelectorAll(':scope > tileset > properties'))) {
      if (!pe.children.length) pe.remove();
    }
  } else {
    if (typesModel) {
      const json = JSON.stringify(typesModel.toJSON());
      const propsEl = getMapPropsEl();
      let propEl = propsEl.querySelector(':scope > property[name="types_config"]');
      if (!propEl) {
        propEl = doc.createElement('property');
        propEl.setAttribute('name', 'types_config');
        propsEl.appendChild(propEl);
      }
      propEl.setAttribute('value', json);
    }

    // Библиотека — часть WebTiled-проекта и всегда сохраняется вместе с ним.
    if (opts.library) {
      const inProject = opts.library;
      const propsEl = getMapPropsEl();
      let propEl = propsEl.querySelector(':scope > property[name="webtiled_library"]');
      if (inProject.length) {
        const encoded = inProject.map(e => opts.encodeEntry ? opts.encodeEntry(e) : e);
        const b64 = U.compressJson(encoded);
        if (!propEl) {
          propEl = doc.createElement('property');
          propEl.setAttribute('name', 'webtiled_library');
          propsEl.appendChild(propEl);
        }
        propEl.setAttribute('value', b64);
      } else if (propEl) {
        propEl.remove();
      }
      if (!propsEl.children.length) propsEl.remove();
    }

    // Проекты встроенных редактируемых атласов.
    if (opts.atlasProjects) {
      const atlases = opts.atlasProjects;
      const propsEl = getMapPropsEl();
      let propEl = propsEl.querySelector(':scope > property[name="webtiled_atlases"]');
      if (atlases.length) {
        if (!propEl) {
          propEl = doc.createElement('property');
          propEl.setAttribute('name', 'webtiled_atlases');
          propsEl.appendChild(propEl);
        }
        propEl.setAttribute('value', U.compressJson(atlases));
      } else if (propEl) {
        propEl.remove();
      }
      if (!propsEl.children.length) propsEl.remove();
    }
  }

  // 4. Сериализация — с отступами и переносами строк.
  const xml = serializeXmlPretty(mapEl);
  return "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n" + xml + '\n';
}

RW.TMX = { parse, loadImages, loadExternalTilesets, save, serializeTilesetToDom, getVisualImageSources, getVisualTsxUrl };
})(window.RWEditor = window.RWEditor || {});
