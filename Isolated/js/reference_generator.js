(function(RW){
'use strict';

const L = (en, ru) => (RW.App && RW.App.L ? RW.App.L(en, ru) : en);
const hex = c => '#' + [c.r,c.g,c.b].map(n => n.toString(16).padStart(2, '0')).join('');
const EDGE_ROLES = ['N','E','S','W','NWo','NEo','SWo','SEo','NWi','NEi','SWi','SEi'];
const LIB_PREFIX = 'lib:';
const VAR_PREFIX = 'var:';
const BRIGHTNESS_STEP = 5;
const AUTO_MIN_CONFIDENCE = 50;

function seededDeviation(x, y, level, amount) {
  if (!amount) return 0;
  let h = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(level + 1, 83492791)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0; h ^= h >>> 15;
  return (h % (amount * 2 + 1)) - amount;
}
// Shape variation: a small, smooth, deterministic -1/0/+1 shift of the erosion
// radius. Low-frequency waves get a new phase on every level, so each terrace
// contour bulges and dents in different places instead of repeating exactly.
function seededShapeShift(x, y, level, seed) {
  const p = (level + 1) * 1.618 + ((seed | 0) % 97) * 0.37;
  const w = Math.sin(x * 0.23 + p) * Math.cos(y * 0.19 - p * 0.7)
          + 0.7 * Math.sin((x + y) * 0.11 - p * 1.3);
  return Math.round(w * 0.75);
}
// Along-line shape drift: the erosion radius changes gradually from -amount at
// the start of the mountain diagonal to +amount at its end, so the contour
// slowly changes shape while moving along its transition line.
function shapeDriftAt(u, minU, maxU, amount) {
  if (!amount || !(maxU > minU)) return 0;
  const t = Math.max(0, Math.min(1, (u - minU) / (maxU - minU)));
  return Math.round(amount * (t * 2 - 1));
}
// Terrace spacing is picked per level from the [lo, hi] interval.
function seededLevelSpacing(level, lo, hi, seed) {
  if (!(hi > lo)) return lo;
  let h = (Math.imul(level + 1, 2654435761) ^ Math.imul((seed | 0) + 7, 0x27d4eb2d) ^ 0x9e3779b9) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return lo + (h % (hi - lo + 1));
}
function roleFromMask(nw, ne, sw, se) {
  const count=(nw?1:0)+(ne?1:0)+(sw?1:0)+(se?1:0);
  if(count===0||count===4)return null;
  if(count===3){if(!nw)return'NWi';if(!ne)return'NEi';if(!sw)return'SWi';return'SEi';}
  if(count===2){if(nw&&ne)return'S';if(sw&&se)return'N';if(nw&&sw)return'E';if(ne&&se)return'W';if(nw&&se)return'NWo';return'NEo';}
  if(nw)return'SEo';if(ne)return'SWo';if(sw)return'NEo';return'NWo';
}
// Точная копия логики Generator.resolveEdge(): роль края считается по 2×2
// матрице соседей целевого TNS, а не по упрощённой внешней форме.
function tnsMaskAroundTarget(at) {
  const n=at(0,-1), s=at(0,1), e=at(1,0), w=at(-1,0);
  const nw=at(-1,-1), ne=at(1,-1), sw=at(-1,1), se=at(1,1);
  return { nw: !!(nw||n||w), ne: !!(ne||n||e), sw: !!(sw||s||w), se: !!(se||s||e) };
}

function isCliffOrRock(value) { return /(?:cliff|rock)/i.test(String(value || '')); }
function isCollisionTileset(ts) {
  return Object.values(ts.tiles || {}).some(tile => {
    const props = tile && tile.props || {};
    return Object.entries(props).some(([key, value]) => isCliffOrRock(key) || isCliffOrRock(value));
  });
}
function collisionTypeForTileset(model, ts) {
  const start=Number(ts.firstgid), end=start+Number(ts.tilecount);
  return model.types.find(type => EDGE_ROLES.some(role => {
    const id=Number((type.edges || {})[role]); return id>=start && id<end;
  })) || null;
}

// ─── Ссылки на источники TNS ───
// Карта:      <typeId>
// Библиотека: lib:<entryName>
// Дублёр:     var:<baseRef>:<+5|-5>
function parseRef(ref) {
  const s = String(ref || '');
  if (s.startsWith(LIB_PREFIX)) return { kind:'lib', name:s.slice(LIB_PREFIX.length) };
  if (s.startsWith(VAR_PREFIX)) {
    const rest = s.slice(VAR_PREFIX.length);
    const i = rest.lastIndexOf(':');
    if (i > 0) return { kind:'variant', base:rest.slice(0,i), brightness:Number(rest.slice(i+1)) || 0 };
  }
  return { kind:'map', id:s };
}
function variantRef(baseRef, brightness) { return VAR_PREFIX + baseRef + ':' + brightness; }
function brightnessColor(color, brightness) {
  const f = 1 + brightness / 100;
  const clamp = v => Math.max(0, Math.min(255, Math.round(v * f)));
  return { r:clamp(color.r), g:clamp(color.g), b:clamp(color.b) };
}
function confidenceFor(distance) {
  return Math.max(1, Math.min(99, Math.round(100 / (1 + distance / 14))));
}

// ─── Цветовые группы ───
function colorGroups(imageData, tolerance) {
  const counts = new Map(), d = imageData.data;
  for (let i=0;i<d.length;i+=4) {
    if (d[i+3] < 16) continue;
    const key = d[i] + ',' + d[i+1] + ',' + d[i+2];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const raw = [...counts].map(([key,count]) => { const [r,g,b] = key.split(',').map(Number); return {r,g,b,count}; })
    .sort((a,b) => b.count-a.count);
  const out=[], limit = Math.max(1, tolerance * 255 / 100);
  for (const c of raw) {
    let hit = null;
    for (const g of out) if (Math.max(Math.abs(c.r-g.r),Math.abs(c.g-g.g),Math.abs(c.b-g.b)) <= limit) { hit=g; break; }
    if (hit) { const n=hit.count+c.count; hit.r=Math.round((hit.r*hit.count+c.r*c.count)/n); hit.g=Math.round((hit.g*hit.count+c.g*c.count)/n); hit.b=Math.round((hit.b*hit.count+c.b*c.count)/n); hit.count=n; }
    else out.push(c);
  }
  return out.sort((a,b)=>hex(a).localeCompare(hex(b)));
}
function nearest(groups, r,g,b, tolerance) {
  const lim = Math.max(1, tolerance * 255 / 100); let best=null, dist=Infinity;
  for (const x of groups) { const v=Math.max(Math.abs(r-x.r),Math.abs(g-x.g),Math.abs(b-x.b)); if (v<=lim && v<dist) { best=x; dist=v; } }
  return best;
}

// ─── Сравнение цветов (Lab, восприятие ближе к человеческому) ───
function srgbToLinear(v) { v/=255; return v<=0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055,2.4); }
function rgbToLab(r,g,b) {
  const R=srgbToLinear(r), G=srgbToLinear(g), B=srgbToLinear(b);
  let x=(R*0.4124564+G*0.3575761+B*0.1804375)/0.95047;
  let y=(R*0.2126729+G*0.7151522+B*0.0721750);
  let z=(R*0.0193339+G*0.1191920+B*0.9503041)/1.08883;
  const f=t=>t>0.008856 ? Math.cbrt(t) : (7.787*t+16/116);
  x=f(x); y=f(y); z=f(z);
  return { L:116*y-16, A:500*(x-y), B:200*(y-z) };
}
function labDistance(a,b) {
  const dl=a.L-b.L, da=a.A-b.A, db=a.B-b.B;
  return Math.sqrt(dl*dl + da*da + db*db);
}

class ReferenceGeneratorPanel {
  constructor(ctx) {
    this.ctx=ctx; this.image=null; this.w=0; this.h=0;
    this.groups=[]; this.map=new Map(); this.canvas=null;
    this.suggestions=new Map(); this._tileCache=new Map();
    this._solidCandidates=null; this._solidSig=null;
    this._libEntries=null; this._libPromise=null; this._libFailed=false;
    this.resolvedRefs=new Map(); this.generateBtn=null; this._busy=false;
  }

  build() {
    const root=document.createElement('div'); root.className='refgen-panel';
    this.root=root;

    // Заголовок и основные действия
    const head=document.createElement('div'); head.className='refgen-head';
    const titleWrap=document.createElement('div'); titleWrap.className='refgen-titles';
    const title=document.createElement('div'); title.className='refgen-title'; title.textContent=L('REFERENCE MAP GENERATOR','ГЕНЕРАТОР ПО РЕФЕРЕНСУ');
    const sub=document.createElement('div'); sub.className='refgen-sub';
    sub.textContent=L('PNG colors → TNS on Ground + layered collision mountains',
      'Цвета PNG → TNS на Ground + слоёные горы с коллизией');
    titleWrap.append(title,sub);

    const headActions=document.createElement('div'); headActions.className='refgen-head-actions';
    const auto=document.createElement('button'); auto.type='button'; auto.className='refgen-btn auto';
    auto.textContent=L('≈ Auto-match TNS','≈ Подобрать TNS');
    auto.title=L('Match colors to unique TNS from the map, MiniTNS library and hypothetical ±5% duplicates by the solid tile #5 color',
      'Подобрать цвета к уникальным TNS из карты, библиотеки MiniTNS и гипотетических дублёров ±5% по цвету solid-тайла №5');
    const fileLabel=document.createElement('label'); fileLabel.className='refgen-btn file';
    fileLabel.textContent=L('Load PNG','Загрузить PNG');
    const file=document.createElement('input'); file.type='file'; file.accept='image/png,image/*'; file.hidden=true;
    fileLabel.appendChild(file);
    const clear=document.createElement('button'); clear.type='button'; clear.className='refgen-btn ghost';
    clear.textContent=L('Clear','Очистить');
    headActions.append(auto,fileLabel,clear);
    head.append(titleWrap,headActions);
    root.append(head);

    // Тулбар: допуск + статистика
    const toolbar=document.createElement('div'); toolbar.className='refgen-toolbar';
    const tol=document.createElement('input'); tol.type='number'; tol.min='0'; tol.max='100'; tol.step='1'; tol.value='5'; tol.id='refgenTolerance';
    const tolLabel=document.createElement('label'); tolLabel.className='refgen-tol';
    tolLabel.append(document.createTextNode(L('Color tolerance %','Допуск цвета %')),tol);
    const hint=document.createElement('span'); hint.className='refgen-stat';
    hint.textContent=L('No reference loaded','Референс не загружен');
    const autoNote=document.createElement('span'); autoNote.className='refgen-auto-note';
    autoNote.textContent=L('Solid tile #5 · map + MiniTNS library + ±5% duplicates, each TNS used once',
      'Solid-тайл №5 · карта + библиотека MiniTNS + дублёры ±5%, каждый TNS используется один раз');
    toolbar.append(tolLabel,hint,autoNote);
    root.append(toolbar);

    // Две колонки: превью и список цветов
    const main=document.createElement('div'); main.className='refgen-main';
    const side=document.createElement('aside'); side.className='refgen-side';
    const preview=document.createElement('canvas'); preview.className='refgen-preview'; preview.width=1; preview.height=1;
    const sideInfo=document.createElement('div'); sideInfo.className='refgen-side-info';
    sideInfo.textContent=L('Preview appears after loading a PNG','Превью появится после загрузки PNG');
    side.append(preview,sideInfo);
    const listWrap=document.createElement('section'); listWrap.className='refgen-list-wrap';
    const colHead=document.createElement('div'); colHead.className='refgen-colhead';
    colHead.innerHTML='<span></span><span>' + L('COLOR','ЦВЕТ') + '</span><span>' + L('GROUND TNS / MATCH','TNS ОСНОВЫ / СОВПАДЕНИЕ') + '</span><span>' + L('MOUNTAIN','ГОРЫ') + '</span>';
    const list=document.createElement('div'); list.className='refgen-list';
    listWrap.append(colHead,list);
    main.append(side,listWrap);
    root.append(main);

    // Футер
    const action=document.createElement('div'); action.className='refgen-actions';
    const layers=document.createElement('label'); layers.className='refgen-check';
    const cb=document.createElement('input'); cb.type='checkbox'; cb.checked=true;
    layers.append(cb,document.createTextNode(L('Clear Ground, Items0 and Items','Очистить Ground, Items0 и Items')));
    const resize=document.createElement('label'); resize.className='refgen-check';
    const rcb=document.createElement('input'); rcb.type='checkbox'; rcb.checked=true;
    resize.append(rcb,document.createTextNode(L('Resize map to PNG','Размер карты под PNG')));
    const generate=document.createElement('button'); generate.type='button'; generate.className='refgen-generate';
    generate.textContent=L('GENERATE MAP','СГЕНЕРИРОВАТЬ КАРТУ');
    action.append(layers,resize,generate);
    root.append(action);

    this.canvas=preview; this.list=list; this.stat=hint; this.sideInfo=sideInfo;
    this.clearLayers=cb; this.resizeMap=rcb; this.autoBtn=auto; this.generateBtn=generate;

    file.onchange=async e=>{ const f=e.target.files[0]; e.target.value=''; if(f) await this.load(f,this.toleranceValue()); };
    tol.onchange=()=>{ if(this.image) this.analyse(this.toleranceValue()); };
    clear.onclick=()=>{ this.image=null; this.groups=[]; this.map.clear(); this.suggestions.clear(); this.render(); this.updateStat(); };
    auto.onclick=async()=>{
      if(auto.disabled) return;
      const prev=auto.textContent;
      auto.disabled=true; auto.textContent=L('Loading library…','Загрузка библиотеки…');
      await this.ensureLibrary(true);
      auto.disabled=false; auto.textContent=prev;
      this.applyAutoMatch(true); this.render(); this.updateStat();
    };
    generate.onclick=async()=>{
      if(this._busy) return;
      this._busy=true; generate.disabled=true; generate.classList.add('busy');
      try { await this.generate(); }
      catch(err){ console.error(err); alert(L('Generation failed: ','Ошибка генерации: ')+err.message); }
      finally { this._busy=false; generate.disabled=false; generate.classList.remove('busy'); }
    };
    if (this.image) { this.render(); this.updateStat(); }
    return root;
  }

  // Пересобрать только UI панели (смена языка), сохраняя референс и настройки.
  relocalize() {
    const old=this.root;
    if (!old || !old.parentElement) return;
    const fresh=this.build();
    old.replaceWith(fresh);
  }

  async load(file,tolerance) {
    const url=URL.createObjectURL(file), img=new Image();
    await new Promise((ok,no)=>{img.onload=ok;img.onerror=no;img.src=url;}); URL.revokeObjectURL(url);
    this.image=img; this.w=img.naturalWidth; this.h=img.naturalHeight; this.analyse(tolerance);
  }

  toleranceValue() {
    const el=document.getElementById('refgenTolerance');
    const n=Number(el && el.value);
    return Number.isFinite(n) ? Math.max(0,Math.min(100,n)) : 5;
  }

  analyse(tolerance) {    const c=document.createElement('canvas');c.width=this.w;c.height=this.h;
    const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(this.image,0,0);
    this.data=g.getImageData(0,0,this.w,this.h);
    this.groups=colorGroups(this.data,tolerance);
    this.map=new Map(this.groups.map(x=>[hex(x),{base:'',mountain:false,tileset:'',levels:3,levelsMin:2,levelsMax:4,variation:0,shapeVariation:true,shapeDrift:2,touched:false}]));
    this.suggestions.clear();
    this._solidCandidates=null; this._solidSig=null;
    this.applyAutoMatch(false);
    this.render();
    this.updateStat();
    // Библиотека подгружается в фоне; после неё список кандидатов расширится.
    this.ensureLibrary(false);
  }

  updateStat() {
    if (!this.stat) return;
    if (!this.image) { this.stat.textContent=L('No reference loaded','Референс не загружен'); this.sideInfo.textContent=L('Preview appears after loading a PNG','Превью появится после загрузки PNG'); return; }
    const map=this.ctx.getMap();
    const assigned=this.groups.filter(c=>{const x=this.map.get(hex(c));return x&&x.base;}).length;
    const libCount=this.libraryEntries().length;
    this.stat.textContent=this.w+'×'+this.h+' · '+L('colors','цветов')+': '+this.groups.length+
      (assigned?(' · '+L('matched','назначено')+': '+assigned):'')+
      (libCount?(' · 📚 '+libCount):'')+
      (map?(' · '+L('map ','карта ')+map.W+'×'+map.H):'');
    this.sideInfo.textContent=L('Reference preview · ', 'Превью референса · ')+this.w+'×'+this.h;
  }

  // ─── Библиотека MiniTNS ───
  libraryEntries() {
    if (this._libEntries) return this._libEntries;
    if (RW.MiniTNSLib && RW.MiniTNSLib.isLoaded && RW.MiniTNSLib.isLoaded()) {
      return RW.MiniTNSLib.entries() || [];
    }
    return [];
  }

  ensureLibrary(force) {
    if (!RW.MiniTNSLib || typeof RW.MiniTNSLib.ensureLoaded !== 'function') return Promise.resolve(false);
    if (this._libPromise) return this._libPromise;
    if (this._libEntries && this._libEntries.length && !force) return Promise.resolve(true);
    if (this._libFailed && !force) return Promise.resolve(false);
    this._libPromise = Promise.resolve()
      .then(()=>RW.MiniTNSLib.ensureLoaded())
      .then(entries=>{
        this._libEntries=Array.isArray(entries) ? entries : (RW.MiniTNSLib.entries() || []);
        this._libFailed=false;
        this._solidCandidates=null; this._solidSig=null;
        if (this.image) { this.applyAutoMatch(false); this.render(); this.updateStat(); }
        return true;
      })
      .catch(err=>{
        this._libFailed=true; this._libEntries=this._libEntries||[];
        console.warn('MiniTNS library is unavailable:', err);
        return false;
      })
      .finally(()=>{ this._libPromise=null; });
    return this._libPromise;
  }

  // Средний цвет solid-тайла библиотечной записи (3×5, локальный ID 4).
  librarySolidColor(entry) {
    if (entry._refSolid) return entry._refSolid;
    const img=entry && entry.img;
    if (!img) return null;
    const tw=Math.floor(img.naturalWidth/3), th=Math.floor(img.naturalHeight/5);
    if (!tw || !th) return null;
    const cv=document.createElement('canvas'); cv.width=tw; cv.height=th;
    const g=cv.getContext('2d',{willReadFrequently:true});
    g.imageSmoothingEnabled=false;
    g.drawImage(img,tw,th,tw,th,0,0,tw,th);
    const d=g.getImageData(0,0,tw,th).data;
    let rr=0,gg=0,bb=0,w=0;
    for (let i=0;i<d.length;i+=4) {
      const a=d[i+3]; if(!a) continue;
      const k=a/255; rr+=d[i]*k; gg+=d[i+1]*k; bb+=d[i+2]*k; w+=k;
    }
    if (!w) return null;
    const color={ r:Math.round(rr/w), g:Math.round(gg/w), b:Math.round(bb/w) };
    entry._refSolid=color;
    return color;
  }

  // Средний цвет тайла (с учётом альфы)
  tileColor(ts, local) {
    const key=(ts.name||'')+':'+ts.firstgid+':'+local;
    if (this._tileCache.has(key)) return this._tileCache.get(key);
    let out=null;
    const img=ts.image;
    if (img && ts.columns>0) {
      const tw=ts.tileW||20, th=ts.tileH||20;
      const col=local%ts.columns, row=Math.floor(local/ts.columns);
      if ((row+1)*th<=img.naturalHeight && (col+1)*tw<=img.naturalWidth) {
        const cv=document.createElement('canvas'); cv.width=tw; cv.height=th;
        const g=cv.getContext('2d',{willReadFrequently:true});
        g.imageSmoothingEnabled=false;
        g.drawImage(img,col*tw,row*th,tw,th,0,0,tw,th);
        const d=g.getImageData(0,0,tw,th).data;
        let rr=0,gg=0,bb=0,w=0;
        for (let i=0;i<d.length;i+=4) {
          const a=d[i+3]; if (!a) continue;
          const k=a/255; rr+=d[i]*k; gg+=d[i+1]*k; bb+=d[i+2]*k; w+=k;
        }
        if (w>0) out={ r:Math.round(rr/w), g:Math.round(gg/w), b:Math.round(bb/w) };
      }
    }
    this._tileCache.set(key,out);
    return out;
  }

  // Кандидаты: карта + библиотека + гипотетические дублёры ±5%.
  // Каждый кандидат имеет уникальный ref; именно он запрещён к повторному
  // использованию в автоматче.
  solidCandidates() {
    const map=this.ctx.getMap(), model=this.ctx.getTypesModel();
    const out=[];
    if (!map || !model) { this._solidCandidates=out; return out; }
    const lib=this.libraryEntries();
    const sig=model.types.map(t=>t.id+':'+t.name+':'+t.solids.map(s=>s.tileID).join(',')).join('|')+'#'+
      (map.tilesets||[]).map(t=>t.firstgid+':'+t.tilecount+':'+(t.name||'')).join(',')+'#'+
      lib.map(e=>e.name).join(',');
    if (this._solidCandidates && this._solidSig===sig) return this._solidCandidates;
    this._solidSig=sig;

    const seen=new Set();
    for (const type of model.types) {
      if (!type.solids.length) continue;
      const first=Number(type.solids[0].tileID);
      const ts=(map.tilesets||[]).find(t=>first>=t.firstgid && first<t.firstgid+t.tilecount);
      if (!ts || !ts.image) continue;
      const solidLocal=4; // пятый тайл в MiniTNS-раскладке
      let color=this.tileColor(ts,solidLocal);
      if (!color) color=this.tileColor(ts,first-ts.firstgid);
      if (!color) continue;
      if (seen.has(type.id)) continue;
      seen.add(type.id);
      out.push({ ref:type.id, kind:'map', label:type.name, typeName:type.name,
        type, tileset:ts, color, lab:rgbToLab(color.r,color.g,color.b) });
    }

    // Библиотечные TNS, которых ещё нет в карте (по совпадению имён).
    const occupied=new Set([...model.types.map(t=>t.name), ...(map.tilesets||[]).map(t=>t.name)]);
    for (const entry of lib) {
      if (occupied.has(entry.name)) continue;
      const color=this.librarySolidColor(entry);
      if (!color) continue;
      const ref=LIB_PREFIX+entry.name;
      if (seen.has(ref)) continue;
      seen.add(ref);
      out.push({ ref, kind:'lib', label:'📚 '+entry.name, typeName:entry.name,
        entry, color, lab:rgbToLab(color.r,color.g,color.b) });
    }

    // Гипотетические дублёры исходных TNS. Цепочки Light_Light_ не создаём.
    for (const base of out.slice()) {
      if (base.kind==='map' && /^(Light|Dark)_/.test(base.typeName)) continue;
      for (const brightness of [BRIGHTNESS_STEP,-BRIGHTNESS_STEP]) {
        const ref=variantRef(base.ref,brightness);
        if (seen.has(ref)) continue;
        seen.add(ref);
        const color=brightnessColor(base.color,brightness);
        out.push({ ref, kind:'variant', baseRef:base.ref, brightness,
          label:(base.kind==='lib'?'📚 ':'')+'◐ '+base.typeName+' '+(brightness>0?'+':'')+brightness+'%',
          typeName:base.typeName, color, lab:rgbToLab(color.r,color.g,color.b) });
      }
    }

    this._solidCandidates=out;
    return out;
  }

  describe(cand, distance, taken) {
    return { ref:cand.ref, kind:cand.kind, label:cand.label, typeName:cand.typeName,
      color:cand.color, distance, confidence:confidenceFor(distance), taken:!!taken };
  }

  refLabel(ref) {
    const p=parseRef(ref);
    const model=this.ctx.getTypesModel();
    if (p.kind==='map') {
      const t=model && model.get(p.id);
      return t ? t.name : ref;
    }
    if (p.kind==='lib') return '📚 '+p.name;
    const bp=parseRef(p.base);
    let name;
    if (bp.kind==='map') { const t=model && model.get(bp.id); name=t?t.name:bp.id; }
    else if (bp.kind==='lib') name=bp.name;
    else name=p.base;
    return (bp.kind==='lib'?'📚 ◐ ':'◐ ')+name+' '+(p.brightness>0?'+':'')+p.brightness+'%';
  }

  // Глобальное жадное назначение: сначала самые близкие пары, каждый TNS
  // используется только одним цветом, каждый цвет получает максимум один TNS.
  applyAutoMatch(overwrite) {
    const candidates=this.solidCandidates();
    if (!candidates.length) return 0;
    const rows=this.groups.map(c=>({ c, key:hex(c), conf:this.map.get(hex(c)) })).filter(x=>x.conf);
    if (overwrite) for (const x of rows) { x.conf.base=''; x.conf.touched=false; }

    const used=new Set();
    for (const x of rows) if (x.conf.base) used.add(x.conf.base);
    const eligible=rows.filter(x=>!x.conf.base && !x.conf.touched);
    const labs=new Map(rows.map(x=>[x.key,rgbToLab(x.c.r,x.c.g,x.c.b)]));

    const pairs=[];
    for (const x of eligible) {
      const lab=labs.get(x.key);
      for (const cand of candidates) {
        if (used.has(cand.ref)) continue;
        const d=labDistance(lab,cand.lab);
        if (!overwrite && confidenceFor(d)<AUTO_MIN_CONFIDENCE) continue;
        pairs.push({ x, cand, d });
      }
    }
    pairs.sort((a,b)=>a.d-b.d || a.x.key.localeCompare(b.x.key) || a.cand.ref.localeCompare(b.cand.ref));

    const usedBy=new Map();
    let assigned=0;
    for (const p of pairs) {
      if (p.x.conf.base || used.has(p.cand.ref)) continue;
      p.x.conf.base=p.cand.ref;
      p.x.conf.touched=false;
      used.add(p.cand.ref);
      usedBy.set(p.cand.ref,p.x.key);
      assigned++;
    }

    // Подсказки: для назначенного цвета — его TNS; для остальных — ближайший
    // свободный, иначе ближайший вообще с пометкой «занят».
    const byRef=new Map(candidates.map(c=>[c.ref,c]));
    this.suggestions.clear();
    for (const x of rows) {
      let pick=null;
      if (x.conf.base && byRef.has(x.conf.base)) {
        const cand=byRef.get(x.conf.base);
        pick=this.describe(cand,labDistance(labs.get(x.key),cand.lab),false);
      } else {
        let best=null, bestFree=null;
        for (const cand of candidates) {
          const d=labDistance(labs.get(x.key),cand.lab);
          const taken=usedBy.has(cand.ref) && usedBy.get(cand.ref)!==x.key;
          if (!best || d<best.d) best={ cand, d, taken };
          if (!taken && (!bestFree || d<bestFree.d)) bestFree={ cand, d, taken:false };
        }
        const chosen=bestFree||best;
        if (chosen) pick=this.describe(chosen.cand,chosen.d,chosen.taken);
      }
      if (pick) this.suggestions.set(x.key,pick);
    }
    return assigned;
  }

  // Список выбора: карта, дублёры карты, библиотека. Библиотечный дублёр
  // добавляется отдельной опцией, если он выбран автоматом.
  choiceSelect(value) {
    const s=document.createElement('select');
    const none=document.createElement('option'); none.value=''; none.textContent=L('— skip —','— пропустить —'); s.append(none);
    const model=this.ctx.getTypesModel(), map=this.ctx.getMap();
    if (!model) { s.value=value||''; return s; }

    const mapGroup=document.createElement('optgroup'); mapGroup.label=L('Map TNS','TNS карты');
    for (const t of model.types) {
      const o=document.createElement('option'); o.value=t.id; o.textContent=t.name+' · P'+t.priority; mapGroup.append(o);
    }
    if (mapGroup.children.length) s.append(mapGroup);

    const varGroup=document.createElement('optgroup'); varGroup.label=L('Hypothetical duplicates ±5%','Гипотетические дублёры ±5%');
    for (const t of model.types) {
      if (!t.solids.length || /^(Light|Dark)_/.test(t.name)) continue;
      for (const b of [BRIGHTNESS_STEP,-BRIGHTNESS_STEP]) {
        const o=document.createElement('option'); o.value=variantRef(t.id,b);
        o.textContent='◐ '+t.name+' '+(b>0?'+':'')+b+'%'; varGroup.append(o);
      }
    }
    const lib=this.libraryEntries();
    if (lib.length) {
      const occupied=new Set([...model.types.map(t=>t.name), ...(map?map.tilesets:[]).map(t=>t.name)]);
      for (const entry of lib) {
        if (occupied.has(entry.name)) continue;
        for (const b of [BRIGHTNESS_STEP,-BRIGHTNESS_STEP]) {
          const o=document.createElement('option');
          o.value=variantRef(LIB_PREFIX+entry.name,b);
          o.textContent='📚 ◐ '+entry.name+' '+(b>0?'+':'')+b+'%';
          varGroup.append(o);
        }
      }
    }
    if (varGroup.children.length) s.append(varGroup);

    if (lib.length) {
      const occupied=new Set([...model.types.map(t=>t.name), ...(map?map.tilesets:[]).map(t=>t.name)]);
      const libGroup=document.createElement('optgroup'); libGroup.label=L('MiniTNS library','Библиотека MiniTNS');
      for (const entry of lib) {
        if (occupied.has(entry.name)) continue;
        const o=document.createElement('option'); o.value=LIB_PREFIX+entry.name;
        o.textContent='📚 '+entry.name; libGroup.append(o);
      }
      if (libGroup.children.length) s.append(libGroup);
    }

    if (value && ![...s.querySelectorAll('option')].some(o=>o.value===value)) {
      const o=document.createElement('option'); o.value=value; o.textContent=this.refLabel(value); s.append(o);
    }
    s.value=value||'';
    return s;
  }

  tsSelect(value) {
    const s=document.createElement('select'), none=document.createElement('option');
    none.value='';none.textContent=L('— cliff / rock tileset —','— тайлсет cliff / rock —');s.append(none);
    const map=this.ctx.getMap(), model=this.ctx.getTypesModel();
    for (const t of (map?map.tilesets:[])) if (isCollisionTileset(t) && collisionTypeForTileset(model,t)) {
      const o=document.createElement('option');o.value=t.firstgid;o.textContent=t.name;s.append(o);
    }
    s.value=value||'';return s;
  }

  render() {
    const cv=this.canvas, list=this.list; if (!cv||!list) return;
    list.innerHTML='';
    if (!this.image) { cv.width=cv.height=1; cv.style.display='none'; return; }
    cv.style.display='block';
    cv.width=this.w; cv.height=this.h;
    cv.getContext('2d').drawImage(this.image,0,0);
    cv.style.width=Math.min(240,this.w)+'px';
    cv.style.height=Math.round(this.h*Math.min(240/this.w,1))+'px';

    const total=this.w*this.h;
    for (const c of this.groups) {
      const key=hex(c), conf=this.map.get(key);
      const row=document.createElement('div'); row.className='refgen-row';
      const sw=document.createElement('span'); sw.className='refgen-swatch'; sw.style.background=key;
      const label=document.createElement('span'); label.className='refgen-color';
      label.textContent=key+' · '+Math.round(c.count/total*100)+'%';

      const baseField=document.createElement('div'); baseField.className='refgen-base-field';
      const base=this.choiceSelect(conf.base); base.title=L('TNS on Ground','TNS на Ground');
      const match=document.createElement('span'); match.className='refgen-match';
      const sug=this.suggestions.get(key);
      if (sug) {
        const dot=document.createElement('i'); dot.className='refgen-match-dot';
        dot.style.background=hex(sug.color);
        dot.title=L('Average color of the solid tile #5','Средний цвет solid-тайла №5');
        match.append(dot,document.createTextNode('≈ '+sug.label+' · '+sug.confidence+'%'+
          (sug.taken?' · '+L('taken','занят'):'')));
        if (sug.taken) match.classList.add('taken');
        match.title=L('Closest TNS by solid tile #5: ','Ближайший TNS по solid-тайлу №5: ')+sug.label+' ('+sug.confidence+'%)';
      }
      baseField.append(base,match);

      const mountain=document.createElement('label'); mountain.className='refgen-check';
      const mcb=document.createElement('input'); mcb.type='checkbox'; mcb.checked=conf.mountain;
      mountain.append(mcb,document.createTextNode(L('Mountains','Горы')));

      const detail=document.createElement('div'); detail.className='refgen-mountain';
      const ts=this.tsSelect(conf.tileset);
      const clampLevels=v=>Math.max(1,Math.min(12,parseInt(v,10)||1));
      let lo0=clampLevels(conf.levelsMin!=null?conf.levelsMin:conf.levels);
      let hi0=clampLevels(conf.levelsMax!=null?conf.levelsMax:conf.levels);
      if (lo0>hi0) [lo0,hi0]=[hi0,lo0];
      const lvMin=document.createElement('input'); lvMin.type='number'; lvMin.min='1'; lvMin.max='12'; lvMin.value=lo0; lvMin.title=L('Terrace width from','Ширина террасы от');
      const lvMax=document.createElement('input'); lvMax.type='number'; lvMax.min='1'; lvMax.max='12'; lvMax.value=hi0; lvMax.title=L('Terrace width to','Ширина террасы до');
      const lvRange=document.createElement('span'); lvRange.className='refgen-range'; lvRange.append(lvMin,document.createTextNode('–'),lvMax);
      const vr=document.createElement('input'); vr.type='number'; vr.min='0'; vr.max='12'; vr.value=conf.variation||0; vr.title=L('Random terrace-width variation','Случайное отклонение ширины террасы');
      const wrapField=(label,control)=>{const x=document.createElement('label');x.className='refgen-field';x.append(document.createTextNode(label),control);return x;};
      const dr=document.createElement('input'); dr.type='number'; dr.min='0'; dr.max='12'; dr.value=conf.shapeDrift!=null?conf.shapeDrift:2;
      dr.title=L('Gradually shift the contour from minimum to maximum while moving along the line','Плавно смещать контур от минимума к максимуму при движении вдоль линии');
      const sh=document.createElement('input'); sh.type='checkbox'; sh.checked=conf.shapeVariation!==false;
      const shLbl=document.createElement('label'); shLbl.className='refgen-check refgen-shape-toggle';
      shLbl.title=L('Make every level contour slightly different','Слегка отличать контур каждого уровня');
      shLbl.append(sh,document.createTextNode(L('Shape variation','Изменение формы')));
      const note=document.createElement('div'); note.className='refgen-mountain-note';
      note.textContent=L('Width is chosen per level within the range. Shape variation makes each contour slightly different; shape drift gradually changes the contour from minimum to maximum along the line. Collision solids are ignored.',
        'Ширина выбирается для каждого уровня в пределах диапазона. Изменение формы слегка отличает каждый контур; сдвиг формы плавно меняет контур от минимума к максимуму вдоль линии. Solid коллизии не используется.');
      detail.append(
        wrapField(L('Collision tileset','Тайлсет коллизии'),ts),
        wrapField(L('Terrace width (from–to)','Ширина террасы (от–до)'),lvRange),
        wrapField(L('Variation','Отклонение'),vr),
        wrapField(L('Shape drift','Сдвиг формы'),dr),
        shLbl,
        note
      );
      detail.hidden=!mcb.checked;

      const firstTileset=()=>{const o=[...ts.options].find(x=>x.value);return o?o.value:'';};
      const hasCollisionTileset=!!firstTileset();
      if (!hasCollisionTileset) {
        mcb.checked=false; mcb.disabled=true;
        mcb.title=L('Import a cliff / rock TNS with edge tiles first.','Сначала импортируй TNS cliff / rock с краевыми тайлами.');
      }
      if (mcb.checked && !ts.value) ts.value=firstTileset();

      const save=()=>{
        let a=clampLevels(lvMin.value), b=clampLevels(lvMax.value);
        if (a>b) { [a,b]=[b,a]; }
        lvMin.value=a; lvMax.value=b;
        const dv=Math.max(0,Math.min(12,parseInt(dr.value,10)||0)); dr.value=dv;
        Object.assign(conf,{base:base.value,mountain:mcb.checked,tileset:ts.value,
          levelsMin:a,levelsMax:b,levels:Math.round((a+b)/2),
          variation:Math.max(0,parseInt(vr.value)||0),shapeVariation:!!sh.checked,shapeDrift:dv});
      };
      base.onchange=()=>{ conf.touched=true; save(); };
      lvMin.onchange=save; lvMax.onchange=save; vr.onchange=save; dr.onchange=save; sh.onchange=save; ts.onchange=save;
      mcb.onchange=()=>{ if(mcb.checked&&!ts.value)ts.value=firstTileset(); save(); detail.hidden=!mcb.checked; };

      row.append(sw,label,baseField,mountain,detail);
      list.append(row);
    }
  }

  // ─── Материализация библиотечных TNS и дублёров ───
  async importLibraryType(name) {
    const model=this.ctx.getTypesModel();
    const existing=model.types.find(t=>t.name===name);
    if (existing) return existing;
    await this.ensureLibrary(true);
    const entry=this.libraryEntries().find(e=>e.name===name);
    if (!entry) throw new Error(L('MiniTNS library entry not found: ','Запись библиотеки MiniTNS не найдена: ')+name);
    if (typeof RW.App.importMiniTNSEntry!=='function') throw new Error(L('MiniTNS importer is unavailable','Импортёр MiniTNS недоступен'));
    const type=await RW.App.importMiniTNSEntry(entry);
    if (!type) throw new Error(L('Cannot import MiniTNS: ','Не удалось импортировать MiniTNS: ')+name);
    this._solidCandidates=null; this._solidSig=null;
    return type;
  }

  findTilesetForType(type) {
    const map=this.ctx.getMap();
    const first=Number(type && type.solids[0] && type.solids[0].tileID);
    if (!map || !Number.isFinite(first)) return null;
    if (RW.App && RW.App.renderer && typeof RW.App.renderer.findTileset==='function') {
      const ts=RW.App.renderer.findTileset(first);
      if (ts) return ts;
    }
    return (map.tilesets||[]).find(t=>first>=t.firstgid && first<t.firstgid+t.tilecount) || null;
  }

  async createVariantType(baseType, brightness) {
    const model=this.ctx.getTypesModel();
    const baseTs=this.findTilesetForType(baseType);
    if (!baseTs) throw new Error(L('Source TNS tileset not found: ','Тайлсет исходного TNS не найден: ')+baseType.name);
    const prefix=brightness>0 ? 'Light_' : 'Dark_';
    const desired=prefix+(baseTs.name||baseType.name);
    const existing=model.types.find(t=>t.name===desired);
    if (existing) return existing;
    if (typeof RW.App.createTnsDuplicate!=='function') throw new Error(L('TNS Duplicator is unavailable','Дублёр TNS недоступен'));
    const type=await RW.App.createTnsDuplicate(baseType, baseTs, brightness, desired);
    this._solidCandidates=null; this._solidSig=null;
    return type;
  }

  async resolveSelections() {
    const model=this.ctx.getTypesModel();
    const refs=[...new Set(this.groups.map(c=>{
      const conf=this.map.get(hex(c)); return conf && conf.base;
    }).filter(Boolean))];
    const out=new Map();
    for (const ref of refs) {
      if (model.get(ref)) { out.set(ref,ref); continue; }
      const cached=this.resolvedRefs.get(ref);
      if (cached && model.get(cached)) { out.set(ref,cached); continue; }

      const p=parseRef(ref);
      let type=null;
      if (p.kind==='map') {
        type=model.get(p.id);
      } else if (p.kind==='lib') {
        type=await this.importLibraryType(p.name);
      } else if (p.kind==='variant') {
        let baseType=null;
        if (model.get(p.base)) baseType=model.get(p.base);
        else {
          const bp=parseRef(p.base);
          if (bp.kind==='lib') baseType=await this.importLibraryType(bp.name);
          else if (bp.kind==='map') baseType=model.get(bp.id);
        }
        if (!baseType) throw new Error(L('Source TNS not found: ','Исходный TNS не найден: ')+p.base);
        type=await this.createVariantType(baseType,p.brightness);
      }
      if (!type) throw new Error(L('TNS not found: ','TNS не найден: ')+ref);
      this.resolvedRefs.set(ref,type.id);
      out.set(ref,type.id);
    }
    return out;
  }

  async generate() {
    const map=this.ctx.getMap(), model=this.ctx.getTypesModel(), app=RW.App;
    if (!this.image||!map) return;
    const resolved=await this.resolveSelections();
    if (this.w!==map.W||this.h!==map.H) {
      if (this.resizeMap && this.resizeMap.checked) map.resize(this.w,this.h);
      else { alert(L('Reference PNG must have exactly the map size: ','Размер PNG должен совпадать с картой: ')+map.W+'×'+map.H); return; }
    }
    const tolerance=this.toleranceValue(), n=map.W*map.H;
    const ground=map.layers.Ground;
    const items0=map.layers.Items0||(map.addLayer('Items0','Items'));
    const items=map.layers.Items||(map.addLayer('Items'));
    const before={Ground:new Uint32Array(ground),Items0:new Uint32Array(items0),Items:new Uint32Array(items)};
    if (this.clearLayers.checked) { ground.fill(0); items0.fill(0); items.fill(0); }

    const mountain=new Array(n).fill(null), d=this.data.data;
    for (let i=0,p=0;i<n;i++,p+=4) {
      if (d[p+3]<16) continue;
      const c=nearest(this.groups,d[p],d[p+1],d[p+2],tolerance); if (!c) continue;
      const conf=this.map.get(hex(c)); if (!conf) continue;
      const typeId=resolved.get(conf.base) || conf.base;
      const type=model.get(typeId);
      if (type&&type.solids.length) ground[i]=Number(type.solids[0].tileID);
      if (conf.mountain) {
        const ts=map.tilesets.find(t=>String(t.firstgid)===String(conf.tileset));
        const collisionType=ts&&isCollisionTileset(ts)&&collisionTypeForTileset(model,ts);
        if (collisionType) {
          mountain[i]={key:String(ts.firstgid),
            levelsMin:Math.max(1,Number(conf.levelsMin!=null?conf.levelsMin:conf.levels)||1),
            levelsMax:Math.max(1,Number(conf.levelsMax!=null?conf.levelsMax:conf.levels)||1),
            variation:Math.max(0,Number(conf.variation)||0),
            shapeVariation:conf.shapeVariation!==false,
            shapeDrift:Math.max(0,Math.min(12,Number(conf.shapeDrift!=null?conf.shapeDrift:2)||0)),
            type:collisionType};
        }
      }
    }

    /*
      Временный solid-проход. 5-й тайл коллизионного TNS служит только маской:
      1) вся область существует в work как временный solid;
      2) маска сжимается на ширину террасы;
      3) удалённая полоса получает edge-тайлы по логике TNS;
      4) цикл повторяется до пика.
      Сам solid не записывается в карту.
    */
    const work=new Array(n), typeByKey=new Map();
    for (let i=0;i<n;i++) if (mountain[i]) {
      const m=mountain[i];
      const key=m.key+'/'+m.levelsMin+'-'+m.levelsMax+'/'+m.variation+'/'+(m.shapeVariation?'s':'n')+'/'+m.shapeDrift;
      work[i]=key; typeByKey.set(key,m);
    } else work[i]='';

    // Сначала базовый автотайлинг TNS (Ground → Items0/Items), затем контуры
    // гор. Иначе TNS с edgeLayer='Items' затёр бы края террас.
    if (app.generator) app.generator.generateRect(0,0,map.W-1,map.H-1);
    if (typeof app.settleTnsSolidsRect==='function') app.settleTnsSolidsRect(0,0,map.W-1,map.H-1);

    for (let level=0;;level++) {
      // Along-line drift needs the diagonal extent (u = x + y) of the current
      // level mask for every mountain configuration.
      const driftRange=new Map();
      for (let i=0;i<n;i++) {
        const key=work[i]; if (!key) continue;
        const cfg=typeByKey.get(key);
        if (!cfg || !(Number(cfg.shapeDrift)>0)) continue;
        const u=(i%map.W)+((i/map.W)|0), r=driftRange.get(key);
        if (!r) driftRange.set(key,{min:u,max:u});
        else { if (u<r.min) r.min=u; if (u>r.max) r.max=u; }
      }
      const next=new Array(n).fill(''); let hasCells=false, hasInner=false;
      for (let i=0;i<n;i++) {
        const key=work[i]; if (!key) continue; hasCells=true;
        const x=i%map.W,y=(i/map.W)|0, cfg=typeByKey.get(key);
        let lo=Math.max(1,Number(cfg.levelsMin)||1), hi=Math.max(1,Number(cfg.levelsMax)||lo);
        if (lo>hi) { const tmp=lo; lo=hi; hi=tmp; }
        const spacing=seededLevelSpacing(level,lo,hi,Number(cfg.key)||0);
        let deviation=seededDeviation(x,y,level,Number(cfg.variation)||0);
        if (cfg.shapeVariation) deviation+=seededShapeShift(x,y,level,Number(cfg.key)||0);
        const dr=Number(cfg.shapeDrift)||0;
        if (dr>0) { const r=driftRange.get(key); if (r) deviation+=shapeDriftAt(x+y,r.min,r.max,dr); }
        const radius=Math.max(1,spacing+deviation);
        let survives=true;
        for (let dy=-radius;dy<=radius&&survives;dy++) for (let dx=-radius;dx<=radius;dx++) {
          if (Math.abs(dx)+Math.abs(dy)>radius) continue;
          const nx=x+dx,ny=y+dy;
          // За границей карты маска продолжается: край карты не основание горы.
          if (nx>=0&&ny>=0&&nx<map.W&&ny<map.H&&work[ny*map.W+nx]!==key) { survives=false; break; }
        }
        if (survives) { next[i]=key; hasInner=true; }
      }
      if (!hasCells||!hasInner) break;

      // Роли считаются от оставшейся маски — как Generator.resolveEdge().
      for (let i=0;i<n;i++) {
        const key=work[i];
        if (!key||next[i]===key) continue;
        const x=i%map.W,y=(i/map.W)|0;
        const targetAt=(dx,dy)=>{const nx=x+dx,ny=y+dy;
          return nx<0||ny<0||nx>=map.W||ny>=map.H||next[ny*map.W+nx]===key;};
        const mask=tnsMaskAroundTarget(targetAt);
        const role=roleFromMask(mask.nw, mask.ne, mask.sw, mask.se);
        const cfg=typeByKey.get(key);
        let tile=0;
        if (role && cfg && cfg.type) {
          tile = (RW.TNS && typeof RW.TNS.resolveEdgeTile==='function')
            ? RW.TNS.resolveEdgeTile(cfg.type, role, x, y, mask)
            : Number(cfg.type.edges && cfg.type.edges[role]) || 0;
        }
        if (tile) items[i]=tile;
      }

      let changed=false;
      for (let i=0;i<n;i++) if (next[i]!==work[i]) { changed=true; break; }
      if (!changed) break;
      for (let i=0;i<n;i++) work[i]=next[i];
    }

    const layers=[];
    for (const name of ['Ground','Items0','Items']) {
      const now=map.layers[name],old=before[name],changes=[];
      for (let i=0;i<n;i++) if (old[i]!==now[i]) changes.push({idx:i,before:old[i],after:now[i]});
      if (changes.length) layers.push({layer:name,changes});
    }
    if (layers.length) {
      map.undoStack.push({type:'multi',layers});
      if (map.undoStack.length>50) map.undoStack.shift();
      map.redoStack.length=0;
    }
    if (app.renderer) { app.renderer.invalidate(); app.renderer.render(); }
    if (app.layersPanel) app.layersPanel.build();
    const mountains=mountain.filter(Boolean).length;
    if (app.statusEl) app.statusEl.textContent=L('Reference generated: ','Референс сгенерирован: ')+n+' '+L('cells','клеток')+', '+mountains+' '+L('mountain cells','клеток гор');
  }
}
RW.ReferenceGeneratorPanel=ReferenceGeneratorPanel;
})(window.RWEditor=window.RWEditor||{});
