/*
 * sboard pad — client data storage model: where the pad keeps the data the server does not (its settings and its temp
 * buffer of uncommitted work, virtual segments included). One of two, chosen in settings → data storage:
 *
 *   cache-oriented  every item lives in the browser's data (localStorage), as before.
 *   file-oriented   every item lives in one .sbml file (kind "client", shared/exchange.js). The browser keeps only the
 *                   file's location (a file handle in IndexedDB) and reads it back by itself on the next visit; when
 *                   the browser asks first, the next tap on the pad opens it. Each change is written back to the file.
 *                   The save button downloads the file (any time, in either model).
 *
 * The model itself and the file location stay in the browser (they say where everything else is).
 * File-oriented needs the File System Access API (Chromium browsers); elsewhere only cache-oriented is offered.
 *
 *   const st = SBStore.create({ prefix, instance, cacheOnly, keys: { cfg: 'sboard.cfg', stash: 'sboard.stash' }, onLoad })
 *   st.get(item) / st.set(item, value | null)   synchronous, on the items in memory
 *   st.ready  (promise: the file was read, or it waits for a tap)   st.info()   st.useCache()   st.newFile()   st.openFile()
 *   st.reopen()  (within a tap)   st.download()   st.flush()
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.SBStore = factory(root);
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';

  const MODELS = ['cache', 'file'];
  const X = () => root.SBExchange || (typeof require === 'function' ? require('../shared/exchange.js') : null);

  /** items -> .sbml text (kind client) */
  function encode(instance, items) {
    return X().encode({ format: 'sbml', version: X().VERSION, kind: 'client', app: 'sboard', exportedAt: new Date().toISOString(),
      client: { instance: instance || '', items } }, 'sbml');
  }
  /** .sbml / .skbd text -> items (an empty file: none) */
  function decode(text) {
    if (!String(text || '').trim()) return {};
    const doc = X().decode(text);
    if (doc.kind !== 'client') throw new Error('not a client data file (kind ' + doc.kind + ')');
    return doc.client.items;
  }
  /** what the pad loads from a file: its items, except those changed here before the file was read (those are newer) */
  function merge(fileItems, memItems, dirty) {
    const out = Object.assign({}, fileItems);
    for (const k of dirty) { if (memItems[k] == null) delete out[k]; else out[k] = memItems[k]; }
    return out;
  }

  /* ---------------- IndexedDB: the file location ---------------- */
  function idb() {
    return new Promise((ok, no) => {
      const rq = root.indexedDB.open('sboard', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('handles');
      rq.onsuccess = () => ok(rq.result); rq.onerror = () => no(rq.error);
    });
  }
  async function idbDo(mode, fn) {
    const db = await idb();
    try {
      return await new Promise((ok, no) => {
        const tx = db.transaction('handles', mode), rq = fn(tx.objectStore('handles'));
        tx.oncomplete = () => ok(rq && rq.result); tx.onerror = () => no(tx.error);
      });
    } finally { db.close(); }
  }
  const handleGet = k => idbDo('readonly', s => s.get(k)).catch(() => null);
  const handlePut = (k, h) => idbDo('readwrite', s => h ? s.put(h, k) : s.delete(k));

  function create(o) {
    const ls = root.localStorage;
    const lsGet = k => { try { return JSON.parse(ls.getItem(k)); } catch (e) { return null; } };
    const lsSet = (k, v) => { try { v == null ? ls.removeItem(k) : ls.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
    const P = o.prefix ? (k => `${k}@${o.prefix}`) : (k => k);
    const MODEL_KEY = P('sboard.storage'), HANDLE_KEY = P('sboard.datafile');
    const keys = o.keys; // item -> localStorage key (cache-oriented)
    const supported = !o.cacheOnly && !!(root.showSaveFilePicker && root.showOpenFilePicker && root.indexedDB); // cacheOnly: the ccws sketchboard
    let model = lsGet(MODEL_KEY) === 'file' && supported ? 'file' : 'cache';
    let handle = null, state = model === 'file' ? 'loading' : 'ready', error = '';
    const mem = {}, dirty = new Set();
    let writing = null, again = false, timer = 0;
    if (model === 'cache') for (const k in keys) mem[k] = lsGet(keys[k]);

    const PERM = { mode: 'readwrite' };
    const items = () => { const out = {}; for (const k in mem) if (mem[k] != null) out[k] = mem[k]; return out; };
    async function writeFile() {
      if (writing) { again = true; return writing; }
      writing = (async () => {
        do {
          again = false;
          const w = await handle.createWritable();
          await w.write(encode(o.instance, items())); await w.close();
        } while (again);
      })().catch(e => { error = e.message || String(e); state = 'error'; if (o.onState) o.onState(); }).finally(() => { writing = null; });
      return writing;
    }
    const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (model === 'file' && state === 'ready') writeFile(); }, 300); };
    /** read the file now (permission given): its items, merged with what changed here meanwhile, go to the pad */
    async function readFile() {
      const f = await handle.getFile();
      const loaded = merge(decode(await f.text()), mem, dirty);
      for (const k in keys) mem[k] = loaded[k] != null ? loaded[k] : null;
      state = 'ready'; error = ''; dirty.clear();
      if (o.onLoad) o.onLoad(items());
      later();
    }
    async function boot() {
      if (model !== 'file') return;
      handle = await handleGet(HANDLE_KEY);
      if (!handle) { state = 'none'; return; }
      try {
        const p = handle.queryPermission ? await handle.queryPermission(PERM) : 'granted';
        if (p === 'granted') await readFile(); else state = 'permission';
      } catch (e) { state = 'error'; error = e.message || String(e); }
      if (o.onState) o.onState();
    }
    const ready = boot();

    const api = {
      MODELS, supported, ready,
      get model() { return model; },
      get(k) { return mem[k] == null ? null : mem[k]; },
      set(k, v) {
        mem[k] = v == null ? null : JSON.parse(JSON.stringify(v));
        if (model === 'cache') return lsSet(keys[k], v);
        if (state !== 'ready') dirty.add(k); // the file is not read yet: this is newer than what it holds
        else later();
        return true;
      },
      /** { model, supported, state: ready | loading | none | permission | error, file, error } */
      info() { return { model, supported, state, file: handle ? handle.name : '', error }; },
      /** back to the browser's data: every item is copied there; the file stays where it is, no longer used */
      async useCache() {
        if (model === 'cache') return;
        for (const k in keys) lsSet(keys[k], mem[k]);
        model = 'cache'; state = 'ready'; handle = null; lsSet(MODEL_KEY, 'cache'); await handlePut(HANDLE_KEY, null).catch(() => {});
      },
      /** file-oriented with a new file (within a tap): the items here are written to it, then removed from the browser */
      async newFile() {
        const h = await root.showSaveFilePicker({ suggestedName: `sboard-client${o.instance ? '-' + o.instance : ''}.sbml`,
          types: [{ description: 'sboard client data (.sbml)', accept: { 'application/xml': ['.sbml'] } }] });
        handle = h; await handlePut(HANDLE_KEY, h);
        model = 'file'; state = 'ready'; dirty.clear(); lsSet(MODEL_KEY, 'file');
        await writeFile();
        for (const k in keys) lsSet(keys[k], null);
      },
      /** file-oriented with a file made before (within a tap): its items replace those here */
      async openFile() {
        const [h] = await root.showOpenFilePicker({ types: [{ description: 'sboard client data (.sbml)', accept: { 'application/xml': ['.sbml'] } }] });
        if (h.requestPermission && (await h.requestPermission(PERM)) !== 'granted') throw new Error('no permission to write the file');
        handle = h; dirty.clear(); await readFile(); // checks it first: a wrong file changes nothing
        await handlePut(HANDLE_KEY, h); model = 'file'; lsSet(MODEL_KEY, 'file');
        for (const k in keys) lsSet(keys[k], null);
      },
      /** the browser asked before giving the file back: ask now (within a tap) and read it */
      async reopen() {
        if (model !== 'file' || state !== 'permission' || !handle) return false;
        if ((await handle.requestPermission(PERM)) !== 'granted') return false;
        await readFile(); if (o.onState) o.onState();
        return true;
      },
      /** the save button: download this client's .sbml file */
      download() {
        const blob = new Blob([encode(o.instance, items())], { type: 'application/xml' });
        const a = document.createElement('a'), url = URL.createObjectURL(blob);
        a.href = url; a.download = handle ? handle.name : `sboard-client${o.instance ? '-' + o.instance : ''}.sbml`;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      },
      /** write what is pending now (file-oriented) */
      flush() { clearTimeout(timer); return model === 'file' && state === 'ready' && handle ? writeFile() : Promise.resolve(); },
    };
    return api;
  }

  return { MODELS, encode, decode, merge, create };
});
