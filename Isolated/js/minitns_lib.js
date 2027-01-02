(function(RW){
'use strict';
const App = RW.App = RW.App || {};

const CANDIDATE_PATHS = [
  // webtiled.html resides in Isolated/, while the checked-in library is
  // stored at the repository root in asset/miniTNS/.
  '../asset/miniTNS/',
  'asset/miniTNS/',
  'https://teoshebo.github.io/asset/miniTNS/'
];
const INI_NAME = 'minitns.ini';

const ALLOWED_PROPS = new Set([
  'water',
  'water-bridge',
  'large-cliff',
  'large-rock',
  'lava',
  'void' // <--- ДОБАВЛЕНО ДЛЯ WALL CREATOR
]);

const EXTRA_PROPS = ['large-rock', 'cliff-soft', 'large-cliff'];
const L = (en, ru) => (RW.App && RW.App.L ? RW.App.L(en, ru) : en);

let modalEl = null, gridEl = null, statusEl = null;
let searchInputEl = null, sortBtnEl = null, tagsBarEl = null;
let onPickCb = null, entries = [], loaded = false, loading = false, loadPromise = null;
let metaList = null, metaPromise = null;
let activePath = CANDIDATE_PATHS[0];
let searchQuery = '', sortAsc = true;
let activeTags = new Set();

function parseIni(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (!parts.length) continue;

    const name = parts[0];
    const prio = parseInt(parts[1], 10);

    let tagsTok = '';
    let propsTok = '';
    let extraProp = '';

    // Колонки: name priority tags [props] [extraProp].
    // В 4-й колонке может стоять как свойство (lava, water, void),
    // так и extraProp (cliff-soft). Различаем по списку допустимых.
    if (parts.length >= 5) {
      tagsTok = parts[2] || '';
      propsTok = parts[3] || '';
      const p5 = parts[4];
      if (EXTRA_PROPS.includes(p5)) extraProp = p5;
    } else if (parts.length === 4) {
      tagsTok = parts[2] || '';
      const p4 = parts[3] || '';
      if (EXTRA_PROPS.includes(p4) && !ALLOWED_PROPS.has(p4)) extraProp = p4;
      else propsTok = p4;
    } else if (parts.length === 3) {
      if (parts[2].indexOf('=') >= 0) propsTok = parts[2];
      else tagsTok = parts[2];
    }

    const tags = tagsTok ? tagsTok.split(',').map(s => s.trim()).filter(Boolean) : [];

    const properties = {};
    if (propsTok) {
      for (const tok of propsTok.split(',')) {
        const t = tok.trim();
        if (!t) continue;
        const eq = t.indexOf('=');
        let k, v;
        if (eq >= 0) { k = t.slice(0, eq).trim(); v = t.slice(eq + 1).trim(); }
        else { k = t; v = ''; }
        if (!k || !ALLOWED_PROPS.has(k)) continue;
        properties[k] = v;
      }
    }

    out.push({
      name,
      priority: isNaN(prio) ? 0 : prio,
      tags,
      properties,
      extraProp
    });
  }
  return out;
}

async function fetchB64(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = await res.arrayBuffer();
  return RW.Utils.bytesToB64(new Uint8Array(buf));
}

function joinPath(base, name) {
  if (!base.endsWith('/')) base += '/';
  return base + name;
}

function isTileEmpty(img, tw, th, col, row) {
  const cv = document.createElement('canvas');
  cv.width = tw; cv.height = th;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, tw, th);
  ctx.drawImage(img, col*tw, row*th, tw, th, 0, 0, tw, th);
  const data = ctx.getImageData(0, 0, tw, th).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) return false;
  }
  return true;
}

async function resolvePath() {
  for (const base of CANDIDATE_PATHS) {
    const url = joinPath(base, INI_NAME);
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const text = await res.text();
      const list = parseIni(text);
      if (!list.length) continue;
      return { base, url, list };
    } catch (err) { }
  }
  return null;
}

// Только метаданные из minitns.ini (имя, приоритет, свойства, extraProp),
// без загрузки PNG. Нужны для восстановления TNS по тайлсетам карты.
async function loadMeta() {
  if (metaList) return metaList;
  if (metaPromise) return metaPromise;
  metaPromise = (async () => {
    try {
      const resolved = await resolvePath();
      if (!resolved) { metaList = []; return metaList; }
      activePath = resolved.base;
      metaList = resolved.list || [];
      return metaList;
    } finally {
      metaPromise = null;
    }
  })();
  return metaPromise;
}

