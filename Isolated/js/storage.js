(function(RW){
'use strict';

const KEY_SETTINGS = 'rweditor.settings';
const KEY_AUTOSAVE = 'rweditor.autosave';
const AUTOSAVE_VERSION = 2;

class Storage {
  static loadSettings() {
    try {
      const s = localStorage.getItem(KEY_SETTINGS);
      return s ? JSON.parse(s) : {};
    } catch (_) { return {}; }
  }
  static saveSettings(obj) {
    try { localStorage.setItem(KEY_SETTINGS, JSON.stringify(obj)); } catch (_) {}
  }

  static hasAutosave() {
    try { return !!localStorage.getItem(KEY_AUTOSAVE); } catch (_) { return false; }
  }

  static getAutosaveMeta() {
    try {
      const s = localStorage.getItem(KEY_AUTOSAVE);
      if (!s) return null;
      const obj = JSON.parse(s);
      if (!obj || obj.v !== AUTOSAVE_VERSION) return null;
      return {
        timestamp: obj.timestamp,
        filename: obj.filename,
        W: obj.W, H: obj.H,
        bytes: obj.bytes || 0
      };
    } catch (_) { return null; }
  }

  static clearAutosave() {
    try { localStorage.removeItem(KEY_AUTOSAVE); } catch (_) {}
  }

  // Автосохранение открытой карты в localStorage.
  // Карта сериализуется тем же способом, что и проект rwmod (слои, встроенные
  // тайлсеты, TNS, библиотека структур, проекты атласов), затем сжимается
  // pako.deflate и кладётся одной строкой base64. Возвращает результат
  // { ok, bytes, storedChars } либо { ok:false, reason:'quota'|'storage' }.
  static saveAutosave(mapModel, typesModel, filename, opts) {
    if (!mapModel) return { ok: false, reason: 'no-map' };
    opts = opts || {};
    const U = RW.Utils;
    if (!RW.TMX || typeof RW.TMX.save !== 'function') {
      return { ok: false, reason: 'no-tmx' };
    }

    // RW.TMX.save сбрасывает _dirty у изменённых тайлсетов. Это побочный
    // эффект экспорта, для периодического автосохранения он не нужен —
    // сохраняем и возвращаем флаги на место.
    const tilesets = mapModel.tilesets || [];
    const dirty = tilesets.map(ts => ts._dirty);
    let xml;
    try {
      xml = RW.TMX.save(mapModel, typesModel, {
        library: opts.library || [],
        encodeEntry: opts.encodeEntry,
        atlasProjects: opts.atlasProjects || []
      });
    } finally {
      for (let i = 0; i < tilesets.length && i < dirty.length; i++) {
        tilesets[i]._dirty = dirty[i];
      }
    }

    let data = xml;
    let enc = 'raw';
    try {
      if (typeof pako !== 'undefined') {
        data = U.bytesToB64(pako.deflate(new TextEncoder().encode(xml)));
        enc = 'deflate';
      }
    } catch (_) {
      data = xml;
      enc = 'raw';
    }

    const obj = {
      v: AUTOSAVE_VERSION,
      timestamp: Date.now(),
      filename: filename || 'map.tmx',
      W: mapModel.W, H: mapModel.H,
      enc,
      bytes: xml.length,
      data
    };

    try {
      localStorage.setItem(KEY_AUTOSAVE, JSON.stringify(obj));
      return { ok: true, bytes: xml.length, storedChars: obj.data.length, timestamp: obj.timestamp };
    } catch (e) {
      const quota = !!(e && (e.name === 'QuotaExceededError' ||
        e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014));
      console.warn('Autosave failed:', e && e.message ? e.message : e);
      return {
        ok: false,
        reason: quota ? 'quota' : 'storage',
        error: e && e.message ? e.message : String(e),
        bytes: xml.length
      };
    }
  }

  // Читает автосохранение и возвращает { xml, filename, timestamp, W, H, bytes }
  // или null, если записи нет / она повреждена / от старой версии формата.
  static loadAutosave() {
    let s;
    try { s = localStorage.getItem(KEY_AUTOSAVE); } catch (_) { return null; }
    if (!s) return null;
    let obj;
    try {
      obj = JSON.parse(s);
    } catch (e) {
      // Нечитаемый JSON восстановить нельзя — удаляем мусорную запись.
      console.warn('Autosave record is corrupted, removing it:', e);
      Storage.clearAutosave();
      return null;
    }
    if (!obj || obj.v !== AUTOSAVE_VERSION || typeof obj.data !== 'string') return null;
    try {
      let xml;
      if (obj.enc === 'deflate') {
        const bytes = pako.inflate(RW.Utils.b64ToBytes(obj.data));
        xml = new TextDecoder().decode(bytes);
      } else {
        xml = obj.data;
      }
      return {
        xml,
        filename: obj.filename || 'map.tmx',
        timestamp: obj.timestamp || 0,
        W: obj.W, H: obj.H,
        bytes: obj.bytes || xml.length
      };
    } catch (e) {
      console.warn('Autosave read failed:', e);
      return null;
    }
  }

  // Совместимость с прежним API: вернуть разобранную карту из автосохранения.
  static restoreAutosave() {
    try {
      const saved = Storage.loadAutosave();
      if (!saved) return null;
      const parsed = RW.TMX.parse(saved.xml);
      parsed._restoredFilename = saved.filename;
      parsed._restoredTimestamp = saved.timestamp;
      return parsed;
    } catch (e) {
      console.warn('Restore failed:', e);
      return null;
    }
  }
}

RW.Storage = Storage;
})(window.RWEditor = window.RWEditor || {});