async function loadLibrary() {
  if (loaded) return entries;
  if (loadPromise) return loadPromise;
  loading = true;
  loadPromise = (async () => {
    try {
      setStatus(L('Searching minitns.ini...', 'Поиск minitns.ini...'), 'warn');
      const resolved = await resolvePath();
      if (!resolved) {
        throw new Error(L('minitns.ini was not found in: ', 'minitns.ini не найден ни по одному пути: ') + CANDIDATE_PATHS.join(' · '));
      }
      activePath = resolved.base;
      setStatus(L('Source: ', 'Источник: ') + activePath + L(' — loading PNG...', ' — загрузка PNG...'), 'warn');

      entries = [];
      let skipped = 0;
      for (const e of resolved.list) {
        try {
          const pngUrl = joinPath(activePath, e.name + '.png');
          const b64 = await fetchB64(pngUrl);
          const dataUrl = 'data:image/png;base64,' + b64;
          const img = await new Promise((resolve, reject) => {
            const i = new Image();
            i.onload = () => resolve(i);
            i.onerror = () => reject(new Error('img decode'));
            i.src = dataUrl;
          });
          entries.push({
            name: e.name,
            priority: e.priority,
            tags: e.tags,
            properties: e.properties,
            extraProp: e.extraProp,
            img, dataUrl, b64,
            _solidCanvas: null
          });
        } catch (err) {
          skipped++;
          console.warn('MiniTNS skip:', e.name, err);
        }
      }

      loaded = true;
      if (!entries.length) setStatus(L('Found 0 PNG at ', 'Найдено 0 PNG по пути ') + activePath, 'err');
      else setStatus(L('Loaded ', 'Загружено ') + entries.length + L(' of ', ' из ') + resolved.list.length +
        (skipped ? L(' (skipped ', ' (пропущено ') + skipped + ')' : '') + ' · ' + activePath, 'ok');
      return entries;
    } finally {
      loading = false;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

function getGridSize(img) {
  const iw = img.naturalWidth || 60, ih = img.naturalHeight || 100;
  // 4×6 — MiniTnSv2 (24 клетки), 3×5 — классический MiniTNS (15 клеток).
  const ratio = iw / ih;
  const isV2 = Math.abs(ratio - 4 / 6) < Math.abs(ratio - 3 / 5);
  return isV2 ? { cols: 4, rows: 6 } : { cols: 3, rows: 5 };
}

function getSolidCanvas(entry) {
  if (entry._solidCanvas) return entry._solidCanvas;
  const cv = document.createElement('canvas');
  cv.width = 120; cv.height = 200;
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  const img = entry.img;
  const grid = getGridSize(img);
  const realTw = Math.round(img.naturalWidth / grid.cols);
  const realTh = Math.round(img.naturalHeight / grid.rows);
  const scale = Math.min(120 / realTw, 120 / realTh);
  const dw = Math.round(realTw * scale);
  const dh = Math.round(realTh * scale);
  const dx = Math.floor((120 - dw) / 2);
  const dy = Math.floor((200 - dh) / 2);
  // Базовый солид — клетка (col 1, row 1) в обеих раскладках (v1 local 4, v2 local 5).
  g.drawImage(img, 1 * realTw, 1 * realTh, realTw, realTh, dx, dy, dw, dh);
  entry._solidCanvas = cv;
  return cv;
}

function getFullCanvas(entry) {
  const cv = document.createElement('canvas');
  cv.width = 120; cv.height = 200;
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  const img = entry.img;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const s = Math.min(120 / iw, 200 / ih);
  const dw = Math.round(iw * s), dh = Math.round(ih * s);
  const dx = Math.floor((120 - dw) / 2), dy = Math.floor((200 - dh) / 2);
  g.drawImage(img, 0, 0, iw, ih, dx, dy, dw, dh);
  return cv;
}

function ensureModal() {
  if (modalEl) return;
  modalEl = document.createElement('div');
  modalEl.id = 'miniLibModal';
  modalEl.className = 'hidden';

  const dialog = document.createElement('div');
  dialog.className = 'mini-lib-dialog';

  const header = document.createElement('div');
  header.className = 'mini-lib-header';
  const ttl = document.createElement('span');
  ttl.className = 'mini-lib-title';
  ttl.textContent = L('MINI TNS LIBRARY', 'БИБЛИОТЕКА MINI TNS');
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '×'; closeBtn.title = L('Close', 'Закрыть');
  closeBtn.addEventListener('click', close);
  header.append(ttl, closeBtn);
  dialog.appendChild(header);

  const filterBar = document.createElement('div');
  filterBar.className = 'mini-lib-filterbar';

  searchInputEl = document.createElement('input');
  searchInputEl.type = 'text';
  searchInputEl.className = 'mini-lib-search';
  searchInputEl.placeholder = L('Search by name...', 'Поиск по имени...');
  searchInputEl.spellcheck = false;
  searchInputEl.addEventListener('input', () => {
    searchQuery = searchInputEl.value.trim().toLowerCase();
    renderGrid();
  });
  searchInputEl.addEventListener('keydown', (e) => e.stopPropagation());
  filterBar.appendChild(searchInputEl);

  sortBtnEl = document.createElement('button');
  sortBtnEl.className = 'mini-lib-sort';
  sortBtnEl.textContent = L('Name ▲', 'Имя ▲');
  sortBtnEl.addEventListener('click', () => {
    sortAsc = !sortAsc;
    sortBtnEl.textContent = sortAsc ? L('Name ▲', 'Имя ▲') : L('Name ▼', 'Имя ▼');
    renderGrid();
  });
  filterBar.appendChild(sortBtnEl);
  dialog.appendChild(filterBar);

  const body = document.createElement('div');
  body.className = 'mini-lib-body';
  gridEl = document.createElement('div');
  gridEl.className = 'mini-lib-grid';
  body.appendChild(gridEl);
  dialog.appendChild(body);

  tagsBarEl = document.createElement('div');
  tagsBarEl.className = 'mini-lib-tagsbar';
  dialog.appendChild(tagsBarEl);

  statusEl = document.createElement('div');
  statusEl.className = 'mini-lib-status';
  statusEl.textContent = L('Ready.', 'Готово.');
  dialog.appendChild(statusEl);

  modalEl.appendChild(dialog);
  modalEl.addEventListener('click', (e) => { if (e.target === modalEl) close(); });
  document.body.appendChild(modalEl);
}

function setStatus(text, cls) {
  if (!statusEl) return;
  statusEl.innerHTML = cls ? '<span class="' + cls + '">' + text + '</span>' : text;
}

function getFilteredEntries() {
  let list = entries.slice();
  if (searchQuery) list = list.filter(e => e.name.toLowerCase().includes(searchQuery));
  if (activeTags.size) list = list.filter(e => e.tags.some(t => activeTags.has(t)));
  list.sort((a, b) => sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name));
  return list;
}

function renderGrid() {
  if (!gridEl) return;
  gridEl.innerHTML = '';
  const list = getFilteredEntries();
  if (!list.length) {
    const em = document.createElement('div');
    em.className = 'mini-lib-empty';
    em.textContent = entries.length ? L('Nothing found', 'Ничего не найдено') : (loaded ? L('Library is empty', 'Библиотека пуста') : L('Loading...', 'Загрузка...'));
    gridEl.appendChild(em);
    return;
  }
  for (const e of list) {
    const item = document.createElement('div');
    item.className = 'mini-lib-item';
    item.title = e.name + L(' · priority ', ' · приоритет ') + e.priority +
      (e.tags.length ? ' · #' + e.tags.join(' #') : '') +
      (e.extraProp ? ' · ' + e.extraProp : '') +
      (Object.keys(e.properties).length ? ' · ' + Object.keys(e.properties).join(', ') : '');

    const preview = document.createElement('div');
    preview.className = 'mini-lib-preview-wrap';
    const solidCv = getSolidCanvas(e);
    solidCv.className = 'mini-lib-preview mini-lib-preview-solid';
    preview.appendChild(solidCv);
    const fullCv = getFullCanvas(e);
    fullCv.className = 'mini-lib-preview mini-lib-preview-full';
    preview.appendChild(fullCv);
    item.appendChild(preview);

    const nameEl = document.createElement('div');
    nameEl.className = 'mini-lib-name';
    nameEl.textContent = e.name;
    item.appendChild(nameEl);

    const prioEl = document.createElement('div');
    prioEl.className = 'mini-lib-prio';
    prioEl.textContent = 'P' + e.priority + (e.extraProp ? ' · ' + e.extraProp : '');
    item.appendChild(prioEl);

    if (e.tags.length) {
      const tagsRow = document.createElement('div');
      tagsRow.className = 'mini-lib-item-tags';
      for (const t of e.tags) {
        const tg = document.createElement('span');
        tg.className = 'mini-lib-item-tag';
        tg.textContent = '#' + t;
        tagsRow.appendChild(tg);
      }
      item.appendChild(tagsRow);
    }

    const propKeys = Object.keys(e.properties || {});
    if (propKeys.length) {
      const propRow = document.createElement('div');
      propRow.className = 'mini-lib-item-props';
      for (const k of propKeys) {
        const pr = document.createElement('span');
        pr.className = 'mini-lib-item-prop';
        pr.textContent = e.properties[k] ? k + '=' + e.properties[k] : k;
        propRow.appendChild(pr);
      }
      item.appendChild(propRow);
    }

    item.addEventListener('click', () => { if (onPickCb) onPickCb(e); });
    gridEl.appendChild(item);
  }
}

function renderTags() {
  if (!tagsBarEl) return;
  tagsBarEl.innerHTML = '';
  if (!entries.length) return;
  const all = new Set();
  for (const e of entries) for (const t of e.tags) all.add(t);
  if (!all.size) return;

  const label = document.createElement('span');
  label.className = 'mini-lib-tags-label';
  label.textContent = L('TAGS:', 'ТЕГИ:');
  tagsBarEl.appendChild(label);

  const sorted = Array.from(all).sort();
  for (const t of sorted) {
    const btn = document.createElement('button');
    btn.className = 'mini-lib-tag' + (activeTags.has(t) ? ' active' : '');
    btn.textContent = '#' + t;
    btn.addEventListener('click', () => {
      if (activeTags.has(t)) activeTags.delete(t); else activeTags.add(t);
      renderGrid();
      renderTags();
    });
    tagsBarEl.appendChild(btn);
  }
  if (activeTags.size) {
    const clearBtn = document.createElement('button');
    clearBtn.className = 'mini-lib-tag-clear';
    clearBtn.textContent = L('clear', 'очистить');
    clearBtn.addEventListener('click', () => {
      activeTags.clear();
      renderGrid(); renderTags();
    });
    tagsBarEl.appendChild(clearBtn);
  }
}

function open(cb) {
  onPickCb = cb;
  ensureModal();
  modalEl.classList.remove('hidden');
  if (loaded) { renderGrid(); renderTags(); return; }
  (async () => {
    try {
      await loadLibrary();
      renderGrid(); renderTags();
    } catch (err) {
      setStatus(L('Load error: ', 'Ошибка загрузки: ') + err.message, 'err');
      renderGrid();
    }
  })();
}

function close() { if (modalEl) modalEl.classList.add('hidden'); }

App.miniTnsRefreshLanguage = function() {
  if (!modalEl || modalEl.classList.contains('hidden')) return;
  const title = modalEl.querySelector('.mini-lib-title');
  if (title) title.textContent = L('MINI TNS LIBRARY', 'БИБЛИОТЕКА MINI TNS');
  const closeBtn = modalEl.querySelector('.mini-lib-header button');
  if (closeBtn) closeBtn.title = L('Close', 'Закрыть');
  if (searchInputEl) searchInputEl.placeholder = L('Search by name...', 'Поиск по имени...');
  if (sortBtnEl) sortBtnEl.textContent = sortAsc ? L('Name ▲', 'Имя ▲') : L('Name ▼', 'Имя ▼');
  renderGrid(); renderTags();
};

RW.MiniTNSLib = {
  open, close,
  isLoaded: () => loaded,
  entries: () => entries,
  loadMeta: () => loadMeta(),
  ensureLoaded: () => loadLibrary(),
  reload: () => { loaded = false; entries = []; loadPromise = null; metaList = null; metaPromise = null; },
  currentPath: () => activePath,
  isTileEmpty,
  ALLOWED_PROPS,
  EXTRA_PROPS
};

})(window.RWEditor = window.RWEditor || {});
